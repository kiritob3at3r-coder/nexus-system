/**
 * Four.meme Service
 *
 * Handles trading on four.meme bonding curve for BSC tokens
 * Checks if tokens are still on bonding curve or migrated to PCS V2
 */

const logger = require('../utils/logger');
const { ethers } = require('ethers');
const { getChainConfig } = require('./chainConfigService');

// ============ CONSTANTS ============
const FOUR_MEME_HELPER = '0xF251F83e40a78868FcfA3FA4599Dad6494E46034';
const FOUR_MEME_ROUTER = '0x5c952063c7fc8610FFDB798152D69F0B9550762b';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
const PCS_V2_ROUTER = '0x10ED43C718714eb63d5aA57B78B54704E256024E';

// ============ ABIs ============
const HELPER_ABI = [
  'function getTokenInfo(address token) view returns (uint256 version, address tokenManager, address quote, uint256 lastPrice, uint256 tradingFeeRate, uint256 minTradingFee, uint256 launchTime, uint256 offers, uint256 maxOffers, uint256 funds, uint256 maxFunds, bool liquidityAdded)'
];

const ERC20_ABI = [
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)'
];

const PCS_V2_ABI = [
  'function getAmountsOut(uint amountIn, address[] calldata path) external view returns (uint[] memory amounts)',
  'function swapExactETHForTokens(uint amountOutMin, address[] calldata path, address to, uint deadline) external payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn, uint amountOutMin, address[] calldata path, address to, uint deadline) external'
];

// ============ RAW CALLDATA TEMPLATES ============
// Four.meme BUY template (selector 0xedf9e251)
const BUY_TEMPLATE =
  '0xedf9e2510000000000000000000000000000000000000000000000000000000000000001' +
  '000000000000000000000000816fb47cb93e913af47b7ebb75efdcbfe3a88326' +
  '000000000000000000000000000000000000000000000000016345785d8a0000' +
  '000000000000000000000000000000000000000000000000fd9f4487ccffe0059800';
const BUY_PLACEHOLDER_TOKEN = '816fb47cb93e913af47b7ebb75efdcbfe3a88326';
const BUY_PLACEHOLDER_AMOUNT = '016345785d8a0000';

// Four.meme SELL template (selector 0x3e11741f)
const SELL_TEMPLATE =
  '0x3e11741f000000000000000000000000816fb47cb93e913af47b7ebb75efdcbfe3a88326' +
  '0000000000000000000000000000000000000000000431b5b44d6e7c8d268800' +
  '0000000000000000000000000000000000000000000000000000000000000000';
const SELL_PLACEHOLDER_TOKEN = '816fb47cb93e913af47b7ebb75efdcbfe3a88326';
const SELL_PLACEHOLDER_AMOUNT = '0431b5b44d6e7c8d268800';

// ============ HELPER FUNCTIONS ============
function replaceHex(template, placeholder, newHexNo0x) {
  return template.replace(new RegExp(placeholder, 'gi'), newHexNo0x);
}

function padHexTo(len, hexNo0x) {
  if (hexNo0x.length === len) return hexNo0x;
  if (hexNo0x.length > len) return hexNo0x.slice(hexNo0x.length - len);
  return '0'.repeat(len - hexNo0x.length) + hexNo0x;
}

function applySlippage(amount, slippageBps = 1000) {
  const bps = Math.max(0, Number(slippageBps) || 0);
  return amount * BigInt(10000 - bps) / BigInt(10000);
}

// ============ CHECK TOKEN STATUS ============
/**
 * Get four.meme token info including whether liquidity has been added to PCS
 * @param {ethers.Provider} provider - BSC provider
 * @param {string} tokenAddress - Token address to check
 * @returns {Object} Token info including liquidityAdded status
 */
