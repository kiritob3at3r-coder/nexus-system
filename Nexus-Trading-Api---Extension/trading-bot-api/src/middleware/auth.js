const jwt = require('jsonwebtoken');
const { User, Session } = require('../models');
const { validateAndConsumeNonce, decryptPassword } = require('../services/nonceService');
const logger = require('../utils/logger');

// ============ AUTH MIDDLEWARE ============
const authMiddleware = async (req, res, next) => {
  try {
    // Get token from Authorization header
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'No authorization token provided',
        code: 'NO_TOKEN'
      });
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Verify JWT signature
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (jwtError) {
      if (jwtError.name === 'TokenExpiredError') {
        return res.status(401).json({
          error: 'Token has expired',
          code: 'TOKEN_EXPIRED',
          expiredAt: jwtError.expiredAt
        });
      }
      throw jwtError;
    }

    // Verify session exists in database (token is hashed before lookup)
    const session = await Session.findByToken(token, decoded.userId);

    if (!session) {
      return res.status(401).json({
        error: 'Session not found or expired',
        code: 'SESSION_INVALID'
      });
    }

    // Get user
    const user = await User.findById(decoded.userId);
    if (!user || !user.isActive) {
      return res.status(401).json({
        error: 'User not found or inactive',
        code: 'USER_NOT_FOUND'
      });
    }

    // Attach to request with computed admin properties
    req.user = user;
    req.user.isAdmin = user.role === 'admin' || user.role === 'superadmin';
    req.user.isSuperAdmin = user.role === 'superadmin';
    req.session = session;
    req.token = token;

    next();
  } catch (error) {
    console.error('Auth Middleware Error:', error.message);
    res.status(500).json({
      error: 'Authentication error',
      code: 'AUTH_ERROR'
    });
  }
};

// ============ OPTIONAL AUTH (for endpoints that work with or without auth) ============
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(); // Continue without user
    }

    const token = authHeader.substring(7);

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const session = await Session.findByToken(token, decoded.userId);

      if (session) {
        const user = await User.findById(decoded.userId);
        if (user && user.isActive) {
          req.user = user;
          req.user.isAdmin = user.role === 'admin' || user.role === 'superadmin';
          req.user.isSuperAdmin = user.role === 'superadmin';
          req.session = session;
          req.token = token;
        }
      }
    } catch (jwtError) {
      // Ignore JWT errors for optional auth
    }

    next();
  } catch (error) {
    next(); // Continue without user
  }
};

// ============ ROLE-BASED MIDDLEWARE ============
const requireRole = (roles = []) => {
  // Normalize roles to array
  const allowedRoles = Array.isArray(roles) ? roles : [roles];

  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        error: 'User not authenticated',
        code: 'NOT_AUTHENTICATED'
      });
    }

    const userRole = req.user.role || 'user';

    // Superadmin has access to everything
    if (userRole === 'superadmin') {
      return next();
    }

    // Check if user's role is in the allowed roles
    if (allowedRoles.length > 0 && !allowedRoles.includes(userRole)) {
      return res.status(403).json({
        error: 'Insufficient permissions',
        code: 'FORBIDDEN'
      });
    }

    next();
  };
};

// ============ DECRYPT SECURE PASSWORD MIDDLEWARE ============
// Decrypts password fields that were encrypted with a nonce
// Must be used AFTER authMiddleware (needs req.user.id)
const decryptSecurePassword = (passwordFields = ['password']) => {
  return async (req, res, next) => {
    try {
      // Check if request has secure password data
      const { _nonce, _secureData } = req.body;

      // If no secure data, continue normally (backwards compatibility)
      if (!_nonce || !_secureData) {
        return next();
      }

      // Need user ID to validate nonce ownership
      const userId = req.user?._id;
      if (!userId) {
        return res.status(401).json({
          error: 'Authentication required for secure password',
          code: 'AUTH_REQUIRED'
        });
      }

      // Validate and consume the nonce
      const { valid, error } = await validateAndConsumeNonce(_nonce, userId);
      if (!valid) {
        logger.warn('Secure password nonce validation failed', { userId, error });
        return res.status(400).json({
          error: error || 'Invalid security token',
          code: 'INVALID_NONCE'
        });
      }

      // Decrypt each password field from _secureData
      for (const field of passwordFields) {
        if (_secureData[field]) {
          try {
            req.body[field] = decryptPassword(_secureData[field], _nonce);
          } catch (decryptError) {
            logger.error('Failed to decrypt password field', { field, error: decryptError.message });
            return res.status(400).json({
              error: 'Failed to decrypt secure data',
              code: 'DECRYPT_FAILED'
            });
          }
        }
      }

      // Remove secure data from body to prevent leakage
      delete req.body._nonce;
      delete req.body._secureData;

      logger.debug('Secure password decrypted successfully', { userId, fields: passwordFields });
      next();
    } catch (error) {
      logger.error('Secure password middleware error', error);
      next(error);
    }
  };
};

// Pre-configured middlewares for common use cases
const decryptPasswordField = decryptSecurePassword(['password']);
const decryptPasswordFields = decryptSecurePassword(['password', 'currentPassword', 'newPassword', 'confirmPassword', 'confirmNewPassword', 'masterPassword']);

module.exports = {
  authMiddleware,
  optionalAuth,
  requireRole,
  decryptSecurePassword,
  decryptPasswordField,
  decryptPasswordFields
};
