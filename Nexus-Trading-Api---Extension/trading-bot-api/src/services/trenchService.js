/**
 * Trench.today Service
 *
 * Handles trading on Trench.today bonding curve for Ethereum tokens.
 * TrenchManager routes BOTH bonding curve and post-migration (SwapX) trades
 * internally — no separate router path needed.
 *
 * Ported from /home/arisedev/nexusAlpha/trench-trader.js
 */

const logger = require('../utils/logger');
const { ethers } = require('ethers');

// ============ CONSTANTS ============
const TRENCH_MANAGER  = '0x974B2d86d6353c62f19110127aF1A5df4c6370f0';
const TRENCH_FEE_RECV = '0xb8159ba378904f803639d274cec79f788931c9c8';
const WETH            = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';

// Function selectors (reverse-engineered from TX analysis)
const SEL = {
  buy:    '0x526cc7a7', // buy(uint256 ethAmt, uint256 minTokensOut, address token, address recipient, uint256 deadline)
  sell:   '0xae87c397', // sell(uint256 tokenAmt, uint256 minEthOut, address token, address recipient, uint256, uint256, address referrer)
  curves: '0x2cc3dc6e', // curves(address token) → address curveContract
};

// ============ ABIs ============
const ERC20_ABI = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
];

const abiCoder = ethers.AbiCoder.defaultAbiCoder();

// ============ TOKEN DETECTION ============

/**
 * Check if a token address is a Trench.today token.
 * Trench tokens always end with 'cccc'.
 */
function isTrenchToken(address) {
  if (!address) return false;
  return address.toLowerCase().endsWith('cccc');
}

/**
 * Extract the actual token address (pass-through for consistency with fourMemeService).
 */
function extractTrenchTokenAddress(address) {
  if (!address) return null;
  return address.toLowerCase();
}

// ============ CURVE STATE ============

/**
 * Get Trench curve state for a token.
 * curves(address) returns the curve contract address.
 * Then getReserves() on the curve gives (ethReserve, tokenReserve).
 */
async function getTrenchCurveState(provider, tokenAddress) {
  try {
    // Get curve contract address
    const curveCalldata = SEL.curves + abiCoder.encode(['address'], [tokenAddress]).slice(2);
    const curveResult = await provider.call({ to: TRENCH_MANAGER, data: curveCalldata });

    const curveAddr = '0x' + curveResult.slice(26);
    const hasCurve = curveAddr !== ethers.ZeroAddress;

    let ethReserve = 0n, tokenReserve = 0n;

    if (hasCurve) {
      try {
        const reserves = await provider.call({ to: curveAddr, data: '0x0902f1ac' });
        const hex = reserves.slice(2);
        ethReserve = BigInt('0x' + hex.slice(0, 64));
        tokenReserve = BigInt('0x' + hex.slice(64, 128));
      } catch (e) {
        logger.error('getReserves failed on curve', { curveAddr, error: e.message });
      }
    }

    // Migration threshold ~4.7-5 ETH
    const MIGRATION_THRESHOLD = ethers.parseEther('4.5');
    const nearMigration = ethReserve >= MIGRATION_THRESHOLD;

    return { hasCurve, curveAddr, ethReserve, tokenReserve, nearMigration };
  } catch (error) {
    logger.error('Failed to get Trench curve state', error);
    return {
      hasCurve: false,
      curveAddr: ethers.ZeroAddress,
      ethReserve: 0n,
      tokenReserve: 0n,
      nearMigration: false,
    };
  }
}

// ============ SELL HELPERS (ERR_CORE_GWEI protection) ============

/**
 * Build sell calldata for TrenchManager.
 */
function buildSellCalldata(sellAmount, tokenAddr, recipient) {
  return SEL.sell + abiCoder.encode(
    ['uint256', 'uint256', 'address', 'address', 'uint256', 'uint256', 'address'],
    [sellAmount, 0n, tokenAddr, recipient, 0n, 10000n, TRENCH_FEE_RECV]
  ).slice(2);
}

/**
 * Simulate sell via eth_call — returns true if it would succeed.
 */
