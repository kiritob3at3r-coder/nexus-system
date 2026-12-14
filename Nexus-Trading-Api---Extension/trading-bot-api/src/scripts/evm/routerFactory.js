/**
 * Router Factory
 *
 * Selects and initializes the correct router based on chain and DEX
 * Handles router selection, gas estimation, and transaction building
 *
 * OPTIMIZED: Uses caching for gas prices, allowances, and parallel DEX racing
 */

const ethers = require('ethers');
const UniswapV2Router = require('./routers/uniswapV2');
const UniswapV3Router = require('./routers/uniswapV3');
const UniswapV4Router = require('./routers/uniswapV4');
const TraderJoeLBRouter = require('./routers/traderjoeLB');
const TraderJoeV1Router = require('./routers/traderJoeV1');
const AerodromeRouter = require('./routers/aerodrome');
const chainsConfig = require('../../config/chains');
const cacheService = require('../../services/cacheService');

// V3 Quoter addresses (not in main config)
const V3_QUOTERS = {
  ethereum: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
  base: '0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a',
  arbitrum: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
  polygon: '0x61fFE014bA17989E743c5F6cB21bF9697530B21e',
  bsc: '0xB048Bbc1Ee6b733FFfCFb9e9CeF7375518e25997', // PancakeSwap V3
};

// Gas limits per operation type
const GAS_LIMITS = {
  approve: 60000n,
  swapV2: 300000n,
  swapV3: 350000n,
  swapV4: 850000n,
  swapLB: 400000n,
  transfer: 21000n,
};

// Gas multipliers per chain (for buffer)
const GAS_MULTIPLIERS = {
  ethereum: 1.2,
  base: 1.1,
  arbitrum: 1.1,
  polygon: 1.3,
  avalanche: 1.2,
  bsc: 1.1,
};

// Known DEX factory addresses for pair identification
const DEX_FACTORIES = {
  base: {
    // UniSwap V2
    '0x8909dc15e40173ff4699343b6eb8132c65e18ec6': 'UniSwapV2',
    // UniSwap V3
    '0x33128a8fc17869897dce68ed026d694621f6fdfd': 'UniSwapV3',
    // Aerodrome
    '0x420dd381b31aef6683db6b902084cb0ffece40da': 'Aerodrome',
    // BaseSwap
    '0xfda619b6d20975be80a10332dd78a927cd4c0455': 'BaseSwap',
    // SushiSwap
    '0x71524b4f93c58fcbf659783284e38825f0622859': 'SushiSwap',
    // AlienBase
    '0x3e84d913803b02a4a7f027165e8ca42c14c0fde7': 'AlienBase',
  },
  ethereum: {
    '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f': 'UniSwapV2',
    '0x1f98431c8ad98523631ae4a59f267346ea31f984': 'UniSwapV3',
    '0xc0aee478e3658e2610c5f7a4a2e1777ce9e4f2ac': 'SushiSwap',
  },
  arbitrum: {
    '0x1f98431c8ad98523631ae4a59f267346ea31f984': 'UniSwapV3',
    '0x6eccab422d763ac031210895c81787e87b43a652': 'Camelot',
    '0xc35dadb65012ec5796536bd9864ed8773abc74c4': 'SushiSwap',
  },
  bsc: {
    // PancakeSwap V2
    '0xca143ce32fe78f1f7019d7d551a6402fc5350c73': 'PancakeSwapV2',
    // PancakeSwap V3
    '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865': 'PancakeSwapV3',
    // UniSwap V2 (BSC)
    '0x8909dc15e40173ff4699343b6eb8132c65e18ec6': 'UniSwapV2',
    // SushiSwap
    '0xc35dadb65012ec5796536bd9864ed8773abc74c4': 'SushiSwap',
    // BiSwap
    '0x858e3312ed3a876947ea49d572a7c42de08af7ee': 'BiSwap',
    // ApeSwap
    '0x0841bd0b734e4f5853f0dd8d7ea041c241fb0da6': 'ApeSwap',
    // BabySwap
    '0x86407bea2078ea5f5eb5a52b2caa963bc1f889da': 'BabySwap',
  },
};

class RouterFactory {
  constructor() {
    this.routers = new Map();
    this.providers = new Map();
    this.broadcastProviders = new Map();
  }

