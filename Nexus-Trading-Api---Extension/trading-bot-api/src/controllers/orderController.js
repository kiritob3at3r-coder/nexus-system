const Order = require('../models/Order');
const { Wallet } = require('../models');
const { isChainEnabled, isEvmChain, isSolanaChain } = require('../services/chainConfigService');
const { getPriceForChain } = require('../services/priceCacheService');
const logger = require('../utils/logger');

const NATIVE_SYMBOLS = {
  ethereum: 'ETH', base: 'ETH', arbitrum: 'ETH',
  polygon: 'MATIC', avalanche: 'AVAX', bsc: 'BNB', solana: 'SOL',
};

// Chains where orders are enabled (need local node). Easy to extend later.
const ORDER_ENABLED_CHAINS = ['ethereum'];

// Derive triggerComparison from order type
function getTriggerComparison(type) {
  switch (type) {
    case 'limit_buy':
    case 'stop_loss':
      return 'lte';
    case 'limit_sell':
      return 'gte';
    default:
      return null;
  }
}

// ============ CREATE ORDER ============
const createOrder = async (req, res) => {
  try {
    const userId = req.user.id;

    const {
      walletId,
      type,
      chain,
      tokenAddress,
      tokenSymbol,
      tokenName,
      tokenDecimals,
      pairAddress,
      dexId,
      dexVersion,
      quoteToken,
      labels,
      triggerMarketCap,
      currentMarketCap,
      currentPrice,       // Current token price USD (for estimation)
      tokenBalance,       // User's token balance (for sell estimation)
      amountIn,
      slippage,
      trailingPercent,    // Auto-trail percentage (0 = off)
      password,
      expiresAt,
    } = req.body;

    // Validation (password is now optional if wallet is authorized)
    if (!walletId || !type || !chain || !tokenAddress || !tokenSymbol || !triggerMarketCap || !amountIn) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields: walletId, type, chain, tokenAddress, tokenSymbol, triggerMarketCap, amountIn',
      });
    }

    const validTypes = ['limit_buy', 'limit_sell', 'stop_loss'];
    if (!validTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: `Invalid order type. Must be one of: ${validTypes.join(', ')}`,
      });
    }

    if (!ORDER_ENABLED_CHAINS.includes(chain)) {
      return res.status(400).json({
        success: false,
        message: `Orders are currently only available on: ${ORDER_ENABLED_CHAINS.join(', ')}`,
      });
    }

    if (!isChainEnabled(chain)) {
      return res.status(400).json({
        success: false,
        message: `Chain ${chain} is not enabled`,
      });
    }

    if (parseFloat(triggerMarketCap) <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Target market cap must be greater than 0',
      });
    }

    // For sell orders, amountIn is a percentage (1-100)
    if (type === 'limit_sell' || type === 'stop_loss') {
      const pct = parseFloat(amountIn);
      if (isNaN(pct) || pct <= 0 || pct > 100) {
        return res.status(400).json({
          success: false,
          message: 'For sell orders, amountIn must be a percentage between 1 and 100',
        });
      }
    }

    // For buy orders, amountIn is native token amount
    if (type === 'limit_buy') {
      const amt = parseFloat(amountIn);
      if (isNaN(amt) || amt <= 0) {
        return res.status(400).json({
          success: false,
          message: 'For buy orders, amountIn must be a positive number',
        });
      }
    }

    // Verify wallet ownership
    const wallet = await Wallet.findOne({ _id: walletId, userId });
    if (!wallet) {
      return res.status(404).json({
        success: false,
        message: 'Wallet not found',
      });
    }

    // Verify wallet type matches chain
    const evmChain = isEvmChain(chain);
    if (evmChain && wallet.type !== 'EVM') {
      return res.status(400).json({
        success: false,
        message: 'EVM chain requires EVM wallet',
      });
    }
    if (isSolanaChain(chain) && wallet.type !== 'SOLANA') {
      return res.status(400).json({
        success: false,
        message: 'Solana chain requires Solana wallet',
      });
    }

    // Resolve encrypted password: either from request body or wallet.orderAuth
    let encryptedPassword;
    if (password) {
      // Password provided — verify it can decrypt the wallet's private key
      const { decryptPrivateKey } = require('../utils/encryption');
      try {
        decryptPrivateKey(wallet.encryptedPrivateKey, password);
      } catch (decryptError) {
        return res.status(401).json({
          success: false,
          message: 'Wrong password',
        });
      }
      encryptedPassword = Order.encryptPassword(password);
    } else if (wallet.orderAuth && wallet.orderAuth.encrypted) {
      // Wallet is authorized — decrypt stored password and re-encrypt with fresh IV per order
      const storedPassword = Order.decryptPassword(wallet.orderAuth);
      encryptedPassword = Order.encryptPassword(storedPassword);
    } else {
      return res.status(400).json({
        success: false,
        message: 'Wallet not authorized for orders. Enter password or authorize wallet first.',
      });
    }

    // For sell orders, check that total committed sell % doesn't exceed 100
    const isSellOrder = ['limit_sell', 'stop_loss'].includes(type);
    if (isSellOrder) {
      const activeOrders = await Order.find({
        userId,
        walletId,
        tokenAddress,
        chain,
        type: { $in: ['limit_sell', 'stop_loss'] },
        status: { $in: ['active', 'executing'] },
      }).lean();

      const committedPercent = activeOrders.reduce((sum, o) => sum + parseFloat(o.amountIn || 0), 0);
      const newPercent = parseFloat(amountIn);

      if (committedPercent + newPercent > 100) {
        const available = Math.max(0, 100 - committedPercent);
        return res.status(400).json({
          success: false,
          message: `Total sell orders would exceed 100%. Already committed: ${committedPercent.toFixed(1)}%, available: ${available.toFixed(1)}%`,
        });
      }
    }

    const triggerComparison = getTriggerComparison(type);

    // Compute estimated output for display
    let estimatedOutput = null;
    const nativeSym = NATIVE_SYMBOLS[chain] || 'ETH';
    const nativePriceUsd = getPriceForChain(chain)?.usd || 0;
    const mcapNow = currentMarketCap ? parseFloat(currentMarketCap) : 0;
    const priceNow = currentPrice ? parseFloat(currentPrice) : 0;
    const targetMcap = parseFloat(triggerMarketCap);

    if (mcapNow > 0 && priceNow > 0 && targetMcap > 0) {
      const priceAtTarget = priceNow * (targetMcap / mcapNow);

      if (isSellOrder && tokenBalance) {
        // Sell: estimate native + USD from selling X% of balance at target mcap
        const bal = parseFloat(tokenBalance);
        const pct = parseFloat(amountIn);
        if (bal > 0 && pct > 0) {
          const tokensToSell = bal * (pct / 100);
          const usdOut = tokensToSell * priceAtTarget;
          const nativeOut = nativePriceUsd > 0 ? usdOut / nativePriceUsd : 0;
          estimatedOutput = {
            nativeAmount: parseFloat(nativeOut.toFixed(6)),
            nativeSymbol: nativeSym,
            usdAmount: parseFloat(usdOut.toFixed(2)),
            tokensAmount: parseFloat(tokensToSell.toFixed(4)),
          };
        }
      } else if (type === 'limit_buy') {
        // Buy: estimate tokens received for amountIn native at target mcap
        const nativeIn = parseFloat(amountIn);
        if (nativeIn > 0) {
          const usdIn = nativeIn * nativePriceUsd;
          const tokensOut = priceAtTarget > 0 ? usdIn / priceAtTarget : 0;
          estimatedOutput = {
            nativeAmount: nativeIn,
            nativeSymbol: nativeSym,
            usdAmount: parseFloat(usdIn.toFixed(2)),
            tokensAmount: parseFloat(tokensOut.toFixed(4)),
          };
        }
      }
    }

    // Trailing setup
    const trailPct = trailingPercent != null ? Math.min(Math.max(parseFloat(trailingPercent) || 10, 0), 50) : 10;
    // For stop_loss, trailing is active from creation (trails from current mcap)
    const trailActive = type === 'stop_loss' && trailPct > 0;
    const trailPeak = trailActive && currentMarketCap ? parseFloat(currentMarketCap) : 0;

    const order = await Order.create({
      userId,
      walletId,
      type,
      chain,
      tokenAddress,
      tokenSymbol,
      tokenName: tokenName || tokenSymbol,
      tokenDecimals: tokenDecimals || (isSolanaChain(chain) ? 9 : 18),
      pairAddress: pairAddress || null,
      dexId: dexId || null,
      dexVersion: dexVersion || null,
      quoteToken: quoteToken || null,
      labels: labels || [],
      triggerMarketCap: parseFloat(triggerMarketCap),
      currentMarketCap: currentMarketCap ? parseFloat(currentMarketCap) : null,
      triggerComparison,
      amountIn: amountIn.toString(),
      slippage: slippage || 1,
      trailingPercent: trailPct,
      trailingActive: trailActive,
      trailingPeakMcap: trailPeak,
      encryptedPassword,
      estimatedOutput,
      expiresAt: (() => {
        if (!expiresAt) return null;
        const d = new Date(expiresAt);
        // Must be a valid future date, no more than 90 days out
        if (isNaN(d.getTime()) || d <= new Date() || d > new Date(Date.now() + 90 * 24 * 60 * 60 * 1000)) return null;
        return d;
      })(),
    });

    logger.info('Order created', {
      orderId: order._id,
      type,
      chain,
      tokenSymbol,
      triggerMarketCap,
      triggerComparison,
    });

    return res.status(201).json({
      success: true,
      order,
    });
  } catch (error) {
    logger.error('Create order failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create order',
    });
  }
};

