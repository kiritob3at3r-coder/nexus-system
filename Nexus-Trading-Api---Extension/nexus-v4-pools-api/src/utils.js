const { ethers } = require('ethers');
const config = require('./config');

// ABI for decoding Initialize event data (non-indexed params)
// event Initialize(PoolId indexed id, Currency indexed currency0, Currency indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)
const INITIALIZE_EVENT_ABI = [
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
];

const iface = new ethers.Interface(INITIALIZE_EVENT_ABI);

/**
 * Decode an Initialize event log into a pool record
 */
function decodeInitializeEvent(log, chain) {
  const parsed = iface.parseLog({
    topics: log.topics,
    data: log.data,
  });

  const hooks = parsed.args.hooks.toLowerCase();
  const NO_HOOKS = '0x0000000000000000000000000000000000000000';

  return {
    poolId: parsed.args.id,
    chain,
    currency0: parsed.args.currency0.toLowerCase(),
    currency1: parsed.args.currency1.toLowerCase(),
    fee: Number(parsed.args.fee),
    tickSpacing: Number(parsed.args.tickSpacing),
    hooks,
    hasHooks: hooks !== NO_HOOKS,
    sqrtPriceX96: parsed.args.sqrtPriceX96.toString(),
    initialTick: Number(parsed.args.tick),
    blockNumber: typeof log.blockNumber === 'string'
      ? parseInt(log.blockNumber, 16)
      : Number(log.blockNumber),
    txHash: log.transactionHash,
  };
}

/**
 * Create a JSON-RPC provider for a chain
 */
function getProvider(chainName) {
  const chainConfig = config.chains[chainName];
  if (!chainConfig) throw new Error(`Unknown chain: ${chainName}`);
  return new ethers.JsonRpcProvider(chainConfig.rpcUrl);
}

/**
 * Sleep for ms milliseconds
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Format block range for logging
 */
function formatRange(from, to) {
  return `${from.toLocaleString()} -> ${to.toLocaleString()}`;
}

module.exports = {
  decodeInitializeEvent,
  getProvider,
  sleep,
  formatRange,
  INITIALIZE_EVENT_ABI,
};
