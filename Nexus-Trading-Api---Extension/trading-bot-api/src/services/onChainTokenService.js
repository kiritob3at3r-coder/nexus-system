/**
 * On-Chain Token Service
 *
 * Discovers trading pairs on-chain across V2/V3 DEXes and calculates
 * token prices from liquidity pool data. Used as fallback when DexScreener
 * data is unavailable (delisted tokens, low volume, etc.).
 *
 * Adapted from tokenInfo.js reference script (ethers v5 → v6).
 */

const ethers = require('ethers');
const logger = require('../utils/logger');
const chainsConfig = require('../config/chains');
const { getPriceForChain } = require('./priceCacheService');
const redisService = require('./redisService');
const evmTrading = require('../scripts/evm');

// ============ ABIs ============

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function decimals() view returns (uint8)'
];

const V3_POOL_ABI = [
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
  'function token0() view returns (address)'
];

// ============ Constants ============

// Currency keys that are stablecoins (price already in USD, no native multiplier needed)
const STABLE_CURRENCIES = new Set(['USDT', 'USDC', 'DAI', 'BUSD', 'USDt']);

// DEX versions we support for pair discovery (skip v4, lb, aggregator, amm)
const SUPPORTED_VERSIONS = new Set(['v2', 'v3']);

const CACHE_TTL = 300;       // 5 minutes
const SCAN_TIMEOUT = 10000;  // 10 seconds

// ============ Pair Discovery ============

/**
 * Discover all V2/V3 pairs for a token across all configured DEXes and currencies.
 * All factory calls run in parallel via Promise.allSettled.
 *
 * @param {string} chain - Chain key (e.g. 'ethereum', 'bsc')
 * @param {string} tokenAddress - Token contract address
 * @param {object} provider - ethers v6 provider
 * @returns {Promise<Array>} Array of discovered pair objects
 */
async function discoverPairs(chain, tokenAddress, provider) {
  const chainConfig = chainsConfig[chain];
  if (!chainConfig || !chainConfig.dex || !chainConfig.currency) return [];

  const calls = [];

  for (const [currencyKey, currency] of Object.entries(chainConfig.currency)) {
    for (const [dexKey, dex] of Object.entries(chainConfig.dex)) {
      // Skip unsupported versions or DEXes without factory/ABI
      if (!SUPPORTED_VERSIONS.has(dex.version) || !dex.factory || !dex.pairFunctionAbi) continue;

      const meta = {
        dexName: dex.name,
        dexKey,
        version: dex.version,
        currencyKey,
        currencyAddress: currency.address,
        currencyDecimals: currency.decimals
      };

      if (dex.version === 'v3' && Array.isArray(dex.fee)) {
        // V3: query each fee tier
        for (const fee of dex.fee) {
          calls.push({
            promise: callFactory(dex, tokenAddress, currency.address, provider, fee),
            meta: { ...meta, fee }
          });
        }
      } else if (dex.version === 'v2') {
        if (dex.pairFunctionAbi.includes('bool')) {
          // Aerodrome-style: getPair(token, currency, stable)
          // Query volatile pool (stable=false)
          calls.push({
            promise: callFactory(dex, tokenAddress, currency.address, provider, false),
            meta: { ...meta, fee: null }
          });
        } else {
          // Standard V2: getPair(token, currency)
          calls.push({
            promise: callFactory(dex, tokenAddress, currency.address, provider),
            meta: { ...meta, fee: null }
          });
        }
      }
    }
  }

  if (calls.length === 0) return [];

  const results = await Promise.allSettled(calls.map(c => c.promise));
  const pairs = [];

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled' && r.value && r.value !== ethers.ZeroAddress) {
      pairs.push({ ...calls[i].meta, pairAddress: r.value });
    }
  }

  return pairs;
}

/**
 * Call a DEX factory contract to get a pair/pool address.
 * Uses the pairFunctionAbi from chains.js config directly.
 */
async function callFactory(dex, tokenAddress, currencyAddress, provider, extraArg) {
  const factory = new ethers.Contract(dex.factory, [dex.pairFunctionAbi], provider);
  // Parse function name from ABI (e.g. "getPool" or "getPair")
  const fnMatch = dex.pairFunctionAbi.match(/function\s+(\w+)/);
  const fnName = fnMatch ? fnMatch[1] : (dex.version === 'v3' ? 'getPool' : 'getPair');

  if (extraArg !== undefined) {
    return factory[fnName](tokenAddress, currencyAddress, extraArg);
  }
  return factory[fnName](tokenAddress, currencyAddress);
}

// ============ Liquidity ============

