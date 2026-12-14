/**
 * Aerodrome Router Script
 * 
 * Aerodrome is a Solidly-fork DEX on Base chain.
 * It has "stable" and "volatile" pairs with different fee structures.
 * 
 * Key differences from standard V2:
 * - Pairs can be stable (0.05% fee) or volatile (0.3% fee)
 * - Router has different function signatures that include the "stable" bool
 * - Factory uses getPair(tokenA, tokenB, stable) instead of getPair(tokenA, tokenB)
 */

const ethers = require('ethers');

// ============ ABI ============
const ROUTER_ABI = [
  // Read
  'function weth() external view returns (address)',
  'function factory() external view returns (address)',
  'function defaultFactory() external view returns (address)',
  'function getAmountsOut(uint amountIn, (address from, address to, bool stable, address factory)[] calldata routes) external view returns (uint[] memory amounts)',
  
  // Legacy V2-style functions (some Aerodrome routers support these)
  'function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)',
  
  // Buy (ETH -> Token) - Aerodrome style with routes
  'function swapExactETHForTokens(uint amountOutMin, (address from, address to, bool stable, address factory)[] calldata routes, address to, uint deadline) external payable returns (uint[] memory amounts)',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin, (address from, address to, bool stable, address factory)[] calldata routes, address to, uint deadline) external payable',
  
  // Sell (Token -> ETH) - Aerodrome style with routes
  'function swapExactTokensForETH(uint amountIn, uint amountOutMin, (address from, address to, bool stable, address factory)[] calldata routes, address to, uint deadline) external returns (uint[] memory amounts)',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, (address from, address to, bool stable, address factory)[] calldata routes, address to, uint deadline) external',
];

const FACTORY_ABI = [
  'function getPair(address tokenA, address tokenB, bool stable) external view returns (address pair)',
  'function allPairs(uint) external view returns (address pair)',
  'function allPairsLength() external view returns (uint)',
  'function isPair(address pair) external view returns (bool)',
];