async function getFourMemeTokenInfo(provider, tokenAddress) {
  try {
    const helper = new ethers.Contract(FOUR_MEME_HELPER, HELPER_ABI, provider);
    const info = await helper.getTokenInfo(tokenAddress);

    return {
      success: true,
      version: Number(info.version),
      tokenManager: info.tokenManager,
      quote: info.quote,
      lastPrice: info.lastPrice.toString(),
      tradingFeeRate: Number(info.tradingFeeRate),
      minTradingFee: info.minTradingFee.toString(),
      launchTime: Number(info.launchTime),
      offers: info.offers.toString(),
      maxOffers: info.maxOffers.toString(),
      funds: info.funds.toString(),
      maxFunds: info.maxFunds.toString(),
      liquidityAdded: info.liquidityAdded,
      // Derived values
      isBondingCurve: !info.liquidityAdded,
      router: info.liquidityAdded ? 'pcsv2' : 'fourmeme'
    };
  } catch (error) {
    logger.error('Failed to get four.meme token info', error);
    return {
      success: false,
      error: error.message,
      // Default to PCS V2 if we can't determine
      liquidityAdded: true,
      isBondingCurve: false,
      router: 'pcsv2'
    };
  }
}

/**
 * Check if a token/pair address is a four.meme token
 * Matches: ends with '4444' OR contains ':4meme'
 */
function isFourMemeToken(address) {
  if (!address) return false;
  const lower = address.toLowerCase();
  return lower.endsWith('4444') || lower.includes(':4meme');
}

/**
 * Extract the actual token address from a four.meme pair address
 * Removes the :4meme suffix if present
 */
function extractFourMemeTokenAddress(pairAddress) {
  if (!pairAddress) return null;
  // Remove :4meme suffix if present
  if (pairAddress.toLowerCase().includes(':4meme')) {
    return pairAddress.split(':')[0].toLowerCase();
  }
  return pairAddress.toLowerCase();
}

/**
 * Determine which router to use for a four.meme token
 */
async function determineFourMemeRouter(provider, tokenAddress) {
  const info = await getFourMemeTokenInfo(provider, tokenAddress);
  return {
    router: info.router,
    liquidityAdded: info.liquidityAdded,
    tokenInfo: info
  };
}

// ============ FOUR.MEME BUY (BONDING CURVE) ============
/**
 * Execute buy on four.meme bonding curve
 */
async function fourMemeBuy(signer, tokenAddress, amountBNB, gasSettings = {}) {
  try {
    logger.tx('fourmeme_buy_start', { chain: 'bsc', txHash: '', status: 'pending' });

    const valueWei = ethers.parseEther(amountBNB.toString());
    const tokenNo0x = tokenAddress.toLowerCase().replace(/^0x/, '');
    let amountHex = valueWei.toString(16);
    amountHex = padHexTo(BUY_PLACEHOLDER_AMOUNT.length, amountHex);

    let data = BUY_TEMPLATE;
    data = replaceHex(data, BUY_PLACEHOLDER_TOKEN, tokenNo0x);
    data = replaceHex(data, BUY_PLACEHOLDER_AMOUNT, amountHex);

    // Get token balance before
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, signer);
    const balanceBefore = await tokenContract.balanceOf(signer.address);

    // Build transaction
    const tx = {
      to: FOUR_MEME_ROUTER,
      value: valueWei,
      data: data,
      gasLimit: gasSettings.gasLimit || 300000n,
    };

    // Add gas price settings
    if (gasSettings.maxFeePerGas) {
      tx.maxFeePerGas = gasSettings.maxFeePerGas;
      tx.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    } else if (gasSettings.gasPrice) {
      tx.gasPrice = gasSettings.gasPrice;
    }

    const txResponse = await signer.sendTransaction(tx);
    logger.tx('fourmeme_buy_broadcast', { chain: 'bsc', txHash: txResponse.hash, status: 'broadcast' });

    const receipt = await txResponse.wait(1);
    logger.tx('fourmeme_buy_confirmed', { chain: 'bsc', txHash: txResponse.hash, status: receipt.status === 1 ? 'confirmed' : 'failed' });

    // Get token balance after
    const balanceAfter = await tokenContract.balanceOf(signer.address);
    const tokensReceived = balanceAfter - balanceBefore;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      tokensReceived: tokensReceived.toString(),
      spentBNB: valueWei.toString()
    };
  } catch (error) {
    logger.error('Four.meme buy failed', error);
    return {
      success: false,
      error: error.message
    };
  }
}

