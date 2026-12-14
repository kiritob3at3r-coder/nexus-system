const { UserHolding, Wallet } = require('../models');
const evmTrading = require('../scripts/evm');
const solanaTrading = require('../scripts/solana');
const logger = require('../utils/logger');

// ============ GET PORTFOLIO (with pagination and balance refresh) ============
const getPortfolio = async (req, res) => {
  try {
    const userId = req.user.id;
    const {
      chain,
      walletId,
      page = 1,
      limit = 10,
      includeInactive = false
    } = req.query;

    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    // Build query
    const query = { userId };

    if (chain) {
      query.chain = chain;
    }

    if (walletId) {
      query.walletId = walletId;
    }

    if (!includeInactive || includeInactive === 'false') {
      query.isActive = true;
    }

    query.isHidden = false;

    // Get total count
    const total = await UserHolding.countDocuments(query);

    // Get holdings for current page
    const holdings = await UserHolding.find(query)
      .sort({ balanceUpdatedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Get wallet for this user to refresh balances
    let wallet = null;
    if (walletId) {
      wallet = await Wallet.findOne({ _id: walletId, userId });
    }

    // Refresh balances for returned holdings
    const refreshedHoldings = await Promise.all(
      holdings.map(async (holding) => {
        try {
          // Get wallet if not already fetched
          const holdingWallet = wallet || await Wallet.findOne({ _id: holding.walletId, userId });
          if (!holdingWallet) return holding;

          // Fetch fresh balance from chain (use appropriate script for chain type)
          let balance;
          if (holding.chain === 'solana') {
            const solBalance = await solanaTrading.getTokenBalance(
              holdingWallet.address,
              holding.tokenAddress
            );
            if (solBalance) {
              balance = {
                balance: solBalance.balance,
                balanceFormatted: solBalance.uiAmount
              };
            }
          } else {
            balance = await evmTrading.getTokenBalance(
              holding.chain,
              holding.tokenAddress,
              holdingWallet.address
            );
          }

          if (balance) {
            // Update in database
            await UserHolding.updateOne(
              { _id: holding._id },
              {
                balance: balance.balance,
                balanceFormatted: balance.balanceFormatted,
                balanceUpdatedAt: new Date(),
                isActive: parseFloat(balance.balanceFormatted) > 0
              }
            );

            return {
              ...holding,
              balance: balance.balance,
              balanceFormatted: balance.balanceFormatted,
              balanceUpdatedAt: new Date(),
              isActive: parseFloat(balance.balanceFormatted) > 0
            };
          }
        } catch (error) {
          logger.error('Error refreshing balance for token', { tokenSymbol: holding.tokenSymbol, error: error.message });
        }
        return holding;
      })
    );

    // Filter out zero balances if not including inactive
    const filteredHoldings = includeInactive === 'true'
      ? refreshedHoldings
      : refreshedHoldings.filter(h => parseFloat(h.balanceFormatted) > 0);

    res.status(200).json({
      success: true,
      holdings: filteredHoldings,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
        hasMore: skip + filteredHoldings.length < total
      }
    });

  } catch (error) {
    logger.error('Get portfolio error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get portfolio',
      error: error.message
    });
  }
};

// ============ SEARCH PORTFOLIO ============
const searchPortfolio = async (req, res) => {
  try {
    const userId = req.user.id;
    const { q, chain, walletId, limit = 20 } = req.query;

    if (!q || q.length < 2) {
      return res.status(400).json({
        success: false,
        message: 'Search query must be at least 2 characters'
      });
    }

    // Escape regex special characters to prevent regex injection
    const searchQuery = q.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const limitNum = Math.min(parseInt(limit, 10), 50);

    // Build query
    const query = {
      userId,
      isHidden: false,
      $or: [
        { tokenSymbol: { $regex: searchQuery, $options: 'i' } },
        { tokenName: { $regex: searchQuery, $options: 'i' } },
        { tokenAddress: { $regex: searchQuery, $options: 'i' } }
      ]
    };

    if (chain) {
      query.chain = chain;
    }

    if (walletId) {
      query.walletId = walletId;
    }

    const holdings = await UserHolding.find(query)
      .sort({ isActive: -1, balanceUpdatedAt: -1 })
      .limit(limitNum)
      .lean();

    res.status(200).json({
      success: true,
      holdings,
      count: holdings.length
    });

  } catch (error) {
    logger.error('Search portfolio error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to search portfolio',
      error: error.message
    });
  }
};

