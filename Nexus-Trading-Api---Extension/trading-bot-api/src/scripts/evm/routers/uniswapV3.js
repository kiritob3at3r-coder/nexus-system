/**
 * Uniswap V3 Router Script
 * 
 * Works for:
 * - Uniswap V3 (ETH, Arbitrum, Polygon, Base)
 * - PancakeSwap V3 (BSC, ETH)
 * 
 * V3 differences from V2:
 * - Uses fee tiers (100, 500, 3000, 10000 = 0.01%, 0.05%, 0.3%, 1%)
 * - Uses Quoter contract for quotes (not router)
 * - Uses exactInputSingle / exactInput for swaps
 * - Concentrated liquidity (different price impact calc)
 */

const ethers = require('ethers');

// ============ ABI ============
const SWAP_ROUTER_ABI = [
  // V3 SwapRouter
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)',
  'function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum)) external payable returns (uint256 amountOut)',
  'function exactOutputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountOut, uint256 amountInMaximum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountIn)',
  
  // Multicall for wrapping/unwrapping
  'function multicall(bytes[] calldata data) external payable returns (bytes[] memory results)',
  'function multicall(uint256 deadline, bytes[] calldata data) external payable returns (bytes[] memory results)',
  
  // WETH operations
  'function unwrapWETH9(uint256 amountMinimum, address recipient) external payable',
  'function refundETH() external payable',
  'function WETH9() external view returns (address)',
];

// SwapRouter02 (newer version used on most chains)
const SWAP_ROUTER_02_ABI = [
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) external payable returns (uint256 amountOut)',
  'function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum)) external payable returns (uint256 amountOut)',
  'function multicall(uint256 deadline, bytes[] calldata data) external payable returns (bytes[] memory results)',
  'function multicall(bytes32 previousBlockhash, bytes[] calldata data) external payable returns (bytes[] memory results)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) external payable',
  'function WETH9() external view returns (address)',
];

const QUOTER_V2_ABI = [
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
  'function quoteExactInput(bytes path, uint256 amountIn) external returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)',
];

const FACTORY_ABI = [
  'function getPool(address tokenA, address tokenB, uint24 fee) external view returns (address pool)',
];

const POOL_ABI = [
  'function token0() external view returns (address)',
  'function token1() external view returns (address)',
  'function fee() external view returns (uint24)',
  'function liquidity() external view returns (uint128)',
  'function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)',
];

const ERC20_ABI = [
  'function decimals() external view returns (uint8)',
  'function symbol() external view returns (string)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function approve(address spender, uint256 amount) external returns (bool)',
];

// Default fee tiers (Uniswap V3 standard)
const DEFAULT_FEE_TIERS = [100, 500, 3000, 10000]; // 0.01%, 0.05%, 0.3%, 1%
// PancakeSwap V3 uses 2500 instead of 3000
const PANCAKE_FEE_TIERS = [100, 500, 2500, 10000]; // 0.01%, 0.05%, 0.25%, 1%
// Combined for maximum compatibility
const ALL_FEE_TIERS = [100, 500, 2500, 3000, 10000]; // 0.01%, 0.05%, 0.25%, 0.3%, 1%

class UniswapV3Router {
  constructor(provider, routerAddress, quoterAddress, factoryAddress, wethAddress = null, feeTiers = null) {
    this.provider = provider;
    this.routerAddress = routerAddress;
    this.quoterAddress = quoterAddress;
    this.factoryAddress = factoryAddress;
    this.wethAddress = wethAddress;
    // Use provided fee tiers or default to all tiers for maximum compatibility
    this.feeTiers = feeTiers || ALL_FEE_TIERS;

    this.router = new ethers.Contract(routerAddress, SWAP_ROUTER_02_ABI, provider);
    this.quoter = new ethers.Contract(quoterAddress, QUOTER_V2_ABI, provider);
    this.factory = new ethers.Contract(factoryAddress, FACTORY_ABI, provider);
  }

