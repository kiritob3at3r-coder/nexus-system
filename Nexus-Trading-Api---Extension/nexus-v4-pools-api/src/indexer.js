require('dotenv').config();
const { ethers } = require('ethers');
const WebSocket = require('ws');
const config = require('./config');
const { V4Pool, SentToken, connectDB, disconnectDB } = require('./db');
const { decodeInitializeEvent, getProvider, sleep, formatRange, INITIALIZE_EVENT_ABI } = require('./utils');

// ─── Nexus WebSocket Notification System ──────────────────────────────

const NEXUS_WS_URL = 'wss://ws.nexus-aio.com/ws-feed';

// Hook address to ignore (don't notify for pools with this hook)
const IGNORED_HOOK = '0xb429d62f8f3bffb98cdb9569533ea23bf0ba28cc';

// Common base tokens to ignore (these are not "new" tokens)
const BASE_COMMON_TOKENS = new Set([
  '0x4200000000000000000000000000000000000006', // WETH
  '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', // USDC
  '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2', // USDT
  '0x50c5725949a6f0c72e6c4a641f24049a917db0cb', // DAI
  '0x0000000000000000000000000000000000000000', // Native ETH (address(0))
]);

// ERC20 ABI for fetching token metadata
const ERC20_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
];

// WebSocket client state
let nexusWs = null;
let wsReconnectTimeout = null;
let wsConnected = false;

// Queue for pending notifications (when WS is disconnected)
const pendingNotifications = [];

/**
 * Connect to Nexus WebSocket with auto-reconnect
 */
function connectNexusWs() {
  if (wsReconnectTimeout) {
    clearTimeout(wsReconnectTimeout);
    wsReconnectTimeout = null;
  }

  console.log('[NEXUS-WS] Connecting to', NEXUS_WS_URL);
  nexusWs = new WebSocket(NEXUS_WS_URL);

  nexusWs.on('open', () => {
    console.log('[NEXUS-WS] Connected');
    wsConnected = true;

    // Flush pending notifications
    flushPendingNotifications();
  });

  nexusWs.on('close', () => {
    console.warn('[NEXUS-WS] Disconnected, reconnecting in 5s...');
    wsConnected = false;
    wsReconnectTimeout = setTimeout(connectNexusWs, 5000);
  });

  nexusWs.on('error', (err) => {
    console.error('[NEXUS-WS] Error:', err.message);
    wsConnected = false;
  });
}

/**
 * Flush pending notifications when WS reconnects
 */
async function flushPendingNotifications() {
  if (pendingNotifications.length === 0) return;

  console.log(`[NEXUS-WS] Flushing ${pendingNotifications.length} pending notifications...`);

  // Get a provider for metadata lookups
  const provider = new ethers.JsonRpcProvider(config.chains.base.realtimeRpcUrl || config.chains.base.rpcUrl);

  while (pendingNotifications.length > 0 && wsConnected) {
    const notification = pendingNotifications.shift();
    let { payload, tokenAddress, poolId, needsMetadata } = notification;

    // Fetch metadata if needed (for missed notifications from startup check)
    if (needsMetadata) {
      const { name, symbol } = await fetchTokenMetadata(tokenAddress, provider);
      payload = { ...payload, name, symbol };
    }

    const sent = sendToNexusRaw(payload);
    if (sent) {
      // Record in database
      await SentToken.create({
        tokenAddress,
        chain: 'base',
        symbol: payload.symbol,
        name: payload.name,
        poolId,
      }).catch(() => {}); // Ignore duplicate errors

      console.log(`[NEXUS] FLUSHED: ${payload.symbol} (${payload.name}) - ${tokenAddress}`);
    } else {
      // Put back in queue if send failed
      pendingNotifications.unshift({ payload, tokenAddress, poolId, needsMetadata: false });
      break;
    }

    // Small delay between sends to avoid flooding
    await sleep(100);
  }
}

/**
 * Raw send to WebSocket (no queuing)
 */
function sendToNexusRaw(data) {
  if (nexusWs && wsConnected && nexusWs.readyState === WebSocket.OPEN) {
    nexusWs.send(JSON.stringify(data));
    return true;
  }
  return false;
}

/**
 * Send message to Nexus WebSocket (with queuing if disconnected)
 */
function sendToNexus(data, tokenAddress, poolId) {
  if (nexusWs && wsConnected && nexusWs.readyState === WebSocket.OPEN) {
    nexusWs.send(JSON.stringify(data));
    return true;
  }

  // Queue for later if not connected
  console.warn(`[NEXUS-WS] Not connected, queuing notification for ${tokenAddress.slice(0, 18)}...`);
  pendingNotifications.push({ payload: data, tokenAddress, poolId });
  return false; // Will be sent later
}

