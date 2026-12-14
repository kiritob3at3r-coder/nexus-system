const express = require('express');
const router = express.Router();
const grokController = require('../controllers/grokController');
const { authMiddleware } = require('../middleware/auth');

// All routes require authentication
router.use(authMiddleware);

// GET /grok/status - Check if user has Grok API key configured
router.get('/status', grokController.getGrokStatus);

// POST /grok/api-key - Save Grok API key
router.post('/api-key', grokController.saveGrokApiKey);

// DELETE /grok/api-key - Remove Grok API key
router.delete('/api-key', grokController.removeGrokApiKey);

// POST /grok/analyze - Get initial token analysis
router.post('/analyze', grokController.analyzeToken);

// POST /grok/chat - Chat with Grok about the token
router.post('/chat', grokController.chatWithGrok);

module.exports = router;
