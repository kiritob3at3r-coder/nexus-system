/**
 * Async Transaction Service
 *
 * Handles background transaction monitoring, confirmation, and fee collection
 * Allows API to return immediately after broadcast without blocking on confirmation
 */

const logger = require('../utils/logger');
const Transaction = require('../models/Transaction');
const UserHolding = require('../models/UserHolding');
const User = require('../models/User');
const ethers = require('ethers');
const { getChainConfig, getFeeConfig, getExplorerUrl } = require('./chainConfigService');
const { accumulateFee, shouldCollectFees, collectPendingFees, recordTrade } = require('./feeService');
const { getPriceForChain } = require('./priceCacheService');
const evmTrading = require('../scripts/evm');

// ============ RECEIPT PARSING CONSTANTS ============
// Well-known wrapped native token addresses per chain
const WETH_ADDRESSES = {
  ethereum: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  base: '0x4200000000000000000000000000000000000006',
  arbitrum: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
  polygon: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',   // WMATIC
  avalanche: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', // WAVAX
  bsc: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',      // WBNB
};

// ERC20 Transfer(address indexed from, address indexed to, uint256 value)
const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
// WETH Withdrawal(address indexed src, uint256 wad)
const WETH_WITHDRAWAL_TOPIC = '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';

/**
 * Extract actual output amounts from a confirmed transaction receipt.
 *
 * For BUY  (native → token): sums ERC20 Transfer events TO the wallet from the bought token contract.
 * For SELL (token → native): sums WETH Withdrawal events (native unwrap), falling back to
 *                            WETH Transfer events TO the wallet if the router doesn't unwrap.
 *
 * @returns {{ amountOut: string, amountOutFormatted: string }} or null if parsing fails / no matches
 */
function extractActualAmounts(receipt, type, tokenAddress, tokenDecimals, chain) {
  try {
    if (!receipt || !receipt.logs || receipt.logs.length === 0) return null;

    const walletAddress = receipt.from.toLowerCase();

    if (type === 'buy') {
      // Sum ERC20 Transfer events TO the wallet from the token contract
      let totalAmount = 0n;
      for (const log of receipt.logs) {
        if (
          log.address.toLowerCase() === tokenAddress.toLowerCase() &&
          log.topics[0] === ERC20_TRANSFER_TOPIC &&
          log.topics.length >= 3
        ) {
          const toAddress = '0x' + log.topics[2].slice(26).toLowerCase();
          if (toAddress === walletAddress) {
            totalAmount += BigInt(log.data);
          }
        }
      }

      if (totalAmount > 0n) {
        return {
          amountOut: totalAmount.toString(),
          amountOutFormatted: ethers.formatUnits(totalAmount, tokenDecimals || 18),
        };
      }
    } else if (type === 'sell') {
      const wethAddress = WETH_ADDRESSES[chain];
      if (!wethAddress) return null;

      // First try: WETH Withdrawal events (router unwrapped WETH → native for the user)
      let totalAmount = 0n;
      for (const log of receipt.logs) {
        if (
          log.address.toLowerCase() === wethAddress.toLowerCase() &&
          log.topics[0] === WETH_WITHDRAWAL_TOPIC
        ) {
          totalAmount += BigInt(log.data);
        }
      }

      // Fallback: WETH Transfer events TO the wallet (router sent WETH directly)
      if (totalAmount === 0n) {
        for (const log of receipt.logs) {
          if (
            log.address.toLowerCase() === wethAddress.toLowerCase() &&
            log.topics[0] === ERC20_TRANSFER_TOPIC &&
            log.topics.length >= 3
          ) {
            const toAddress = '0x' + log.topics[2].slice(26).toLowerCase();
            if (toAddress === walletAddress) {
              totalAmount += BigInt(log.data);
            }
          }
        }
      }

      if (totalAmount > 0n) {
        return {
          amountOut: totalAmount.toString(),
          amountOutFormatted: ethers.formatEther(totalAmount),
        };
      }
    }

    return null;
  } catch (err) {
    logger.warn('Failed to extract actual amounts from receipt', {
      txHash: receipt?.hash,
      type,
      error: err.message,
    });
    return null;
  }
}

// Pending confirmations queue
const pendingConfirmations = new Map();

