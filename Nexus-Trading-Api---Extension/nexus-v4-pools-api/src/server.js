require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const config = require('./config');
const { V4Pool, connectDB, disconnectDB } = require('./db');

const app = express();

// --- Routes ---

// Health check: DB status + last indexed block per chain
app.get('/api/v4/health', async (req, res) => {
  try {
    const dbState = mongoose.connection.readyState; // 1 = connected
    const chains = {};

    for (const chainName of Object.keys(config.chains)) {
      const latest = await V4Pool.findOne({ chain: chainName })
        .sort({ blockNumber: -1 })
        .select('blockNumber timestamp')
        .lean();
      const count = await V4Pool.countDocuments({ chain: chainName });

      chains[chainName] = {
        totalPools: count,
        lastBlock: latest ? latest.blockNumber : null,
        lastTimestamp: latest ? latest.timestamp : null,
      };
    }

    res.json({
      status: dbState === 1 ? 'ok' : 'degraded',
      db: dbState === 1 ? 'connected' : 'disconnected',
      chains,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Stats: total pools per chain, hooks distribution
app.get('/api/v4/stats', async (req, res) => {
  try {
    const stats = {};

    for (const chainName of Object.keys(config.chains)) {
      const total = await V4Pool.countDocuments({ chain: chainName });
      const withHooks = await V4Pool.countDocuments({ chain: chainName, hasHooks: true });
      const withoutHooks = total - withHooks;

      // Fee distribution
      const feeDist = await V4Pool.aggregate([
        { $match: { chain: chainName } },
        { $group: { _id: '$fee', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]);

      stats[chainName] = {
        total,
        withHooks,
        withoutHooks,
        hooksPercent: total > 0 ? ((withHooks / total) * 100).toFixed(1) + '%' : '0%',
        topFees: feeDist.map((f) => ({ fee: f._id, count: f.count })),
      };
    }

    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get pool by poolId (DexScreener lookup)
app.get('/api/v4/pool/:poolId', async (req, res) => {
  try {
    const { poolId } = req.params;
    const chain = req.query.chain || null;

    const query = { poolId: poolId.toLowerCase() };
    if (chain) query.chain = chain.toLowerCase();

    const pool = await V4Pool.findOne(query).lean();

    if (!pool) {
      return res.status(404).json({ error: 'Pool not found' });
    }

    res.json(pool);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List pools with filters
app.get('/api/v4/pools', async (req, res) => {
  try {
    const {
      chain,
      hasHooks,
      limit = 50,
      offset = 0,
      sort = '-blockNumber',
    } = req.query;

    const query = {};
    if (chain) query.chain = chain.toLowerCase();
    if (hasHooks !== undefined) query.hasHooks = hasHooks === 'true';

    const parsedLimit = Math.min(parseInt(limit, 10) || 50, 500);
    const parsedOffset = parseInt(offset, 10) || 0;

    // Build sort object from string like "-blockNumber" or "timestamp"
    const sortObj = {};
    if (sort.startsWith('-')) {
      sortObj[sort.slice(1)] = -1;
    } else {
      sortObj[sort] = 1;
    }

    const [pools, total] = await Promise.all([
      V4Pool.find(query)
        .sort(sortObj)
        .skip(parsedOffset)
        .limit(parsedLimit)
        .lean(),
      V4Pool.countDocuments(query),
    ]);

    res.json({
      pools,
      total,
      limit: parsedLimit,
      offset: parsedOffset,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Find pools by token pair
app.get('/api/v4/pools/pair', async (req, res) => {
  try {
    const { token0, token1, chain } = req.query;

    if (!token0 || !token1) {
      return res.status(400).json({ error: 'Both token0 and token1 are required' });
    }

    const t0 = token0.toLowerCase();
    const t1 = token1.toLowerCase();

    // Search both orderings since currency0 < currency1 in V4
    const query = {
      $or: [
        { currency0: t0, currency1: t1 },
        { currency0: t1, currency1: t0 },
      ],
    };
    if (chain) query.chain = chain.toLowerCase();

    const pools = await V4Pool.find(query).sort({ blockNumber: -1 }).lean();

    res.json({ pools, total: pools.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Common base tokens per chain (ignored as search input, preferred as pair)
const BASE_TOKENS = {
  base: {
    weth: '0x4200000000000000000000000000000000000006',
    usdc: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    usdt: '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2',
  },
  ethereum: {
    weth: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    usdt: '0xdac17f958d2ee523a2206206994597c13d831ec7',
  },
};

// Find pool by single token address (for new token lookups)
// Returns the WETH pair if multiple pools exist
app.get('/api/v4/pool/token/:tokenAddress', async (req, res) => {
  try {
    const tokenAddress = req.params.tokenAddress.toLowerCase();
    const chain = (req.query.chain || 'base').toLowerCase();

    // Validate chain
    if (!BASE_TOKENS[chain]) {
      return res.status(400).json({ error: `Unsupported chain: ${chain}` });
    }

    // Reject common tokens as search input (would return too many results)
    const ignoredTokens = Object.values(BASE_TOKENS[chain]);
    if (ignoredTokens.includes(tokenAddress)) {
      return res.status(400).json({
        error: 'Cannot search by common tokens (WETH, USDC, USDT). Use a specific token address.'
      });
    }

    // Find pools where token is currency0 or currency1
    const pools = await V4Pool.find({
      chain,
      $or: [
        { currency0: tokenAddress },
        { currency1: tokenAddress },
      ],
    }).sort({ blockNumber: -1 }).lean();

    if (pools.length === 0) {
      return res.status(404).json({ error: 'No pool found for this token' });
    }

    // Single pool - return it
    if (pools.length === 1) {
      return res.json(pools[0]);
    }

    // Multiple pools - prefer WETH pair
    const weth = BASE_TOKENS[chain].weth;
    const wethPool = pools.find(p => p.currency0 === weth || p.currency1 === weth);

    if (wethPool) {
      return res.json(wethPool);
    }

    // No WETH pair, try USDC
    const usdc = BASE_TOKENS[chain].usdc;
    const usdcPool = pools.find(p => p.currency0 === usdc || p.currency1 === usdc);

    if (usdcPool) {
      return res.json(usdcPool);
    }

    // Fallback to most recent pool
    return res.json(pools[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Start server ---

async function startServer() {
  await connectDB();

  app.listen(config.server.port, () => {
    console.log(`[SERVER] V4 Pools API running on port ${config.server.port}`);
    console.log(`[SERVER] Endpoints:`);
    console.log(`  GET /api/v4/health`);
    console.log(`  GET /api/v4/stats`);
    console.log(`  GET /api/v4/pool/:poolId?chain=`);
    console.log(`  GET /api/v4/pool/token/:tokenAddress?chain=`);
    console.log(`  GET /api/v4/pools?chain=&hasHooks=&limit=&offset=&sort=`);
    console.log(`  GET /api/v4/pools/pair?token0=&token1=&chain=`);
  });
}

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\nShutting down server...');
  await disconnectDB();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\nShutting down server...');
  await disconnectDB();
  process.exit(0);
});

startServer().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