// ============ FOUR.MEME SELL (BONDING CURVE) ============
/**
 * Execute sell on four.meme bonding curve
 */
async function fourMemeSell(signer, provider, tokenAddress, amountTokens, gasSettings = {}) {
  try {
    logger.tx('fourmeme_sell_start', { chain: 'bsc', txHash: '', status: 'pending' });

    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, signer);

    // Check balance
    const balance = await tokenContract.balanceOf(signer.address);
    if (balance === 0n) {
      return { success: false, error: 'Zero token balance' };
    }

    // Use provided amount or full balance
    let sellAmount = BigInt(amountTokens);
    if (sellAmount > balance) {
      sellAmount = balance;
    }

    // Check and set approval
    const allowance = await tokenContract.allowance(signer.address, FOUR_MEME_ROUTER);
    if (allowance < sellAmount) {
      const approveTx = await tokenContract.approve(FOUR_MEME_ROUTER, ethers.MaxUint256);
      await approveTx.wait(1);
    }

    // Build sell calldata
    const tokenNo0x = tokenAddress.toLowerCase().replace(/^0x/, '');
    let amountHex = sellAmount.toString(16);
    amountHex = padHexTo(SELL_PLACEHOLDER_AMOUNT.length, amountHex);

    let data = SELL_TEMPLATE;
    data = replaceHex(data, SELL_PLACEHOLDER_TOKEN, tokenNo0x);
    data = replaceHex(data, SELL_PLACEHOLDER_AMOUNT, amountHex);

    // Get BNB balance before
    const bnbBefore = await provider.getBalance(signer.address);

    // Build transaction
    const tx = {
      to: FOUR_MEME_ROUTER,
      value: 0n,
      data: data,
      gasLimit: gasSettings.gasLimit || 300000n,
    };

    // Add gas price settings
    if (gasSettings.maxFeePerGas) {
      tx.maxFeePerGas = gasSettings.maxFeePerGas;
      tx.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    } else if (gasSettings.gasPrice) {
      tx.gasPrice = gasSettings.gasPrice;
    }

    const txResponse = await signer.sendTransaction(tx);
    logger.tx('fourmeme_sell_broadcast', { chain: 'bsc', txHash: txResponse.hash, status: 'broadcast' });

    const receipt = await txResponse.wait(1);
    logger.tx('fourmeme_sell_confirmed', { chain: 'bsc', txHash: txResponse.hash, status: receipt.status === 1 ? 'confirmed' : 'failed' });

    // Calculate BNB received (accounting for gas)
    const bnbAfter = await provider.getBalance(signer.address);
    const gasUsed = receipt.gasUsed;
    const gasPrice = receipt.gasPrice || txResponse.gasPrice;
    const gasCost = gasUsed * gasPrice;
    const bnbReceived = bnbAfter - bnbBefore + gasCost;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      bnbReceived: bnbReceived.toString(),
      tokensSold: sellAmount.toString()
    };
  } catch (error) {
    logger.error('Four.meme sell failed', error);
    return {
      success: false,
      error: error.message
    };
  }
}

// ============ PCS V2 BUY (FOR MIGRATED TOKENS) ============
/**
 * Execute buy on PancakeSwap V2 for migrated four.meme tokens
 */
