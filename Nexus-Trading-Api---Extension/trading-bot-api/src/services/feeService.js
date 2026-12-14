/**
 * Fee Service
 * 
 * Handles trading fee calculations, exemptions, and collection tracking
 */

const User = require('../models/User');
const { getFeeConfig, getChainConfig } = require('./chainConfigService');
const { getPriceForChain } = require('./priceCacheService');

// ============ CALCULATE FEE FOR TRADE ============
async function calculateTradeFee(userId, chainId, amountIn) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  
  const feeConfig = getFeeConfig();
  const feePercent = user.getFeePercent(); // Uses user's custom fee or default
  
  const amount = parseFloat(amountIn);
  const feeAmount = amount * feePercent;
  const amountAfterFee = amount - feeAmount;
  
  return {
    originalAmount: amount,
    feePercent: feePercent,
    feePercentDisplay: `${(feePercent * 100).toFixed(2)}%`,
    feeAmount: feeAmount,
    amountAfterFee: amountAfterFee,
    isExempt: user.isFeeExempt(),
    exemptReason: user.trading?.feeExemptReason || null,
    collectThreshold: feeConfig.collectThreshold,
  };
}

// ============ GET USER FEE INFO ============
async function getUserFeeInfo(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  
  const feeConfig = getFeeConfig();
  
  return {
    feePercent: user.getFeePercent(),
    feePercentDisplay: `${(user.getFeePercent() * 100).toFixed(2)}%`,
    isExempt: user.isFeeExempt(),
    exemptReason: user.trading?.feeExemptReason || null,
    exemptUntil: user.trading?.feeExemptUntil || null,
    customFee: user.trading?.customFeePercent !== null,
    defaultFee: feeConfig.tradingFee,
    stats: {
      totalTrades: user.trading?.totalTrades || 0,
      totalVolume: user.trading?.totalVolume || 0,
      totalFeesPaid: user.trading?.totalFeesPaid || 0,
    }
  };
}

// ============ SET USER FEE EXEMPTION ============
async function setUserFeeExemption(userId, exempt, reason = null, expiresAt = null) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  
  user.trading = user.trading || {};
  user.trading.feeExempt = exempt;
  user.trading.feeExemptReason = reason;
  user.trading.feeExemptUntil = expiresAt;
  
  await user.save();
  
  console.log(`💰 Fee exemption ${exempt ? 'enabled' : 'disabled'} for user ${userId} (${reason || 'no reason'})`);
  
  return {
    success: true,
    exempt,
    reason,
    expiresAt,
  };
}

// ============ SET CUSTOM FEE FOR USER ============
async function setUserCustomFee(userId, feePercent) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  
  // Validate fee range (0% to 10%)
  if (feePercent !== null && (feePercent < 0 || feePercent > 0.1)) {
    throw new Error('Fee percent must be between 0 and 0.1 (0% to 10%)');
  }
  
  user.trading = user.trading || {};
  user.trading.customFeePercent = feePercent; // null to reset to default
  
  await user.save();
  
  console.log(`💰 Custom fee set for user ${userId}: ${feePercent === null ? 'default' : (feePercent * 100).toFixed(2) + '%'}`);
  
  return {
    success: true,
    customFee: feePercent,
    effectiveFee: user.getFeePercent(),
  };
}

// ============ RECORD TRADE ============
async function recordTrade(userId, chainId, volumeNative, feeNative, priceUsd) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }
  
  const volumeUsd = volumeNative * priceUsd;
  const feeUsd = feeNative * priceUsd;
  
  await user.recordTrade(volumeUsd, feeUsd);
  
  return {
    volumeNative,
    volumeUsd,
    feeNative,
    feeUsd,
    totalTrades: user.trading.totalTrades,
    totalVolume: user.trading.totalVolume,
    totalFeesPaid: user.trading.totalFeesPaid,
  };
}

// ============ GET ACCUMULATED FEES INFO ============
// This would query your fee router contracts
async function getAccumulatedFees(chainId) {
  // TODO: Implement contract query
  // For now, return placeholder
  const config = getChainConfig(chainId);
  const feeConfig = getFeeConfig();
  
  return {
    chain: chainId,
    contractAddress: config?.feeRouter,
    accumulatedFees: '0', // Would come from contract
    collectThreshold: feeConfig.collectThreshold,
    readyToCollect: false,
  };
}