  /**
   * Get provider for chain (used for reads: balances, quotes, gas prices)
   */
  getProvider(chain) {
    if (this.providers.has(chain)) {
      return this.providers.get(chain);
    }

    const rpcUrl = process.env[`RPC_${chain.toUpperCase()}`];
    if (!rpcUrl) {
      throw new Error(`No RPC URL configured for chain: ${chain}`);
    }

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    this.providers.set(chain, provider);
    return provider;
  }

  /**
   * Get broadcast provider for chain (anti-MEV for ETH/BSC, regular for others)
   * Used only for sending transactions to protect against front-running
   */
  getBroadcastProvider(chain) {
    if (this.broadcastProviders.has(chain)) {
      return this.broadcastProviders.get(chain);
    }

    const chainUpper = chain.toUpperCase();
    const antiMevRpc = process.env[`ANTI_MEV_RPC_${chainUpper}`];

    if (antiMevRpc) {
      const provider = new ethers.JsonRpcProvider(antiMevRpc);
      this.broadcastProviders.set(chain, provider);
      return provider;
    }

    return this.getProvider(chain);
  }

  /**
   * Get chain config
   */
  getChainConfig(chain) {
    const config = chainsConfig[chain];
    if (!config) {
      throw new Error(`Unsupported chain: ${chain}`);
    }
    return config;
  }

  /**
   * Get WETH/WNATIVE address for chain
   */
  getWethAddress(chain) {
    const config = this.getChainConfig(chain);
    const nativeSymbol = config.symbol;
    const currency = config.currency[nativeSymbol] || Object.values(config.currency)[0];
    return currency.address;
  }

  /**
   * Get router instance
   */
  async getRouter(chain, dexName = null) {
    const config = this.getChainConfig(chain);
    const provider = this.getProvider(chain);
    
    // Use default DEX if not specified
    const selectedDex = dexName || config.defaultDex;
    const dexConfig = config.dex[selectedDex];
    
    if (!dexConfig) {
      throw new Error(`DEX ${selectedDex} not found for chain ${chain}`);
    }

    const cacheKey = `${chain}-${selectedDex}`;
    if (this.routers.has(cacheKey)) {
      return this.routers.get(cacheKey);
    }

    let router;
    const wethAddress = this.getWethAddress(chain);

    // Determine router type based on version or name
    if (dexConfig.version === 'v4' || selectedDex.includes('V4')) {
      // Uniswap V4 style - uses Universal Router
      try {
        router = new UniswapV4Router(
          provider,
          chain,
          wethAddress
        );
      } catch (e) {
        console.log(`[RouterFactory] V4 not available on ${chain}: ${e.message}`);
        throw new Error(`Uniswap V4 not available on ${chain}`);
      }
    } else if (dexConfig.version === 'v3' || selectedDex.includes('V3')) {
      // Uniswap V3 style
      const quoterAddress = V3_QUOTERS[chain];
      if (!quoterAddress) {
        throw new Error(`No V3 quoter address for chain ${chain}`);
      }

      // Pass fee tiers from config if available
      const feeTiers = dexConfig.fee || null;

      router = new UniswapV3Router(
        provider,
        dexConfig.router,
        quoterAddress,
        dexConfig.factory,
        wethAddress,
        feeTiers
      );
    } else if (selectedDex.includes('TraderJoe') && (selectedDex.includes('V2') || selectedDex.includes('LB'))) {
      // TraderJoe LB
      router = new TraderJoeLBRouter(
        provider,
        dexConfig.router,
        dexConfig.factory,
        wethAddress
      );
    } else if (selectedDex === 'Aerodrome') {
      // Aerodrome (Solidly-fork on Base)
      router = new AerodromeRouter(
        provider,
        dexConfig.router,
        wethAddress,
        dexConfig.factory
      );
    } else if (chain === 'avalanche' && selectedDex === 'TraderJoe') {
      // TraderJoe V1 on Avalanche - uses AVAX-specific function names
      router = new TraderJoeV1Router(
        provider,
        dexConfig.router,
        wethAddress,
        dexConfig.factory
      );
    } else {
      // Default to V2 style
      router = new UniswapV2Router(
        provider,
        dexConfig.router,
        wethAddress,
        dexConfig.factory
      );
    }

    await router.init();
    this.routers.set(cacheKey, router);

    return router;
  }