  /**
   * Initialize - get WETH address
   */
  async init() {
    if (!this.wethAddress) {
      try {
        this.wethAddress = await this.router.WETH9();
      } catch {
        // Some routers don't have WETH9, need to pass it in constructor
        throw new Error('WETH address required for V3 router');
      }
    }
    return this;
  }

  /**
   * Find best fee tier for a pair
   */
  async findBestFeeTier(tokenA, tokenB) {
    let bestPool = null;
    let bestLiquidity = 0n;
    let bestFee = null;

    console.log(`[V3] Finding best fee tier for ${tokenA.slice(0, 10)}... -> ${tokenB.slice(0, 10)}... (checking ${this.feeTiers.length} tiers: ${this.feeTiers.join(', ')})`);

    for (const fee of this.feeTiers) {
      try {
        const poolAddress = await this.factory.getPool(tokenA, tokenB, fee);
        if (poolAddress === ethers.ZeroAddress) {
          console.log(`[V3]   Fee ${fee}: no pool`);
          continue;
        }

        const pool = new ethers.Contract(poolAddress, POOL_ABI, this.provider);
        const liquidity = await pool.liquidity();
        console.log(`[V3]   Fee ${fee}: pool ${poolAddress.slice(0, 10)}..., liquidity ${liquidity.toString()}`);

        if (liquidity > bestLiquidity) {
          bestLiquidity = liquidity;
          bestPool = poolAddress;
          bestFee = fee;
        }
      } catch (error) {
        console.log(`[V3]   Fee ${fee}: error - ${error.message?.slice(0, 50)}`);
        continue;
      }
    }

    console.log(`[V3] Best pool: ${bestPool ? bestPool.slice(0, 10) + '...' : 'none'}, fee: ${bestFee}, liquidity: ${bestLiquidity.toString()}`);
    return { poolAddress: bestPool, fee: bestFee, liquidity: bestLiquidity.toString() };
  }

  /**
   * Get quote using Quoter contract, with fallback for fee-on-transfer tokens
   */
  async getQuote(tokenIn, tokenOut, amountIn, fee = null) {
    // Find best fee tier if not provided
    if (!fee) {
      const bestTier = await this.findBestFeeTier(tokenIn, tokenOut);
      if (!bestTier.fee) {
        console.error('[V3] No liquidity pool found');
        return null;
      }
      fee = bestTier.fee;
    }

    try {
      // Use staticCall to simulate the quote
      const quoteParams = {
        tokenIn,
        tokenOut,
        amountIn,
        fee,
        sqrtPriceLimitX96: 0,
      };

      const result = await this.quoter.quoteExactInputSingle.staticCall(quoteParams);

      return {
        amountIn: amountIn.toString(),
        amountOut: result.amountOut.toString(),
        fee,
        feeFormatted: `${fee / 10000}%`,
        gasEstimate: result.gasEstimate?.toString() || '200000',
      };
    } catch (error) {
      const reason = error.revert?.args?.[0] || error.reason || '';
      console.warn(`[V3] Quoter failed (${reason}), trying pool-state fallback...`);

      // "TF" = Transfer Failed — token has a transfer tax that breaks the quoter simulation
      // Fall back to calculating quote from pool's sqrtPriceX96
      try {
        const poolAddress = await this.factory.getPool(tokenIn, tokenOut, fee);
        if (!poolAddress || poolAddress === ethers.ZeroAddress) return null;

        const pool = new ethers.Contract(poolAddress, POOL_ABI, this.provider);
        const [slot0, token0Addr] = await Promise.all([
          pool.slot0(),
          pool.token0(),
        ]);

        const sqrtPriceX96 = slot0.sqrtPriceX96;
        const isToken0In = tokenIn.toLowerCase() === token0Addr.toLowerCase();

        // Get decimals for both tokens
        const tokenInContract = new ethers.Contract(tokenIn, ERC20_ABI, this.provider);
        const tokenOutContract = new ethers.Contract(tokenOut, ERC20_ABI, this.provider);
        const [decimalsIn, decimalsOut] = await Promise.all([
          tokenInContract.decimals(),
          tokenOutContract.decimals(),
        ]);

        // Calculate price from sqrtPriceX96
        // price = (sqrtPriceX96 / 2^96)^2 = token1/token0 (in raw units)
        const Q96 = 2n ** 96n;
        let amountOut;

        if (isToken0In) {
          // Selling token0 for token1: amountOut = amountIn * price
          amountOut = (BigInt(amountIn) * sqrtPriceX96 * sqrtPriceX96) / (Q96 * Q96);
        } else {
          // Selling token1 for token0: amountOut = amountIn / price
          amountOut = (BigInt(amountIn) * Q96 * Q96) / (sqrtPriceX96 * sqrtPriceX96);
        }

        // Deduct pool fee
        amountOut = amountOut * BigInt(1000000 - fee) / 1000000n;

        console.log(`[V3] Pool-state quote: ${amountOut.toString()} (fee-on-transfer fallback)`);

        return {
          amountIn: amountIn.toString(),
          amountOut: amountOut.toString(),
          fee,
          feeFormatted: `${fee / 10000}%`,
          gasEstimate: '250000',
          isFeeOnTransfer: true,
        };
      } catch (fallbackErr) {
        console.error('[V3] Pool-state fallback also failed:', fallbackErr.message);
        return null;
      }
    }
  }