const PAIR_ABI = [
  'function token0() external view returns (address)',
  'function token1() external view returns (address)',
  'function getReserves() external view returns (uint112 reserve0, uint112 reserve1, uint32 blockTimestampLast)',
  'function stable() external view returns (bool)',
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

class AerodromeRouter {
  constructor(provider, routerAddress, wethAddress = null, factoryAddress = null) {
    this.provider = provider;
    this.routerAddress = routerAddress;
    this.router = new ethers.Contract(routerAddress, ROUTER_ABI, provider);
    this.wethAddress = wethAddress;
    this._factoryAddress = factoryAddress;
  }

  /**
   * Initialize - get WETH address from router
   */
  async init() {
    if (!this.wethAddress) {
      try {
        this.wethAddress = await this.router.weth();
      } catch {
        // Fallback to Base WETH
        this.wethAddress = '0x4200000000000000000000000000000000000006';
      }
    }
    
    if (this._factoryAddress) {
      this.factoryAddress = this._factoryAddress;
    } else {
      try {
        this.factoryAddress = await this.router.defaultFactory();
      } catch {
        try {
          this.factoryAddress = await this.router.factory();
        } catch {
          this.factoryAddress = '0x420DD381b31aEf6683db6B902084cB0FFECe40Da'; // Aerodrome factory
        }
      }
    }
    
    this.factory = new ethers.Contract(this.factoryAddress, FACTORY_ABI, this.provider);
    return this;
  }

  // Minimum liquidity in USD equivalent to attempt a swap
  static MIN_LIQUIDITY_USD = 1000; // $1000 minimum

  /**
   * Get quote for swap using Aerodrome's route structure
   */
  async getQuote(amountIn, path, pairAddress = null) {
    try {
      // First, determine if pair is stable or volatile
      let isStable = false;

      if (pairAddress) {
        // Verify pairAddress is a valid 20-byte address (not a V4 pool ID)
        const cleanAddr = pairAddress.toLowerCase().replace('0x', '');
        if (cleanAddr.length !== 40) {
          console.log(`[Aerodrome] Invalid pair address format (${cleanAddr.length} chars), skipping`);
          return null;
        }

        try {
          const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
          isStable = await pair.stable();
          console.log(`[Aerodrome] Pair ${pairAddress} is ${isStable ? 'stable' : 'volatile'}`);
        } catch {
          console.log('[Aerodrome] Could not determine pair type, defaulting to volatile');
        }
      } else {
        // Try to find the pair - check volatile first (more common for meme tokens)
        const volatilePair = await this.factory.getPair(path[0], path[1], false);
        if (volatilePair !== ethers.ZeroAddress) {
          pairAddress = volatilePair;
          isStable = false;
        } else {
          const stablePair = await this.factory.getPair(path[0], path[1], true);
          if (stablePair !== ethers.ZeroAddress) {
            pairAddress = stablePair;
            isStable = true;
          }
        }
      }

      if (!pairAddress || pairAddress === ethers.ZeroAddress) {
        console.log('[Aerodrome] No pair found');
        return null;
      }

      // Verify pair has sufficient liquidity before proceeding
      try {
        const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
        const [reserve0, reserve1] = await pair.getReserves();
        const token0 = await pair.token0();

        // Check if this is a WETH pair and verify liquidity
        const isToken0Weth = token0.toLowerCase() === this.wethAddress.toLowerCase();
        const wethReserve = isToken0Weth ? reserve0 : reserve1;

        // Require at least 0.5 ETH liquidity (~$1000 at typical prices)
        const minWethReserve = ethers.parseEther('0.5');
        if (wethReserve < minWethReserve) {
          console.log(`[Aerodrome] Insufficient liquidity: ${ethers.formatEther(wethReserve)} ETH (min: 0.5)`);
          return null;
        }

        console.log(`[Aerodrome] Pair liquidity: ${ethers.formatEther(wethReserve)} ETH`);
      } catch (liquidityError) {
        console.log(`[Aerodrome] Could not verify liquidity: ${liquidityError.message}`);
        // Continue anyway if we can't check liquidity
      }
      
      // Build Aerodrome route
      const routes = [{
        from: path[0],
        to: path[1],
        stable: isStable,
        factory: this.factoryAddress,
      }];
      
      try {
        // Try Aerodrome-style getAmountsOut with routes
        const amounts = await this.router['getAmountsOut(uint256,(address,address,bool,address)[])'](amountIn, routes);
        return {
          amountIn: amounts[0],
          amountOut: amounts[amounts.length - 1],
          amounts: amounts.map(a => a.toString()),
          path,
          routes,
          isStable,
        };
      } catch (routeError) {
        console.log('[Aerodrome] Route-style quote failed, trying direct pair calculation');
        // Fallback to direct pair calculation
        return this.getQuoteFromPair(amountIn, path, pairAddress, isStable);
      }
    } catch (error) {
      console.error('[Aerodrome] Quote error:', error.message);
      
      // If we have a pair address, try direct calculation
      if (pairAddress) {
        return this.getQuoteFromPair(amountIn, path, pairAddress, false);
      }
      
      return null;
    }
  }

  /**
   * Get quote directly from pair reserves
   */
  async getQuoteFromPair(amountIn, path, pairAddress, isStable = false) {
    try {
      const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
      const [reserve0, reserve1] = await pair.getReserves();
      const token0 = await pair.token0();
      
      // Determine input/output reserves based on path
      const isToken0Input = token0.toLowerCase() === path[0].toLowerCase();
      const reserveIn = isToken0Input ? reserve0 : reserve1;
      const reserveOut = isToken0Input ? reserve1 : reserve0;
      
      // Calculate output
      const amountInBig = BigInt(amountIn.toString());
      const reserveInBig = BigInt(reserveIn.toString());
      const reserveOutBig = BigInt(reserveOut.toString());
      
      let amountOut;
      if (isStable) {
        // Stable pools use x³y+xy³=k formula, simplified calculation
        const fee = amountInBig * 5n / 10000n; // 0.05% fee
        const amountInAfterFee = amountInBig - fee;
        // Simplified stable swap (actual formula is more complex)
        amountOut = (amountInAfterFee * reserveOutBig) / (reserveInBig + amountInAfterFee);
      } else {
        // Volatile pools use standard x*y=k formula with 0.3% fee
        const amountInWithFee = amountInBig * 997n;
        const numerator = amountInWithFee * reserveOutBig;
        const denominator = reserveInBig * 1000n + amountInWithFee;
        amountOut = numerator / denominator;
      }
      
      console.log('[Aerodrome] Direct pair quote:', {
        reserveIn: reserveIn.toString(),
        reserveOut: reserveOut.toString(),
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
        isStable,
      });
      
      return {
        amountIn: amountInBig,
        amountOut: amountOut,
        amounts: [amountInBig.toString(), amountOut.toString()],
        path,
        isStable,
        source: 'direct_pair',
      };
    } catch (error) {
      console.error('[Aerodrome] Direct pair quote error:', error.message);
      return null;
    }
  }

  /**
   * Build BUY transaction (ETH -> Token)
   */
  async buildBuyTransaction({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null,
    supportFeeOnTransfer = true,
  }) {
    const path = [this.wethAddress, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    const quote = await this.getQuote(amountInWei, path, pairAddress);
    if (!quote) {
      return null;
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Build Aerodrome routes
    const routes = quote.routes || [{
      from: path[0],
      to: path[1],
      stable: quote.isStable || false,
      factory: this.factoryAddress,
    }];
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactETHForTokensSupportingFeeOnTransferTokens'
      : 'swapExactETHForTokens';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountOutMin,
      routes,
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
        routes,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'aerodrome',
        isStable: quote.isStable || false,
      },
    };
  }

  /**
   * Build BUY transaction with multi-hop
   */
  async buildBuyTransactionMultiHop({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
    pairAddress = null,
    supportFeeOnTransfer = true,
  }) {
    // For multi-hop, we need to find both pairs
    const path = [this.wethAddress, intermediateToken, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // Build routes for multi-hop
    const routes = [
      {
        from: this.wethAddress,
        to: intermediateToken,
        stable: false, // Most intermediate hops are volatile
        factory: this.factoryAddress,
      },
      {
        from: intermediateToken,
        to: tokenOut,
        stable: false,
        factory: this.factoryAddress,
      },
    ];
    
    try {
      const amounts = await this.router['getAmountsOut(uint256,(address,address,bool,address)[])'](amountInWei, routes);
      
      const amountOut = BigInt(amounts[amounts.length - 1].toString());
      const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
      const amountOutMin = amountOut * slippageMultiplier / 10000n;
      
      const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
      
      const functionName = supportFeeOnTransfer 
        ? 'swapExactETHForTokensSupportingFeeOnTransferTokens'
        : 'swapExactETHForTokens';
      
      const data = this.router.interface.encodeFunctionData(functionName, [
        amountOutMin,
        routes,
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
          expectedOut: amountOut.toString(),
          amountOutMin: amountOutMin.toString(),
          slippage,
          path,
          routes,
          deadline: txDeadline,
          router: this.routerAddress,
          dexType: 'aerodrome',
          isMultiHop: true,
        },
      };
    } catch (error) {
      console.error('[Aerodrome] Multi-hop quote error:', error.message);
      return null;
    }
  }

  /**
   * Build SELL transaction (Token -> ETH)
   */
  async buildSellTransaction({
    tokenIn,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    recipient,
    deadline = null,
    pairAddress = null,
    supportFeeOnTransfer = true,
  }) {
    const path = [tokenIn, this.wethAddress];
    const amountInWei = typeof amountIn === 'string' 
      ? ethers.parseUnits(amountIn, tokenDecimals) 
      : amountIn;
    
    const quote = await this.getQuote(amountInWei, path, pairAddress);
    if (!quote) {
      throw new Error('Could not get quote for swap');
    }
    
    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    const routes = quote.routes || [{
      from: path[0],
      to: path[1],
      stable: quote.isStable || false,
      factory: this.factoryAddress,
    }];
    
    const functionName = supportFeeOnTransfer 
      ? 'swapExactTokensForETHSupportingFeeOnTransferTokens'
      : 'swapExactTokensForETH';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountInWei,
      amountOutMin,
      routes,
      recipient,
      txDeadline,
    ]);
    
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
        routes,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'aerodrome',
        isStable: quote.isStable || false,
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

module.exports = AerodromeRouter;