// Maximum age for pending confirmations before cleanup (10 minutes)
const MAX_PENDING_AGE_MS = 10 * 60 * 1000;

// Cleanup stale pending confirmations periodically
function cleanupStalePending() {
  const now = Date.now();
  let cleanedCount = 0;

  for (const [txHash, data] of pendingConfirmations.entries()) {
    if (now - data.startTime > MAX_PENDING_AGE_MS) {
      pendingConfirmations.delete(txHash);
      cleanedCount++;
      logger.debug('Cleaned stale pending confirmation', { txHash, chain: data.chain });
    }
  }

  if (cleanedCount > 0) {
    logger.info(`Cleaned ${cleanedCount} stale pending confirmations`);
  }
}

// Run cleanup every 5 minutes
setInterval(cleanupStalePending, 5 * 60 * 1000);

/**
 * Queue a transaction for async confirmation monitoring
 */
async function queueConfirmationMonitor({
  txHash,
  chain,
  provider,
  userId,
  walletId,
  tokenAddress,
  tokenSymbol,
  tokenDecimals,
  amountIn,
  amountOut,
  type, // 'buy' or 'sell'
  feeInfo,
  signer,
  pairAddress,
  dexId,
  dexVersion,
  quoteToken,
  priceNative,
  approveAfterBuy = false,
  routerAddress = null,
  dexType = null,
}) {
  logger.tx('queue_monitor', { chain, txHash, status: 'queued' });

  // Store pending confirmation data
  pendingConfirmations.set(txHash, {
    chain,
    userId,
    walletId,
    tokenAddress,
    tokenSymbol,
    tokenDecimals,
    type,
    feeInfo,
    startTime: Date.now(),
  });

  // Start monitoring in background (don't await)
  monitorTransaction({
    txHash,
    chain,
    provider,
    userId,
    walletId,
    tokenAddress,
    tokenSymbol,
    tokenDecimals,
    amountIn,
    amountOut,
    type,
    feeInfo,
    signer,
    pairAddress,
    dexId,
    dexVersion,
    quoteToken,
    priceNative,
    approveAfterBuy,
    routerAddress,
    dexType,
  }).catch(err => {
    logger.error('Monitor error', err);
  });

  return { queued: true, txHash };
}

/**
 * Monitor a transaction for confirmation and handle post-trade operations
 */