// ============ LIST ORDERS ============
const VALID_STATUSES = ['active', 'executing', 'filled', 'failed', 'cancelled', 'expired'];
const VALID_ORDER_TYPES = ['limit_buy', 'limit_sell', 'stop_loss'];

const listOrders = async (req, res) => {
  try {
    const userId = req.user.id;
    const { status, chain, type, tokenAddress, limit = 50, offset = 0 } = req.query;

    const filter = { userId };
    // Whitelist filter values to prevent NoSQL injection
    if (status && typeof status === 'string' && VALID_STATUSES.includes(status)) filter.status = status;
    if (chain && typeof chain === 'string' && ORDER_ENABLED_CHAINS.includes(chain)) filter.chain = chain;
    if (type && typeof type === 'string' && VALID_ORDER_TYPES.includes(type)) filter.type = type;
    if (tokenAddress && typeof tokenAddress === 'string' && /^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) filter.tokenAddress = tokenAddress;

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .select('-encryptedPassword')
        .sort({ createdAt: -1 })
        .skip(parseInt(offset))
        .limit(parseInt(limit))
        .lean(),
      Order.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      orders,
      total,
      limit: parseInt(limit),
      offset: parseInt(offset),
    });
  } catch (error) {
    logger.error('List orders failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to list orders',
    });
  }
};

