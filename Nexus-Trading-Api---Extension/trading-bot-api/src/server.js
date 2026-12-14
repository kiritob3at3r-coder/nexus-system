const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// Import middleware and routes
const { errorHandler, notFoundHandler } = require('./middleware/errorHandler');
const { sanitizeRequest, noCache } = require('./middleware/validation');
const authRoutes = require('./routes/authRoutes');
const systemRoutes = require('./routes/systemRoutes');
const walletRoutes = require('./routes/walletRoutes');
const twoFARoutes = require('./routes/twoFARoutes');
const transactionRoutes = require('./routes/transactionRoutes');
const adminRoutes = require('./routes/adminRoutes');
const portfolioRoutes = require('./routes/portfolioRoutes');
const reportRoutes = require('./routes/reportRoutes');
const grokRoutes = require('./routes/grokRoutes');
const orderRoutes = require('./routes/orderRoutes');

// Import services
const { logChainConfig } = require('./services/chainConfigService');
const { startPriceCacheCron } = require('./services/priceCacheService');
const redisService = require('./services/redisService');
const jobQueueService = require('./services/jobQueueService');
const logger = require('./utils/logger');

const app = express();

// Trust proxy - required for rate limiting behind reverse proxy (nginx, etc.)
app.set('trust proxy', 1);

// ============ SECURITY MIDDLEWARE ============

// HTTPS enforcement in production
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    if (req.headers['x-forwarded-proto'] !== 'https') {
      return res.status(403).json({
        error: 'HTTPS required',
        code: 'HTTPS_REQUIRED'
      });
    }
    next();
  });
}

// Helmet - secure HTTP headers
app.use(helmet({
  contentSecurityPolicy: false, // Disable for API
  crossOriginEmbedderPolicy: false,
  hsts: {
    maxAge: 31536000, // 1 year
    includeSubDomains: true,
    preload: true
  }
}));

// Rate limiting - general
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per window
  message: { error: 'Too many requests, please try again later', code: 'RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false
});

// Rate limiting - auth endpoints (stricter)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 attempts per window
  message: { error: 'Too many authentication attempts, please try again later', code: 'AUTH_RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false
});

// Rate limiting - private key requests (very strict)
const sensitiveDataLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 requests per hour
  message: { error: 'Too many sensitive data requests, please try again later', code: 'SENSITIVE_RATE_LIMITED' },
  standardHeaders: true,
  legacyHeaders: false
});

// Apply general rate limiting to all routes
app.use(generalLimiter);

// ============ STANDARD MIDDLEWARE ============
// CORS configuration - specify allowed origins explicitly
const allowedOrigins = [
  'https://nexus-aio.com',
  // Dev origins (only if NODE_ENV is not production)
  ...(process.env.NODE_ENV !== 'production' ? [
    'http://localhost:3000',
    'http://localhost:5173'
  ] : [])
];

