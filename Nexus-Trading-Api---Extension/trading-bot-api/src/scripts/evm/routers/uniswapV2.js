/**
 * Uniswap V2 Router Script
 * 
 * Works for all V2 forks:
 * - Uniswap V2 (ETH, Base)
 * - PancakeSwap V2 (BSC)
 * - SushiSwap (multi-chain)
 * - QuickSwap (Polygon)
 * - TraderJoe V1 (Avalanche)
 * - Camelot (Arbitrum) - has referrer param
 * - Aerodrome (Base)
 * - BaseSwap (Base)
 */

const ethers = require('ethers');

// ============ ABI ============
const ROUTER_ABI = [
  // Read
  'function WETH() external view returns (address)',
  'function factory() external view returns (address)',
  'function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)',
  'function getAmountsIn(uint amountOut, address[] calldata path) external view returns (uint[] memory amounts)',
  
  // Buy (ETH -> Token)
  'function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable returns (uint[] memory amounts)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable',
  
  // Sell (Token -> ETH)
  'function swapExactTokensForETH(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external',
  
  // Token to Token
  'function swapExactTokensForTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)',
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external',
];

const FACTORY_ABI = [
  'function getPair(address tokenA, address tokenB) external view returns (address pair)',
  'function allPairs(uint) external view returns (address pair)',
  'function allPairsLength() external view returns (uint)',
];

const PAIR_ABI = [
  'function token0() external view returns (address)',
  'function token1() external view returns (address)',
  'function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function factory() external view returns (address)',
];

const ERC20_ABI = [
  'function decimals() external view returns (uint8)',
  'function symbol() external view returns (string)',
  'function name() external view returns (string)',
  'function balanceOf(address) external view returns (uint256)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function approve(address spender, uint256 amount) external returns (bool)',
];

class UniswapV2Router {
  constructor(provider, routerAddress, wethAddress = null, factoryAddress = null) {
    this.provider = provider;
    this.routerAddress = routerAddress;
    this.router = new ethers.Contract(routerAddress, ROUTER_ABI, provider);
    this.wethAddress = wethAddress;
    this._factoryAddress = factoryAddress; // Allow passing factory directly
  }

  /**
   * Initialize - get WETH address from router
   */
  async init() {
    if (!this.wethAddress) {
      this.wethAddress = await this.router.WETH();
    }
    // Use passed factory or get from router
    if (this._factoryAddress) {
      this.factoryAddress = this._factoryAddress;
    } else {
      try {
        this.factoryAddress = await this.router.factory();
      } catch (error) {
        console.log('[V2] Router has no factory() function, will require pair address');
        this.factoryAddress = null;
      }
    }
    if (this.factoryAddress) {
      this.factory = new ethers.Contract(this.factoryAddress, FACTORY_ABI, this.provider);
    }
    return this;
  }

  /**
   * Validate pair address format (must be 20-byte address, not V4 pool ID)
   */
  isValidPairAddress(pairAddress) {
    if (!pairAddress) return false;
    const cleanAddr = pairAddress.toLowerCase().replace('0x', '');
    // V2/V3 pairs are 20-byte addresses (40 hex chars)
    // V4 pool IDs are 32-byte hashes (64 hex chars)
    return cleanAddr.length === 40;
  }

  /**
   * Get quote for swap - with optional direct pair address
   */
  async getQuote(amountIn, path, pairAddress = null) {
    // Validate pair address format if provided
    if (pairAddress && !this.isValidPairAddress(pairAddress)) {
      console.log(`[V2] Invalid pair address format (${pairAddress.length} chars), skipping direct lookup`);
      pairAddress = null;
    }

    try {
      // First try router's getAmountsOut
      const amounts = await this.router.getAmountsOut(amountIn, path);
      return {
        amountIn: amounts[0],
        amountOut: amounts[amounts.length - 1],
        amounts: amounts.map(a => a.toString()),
        path,
      };
    } catch (error) {
      console.error('[V2] Quote error via router:', error.message);

      // If router fails and we have a valid pair address, calculate directly from reserves
      if (pairAddress && path.length === 2) {
        console.log('[V2] Trying direct pair quote with address:', pairAddress);
        return this.getQuoteFromPair(amountIn, path, pairAddress);
      }

      return null;
    }
  }