/**
 * Fetch token name and symbol from contract
 */
async function fetchTokenMetadata(tokenAddress, provider) {
  try {
    const contract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    const [name, symbol] = await Promise.all([
      contract.name().catch(() => 'Unknown Token'),
      contract.symbol().catch(() => 'UNKNOWN'),
    ]);
    return { name, symbol };
  } catch {
    return { name: 'Unknown Token', symbol: 'UNKNOWN' };
  }
}

/**
 * Identify the "new" token in a pool (not WETH/USDC/etc)
 * Returns null if both tokens are common or neither is identifiable
 */
function identifyNewToken(pool) {
  const c0 = pool.currency0.toLowerCase();
  const c1 = pool.currency1.toLowerCase();

  const c0Common = BASE_COMMON_TOKENS.has(c0);
  const c1Common = BASE_COMMON_TOKENS.has(c1);

  // If one is common and one is not, return the non-common one
  if (c0Common && !c1Common) return c1;
  if (c1Common && !c0Common) return c0;

  // Both common or both new - can't determine
  return null;
}

/**
 * Process a new pool and notify Nexus if applicable (Base chain only)
 */
async function notifyNewToken(pool, provider) {
  // Only Base chain
  if (pool.chain !== 'base') return;

  // Skip if hook is the ignored address
  if (pool.hooks.toLowerCase() === IGNORED_HOOK) {
    console.log(`[NEXUS] Skipping pool with ignored hook: ${pool.poolId.slice(0, 18)}...`);
    return;
  }

  // Identify the new token
  const newTokenAddress = identifyNewToken(pool);
  if (!newTokenAddress) {
    console.log(`[NEXUS] Cannot identify new token in pool: ${pool.poolId.slice(0, 18)}...`);
    return;
  }

  // Check if already sent
  const existing = await SentToken.findOne({
    tokenAddress: newTokenAddress,
    chain: 'base',
  }).lean();

  if (existing) {
    console.log(`[NEXUS] Token already sent: ${newTokenAddress.slice(0, 18)}...`);
    return;
  }

  // Fetch token metadata
  const { name, symbol } = await fetchTokenMetadata(newTokenAddress, provider);

  // Send to Nexus WebSocket
  const payload = {
    source: 'riskdeploys',
    contract: newTokenAddress,
    symbol,
    name,
    chain: 'base',
  };

  const sent = sendToNexus(payload, newTokenAddress, pool.poolId);

  if (sent) {
    // Record in database immediately if sent
    await SentToken.create({
      tokenAddress: newTokenAddress,
      chain: 'base',
      symbol,
      name,
      poolId: pool.poolId,
    });

    console.log(`[NEXUS] SENT: ${symbol} (${name}) - ${newTokenAddress}`);
  } else {
    console.log(`[NEXUS] QUEUED: ${symbol} (${name}) - ${newTokenAddress}`);
  }
}

/**
 * Check for missed notifications on startup
 * Only checks pools from the last 1 hour to catch tokens missed during restarts
 * Limits to 100 tokens max to avoid flooding
 */
async function checkMissedNotifications() {
  console.log('[NEXUS] Checking for missed notifications (last 1h, max 100)...');

  try {
    // Only check pools from the last 1 hour (for restart recovery)
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    // Get recent Base pools with non-ignored hooks, sorted by most recent first
    const basePools = await V4Pool.find({
      chain: 'base',
      hooks: { $ne: IGNORED_HOOK },
      createdAt: { $gte: oneHourAgo },
    })
      .sort({ createdAt: -1 })
      .limit(1000) // Check at most 1000 pools
      .lean();

    console.log(`[NEXUS] Found ${basePools.length} recent Base pools to check`);

    if (basePools.length === 0) {
      console.log('[NEXUS] No recent pools to check');
      return;
    }

    // Get all already-sent tokens
    const sentTokens = await SentToken.find({ chain: 'base' }).lean();
    const sentSet = new Set(sentTokens.map(t => t.tokenAddress));

    let missedCount = 0;
    const MAX_MISSED = 100; // Limit to avoid flooding

    for (const pool of basePools) {
      if (missedCount >= MAX_MISSED) break;

      const newTokenAddress = identifyNewToken(pool);
      if (!newTokenAddress) continue;

      // Skip if already sent
      if (sentSet.has(newTokenAddress)) continue;

      // Queue this token for notification
      const payload = {
        source: 'riskdeploys',
        contract: newTokenAddress,
        symbol: 'UNKNOWN',
        name: 'Unknown Token',
        chain: 'base',
      };

      pendingNotifications.push({
        payload,
        tokenAddress: newTokenAddress,
        poolId: pool.poolId,
        needsMetadata: true, // Flag to fetch metadata when sending
      });

      missedCount++;
    }

    if (missedCount > 0) {
      console.log(`[NEXUS] Found ${missedCount} missed tokens, queued for notification`);
      // Trigger flush now that we have items queued
      flushPendingNotifications();
    } else {
      console.log('[NEXUS] No missed notifications');
    }
  } catch (err) {
    console.error('[NEXUS] Error checking missed notifications:', err.message);
  }
}

