const express = require('express');
const router = express.Router();
const { authMiddleware, decryptSecurePassword } = require('../middleware/auth');
const {
  createOrder,
  listOrders,
  getOrder,
  updateOrder,
  cancelOrder,
  deleteOrderRecord,
} = require('../controllers/orderController');

// All routes require authentication
router.use(authMiddleware);

// Create order (password encrypted via nonce)
router.post('/', decryptSecurePassword(['password']), createOrder);

// List orders (with optional filters: status, chain, type, limit, offset)
router.get('/', listOrders);

// Get single order
router.get('/:orderId', getOrder);

// Update order (password encrypted via nonce if provided)
router.patch('/:orderId', decryptSecurePassword(['password']), updateOrder);

// Cancel order
router.delete('/:orderId', cancelOrder);

// Delete order record (history cleanup — only non-active orders)
router.delete('/:orderId/record', deleteOrderRecord);

module.exports = router;
