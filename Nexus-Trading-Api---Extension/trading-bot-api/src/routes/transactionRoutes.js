const express = require('express');
const router = express.Router();
const transactionController = require('../controllers/transactionController');
const { authMiddleware, decryptSecurePassword } = require('../middleware/auth');
const {
  validateTransactionInput,
  validateSellInput,
  validateBroadcastInput,
  validateQueryParams
} = require('../middleware/validation');

// Build unsigned buy transaction (native token → token)
router.post('/build-buy', authMiddleware, validateTransactionInput, transactionController.buildBuyTransaction);

// Execute buy (server-side signing) - build, sign, broadcast all in one
// Supports secure password encryption
router.post('/execute-buy', authMiddleware, decryptSecurePassword(['password']), validateTransactionInput, transactionController.executeBuy);

// Build unsigned sell transaction (token → native token)
router.post('/build-sell', authMiddleware, validateTransactionInput, transactionController.buildSellTransaction);

// Broadcast signed transaction
router.post('/broadcast', authMiddleware, validateBroadcastInput, transactionController.broadcastTransaction);

// Get transaction status
router.get('/status/:txHash', authMiddleware, transactionController.getTransactionStatus);

// Check token approval (EVM only)
router.get('/check-approval', authMiddleware, validateQueryParams, transactionController.checkApproval);

// Build approval transaction (EVM only)
router.post('/build-approval', authMiddleware, validateTransactionInput, transactionController.buildApprovalTransaction);

// Get transaction history for user
router.get('/history', authMiddleware, validateQueryParams, transactionController.getTransactionHistory);

// Clear transaction history (admin only)
router.delete('/history', authMiddleware, transactionController.clearTransactionHistory);

// Get on-chain token info (name, symbol, decimals, platform-specific data)
router.get('/token-info', authMiddleware, validateQueryParams, transactionController.getTokenInfo);

// Get specific token balance for wallet
router.get('/token-balance', authMiddleware, validateQueryParams, transactionController.getTokenBalance);

// Execute sell (server-side signing with auto-approval)
// Supports secure password encryption
router.post('/execute-sell', authMiddleware, decryptSecurePassword(['password']), validateTransactionInput, validateSellInput, transactionController.executeSell);

// Get user's pending fees
router.get('/pending-fees', authMiddleware, transactionController.getPendingFees);

// Pay pending fees manually (in advance)
// Supports secure password encryption
router.post('/pay-fees', authMiddleware, decryptSecurePassword(['password']), transactionController.payPendingFees);

module.exports = router;