  /**
   * Get all available DEXes for a chain
   */
  getAvailableDexes(chain) {
    const config = this.getChainConfig(chain);
    return Object.keys(config.dex).map(name => ({
      name,
      router: config.dex[name].router,
      version: config.dex[name].version || 'v2',
    }));
  }

  /**
   * Detect DEX from pair address
   * - V4 pools have 64-char (32 byte) pool IDs
   * - Standard pairs are 40-char (20 byte) addresses
   * - Can also detect by querying pair's factory
   */
  async detectDexFromPair(chain, pairAddress) {
    if (!pairAddress) return null;

    const cleanAddress = pairAddress.toLowerCase().replace(/^0x/, '');

    // V4 pool IDs are 32 bytes (64 hex characters)
    if (cleanAddress.length === 64) {
      return { dex: 'UniSwapV4', isPoolId: true, confidence: 'high' };
    }

    // Standard 20-byte address
    if (cleanAddress.length === 40) {
      // Try to detect by querying the pair's factory
      try {
        const provider = this.getProvider(chain);
        const pairContract = new ethers.Contract(
          pairAddress,
          ['function factory() view returns (address)'],
          provider
        );
        const factoryAddress = await pairContract.factory();
        const factoryLower = factoryAddress.toLowerCase();

        // Check known factories
        const chainFactories = DEX_FACTORIES[chain];
        if (chainFactories && chainFactories[factoryLower]) {
          const detectedDex = chainFactories[factoryLower];
          console.log(`[RouterFactory] Detected DEX from factory: ${detectedDex}`);
          return { dex: detectedDex, isPoolId: false, confidence: 'high' };
        }

        console.log(`[RouterFactory] Unknown factory: ${factoryAddress}`);
        return { dex: null, isPoolId: false, factory: factoryAddress, confidence: 'low' };
      } catch (error) {
        // Pair might not have factory() function (V3 pools, etc.)
        console.log(`[RouterFactory] Could not detect factory: ${error.message}`);
      }
    }

    return null;
  }

  /**
   * Prioritize DEXes based on detection result
   */
  prioritizeDexes(chain, detectedDex, allDexes) {
    if (!detectedDex || !detectedDex.dex) {
      // No detection - use default order but put V2-style first (more reliable)
      const config = this.getChainConfig(chain);
      const sorted = [...allDexes].sort((a, b) => {
        const aConfig = config.dex[a];
        const bConfig = config.dex[b];
        // V2 first, then V3, then V4
        const order = { v2: 1, v3: 2, lb: 3, v4: 4 };
        return (order[aConfig?.version] || 5) - (order[bConfig?.version] || 5);
      });
      return sorted;
    }

    // Put detected DEX first
    const others = allDexes.filter(d => d !== detectedDex.dex);
    return [detectedDex.dex, ...others];
  }

  /**
   * Get current gas price for chain (with caching)
   */
  async getGasPrice(chain) {
    // Check cache first (10 second TTL)
    const cached = await cacheService.getGasPrice(chain);
    if (cached) {
      return {
        ...cached,
        supportsEIP1559: !!cached.maxFeePerGas,
        fromCache: true,
      };
    }

    const provider = this.getProvider(chain);
    const feeData = await provider.getFeeData();

    const result = {
      gasPrice: feeData.gasPrice?.toString(),
      maxFeePerGas: feeData.maxFeePerGas?.toString(),
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas?.toString(),
      supportsEIP1559: !!feeData.maxFeePerGas,
    };

    // Cache for future calls
    await cacheService.setGasPrice(chain, result);

    return result;
  }

  /**
   * Estimate gas for transaction
   */
  async estimateGas(chain, tx, from, fallbackGasLimit = null) {
    const provider = this.getProvider(chain);
    const multiplier = GAS_MULTIPLIERS[chain] || 1.2;

    try {
      const estimate = await provider.estimateGas({
        ...tx,
        from,
        value: tx.value ? BigInt(tx.value) : 0n,
      });

      // Apply multiplier for buffer
      const withBuffer = BigInt(Math.floor(Number(estimate) * multiplier));
      return withBuffer;
    } catch (error) {
      console.error(`[RouterFactory] Gas estimate failed:`, error.message);
      if (fallbackGasLimit) return fallbackGasLimit;
      // Return default based on tx type
      if (tx.data === '0x' || !tx.data) {
        return GAS_LIMITS.transfer;
      }
      return GAS_LIMITS.swapV2;
    }
  }

