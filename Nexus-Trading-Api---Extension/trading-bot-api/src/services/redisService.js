/**
 * Redis Service
 *
 * Provides Redis connection management for:
 * - Distributed caching (shared across cluster instances)
 * - BullMQ job queues
 * - Rate limiting state
 * - Session storage
 *
 * Falls back gracefully if Redis is unavailable (development mode)
 */

const Redis = require('ioredis');
const logger = require('../utils/logger');

// Redis connection instances
let redis = null;
let subscriber = null;
let isConnected = false;
let connectionAttempts = 0;
const MAX_RETRY_ATTEMPTS = 10;

// Configuration
const REDIS_CONFIG = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  db: parseInt(process.env.REDIS_DB) || 0,
  keyPrefix: process.env.REDIS_PREFIX || 'nexus:',
  maxRetriesPerRequest: 3,
  retryStrategy: (times) => {
    if (times > MAX_RETRY_ATTEMPTS) {
      logger.error('Redis max retry attempts reached, giving up');
      return null; // Stop retrying
    }
    const delay = Math.min(times * 200, 5000);
    logger.warn(`Redis connection retry ${times}/${MAX_RETRY_ATTEMPTS} in ${delay}ms`);
    return delay;
  },
  reconnectOnError: (err) => {
    const targetErrors = ['READONLY', 'ECONNRESET', 'ETIMEDOUT'];
    return targetErrors.some(e => err.message.includes(e));
  },
};

/**
 * Initialize Redis connection
 * @returns {Promise<boolean>} Connection success
 */
async function connect() {
  if (redis && isConnected) {
    return true;
  }

  // Check if Redis is enabled
  if (process.env.REDIS_ENABLED === 'false') {
    logger.info('Redis disabled via REDIS_ENABLED=false, using in-memory fallback');
    return false;
  }

  try {
    redis = new Redis(REDIS_CONFIG);

    // Event handlers
    redis.on('connect', () => {
      logger.info('Redis connecting...');
    });

    redis.on('ready', () => {
      isConnected = true;
      connectionAttempts = 0;
      logger.info('Redis connected and ready', {
        host: REDIS_CONFIG.host,
        port: REDIS_CONFIG.port,
        db: REDIS_CONFIG.db
      });
    });

    redis.on('error', (err) => {
      logger.error('Redis error', { error: err.message });
    });

    redis.on('close', () => {
      isConnected = false;
      logger.warn('Redis connection closed');
    });

    redis.on('reconnecting', () => {
      connectionAttempts++;
      logger.info('Redis reconnecting...', { attempt: connectionAttempts });
    });

    // Wait for ready or error
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error('Redis connection timeout'));
      }, 10000);

      redis.once('ready', () => {
        clearTimeout(timeout);
        resolve();
      });

      redis.once('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    return true;

  } catch (error) {
    logger.warn('Redis connection failed, using in-memory fallback', { error: error.message });
    redis = null;
    isConnected = false;
    return false;
  }
}

/**
 * Get Redis client (for BullMQ)
 * @returns {Redis|null}
 */
function getClient() {
  return redis;
}

/**
 * Create a new Redis connection (for BullMQ workers)
 * BullMQ requires connection WITHOUT keyPrefix
 * @returns {Redis|null}
 */
function createConnection() {
  if (process.env.REDIS_ENABLED === 'false') {
    return null;
  }
  // BullMQ needs connection without keyPrefix
  return new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT) || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB) || 0,
    maxRetriesPerRequest: null, // Required for BullMQ
  });
}

/**
 * Check if Redis is available
 * @returns {boolean}
 */
function isAvailable() {
  return isConnected && redis !== null;
}

/**
 * Disconnect from Redis
 */
async function disconnect() {
  if (redis) {
    await redis.quit();
    redis = null;
    isConnected = false;
    logger.info('Redis disconnected');
  }
  if (subscriber) {
    await subscriber.quit();
    subscriber = null;
  }
}

// ============ CACHE OPERATIONS ============

/**
 * Get value from cache
 * @param {string} key
 * @returns {Promise<any|null>}
 */