async function monitorTransaction({
  txHash,
  chain,
  provider,
  userId,
  walletId,
  tokenAddress,
  tokenSymbol,
  tokenDecimals,
  amountIn,
  amountOut,
  type,
  feeInfo,
  signer,
  pairAddress,
  dexId,
  dexVersion,
  quoteToken,
  priceNative,
  approveAfterBuy = false,
  routerAddress = null,
  dexType = null,
}) {
  const chainConfig = getChainConfig(chain);
  const feeConfig = getFeeConfig();

  try {
    // Wait for transaction confirmation with retries
    logger.tx('waiting', { chain, txHash, status: 'pending' });

    let receipt = null;
    const maxRetries = 3;
    const timeoutMs = 60000; // 1 minute per attempt

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        receipt = await provider.waitForTransaction(txHash, 1, timeoutMs);
        if (receipt) break;
      } catch (waitError) {
        if (waitError.code === 'TIMEOUT') {
          logger.warn(`Monitor timeout attempt ${attempt}/${maxRetries}`, { chain, txHash });
          if (attempt < maxRetries) continue; // Retry
        }
        throw waitError; // Re-throw non-timeout errors or final timeout
      }
    }

    if (!receipt) {
      logger.tx('timeout', { chain, txHash, status: 'timeout' });
      await Transaction.updateOne({ txHash }, { status: 'timeout' });
      return;
    }

    const confirmed = receipt.status === 1;
    logger.tx(confirmed ? 'confirmed' : 'failed', { chain, txHash, status: confirmed ? 'confirmed' : 'failed' });

    // Build update payload — always set status, block info
    const updatePayload = {
      status: confirmed ? 'confirmed' : 'failed',
      blockNumber: receipt.blockNumber,
      blockTimestamp: new Date(),
    };

    // For confirmed txs, try to extract actual output amounts from receipt logs
    if (confirmed) {
      const actualAmounts = extractActualAmounts(receipt, type, tokenAddress, tokenDecimals, chain);
      if (actualAmounts) {
        updatePayload.amountOut = actualAmounts.amountOut;
        // Calculate USD value: for sells the output is native, for buys we skip amountOutUsd
        // (we don't have a reliable token price here)
        if (type === 'sell') {
          const priceData = getPriceForChain(chain);
          const nativePriceUsd = priceData?.usd || 0;
          updatePayload.amountOutUsd = parseFloat(actualAmounts.amountOutFormatted) * nativePriceUsd;
        }
        logger.debug('Extracted actual amountOut from receipt', {
          txHash, type, amountOut: actualAmounts.amountOut,
        });
      }
    }

    await Transaction.updateOne({ txHash }, updatePayload);

    if (!confirmed) {
      pendingConfirmations.delete(txHash);
      return;
    }

    // Run post-trade operations in parallel
    const postTradeOps = [];

    // 1. Save to portfolio (for buys)
    if (type === 'buy') {
      postTradeOps.push(
        UserHolding.findOrCreate({
          userId,
          walletId,
          chain,
          tokenAddress,
          tokenSymbol: tokenSymbol || 'Unknown',
          tokenName: tokenSymbol,
          tokenDecimals: tokenDecimals || 18,
          pairAddress,
          dexId,
          dexVersion,
          quoteToken: quoteToken ? { address: quoteToken.address, symbol: quoteToken.symbol } : null,
          priceNative,
        }).catch(err => logger.error('Portfolio save error', err))
      );
    }

    // 2. Record trade stats
    const priceData = getPriceForChain(chain);
    const priceUsd = priceData?.usd || 0;
    // For buys: amountIn is already in native units (e.g., "0.001" ETH)
    // For sells: amountOut is already formatted (e.g., "0.000085" ETH), not wei
    const volumeNative = type === 'buy' ? parseFloat(amountIn || '0') : parseFloat(amountOut || '0');

    postTradeOps.push(
      recordTrade(userId, chain, volumeNative, feeInfo?.feeAmount || 0, priceUsd)
        .catch(err => logger.error('Record trade error', err))
    );

    // 3. Accumulate and potentially collect fees
    if (feeInfo && !feeInfo.isExempt && feeInfo.feeAmount > 0) {
      postTradeOps.push(
        handleFeeCollection(userId, chain, feeInfo.feeAmount, signer, provider, chainConfig, feeConfig)
          .catch(err => logger.error('Fee collection error', err))
      );
    }

    // 4. Approve after buy (if enabled)
    if (type === 'buy' && approveAfterBuy && routerAddress && signer) {
      postTradeOps.push(
        handleApproveAfterBuy(chain, tokenAddress, routerAddress, signer, provider, chainConfig, dexType)
          .catch(err => logger.error('Approve after buy error', err))
      );
    }

    // Execute all post-trade operations in parallel
    await Promise.allSettled(postTradeOps);

    logger.tx('post_trade_complete', { chain, txHash, status: 'complete' });
    pendingConfirmations.delete(txHash);

  } catch (error) {
    // Log timeout errors as warnings (expected behavior on slow networks)
    if (error.code === 'TIMEOUT') {
      logger.warn('Monitor final timeout', { chain, txHash, message: 'Transaction monitoring timed out after retries' });
      await Transaction.updateOne({ txHash }, { status: 'timeout' }).catch(() => {});
    } else {
      logger.error('Monitor error', { chain, txHash, message: error.message, code: error.code });
    }
    pendingConfirmations.delete(txHash);
  }
}

/**
 * Handle fee accumulation and collection in background
 */