  /**
   * Build complete BUY transaction with gas
   * OPTIMIZED: Uses smart DEX detection and sequential fallback for reliability
   */
  async buildBuyTransaction({
    chain,
    walletAddress,
    tokenAddress,
    amountIn,
    slippage = 1,
    dexName = null,
    quoteToken = null, // For multi-hop swaps
    pairAddress = null, // Direct pair address from DexScreener
  }) {
    const config = this.getChainConfig(chain);
    let dexes = Object.keys(config.dex);

    if (pairAddress) {
      console.log(`[RouterFactory] Using pair address: ${pairAddress}`);

      // Always detect DEX from pair address format
      const detected = await this.detectDexFromPair(chain, pairAddress);

      if (detected && detected.dex && detected.confidence === 'high') {
        // Override dexName if we have high confidence detection
        if (dexName && dexName !== detected.dex) {
          console.log(`[RouterFactory] Overriding DEX ${dexName} -> ${detected.dex} (detected from pair format)`);
        }
        dexName = detected.dex;
        console.log(`[RouterFactory] Using detected DEX: ${detected.dex} (${detected.isPoolId ? 'pool ID' : 'factory match'})`);
      } else if (detected) {
        // Prioritize DEXes based on detection
        dexes = this.prioritizeDexes(chain, detected, dexes);
        console.log(`[RouterFactory] Prioritized DEXes: ${dexes.slice(0, 3).join(', ')}...`);
      }
    }

    // If specific DEX requested (or detected), try that one first
    if (dexName && config.dex[dexName]) {
      try {
        console.log(`[RouterFactory] Trying ${dexName}...`);
        const result = await this._buildBuyWithDex(chain, walletAddress, tokenAddress, amountIn, slippage, dexName, quoteToken, pairAddress);

        if (result) {
          console.log(`[RouterFactory] ✅ Success with ${dexName}`);
          return result;
        }
        console.log(`[RouterFactory] ❌ ${dexName} returned null (no liquidity)`);
      } catch (error) {
        console.log(`[RouterFactory] ❌ ${dexName} failed: ${error.message}`);
      }

      // Fallback: Try remaining DEXes SEQUENTIALLY to avoid wrong DEX issues
      const remainingDexes = dexes.filter(d => d !== dexName);
      if (remainingDexes.length > 0) {
        console.log(`[RouterFactory] Trying ${remainingDexes.length} remaining DEXes...`);
        for (const dex of remainingDexes) {
          try {
            console.log(`[RouterFactory] Trying ${dex}...`);
            const result = await this._buildBuyWithDex(chain, walletAddress, tokenAddress, amountIn, slippage, dex, quoteToken, null);
            if (result) {
              console.log(`[RouterFactory] ✅ Success with ${dex}`);
              return result;
            }
          } catch (error) {
            console.log(`[RouterFactory] ❌ ${dex} failed: ${error.message}`);
          }
        }
      }
    } else {
      // No specific DEX - try sequentially in prioritized order
      console.log(`[RouterFactory] Trying ${dexes.length} DEXes sequentially for buy...`);
      for (const dex of dexes) {
        try {
          console.log(`[RouterFactory] Trying ${dex}...`);
          const result = await this._buildBuyWithDex(chain, walletAddress, tokenAddress, amountIn, slippage, dex, quoteToken, dex === dexes[0] ? pairAddress : null);
          if (result) {
            console.log(`[RouterFactory] ✅ Success with ${dex}`);
            return result;
          }
        } catch (error) {
          console.log(`[RouterFactory] ❌ ${dex} failed: ${error.message}`);
        }
      }
    }

    throw new Error(`No liquidity found on any DEX. Tried: ${dexes.join(', ')}`);
  }

