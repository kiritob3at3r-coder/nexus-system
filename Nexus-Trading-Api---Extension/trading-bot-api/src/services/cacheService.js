/**
 * Cache Service
 *
 * High-performance caching for gas prices, quotes, and allowances.
 * Uses Redis when available (for cluster mode), falls back to in-memory.
 * Significantly reduces RPC calls and improves transaction speed.
 */

const redisService = require('./redisService');
const logger = require('../utils/logger');

class CacheService {
  constructor() {
    // In-memory fallback caches
    this.gasCache = new Map();
    this.quoteCache = new Map();
    this.allowanceCache = new Map();
    this.nonceCache = new Map();

    // TTL defaults (in seconds for Redis, milliseconds for in-memory)
    this.GAS_TTL = 10;           // 10 seconds for gas prices
    this.QUOTE_TTL = 5;          // 5 seconds for quotes
    this.ALLOWANCE_TTL = 3600;   // 1 hour for allowances
    this.NONCE_TTL = 2;          // 2 seconds for nonces

    // Cache key prefixes for Redis
    this.PREFIX = {
      GAS: 'cache:gas:',
      QUOTE: 'cache:quote:',
      ALLOWANCE: 'cache:allowance:',
      NONCE: 'cache:nonce:',
    };

    // Start cleanup for in-memory fallback
    this._startCleanup();
  }

  /**
   * Check if Redis is available for distributed caching
   */
  _useRedis() {
    return redisService.isAvailable();
  }

  /**
   * Start periodic cleanup of expired entries (in-memory only)
   */
  _startCleanup() {
    setInterval(() => {
      if (this._useRedis()) return; // Redis handles TTL automatically

      const now = Date.now();

      for (const [key, value] of this.gasCache) {
        if (value.expiry < now) this.gasCache.delete(key);
      }
      for (const [key, value] of this.quoteCache) {
        if (value.expiry < now) this.quoteCache.delete(key);
      }
      for (const [key, value] of this.allowanceCache) {
        if (value.expiry < now) this.allowanceCache.delete(key);
      }
      for (const [key, value] of this.nonceCache) {
        if (value.expiry < now) this.nonceCache.delete(key);
      }
    }, 30000); // Clean up every 30 seconds
  }

  // ============ GAS PRICE CACHE ============

  /**
   * Get cached gas price for chain
   */
  async getGasPrice(chain) {
    if (this._useRedis()) {
      const key = `${this.PREFIX.GAS}${chain}`;
      return await redisService.get(key);
    }

    // In-memory fallback
    const cached = this.gasCache.get(chain);
    if (cached && cached.expiry > Date.now()) {
      return cached.data;
    }
    return null;
  }

  /**
   * Set gas price cache for chain
   */
  async setGasPrice(chain, feeData) {
    if (this._useRedis()) {
      const key = `${this.PREFIX.GAS}${chain}`;
      await redisService.set(key, feeData, this.GAS_TTL);
      return;
    }

    // In-memory fallback
    this.gasCache.set(chain, {
      data: feeData,
      expiry: Date.now() + (this.GAS_TTL * 1000)
    });
  }

  // ============ QUOTE CACHE ============

  /**
   * Generate cache key for quote
   */
  _quoteKey(chain, tokenIn, tokenOut, amountIn, dex) {
    return `${chain}:${tokenIn}:${tokenOut}:${amountIn}:${dex || 'default'}`.toLowerCase();
  }

  /**
   * Get cached quote
   */
  async getQuote(chain, tokenIn, tokenOut, amountIn, dex) {
    const keyPart = this._quoteKey(chain, tokenIn, tokenOut, amountIn, dex);

    if (this._useRedis()) {
      const key = `${this.PREFIX.QUOTE}${keyPart}`;
      return await redisService.get(key);
    }

    // In-memory fallback
    const cached = this.quoteCache.get(keyPart);
    if (cached && cached.expiry > Date.now()) {
      return cached.data;
    }
    return null;
  }

  /**
   * Set quote cache
   */
  async setQuote(chain, tokenIn, tokenOut, amountIn, dex, quote) {
    const keyPart = this._quoteKey(chain, tokenIn, tokenOut, amountIn, dex);

    if (this._useRedis()) {
      const key = `${this.PREFIX.QUOTE}${keyPart}`;
      await redisService.set(key, quote, this.QUOTE_TTL);
      return;
    }

    // In-memory fallback
    this.quoteCache.set(keyPart, {
      data: quote,
      expiry: Date.now() + (this.QUOTE_TTL * 1000)
    });
  }

  // ============ ALLOWANCE CACHE ============

  /**
   * Generate cache key for allowance
   */
  _allowanceKey(chain, token, owner, spender) {
    return `${chain}:${token}:${owner}:${spender}`.toLowerCase();
  }

