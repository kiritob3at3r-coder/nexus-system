/**
 * Price Cache Service
 *
 * Caches native token prices from Binance
 * Updates every PRICE_CACHE_TTL seconds (default: 60s)
 * Prevents API abuse with multiple users
 */

const { CHAIN_CONFIG } = require('./chainConfigService');
const logger = require('../utils/logger');

// Request timeout for external API calls (10 seconds)
const API_TIMEOUT_MS = 10000;

// ============ PRICE CACHE ============
const priceCache = {
  prices: {},           // { binanceSymbol: { usd: 1234.56, updatedAt: timestamp } }
  lastFullUpdate: null,
  isUpdating: false,
};

// ============ BINANCE SYMBOL MAPPING ============
// Map of Binance symbol -> chains that use it
const BINANCE_SYMBOLS = {
  'ETHUSDT': ['ethereum', 'base', 'arbitrum'],
  'MATICUSDT': ['polygon'],
  'AVAXUSDT': ['avalanche'],
  'BNBUSDT': ['bsc'],
  'SOLUSDT': ['solana'],
};

// Reverse map: chain -> Binance symbol
const CHAIN_TO_BINANCE = {};
for (const [symbol, chains] of Object.entries(BINANCE_SYMBOLS)) {
  for (const chain of chains) {
    CHAIN_TO_BINANCE[chain] = symbol;
  }
}

// ============ FETCH PRICES FROM BINANCE ============
async function fetchPricesFromBinance() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const symbols = Object.keys(BINANCE_SYMBOLS);
    const symbolsParam = JSON.stringify(symbols);
    const url = `https://api.binance.com/api/v3/ticker/price?symbols=${encodeURIComponent(symbolsParam)}`;

    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Binance API error: ${response.status}`);
    }

    const data = await response.json();

    // Convert array to object: { ETHUSDT: 3245.50, BNBUSDT: 312.40, ... }
    const prices = {};
    for (const item of data) {
      prices[item.symbol] = parseFloat(item.price);
    }

    return prices;

  } catch (error) {
    if (error.name === 'AbortError') {
      logger.warn('Binance API request timed out', { timeout: API_TIMEOUT_MS });
    } else {
      logger.error('Failed to fetch prices from Binance', { error: error.message });
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ============ UPDATE PRICE CACHE ============
async function updatePriceCache() {
  if (priceCache.isUpdating) {
    logger.debug('Price update already in progress, skipping');
    return;
  }

  priceCache.isUpdating = true;

  try {
    logger.debug('Updating price cache from Binance');

    const prices = await fetchPricesFromBinance();

    if (prices) {
      const now = Date.now();

      for (const [symbol, price] of Object.entries(prices)) {
        priceCache.prices[symbol] = {
          usd: price,
          updatedAt: now,
        };
      }

      priceCache.lastFullUpdate = now;

      logger.debug('Price cache updated', {
        prices: Object.entries(prices).map(([s, p]) => `${s}: $${p}`).join(', ')
      });
    }

  } catch (error) {
    logger.error('Price cache update failed', { error: error.message });
  } finally {
    priceCache.isUpdating = false;
  }
}

// ============ GET PRICE FOR CHAIN ============
function getPriceForChain(chainId) {
  const chain = CHAIN_CONFIG[chainId];
  if (!chain) return null;

  const binanceSymbol = CHAIN_TO_BINANCE[chainId];
  if (!binanceSymbol) return null;

  const cached = priceCache.prices[binanceSymbol];

  if (!cached) {
    return null;
  }

  return {
    usd: cached.usd,
    symbol: chain.symbol,
    updatedAt: cached.updatedAt,
    age: Date.now() - cached.updatedAt,
  };
}

// ============ GET ALL PRICES ============
function getAllPrices() {
  const result = {};

  for (const chainId of Object.keys(CHAIN_CONFIG)) {
    const price = getPriceForChain(chainId);
    if (price) {
      result[chainId] = price;
    }
  }

  return result;
}

// ============ GET PRICE BY BINANCE SYMBOL ============
function getPriceByBinanceSymbol(binanceSymbol) {
  return priceCache.prices[binanceSymbol] || null;
}

// ============ CHECK IF CACHE IS STALE ============
function isCacheStale() {
  const ttl = (parseInt(process.env.PRICE_CACHE_TTL) || 60) * 1000;

  if (!priceCache.lastFullUpdate) {
    return true;
  }

  return (Date.now() - priceCache.lastFullUpdate) > ttl;
}

// ============ GET PRICE (WITH AUTO-UPDATE) ============
async function getPrice(chainId) {
  // If cache is stale, trigger update
  if (isCacheStale()) {
    await updatePriceCache();
  }

  return getPriceForChain(chainId);
}

// ============ START PRICE CACHE CRON ============
let priceUpdateInterval = null;

function startPriceCacheCron() {
  const ttl = (parseInt(process.env.PRICE_CACHE_TTL) || 60) * 1000;

  logger.info('Starting price cache cron (Binance)', { intervalSeconds: ttl / 1000 });

  // Initial update
  updatePriceCache();

  // Set up interval
  priceUpdateInterval = setInterval(() => {
    updatePriceCache();
  }, ttl);
}

function stopPriceCacheCron() {
  if (priceUpdateInterval) {
    clearInterval(priceUpdateInterval);
    priceUpdateInterval = null;
    logger.info('Price cache cron stopped');
  }
}

// ============ CONVERT AMOUNT TO USD ============
function convertToUsd(chainId, amount) {
  const price = getPriceForChain(chainId);
  if (!price) return null;

  return parseFloat(amount) * price.usd;
}

// ============ CONVERT USD TO NATIVE ============
function convertFromUsd(chainId, usdAmount) {
  const price = getPriceForChain(chainId);
  if (!price || price.usd === 0) return null;

  return usdAmount / price.usd;
}

// ============ GET CACHE STATUS ============
function getCacheStatus() {
  return {
    source: 'binance',
    lastUpdate: priceCache.lastFullUpdate,
    isUpdating: priceCache.isUpdating,
    isStale: isCacheStale(),
    ttl: parseInt(process.env.PRICE_CACHE_TTL) || 60,
    priceCount: Object.keys(priceCache.prices).length,
  };
}

module.exports = {
  updatePriceCache,
  getPriceForChain,
  getAllPrices,
  getPriceByBinanceSymbol,
  getPrice,
  startPriceCacheCron,
  stopPriceCacheCron,
  convertToUsd,
  convertFromUsd,
  getCacheStatus,
  isCacheStale,
};