// ============ GET GLOBAL FEE STATS ============
async function getGlobalFeeStats() {
  // Aggregate stats from all users
  const stats = await User.aggregate([
    {
      $group: {
        _id: null,
        totalTrades: { $sum: '$trading.totalTrades' },
        totalVolume: { $sum: '$trading.totalVolume' },
        totalFeesPaid: { $sum: '$trading.totalFeesPaid' },
        exemptUsers: {
          $sum: { $cond: ['$trading.feeExempt', 1, 0] }
        }
      }
    }
  ]);
  
  const result = stats[0] || {
    totalTrades: 0,
    totalVolume: 0,
    totalFeesPaid: 0,
    exemptUsers: 0,
  };
  
  const feeConfig = getFeeConfig();
  
  return {
    ...result,
    defaultFeePercent: feeConfig.tradingFee,
    collectThreshold: feeConfig.collectThreshold,
    treasuryEvm: feeConfig.treasuryEvm,
    treasurySolana: feeConfig.treasurySolana,
  };
}

// ============ ACCUMULATE FEE (ADD TO PENDING) ============
// Call this after a SUCCESSFUL trade to accumulate the fee (stores both native and USD)
async function accumulateFee(userId, chain, feeAmountNative, nativePriceUsd) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Don't accumulate if user is exempt
  if (user.isFeeExempt()) {
    console.log(`💰 User ${userId} is fee exempt, skipping accumulation`);
    return {
      accumulated: false,
      reason: 'exempt',
      pendingFeeNative: 0,
      pendingFeeUsd: 0,
      totalPendingUsd: 0,
    };
  }

  // Calculate USD value
  const feeAmountUsd = feeAmountNative * (nativePriceUsd || 0);

  // Add to pending fees (now stores both native and USD)
  await user.addPendingFee(chain, feeAmountNative, feeAmountUsd);
  const newPendingFee = user.getPendingFee(chain);
  const totalPendingUsd = user.getTotalPendingFeesUsd();

  console.log(`💰 Accumulated fee for user ${userId} on ${chain}: +${feeAmountNative.toFixed(6)} native ($${feeAmountUsd.toFixed(2)}) | Total pending: $${totalPendingUsd.toFixed(2)}`);

  return {
    accumulated: true,
    feeAddedNative: feeAmountNative,
    feeAddedUsd: feeAmountUsd,
    pendingFeeNative: newPendingFee.native,
    pendingFeeUsd: newPendingFee.usd,
    totalPendingUsd,
    chain,
  };
}

// ============ CHECK IF SHOULD COLLECT ============
// Check if user's TOTAL pending fees (across ALL chains) have reached threshold
async function shouldCollectFees(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const feeConfig = getFeeConfig();
  const thresholdUsd = feeConfig.collectThreshold || 100;
  const totalPendingUsd = user.getTotalPendingFeesUsd();

  console.log(`💰 Fee check: Total pending $${totalPendingUsd.toFixed(2)} (threshold: $${thresholdUsd})`);

  return {
    shouldCollect: totalPendingUsd >= thresholdUsd,
    totalPendingUsd,
    thresholdUsd,
  };
}