// ============ GET SINGLE ORDER ============
const getOrder = async (req, res) => {
  try {
    const userId = req.user.id;
    const { orderId } = req.params;

    const order = await Order.findOne({ _id: orderId, userId })
      .select('-encryptedPassword')
      .lean();

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      });
    }

    return res.status(200).json({
      success: true,
      order,
    });
  } catch (error) {
    logger.error('Get order failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to get order',
    });
  }
};

// ============ UPDATE ORDER ============
const updateOrder = async (req, res) => {
  try {
    const userId = req.user.id;
    const { orderId } = req.params;
    const { triggerMarketCap, amountIn, slippage, expiresAt, password } = req.body;

    const order = await Order.findOne({ _id: orderId, userId });
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      });
    }

    if (order.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: 'Can only update active orders',
      });
    }

    if (triggerMarketCap !== undefined) {
      if (parseFloat(triggerMarketCap) <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Target market cap must be greater than 0',
        });
      }
      order.triggerMarketCap = parseFloat(triggerMarketCap);
    }

    if (amountIn !== undefined) {
      const amt = parseFloat(amountIn);
      if (isNaN(amt) || amt <= 0) {
        return res.status(400).json({ success: false, message: 'amountIn must be a positive number' });
      }
      // Sell orders: percentage must be 1-100
      if (['limit_sell', 'stop_loss'].includes(order.type) && (amt < 1 || amt > 100)) {
        return res.status(400).json({ success: false, message: 'Sell amountIn must be between 1 and 100 (percent)' });
      }
      order.amountIn = amountIn.toString();
    }

    if (slippage !== undefined) {
      const slip = parseFloat(slippage);
      if (isNaN(slip) || slip < 0.1 || slip > 50) {
        return res.status(400).json({ success: false, message: 'Slippage must be between 0.1 and 50' });
      }
      order.slippage = slip;
    }

    if (expiresAt !== undefined) {
      order.expiresAt = expiresAt ? new Date(expiresAt) : null;
    }

    // If password provided, re-encrypt it
    if (password) {
      order.encryptedPassword = Order.encryptPassword(password);
    }

    await order.save();

    logger.info('Order updated', { orderId: order._id });

    const result = order.toJSON();
    return res.status(200).json({
      success: true,
      order: result,
    });
  } catch (error) {
    logger.error('Update order failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update order',
    });
  }
};