/**
 * Get token and currency balances held in a pair/pool contract.
 *
 * @returns {Promise<{tokenFormatted: number, currencyFormatted: number}>}
 */
async function getPairLiquidity(provider, pairAddress, tokenAddress, currencyAddress, tokenDecimals, currencyDecimals) {
  try {
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    const currencyContract = new ethers.Contract(currencyAddress, ERC20_ABI, provider);

    const [tokenBal, currencyBal] = await Promise.all([
      tokenContract.balanceOf(pairAddress),
      currencyContract.balanceOf(pairAddress)
    ]);

    return {
      tokenFormatted: parseFloat(ethers.formatUnits(tokenBal, tokenDecimals)),
      currencyFormatted: parseFloat(ethers.formatUnits(currencyBal, currencyDecimals))
    };
  } catch {
    return { tokenFormatted: 0, currencyFormatted: 0 };
  }
}

// ============ V2 Price ============

/**
 * Calculate token price from V2 reserve ratio.
 *
 * @param {number} tokenFormatted - Token balance in pool (human-readable)
 * @param {number} currencyFormatted - Currency balance in pool (human-readable)
 * @param {number} nativePriceUsd - Native token price in USD
 * @param {boolean} isStable - Whether currency is a stablecoin
 * @returns {{priceNative: string, priceUsd: string}}
 */
function calculateV2Price(tokenFormatted, currencyFormatted, nativePriceUsd, isStable) {
  if (tokenFormatted <= 0) return { priceNative: '0', priceUsd: '0' };

  const priceInCurrency = currencyFormatted / tokenFormatted;
  const priceUsd = isStable ? priceInCurrency : priceInCurrency * nativePriceUsd;

  return {
    priceNative: priceInCurrency.toString(),
    priceUsd: priceUsd.toString()
  };
}

// ============ V3 Price ============

/**
 * Calculate token price from V3 pool's sqrtPriceX96 (slot0).
 * Uses BigInt math (ethers v6 native).
 *
 * sqrtPriceX96^2 / 2^192 gives raw price (token1/token0).
 * Adjusted for decimal differences to get human-readable price.
 *
 * @returns {Promise<{priceNative: string, priceUsd: string}>}
 */
async function calculateV3Price(provider, poolAddress, tokenAddress, tokenDecimals, currencyDecimals, nativePriceUsd, isStable) {
  const pool = new ethers.Contract(poolAddress, V3_POOL_ABI, provider);
  const [slot0, token0Addr] = await Promise.all([pool.slot0(), pool.token0()]);

  const sqrtPriceX96 = slot0[0]; // BigInt in ethers v6
  if (sqrtPriceX96 === 0n) return { priceNative: '0', priceUsd: '0' };

  const isToken0 = tokenAddress.toLowerCase() === token0Addr.toLowerCase();
  const dec0 = isToken0 ? tokenDecimals : currencyDecimals;
  const dec1 = isToken0 ? currencyDecimals : tokenDecimals;

  const scale = 10n ** 18n;
  const num = sqrtPriceX96 * sqrtPriceX96;
  const denom = 2n ** 192n;

  let priceInCurrency;

  if (isToken0) {
    // Price of token0 in token1: sqrtPrice^2 * 10^(dec0-dec1) / 2^192
    const diff = dec0 - dec1;
    let scaled;
    if (diff >= 0) {
      scaled = num * (10n ** BigInt(diff)) * scale / denom;
    } else {
      scaled = num * scale / denom / (10n ** BigInt(-diff));
    }
    priceInCurrency = parseFloat(ethers.formatUnits(scaled, 18));
  } else {
    // Price of token1 in token0: 2^192 * 10^(dec1-dec0) / sqrtPrice^2
    const diff = dec1 - dec0;
    let scaled;
    if (diff >= 0) {
      scaled = denom * (10n ** BigInt(diff)) * scale / num;
    } else {
      scaled = denom * scale / num / (10n ** BigInt(-diff));
    }
    priceInCurrency = parseFloat(ethers.formatUnits(scaled, 18));
  }

  const priceUsd = isStable ? priceInCurrency : priceInCurrency * nativePriceUsd;

  return {
    priceNative: priceInCurrency.toString(),
    priceUsd: priceUsd.toString()
  };
}

// ============ Main Entry Point ============

/**
 * Get on-chain token data: pair discovery, liquidity, pricing.
 * Results are cached in Redis for CACHE_TTL seconds.
 * Entire scan is wrapped in SCAN_TIMEOUT to prevent hanging.
 *
 * @param {string} chain - Chain key
 * @param {string} tokenAddress - Token contract address
 * @returns {Promise<object|null>} Token data with pricing, or null if no pairs found
 */