/**
 * Get the block to start backfilling from for a given chain.
 * Uses the latest indexed block in DB, or falls back to the deploy block.
 */
async function getStartBlock(chain) {
  const latest = await V4Pool.findOne({ chain })
    .sort({ blockNumber: -1 })
    .select('blockNumber')
    .lean();

  if (latest) {
    return latest.blockNumber + 1;
  }

  return config.chains[chain].deployBlock;
}

/**
 * Fetch Initialize event logs for a block range using eth_getLogs
 */
async function fetchLogs(provider, poolManagerAddress, fromBlock, toBlock) {
  const logs = await provider.getLogs({
    address: poolManagerAddress,
    topics: [config.initializeEventTopic],
    fromBlock,
    toBlock,
  });
  return logs;
}

/**
 * Store decoded pool records in MongoDB.
 * Uses ordered:false to skip duplicates (unique index on poolId+chain).
 */
async function storePools(pools) {
  if (pools.length === 0) return 0;

  try {
    const result = await V4Pool.insertMany(pools, { ordered: false });
    return result.length;
  } catch (error) {
    if (error.code === 11000 || error.writeErrors) {
      const inserted = error.insertedDocs ? error.insertedDocs.length : 0;
      const dupes = error.writeErrors ? error.writeErrors.length : 0;
      if (dupes > 0) {
        console.log(`  [SKIP] ${dupes} duplicate pools skipped`);
      }
      return inserted;
    }
    throw error;
  }
}

/**
 * Fetch block timestamps for a set of block numbers.
 * Batches requests to avoid rate limits.
 */
async function fetchBlockTimestamps(provider, blockNumbers) {
  const unique = [...new Set(blockNumbers)];
  const timestamps = {};

  const batchSize = 20;
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (bn) => {
        try {
          const block = await provider.getBlock(bn);
          return { blockNumber: bn, timestamp: block ? block.timestamp : null };
        } catch {
          return { blockNumber: bn, timestamp: null };
        }
      })
    );
    results.forEach((r) => {
      if (r.timestamp !== null) {
        timestamps[r.blockNumber] = new Date(r.timestamp * 1000);
      }
    });
    if (i + batchSize < unique.length) await sleep(100);
  }

  return timestamps;
}

/**
 * Process a batch of logs: decode, optionally fetch timestamps, store.
 * skipTimestamps=true for backfill (fast), false for real-time.
 * notifyNexus=true for real-time mode to send new tokens to Nexus WS.
 */
async function processLogs(logs, chainName, provider, skipTimestamps = false, notifyNexus = false) {
  const pools = [];
  for (const log of logs) {
    try {
      const pool = decodeInitializeEvent(log, chainName);
      pools.push(pool);
    } catch (err) {
      console.error(`  [ERROR] Failed to decode log in tx ${log.transactionHash}:`, err.message);
    }
  }

  if (pools.length === 0) return 0;

  if (!skipTimestamps) {
    const blockNumbers = pools.map((p) => p.blockNumber);
    const timestamps = await fetchBlockTimestamps(provider, blockNumbers);
    pools.forEach((p) => {
      p.timestamp = timestamps[p.blockNumber] || null;
    });
  }

  const inserted = await storePools(pools);

  // Notify Nexus for new tokens in real-time mode
  if (notifyNexus && inserted > 0) {
    for (const pool of pools) {
      await notifyNewToken(pool, provider);
    }
  }

  return inserted;
}

/**
 * Historical backfill for a single chain.
 * Uses Alchemy RPCs for the heavy lifting.
 */