// ============ CANCEL ORDER ============
const cancelOrder = async (req, res) => {
  try {
    const userId = req.user.id;
    const { orderId } = req.params;

    const order = await Order.findOneAndUpdate(
      { _id: orderId, userId, status: 'active' },
      { status: 'cancelled' },
      { new: true }
    ).select('-encryptedPassword');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Active order not found',
      });
    }

    logger.info('Order cancelled', { orderId: order._id });

    return res.status(200).json({
      success: true,
      order,
    });
  } catch (error) {
    logger.error('Cancel order failed', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to cancel order',
    });
  }
};

// ============ DELETE ORDER RECORD (history cleanup) ============
const deleteOrderRecord = async (req, res) => {
  try {
    const userId = req.user.id;
    const { orderId } = req.params;

    // Only allow deleting non-active orders (history records)
    const order = await Order.findOne({ _id: orderId, userId });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    if (order.status === 'active' || order.status === 'executing') {
      return res.status(400).json({ success: false, message: 'Cannot delete active/executing orders. Cancel first.' });
    }

    await Order.deleteOne({ _id: orderId, userId });
    logger.info('Order record deleted', { orderId });

    return res.status(200).json({ success: true });
  } catch (error) {
    logger.error('Delete order record failed', error);
    return res.status(500).json({ success: false, message: 'Failed to delete order record' });
  }
};

// ============ CANCEL SELL ORDERS FOR TOKEN (called after manual sells) ============
const cancelSellOrdersForToken = async (userId, walletId, chain, tokenAddress) => {
  try {
    const result = await Order.updateMany(
      {
        userId,
        walletId,
        chain,
        tokenAddress,
        type: { $in: ['limit_sell', 'stop_loss'] },
        status: 'active',
      },
      { $set: { status: 'cancelled', executionError: 'Token sold manually — order auto-cancelled' } }
    );
    if (result.modifiedCount > 0) {
      logger.info('Auto-cancelled sell orders after manual sell', {
        userId, chain, tokenAddress, cancelled: result.modifiedCount,
      });
    }
    return result.modifiedCount;
  } catch (err) {
    logger.error('Failed to auto-cancel sell orders', err);
    return 0;
  }
};

module.exports = {
  createOrder,
  listOrders,
  getOrder,
  updateOrder,
  cancelOrder,
  deleteOrderRecord,
  cancelSellOrdersForToken,
};