app.use(cors({
  origin: function (origin, callback, req) {
    // Allow requests with no origin - Chrome extensions (service workers, background scripts)
    // often don't send an origin header. This is safe because:
    // 1. Authenticated endpoints still require valid JWT tokens
    // 2. Browser-based attacks require an origin header
    if (!origin) {
      return callback(null, true);
    }

    // Check if origin is in allowed list
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    // Allow any chrome extension (unpacked extensions have different IDs per machine)
    // Once published, you can restrict to specific ID: chrome-extension://YOUR_PUBLISHED_ID
    if (origin.startsWith('chrome-extension://')) {
      return callback(null, true);
    }

    // Reject all other origins
    return callback(new Error('Not allowed by CORS'), false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 86400 // Cache preflight for 24 hours
}));
app.use(express.json({ limit: '10kb' })); // Limit body size
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// Sanitize all incoming request data
app.use(sanitizeRequest);

// No-cache headers for sensitive endpoints
app.use('/api/wallet', noCache);
app.use('/api/auth', noCache);

// Request logging (sanitize sensitive data)
app.use((req, res, next) => {
  const sanitizedPath = req.path.includes('private-key') ? req.path.replace(/\/[^\/]+\/private-key/, '/:id/private-key') : req.path;
  console.log(`${req.method} ${sanitizedPath}`);
  next();
});

// ============ DATABASE CONNECTION ============
const connectDB = async () => {
  try {
    console.log('🔌 Connecting to MongoDB...');
    console.log('URI:', process.env.MONGODB_URI.replace(/:[^:]*@/, ':****@'));

    await mongoose.connect(process.env.MONGODB_URI, {
      maxPoolSize: 20,
      minPoolSize: 5,
      socketTimeoutMS: 30000,
      serverSelectionTimeoutMS: 10000,
      heartbeatFrequencyMS: 10000,
      maxIdleTimeMS: 60000,
    });

    console.log('✅ MongoDB Connected Successfully');
    console.log('Database:', mongoose.connection.name);
  } catch (error) {
    console.error('❌ MongoDB Connection Error:', error.message);
    process.exit(1);
  }
};

// MongoDB connection event handlers
mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB disconnected — mongoose will auto-reconnect');
});
mongoose.connection.on('reconnected', () => {
  console.log('✅ MongoDB reconnected');
});
mongoose.connection.on('error', (err) => {
  console.error('❌ MongoDB connection error:', err.message);
});

// ============ ROUTES ============

// System endpoints (public, no auth required)
app.use('/api/system', systemRoutes);

// Authentication endpoints with stricter rate limiting
app.use('/api/auth', authLimiter, authRoutes);

// Wallet endpoints (requires auth)
// Note: private-key endpoint has additional rate limiting in the route
app.use('/api/wallet', walletRoutes);

// 2FA endpoints (auth limiter applied per-route inside twoFARoutes — status is read-only)
app.use('/api/2fa', twoFARoutes);

// Transaction endpoints (requires auth)
app.use('/api/transactions', transactionRoutes);

// Portfolio endpoints (requires auth)
app.use('/api/portfolio', portfolioRoutes);

// Report endpoints (requires auth)
app.use('/api/reports', reportRoutes);

// Admin endpoints (requires auth + admin)
app.use('/api/admin', adminRoutes);

// Grok AI endpoints (requires auth)
app.use('/api/grok', grokRoutes);

// Order endpoints (requires auth)
app.use('/api/orders', orderRoutes);

// ============ ERROR HANDLING ============
// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// ============ START SERVER ============
const PORT = process.env.PORT || 7777;