async function backfillChain(chainName) {
  const chainConfig = config.chains[chainName];
  const provider = getProvider(chainName);
  const batchSize = config.indexer.batchSize;

  const startBlock = await getStartBlock(chainName);
  const currentBlock = await provider.getBlockNumber();

  if (startBlock > currentBlock) {
    console.log(`[${chainName.toUpperCase()}] Already up to date (block ${currentBlock})`);
    return currentBlock;
  }

  const dbCount = await V4Pool.countDocuments({ chain: chainName });
  console.log(`[${chainName.toUpperCase()}] Backfill: ${formatRange(startBlock, currentBlock)} (${dbCount} already in DB)`);
  console.log(`[${chainName.toUpperCase()}] PoolManager: ${chainConfig.poolManager}`);

  let totalPools = dbCount;
  let from = startBlock;

  while (from <= currentBlock) {
    const to = Math.min(from + batchSize - 1, currentBlock);

    try {
      const logs = await fetchLogs(provider, chainConfig.poolManager, from, to);

      if (logs.length > 0) {
        const inserted = await processLogs(logs, chainName, provider, true);
        totalPools += inserted;
        console.log(
          `[${chainName.toUpperCase()}] ${formatRange(from, to)} — ${logs.length} events, ${inserted} new (total: ${totalPools})`
        );
      } else {
        const batchNum = Math.floor((from - startBlock) / batchSize);
        if (batchNum % 50 === 0) {
          const pct = (((from - startBlock) / (currentBlock - startBlock)) * 100).toFixed(1);
          console.log(`[${chainName.toUpperCase()}] ${formatRange(from, to)} — ${pct}% complete`);
        }
      }
    } catch (err) {
      if (err.code === 'SERVER_ERROR' || err.code === 429 || err.message.includes('rate') || err.message.includes('limit')) {
        console.warn(`[${chainName.toUpperCase()}] Rate limited at block ${from}, waiting 5s...`);
        await sleep(5000);
        continue;
      }
      console.error(`[${chainName.toUpperCase()}] Error at ${formatRange(from, to)}:`, err.message);
      await sleep(2000);
    }

    from = to + 1;
    await sleep(config.indexer.batchDelay);
  }

  console.log(`[${chainName.toUpperCase()}] Backfill complete. Total new pools: ${totalPools}`);
  return currentBlock;
}

// ─── Real-time: WebSocket subscription ───────────────────────────────

/**
 * Subscribe to Initialize events via WebSocket on self-hosted node.
 * Returns the WebSocketProvider so caller can manage reconnection.
 */
async function wsSubscribeChain(chainName) {
  const chainConfig = config.chains[chainName];
  const wsUrl = chainConfig.wsUrl;
  const tag = chainName.toUpperCase();

  // HTTP provider on self-hosted node for timestamp lookups
  const httpProvider = new ethers.JsonRpcProvider(chainConfig.realtimeRpcUrl);

  const contract = new ethers.Contract(
    chainConfig.poolManager,
    INITIALIZE_EVENT_ABI,
    { provider: null } // we'll attach below
  );

  async function connect() {
    console.log(`[${tag}] WS connecting to ${wsUrl}...`);
    const wsProvider = new ethers.WebSocketProvider(wsUrl);

    // Wait for the provider to be ready
    await wsProvider.ready;
    console.log(`[${tag}] WS connected`);

    const attached = contract.connect(wsProvider);

    attached.on('Initialize', async (id, currency0, currency1, fee, tickSpacing, hooks, sqrtPriceX96, tick, event) => {
      try {
        const log = event.log;
        const pool = decodeInitializeEvent(log, chainName);

        // Fetch timestamp
        try {
          const block = await httpProvider.getBlock(pool.blockNumber);
          pool.timestamp = block ? new Date(block.timestamp * 1000) : null;
        } catch {
          pool.timestamp = null;
        }

        const inserted = await storePools([pool]);
        if (inserted > 0) {
          console.log(`[${tag}] WS NEW: pool ${pool.poolId.slice(0, 18)}... | hooks=${pool.hasHooks} | fee=${pool.fee} | block=${pool.blockNumber}`);

          // Notify Nexus for new Base tokens
          await notifyNewToken(pool, httpProvider);
        }
      } catch (err) {
        console.error(`[${tag}] WS event processing error:`, err.message);
      }
    });

    // Handle disconnection
    wsProvider.websocket.on('close', () => {
      console.warn(`[${tag}] WS disconnected, reconnecting in 5s...`);
      setTimeout(() => connect().catch((err) => {
        console.error(`[${tag}] WS reconnect failed:`, err.message);
        // Fall through — next attempt from the close handler of the new connection
        setTimeout(() => connect().catch(() => {}), 10000);
      }), 5000);
    });

    wsProvider.websocket.on('error', (err) => {
      console.error(`[${tag}] WS error:`, err.message);
    });

    return wsProvider;
  }

  return connect();
}

// ─── Real-time: HTTP polling fallback (self-hosted RPCs) ─────────────

/**
 * Poll for new Initialize events using self-hosted HTTP RPC.
 * Used as fallback when WebSocket is unavailable.
 */
