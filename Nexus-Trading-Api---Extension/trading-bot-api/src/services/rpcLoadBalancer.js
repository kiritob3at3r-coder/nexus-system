/**
 * RPC Load Balancer Service
 *
 * Provides load balancing and failover for EVM RPC endpoints.
 * Features:
 * - Multiple RPC endpoints per chain
 * - Automatic failover on errors/rate limits
 * - Health checking with cooldown
 * - Round-robin with least-latency preference
 *
 * Environment variables:
 * - RPC_<CHAIN>: Primary RPC
 * - RPC_<CHAIN>_1, RPC_<CHAIN>_2, etc.: Fallback RPCs
 */

const { ethers } = require('ethers');
const logger = require('../utils/logger');

// RPC endpoint states
const rpcStates = {};  // { chain: { url: { healthy, lastError, errorCount, latency, cooldownUntil } } }

// Configuration
const COOLDOWN_MS = 5 * 60 * 1000;      // 5 minute cooldown after errors
const MAX_ERROR_COUNT = 3;               // Errors before cooldown
const HEALTH_CHECK_INTERVAL = 60 * 1000; // Check health every 60s
const MAX_LATENCY_MS = 5000;             // Max acceptable latency

// Provider cache
const providerCache = {};  // { chain: { url: provider } }

// Retryable error patterns
const RETRYABLE_ERRORS = [
  '429',                    // Rate limited
  'Too Many Requests',
  'rate limit',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'socket hang up',
  'network error',
  'timeout',
  'connection refused',
];

/**
 * Load RPC endpoints for a chain from environment
 * @param {string} chain
 * @returns {string[]}
 */
function loadRpcEndpoints(chain) {
  const chainUpper = chain.toUpperCase();
  const endpoints = [];

  // Primary RPC
  const primary = process.env[`RPC_${chainUpper}`];
  if (primary) {
    endpoints.push(primary);
  }

  // Numbered fallbacks (1-10)
  for (let i = 1; i <= 10; i++) {
    const fallback = process.env[`RPC_${chainUpper}_${i}`];
    if (fallback) {
      endpoints.push(fallback);
    }
  }

  return endpoints;
}

/**
 * Initialize RPC states for a chain
 * @param {string} chain
 */
function initializeChain(chain) {
  if (rpcStates[chain]) return;

  const endpoints = loadRpcEndpoints(chain);
  rpcStates[chain] = {};

  for (const url of endpoints) {
    rpcStates[chain][url] = {
      healthy: true,
      lastError: null,
      errorCount: 0,
      latency: 0,
      cooldownUntil: 0,
    };
  }

  logger.info(`RPC endpoints loaded for ${chain}`, { count: endpoints.length });
}

/**
 * Check if an error is retryable
 * @param {Error} error
 * @returns {boolean}
 */
function isRetryableError(error) {
  const message = error.message?.toLowerCase() || '';
  const code = error.code?.toString() || '';

  return RETRYABLE_ERRORS.some(pattern =>
    message.includes(pattern.toLowerCase()) || code.includes(pattern)
  );
}

/**
 * Mark an RPC endpoint as failed
 * @param {string} chain
 * @param {string} url
 * @param {Error} error
 */
function markFailed(chain, url, error) {
  const state = rpcStates[chain]?.[url];
  if (!state) return;

  state.errorCount++;
  state.lastError = error.message;

  if (state.errorCount >= MAX_ERROR_COUNT) {
    state.healthy = false;
    state.cooldownUntil = Date.now() + COOLDOWN_MS;
    logger.warn(`RPC endpoint marked unhealthy: ${url.substring(0, 30)}...`, {
      chain,
      errorCount: state.errorCount,
      cooldownMinutes: COOLDOWN_MS / 60000
    });
  }
}

/**
 * Mark an RPC endpoint as successful
 * @param {string} chain
 * @param {string} url
 * @param {number} latency
 */
function markSuccess(chain, url, latency) {
  const state = rpcStates[chain]?.[url];
  if (!state) return;

  state.healthy = true;
  state.errorCount = 0;
  state.lastError = null;
  state.latency = latency;
  state.cooldownUntil = 0;
}

/**
 * Get healthy RPC endpoints for a chain (sorted by latency)
 * @param {string} chain
 * @returns {string[]}
 */
function getHealthyEndpoints(chain) {
  initializeChain(chain);

  const now = Date.now();
  const states = rpcStates[chain] || {};

  // Filter healthy or cooled-down endpoints
  const available = Object.entries(states)
    .filter(([url, state]) => {
      if (state.cooldownUntil > now) return false;
      // Reset state if cooldown expired
      if (state.cooldownUntil > 0 && state.cooldownUntil <= now) {
        state.healthy = true;
        state.errorCount = 0;
        state.cooldownUntil = 0;
      }
      return state.healthy;
    })
    // Sort by latency (lower is better)
    .sort((a, b) => (a[1].latency || 9999) - (b[1].latency || 9999))
    .map(([url]) => url);

  return available;
}

