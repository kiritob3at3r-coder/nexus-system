const express = require('express');
const router = express.Router();
const portfolioController = require('../controllers/portfolioController');
const { authMiddleware } = require('../middleware/auth');

// ============ PORTFOLIO ENDPOINTS ============

// Get portfolio with pagination and balance refresh
router.get('/', authMiddleware, portfolioController.getPortfolio);

// Search portfolio
router.get('/search', authMiddleware, portfolioController.searchPortfolio);

// Get portfolio summary (counts by chain)
router.get('/summary', authMiddleware, portfolioController.getPortfolioSummary);

// Get single holding with fresh balance
router.get('/:holdingId', authMiddleware, portfolioController.getHolding);

// Hide/unhide holding
router.patch('/:holdingId/hide', authMiddleware, portfolioController.toggleHideHolding);

// Delete holding from portfolio
router.delete('/:holdingId', authMiddleware, portfolioController.deleteHolding);

module.exports = router;