// ============ GET SINGLE HOLDING WITH FRESH BALANCE ============
const getHolding = async (req, res) => {
  try {
    const userId = req.user.id;
    const { holdingId } = req.params;

    const holding = await UserHolding.findOne({ _id: holdingId, userId });

    if (!holding) {
      return res.status(404).json({
        success: false,
        message: 'Holding not found'
      });
    }

    // Get wallet to refresh balance
    const wallet = await Wallet.findOne({ _id: holding.walletId, userId });
    if (wallet) {
      try {
        // Use appropriate script for chain type
        let balance;
        if (holding.chain === 'solana') {
          const solBalance = await solanaTrading.getTokenBalance(
            wallet.address,
            holding.tokenAddress
          );
          if (solBalance) {
            balance = {
              balance: solBalance.balance,
              balanceFormatted: solBalance.uiAmount
            };
          }
        } else {
          balance = await evmTrading.getTokenBalance(
            holding.chain,
            holding.tokenAddress,
            wallet.address
          );
        }

        if (balance) {
          holding.balance = balance.balance;
          holding.balanceFormatted = balance.balanceFormatted;
          holding.balanceUpdatedAt = new Date();
          holding.isActive = parseFloat(balance.balanceFormatted) > 0;
          await holding.save();
        }
      } catch (error) {
        logger.error('Error refreshing balance', { error: error.message });
      }
    }

    res.status(200).json({
      success: true,
      holding
    });

  } catch (error) {
    logger.error('Get holding error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get holding',
      error: error.message
    });
  }
};

// ============ HIDE/UNHIDE HOLDING ============
const toggleHideHolding = async (req, res) => {
  try {
    const userId = req.user.id;
    const { holdingId } = req.params;
    const { hide } = req.body;

    const holding = await UserHolding.findOneAndUpdate(
      { _id: holdingId, userId },
      { isHidden: hide !== false },
      { new: true }
    );

    if (!holding) {
      return res.status(404).json({
        success: false,
        message: 'Holding not found'
      });
    }

    res.status(200).json({
      success: true,
      holding,
      message: holding.isHidden ? 'Token hidden from portfolio' : 'Token visible in portfolio'
    });

  } catch (error) {
    logger.error('Toggle hide holding error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update holding',
      error: error.message
    });
  }
};

// ============ DELETE HOLDING ============
const deleteHolding = async (req, res) => {
  try {
    const userId = req.user.id;
    const { holdingId } = req.params;

    const holding = await UserHolding.findOneAndDelete({ _id: holdingId, userId });

    if (!holding) {
      return res.status(404).json({
        success: false,
        message: 'Holding not found'
      });
    }

    logger.info('Holding deleted', {
      holdingId,
      tokenSymbol: holding.tokenSymbol,
      tokenAddress: holding.tokenAddress,
      chain: holding.chain
    });

    res.status(200).json({
      success: true,
      message: `${holding.tokenSymbol || 'Token'} removed from portfolio`
    });

  } catch (error) {
    logger.error('Delete holding error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete holding',
      error: error.message
    });
  }
};

// ============ GET PORTFOLIO SUMMARY ============
const getPortfolioSummary = async (req, res) => {
  try {
    const userId = req.user.id;
    const { chain, walletId } = req.query;

    const query = { userId, isActive: true, isHidden: false };
    if (chain) query.chain = chain;
    if (walletId) query.walletId = walletId;

    const holdings = await UserHolding.find(query).lean();

    // Count by chain
    const chainCounts = {};
    holdings.forEach(h => {
      chainCounts[h.chain] = (chainCounts[h.chain] || 0) + 1;
    });

    res.status(200).json({
      success: true,
      summary: {
        totalHoldings: holdings.length,
        byChain: chainCounts
      }
    });

  } catch (error) {
    logger.error('Get portfolio summary error', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get portfolio summary',
      error: error.message
    });
  }
};

module.exports = {
  getPortfolio,
  searchPortfolio,
  getHolding,
  toggleHideHolding,
  deleteHolding,
  getPortfolioSummary
};
