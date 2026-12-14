/**
 * Rate Limiter Middleware
 *
 * Provides rate limiting for authentication endpoints to prevent brute force attacks
 */

const rateLimit = require('express-rate-limit');

// General API rate limiter - 100 requests per minute per IP
const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100,
  message: {
    error: 'Too many requests, please try again later',
    code: 'RATE_LIMITED',
    retryAfter: 60
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Strict rate limiter for auth endpoints - 5 attempts per minute per IP
const authLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 5,
  message: {
    error: 'Too many authentication attempts, please try again later',
    code: 'AUTH_RATE_LIMITED',
    retryAfter: 60
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true, // Only count failed attempts
});

// Rate limiter for registration - 3 attempts per 10 minutes per IP
const registerLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 3,
  message: {
    error: 'Too many registration attempts, please try again later',
    code: 'REGISTER_RATE_LIMITED',
    retryAfter: 600
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiter for sensitive operations - 10 attempts per minute per IP
const sensitiveLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10,
  message: {
    error: 'Too many requests for this operation, please try again later',
    code: 'SENSITIVE_RATE_LIMITED',
    retryAfter: 60
  },
  standardHeaders: true,
  legacyHeaders: false,
});

module.exports = {
  generalLimiter,
  authLimiter,
  registerLimiter,
  sensitiveLimiter,
};