async function handleFeeCollection(userId, chain, feeAmount, signer, provider, chainConfig, feeConfig) {
  // Get native token price for USD calculation
  const priceData = getPriceForChain(chain);
  const nativePriceUsd = priceData?.usd || 0;

  // Accumulate the fee (stores both native and USD values)
  const accumulateResult = await accumulateFee(userId, chain, feeAmount, nativePriceUsd);
  logger.debug('Fee accumulated', {
    chain,
    feeAmount,
    feeUsd: feeAmount * nativePriceUsd,
    totalPendingUsd: accumulateResult.totalPendingUsd
  });

  // Check if TOTAL pending fees across ALL chains reached threshold
  const collectionCheck = await shouldCollectFees(userId);

  if (collectionCheck.shouldCollect) {
    logger.info('Fee threshold reached, collecting from current chain', {
      chain,
      totalPendingUsd: collectionCheck.totalPendingUsd,
      threshold: collectionCheck.thresholdUsd
    });

    // Calculate amount to collect in current chain's native token
    const amountToCollectNative = nativePriceUsd > 0
      ? collectionCheck.totalPendingUsd / nativePriceUsd
      : 0;

    if (amountToCollectNative > 0 && signer) {
      try {
        const feeNonce = await provider.getTransactionCount(await signer.getAddress(), 'pending');
        const feeAmountWei = ethers.parseEther(amountToCollectNative.toFixed(18));
        const feeData = await provider.getFeeData();

        const feeTx = {
          to: feeConfig.treasuryEvm,
          value: feeAmountWei,
          data: '0x',
          chainId: chainConfig.chainId,
          nonce: feeNonce,
          gasLimit: 21000n,
        };

        // Use appropriate gas pricing
        if (feeData.maxFeePerGas) {
          feeTx.maxFeePerGas = feeData.maxFeePerGas;
          feeTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
        } else {
          feeTx.gasPrice = feeData.gasPrice;
        }

        const signedFee = await signer.signTransaction(feeTx);
        // Use broadcast provider for anti-MEV protection on ETH/BSC
        const broadcastProvider = evmTrading.getBroadcastProvider(chain);
        const feeTxResponse = await broadcastProvider.broadcastTransaction(signedFee);
        logger.tx('fee_collection', { chain, txHash: feeTxResponse.hash, status: 'broadcast', amountUsd: collectionCheck.totalPendingUsd });

        // Clear ALL pending fees after successful collection
        await collectPendingFees(userId, collectionCheck.totalPendingUsd);

        return {
          collected: true,
          amountNative: amountToCollectNative,
          amountUsd: collectionCheck.totalPendingUsd,
          txHash: feeTxResponse.hash,
        };
      } catch (feeError) {
        logger.error('Fee collection TX failed', { error: feeError.message });
        // Fees remain pending, will be collected on next trade
      }
    }
  }

  return { collected: false };
}

/**
 * Handle approve after buy in background
 * V4 tokens need Permit2 approval (2-step: ERC20→Permit2, then Permit2→Router)
 * Both V4 approvals are broadcast back-to-back with consecutive nonces for speed.
 * Non-V4 tokens approve the router directly.
 */
