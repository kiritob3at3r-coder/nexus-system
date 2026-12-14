const express = require('express');
const router = express.Router();
const walletController = require('../controllers/walletController');
const { authMiddleware, decryptSecurePassword } = require('../middleware/auth');
const { validateWalletInput } = require('../middleware/validation');
const rateLimit = require('express-rate-limit');

// Strict rate limiting for sensitive operations
const sensitiveDataLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 requests per hour per IP
  message: {
    success: false,
    error: 'Too many private key requests. Please try again later.',
    code: 'SENSITIVE_RATE_LIMITED'
  },
  standardHeaders: true,
  legacyHeaders: false
});

// ============ WALLET CRUD ENDPOINTS ============

// Verify wallet ownership (public endpoint - must be before :walletId routes)
router.post('/verify', walletController.verifyWallet);

// Add new wallet (import existing)
// Supports secure password encryption
router.post('/add', authMiddleware, decryptSecurePassword(['password']), validateWalletInput, walletController.addWallet);

// Generate new wallet
// Supports secure password encryption
router.post('/generate', authMiddleware, decryptSecurePassword(['masterPassword']), validateWalletInput, walletController.generateWallet);

// List all wallets for user
router.get('/list', authMiddleware, walletController.listWallets);

// Switch primary wallet
router.post('/switch', authMiddleware, walletController.switchWallet);

// Get specific wallet details
router.get('/:walletId', authMiddleware, walletController.getWallet);

// Get wallet private key (POST to keep password out of URL/logs, rate limited)
// Supports secure password encryption
router.post('/:walletId/private-key', authMiddleware, decryptSecurePassword(['masterPassword']), sensitiveDataLimiter, walletController.getWalletPrivateKey);

// Get wallet balance with cached data
router.get('/:walletId/balance', authMiddleware, walletController.getWalletBalance);

// Authorize wallet for orders (one-time password) — rate limited to prevent password oracle
router.post('/:walletId/authorize-orders', authMiddleware, decryptSecurePassword(['password']), sensitiveDataLimiter, walletController.authorizeWalletForOrders);

// Revoke wallet order authorization
router.post('/:walletId/revoke-orders', authMiddleware, walletController.revokeWalletOrders);

// Update wallet (name, notes)
router.put('/:walletId', authMiddleware, walletController.updateWallet);

// Delete wallet
router.delete('/:walletId', authMiddleware, walletController.deleteWallet);

module.exports = router;