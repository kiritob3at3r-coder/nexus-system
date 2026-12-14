const express = require('express');
const router = express.Router();
const { authMiddleware } = require('../middleware/auth');
const User = require('../models/User');
const {
  getUserFeeInfo,
  setUserFeeExemption,
  setUserCustomFee,
  getGlobalFeeStats
} = require('../services/feeService');
const { getAllPrices, getCacheStatus } = require('../services/priceCacheService');
const { getAllChainsConfig, getFeeConfig } = require('../services/chainConfigService');
const redisService = require('../services/redisService');
const jobQueueService = require('../services/jobQueueService');
const rpcLoadBalancer = require('../services/rpcLoadBalancer');
const cacheService = require('../services/cacheService');
const logger = require('../utils/logger');

// ============ ADMIN MIDDLEWARE ============
const adminMiddleware = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    
    // Fetch full user to check role
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }
    
    if (user.role !== 'admin' && user.role !== 'superadmin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }
    
    req.adminUser = user;
    next();
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// ============ SUPERADMIN MIDDLEWARE ============
const superadminMiddleware = async (req, res, next) => {
  if (req.adminUser?.role !== 'superadmin') {
    return res.status(403).json({ success: false, message: 'Superadmin access required' });
  }
  next();
};

// ============ GET SYSTEM STATUS ============
router.get('/status', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const feeConfig = getFeeConfig();
    const chainsConfig = getAllChainsConfig();
    const priceCache = getCacheStatus();
    const prices = getAllPrices();
    
    res.status(200).json({
      success: true,
      system: {
        feeConfig,
        chains: chainsConfig,
        priceCache,
        currentPrices: prices,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ GET GLOBAL FEE STATS ============
router.get('/fee-stats', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const stats = await getGlobalFeeStats();
    res.status(200).json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ GET USER FEE INFO ============
router.get('/user/:userId/fee', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;

    // Get user data
    const user = await User.findById(userId)
      .select('email username role trading createdAt lastLogin')
      .lean();

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Get fee info
    const feeInfo = await getUserFeeInfo(userId);

    // Return combined user object for frontend
    res.status(200).json({
      success: true,
      user: {
        _id: user._id,
        email: user.email,
        username: user.username,
        role: user.role || 'user',
        feeExempt: feeInfo.isExempt,
        feeExemptReason: feeInfo.exemptReason,
        feeExemptUntil: feeInfo.exemptUntil,
        customFeePercent: user.trading?.customFeePercent,
        totalTrades: feeInfo.stats.totalTrades,
        totalVolume: feeInfo.stats.totalVolume,
        totalFeesPaid: feeInfo.stats.totalFeesPaid,
        feePercent: feeInfo.feePercent,
        feePercentDisplay: feeInfo.feePercentDisplay,
        createdAt: user.createdAt,
        lastLogin: user.lastLogin,
      },
      feeInfo
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ SET USER FEE EXEMPTION ============
router.post('/user/:userId/fee-exempt', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    const { exempt, reason, expiresAt } = req.body;

    const result = await setUserFeeExemption(
      userId,
      exempt,
      reason,
      expiresAt ? new Date(expiresAt) : null
    );

    // Audit log for fee exemption change
    logger.admin('fee_exemption_change', {
      adminId: req.adminUser._id,
      adminEmail: req.adminUser.email,
      targetUserId: userId,
      changes: { exempt, reason, expiresAt },
      ip: req.ip
    });

    res.status(200).json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ SET USER CUSTOM FEE ============
router.post('/user/:userId/custom-fee', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    const { feePercent } = req.body; // null to reset to default

    const result = await setUserCustomFee(userId, feePercent);

    // Audit log for custom fee change
    logger.admin('custom_fee_change', {
      adminId: req.adminUser._id,
      adminEmail: req.adminUser.email,
      targetUserId: userId,
      changes: { feePercent },
      ip: req.ip
    });

    res.status(200).json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ LIST EXEMPT USERS ============
router.get('/exempt-users', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const exemptUsers = await User.find({ 'trading.feeExempt': true })
      .select('email username trading.feeExempt trading.feeExemptReason trading.feeExemptUntil trading.customFeePercent')
      .lean();
    
    res.status(200).json({ 
      success: true, 
      count: exemptUsers.length,
      users: exemptUsers 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Helper to escape regex special characters to prevent NoSQL injection
const escapeRegex = (str) => {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

// ============ SEARCH USERS ============
router.get('/users/search', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { q, email, username, limit = 20 } = req.query;

    let query = {};

    // Support generic 'q' parameter that searches both email and username
    if (q) {
      const escapedQ = escapeRegex(String(q));
      const searchRegex = new RegExp(escapedQ, 'i');
      query = {
        $or: [
          { email: searchRegex },
          { username: searchRegex }
        ]
      };
    } else {
      // Legacy support for specific email/username params
      if (email) query.email = new RegExp(escapeRegex(String(email)), 'i');
      if (username) query.username = new RegExp(escapeRegex(String(username)), 'i');
    }

    const users = await User.find(query)
      .select('email username role trading createdAt lastLogin')
      .limit(parseInt(limit))
      .lean();

    // Format users for frontend
    const formattedUsers = users.map(u => ({
      _id: u._id,
      email: u.email,
      username: u.username,
      role: u.role || 'user',
      feeExempt: u.trading?.feeExempt || false,
      customFeePercent: u.trading?.customFeePercent,
      totalTrades: u.trading?.totalTrades || 0,
      createdAt: u.createdAt,
      lastLogin: u.lastLogin,
    }));

    res.status(200).json({ success: true, users: formattedUsers });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ SET USER ROLE (SUPERADMIN ONLY) ============
router.post('/user/:userId/role', authMiddleware, adminMiddleware, superadminMiddleware, async (req, res) => {
  try {
    const { userId } = req.params;
    const { role } = req.body;
    
    if (!['user', 'admin'].includes(role)) {
      return res.status(400).json({ 
        success: false, 
        message: 'Invalid role. Use: user, admin' 
      });
    }
    
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    const oldRole = user.role;
    user.role = role;
    await user.save();

    // Audit log for role change
    logger.admin('role_change', {
      adminId: req.adminUser._id,
      adminEmail: req.adminUser.email,
      targetUserId: userId,
      changes: { from: oldRole, to: role },
      ip: req.ip
    });

    res.status(200).json({
      success: true,
      userId,
      newRole: role,
      message: `User role updated to ${role}`
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ LIST ADMINS ============
router.get('/admins', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } })
      .select('email username role createdAt lastLogin')
      .lean();
    
    res.status(200).json({ 
      success: true, 
      count: admins.length,
      admins 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ MAKE FIRST ADMIN (ONE-TIME SETUP) ============
// This endpoint can only be used when there are NO admins in the system
router.post('/setup-first-admin', authMiddleware, async (req, res) => {
  try {
    // Check if any admin exists
    const existingAdmin = await User.findOne({ role: { $in: ['admin', 'superadmin'] } });

    if (existingAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Admin already exists. Use /admin/user/:id/role to promote users.'
      });
    }

    // Make current user superadmin
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    user.role = 'superadmin';
    await user.save();

    console.log(`🎉 First superadmin created: ${user.email}`);

    res.status(200).json({
      success: true,
      message: 'You are now superadmin!',
      user: {
        id: user._id,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ GET SCALING STATUS ============
// Monitor Redis, job queues, RPC load balancer, and cache health
router.get('/scaling-status', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    // Redis status
    const redisStatus = redisService.getStatus();
    const redisPing = await redisService.ping();

    // Job queue stats
    const queueStats = await jobQueueService.getAllQueueStats();

    // RPC load balancer status
    const rpcStatus = rpcLoadBalancer.getStatus();

    // Cache stats
    const cacheStats = await cacheService.getStats();

    res.status(200).json({
      success: true,
      scaling: {
        mode: redisStatus.connected ? 'cluster' : 'single-instance',
        redis: {
          ...redisStatus,
          ping: redisPing,
        },
        jobQueues: {
          available: jobQueueService.isAvailable(),
          queues: queueStats,
        },
        rpcLoadBalancer: rpcStatus,
        cache: cacheStats,
        uptime: process.uptime(),
        memory: process.memoryUsage(),
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ RESET RPC ENDPOINTS ============
// Force reset cooldown for RPC endpoints on a chain
router.post('/reset-rpc/:chain', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { chain } = req.params;
    rpcLoadBalancer.resetChain(chain);

    logger.admin('rpc_reset', {
      adminId: req.adminUser._id,
      adminEmail: req.adminUser.email,
      changes: { chain },
      ip: req.ip
    });

    res.status(200).json({
      success: true,
      message: `RPC endpoints reset for ${chain}`,
      status: rpcLoadBalancer.getStatus()[chain] || {}
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ============ CHECK RPC HEALTH ============
// Run health check on all RPC endpoints for a chain
router.get('/rpc-health/:chain', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { chain } = req.params;
    const health = await rpcLoadBalancer.checkHealth(chain);

    res.status(200).json({
      success: true,
      chain,
      health
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