async function pcsV2Buy(signer, tokenAddress, amountBNB, slippageBps = 1000, gasSettings = {}) {
  try {
    logger.tx('pcsv2_buy_start', { chain: 'bsc', txHash: '', status: 'pending' });

    const router = new ethers.Contract(PCS_V2_ROUTER, PCS_V2_ABI, signer);
    const path = [WBNB, tokenAddress];
    const valueWei = ethers.parseEther(amountBNB.toString());

    // Get expected output
    let minOut = 0n;
    try {
      const amounts = await router.getAmountsOut(valueWei, path);
      const expectedOut = amounts[amounts.length - 1];
      minOut = applySlippage(expectedOut, slippageBps);
    } catch (e) {
      // Could not estimate output, using 0 minOut
    }

    // Get token balance before
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, signer);
    const balanceBefore = await tokenContract.balanceOf(signer.address);

    const deadline = Math.floor(Date.now() / 1000) + 300; // 5 minutes

    // Build transaction options
    const txOptions = {
      value: valueWei,
      gasLimit: gasSettings.gasLimit || 300000n,
    };

    if (gasSettings.maxFeePerGas) {
      txOptions.maxFeePerGas = gasSettings.maxFeePerGas;
      txOptions.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    } else if (gasSettings.gasPrice) {
      txOptions.gasPrice = gasSettings.gasPrice;
    }

    logger.info('📝 Sending PCS V2 buy transaction...');
    const txResponse = await router.swapExactETHForTokens(
      minOut,
      path,
      signer.address,
      deadline,
      txOptions
    );
    logger.info(`📤 TX Hash: ${txResponse.hash}`);

    const receipt = await txResponse.wait(1);
    logger.info(`✅ TX confirmed in block ${receipt.blockNumber}`);

    // Get token balance after
    const balanceAfter = await tokenContract.balanceOf(signer.address);
    const tokensReceived = balanceAfter - balanceBefore;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      tokensReceived: tokensReceived.toString(),
      spentBNB: valueWei.toString()
    };
  } catch (error) {
    logger.error('PCS V2 buy failed:', error.message);
    return {
      success: false,
      error: error.message
    };
  }
}

// ============ PCS V2 SELL (FOR MIGRATED TOKENS) ============
/**
 * Execute sell on PancakeSwap V2 for migrated four.meme tokens
 */
async function pcsV2Sell(signer, provider, tokenAddress, amountTokens, slippageBps = 1000, gasSettings = {}) {
  try {
    logger.info(`\n🥞 PCS V2 SELL (migrated four.meme token)`);
    logger.info(`   Token: ${tokenAddress}`);
    logger.info(`   Amount: ${amountTokens} tokens (raw)`);
    logger.info(`   Slippage: ${slippageBps / 100}%`);

    const router = new ethers.Contract(PCS_V2_ROUTER, PCS_V2_ABI, signer);
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, signer);
    const path = [tokenAddress, WBNB];

    // Check balance
    const balance = await tokenContract.balanceOf(signer.address);
    if (balance === 0n) {
      return { success: false, error: 'Zero token balance' };
    }

    // Use provided amount or full balance
    let sellAmount = BigInt(amountTokens);
    if (sellAmount > balance) {
      sellAmount = balance;
    }

    // Check and set approval
    const allowance = await tokenContract.allowance(signer.address, PCS_V2_ROUTER);
    if (allowance < sellAmount) {
      logger.info('📝 Approving tokens for PCS V2 router...');
      const approveTx = await tokenContract.approve(PCS_V2_ROUTER, ethers.MaxUint256);
      await approveTx.wait(1);
      logger.info('✅ Approval confirmed');
    }

    // Get expected output
    let minOut = 0n;
    try {
      const amounts = await router.getAmountsOut(sellAmount, path);
      const expectedOut = amounts[amounts.length - 1];
      minOut = applySlippage(expectedOut, slippageBps);
    } catch (e) {
      logger.info('⚠️ Could not estimate output, using 0 minOut');
    }

    // Get BNB balance before
    const bnbBefore = await provider.getBalance(signer.address);

    const deadline = Math.floor(Date.now() / 1000) + 300; // 5 minutes

    // Build transaction options
    const txOptions = {
      gasLimit: gasSettings.gasLimit || 300000n,
    };

    if (gasSettings.maxFeePerGas) {
      txOptions.maxFeePerGas = gasSettings.maxFeePerGas;
      txOptions.maxPriorityFeePerGas = gasSettings.maxPriorityFeePerGas || gasSettings.maxFeePerGas;
    } else if (gasSettings.gasPrice) {
      txOptions.gasPrice = gasSettings.gasPrice;
    }

    logger.info('📝 Sending PCS V2 sell transaction (supporting fee on transfer)...');
    const txResponse = await router.swapExactTokensForETHSupportingFeeOnTransferTokens(
      sellAmount,
      minOut,
      path,
      signer.address,
      deadline,
      txOptions
    );
    logger.info(`📤 TX Hash: ${txResponse.hash}`);

    const receipt = await txResponse.wait(1);
    logger.info(`✅ TX confirmed in block ${receipt.blockNumber}`);

    // Calculate BNB received (accounting for gas)
    const bnbAfter = await provider.getBalance(signer.address);
    const gasUsed = receipt.gasUsed;
    const gasPrice = receipt.gasPrice || txResponse.gasPrice;
    const gasCost = gasUsed * gasPrice;
    const bnbReceived = bnbAfter - bnbBefore + gasCost;

    return {
      success: receipt.status === 1,
      txHash: txResponse.hash,
      receipt,
      bnbReceived: bnbReceived.toString(),
      tokensSold: sellAmount.toString()
    };
  } catch (error) {
    logger.error('PCS V2 sell failed:', error.message);
    return {
      success: false,
      error: error.message
    };
  }
}