// ============ GET COLLECTION INFO ============
// Get info about how to collect fees - finds the best wallet/chain to collect from
async function getCollectionInfo(userId, userWallets) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const feeConfig = getFeeConfig();
  const totalPendingUsd = user.getTotalPendingFeesUsd();
  const thresholdUsd = feeConfig.collectThreshold || 100;

  if (totalPendingUsd < thresholdUsd) {
    return {
      shouldCollect: false,
      totalPendingUsd,
      thresholdUsd,
      message: `Total pending fees ($${totalPendingUsd.toFixed(2)}) below threshold ($${thresholdUsd})`,
    };
  }

  // Find the best wallet to collect from (highest balance that can cover the fee)
  let bestWallet = null;
  let bestChain = null;
  let bestBalanceUsd = 0;

  for (const wallet of userWallets) {
    for (const [chain, balance] of Object.entries(wallet.balances || {})) {
      const priceData = getPriceForChain(chain);
      const priceUsd = priceData?.usd || 0;
      const balanceUsd = parseFloat(balance) * priceUsd;

      // Check if this wallet/chain can cover the total pending fees
      if (balanceUsd >= totalPendingUsd && balanceUsd > bestBalanceUsd) {
        bestWallet = wallet;
        bestChain = chain;
        bestBalanceUsd = balanceUsd;
      }
    }
  }

  if (!bestWallet) {
    return {
      shouldCollect: true,
      totalPendingUsd,
      thresholdUsd,
      canCollect: false,
      message: 'No wallet has sufficient balance to cover pending fees',
    };
  }

  // Calculate amount to collect in native token
  const priceData = getPriceForChain(bestChain);
  const priceUsd = priceData?.usd || 0;
  const amountToCollectNative = priceUsd > 0 ? totalPendingUsd / priceUsd : 0;

  return {
    shouldCollect: true,
    canCollect: true,
    totalPendingUsd,
    thresholdUsd,
    bestWallet: {
      id: bestWallet._id,
      address: bestWallet.address,
      type: bestWallet.type,
    },
    bestChain,
    amountToCollectNative,
    amountToCollectUsd: totalPendingUsd,
    nativePriceUsd: priceUsd,
  };
}

// ============ COLLECT PENDING FEES ============
// Collect ALL pending fees from user and return amount to send
async function collectPendingFees(userId, amountCollectedUsd) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const totalPendingUsd = user.getTotalPendingFeesUsd();
  if (totalPendingUsd <= 0) {
    return {
      collected: false,
      reason: 'no_pending_fees',
      amount: 0,
    };
  }

  // Get all pending fees before clearing
  const allPendingFees = user.getAllPendingFees();

  // Clear ALL pending fees
  await user.clearAllPendingFees();

  // Record as fees paid
  await user.recordTrade(0, amountCollectedUsd);

  console.log(`💰 Collected ALL pending fees for user ${userId}: $${amountCollectedUsd.toFixed(2)}`);

  return {
    collected: true,
    amountUsd: amountCollectedUsd,
    previousPendingFees: allPendingFees,
  };
}

// ============ GET USER PENDING FEES ============
async function getUserPendingFees(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  const feeConfig = getFeeConfig();
  const pendingFees = user.getAllPendingFees();
  const thresholdUsd = feeConfig.collectThreshold || 100;
  let totalPendingUsd = user.getTotalPendingFeesUsd();

  // Format pending fees with current prices
  const pendingFeesFormatted = {};
  let calculatedTotalUsd = 0;

  for (const [chain, feeData] of Object.entries(pendingFees)) {
    const priceData = getPriceForChain(chain);
    const currentPriceUsd = priceData?.usd || 0;
    const currentUsdValue = (feeData?.native || 0) * currentPriceUsd;
    calculatedTotalUsd += currentUsdValue;

    pendingFeesFormatted[chain] = {
      native: feeData?.native || 0,
      usd: feeData?.usd || 0,
      currentPrice: currentPriceUsd,
      // Recalculate USD at current price for accuracy
      currentUsdValue,
    };
  }

  // If stored totalPendingUsd is 0 but we have pending fees, use calculated value
  // This handles legacy data that didn't store USD values
  if (totalPendingUsd === 0 && calculatedTotalUsd > 0) {
    totalPendingUsd = calculatedTotalUsd;
  }

  return {
    pendingFees: pendingFeesFormatted,
    totalPendingUsd,
    calculatedTotalUsd, // Current value at today's prices
    thresholdUsd,
    readyToCollect: totalPendingUsd >= thresholdUsd,
  };
}

module.exports = {
  calculateTradeFee,
  getUserFeeInfo,
  setUserFeeExemption,
  setUserCustomFee,
  recordTrade,
  getAccumulatedFees,
  getGlobalFeeStats,
  // Fee accumulation & collection functions
  accumulateFee,
  shouldCollectFees,
  getCollectionInfo,
  collectPendingFees,
  getUserPendingFees,
};
