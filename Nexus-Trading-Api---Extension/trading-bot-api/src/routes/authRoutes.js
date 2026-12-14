const express = require('express');
const { register, login, logout, getCurrentUser, googleLogin, setPassword, changePassword, verifyPassword, requestNonce, requestAccountDeletion } = require('../controllers/authController');
const { authMiddleware, decryptSecurePassword } = require('../middleware/auth');
const { validateAuthInput } = require('../middleware/validation');
const { authLimiter, registerLimiter, sensitiveLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

// POST /api/auth/register
// Rate limited: 3 attempts per 10 minutes
router.post('/register', registerLimiter, validateAuthInput, register);

// POST /api/auth/login
// Rate limited: 5 attempts per minute
router.post('/login', authLimiter, validateAuthInput, login);

// POST /api/auth/google
// Google OAuth login/register - rate limited
router.post('/google', authLimiter, googleLogin);

// ============ PROTECTED ROUTES ============

// POST /api/auth/logout
// Logout current user (requires authentication)
router.post('/logout', authMiddleware, logout);

// GET /api/auth/me
// Get current logged-in user info (requires authentication)
router.get('/me', authMiddleware, getCurrentUser);

// POST /api/auth/set-password
// Set password for Google OAuth users (requires authentication)
// Rate limited for sensitive operation
router.post('/set-password', authMiddleware, sensitiveLimiter, decryptSecurePassword(['password', 'confirmPassword']), setPassword);

// POST /api/auth/change-password
// Change existing password (requires authentication)
// Rate limited for sensitive operation
router.post('/change-password', authMiddleware, sensitiveLimiter, decryptSecurePassword(['currentPassword', 'newPassword', 'confirmNewPassword']), changePassword);

// POST /api/auth/verify-password
// Verify user's password (for unlock flow)
// Rate limited to prevent brute force
router.post('/verify-password', authMiddleware, authLimiter, decryptSecurePassword(['password']), verifyPassword);

// POST /api/auth/request-nonce
// Request a one-time nonce for secure password encryption
router.post('/request-nonce', authMiddleware, requestNonce);

// POST /api/auth/request-deletion
// Public endpoint for account & data deletion (Google Play requirement)
// Rate limited to prevent abuse
router.post('/request-deletion', sensitiveLimiter, requestAccountDeletion);

module.exports = router;