async function pollChainRealtime(chainName, lastBlock) {
  const chainConfig = config.chains[chainName];
  const rpcUrl = chainConfig.realtimeRpcUrl || chainConfig.rpcUrl;
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  let fromBlock = lastBlock + 1;
  const tag = chainName.toUpperCase();

  console.log(`[${tag}] HTTP polling from block ${fromBlock} using ${rpcUrl}`);

  while (true) {
    try {
      const currentBlock = await provider.getBlockNumber();

      if (fromBlock <= currentBlock) {
        const logs = await fetchLogs(provider, chainConfig.poolManager, fromBlock, currentBlock);

        if (logs.length > 0) {
          const inserted = await processLogs(logs, chainName, provider, false, true); // notifyNexus=true
          if (inserted > 0) {
            console.log(`[${tag}] POLL NEW: ${inserted} pool(s) in blocks ${formatRange(fromBlock, currentBlock)}`);
          }
        }

        fromBlock = currentBlock + 1;
      }
    } catch (err) {
      console.error(`[${tag}] Poll error:`, err.message);
    }

    await sleep(config.indexer.pollInterval);
  }
}

// ─── Main ────────────────────────────────────────────────────────────

async function main() {
  console.log('=== Uniswap V4 Pool Indexer ===');
  console.log(`Chains: ${Object.keys(config.chains).join(', ')}`);
  console.log(`Batch size: ${config.indexer.batchSize}`);
  console.log(`Poll interval: ${config.indexer.pollInterval}ms`);
  console.log('');

  await connectDB();

  // Nexus WebSocket disabled — no WS server exists yet
  // connectNexusWs();

  // NOTE: Disabled - only send tokens detected in real-time, not historical
  // await checkMissedNotifications();

  // Backfill all chains sequentially using Alchemy RPCs
  const lastBlocks = {};
  for (const chainName of Object.keys(config.chains)) {
    try {
      lastBlocks[chainName] = await backfillChain(chainName);
    } catch (err) {
      console.error(`[${chainName.toUpperCase()}] Backfill failed:`, err.message);
      lastBlocks[chainName] = config.chains[chainName].deployBlock;
    }
  }

  console.log('');
  console.log('=== Backfill complete, starting real-time monitoring (self-hosted RPCs) ===');

  // Print stats
  for (const chainName of Object.keys(config.chains)) {
    const count = await V4Pool.countDocuments({ chain: chainName });
    const hooksCount = await V4Pool.countDocuments({ chain: chainName, hasHooks: true });
    console.log(`[${chainName.toUpperCase()}] ${count} pools indexed (${hooksCount} with hooks)`);
  }
  console.log('');

  // Start real-time monitoring — try WebSocket, fall back to HTTP polling
  const monitors = Object.keys(config.chains).map(async (chainName) => {
    const chainConfig = config.chains[chainName];
    const tag = chainName.toUpperCase();

    if (chainConfig.wsUrl) {
      try {
        // First, do a quick catch-up poll using self-hosted HTTP to cover any blocks
        // between end of backfill and now
        const rpcUrl = chainConfig.realtimeRpcUrl || chainConfig.rpcUrl;
        const httpProvider = new ethers.JsonRpcProvider(rpcUrl);
        const currentBlock = await httpProvider.getBlockNumber();
        const fromBlock = lastBlocks[chainName] + 1;

        if (fromBlock <= currentBlock) {
          console.log(`[${tag}] Catching up ${formatRange(fromBlock, currentBlock)} before WS...`);
          const logs = await fetchLogs(httpProvider, chainConfig.poolManager, fromBlock, currentBlock);
          if (logs.length > 0) {
            const inserted = await processLogs(logs, chainName, httpProvider, false, true); // notifyNexus=true
            console.log(`[${tag}] Catch-up: ${inserted} pools`);
          }
        }

        await wsSubscribeChain(chainName);
        console.log(`[${tag}] Real-time via WebSocket`);
      } catch (err) {
        console.warn(`[${tag}] WS failed (${err.message}), falling back to HTTP polling`);
        await pollChainRealtime(chainName, lastBlocks[chainName]);
      }
    } else {
      await pollChainRealtime(chainName, lastBlocks[chainName]);
    }
  });

  await Promise.all(monitors);
}

// Graceful shutdown
function gracefulShutdown() {
  console.log('\nShutting down indexer...');

  // Close Nexus WebSocket
  if (wsReconnectTimeout) clearTimeout(wsReconnectTimeout);
  if (nexusWs) {
    nexusWs.removeAllListeners();
    nexusWs.close();
  }

  disconnectDB().then(() => process.exit(0));
}

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
