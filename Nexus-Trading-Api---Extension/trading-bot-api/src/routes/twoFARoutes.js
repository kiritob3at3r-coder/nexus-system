const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const twoFAController = require('../controllers/twoFAController');
const { authMiddleware, decryptSecurePassword } = require('../middleware/auth');

// Strict rate limiter for sensitive 2FA mutations (setup/verify/disable)
const twoFAMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per window
  message: { error: 'Too many 2FA attempts, please try again later', code: 'AUTH_RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false
});

// ============ 2FA ENDPOINTS ============

// Setup 2FA - Generate QR code and secret
// POST /2fa/setup
router.post('/setup', twoFAMutationLimiter, authMiddleware, twoFAController.setup2FA);

// Verify 2FA code and ENABLE (called after QR scan in Settings)
// POST /2fa/verify
router.post('/verify', twoFAMutationLimiter, authMiddleware, twoFAController.verify2FA);

// Verify code during LOGIN
// POST /2fa/code
router.post('/code', twoFAMutationLimiter, authMiddleware, twoFAController.verifyCode);

// Disable 2FA (requires password)
// POST /2fa/disable
router.post('/disable', twoFAMutationLimiter, authMiddleware, decryptSecurePassword(['password']), twoFAController.disable2FA);

// Get 2FA status (read-only, uses general rate limiter from server.js)
// GET /2fa/status
router.get('/status', authMiddleware, twoFAController.get2FAStatus);

module.exports = router;