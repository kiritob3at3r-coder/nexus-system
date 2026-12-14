/**
 * V4 Pool Lookup Service
 *
 * Queries the v4pools MongoDB collection (shared with the V4 pool indexer)
 * to resolve pool keys for Uniswap V4 swaps.
 *
 * The v4pools collection is populated by the nexus-v4-pools-api indexer
 * which listens to Initialize events from V4 PoolManager contracts.
 */

const mongoose = require('mongoose');
const ethers = require('ethers');

// Register a lightweight model on the existing v4pools collection.
// Uses the same DB connection as the trading bot (shared MongoDB).
const v4PoolSchema = new mongoose.Schema(
  {
    poolId: { type: String, required: true },
    chain: { type: String, required: true },
    currency0: { type: String, required: true },
    currency1: { type: String, required: true },
    fee: { type: Number, required: true },
    tickSpacing: { type: Number, required: true },
    hooks: { type: String, required: true },
    hasHooks: { type: Boolean },
    blockNumber: { type: Number },
    timestamp: { type: Date },
  },
  {
    collection: 'v4pools',
    timestamps: false,
    strict: false,
  }
);

// Avoid re-registering if hot-reloaded
const V4Pool = mongoose.models.V4Pool || mongoose.model('V4Pool', v4PoolSchema);

/**
 * Look up a pool by its 32-byte pool ID.
 * Used when DexScreener passes a V4 pool ID (64 hex chars) as the pair address.
 *
 * @param {string} poolId - The pool ID (with or without 0x prefix)
 * @param {string} chain - Chain name (e.g. 'base', 'ethereum')
 * @returns {object|null} Pool record or null
 */
async function lookupByPoolId(poolId, chain) {
  const normalized = poolId.toLowerCase();
  const record = await V4Pool.findOne({ poolId: normalized, chain }).lean();
  if (!record) {
    // Try without 0x prefix if provided with, or vice versa
    const alt = normalized.startsWith('0x') ? normalized.slice(2) : `0x${normalized}`;
    return await V4Pool.findOne({ poolId: alt, chain }).lean();
  }
  return record;
}

/**
 * Look up pool(s) by token pair.
 * Tries both orderings since we don't know which is currency0/currency1.
 * Returns the most recently created pool (highest blockNumber) if multiple exist.
 *
 * @param {string} tokenAddress - The non-native token address
 * @param {string} wethAddress - The WETH/native wrapped token address
 * @param {string} chain - Chain name
 * @returns {object|null} Best pool record or null
 */
async function lookupByTokenPair(tokenAddress, wethAddress, chain) {
  const tokenLower = tokenAddress.toLowerCase();
  const wethLower = wethAddress.toLowerCase();

  // Query both orderings
  const pools = await V4Pool.find({
    chain,
    $or: [
      { currency0: tokenLower, currency1: wethLower },
      { currency0: wethLower, currency1: tokenLower },
    ],
  })
    .sort({ blockNumber: -1 })
    .limit(5)
    .lean();

  if (!pools || pools.length === 0) return null;

  // If multiple pools, prefer the one with highest blockNumber (newest)
  return pools[0];
}

/**
 * Look up ALL pools for a token pair (up to 10).
 * Used by the V4 router to compare pools by quote output and pick the most liquid one.
 *
 * @param {string} tokenAddress - The non-native token address
 * @param {string} wethAddress - The WETH/native wrapped token address
 * @param {string} chain - Chain name
 * @returns {Array} Array of pool records (may be empty)
 */
async function lookupAllByTokenPair(tokenAddress, wethAddress, chain) {
  const tokenLower = tokenAddress.toLowerCase();
  const wethLower = wethAddress.toLowerCase();

  const pools = await V4Pool.find({
    chain,
    $or: [
      { currency0: tokenLower, currency1: wethLower },
      { currency0: wethLower, currency1: tokenLower },
    ],
  })
    .sort({ blockNumber: -1 })
    .limit(10)
    .lean();

  return pools || [];
}

/**
 * Convert a DB record into a pool key object suitable for the V4 router.
 *
 * @param {object} record - MongoDB pool record
 * @returns {{ currency0: string, currency1: string, fee: number, tickSpacing: number, hooks: string }}
 */
function buildPoolKeyFromRecord(record) {
  return {
    currency0: ethers.getAddress(record.currency0),
    currency1: ethers.getAddress(record.currency1),
    fee: record.fee,
    tickSpacing: record.tickSpacing,
    hooks: ethers.getAddress(record.hooks),
  };
}

module.exports = {
  lookupByPoolId,
  lookupByTokenPair,
  lookupAllByTokenPair,
  buildPoolKeyFromRecord,
  V4Pool,
};
