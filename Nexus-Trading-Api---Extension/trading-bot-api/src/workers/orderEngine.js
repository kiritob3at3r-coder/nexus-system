/**
 * Order Engine — PM2 Worker (fork mode, single instance)
 *
 * Polls active orders every 15s, checks prices, triggers + executes trades.
 * Reuses the same trade execution logic as the main API.
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });
const mongoose = require('mongoose');
const { ethers } = require('ethers');
const Order = require('../models/Order');
const { Wallet, User, Transaction, UserHolding } = require('../models');
const { decryptPrivateKey } = require('../utils/encryption');
const { batchFetchMarketData } = require('../services/orderPriceService');
const { isEvmChain, isSolanaChain, getChainConfig, getExplorerUrl, getFeeConfig } = require('../services/chainConfigService');
const { calculateTradeFee, recordTrade, accumulateFee, shouldCollectFees, collectPendingFees } = require('../services/feeService');
const { getPriceForChain, startPriceCacheCron } = require('../services/priceCacheService');
const evmTrading = require('../scripts/evm');
const solanaTrading = require('../scripts/solana');
const logger = require('../utils/logger');

const POLL_INTERVAL = 15000; // 15 seconds
const MAX_ORDERS_PER_CYCLE = 100;
const MAX_RETRIES = 3;
const STALE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

let isRunning = false;
let pollTimer = null;

// ============ DEX NAME MAPPING (copied from transactionController) ============
function mapDexScreenerToDexName(chain, dexId, version) {
  if (!dexId) return null;
  const dexLower = dexId.toLowerCase();
  const ver = (version || 'v2').toLowerCase();
  const chainMappings = {
    ethereum: {
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'sushiswap': 'SushiSwap', 'sushi': 'SushiSwap',
    },
    base: {
      'aerodrome': 'Aerodrome', 'aero': 'Aerodrome',
      'baseswap': 'BaseSwap', 'base-swap': 'BaseSwap',
      'alienbase': 'AlienBase', 'alien-base': 'AlienBase',
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'clanker': 'UniSwapV4',
      'sushiswap': 'SushiSwap', 'sushi': 'SushiSwap',
    },
    bsc: {
      'pancakeswap': ver === 'v3' ? 'PancakeSwapV3' : 'PancakeSwapV2',
      'uniswap': ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'biswap': 'BiSwap', 'apeswap': 'ApeSwap',
    },
    arbitrum: {
      'uniswap': ver === 'v4' ? 'UniSwapV4' : ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'camelot': 'Camelot', 'sushiswap': 'SushiSwap',
    },
    polygon: {
      'uniswap': ver === 'v3' ? 'UniSwapV3' : 'UniSwapV2',
      'quickswap': ver === 'v3' ? 'QuickSwapV3' : 'QuickSwap',
      'sushiswap': 'SushiSwap',
    },
    avalanche: {
      'traderjoe': ver.includes('2') ? 'TraderJoeV2' : 'TraderJoe',
      'joe': ver.includes('2') ? 'TraderJoeV2' : 'TraderJoe',
      'pangolin': 'Pangolin', 'sushiswap': 'SushiSwap',
    },
  };
  const chainMap = chainMappings[chain] || {};
  return chainMap[dexLower] || null;
}

// ============ POLL LOOP ============
async function pollOrders() {
  if (isRunning) return;
  isRunning = true;

  try {
    // 1. Stale cleanup — reset orders stuck in 'executing' for >5min
    const staleThreshold = new Date(Date.now() - STALE_TIMEOUT);
    const staleResult = await Order.updateMany(
      { status: 'executing', updatedAt: { $lt: staleThreshold } },
      { $set: { status: 'active' } }
    );
    if (staleResult.modifiedCount > 0) {
      console.log(`[OrderEngine] Reset ${staleResult.modifiedCount} stale executing orders`);
    }

    // 2. Expire orders past expiresAt
    const now = new Date();
    const expireResult = await Order.updateMany(
      { status: 'active', expiresAt: { $ne: null, $lt: now } },
      { $set: { status: 'expired' } }
    );
    if (expireResult.modifiedCount > 0) {
      console.log(`[OrderEngine] Expired ${expireResult.modifiedCount} orders`);
    }

    // 3. Load active orders
    const orders = await Order.find({ status: 'active' })
      .limit(MAX_ORDERS_PER_CYCLE)
      .lean();

    if (orders.length === 0) {
      isRunning = false;
      return;
    }

    // 4. Batch fetch market data (deduped by chain:tokenAddress)
    const marketDataMap = await batchFetchMarketData(orders);

    // 5. Pre-flight: check token balance for sell orders, cancel if 0
    const sellOrders = orders.filter(o => ['limit_sell', 'stop_loss'].includes(o.type));
    if (sellOrders.length > 0) {
      // Dedupe by walletId:chain:tokenAddress
      const balanceChecks = new Map();
      for (const o of sellOrders) {
        const key = `${o.walletId}:${o.chain}:${o.tokenAddress}`;
        if (!balanceChecks.has(key)) {
          balanceChecks.set(key, { chain: o.chain, tokenAddress: o.tokenAddress, walletId: o.walletId });
        }
      }

      for (const [key, { chain, tokenAddress, walletId }] of balanceChecks) {
        try {
          const wallet = await Wallet.findById(walletId).lean();
          if (!wallet) continue;
          let balance = 0n;
          if (isSolanaChain(chain)) {
            const bal = await solanaTrading.getTokenBalance(wallet.address, tokenAddress);
            balance = bal ? BigInt(bal.balance || 0) : 0n;
          } else if (isEvmChain(chain)) {
            const bal = await evmTrading.getTokenBalance(chain, tokenAddress, wallet.address);
            balance = bal ? BigInt(bal.balance || 0) : 0n;
          }

          if (balance === 0n) {
            // Cancel all active sell orders for this token
            const cancelResult = await Order.updateMany(
              {
                walletId, chain, tokenAddress,
                type: { $in: ['limit_sell', 'stop_loss'] },
                status: 'active',
              },
              { $set: { status: 'cancelled', executionError: 'Token balance is 0 — auto-cancelled' } }
            );
            if (cancelResult.modifiedCount > 0) {
              console.log(`[OrderEngine] Auto-cancelled ${cancelResult.modifiedCount} sell orders for ${tokenAddress} on ${chain} (0 balance)`);
            }
          }
        } catch (balErr) {
          // Don't block the poll loop for balance check failures
        }
      }

      // Re-fetch active orders after potential cancellations
      const freshOrders = await Order.find({ status: 'active' })
        .limit(MAX_ORDERS_PER_CYCLE)
        .lean();
      orders.length = 0;
      orders.push(...freshOrders);
      if (orders.length === 0) {
        isRunning = false;
        return;
      }
    }

    // 6. Check each order against its market cap trigger (with trailing support)
    const trailingUpdates = []; // batch DB updates for trailing peak

    for (const order of orders) {
      const dataKey = `${order.chain}:${order.tokenAddress}`;
      const marketData = marketDataMap.get(dataKey);

      if (!marketData || marketData.marketCap === null || marketData.marketCap === undefined) {
        continue;
      }

      const currentMarketCap = marketData.marketCap;
      if (currentMarketCap <= 0) continue;

      const hasTrailing = order.trailingPercent > 0;
      let triggered = false;

      if (!hasTrailing) {
        // Simple trigger (no trailing)
        if (order.triggerComparison === 'lte' && currentMarketCap <= order.triggerMarketCap) {
          triggered = true;
        } else if (order.triggerComparison === 'gte' && currentMarketCap >= order.triggerMarketCap) {
          triggered = true;
        }
      } else {
        // === TRAILING LOGIC ===
        const isSellType = order.type === 'limit_sell' || order.type === 'stop_loss';
        const isBuyType = order.type === 'limit_buy';

        if (isSellType) {
          if (order.type === 'stop_loss') {
            // Stop loss: trailing always active from creation
            // Update peak if mcap is higher
            let peak = order.trailingPeakMcap || currentMarketCap;
            if (currentMarketCap > peak) peak = currentMarketCap;

            const trailTrigger = peak * (1 - order.trailingPercent / 100);
            // Also respect the original triggerMarketCap as an absolute floor
            const effectiveTrigger = Math.max(trailTrigger, order.triggerMarketCap);

            if (currentMarketCap <= effectiveTrigger) {
              triggered = true;
            }

            // Queue peak update
            if (peak !== order.trailingPeakMcap) {
              trailingUpdates.push({
                updateOne: {
                  filter: { _id: order._id, status: 'active' },
                  update: { $set: { trailingPeakMcap: peak, trailingActive: true } },
                },
              });
            }
          } else {
            // limit_sell: trailing activates once mcap reaches triggerMarketCap
            if (!order.trailingActive) {
              if (currentMarketCap >= order.triggerMarketCap) {
                // Activate trailing, set peak
                trailingUpdates.push({
                  updateOne: {
                    filter: { _id: order._id, status: 'active' },
                    update: { $set: { trailingActive: true, trailingPeakMcap: currentMarketCap } },
                  },
                });
                console.log(`[OrderEngine] Trailing activated: ${order.type} ${order.tokenSymbol} peak=${(currentMarketCap/1e6).toFixed(2)}M`);
              }
              // Don't trigger yet — just activated
            } else {
              // Trailing is active — track peak, check drop
              let peak = order.trailingPeakMcap || currentMarketCap;
              if (currentMarketCap > peak) peak = currentMarketCap;

              const trailTrigger = peak * (1 - order.trailingPercent / 100);

              if (currentMarketCap <= trailTrigger) {
                triggered = true;
              }

              if (peak !== order.trailingPeakMcap) {
                trailingUpdates.push({
                  updateOne: {
                    filter: { _id: order._id, status: 'active' },
                    update: { $set: { trailingPeakMcap: peak } },
                  },
                });
              }
            }
          }
        } else if (isBuyType) {
          // limit_buy: trailing activates once mcap drops to triggerMarketCap
          if (!order.trailingActive) {
            if (currentMarketCap <= order.triggerMarketCap) {
              trailingUpdates.push({
                updateOne: {
                  filter: { _id: order._id, status: 'active' },
                  update: { $set: { trailingActive: true, trailingPeakMcap: currentMarketCap } },
                },
              });
              console.log(`[OrderEngine] Trailing activated: ${order.type} ${order.tokenSymbol} trough=${(currentMarketCap/1e6).toFixed(2)}M`);
            }
          } else {
            // Track trough (stored in trailingPeakMcap as lowest)
            let trough = order.trailingPeakMcap || currentMarketCap;
            if (currentMarketCap < trough) trough = currentMarketCap;

            const trailTrigger = trough * (1 + order.trailingPercent / 100);

            if (currentMarketCap >= trailTrigger) {
              triggered = true;
            }

            if (trough !== order.trailingPeakMcap) {
              trailingUpdates.push({
                updateOne: {
                  filter: { _id: order._id, status: 'active' },
                  update: { $set: { trailingPeakMcap: trough } },
                },
              });
            }
          }
        }
      }

      if (!triggered) continue;

      // 7. Atomic lock — prevent duplicate execution
      const locked = await Order.findOneAndUpdate(
        { _id: order._id, status: 'active' },
        { $set: { status: 'executing' } },
        { new: true }
      );

      if (!locked) continue;

      const fmtMcap = currentMarketCap >= 1e6 ? `$${(currentMarketCap / 1e6).toFixed(2)}M` : `$${(currentMarketCap / 1e3).toFixed(1)}K`;
      const fmtTarget = order.triggerMarketCap >= 1e6 ? `$${(order.triggerMarketCap / 1e6).toFixed(2)}M` : `$${(order.triggerMarketCap / 1e3).toFixed(1)}K`;
      const trailInfo = hasTrailing ? ` [trail ${order.trailingPercent}% peak=${(order.trailingPeakMcap/1e6).toFixed(2)}M]` : '';
      console.log(`[OrderEngine] Triggered: ${order.type} ${order.tokenSymbol} on ${order.chain} @ mcap ${fmtMcap} (target: ${fmtTarget})${trailInfo}`);

      // 8. Fire-and-forget execution
      executeOrder(locked, currentMarketCap).catch(err => {
        console.error(`[OrderEngine] Execution error for order ${order._id}:`, err.message);
      });
    }

    // 9. Batch update trailing peaks
    if (trailingUpdates.length > 0) {
      try {
        await Order.bulkWrite(trailingUpdates);
      } catch (bulkErr) {
        console.error('[OrderEngine] Trailing peak update failed:', bulkErr.message);
      }
    }
  } catch (error) {
    console.error('[OrderEngine] Poll error:', error.message);
  } finally {
    isRunning = false;
  }
}

// ============ EXECUTE ORDER ============
async function executeOrder(order, currentMarketCap) {
  const orderId = order._id;

  try {
    // Load wallet with encrypted private key
    const wallet = await Wallet.findById(order.walletId);
    if (!wallet || !wallet.encryptedPrivateKey?.encrypted) {
      throw new Error('Wallet not found or has no private key');
    }

    // Decrypt the order's stored password
    let password;
    try {
      password = Order.decryptPassword(order.encryptedPassword);
    } catch (err) {
      throw new Error('Failed to decrypt order password: ' + err.message);
    }

    // Decrypt the wallet's private key
    let privateKey;
    try {
      privateKey = decryptPrivateKey(wallet.encryptedPrivateKey, password);
    } catch (err) {
      throw new Error('Wrong password — cannot decrypt private key');
    }

    const userId = order.userId;
    const chain = order.chain;
    const isBuy = order.type === 'limit_buy';
    const isSell = ['limit_sell', 'stop_loss'].includes(order.type);

    let txHash, txResult;

    if (isSolanaChain(chain)) {
      txResult = await executeSolanaOrder(order, wallet, privateKey, isBuy);
    } else if (isEvmChain(chain)) {
      txResult = await executeEvmOrder(order, wallet, privateKey, isBuy);
    } else {
      throw new Error(`Unsupported chain: ${chain}`);
    }

    txHash = txResult.txHash;

    // Post-fill: record transaction, update holdings, accumulate fee
    const priceData = getPriceForChain(chain);
    const nativePriceUsd = priceData?.usd || 0;

    const txRecord = await Transaction.create({
      userId,
      walletId: order.walletId,
      txHash,
      chain,
      type: isBuy ? 'buy' : 'sell',
      status: 'confirmed',
      tokenAddress: order.tokenAddress,
      tokenSymbol: order.tokenSymbol,
      tokenDecimals: order.tokenDecimals,
      dexId: order.dexId || txResult.dexId || null,
      dexVersion: order.dexVersion || null,
      amountIn: txResult.amountIn || order.amountIn,
      amountOut: txResult.amountOut || null,
      amountInUsd: txResult.amountInUsd || 0,
      nativePriceUsd,
      feeAmount: txResult.feeAmount || 0,
      feeAmountUsd: txResult.feeAmountUsd || 0,
      from: wallet.address,
      to: order.tokenAddress,
      blockTimestamp: new Date(),
    });

    // Save to portfolio (for buys)
    if (isBuy) {
      try {
        await UserHolding.findOrCreate({
          userId,
          walletId: order.walletId,
          chain,
          tokenAddress: order.tokenAddress,
          tokenSymbol: order.tokenSymbol,
          tokenName: order.tokenName || order.tokenSymbol,
          tokenDecimals: order.tokenDecimals,
          pairAddress: order.pairAddress || null,
          dexId: order.dexId || txResult.dexId || null,
          dexVersion: order.dexVersion || null,
          quoteToken: order.quoteToken || null,
        });
      } catch (holdingErr) {
        console.error('[OrderEngine] Failed to save holding:', holdingErr.message);
      }
    }

    // Accumulate fee
    if (txResult.feeAmount > 0) {
      try {
        await accumulateFee(userId, chain, txResult.feeAmount, nativePriceUsd);
      } catch (feeErr) {
        console.error('[OrderEngine] Fee accumulation failed:', feeErr.message);
      }
    }

    // Record trade stats
    try {
      const volumeNative = parseFloat(txResult.volumeNative || order.amountIn);
      await recordTrade(userId, chain, volumeNative, txResult.feeAmount || 0, nativePriceUsd);
    } catch (statErr) {
      console.error('[OrderEngine] recordTrade failed:', statErr.message);
    }

    // Mark order as filled
    await Order.findByIdAndUpdate(orderId, {
      status: 'filled',
      executionTxHash: txHash,
      executionMarketCap: currentMarketCap,
      transactionId: txRecord._id,
    });

    console.log(`[OrderEngine] FILLED: ${order.type} ${order.tokenSymbol} tx=${txHash}`);
  } catch (error) {
    console.error(`[OrderEngine] Order ${orderId} execution failed:`, error.message);

    const retryCount = (order.retryCount || 0) + 1;

    if (retryCount >= MAX_RETRIES) {
      await Order.findByIdAndUpdate(orderId, {
        status: 'failed',
        executionError: error.message,
        retryCount,
      });
      console.log(`[OrderEngine] Order ${orderId} FAILED after ${MAX_RETRIES} retries`);
    } else {
      await Order.findByIdAndUpdate(orderId, {
        status: 'active',
        executionError: error.message,
        retryCount,
      });
      console.log(`[OrderEngine] Order ${orderId} retry ${retryCount}/${MAX_RETRIES}`);
    }
  }
}

// ============ EVM ORDER EXECUTION ============
async function executeEvmOrder(order, wallet, privateKey, isBuy) {
  const chain = order.chain;
  const userId = order.userId;
  const provider = evmTrading.getProvider(chain);
  const broadcastProvider = evmTrading.getBroadcastProvider(chain);
  const signer = new ethers.Wallet(privateKey, broadcastProvider);
  const chainConfig = getChainConfig(chain);
  const feeConfig = getFeeConfig();

  if (isBuy) {
    // ===== EVM BUY =====
    const amountIn = order.amountIn;
    const feeInfo = await calculateTradeFee(userId, chain, amountIn);
    const dexName = mapDexScreenerToDexName(chain, order.dexId, order.dexVersion);

    const swapResult = await evmTrading.buildBuyTransaction({
      chain,
      walletAddress: wallet.address,
      tokenAddress: order.tokenAddress,
      amountIn: amountIn.toString(),
      slippage: order.slippage || 5,
      dexName,
      quoteToken: order.quoteToken || null,
      pairAddress: order.pairAddress || null,
    });

    const nonce = await provider.getTransactionCount(wallet.address, 'pending');
    const feeData = await provider.getFeeData();
    const isLegacyChain = chain === 'bsc';

    const gasParams = {};
    if (isLegacyChain) {
      gasParams.gasPrice = feeData.gasPrice || 0n;
    } else {
      gasParams.maxFeePerGas = feeData.maxFeePerGas || 0n;
      gasParams.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas || 0n;
    }

    const swapTx = {
      to: swapResult.transaction.to,
      data: swapResult.transaction.data,
      value: ethers.toBigInt(swapResult.transaction.value || '0'),
      chainId: chainConfig.chainId,
      nonce,
      gasLimit: swapResult.transaction.gasLimit ? ethers.toBigInt(swapResult.transaction.gasLimit) : 300000n,
      ...gasParams,
    };

    const signedSwap = await signer.signTransaction(swapTx);
    const txResponse = await broadcastProvider.broadcastTransaction(signedSwap);
    const receipt = await txResponse.wait(1);

    if (receipt.status !== 1) {
      throw new Error('EVM buy transaction reverted');
    }

    const nativePriceUsd = getPriceForChain(chain)?.usd || 0;
    const amountInFloat = parseFloat(amountIn);
    const amountInWei = ethers.parseEther(amountIn.toString()).toString();

    return {
      txHash: txResponse.hash,
      dexId: order.dexId || swapResult.quote?.dexName || null,
      amountIn: amountInWei,
      amountOut: swapResult.quote?.amountOut?.toString() || null,
      amountInUsd: amountInFloat * nativePriceUsd,
      feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
      feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
      volumeNative: amountIn,
    };
  } else {
    // ===== EVM SELL =====
    const percent = parseFloat(order.amountIn);
    const tokenBalance = await evmTrading.getTokenBalance(chain, order.tokenAddress, wallet.address);

    if (!tokenBalance || BigInt(tokenBalance.balance) === 0n) {
      throw new Error('No token balance to sell');
    }

    const balanceWei = BigInt(tokenBalance.balance);
    const amountToSellWei = (balanceWei * BigInt(Math.floor(percent * 100))) / 10000n;
    const amountToSellFormatted = ethers.formatUnits(amountToSellWei, tokenBalance.decimals);

    const dexName = mapDexScreenerToDexName(chain, order.dexId, order.dexVersion);

    const sellResult = await evmTrading.buildSellTransaction({
      chain,
      walletAddress: wallet.address,
      tokenAddress: order.tokenAddress,
      amountIn: amountToSellFormatted,
      tokenDecimals: tokenBalance.decimals,
      slippage: order.slippage || 5,
      dexName,
      quoteToken: order.quoteToken || null,
      pairAddress: order.pairAddress || null,
    });

    const routerAddress = sellResult.quote.router;
    let currentNonce = await provider.getTransactionCount(wallet.address, 'pending');
    const feeData = await provider.getFeeData();
    const isLegacyChain = chain === 'bsc';

    const gasParams = {};
    if (isLegacyChain) {
      gasParams.gasPrice = feeData.gasPrice || 0n;
    } else {
      gasParams.maxFeePerGas = feeData.maxFeePerGas || 0n;
      gasParams.maxPriorityFeePerGas = feeData.maxPriorityFeePerGas || 0n;
    }

    // Handle approvals
    const approvalGasMultiplier = 150n;
    const approveTx = sellResult.transactions.find(t => t.type === 'approve');
    const permit2ApproveTx = sellResult.transactions.find(t => t.type === 'permit2-approve');

    const approvalGasParams = {};
    if (isLegacyChain) {
      approvalGasParams.gasPrice = ((feeData.gasPrice || 0n) * approvalGasMultiplier) / 100n;
    } else {
      approvalGasParams.maxFeePerGas = ((feeData.maxFeePerGas || 0n) * approvalGasMultiplier) / 100n;
      approvalGasParams.maxPriorityFeePerGas = ((feeData.maxPriorityFeePerGas || 0n) * approvalGasMultiplier) / 100n;
    }

    if (approveTx) {
      const signedApprove = await signer.signTransaction({
        to: approveTx.transaction.to,
        data: approveTx.transaction.data,
        value: 0n,
        chainId: chainConfig.chainId,
        nonce: currentNonce,
        gasLimit: 100000n,
        ...approvalGasParams,
      });
      const approveTxResponse = await broadcastProvider.broadcastTransaction(signedApprove);
      const approveReceipt = await approveTxResponse.wait(1);
      if (approveReceipt.status !== 1) throw new Error('ERC20 approval failed');
      currentNonce++;
    }

    if (permit2ApproveTx) {
      const signedP2 = await signer.signTransaction({
        to: permit2ApproveTx.transaction.to,
        data: permit2ApproveTx.transaction.data,
        value: 0n,
        chainId: chainConfig.chainId,
        nonce: currentNonce,
        gasLimit: 80000n,
        ...approvalGasParams,
      });
      const p2TxResponse = await broadcastProvider.broadcastTransaction(signedP2);
      const p2Receipt = await p2TxResponse.wait(1);
      if (p2Receipt.status !== 1) throw new Error('Permit2 approval failed');
      currentNonce++;
    }

    // Refresh nonce after approvals
    if (approveTx || permit2ApproveTx) {
      currentNonce = await provider.getTransactionCount(wallet.address, 'pending');
    }

    // Send swap
    const swapTxData = sellResult.transactions.find(t => t.type === 'swap');

    let swapGasLimit = 350000n;
    try {
      const gasEstimate = await provider.estimateGas({
        to: routerAddress,
        data: swapTxData.transaction.data,
        value: 0n,
        from: wallet.address,
      });
      swapGasLimit = gasEstimate * 120n / 100n;
    } catch (e) {
      // Use default
    }

    const swapTx = {
      to: routerAddress,
      data: swapTxData.transaction.data,
      value: 0n,
      chainId: chainConfig.chainId,
      nonce: currentNonce,
      gasLimit: swapGasLimit,
      ...gasParams,
    };

    const signedSwap = await signer.signTransaction(swapTx);
    const txResponse = await broadcastProvider.broadcastTransaction(signedSwap);
    const receipt = await txResponse.wait(1);

    if (receipt.status !== 1) {
      throw new Error('EVM sell transaction reverted');
    }

    // Calculate fee on output
    const user = await User.findById(userId);
    const feePercent = user.getFeePercent();
    const isExempt = user.isFeeExempt();

    const nativePriceUsd = getPriceForChain(chain)?.usd || 0;
    const estimatedOutput = sellResult.quote?.expectedOutFormatted
      ? parseFloat(sellResult.quote.expectedOutFormatted) : 0;
    const feeAmount = isExempt ? 0 : estimatedOutput * feePercent;

    return {
      txHash: txResponse.hash,
      dexId: order.dexId || sellResult.quote?.dex || null,
      amountIn: amountToSellWei.toString(),
      amountOut: sellResult.quote?.expectedOut?.toString() || null,
      amountInUsd: 0,
      feeAmount,
      feeAmountUsd: feeAmount * nativePriceUsd,
      volumeNative: estimatedOutput.toString(),
    };
  }
}

// ============ SOLANA ORDER EXECUTION ============
async function executeSolanaOrder(order, wallet, privateKey, isBuy) {
  const chain = 'solana';
  const userId = order.userId;
  const { Keypair, VersionedTransaction } = require('@solana/web3.js');
  const bs58 = require('bs58');

  // Build keypair
  let keypair;
  try {
    if (privateKey.length === 88 || privateKey.length === 87) {
      keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
    } else if (privateKey.startsWith('[') || Array.isArray(privateKey)) {
      const secretKey = typeof privateKey === 'string' ? JSON.parse(privateKey) : privateKey;
      keypair = Keypair.fromSecretKey(Uint8Array.from(secretKey));
    } else {
      keypair = Keypair.fromSecretKey(bs58.decode(privateKey));
    }
  } catch (keyError) {
    throw new Error('Invalid Solana private key format');
  }

  if (isBuy) {
    // ===== SOLANA BUY =====
    const amountIn = order.amountIn;
    const feeInfo = await calculateTradeFee(userId, chain, amountIn);

    const swapResult = await solanaTrading.buildBuyTx({
      walletAddress: wallet.address,
      tokenAddress: order.tokenAddress,
      amountIn: feeInfo.amountAfterFee.toString(),
      slippage: order.slippage || 10,
      priorityFee: null,
      dexId: order.dexId,
      labels: order.labels,
    });

    if (!swapResult.success) {
      throw new Error(swapResult.error || 'Failed to build Solana buy tx');
    }

    const txBuffer = Buffer.from(swapResult.transaction.serializedTransaction, 'base64');
    const transaction = VersionedTransaction.deserialize(txBuffer);
    transaction.sign([keypair]);
    const signedTx = Buffer.from(transaction.serialize()).toString('base64');

    const broadcastResult = await solanaTrading.broadcastTx(signedTx, {
      lastValidBlockHeight: swapResult.transaction.lastValidBlockHeight,
      skipPreflight: false,
    });

    if (!broadcastResult.success) {
      throw new Error(broadcastResult.error || 'Failed to broadcast Solana buy tx');
    }

    const nativePriceUsd = getPriceForChain(chain)?.usd || 0;
    const amountInFloat = parseFloat(amountIn);
    const actualAmountIn = swapResult.quote?.amountInLamports || (amountInFloat * 1e9).toString();

    return {
      txHash: broadcastResult.signature,
      dexId: order.dexId || swapResult.quote?.pool || 'pumpportal',
      amountIn: actualAmountIn,
      amountOut: null,
      amountInUsd: amountInFloat * nativePriceUsd,
      feeAmount: feeInfo.isExempt ? 0 : feeInfo.feeAmount,
      feeAmountUsd: feeInfo.isExempt ? 0 : feeInfo.feeAmount * nativePriceUsd,
      volumeNative: amountIn,
    };
  } else {
    // ===== SOLANA SELL =====
    const percent = parseFloat(order.amountIn);

    const tokenBalance = await solanaTrading.getTokenBalance(wallet.address, order.tokenAddress);
    if (!tokenBalance || tokenBalance.balance === '0') {
      throw new Error('No token balance to sell');
    }

    const balanceSmallest = BigInt(tokenBalance.balance);
    const amountToSellSmallest = (balanceSmallest * BigInt(Math.floor(percent * 100))) / 10000n;
    const amountToSellFormatted = (Number(amountToSellSmallest) / Math.pow(10, tokenBalance.decimals)).toString();

    const sellResult = await solanaTrading.buildSellTx({
      walletAddress: wallet.address,
      tokenAddress: order.tokenAddress,
      amountIn: amountToSellFormatted,
      slippage: order.slippage || 10,
      decimals: tokenBalance.decimals,
      priorityFee: null,
      dexId: order.dexId,
      labels: order.labels,
      sellPercentage: percent.toString(),
    });

    if (!sellResult.success) {
      throw new Error(sellResult.error || 'Failed to build Solana sell tx');
    }

    const txBuffer = Buffer.from(sellResult.transaction.serializedTransaction, 'base64');
    const transaction = VersionedTransaction.deserialize(txBuffer);
    transaction.sign([keypair]);
    const signedTx = Buffer.from(transaction.serialize()).toString('base64');

    const broadcastResult = await solanaTrading.broadcastTx(signedTx, {
      lastValidBlockHeight: sellResult.transaction.lastValidBlockHeight,
      skipPreflight: false,
    });

    if (!broadcastResult.success) {
      throw new Error(broadcastResult.error || 'Failed to broadcast Solana sell tx');
    }

    // Calculate fee on output
    const user = await User.findById(userId);
    const feePercent = user.getFeePercent();
    const isExempt = user.isFeeExempt();
    const nativePriceUsd = getPriceForChain(chain)?.usd || 0;

    // Estimate SOL output (we don't have exact amounts without parsing)
    const feeAmount = 0; // Will be imprecise — no swap amounts available immediately

    return {
      txHash: broadcastResult.signature,
      dexId: order.dexId || sellResult.quote?.pool || 'pumpportal',
      amountIn: amountToSellSmallest.toString(),
      amountOut: null,
      amountInUsd: 0,
      feeAmount: isExempt ? 0 : feeAmount,
      feeAmountUsd: 0,
      volumeNative: '0',
    };
  }
}

// ============ STARTUP ============
async function start() {
  console.log('[OrderEngine] Starting...');

  // Connect to MongoDB
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('[OrderEngine] MongoDB connected');
  } catch (err) {
    console.error('[OrderEngine] MongoDB connection failed:', err.message);
    process.exit(1);
  }

  // Start price cache
  startPriceCacheCron();
  console.log('[OrderEngine] Price cache cron started');

  // Start polling
  pollTimer = setInterval(pollOrders, POLL_INTERVAL);
  console.log(`[OrderEngine] Polling every ${POLL_INTERVAL / 1000}s`);

  // Signal PM2 ready
  if (process.send) {
    process.send('ready');
  }
}

// ============ GRACEFUL SHUTDOWN ============
async function shutdown(signal) {
  console.log(`[OrderEngine] ${signal} received — shutting down...`);

  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  // Wait for current execution to finish (up to 30s)
  const deadline = Date.now() + 25000;
  while (isRunning && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
  }

  try {
    await mongoose.disconnect();
    console.log('[OrderEngine] MongoDB disconnected');
  } catch (e) {
    // ignore
  }

  console.log('[OrderEngine] Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