  /**
   * Get quote directly from pair reserves (bypass router/factory)
   * This is useful when the router's factory doesn't know about the pair
   */
  async getQuoteFromPair(amountIn, path, pairAddress) {
    try {
      const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
      const [reserve0, reserve1] = await pair.getReserves();
      const token0 = await pair.token0();
      
      // Determine input/output reserves based on path
      const isToken0Input = token0.toLowerCase() === path[0].toLowerCase();
      const reserveIn = isToken0Input ? reserve0 : reserve1;
      const reserveOut = isToken0Input ? reserve1 : reserve0;
      
      // V2 swap formula: amountOut = (amountIn * 997 * reserveOut) / (reserveIn * 1000 + amountIn * 997)
      const amountInBig = BigInt(amountIn.toString());
      const reserveInBig = BigInt(reserveIn.toString());
      const reserveOutBig = BigInt(reserveOut.toString());
      
      const amountInWithFee = amountInBig * 997n;
      const numerator = amountInWithFee * reserveOutBig;
      const denominator = reserveInBig * 1000n + amountInWithFee;
      const amountOut = numerator / denominator;
      
      console.log('[V2] Direct pair quote successful:', {
        reserveIn: reserveIn.toString(),
        reserveOut: reserveOut.toString(),
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
      });
      
      return {
        amountIn: amountInBig,
        amountOut: amountOut,
        amounts: [amountInBig.toString(), amountOut.toString()],
        path,
        source: 'direct_pair',
      };
    } catch (error) {
      console.error('[V2] Direct pair quote error:', error.message);
      return null;
    }
  }

  /**
   * Check if pair exists
   */
  async pairExists(tokenA, tokenB) {
    try {
      if (!this.factory) {
        console.log('[V2] No factory available, cannot check pair existence');
        return false;
      }
      const pairAddress = await this.factory.getPair(tokenA, tokenB);
      return pairAddress !== ethers.ZeroAddress;
    } catch {
      return false;
    }
  }

  /**
   * Get pair reserves
   */
  async getReserves(tokenA, tokenB) {
    try {
      if (!this.factory) {
        console.log('[V2] No factory available, cannot get reserves');
        return null;
      }
      const pairAddress = await this.factory.getPair(tokenA, tokenB);
      if (pairAddress === ethers.ZeroAddress) return null;
      
      const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
      const [reserve0, reserve1] = await pair.getReserves();
      const token0 = await pair.token0();
      
      // Return reserves in correct order
      if (token0.toLowerCase() === tokenA.toLowerCase()) {
        return { reserveA: reserve0, reserveB: reserve1 };
      } else {
        return { reserveA: reserve1, reserveB: reserve0 };
      }
    } catch (error) {
      console.error('[V2] getReserves error:', error.message);
      return null;
    }
  }

  /**
   * Calculate price impact
   */
  async getPriceImpact(amountIn, path) {
    try {
      const quote = await this.getQuote(amountIn, path);
      if (!quote) return null;
      
      // Get reserves for first pair
      const reserves = await this.getReserves(path[0], path[1]);
      if (!reserves) return null;
      
      // Simple price impact calculation
      const amountInBig = BigInt(amountIn.toString());
      const reserveIn = BigInt(reserves.reserveA.toString());
      
      // Impact = amountIn / reserveIn * 100
      const impact = Number(amountInBig * 10000n / reserveIn) / 100;
      
      return {
        priceImpact: impact,
        priceImpactFormatted: `${impact.toFixed(2)}%`,
      };
    } catch (error) {
      console.error('[V2] Price impact error:', error.message);
      return null;
    }
  }

  /**
   * Build BUY transaction (ETH -> Token)
   * @param {object} options
   * @param {string} options.tokenOut - Token address to buy
   * @param {string|BigInt} options.amountIn - Amount of ETH to spend
   * @param {number} options.slippage - Slippage percentage (default 1%)
   * @param {string} options.recipient - Recipient wallet address
   * @param {number} options.deadline - Transaction deadline timestamp
   * @param {string} options.pairAddress - Optional: Direct pair address to skip factory lookup
   * @param {boolean} options.supportFeeOnTransfer - Use fee-on-transfer function (default false for regular tokens)
   */
  async buildBuyTransaction({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null,
    supportFeeOnTransfer = false,
  }) {
    // Get quote
    const path = [this.wethAddress, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // Try to get quote, with fallback to direct pair if provided
    const quote = await this.getQuote(amountInWei, path, pairAddress);
    if (!quote) {
      // Return null instead of throwing - let factory try other DEXes
      return null;
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline (default 20 minutes)
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactETHForTokensSupportingFeeOnTransferTokens'
      : 'swapExactETHForTokens';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountOutMin,
      path,
      recipient,
      txDeadline,
    ]);
    
    // Get price impact
    const impact = await this.getPriceImpact(amountInWei, path);
    
    return {
      transaction: {
        to: this.routerAddress,
        data,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: quote.amountOut.toString(),
        amountOutMin: amountOutMin.toString(),
        slippage,
        path,
        deadline: txDeadline,
        priceImpact: impact?.priceImpactFormatted || 'unknown',
        router: this.routerAddress,
        dexType: 'v2',
      },
    };
  }