  /**
   * Get cached allowance
   */
  async getAllowance(chain, token, owner, spender) {
    const keyPart = this._allowanceKey(chain, token, owner, spender);

    if (this._useRedis()) {
      const key = `${this.PREFIX.ALLOWANCE}${keyPart}`;
      return await redisService.get(key);
    }

    // In-memory fallback
    const cached = this.allowanceCache.get(keyPart);
    if (cached && cached.expiry > Date.now()) {
      return cached.data;
    }
    return null;
  }

  /**
   * Set allowance cache
   */
  async setAllowance(chain, token, owner, spender, allowance) {
    const keyPart = this._allowanceKey(chain, token, owner, spender);

    if (this._useRedis()) {
      const key = `${this.PREFIX.ALLOWANCE}${keyPart}`;
      await redisService.set(key, allowance, this.ALLOWANCE_TTL);
      return;
    }

    // In-memory fallback
    this.allowanceCache.set(keyPart, {
      data: allowance,
      expiry: Date.now() + (this.ALLOWANCE_TTL * 1000)
    });
  }

  /**
   * Invalidate allowance cache (after approval tx)
   */
  async invalidateAllowance(chain, token, owner, spender) {
    const keyPart = this._allowanceKey(chain, token, owner, spender);

    if (this._useRedis()) {
      const key = `${this.PREFIX.ALLOWANCE}${keyPart}`;
      await redisService.del(key);
      return;
    }

    // In-memory fallback
    this.allowanceCache.delete(keyPart);
  }

  // ============ NONCE CACHE ============

  /**
   * Generate cache key for nonce
   */
  _nonceKey(chain, address) {
    return `${chain}:${address}`.toLowerCase();
  }

  /**
   * Get cached nonce
   */
  async getNonce(chain, address) {
    const keyPart = this._nonceKey(chain, address);

    if (this._useRedis()) {
      const key = `${this.PREFIX.NONCE}${keyPart}`;
      return await redisService.get(key);
    }

    // In-memory fallback
    const cached = this.nonceCache.get(keyPart);
    if (cached && cached.expiry > Date.now()) {
      return cached.nonce;
    }
    return null;
  }

  /**
   * Set nonce cache
   */
  async setNonce(chain, address, nonce) {
    const keyPart = this._nonceKey(chain, address);

    if (this._useRedis()) {
      const key = `${this.PREFIX.NONCE}${keyPart}`;
      await redisService.set(key, nonce, this.NONCE_TTL);
      return;
    }

    // In-memory fallback
    this.nonceCache.set(keyPart, {
      nonce,
      expiry: Date.now() + (this.NONCE_TTL * 1000)
    });
  }

  /**
   * Increment and get nonce (for sequential txs in same request)
   * Note: In Redis mode, this uses INCR which is atomic
   */
  async incrementNonce(chain, address) {
    const keyPart = this._nonceKey(chain, address);

    if (this._useRedis()) {
      const key = `${this.PREFIX.NONCE}${keyPart}`;
      const newNonce = await redisService.incr(key);
      if (newNonce) {
        await redisService.expire(key, this.NONCE_TTL);
        return newNonce;
      }
      return null;
    }

    // In-memory fallback
    const cached = this.nonceCache.get(keyPart);
    if (cached) {
      cached.nonce++;
      cached.expiry = Date.now() + (this.NONCE_TTL * 1000);
      return cached.nonce;
    }
    return null;
  }

  /**
   * Invalidate nonce cache (after tx broadcast)
   */
  async invalidateNonce(chain, address) {
    const keyPart = this._nonceKey(chain, address);

    if (this._useRedis()) {
      const key = `${this.PREFIX.NONCE}${keyPart}`;
      await redisService.del(key);
      return;
    }

    // In-memory fallback
    this.nonceCache.delete(keyPart);
  }

  // ============ STATS ============

  /**
   * Get cache statistics
   */
  async getStats() {
    const usingRedis = this._useRedis();

    if (usingRedis) {
      // For Redis, we can't easily count keys without KEYS command
      // which is expensive, so just return Redis status
      return {
        mode: 'redis',
        redisStatus: redisService.getStatus(),
      };
    }

    return {
      mode: 'in-memory',
      gasCache: this.gasCache.size,
      quoteCache: this.quoteCache.size,
      allowanceCache: this.allowanceCache.size,
      nonceCache: this.nonceCache.size,
    };
  }

  /**
   * Clear all caches
   */
  async clearAll() {
    if (this._useRedis()) {
      // Delete all cache keys
      await redisService.delPattern('cache:*');
      return;
    }

    // In-memory fallback
    this.gasCache.clear();
    this.quoteCache.clear();
    this.allowanceCache.clear();
    this.nonceCache.clear();
  }
}

// Export singleton
module.exports = new CacheService();
