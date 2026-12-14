require('dotenv').config();

const config = {
  mongodb: {
    uri: process.env.MONGODB_URI,
  },

  server: {
    port: parseInt(process.env.PORT, 10) || 7778,
  },

  indexer: {
    batchSize: parseInt(process.env.BATCH_SIZE, 10) || 10000,
    pollInterval: parseInt(process.env.POLL_INTERVAL, 10) || 15000,
    batchDelay: 250, // ms between batches to avoid rate limits
  },

  // Uniswap V4 PoolManager Initialize event
  // event Initialize(PoolId indexed id, Currency indexed currency0, Currency indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)
  initializeEventTopic: '0xdd466e674ea557f56295e2d0218a125ea4b4f0f6f3307b95f85e6110838d6438',

  chains: {
    ethereum: {
      chainId: 1,
      name: 'ethereum',
      poolManager: '0x000000000004444c5dc75cB358380D2e3dE08A90',
      rpcUrl: process.env.RPC_ETHEREUM,
      realtimeRpcUrl: process.env.RT_RPC_ETHEREUM,
      wsUrl: process.env.RT_WS_ETHEREUM,
      deployBlock: 21800000,
      blockTime: 12,
    },
    base: {
      chainId: 8453,
      name: 'base',
      poolManager: '0x498581fF718922c3f8e6A244956aF099B2652b2b',
      rpcUrl: process.env.RPC_BASE,
      realtimeRpcUrl: process.env.RT_RPC_BASE,
      wsUrl: process.env.RT_WS_BASE,
      deployBlock: 26300000,
      blockTime: 2,
    },
  },
};

module.exports = config;
