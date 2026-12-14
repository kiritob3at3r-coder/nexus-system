/**
 * TraderJoe V1 Router Script (Avalanche)
 *
 * Specific implementation for TraderJoe on Avalanche.
 * Uses AVAX-specific function names instead of ETH.
 *
 * Router: 0x60aE616a2155Ee3d9A68541Ba4544862310933d4
 *
 * Key differences from UniswapV2:
 * - WAVAX() instead of WETH()
 * - swapExactAVAXForTokens instead of swapExactETHForTokens
 * - swapExactTokensForAVAX instead of swapExactTokensForETH
 */

const ethers = require('ethers');

// ============ ABI ============
const ROUTER_ABI = [
  // Read
  'function WAVAX() external view returns (address)',
  'function factory() external view returns (address)',
  'function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)',
  'function getAmountsIn(uint amountOut, address[] calldata path) external view returns (uint[] memory amounts)',

  // Buy (AVAX -> Token)
  'function swapExactAVAXForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable returns (uint[] memory amounts)',
  'function swapExactAVAXForTokensSupportingFeeOnTransferTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable',

  // Sell (Token -> AVAX)
  'function swapExactTokensForAVAX(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external returns (uint[] memory amounts)',
  'function swapExactTokensForAVAXSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external',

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

class TraderJoeV1Router {
  constructor(provider, routerAddress, wethAddress = null, factoryAddress = null) {
    this.provider = provider;
    this.routerAddress = routerAddress;
    this.router = new ethers.Contract(routerAddress, ROUTER_ABI, provider);
    this.wethAddress = wethAddress;
    this._factoryAddress = factoryAddress;
  }

  /**
   * Initialize - get WAVAX address from router
   */
  async init() {
    if (!this.wethAddress) {
      this.wethAddress = await this.router.WAVAX();
    }
    // Use passed factory or get from router
    if (this._factoryAddress) {
      this.factoryAddress = this._factoryAddress;
    } else {
      try {
        this.factoryAddress = await this.router.factory();
      } catch (error) {
        console.log('[TJ-V1] Router has no factory() function, will require pair address');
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
    return cleanAddr.length === 40;
  }

  /**
   * Get quote for swap - with optional direct pair address
   */
  async getQuote(amountIn, path, pairAddress = null) {
    if (pairAddress && !this.isValidPairAddress(pairAddress)) {
      console.log(`[TJ-V1] Invalid pair address format (${pairAddress.length} chars), skipping direct lookup`);
      pairAddress = null;
    }

    try {
      const amounts = await this.router.getAmountsOut(amountIn, path);
      return {
        amountIn: amounts[0],
        amountOut: amounts[amounts.length - 1],
        amounts: amounts.map(a => a.toString()),
        path,
      };
    } catch (error) {
      console.error('[TJ-V1] Quote error via router:', error.message);

      if (pairAddress && path.length === 2) {
        console.log('[TJ-V1] Trying direct pair quote with address:', pairAddress);
        return this.getQuoteFromPair(amountIn, path, pairAddress);
      }

      return null;
    }
  }

  /**
   * Get quote directly from pair reserves (bypass router/factory)
   */
  async getQuoteFromPair(amountIn, path, pairAddress) {
    try {
      const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
      const [reserve0, reserve1] = await pair.getReserves();
      const token0 = await pair.token0();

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

      console.log('[TJ-V1] Direct pair quote successful:', {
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
      console.error('[TJ-V1] Direct pair quote error:', error.message);
      return null;
    }
  }

  /**
   * Check if pair exists
   */
  async pairExists(tokenA, tokenB) {
    try {
      if (!this.factory) {
        console.log('[TJ-V1] No factory available, cannot check pair existence');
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
        console.log('[TJ-V1] No factory available, cannot get reserves');
        return null;
      }
      const pairAddress = await this.factory.getPair(tokenA, tokenB);
      if (pairAddress === ethers.ZeroAddress) return null;

      const pair = new ethers.Contract(pairAddress, PAIR_ABI, this.provider);
      const [reserve0, reserve1] = await pair.getReserves();
      const token0 = await pair.token0();

      if (token0.toLowerCase() === tokenA.toLowerCase()) {
        return { reserveA: reserve0, reserveB: reserve1 };
      } else {
        return { reserveA: reserve1, reserveB: reserve0 };
      }
    } catch (error) {
      console.error('[TJ-V1] getReserves error:', error.message);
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

      const reserves = await this.getReserves(path[0], path[1]);
      if (!reserves) return null;

      const amountInBig = BigInt(amountIn.toString());
      const reserveIn = BigInt(reserves.reserveA.toString());

      const impact = Number(amountInBig * 10000n / reserveIn) / 100;

      return {
        priceImpact: impact,
        priceImpactFormatted: `${impact.toFixed(2)}%`,
      };
    } catch (error) {
      console.error('[TJ-V1] Price impact error:', error.message);
      return null;
    }
  }

  /**
   * Build BUY transaction (AVAX -> Token)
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
    const path = [this.wethAddress, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;

    const quote = await this.getQuote(amountInWei, path, pairAddress);
    if (!quote) {
      return null;
    }

    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // Use AVAX-specific function names
    const functionName = supportFeeOnTransfer
      ? 'swapExactAVAXForTokensSupportingFeeOnTransferTokens'
      : 'swapExactAVAXForTokens';

    const data = this.router.interface.encodeFunctionData(functionName, [
      amountOutMin,
      path,
      recipient,
      txDeadline,
    ]);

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
        dexType: 'traderjoe-v1',
      },
    };
  }

  /**
   * Build BUY transaction with multi-hop (AVAX -> IntermediateToken -> Token)
   */
  async buildBuyTransactionMultiHop({
    tokenOut,
    amountIn,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
    pairAddress = null,
    supportFeeOnTransfer = false,
  }) {
    const path = [this.wethAddress, intermediateToken, tokenOut];
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;

    const quote = await this.getQuote(amountInWei, path, null);
    if (!quote) {
      return null;
    }

    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // Use AVAX-specific function names
    const functionName = supportFeeOnTransfer
      ? 'swapExactAVAXForTokensSupportingFeeOnTransferTokens'
      : 'swapExactAVAXForTokens';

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
        dexType: 'traderjoe-v1',
        isMultiHop: true,
      },
    };
  }

  /**
   * Build SELL transaction (Token -> AVAX)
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
    if (!quote || quote.amountOut === undefined || quote.amountOut === null) {
      throw new Error('Could not get quote for swap - no amountOut returned');
    }

    const amountOut = BigInt(quote.amountOut.toString());
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;

    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // Use AVAX-specific function names
    const functionName = supportFeeOnTransfer
      ? 'swapExactTokensForAVAXSupportingFeeOnTransferTokens'
      : 'swapExactTokensForAVAX';

    const data = this.router.interface.encodeFunctionData(functionName, [
      amountInWei,
      amountOutMin,
      path,
      recipient,
      txDeadline,
    ]);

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
        dexType: 'traderjoe-v1',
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

module.exports = TraderJoeV1Router;
