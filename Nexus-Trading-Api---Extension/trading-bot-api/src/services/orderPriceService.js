/**
 * Order Price Service
 *
 * Fetches on-chain token prices for the order engine.
 * EVM: Uses routerFactory.getBestQuote (on-chain DEX quotes) with DexScreener fallback.
 * Solana: Uses Jupiter quote API with DexScreener fallback.
 */

const { ethers } = require('ethers');
const routerFactory = require('../scripts/evm/routerFactory');
const { getPriceForChain } = require('./priceCacheService');
const logger = require('../utils/logger');

const PRICE_TIMEOUT = 8000; // 8s timeout per price query

// Wrapped native token addresses per chain
const WNATIVE = {
  ethereum: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  base: '0x4200000000000000000000000000000000000006',
  arbitrum: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  polygon: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
  avalanche: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
  bsc: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
};

const USDC_SOLANA = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/**
 * Fetch USD price for an EVM token via on-chain DEX quote
 */
async function getEvmTokenPrice(chain, tokenAddress, tokenDecimals = 18) {
  const nativePrice = getPriceForChain(chain);
  if (!nativePrice?.usd) {
    throw new Error(`No native price for ${chain}`);
  }

  const wnative = WNATIVE[chain];
  if (!wnative) {
    throw new Error(`No WNATIVE for chain ${chain}`);
  }

  // Query a small amount to get price ratio
  const quoteAmountIn = ethers.parseEther('0.001');

  const quotes = await routerFactory.getBestQuote({
    chain,
    tokenIn: wnative,
    tokenOut: tokenAddress,
    amountIn: quoteAmountIn,
  });

  if (!quotes || quotes.length === 0) {
    throw new Error(`No DEX quotes for ${tokenAddress} on ${chain}`);
  }

  const bestQuote = quotes[0];
  const tokensOut = parseFloat(ethers.formatUnits(bestQuote.amountOut, tokenDecimals));

  if (tokensOut <= 0) {
    throw new Error('Zero tokens out from DEX quote');
  }

  // priceUsd = (nativeAmountIn * nativeUsd) / tokensOut
  const priceUsd = (0.001 * nativePrice.usd) / tokensOut;

  return priceUsd;
}

/**
 * Fetch USD price for a Solana token via Jupiter quote API
 */
async function getSolanaTokenPrice(tokenAddress, tokenDecimals = 9) {
  // Jupiter quote: swap 1 USDC → token
  const url = `https://api.jup.ag/quote/v1?inputMint=${USDC_SOLANA}&outputMint=${tokenAddress}&amount=1000000`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PRICE_TIMEOUT);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Jupiter API returned ${response.status}`);
    }

    const data = await response.json();
    if (!data.outAmount) {
      throw new Error('No outAmount from Jupiter');
    }

    const outAmount = parseFloat(data.outAmount) / Math.pow(10, tokenDecimals);
    if (outAmount <= 0) {
      throw new Error('Zero output from Jupiter');
    }

    // 1 USDC in → outAmount tokens
    // priceUsd = 1.0 / outAmount
    const priceUsd = 1.0 / outAmount;
    return priceUsd;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch price + market cap from DexScreener as fallback
 * Returns { priceUsd, marketCap, fdv }
 */
async function getDexScreenerData(chain, tokenAddress) {
  const url = `https://api.dexscreener.com/latest/dex/tokens/${tokenAddress}`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PRICE_TIMEOUT);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`DexScreener API returned ${response.status}`);
    }

    const data = await response.json();
    if (!data.pairs || data.pairs.length === 0) {
      throw new Error('No pairs found on DexScreener');
    }

    // Find a pair on the matching chain, or use the first pair
    const chainMap = {
      ethereum: 'ethereum',
      base: 'base',
      arbitrum: 'arbitrum',
      polygon: 'polygon',
      avalanche: 'avalanche',
      bsc: 'bsc',
      solana: 'solana',
    };
    const dexChain = chainMap[chain] || chain;

    const matchingPair = data.pairs.find(p => p.chainId === dexChain) || data.pairs[0];
    const priceUsd = parseFloat(matchingPair.priceUsd);

    if (!priceUsd || isNaN(priceUsd)) {
      throw new Error('No valid price from DexScreener');
    }

    return {
      priceUsd,
      marketCap: matchingPair.marketCap || matchingPair.mcap || null,
      fdv: matchingPair.fdv || null,
    };
  } finally {
    clearTimeout(timeout);
  }
}

// Backwards-compatible wrapper
async function getDexScreenerPrice(chain, tokenAddress) {
  const data = await getDexScreenerData(chain, tokenAddress);
  return data.priceUsd;
}