async function get(key) {
  if (!isAvailable()) return null;
  try {
    const value = await redis.get(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Redis GET error', { key, error: error.message });
    return null;
  }
}

/**
 * Set value in cache with optional TTL
 * @param {string} key
 * @param {any} value
 * @param {number} ttlSeconds - Time to live in seconds (0 = no expiry)
 * @returns {Promise<boolean>}
 */
async function set(key, value, ttlSeconds = 0) {
  if (!isAvailable()) return false;
  try {
    const serialized = JSON.stringify(value);
    if (ttlSeconds > 0) {
      await redis.setex(key, ttlSeconds, serialized);
    } else {
      await redis.set(key, serialized);
    }
    return true;
  } catch (error) {
    logger.error('Redis SET error', { key, error: error.message });
    return false;
  }
}

/**
 * Delete key from cache
 * @param {string} key
 * @returns {Promise<boolean>}
 */
async function del(key) {
  if (!isAvailable()) return false;
  try {
    await redis.del(key);
    return true;
  } catch (error) {
    logger.error('Redis DEL error', { key, error: error.message });
    return false;
  }
}

/**
 * Delete keys matching pattern
 * @param {string} pattern - e.g., "cache:quotes:*"
 * @returns {Promise<number>} Number of deleted keys
 */
async function delPattern(pattern) {
  if (!isAvailable()) return 0;
  try {
    const keys = await redis.keys(pattern);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
    return keys.length;
  } catch (error) {
    logger.error('Redis DEL pattern error', { pattern, error: error.message });
    return 0;
  }
}

/**
 * Check if key exists
 * @param {string} key
 * @returns {Promise<boolean>}
 */
async function exists(key) {
  if (!isAvailable()) return false;
  try {
    return (await redis.exists(key)) === 1;
  } catch (error) {
    logger.error('Redis EXISTS error', { key, error: error.message });
    return false;
  }
}

/**
 * Get TTL of key in seconds
 * @param {string} key
 * @returns {Promise<number>} -2 if not exists, -1 if no expiry, else seconds
 */
async function ttl(key) {
  if (!isAvailable()) return -2;
  try {
    return await redis.ttl(key);
  } catch (error) {
    logger.error('Redis TTL error', { key, error: error.message });
    return -2;
  }
}

/**
 * Increment a counter
 * @param {string} key
 * @param {number} amount
 * @returns {Promise<number|null>}
 */
async function incr(key, amount = 1) {
  if (!isAvailable()) return null;
  try {
    if (amount === 1) {
      return await redis.incr(key);
    }
    return await redis.incrby(key, amount);
  } catch (error) {
    logger.error('Redis INCR error', { key, error: error.message });
    return null;
  }
}

/**
 * Set expiry on existing key
 * @param {string} key
 * @param {number} ttlSeconds
 * @returns {Promise<boolean>}
 */
async function expire(key, ttlSeconds) {
  if (!isAvailable()) return false;
  try {
    return (await redis.expire(key, ttlSeconds)) === 1;
  } catch (error) {
    logger.error('Redis EXPIRE error', { key, error: error.message });
    return false;
  }
}

// ============ HASH OPERATIONS ============

/**
 * Set hash field
 * @param {string} key
 * @param {string} field
 * @param {any} value
 * @returns {Promise<boolean>}
 */
async function hset(key, field, value) {
  if (!isAvailable()) return false;
  try {
    await redis.hset(key, field, JSON.stringify(value));
    return true;
  } catch (error) {
    logger.error('Redis HSET error', { key, field, error: error.message });
    return false;
  }
}

/**
 * Get hash field
 * @param {string} key
 * @param {string} field
 * @returns {Promise<any|null>}
 */
async function hget(key, field) {
  if (!isAvailable()) return null;
  try {
    const value = await redis.hget(key, field);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Redis HGET error', { key, field, error: error.message });
    return null;
  }
}

/**
 * Get all hash fields
 * @param {string} key
 * @returns {Promise<Object|null>}
 */
async function hgetall(key) {
  if (!isAvailable()) return null;
  try {
    const data = await redis.hgetall(key);
    if (!data || Object.keys(data).length === 0) return null;
    // Parse each value
    const result = {};
    for (const [field, value] of Object.entries(data)) {
      try {
        result[field] = JSON.parse(value);
      } catch {
        result[field] = value;
      }
    }
    return result;
  } catch (error) {
    logger.error('Redis HGETALL error', { key, error: error.message });
    return null;
  }
}

// ============ LIST OPERATIONS (for simple queues) ============

/**
 * Push to list (right side)
 * @param {string} key
 * @param {any} value
 * @returns {Promise<number|null>} List length
 */
async function rpush(key, value) {
  if (!isAvailable()) return null;
  try {
    return await redis.rpush(key, JSON.stringify(value));
  } catch (error) {
    logger.error('Redis RPUSH error', { key, error: error.message });
    return null;
  }
}

/**
 * Pop from list (left side)
 * @param {string} key
 * @returns {Promise<any|null>}
 */
async function lpop(key) {
  if (!isAvailable()) return null;
  try {
    const value = await redis.lpop(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.error('Redis LPOP error', { key, error: error.message });
    return null;
  }
}

// ============ UTILITY ============

/**
 * Get Redis connection status
 * @returns {Object}
 */
function getStatus() {
  return {
    connected: isConnected,
    available: isAvailable(),
    host: REDIS_CONFIG.host,
    port: REDIS_CONFIG.port,
    db: REDIS_CONFIG.db,
    prefix: REDIS_CONFIG.keyPrefix,
  };
}

/**
 * Ping Redis
 * @returns {Promise<boolean>}
 */
async function ping() {
  if (!isAvailable()) return false;
  try {
    const result = await redis.ping();
    return result === 'PONG';
  } catch {
    return false;
  }
}

module.exports = {
  connect,
  disconnect,
  getClient,
  createConnection,
  isAvailable,
  getStatus,
  ping,
  // Cache operations
  get,
  set,
  del,
  delPattern,
  exists,
  ttl,
  incr,
  expire,
  // Hash operations
  hset,
  hget,
  hgetall,
  // List operations
  rpush,
  lpop,
};