  /**
   * Build BUY transaction with multi-hop (ETH -> IntermediateToken -> Token)
   * Used when the pair's quote token is not WETH (e.g., USDT, USDC)
   */
  async buildBuyTransactionMultiHop({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
    pairAddress = null, // Optional: pair address for the second hop (intermediateToken -> tokenOut)
    supportFeeOnTransfer = false,
  }) {
    // Multi-hop path: WETH -> IntermediateToken -> TokenOut
    const path = [this.wethAddress, intermediateToken, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // For multi-hop, we can't use direct pair quote, need router
    const quote = await this.getQuote(amountInWei, path, null);
    if (!quote) {
      return null;
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactETHForTokensSupportingFeeOnTransferTokens'
      : 'swapExactETHForTokens';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountOutMin,
      path,
      recipient,
      txDeadline,
    ]);
    
    return {
      transaction: {
        to: this.routerAddress,
        data,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: quote.amountOut.toString(),
        amountOutMin: amountOutMin.toString(),
        slippage,
        path,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'v2',
        isMultiHop: true,
      },
    };
  }

  /**
   * Build SELL transaction (Token -> ETH)
   * Note: supportFeeOnTransfer defaults to TRUE for sell because tokens being sold
   * often have transfer taxes that require the fee-on-transfer function
   */
  async buildSellTransaction({
    tokenIn,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null, // Optional: Direct pair address
    supportFeeOnTransfer = true, // Default TRUE for sell - tokens may have taxes
  }) {
    // Get quote
    const path = [tokenIn, this.wethAddress];
    const amountInWei = typeof amountIn === 'string' 
      ? ethers.parseUnits(amountIn, tokenDecimals) 
      : amountIn;
    
    const quote = await this.getQuote(amountInWei, path, pairAddress);
    if (!quote || quote.amountOut === undefined || quote.amountOut === null) {
      throw new Error('Could not get quote for swap - no amountOut returned');
    }

    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactTokensForETHSupportingFeeOnTransferTokens'
      : 'swapExactTokensForETH';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountInWei,
      amountOutMin,
      path,
      recipient,
      txDeadline,
    ]);
    
    // Get price impact
    const impact = await this.getPriceImpact(amountInWei, path);
    
    return {
      transaction: {
        to: this.routerAddress,
        data,
        value: '0',
      },
      quote: {
        amountIn: amountInWei.toString(),
        expectedOut: quote.amountOut.toString(),
        expectedOutFormatted: ethers.formatEther(quote.amountOut),
        amountOutMin: amountOutMin.toString(),
        amountOutMinFormatted: ethers.formatEther(amountOutMin),
        slippage,
        path,
        deadline: txDeadline,
        priceImpact: impact?.priceImpactFormatted || 'unknown',
        router: this.routerAddress,
        dexType: 'v2',
      },
    };
  }

  /**
   * Build APPROVE transaction
   */
  buildApproveTransaction(tokenAddress, spender = null, amount = null) {
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, this.provider);
    const approveAmount = amount || ethers.MaxUint256;
    const spenderAddress = spender || this.routerAddress;
    
    const data = token.interface.encodeFunctionData('approve', [
      spenderAddress,
      approveAmount,
    ]);
    
    return {
      transaction: {
        to: tokenAddress,
        data,
        value: '0',
      },
      spender: spenderAddress,
      amount: approveAmount.toString(),
    };
  }

  /**
   * Check allowance
   */
  async checkAllowance(tokenAddress, owner, spender = null) {
    const token = new ethers.Contract(tokenAddress, ERC20_ABI, this.provider);
    const spenderAddress = spender || this.routerAddress;
    
    const allowance = await token.allowance(owner, spenderAddress);
    
    return {
      allowance: allowance.toString(),
      hasAllowance: allowance > 0n,
      isUnlimited: allowance >= ethers.MaxUint256 / 2n,
    };
  }
}

module.exports = UniswapV2Router;
