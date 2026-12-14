const express = require('express');

const router = express.Router();

// ============ HEALTH CHECK ============
router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV,
    version: process.env.CURRENT_VERSION
  });
});

// ============ AUTO-UPDATE SYSTEM (CRITICAL FOR EXTENSION) ============
// Called by Chrome extension on startup to check for updates
// This allows us to:
// - Change API domain without breaking extensions
// - Push security fixes without Chrome Web Store review
// - Announce maintenance gracefully
// - Force updates if critical bugs are found
router.get('/config', (req, res) => {
  const clientVersion = req.query.version || 'unknown';

  // Log version request for analytics
  console.log(`📱 Extension version check: ${clientVersion}`);

  res.json({
    // Current API URL (client will use this)
    apiUrl: process.env.API_URL || 'https://nexus-aio.com',

    // Version information
    version: process.env.CURRENT_VERSION || '1.0.0',
    minimumVersion: process.env.MINIMUM_VERSION || '1.0.0',

    // Update information
    updateAvailable: false,      // Set to true when new version released
    updateRequired: false,       // Set to true for critical security bugs (blocks trading)
    downloadUrl: process.env.EXTENSION_UPDATE_URL || 'https://chrome.google.com/webstore/detail/trading-bot',

    // Server status
    maintenanceMode: false,      // Set to true during maintenance
    maintenanceMessage: null,    // Message to show during maintenance

    // Feature flags (server-side control)
    features: {
      trading: true,             // Enable/disable trading
      walletBackup: true,        // Enable/disable backup feature
      twoFactor: true,           // Enable/disable 2FA
      alerts: true,              // Enable/disable alerts
      api: true                  // Enable/disable API access
    },

    // Metadata
    timestamp: new Date().toISOString(),
    serverVersion: process.env.CURRENT_VERSION
  });
});

// ============ VERSION ENDPOINT ============
// Get current API version
router.get('/version', (req, res) => {
  res.json({
    version: process.env.CURRENT_VERSION || '1.0.0',
    minimumVersion: process.env.MINIMUM_VERSION || '1.0.0',
    environment: process.env.NODE_ENV,
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