/**
 * Get a provider for a chain with automatic failover
 * @param {string} chain
 * @returns {ethers.JsonRpcProvider}
 */
function getProvider(chain) {
  const endpoints = getHealthyEndpoints(chain);

  if (endpoints.length === 0) {
    // All endpoints unhealthy, try primary anyway
    const primary = loadRpcEndpoints(chain)[0];
    if (primary) {
      logger.warn(`All RPCs unhealthy for ${chain}, using primary`);
      return getOrCreateProvider(chain, primary);
    }
    throw new Error(`No RPC endpoints available for chain: ${chain}`);
  }

  // Use the healthiest (lowest latency) endpoint
  return getOrCreateProvider(chain, endpoints[0]);
}

/**
 * Get or create a provider for a specific URL
 * @param {string} chain
 * @param {string} url
 * @returns {ethers.JsonRpcProvider}
 */
function getOrCreateProvider(chain, url) {
  const cacheKey = `${chain}:${url}`;

  if (!providerCache[cacheKey]) {
    providerCache[cacheKey] = new ethers.JsonRpcProvider(url, undefined, {
      staticNetwork: true,
      batchMaxCount: 1, // Disable batching for better error isolation
    });
  }

  return providerCache[cacheKey];
}

/**
 * Execute a function with automatic RPC failover
 * @param {string} chain
 * @param {Function} fn - Async function that takes a provider
 * @param {string} operation - Operation name for logging
 * @returns {Promise<any>}
 */
async function executeWithFallback(chain, fn, operation = 'rpcCall') {
  initializeChain(chain);

  const endpoints = getHealthyEndpoints(chain);

  if (endpoints.length === 0) {
    // Try all endpoints as last resort
    endpoints.push(...loadRpcEndpoints(chain));
  }

  let lastError = null;

  for (const url of endpoints) {
    const provider = getOrCreateProvider(chain, url);
    const startTime = Date.now();

    try {
      const result = await fn(provider);
      const latency = Date.now() - startTime;

      markSuccess(chain, url, latency);

      return result;

    } catch (error) {
      lastError = error;
      const latency = Date.now() - startTime;

      logger.debug(`RPC call failed on ${url.substring(0, 30)}...`, {
        chain,
        operation,
        error: error.message,
        latency
      });

      if (isRetryableError(error)) {
        markFailed(chain, url, error);
        continue; // Try next endpoint
      }

      // Non-retryable error, throw immediately
      throw error;
    }
  }

  // All endpoints failed
  throw lastError || new Error(`All RPC endpoints failed for ${chain}`);
}

/**
 * Check health of all endpoints for a chain
 * @param {string} chain
 * @returns {Promise<Object>}
 */
async function checkHealth(chain) {
  initializeChain(chain);

  const endpoints = loadRpcEndpoints(chain);
  const results = {};

  for (const url of endpoints) {
    const provider = getOrCreateProvider(chain, url);
    const startTime = Date.now();

    try {
      const blockNumber = await Promise.race([
        provider.getBlockNumber(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Timeout')), 5000)
        ),
      ]);

      const latency = Date.now() - startTime;
      markSuccess(chain, url, latency);

      results[url] = {
        healthy: true,
        latency,
        blockNumber,
      };

    } catch (error) {
      const latency = Date.now() - startTime;
      markFailed(chain, url, error);

      results[url] = {
        healthy: false,
        latency,
        error: error.message,
      };
    }
  }

  return results;
}

/**
 * Get status of all RPC endpoints
 * @returns {Object}
 */
function getStatus() {
  const status = {};

  for (const [chain, states] of Object.entries(rpcStates)) {
    status[chain] = {
      endpoints: Object.entries(states).map(([url, state]) => ({
        url: url.substring(0, 40) + '...',
        healthy: state.healthy,
        latency: state.latency,
        errorCount: state.errorCount,
        lastError: state.lastError,
        inCooldown: state.cooldownUntil > Date.now(),
      })),
      healthyCount: Object.values(states).filter(s => s.healthy).length,
      totalCount: Object.keys(states).length,
    };
  }

  return status;
}

/**
 * Force reset all endpoints for a chain
 * @param {string} chain
 */
function resetChain(chain) {
  if (rpcStates[chain]) {
    for (const state of Object.values(rpcStates[chain])) {
      state.healthy = true;
      state.errorCount = 0;
      state.lastError = null;
      state.cooldownUntil = 0;
    }
    logger.info(`RPC endpoints reset for ${chain}`);
  }
}

// Export for EVM trading module integration
module.exports = {
  getProvider,
  getOrCreateProvider,
  executeWithFallback,
  getHealthyEndpoints,
  checkHealth,
  getStatus,
  resetChain,
  markFailed,
  markSuccess,
  isRetryableError,
};