// ============ UNIFIED ENTRY POINTS ============
/**
 * Execute buy for four.meme token (auto-detects bonding curve vs PCS V2)
 */
async function executeFourMemeBuy(signer, provider, tokenAddress, amountBNB, slippageBps = 1000, gasSettings = {}) {
  // Check token status
  const { router, liquidityAdded, tokenInfo } = await determineFourMemeRouter(provider, tokenAddress);

  logger.info(`\n🔍 Four.meme token status:`);
  logger.info(`   Liquidity Added: ${liquidityAdded}`);
  logger.info(`   Router: ${router}`);

  if (router === 'fourmeme') {
    // Buy on bonding curve
    return fourMemeBuy(signer, tokenAddress, amountBNB, gasSettings);
  } else {
    // Buy on PCS V2
    return pcsV2Buy(signer, tokenAddress, amountBNB, slippageBps, gasSettings);
  }
}

/**
 * Execute sell for four.meme token (auto-detects bonding curve vs PCS V2)
 */
async function executeFourMemeSell(signer, provider, tokenAddress, amountTokens, slippageBps = 1000, gasSettings = {}) {
  // Check token status - IMPORTANT: token might have migrated since we bought
  const { router, liquidityAdded, tokenInfo } = await determineFourMemeRouter(provider, tokenAddress);

  logger.info(`\n🔍 Four.meme token status:`);
  logger.info(`   Liquidity Added: ${liquidityAdded}`);
  logger.info(`   Router: ${router}`);

  if (router === 'fourmeme') {
    // Sell on bonding curve
    return fourMemeSell(signer, provider, tokenAddress, amountTokens, gasSettings);
  } else {
    // Sell on PCS V2
    return pcsV2Sell(signer, provider, tokenAddress, amountTokens, slippageBps, gasSettings);
  }
}

module.exports = {
  // Constants
  FOUR_MEME_HELPER,
  FOUR_MEME_ROUTER,
  PCS_V2_ROUTER,
  WBNB,

  // Status checking
  getFourMemeTokenInfo,
  isFourMemeToken,
  extractFourMemeTokenAddress,
  determineFourMemeRouter,

  // Individual trading functions
  fourMemeBuy,
  fourMemeSell,
  pcsV2Buy,
  pcsV2Sell,

  // Unified entry points (recommended)
  executeFourMemeBuy,
  executeFourMemeSell,
};