async function getOnChainTokenData(chain, tokenAddress) {
  const cacheKey = `onchain:token:${chain}:${tokenAddress.toLowerCase()}`;

  // Check Redis cache first
  try {
    const cached = await redisService.get(cacheKey);
    if (cached) return cached;
  } catch {}

  // Wrap scan in timeout
  const result = await Promise.race([
    _scanToken(chain, tokenAddress),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('On-chain scan timeout')), SCAN_TIMEOUT)
    )
  ]).catch(err => {
    logger.warn('On-chain token scan failed/timed out', {
      chain, tokenAddress, error: err.message
    });
    return null;
  });

  // Cache result
  if (result) {
    try { await redisService.set(cacheKey, result, CACHE_TTL); } catch {}
  }

  return result;
}

/**
 * Internal: perform the actual on-chain scan (called within timeout wrapper)
 */
async function _scanToken(chain, tokenAddress) {
  const provider = evmTrading.getProvider(chain);
  if (!provider) return null;

  // Get native USD price
  const nativePriceData = getPriceForChain(chain);
  const nativePriceUsd = nativePriceData ? nativePriceData.usd : 0;

  // Fetch totalSupply + decimals AND discover pairs in parallel
  const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);

  const [tokenMeta, pairs] = await Promise.all([
    Promise.all([
      tokenContract.totalSupply().catch(() => 0n),
      tokenContract.decimals().catch(() => 18)
    ]),
    discoverPairs(chain, tokenAddress, provider)
  ]);

  const [rawSupply, rawDecimals] = tokenMeta;
  const tokenDecimals = Number(rawDecimals);
  const totalSupply = ethers.formatUnits(rawSupply, tokenDecimals);

  if (pairs.length === 0) return null;

  // Get liquidity for all discovered pairs in parallel
  const liquidities = await Promise.all(
    pairs.map(p =>
      getPairLiquidity(provider, p.pairAddress, tokenAddress, p.currencyAddress, tokenDecimals, p.currencyDecimals)
    )
  );

  // Find best pair by highest token liquidity in pool
  let bestIdx = -1;
  let bestTokenLiq = 0;

  for (let i = 0; i < pairs.length; i++) {
    pairs[i].tokenFormatted = liquidities[i].tokenFormatted;
    pairs[i].currencyFormatted = liquidities[i].currencyFormatted;
    if (liquidities[i].tokenFormatted > bestTokenLiq) {
      bestTokenLiq = liquidities[i].tokenFormatted;
      bestIdx = i;
    }
  }

  // If no pair has token liquidity, just pick the first pair found
  if (bestIdx === -1 && pairs.length > 0) bestIdx = 0;
  if (bestIdx === -1) return null;

  const best = pairs[bestIdx];
  const isStable = STABLE_CURRENCIES.has(best.currencyKey);

  // Calculate price based on pair version
  let priceData;
  try {
    if (best.version === 'v3') {
      priceData = await calculateV3Price(
        provider, best.pairAddress, tokenAddress,
        tokenDecimals, best.currencyDecimals,
        nativePriceUsd, isStable
      );
    } else {
      priceData = calculateV2Price(
        best.tokenFormatted, best.currencyFormatted,
        nativePriceUsd, isStable
      );
    }
  } catch (err) {
    logger.warn('Price calculation failed, using zero', {
      chain, tokenAddress, pair: best.pairAddress, error: err.message
    });
    priceData = { priceNative: '0', priceUsd: '0' };
  }

  const priceUsd = parseFloat(priceData.priceUsd);
  const totalSupplyNum = parseFloat(totalSupply);
  const marketCap = totalSupplyNum > 0 && priceUsd > 0 ? totalSupplyNum * priceUsd : 0;

  // Liquidity in USD
  const liquidityUsd = isStable
    ? best.currencyFormatted
    : best.currencyFormatted * nativePriceUsd;

  // Build dexId (lowercase, no spaces — matches DexScreener format)
  const dexId = best.dexName.toLowerCase().replace(/\s+/g, '');

  return {
    priceUsd: priceData.priceUsd,
    priceNative: priceData.priceNative,
    pairAddress: best.pairAddress,
    dexId,
    dexVersion: best.version,
    liquidity: {
      usd: Math.round(liquidityUsd * 100) / 100,
      base: Math.round(best.tokenFormatted * 100) / 100,
      quote: Math.round(best.currencyFormatted * 10000) / 10000
    },
    totalSupply,
    marketCap: Math.round(marketCap),
    pairsFound: pairs.length
  };
}

// ============ Exports ============

module.exports = {
  getOnChainTokenData,
  discoverPairs,
  getPairLiquidity,
  calculateV2Price,
  calculateV3Price
};