const startServer = async () => {
  await connectDB();

  // Initialize Redis (optional - graceful fallback if not available)
  const redisConnected = await redisService.connect();
  if (redisConnected) {
    console.log('✅ Redis Connected - Distributed caching enabled');

    // Initialize job queues (requires Redis)
    const queuesInitialized = await jobQueueService.initialize();
    if (queuesInitialized) {
      console.log('✅ Job Queues Initialized - Background processing enabled');
    }
  } else {
    console.log('⚠️  Redis not available - Using in-memory caching (single instance mode)');
  }

  // Start price cache cron job
  startPriceCacheCron();

  const server = app.listen(PORT, () => {
    console.log(`\n🚀 Trading Bot API Server Running`);
    console.log(`📍 http://localhost:${PORT}`);
    console.log(`🌐 API: https://nexus-aio.com/api`);
    console.log(`📦 Node Version: ${process.version}`);
    console.log(`🔄 Environment: ${process.env.NODE_ENV}`);
    console.log(`🔒 Security: Rate limiting, Helmet enabled`);
    console.log(`📊 Scaling: ${redisConnected ? 'Cluster mode (Redis)' : 'Single instance mode'}`);

    // Log chain configuration
    logChainConfig();
    
    console.log('📋 Available Routes:');
    console.log('  POST   /api/auth/register     - Register new user');
    console.log('  POST   /api/auth/login        - Login user');
    console.log('  POST   /api/auth/logout       - Logout (requires auth)');
    console.log('  GET    /api/auth/me           - Get current user (requires auth)');
    console.log('  GET    /api/system/health     - Health check');
    console.log('  GET    /api/system/config     - Auto-update config');
    console.log('  GET    /api/system/version    - API version');
    console.log('\n  POST   /api/wallet/add        - Add new wallet (requires auth)');
    console.log('  POST   /api/wallet/generate   - Generate new wallet (requires auth)');
    console.log('  GET    /api/wallet/list       - List wallets (requires auth)');
    console.log('  GET    /api/wallet/:id        - Get wallet details (requires auth)');
    console.log('  GET    /api/wallet/:id/private-key - Get encrypted private key (requires auth, rate limited)');
    console.log('  PUT    /api/wallet/:id        - Update wallet (requires auth)');
    console.log('  DELETE /api/wallet/:id        - Delete wallet (requires auth)');
    console.log('  POST   /api/wallet/switch     - Switch primary wallet (requires auth)');
    console.log('  GET    /api/wallet/:id/balance - Get wallet balance (requires auth)');
    console.log('  POST   /api/wallet/verify     - Verify wallet ownership');
    console.log('\n  POST   /api/2fa/setup         - Setup 2FA (requires auth)');
    console.log('  POST   /api/2fa/verify        - Verify 2FA code (requires auth)');
    console.log('  POST   /api/2fa/disable       - Disable 2FA (requires auth)');
    console.log('  GET    /api/2fa/status        - Get 2FA status (requires auth)');
    console.log('\n  POST   /api/transactions/build-buy   - Build buy transaction (requires auth)');
    console.log('  POST   /api/transactions/build-sell  - Build sell transaction (requires auth)');
    console.log('  POST   /api/transactions/broadcast   - Broadcast signed transaction (requires auth)');
    console.log('  GET    /api/transactions/status/:hash - Get transaction status (requires auth)');
    console.log('  GET    /api/transactions/check-approval - Check token approval (requires auth)');
    console.log('  POST   /api/transactions/build-approval - Build approval tx (requires auth)');
    console.log('  GET    /api/transactions/history     - Get transaction history (requires auth)');
    console.log('\n  🔐 Admin Routes (requires admin role):');
    console.log('  POST   /api/admin/setup-first-admin  - One-time setup (no admins exist)');
    console.log('  GET    /api/admin/status             - System status, prices, chains');
    console.log('  GET    /api/admin/fee-stats          - Global fee statistics');
    console.log('  GET    /api/admin/user/:id/fee       - User fee info');
    console.log('  POST   /api/admin/user/:id/fee-exempt - Set fee exemption');
    console.log('  POST   /api/admin/user/:id/custom-fee - Set custom fee');
    console.log('  POST   /api/admin/user/:id/role      - Change user role (superadmin)');
    console.log('  GET    /api/admin/exempt-users       - List exempt users');
    console.log('  GET    /api/admin/users/search       - Search users');
    console.log('  GET    /api/admin/admins             - List all admins\n');

    // Signal PM2 that we're ready
    if (process.send) {
      process.send('ready');
    }
  });

  // ============ GRACEFUL SHUTDOWN ============
  const gracefulShutdown = async (signal) => {
    console.log(`\n📛 ${signal} received - Starting graceful shutdown...`);

    // Stop accepting new connections
    server.close(async () => {
      console.log('🔌 HTTP server closed');

      try {
        // Close job queues
        await jobQueueService.close();
        console.log('📦 Job queues closed');

        // Disconnect Redis
        await redisService.disconnect();
        console.log('🔴 Redis disconnected');

        // Disconnect MongoDB
        await mongoose.disconnect();
        console.log('🍃 MongoDB disconnected');

        console.log('✅ Graceful shutdown complete');
        process.exit(0);
      } catch (error) {
        console.error('❌ Error during shutdown:', error.message);
        process.exit(1);
      }
    });

    // Force shutdown after 10 seconds
    setTimeout(() => {
      console.error('⚠️  Forced shutdown after timeout');
      process.exit(1);
    }, 10000);
  };

  // Handle shutdown signals
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
};

// Export rate limiters for use in routes
module.exports = { app, sensitiveDataLimiter };

startServer();