  /**
   * Encode path for multi-hop swaps
   * Path format: token0 + fee + token1 + fee + token2 (packed)
   */
  encodePath(tokens, fees) {
    if (tokens.length !== fees.length + 1) {
      throw new Error('Invalid path: tokens length should be fees length + 1');
    }
    
    let encoded = '0x';
    for (let i = 0; i < fees.length; i++) {
      // Address (20 bytes)
      encoded += tokens[i].slice(2).toLowerCase();
      // Fee (3 bytes)
      encoded += fees[i].toString(16).padStart(6, '0');
    }
    // Last token
    encoded += tokens[tokens.length - 1].slice(2).toLowerCase();
    
    return encoded;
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
    fee = null,
  }) {
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // Find best fee tier if not provided
    if (!fee) {
      const bestTier = await this.findBestFeeTier(this.wethAddress, tokenOut);
      if (!bestTier.fee) {
        // No pool found - return null to try other DEXes
        return null;
      }
      fee = bestTier.fee;
    }
    
    // Get quote
    const quote = await this.getQuote(this.wethAddress, tokenOut, amountInWei, fee);
    if (!quote) {
      return null;
    }

    // Calculate amountOutMin with slippage
    // For fee-on-transfer tokens, add extra slippage to account for transfer tax
    const effectiveSlippage = quote.isFeeOnTransfer ? Math.max(slippage, 15) : slippage;
    const amountOut = BigInt(quote.amountOut);
    const slippageMultiplier = BigInt(Math.floor((100 - effectiveSlippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Build exactInputSingle params
    const params = {
      tokenIn: this.wethAddress,
      tokenOut: tokenOut,
      fee: fee,
      recipient: recipient,
      amountIn: amountInWei,
      amountOutMinimum: amountOutMin,
      sqrtPriceLimitX96: 0, // No price limit
    };
    
    // Encode the swap call
    const swapData = this.router.interface.encodeFunctionData('exactInputSingle', [params]);

    // Use multicall with deadline - specify exact signature to avoid ambiguity
    const multicallData = this.router.interface.encodeFunctionData('multicall(uint256,bytes[])', [
      txDeadline,
      [swapData],
    ]);
    
    return {
      transaction: {
        to: this.routerAddress,
        data: multicallData,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: quote.amountOut,
        amountOutMin: amountOutMin.toString(),
        fee,
        feeFormatted: `${fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'v3',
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
  }) {
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // Find best fee tiers for each hop
    const hop1Tier = await this.findBestFeeTier(this.wethAddress, intermediateToken);
    const hop2Tier = await this.findBestFeeTier(intermediateToken, tokenOut);
    
    if (!hop1Tier.fee || !hop2Tier.fee) {
      console.log('[V3] No pool found for multi-hop path');
      return null;
    }
    
    // Encode path: WETH -> fee1 -> intermediate -> fee2 -> tokenOut
    const path = this.encodePath(
      [this.wethAddress, intermediateToken, tokenOut],
      [hop1Tier.fee, hop2Tier.fee]
    );
    
    // Get quote for multi-hop
    let amountOut;
    try {
      const quoteResult = await this.quoter.quoteExactInput.staticCall(path, amountInWei);
      // Handle both array return (ethers v5) and object return (ethers v6)
      amountOut = quoteResult.amountOut !== undefined ? quoteResult.amountOut : quoteResult[0];
    } catch (error) {
      console.error('[V3] Multi-hop quote error:', error.message);
      return null;
    }

    if (amountOut === undefined || amountOut === null) {
      console.error('[V3] Multi-hop quote returned no amountOut');
      return null;
    }

    // Calculate amountOutMin with slippage
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = BigInt(amountOut) * slippageMultiplier / 10000n;

    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // Build exactInput params for multi-hop
    const params = {
      path: path,
      recipient: recipient,
      amountIn: amountInWei,
      amountOutMinimum: amountOutMin,
    };
    
    // Encode the swap call
    const swapData = this.router.interface.encodeFunctionData('exactInput', [params]);

    // Use multicall with deadline - specify exact signature to avoid ambiguity
    const multicallData = this.router.interface.encodeFunctionData('multicall(uint256,bytes[])', [
      txDeadline,
      [swapData],
    ]);
    
    return {
      transaction: {
        to: this.routerAddress,
        data: multicallData,
        value: amountInWei.toString(),
      },
      quote: {
        amountIn: amountInWei.toString(),
        amountInFormatted: ethers.formatEther(amountInWei),
        expectedOut: amountOut.toString(),
        amountOutMin: amountOutMin.toString(),
        fees: [hop1Tier.fee, hop2Tier.fee],
        slippage,
        deadline: txDeadline,
        path: [this.wethAddress, intermediateToken, tokenOut],
        router: this.routerAddress,
        dexType: 'v3',
        isMultiHop: true,
      },
    };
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
    fee = null,
  }) {
    const amountInWei = typeof amountIn === 'string' 
      ? ethers.parseUnits(amountIn, tokenDecimals) 
      : amountIn;
    
    // Find best fee tier
    if (!fee) {
      const bestTier = await this.findBestFeeTier(tokenIn, this.wethAddress);
      if (!bestTier.fee) {
        throw new Error('No liquidity pool found for this pair');
      }
      fee = bestTier.fee;
    }
    
    // Get quote
    const quote = await this.getQuote(tokenIn, this.wethAddress, amountInWei, fee);
    if (!quote) {
      throw new Error('Could not get quote for swap');
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut);
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // For selling to ETH, we need to:
    // 1. Swap token -> WETH (to router)
    // 2. Unwrap WETH -> ETH (to recipient)
    
    const params = {
      tokenIn: tokenIn,
      tokenOut: this.wethAddress,
      fee: fee,
      recipient: ethers.ZeroAddress, // Will be overwritten - goes to router first for unwrap
      amountIn: amountInWei,
      amountOutMinimum: amountOutMin,
      sqrtPriceLimitX96: 0,
    };
    
    // For SwapRouter02, recipient should be address(2) to indicate router holds
    params.recipient = '0x0000000000000000000000000000000000000002';
    
    const swapData = this.router.interface.encodeFunctionData('exactInputSingle', [params]);
    const unwrapData = this.router.interface.encodeFunctionData('unwrapWETH9', [
      amountOutMin,
      recipient,
    ]);

    // Multicall: swap + unwrap - specify exact signature to avoid ambiguity
    const multicallData = this.router.interface.encodeFunctionData('multicall(uint256,bytes[])', [
      txDeadline,
      [swapData, unwrapData],
    ]);
    
    return {
      transaction: {
        to: this.routerAddress,
        data: multicallData,
        value: '0',
      },
      quote: {
        amountIn: amountInWei.toString(),
        expectedOut: quote.amountOut,
        expectedOutFormatted: ethers.formatEther(BigInt(quote.amountOut)),
        amountOutMin: amountOutMin.toString(),
        amountOutMinFormatted: ethers.formatEther(amountOutMin),
        fee,
        feeFormatted: `${fee / 10000}%`,
        slippage,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'v3',
      },
    };
  }

  /**
   * Build SELL transaction with multi-hop (Token -> IntermediateToken -> ETH)
   * Used when the pair's quote token is not WETH (e.g., USDT, USDC)
   */
  async buildSellTransactionMultiHop({
    tokenIn,
    amountIn,
    tokenDecimals = 18,
    slippage = 1,
    recipient,
    deadline = null,
    intermediateToken,
  }) {
    const amountInWei = typeof amountIn === 'string'
      ? ethers.parseUnits(amountIn, tokenDecimals)
      : amountIn;

    // Find best fee tiers for each hop
    const hop1Tier = await this.findBestFeeTier(tokenIn, intermediateToken);
    const hop2Tier = await this.findBestFeeTier(intermediateToken, this.wethAddress);

    if (!hop1Tier.fee || !hop2Tier.fee) {
      console.log('[V3] No pool found for multi-hop sell path');
      return null;
    }

    // Encode path: tokenIn -> fee1 -> intermediate -> fee2 -> WETH
    const path = this.encodePath(
      [tokenIn, intermediateToken, this.wethAddress],
      [hop1Tier.fee, hop2Tier.fee]
    );

    // Get quote for multi-hop
    let amountOut;
    try {
      const quoteResult = await this.quoter.quoteExactInput.staticCall(path, amountInWei);
      // Handle both array return (ethers v5) and object return (ethers v6)
      amountOut = quoteResult.amountOut !== undefined ? quoteResult.amountOut : quoteResult[0];
    } catch (error) {
      console.error('[V3] Multi-hop sell quote error:', error.message);
      return null;
    }

    if (amountOut === undefined || amountOut === null) {
      console.error('[V3] Multi-hop sell quote returned no amountOut');
      return null;
    }

    // Calculate amountOutMin with slippage
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = BigInt(amountOut) * slippageMultiplier / 10000n;

    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;

    // Build exactInput params for multi-hop
    // Recipient is address(2) so router holds WETH for unwrapping
    const params = {
      path: path,
      recipient: '0x0000000000000000000000000000000000000002',
      amountIn: amountInWei,
      amountOutMinimum: amountOutMin,
    };

    // Encode the swap call
    const swapData = this.router.interface.encodeFunctionData('exactInput', [params]);

    // Encode unwrap WETH to ETH
    const unwrapData = this.router.interface.encodeFunctionData('unwrapWETH9', [
      amountOutMin,
      recipient,
    ]);

    // Use multicall with deadline - swap + unwrap
    const multicallData = this.router.interface.encodeFunctionData('multicall(uint256,bytes[])', [
      txDeadline,
      [swapData, unwrapData],
    ]);

    return {
      transaction: {
        to: this.routerAddress,
        data: multicallData,
        value: '0',
      },
      quote: {
        amountIn: amountInWei.toString(),
        expectedOut: amountOut.toString(),
        expectedOutFormatted: ethers.formatEther(BigInt(amountOut)),
        amountOutMin: amountOutMin.toString(),
        amountOutMinFormatted: ethers.formatEther(amountOutMin),
        fees: [hop1Tier.fee, hop2Tier.fee],
        slippage,
        deadline: txDeadline,
        path: [tokenIn, intermediateToken, this.wethAddress],
        router: this.routerAddress,
        dexType: 'v3',
        isMultiHop: true,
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

module.exports = UniswapV3Router;