  /**
   * Race multiple DEXes in parallel, return first successful result
   * OPTIMIZED: Much faster than sequential fallback
   */
  async _raceDexes(chain, walletAddress, tokenAddress, amountIn, slippage, dexes, quoteToken, pairAddress, operation = 'buy') {
    const promises = dexes.map(async (dex) => {
      try {
        let result;
        if (operation === 'buy') {
          result = await this._buildBuyWithDex(chain, walletAddress, tokenAddress, amountIn, slippage, dex, quoteToken, pairAddress);
        } else {
          result = await this._buildSellWithDex(chain, walletAddress, tokenAddress, amountIn, 18, slippage, dex);
        }
        if (result) {
          return { dex, result };
        }
        return null;
      } catch (error) {
        // Return null for failed DEXes
        return null;
      }
    });

    // Wait for all to settle, then find first success
    const results = await Promise.allSettled(promises);

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value?.result) {
        console.log(`[RouterFactory] ✅ Parallel race won by ${r.value.dex}`);
        return r.value.result;
      }
    }

    return null;
  }

  /**
   * Internal: Build buy with specific DEX
   */
  async _buildBuyWithDex(chain, walletAddress, tokenAddress, amountIn, slippage, dexName, quoteToken = null, pairAddress = null) {
    console.log(`[RouterFactory] _buildBuyWithDex: ${dexName} for token ${tokenAddress.slice(0, 10)}...`);

    let router;
    try {
      router = await this.getRouter(chain, dexName);
    } catch (routerError) {
      console.log(`[RouterFactory] Failed to get router for ${dexName}: ${routerError.message}`);
      throw routerError;
    }

    const config = this.getChainConfig(chain);
    const wethAddress = this.getWethAddress(chain);
    
    // Determine if we need multi-hop
    // V4 native ETH (address(0)) is equivalent to WETH for routing purposes
    const isEthEquivalent = !quoteToken?.address ||
      quoteToken.address.toLowerCase() === wethAddress.toLowerCase() ||
      quoteToken.address === '0x0000000000000000000000000000000000000000';
    const needsMultiHop = !isEthEquivalent;
    
    // Build swap transaction
    let result;
    try {
      if (needsMultiHop) {
        console.log(`[RouterFactory] Multi-hop: WETH -> ${quoteToken.symbol} -> Token`);
        result = await router.buildBuyTransactionMultiHop({
          tokenOut: tokenAddress,
          amountIn,
          slippage,
          recipient: walletAddress,
          intermediateToken: quoteToken.address,
          pairAddress, // Pass pair address for direct lookup
        });
      } else {
        result = await router.buildBuyTransaction({
          tokenOut: tokenAddress,
          amountIn,
          slippage,
          recipient: walletAddress,
          pairAddress, // Pass pair address for direct lookup
        });
      }
    } catch (buildError) {
      console.log(`[RouterFactory] ${dexName} buildBuyTransaction error: ${buildError.message}`);
      throw buildError;
    }

    // If router returned null, pair doesn't exist
    if (!result) {
      console.log(`[RouterFactory] ${dexName} returned null (no liquidity or pair not found)`);
      return null;
    }
    
    // Get gas price
    const gasData = await this.getGasPrice(chain);
    
    // Estimate gas (use higher fallback for V4 hooked pools)
    const isBuyV4 = config.dex[dexName].version === 'v4' || dexName.includes('V4');
    const buyGasFallback = isBuyV4 ? GAS_LIMITS.swapV4 : null;
    let gasLimit = await this.estimateGas(chain, result.transaction, walletAddress, buyGasFallback);

    // Apply additional multiplier for V4 (hooks can use unpredictable gas)
    if (isBuyV4) {
      gasLimit = BigInt(Math.floor(Number(gasLimit) * 1.4));
    }

    // Add gas data to transaction
    result.transaction.chainId = config.chainId;
    result.transaction.gasLimit = gasLimit.toString();
    
    if (gasData.supportsEIP1559) {
      result.transaction.maxFeePerGas = gasData.maxFeePerGas;
      result.transaction.maxPriorityFeePerGas = gasData.maxPriorityFeePerGas;
      result.transaction.type = 2;
    } else {
      result.transaction.gasPrice = gasData.gasPrice;
    }
    
    // Add chain info to quote
    result.quote.chain = chain;
    result.quote.chainId = config.chainId;
    result.quote.dexName = dexName;
    result.quote.isMultiHop = needsMultiHop;
    result.quote.router = config.dex[dexName].router;

    return result;
  }

  /**
   * Build complete SELL transaction with gas and approval check
   * OPTIMIZED: Uses parallel DEX racing and allowance caching
   */
  async buildSellTransaction({
    chain,
    walletAddress,
    tokenAddress,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    dexName = null,
    quoteToken = null, // For multi-hop swaps (e.g., Token -> USDT -> WETH)
    pairAddress = null, // Direct pair address if known
  }) {
    const config = this.getChainConfig(chain);
    const dexes = Object.keys(config.dex);

    // Normalize dexName to match config keys (case-insensitive)
    if (dexName) {
      const normalizedDex = dexes.find(d => d.toLowerCase() === dexName.toLowerCase());
      if (normalizedDex) {
        dexName = normalizedDex;
      }
    }

    // If specific DEX requested, try that one first (fast path)
    if (dexName && config.dex[dexName]) {
      try {
        console.log(`[RouterFactory] Trying requested DEX for sell: ${dexName}...`);
        const result = await this._buildSellWithDex(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, dexName, quoteToken, pairAddress);

        if (result) {
          console.log(`[RouterFactory] ✅ Sell success with ${dexName}`);
          return result;
        }
        console.log(`[RouterFactory] ❌ ${dexName} returned null (no liquidity)`);
      } catch (error) {
        console.log(`[RouterFactory] ❌ ${dexName} sell failed: ${error.message}`);
      }

      // Fallback: Try remaining DEXes IN PARALLEL for speed
      const remainingDexes = dexes.filter(d => d !== dexName);
      if (remainingDexes.length > 0) {
        console.log(`[RouterFactory] Racing ${remainingDexes.length} DEXes in parallel for sell...`);
        const result = await this._raceDexesSell(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, remainingDexes, quoteToken, null);
        if (result) return result;
      }
    } else {
      // No specific DEX requested - race ALL DEXes in parallel
      console.log(`[RouterFactory] Racing ${dexes.length} DEXes in parallel for sell...`);
      const result = await this._raceDexesSell(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, dexes, quoteToken, null);
      if (result) return result;
    }

    throw new Error(`Sell failed on all DEXes. Tried: ${dexes.join(', ')}`);
  }

  /**
   * Race multiple DEXes in parallel for SELL, return first successful result
   */
  async _raceDexesSell(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, dexes, quoteToken = null, pairAddress = null) {
    const promises = dexes.map(async (dex) => {
      try {
        const result = await this._buildSellWithDex(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, dex, quoteToken, pairAddress);
        if (result) {
          return { dex, result };
        }
        return null;
      } catch (error) {
        return null;
      }
    });

    const results = await Promise.allSettled(promises);

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value?.result) {
        console.log(`[RouterFactory] ✅ Parallel sell race won by ${r.value.dex}`);
        return r.value.result;
      }
    }

    return null;
  }

  /**
   * Internal: Build sell with specific DEX
   * OPTIMIZED: Uses allowance caching to reduce RPC calls
   */
  async _buildSellWithDex(chain, walletAddress, tokenAddress, amountIn, tokenDecimals, slippage, dexName, quoteToken = null, pairAddress = null) {
    const router = await this.getRouter(chain, dexName);
    const config = this.getChainConfig(chain);
    const routerAddress = config.dex[dexName].router;
    const wethAddress = this.getWethAddress(chain);

    // V4 uses Permit2 for token approvals (SETTLE_ALL pulls via Permit2)
    const isV4 = config.dex[dexName].version === 'v4' || dexName.includes('V4');
    const approvalTarget = isV4 ? UniswapV4Router.PERMIT2 : routerAddress;

    const transactions = [];
    const amountInWei = ethers.parseUnits(amountIn.toString(), tokenDecimals);

    // Check allowance with caching (1 hour TTL)
    let cachedAllowance = await cacheService.getAllowance(chain, tokenAddress, walletAddress, approvalTarget);
    let allowance;

    if (cachedAllowance) {
      allowance = cachedAllowance;
      console.log(`[RouterFactory] Using cached allowance for ${tokenAddress}`);
    } else {
      allowance = await router.checkAllowance(tokenAddress, walletAddress, approvalTarget);
      // Cache the allowance
      await cacheService.setAllowance(chain, tokenAddress, walletAddress, approvalTarget, allowance);
    }

    const needsApproval = BigInt(allowance.allowance) < amountInWei;

    // Build approve transaction if needed
    if (needsApproval) {
      const approveResult = router.buildApproveTransaction(tokenAddress, approvalTarget);
      const gasData = await this.getGasPrice(chain);

      approveResult.transaction.chainId = config.chainId;
      approveResult.transaction.gasLimit = GAS_LIMITS.approve.toString();

      if (gasData.supportsEIP1559) {
        approveResult.transaction.maxFeePerGas = gasData.maxFeePerGas;
        approveResult.transaction.maxPriorityFeePerGas = gasData.maxPriorityFeePerGas;
        approveResult.transaction.type = 2;
      } else {
        approveResult.transaction.gasPrice = gasData.gasPrice;
      }

      transactions.push({
        type: 'approve',
        transaction: approveResult.transaction,
      });
    }

    // V4 step 2: Permit2 internal allowance to Universal Router
    if (isV4 && router.checkPermit2Allowance) {
      const p2Allowance = await router.checkPermit2Allowance(tokenAddress, walletAddress);
      if (!p2Allowance.isValid) {
        console.log(`[RouterFactory] V4: Permit2 allowance to router missing/expired, adding approve tx`);
        const p2ApproveResult = router.buildPermit2ApproveTransaction(tokenAddress);
        const gasData = await this.getGasPrice(chain);

        p2ApproveResult.transaction.chainId = config.chainId;
        p2ApproveResult.transaction.gasLimit = GAS_LIMITS.approve.toString();

        if (gasData.supportsEIP1559) {
          p2ApproveResult.transaction.maxFeePerGas = gasData.maxFeePerGas;
          p2ApproveResult.transaction.maxPriorityFeePerGas = gasData.maxPriorityFeePerGas;
          p2ApproveResult.transaction.type = 2;
        } else {
          p2ApproveResult.transaction.gasPrice = gasData.gasPrice;
        }

        transactions.push({
          type: 'permit2-approve',
          transaction: p2ApproveResult.transaction,
        });
      }
    }

    // Determine if we need multi-hop for sell
    // V4 native ETH (address(0)) is equivalent to WETH for routing purposes
    const isEthEquivalentSell = !quoteToken?.address ||
      quoteToken.address.toLowerCase() === wethAddress.toLowerCase() ||
      quoteToken.address === '0x0000000000000000000000000000000000000000';
    const needsMultiHop = !isEthEquivalentSell;

    console.log(`[RouterFactory] Sell params: quoteToken=${JSON.stringify(quoteToken)}, wethAddress=${wethAddress}, needsMultiHop=${needsMultiHop}, hasMultiHopMethod=${!!router.buildSellTransactionMultiHop}`);

    // Build swap transaction
    let swapResult;
    if (needsMultiHop && router.buildSellTransactionMultiHop) {
      console.log(`[RouterFactory] Multi-hop sell: Token -> ${quoteToken.symbol} -> WETH`);
      swapResult = await router.buildSellTransactionMultiHop({
        tokenIn: tokenAddress,
        amountIn,
        tokenDecimals,
        slippage,
        recipient: walletAddress,
        intermediateToken: quoteToken.address,
        pairAddress,
      });
    } else {
      swapResult = await router.buildSellTransaction({
        tokenIn: tokenAddress,
        amountIn,
        tokenDecimals,
        slippage,
        recipient: walletAddress,
        pairAddress,
      });
    }

    if (!swapResult) {
      return null;
    }

    // Get gas price
    const gasData = await this.getGasPrice(chain);

    // Estimate gas (use higher fallback for V4 hooked pools)
    const gasFallback = isV4 ? GAS_LIMITS.swapV4 : null;
    let gasLimit = await this.estimateGas(chain, swapResult.transaction, walletAddress, gasFallback);

    // Apply additional multiplier for V4 (hooks can use unpredictable gas)
    if (isV4) {
      gasLimit = BigInt(Math.floor(Number(gasLimit) * 1.4));
    }

    // Add gas data to transaction
    swapResult.transaction.chainId = config.chainId;
    swapResult.transaction.gasLimit = gasLimit.toString();

    if (gasData.supportsEIP1559) {
      swapResult.transaction.maxFeePerGas = gasData.maxFeePerGas;
      swapResult.transaction.maxPriorityFeePerGas = gasData.maxPriorityFeePerGas;
      swapResult.transaction.type = 2;
    } else {
      swapResult.transaction.gasPrice = gasData.gasPrice;
    }

    transactions.push({
      type: 'swap',
      transaction: swapResult.transaction,
    });

    // Add chain info to quote
    swapResult.quote.chain = chain;
    swapResult.quote.chainId = config.chainId;
    swapResult.quote.dex = dexName;
    swapResult.quote.router = routerAddress;
    swapResult.quote.isMultiHop = needsMultiHop;

    return {
      transactions,
      needsApproval,
      quote: swapResult.quote,
    };
  }

  /**
   * Build fee transfer transaction
   */
  async buildFeeTransfer({
    chain,
    walletAddress,
    treasuryAddress,
    feeAmount,
  }) {
    const config = this.getChainConfig(chain);
    const feeAmountWei = ethers.parseEther(feeAmount.toString());
    
    const gasData = await this.getGasPrice(chain);
    
    const transaction = {
      to: treasuryAddress,
      value: feeAmountWei.toString(),
      data: '0x',
      chainId: config.chainId,
      gasLimit: GAS_LIMITS.transfer.toString(),
    };
    
    if (gasData.supportsEIP1559) {
      transaction.maxFeePerGas = gasData.maxFeePerGas;
      transaction.maxPriorityFeePerGas = gasData.maxPriorityFeePerGas;
      transaction.type = 2;
    } else {
      transaction.gasPrice = gasData.gasPrice;
    }
    
    return {
      type: 'fee',
      transaction,
    };
  }

  /**
   * Get quote from best DEX
   */
  async getBestQuote({
    chain,
    tokenIn,
    tokenOut,
    amountIn,
  }) {
    const dexes = this.getAvailableDexes(chain);
    const quotes = [];

    for (const dex of dexes) {
      try {
        const router = await this.getRouter(chain, dex.name);
        let quote;

        // V3 and LB routers use (tokenIn, tokenOut, amountIn) signature
        if (router instanceof UniswapV3Router || router instanceof TraderJoeLBRouter) {
          quote = await router.getQuote(tokenIn, tokenOut, amountIn);
        } else {
          // V2-style routers (UniswapV2, Aerodrome, TraderJoeV1) use (amountIn, path, pairAddress)
          quote = await router.getQuote(amountIn, [tokenIn, tokenOut], null);
        }

        if (quote) {
          quotes.push({
            dex: dex.name,
            ...quote,
          });
        }
      } catch (error) {
        // Skip this DEX
        continue;
      }
    }

    // Sort by amountOut descending
    quotes.sort((a, b) => {
      const aOut = BigInt(a.amountOut);
      const bOut = BigInt(b.amountOut);
      return bOut > aOut ? 1 : bOut < aOut ? -1 : 0;
    });

    return quotes;
  }

  /**
   * Broadcast signed transaction
   */
  async broadcastTransaction(chain, signedTx) {
    const provider = this.getBroadcastProvider(chain);
    const txResponse = await provider.broadcastTransaction(signedTx);

    return {
      hash: txResponse.hash,
      nonce: txResponse.nonce,
    };
  }

  /**
   * Get transaction status
   */
  async getTransactionStatus(chain, txHash) {
    const provider = this.getProvider(chain);
    
    const receipt = await provider.getTransactionReceipt(txHash);
    
    if (!receipt) {
      const tx = await provider.getTransaction(txHash);
      if (tx) {
        return { status: 'pending', hash: txHash };
      }
      return { status: 'not_found', hash: txHash };
    }
    
    return {
      status: receipt.status === 1 ? 'confirmed' : 'failed',
      hash: txHash,
      blockNumber: receipt.blockNumber,
      gasUsed: receipt.gasUsed.toString(),
    };
  }
}

// Export singleton instance
module.exports = new RouterFactory();
