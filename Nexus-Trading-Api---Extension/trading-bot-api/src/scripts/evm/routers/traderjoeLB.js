/**
 * TraderJoe Liquidity Book (LB) Router Script
 * 
 * For Avalanche:
 * - TraderJoe V2.1
 * - TraderJoe V2.2
 * 
 * LB uses bins instead of continuous liquidity
 * Different interface from standard V2/V3
 */

const ethers = require('ethers');

// ============ ABI ============
const LB_ROUTER_ABI = [
  // View
  'function getFactory() external view returns (address)',
  'function getWNATIVE() external view returns (address)',
  
  // Swap Native -> Token
  'function swapExactNATIVEForTokens(uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external payable returns (uint256 amountOut)',
  'function swapExactNATIVEForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external payable returns (uint256 amountOut)',
  
  // Swap Token -> Native
  'function swapExactTokensForNATIVE(uint256 amountIn, uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external returns (uint256 amountOut)',
  'function swapExactTokensForNATIVESupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external returns (uint256 amountOut)',
  
  // Swap Token -> Token
  'function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external returns (uint256 amountOut)',
  'function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, tuple(uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) external returns (uint256 amountOut)',
  
  // Quote
  'function getSwapIn(address lbPair, uint128 amountOut, bool swapForY) external view returns (uint128 amountIn, uint128 amountOutLeft, uint128 fee)',
  'function getSwapOut(address lbPair, uint128 amountIn, bool swapForY) external view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)',
];

const LB_FACTORY_ABI = [
  'function getAllLBPairs(address tokenX, address tokenY) external view returns (tuple(uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting)[] lbPairsAvailable)',
  'function getLBPairInformation(address tokenA, address tokenB, uint256 binStep) external view returns (address lbPair, uint16 binStepReturned, bool ignored)',
];

const LB_PAIR_ABI = [
  'function getTokenX() external view returns (address)',
  'function getTokenY() external view returns (address)',
  'function getBinStep() external view returns (uint16)',
  'function getActiveId() external view returns (uint24)',
  'function getReserves() external view returns (uint128 reserveX, uint128 reserveY)',
  'function getPriceFromId(uint24 id) external view returns (uint256 price)',
];

const ERC20_ABI = [
  'function decimals() external view returns (uint8)',
  'function symbol() external view returns (string)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function approve(address spender, uint256 amount) external returns (bool)',
];

// Version enum for path
const VERSION = {
  V1: 0,    // Joe V1 (standard AMM)
  V2: 1,    // LB V2
  V2_1: 2,  // LB V2.1
  V2_2: 3,  // LB V2.2 (not yet on router)
};

class TraderJoeLBRouter {
  constructor(provider, routerAddress, factoryAddress, wNativeAddress = null) {
    this.provider = provider;
    this.routerAddress = routerAddress;
    this.factoryAddress = factoryAddress;
    this.wNativeAddress = wNativeAddress;
    
    this.router = new ethers.Contract(routerAddress, LB_ROUTER_ABI, provider);
    this.factory = new ethers.Contract(factoryAddress, LB_FACTORY_ABI, provider);
  }

  /**
   * Initialize
   */
  async init() {
    if (!this.wNativeAddress) {
      this.wNativeAddress = await this.router.getWNATIVE();
    }
    return this;
  }

  /**
   * Find best LB pair for tokens
   */
  async findBestPair(tokenA, tokenB) {
    try {
      const pairs = await this.factory.getAllLBPairs(tokenA, tokenB);
      
      if (!pairs || pairs.length === 0) {
        return null;
      }
      
      // Filter out ignored pairs and find one with best liquidity
      let bestPair = null;
      let bestReserve = 0n;
      
      for (const pairInfo of pairs) {
        if (pairInfo.ignoredForRouting) continue;
        
        try {
          const pair = new ethers.Contract(pairInfo.LBPair, LB_PAIR_ABI, this.provider);
          const [reserveX, reserveY] = await pair.getReserves();
          const totalReserve = reserveX + reserveY;
          
          if (totalReserve > bestReserve) {
            bestReserve = totalReserve;
            bestPair = {
              address: pairInfo.LBPair,
              binStep: pairInfo.binStep,
              reserveX: reserveX.toString(),
              reserveY: reserveY.toString(),
            };
          }
        } catch {
          continue;
        }
      }
      
      return bestPair;
    } catch (error) {
      console.error('[TJ-LB] findBestPair error:', error.message);
      return null;
    }
  }