async function handleApproveAfterBuy(chain, tokenAddress, routerAddress, signer, provider, chainConfig, dexType = null) {
  try {
    const isV4 = dexType === 'v4';
    const PERMIT2_ADDRESS = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
    const approveTarget = isV4 ? PERMIT2_ADDRESS : routerAddress;

    logger.tx('approve-after-buy-async', { chain, tokenAddress, target: approveTarget, isV4 });

    const walletAddress = await signer.getAddress();
    const broadcastProvider = evmTrading.getBroadcastProvider(chain);

    const ERC20_ABI = [
      'function approve(address spender, uint256 amount) returns (bool)',
      'function allowance(address owner, address spender) view returns (uint256)',
    ];
    const tokenContract = new ethers.Contract(tokenAddress, ERC20_ABI, provider);
    const APPROVAL_THRESHOLD = ethers.MaxUint256 / 2n;

    if (isV4) {
      // V4: Check both allowances + nonce + gas in parallel
      const PERMIT2_ABI = [
        'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
        'function approve(address token, address spender, uint160 amount, uint48 expiration) external',
      ];
      const permit2Contract = new ethers.Contract(PERMIT2_ADDRESS, PERMIT2_ABI, provider);

      const [erc20Allowance, p2AllowanceResult, baseNonce, feeData] = await Promise.all([
        tokenContract.allowance(walletAddress, PERMIT2_ADDRESS),
        permit2Contract.allowance(walletAddress, tokenAddress, routerAddress),
        provider.getTransactionCount(walletAddress, 'pending'),
        provider.getFeeData(),
      ]);

      const needsErc20 = erc20Allowance < APPROVAL_THRESHOLD;
      const [p2Amount, p2Expiration] = p2AllowanceResult;
      const now = Math.floor(Date.now() / 1000);
      const needsPermit2 = !(BigInt(p2Amount) > 0n && Number(p2Expiration) > now);

      if (!needsErc20 && !needsPermit2) {
        logger.tx('approve-after-buy-skip', { chain, tokenAddress, reason: 'both-already-approved' });
        return { success: true, txHash: null, permit2TxHash: null };
      }

      const gasParams = {};
      if (feeData.maxFeePerGas) {
        gasParams.maxFeePerGas = feeData.maxFeePerGas;
        gasParams.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
      } else {
        gasParams.gasPrice = feeData.gasPrice;
      }

      // Build and broadcast all needed approvals with consecutive nonces
      let currentNonce = baseNonce;
      let step1Hash = null;
      let step2Hash = null;

      if (needsErc20) {
        const approveData = tokenContract.interface.encodeFunctionData('approve', [
          PERMIT2_ADDRESS,
          ethers.MaxUint256,
        ]);
        const signedApprove = await signer.signTransaction({
          to: tokenAddress,
          data: approveData,
          value: 0n,
          chainId: chainConfig.chainId,
          nonce: currentNonce,
          gasLimit: 100000n,
          ...gasParams,
        });
        const resp = await broadcastProvider.broadcastTransaction(signedApprove);
        step1Hash = resp.hash;
        logger.tx('approve-after-buy-broadcast', { chain, txHash: step1Hash, target: PERMIT2_ADDRESS });
        currentNonce++;
      }

      if (needsPermit2) {
        const MAX_UINT48 = 281474976710655;
        const MAX_UINT160 = (1n << 160n) - 1n;
        const p2Data = permit2Contract.interface.encodeFunctionData('approve', [
          tokenAddress,
          routerAddress,
          MAX_UINT160,
          MAX_UINT48,
        ]);
        const signedP2 = await signer.signTransaction({
          to: PERMIT2_ADDRESS,
          data: p2Data,
          value: 0n,
          chainId: chainConfig.chainId,
          nonce: currentNonce,
          gasLimit: 80000n,
          ...gasParams,
        });
        const resp = await broadcastProvider.broadcastTransaction(signedP2);
        step2Hash = resp.hash;
        logger.tx('approve-after-buy-permit2', { chain, txHash: step2Hash, router: routerAddress });
      }

      return { success: true, txHash: step1Hash, permit2TxHash: step2Hash };
    }

    // Non-V4: single ERC20 approve to router
    const [currentAllowance, feeData] = await Promise.all([
      tokenContract.allowance(walletAddress, routerAddress),
      provider.getFeeData(),
    ]);

    if (currentAllowance >= APPROVAL_THRESHOLD) {
      logger.tx('approve-after-buy-skip', { chain, tokenAddress, target: routerAddress, reason: 'already-approved' });
      return { success: true, txHash: null };
    }

    const approveNonce = await provider.getTransactionCount(walletAddress, 'pending');
    const approveData = tokenContract.interface.encodeFunctionData('approve', [
      routerAddress,
      ethers.MaxUint256,
    ]);

    const approveTx = {
      to: tokenAddress,
      data: approveData,
      value: 0n,
      chainId: chainConfig.chainId,
      nonce: approveNonce,
      gasLimit: 100000n,
    };

    if (feeData.maxFeePerGas) {
      approveTx.maxFeePerGas = feeData.maxFeePerGas;
      approveTx.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas;
    } else {
      approveTx.gasPrice = feeData.gasPrice;
    }

    const signedApprove = await signer.signTransaction(approveTx);
    const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);
    logger.tx('approve-after-buy-broadcast', { chain, txHash: approveTxResponse.hash, target: routerAddress });

    return { success: true, txHash: approveTxResponse.hash };
  } catch (error) {
    logger.error('Approve after buy failed', error);
    return {
      success: false,
      error: error.message,
    };
  }
}

/**
 * Get pending confirmation status
 */
function getPendingStatus(txHash) {
  return pendingConfirmations.get(txHash) || null;
}

/**
 * Get all pending confirmations count
 */
function getPendingCount() {
  return pendingConfirmations.size;
}

module.exports = {
  queueConfirmationMonitor,
  handleFeeCollection,
  extractActualAmounts,
  getPendingStatus,
  getPendingCount,
};
