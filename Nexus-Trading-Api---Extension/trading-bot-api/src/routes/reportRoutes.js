const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const { authMiddleware } = require('../middleware/auth');

// ============ REPORT ENDPOINTS ============

// Generate trading report PDF
router.post('/trading-report', authMiddleware, reportController.generateTradingReport);

module.exports = router;