  /**
   * Get quote for swap
   */
  async getQuote(tokenIn, tokenOut, amountIn) {
    try {
      const bestPair = await this.findBestPair(tokenIn, tokenOut);
      if (!bestPair) {
        return null;
      }
      
      const pair = new ethers.Contract(bestPair.address, LB_PAIR_ABI, this.provider);
      const tokenX = await pair.getTokenX();
      
      // Determine swap direction
      const swapForY = tokenIn.toLowerCase() === tokenX.toLowerCase();
      
      // Get swap out amount
      const [amountInLeft, amountOut, fee] = await this.router.getSwapOut(
        bestPair.address,
        amountIn,
        swapForY
      );
      
      return {
        amountIn: amountIn.toString(),
        amountOut: amountOut.toString(),
        fee: fee.toString(),
        binStep: bestPair.binStep,
        pairAddress: bestPair.address,
      };
    } catch (error) {
      console.error('[TJ-LB] Quote error:', error.message);
      return null;
    }
  }

  /**
   * Build path struct for LB router
   */
  buildPath(tokens, binSteps, versions = null) {
    // Default to V2_1 if no versions specified
    const versionArray = versions || new Array(binSteps.length).fill(VERSION.V2_1);
    
    return {
      pairBinSteps: binSteps,
      versions: versionArray,
      tokenPath: tokens,
    };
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
    supportFeeOnTransfer = true,
  }) {
    const amountInWei = typeof amountIn === 'string' ? ethers.parseEther(amountIn) : amountIn;
    
    // Find best pair
    const bestPair = await this.findBestPair(this.wNativeAddress, tokenOut);
    if (!bestPair) {
      throw new Error('No liquidity pool found for this pair');
    }
    
    // Get quote
    const quote = await this.getQuote(this.wNativeAddress, tokenOut, amountInWei);
    if (!quote) {
      throw new Error('Could not get quote for swap');
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut);
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Build path
    const path = this.buildPath(
      [this.wNativeAddress, tokenOut],
      [bestPair.binStep]
    );
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactNATIVEForTokensSupportingFeeOnTransferTokens'
      : 'swapExactNATIVEForTokens';
    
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
        expectedOut: quote.amountOut,
        amountOutMin: amountOutMin.toString(),
        binStep: bestPair.binStep,
        slippage,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'traderjoe-lb',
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
    supportFeeOnTransfer = true,
  }) {
    const amountInWei = typeof amountIn === 'string' 
      ? ethers.parseUnits(amountIn, tokenDecimals) 
      : amountIn;
    
    // Find best pair
    const bestPair = await this.findBestPair(tokenIn, this.wNativeAddress);
    if (!bestPair) {
      throw new Error('No liquidity pool found for this pair');
    }
    
    // Get quote
    const quote = await this.getQuote(tokenIn, this.wNativeAddress, amountInWei);
    if (!quote) {
      throw new Error('Could not get quote for swap');
    }
    
    // Calculate amountOutMin with slippage
    const amountOut = BigInt(quote.amountOut);
    const slippageMultiplier = BigInt(Math.floor((100 - slippage) * 100));
    const amountOutMin = amountOut * slippageMultiplier / 10000n;
    
    // Set deadline
    const txDeadline = deadline || Math.floor(Date.now() / 1000) + 1200;
    
    // Build path
    const path = this.buildPath(
      [tokenIn, this.wNativeAddress],
      [bestPair.binStep]
    );
    
    // Encode function call
    const functionName = supportFeeOnTransfer 
      ? 'swapExactTokensForNATIVESupportingFeeOnTransferTokens'
      : 'swapExactTokensForNATIVE';
    
    const data = this.router.interface.encodeFunctionData(functionName, [
      amountInWei,
      amountOutMin,
      path,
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
        expectedOut: quote.amountOut,
        expectedOutFormatted: ethers.formatEther(BigInt(quote.amountOut)),
        amountOutMin: amountOutMin.toString(),
        amountOutMinFormatted: ethers.formatEther(amountOutMin),
        binStep: bestPair.binStep,
        slippage,
        deadline: txDeadline,
        router: this.routerAddress,
        dexType: 'traderjoe-lb',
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

module.exports = TraderJoeLBRouter;