async function simulateSell(provider, sellAmount, tokenAddr, from) {
  try {
    await provider.call({
      to: TRENCH_MANAGER,
      data: buildSellCalldata(sellAmount, tokenAddr, from),
      from,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Find maximum sellable amount when full sell would revert (ERR_CORE_GWEI).
 * The contract has precision issues with exact fractional amounts on
 * nearly-empty curves — try progressively coarser roundings first (fast),
 * then fall back to binary search.
 */
async function findMaxSellable(provider, sellAmount, tokenAddr, from) {
  const oneToken = 10n ** 18n;

  // Step 1: Try rounding down to whole tokens (most common fix)
  const wholeTokens = (sellAmount / oneToken) * oneToken;
  if (wholeTokens > 0n && await simulateSell(provider, wholeTokens, tokenAddr, from)) {
    return wholeTokens;
  }

  // Step 2: Try rounding down to coarser units (100, 1000, 10000 tokens)
  for (const unit of [100n, 1000n, 10000n]) {
    const rounded = (sellAmount / (unit * oneToken)) * (unit * oneToken);
    if (rounded > 0n && await simulateSell(provider, rounded, tokenAddr, from)) {
      return rounded;
    }
  }

  // Step 3: Quick check — does 1 token work at all?
  if (!(await simulateSell(provider, oneToken, tokenAddr, from))) {
    return 0n; // Curve completely drained
  }

  // Step 4: Binary search from 1 token up to the sell amount
  let lo = oneToken;
  let hi = sellAmount;
  for (let i = 0; i < 25 && hi - lo > oneToken; i++) {
    const mid = (lo + hi) / 2n;
    const midRounded = (mid / oneToken) * oneToken;
    if (midRounded <= lo) { hi = mid; continue; }
    if (await simulateSell(provider, midRounded, tokenAddr, from)) {
      lo = midRounded;
    } else {
      hi = midRounded;
    }
  }

  return lo;
}

// ============ BUY ============

/**
 * Execute buy on Trench.today via TrenchManager.
 * TrenchManager routes internally for both bonding curve & post-migration (SwapX).
 */
async function trenchBuy(signer, provider, tokenAddress, amountETH, gasSettings = {}) {
  try {
    logger.tx('trench_buy_start', { chain: 'ethereum', txHash: '', status: 'pending' });

    const valueWei = ethers.parseEther(amountETH.toString());
    const deadline = Math.floor(Date.now() / 1000) + 300;

    // Get token balance before
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    const balanceBefore = await tokenContract.balanceOf(signer.address);

    // minTokensOut = 0 for maximum tolerance (bonding curves are volatile)
    const calldata = SEL.buy + abiCoder.encode(
      ['uint256', 'uint256', 'address', 'address', 'uint256'],
      [valueWei, 0n, tokenAddress, signer.address, deadline]
    ).slice(2);

    // Build transaction
    const tx = {
      to: TRENCH_MANAGER,
      value: valueWei,
      data: calldata,
      gasLimit: gasSettings.gasLimit || 400000n,
    };

    // EIP-1559 gas (Ethereum)
    if (gasSettings.maxFeePerGas) {
      tx.maxFeePerGas = gasSettings.maxFeePerGas;
      tx.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    }

    const txResponse = await signer.sendTransaction(tx);
    logger.tx('trench_buy_broadcast', { chain: 'ethereum', txHash: txResponse.hash, status: 'broadcast' });

    const receipt = await txResponse.wait(1);
    logger.tx('trench_buy_confirmed', { chain: 'ethereum', txHash: txResponse.hash, status: receipt.status === 1 ? 'confirmed' : 'failed' });

    // Get token balance after
    const balanceAfter = await tokenContract.balanceOf(signer.address);
    const tokensReceived = balanceAfter - balanceBefore;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      tokensReceived: tokensReceived.toString(),
      spentETH: valueWei.toString(),
    };
  } catch (error) {
    logger.error('Trench buy failed', error);
    return {
      success: false,
      error: error.message,
    };
  }
}

// ============ SELL ============

/**
 * Execute sell on Trench.today via TrenchManager.
 * Includes ERR_CORE_GWEI protection — simulates before sending,
 * and finds max sellable amount if full sell would revert.
 */
async function trenchSell(signer, provider, tokenAddress, amountTokens, gasSettings = {}) {
  try {
    logger.tx('trench_sell_start', { chain: 'ethereum', txHash: '', status: 'pending' });

    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, signer);

    // Check balance
    const balance = await tokenContract.balanceOf(signer.address);
    if (balance === 0n) {
      return { success: false, error: 'Zero token balance' };
    }

    // Use provided amount or cap to balance
    let sellAmount = BigInt(amountTokens);
    if (sellAmount > balance) {
      sellAmount = balance;
    }

    // ERR_CORE_GWEI protection: simulate sell before sending
    if (!(await simulateSell(provider, sellAmount, tokenAddress, signer.address))) {
      logger.info('Trench sell would revert — searching for max sellable amount...');
      const maxSellable = await findMaxSellable(provider, sellAmount, tokenAddress, signer.address);
      if (maxSellable === 0n) {
        return {
          success: false,
          error: 'Curve is too drained to sell any tokens. The token has essentially no ETH liquidity left.',
        };
      }
      const pct = Number(maxSellable * 10000n / sellAmount) / 100;
      logger.info(`Trench max sellable: ${ethers.formatUnits(maxSellable, 18)} tokens (${pct}% of requested)`);
      sellAmount = maxSellable;
    }

    // Approve TrenchManager if needed
    const allowance = await tokenContract.allowance(signer.address, TRENCH_MANAGER);
    if (allowance < sellAmount) {
      logger.info('Approving TrenchManager for sell...');
      const approveTx = await tokenContract.approve(TRENCH_MANAGER, ethers.MaxUint256);
      await approveTx.wait(1);
      logger.info('TrenchManager approved');
    }

    // Get ETH balance before
    const ethBefore = await provider.getBalance(signer.address);

    const calldata = buildSellCalldata(sellAmount, tokenAddress, signer.address);

    // Build transaction
    const tx = {
      to: TRENCH_MANAGER,
      value: 0n,
      data: calldata,
      gasLimit: gasSettings.gasLimit || 400000n,
    };

    // EIP-1559 gas (Ethereum)
    if (gasSettings.maxFeePerGas) {
      tx.maxFeePerGas = gasSettings.maxFeePerGas;
      tx.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    }

    const txResponse = await signer.sendTransaction(tx);
    logger.tx('trench_sell_broadcast', { chain: 'ethereum', txHash: txResponse.hash, status: 'broadcast' });

    const receipt = await txResponse.wait(1);
    logger.tx('trench_sell_confirmed', { chain: 'ethereum', txHash: txResponse.hash, status: receipt.status === 1 ? 'confirmed' : 'failed' });

    // Calculate ETH received (accounting for gas)
    const ethAfter = await provider.getBalance(signer.address);
    const gasUsed = receipt.gasUsed;
    const gasPrice = receipt.gasPrice || txResponse.gasPrice;
    const gasCost = gasUsed * gasPrice;
    const ethReceived = ethAfter - ethBefore + gasCost;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      ethReceived: ethReceived.toString(),
      tokensSold: sellAmount.toString(),
    };
  } catch (error) {
    logger.error('Trench sell failed', error);
    return {
      success: false,
      error: error.message,
    };
  }
}

// ============ UNIFIED ENTRY POINTS ============

/**
 * Execute buy for Trench token (logs curve state, then calls trenchBuy).
 */
async function executeTrenchBuy(signer, provider, tokenAddress, amountETH, gasSettings = {}) {
  const curveState = await getTrenchCurveState(provider, tokenAddress);

  logger.info('Trench token curve state', {
    hasCurve: curveState.hasCurve,
    ethReserve: ethers.formatEther(curveState.ethReserve),
    nearMigration: curveState.nearMigration,
  });

  return trenchBuy(signer, provider, tokenAddress, amountETH, gasSettings);
}

/**
 * Execute sell for Trench token (logs curve state, then calls trenchSell).
 */
async function executeTrenchSell(signer, provider, tokenAddress, amountTokens, gasSettings = {}) {
  const curveState = await getTrenchCurveState(provider, tokenAddress);

  logger.info('Trench token curve state', {
    hasCurve: curveState.hasCurve,
    ethReserve: ethers.formatEther(curveState.ethReserve),
    nearMigration: curveState.nearMigration,
  });

  return trenchSell(signer, provider, tokenAddress, amountTokens, gasSettings);
}

module.exports = {
  // Constants
  TRENCH_MANAGER,
  TRENCH_FEE_RECV,
  WETH,

  // Token detection
  isTrenchToken,
  extractTrenchTokenAddress,

  // Curve state
  getTrenchCurveState,

  // Individual trading functions
  trenchBuy,
  trenchSell,

  // Unified entry points (recommended)
  executeTrenchBuy,
  executeTrenchSell,
};