/**
 * Get market cap for a token from DexScreener (primary source for mcap)
 */
async function getTokenMarketCap(chain, tokenAddress) {
  try {
    const data = await getDexScreenerData(chain, tokenAddress);
    return data.marketCap || data.fdv || null;
  } catch (err) {
    logger.warn(`[OrderPrice] Market cap fetch failed for ${tokenAddress} on ${chain}: ${err.message}`);
    return null;
  }
}

/**
 * Get USD price for a single token with timeout and fallback
 */
async function getTokenPrice(chain, tokenAddress, tokenDecimals = 18) {
  try {
    // Create a promise that rejects after timeout
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Price query timeout')), PRICE_TIMEOUT)
    );

    let pricePromise;
    if (chain === 'solana') {
      pricePromise = getSolanaTokenPrice(tokenAddress, tokenDecimals);
    } else {
      pricePromise = getEvmTokenPrice(chain, tokenAddress, tokenDecimals);
    }

    const price = await Promise.race([pricePromise, timeoutPromise]);
    return price;
  } catch (primaryError) {
    // Fallback to DexScreener
    try {
      logger.warn(`[OrderPrice] Primary price failed for ${tokenAddress} on ${chain}: ${primaryError.message}, trying DexScreener`);
      const price = await getDexScreenerPrice(chain, tokenAddress);
      return price;
    } catch (fallbackError) {
      logger.error(`[OrderPrice] All price sources failed for ${tokenAddress} on ${chain}`, {
        primary: primaryError.message,
        fallback: fallbackError.message,
      });
      return null;
    }
  }
}

/**
 * Batch fetch prices for multiple orders.
 * Deduplicates by chain:tokenAddress — 20 orders for the same token = 1 price query.
 */
async function batchFetchPrices(orders) {
  // Deduplicate tokens
  const tokenMap = new Map(); // key: "chain:address" → { chain, tokenAddress, tokenDecimals }
  for (const order of orders) {
    const key = `${order.chain}:${order.tokenAddress}`;
    if (!tokenMap.has(key)) {
      tokenMap.set(key, {
        chain: order.chain,
        tokenAddress: order.tokenAddress,
        tokenDecimals: order.tokenDecimals || 18,
      });
    }
  }

  // Fetch all prices in parallel
  const entries = Array.from(tokenMap.entries());
  const results = await Promise.allSettled(
    entries.map(([key, { chain, tokenAddress, tokenDecimals }]) =>
      getTokenPrice(chain, tokenAddress, tokenDecimals).then(price => ({ key, price }))
    )
  );

  // Build price map
  const priceMap = new Map();
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.price !== null) {
      priceMap.set(result.value.key, result.value.price);
    }
  }

  return priceMap;
}

/**
 * Batch fetch market data (price + market cap) for multiple orders.
 * Uses DexScreener as primary source (it provides both price and mcap).
 * Falls back to on-chain price + separate mcap fetch.
 */
async function batchFetchMarketData(orders) {
  // Deduplicate tokens
  const tokenMap = new Map();
  for (const order of orders) {
    const key = `${order.chain}:${order.tokenAddress}`;
    if (!tokenMap.has(key)) {
      tokenMap.set(key, {
        chain: order.chain,
        tokenAddress: order.tokenAddress,
        tokenDecimals: order.tokenDecimals || 18,
      });
    }
  }

  const entries = Array.from(tokenMap.entries());
  const results = await Promise.allSettled(
    entries.map(async ([key, { chain, tokenAddress, tokenDecimals }]) => {
      // Try DexScreener first — gives both price and mcap in one call
      try {
        const dexData = await getDexScreenerData(chain, tokenAddress);
        return {
          key,
          priceUsd: dexData.priceUsd,
          marketCap: dexData.marketCap || dexData.fdv || null,
        };
      } catch (dexErr) {
        // Fallback: on-chain price, no mcap
        const price = await getTokenPrice(chain, tokenAddress, tokenDecimals);
        return { key, priceUsd: price, marketCap: null };
      }
    })
  );

  // Build map: key → { priceUsd, marketCap }
  const dataMap = new Map();
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.priceUsd !== null) {
      dataMap.set(result.value.key, {
        priceUsd: result.value.priceUsd,
        marketCap: result.value.marketCap,
      });
    }
  }

  return dataMap;
}

module.exports = {
  getTokenPrice,
  getTokenMarketCap,
  batchFetchPrices,
  batchFetchMarketData,
  getEvmTokenPrice,
  getSolanaTokenPrice,
  getDexScreenerPrice,
  getDexScreenerData,
};
