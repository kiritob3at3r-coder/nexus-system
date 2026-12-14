const jwt = require('jsonwebtoken');
const { User, Session, DeletionRequest } = require('../models');
const Wallet = require('../models/Wallet');
const { validateEmail, validatePassword, validateUsername } = require('../middleware/errorHandler');
const logger = require('../utils/logger');
const { verifyGoogleToken, getUserInfoFromAccessToken } = require('../services/googleOAuthService');
const { createNonce, NONCE_TTL_SECONDS } = require('../services/nonceService');
const { encryptPrivateKey, decryptPrivateKey } = require('../utils/encryption');

// ============ REGISTER ENDPOINT ============
const register = async (req, res, next) => {
  try {
    const { email, username, password, confirmPassword } = req.body;

    // ========== VALIDATION ==========
    // Check all required fields
    if (!email || !username || !password || !confirmPassword) {
      return res.status(400).json({
        error: 'Missing required fields: email, username, password, confirmPassword',
        code: 'MISSING_FIELDS'
      });
    }

    // Validate email format
    if (!validateEmail(email)) {
      return res.status(400).json({
        error: 'Invalid email format',
        code: 'INVALID_EMAIL'
      });
    }

    // Validate username format
    if (!validateUsername(username)) {
      return res.status(400).json({
        error: 'Username must be 3-30 chars, alphanumeric and underscore only',
        code: 'INVALID_USERNAME'
      });
    }

    // Validate password strength
    if (!validatePassword(password)) {
      return res.status(400).json({
        error: 'Password must be at least 8 chars with uppercase, lowercase, and number',
        code: 'WEAK_PASSWORD'
      });
    }

    // Confirm passwords match
    if (password !== confirmPassword) {
      return res.status(400).json({
        error: 'Passwords do not match',
        code: 'PASSWORD_MISMATCH'
      });
    }

    // ========== CHECK EXISTING USERS ==========
    const existingEmail = await User.findOne({ email: email.toLowerCase() });
    if (existingEmail) {
      return res.status(400).json({
        error: 'Email already registered',
        code: 'EMAIL_EXISTS'
      });
    }

    const existingUsername = await User.findOne({ username });
    if (existingUsername) {
      return res.status(400).json({
        error: 'Username already taken',
        code: 'USERNAME_EXISTS'
      });
    }

    // ========== CREATE USER ==========
    const user = await User.create({
      email: email.toLowerCase(),
      username,
      passwordHash: password // Will be hashed by pre-save middleware
    });

    logger.auth('register', { userId: user._id, success: true });

    // Return user info without sensitive fields
    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ LOGIN ENDPOINT ============
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    // ========== VALIDATION ==========
    if (!email || !password) {
      return res.status(400).json({
        error: 'Email and password required',
        code: 'MISSING_CREDENTIALS'
      });
    }

    // ========== FIND USER ==========
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    // ========== CHECK ACCOUNT LOCKED ==========
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    // ========== VERIFY PASSWORD ==========
    const passwordMatch = await user.comparePassword(password);
    if (!passwordMatch) {
      // Increment failed login attempts (applies progressive lockout)
      await user.incLoginAttempts();

      // Check if account is now locked after this attempt
      if (user.isLocked()) {
        const lockTimeRemaining = user.getLockoutRemaining();
        return res.status(429).json({
          error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
          code: 'ACCOUNT_LOCKED',
          retryAfter: lockTimeRemaining
        });
      }

      return res.status(401).json({
        error: 'Incorrect email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    // ========== CHECK IF 2FA REQUIRED ==========
    if (user.googleAuth.enabled) {
      // For now, we'll handle this in a separate endpoint
      // User needs to provide TOTP code
      return res.status(200).json({
        requiresTwoFactor: true,
        tempToken: jwt.sign(
          { userId: user._id, purpose: '2fa', exp: Math.floor(Date.now() / 1000) + 300 },
          process.env.JWT_SECRET
        ),
        message: 'Please provide 2FA code'
      });
    }

    // ========== RESET LOGIN ATTEMPTS ==========
    await user.resetLoginAttempts();

    // ========== CREATE JWT TOKEN ==========
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE || '24h' }
    );

    // ========== SAVE SESSION (token is hashed before storage) ==========
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    await Session.createSession(
      user._id,
      token,
      req.ip,
      req.get('user-agent'),
      expiresAt
    );

    logger.auth('login', { userId: user._id, success: true });

    // ========== RETURN JWT ==========
    res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      expiresAt,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        role: user.role || 'user',
        isAdmin: user.role === 'admin' || user.role === 'superadmin',
        isSuperAdmin: user.role === 'superadmin'
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ LOGOUT ENDPOINT ============
const logout = async (req, res, next) => {
  try {
    // Delete the session (token is hashed before lookup)
    await Session.deleteByToken(req.token);

    logger.auth('logout', { userId: req.user._id, success: true });

    res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    next(error);
  }
};

// ============ GET CURRENT USER ============
const getCurrentUser = async (req, res, next) => {
  try {
    res.status(200).json({
      success: true,
      user: {
        id: req.user._id,
        email: req.user.email,
        username: req.user.username,
        role: req.user.role || 'user',
        isAdmin: req.user.role === 'admin' || req.user.role === 'superadmin',
        isSuperAdmin: req.user.role === 'superadmin',
        emailVerified: req.user.emailVerified,
        authMethod: req.user.authMethod || 'email',
        needsPassword: !req.user.passwordHash,
        preferences: req.user.preferences,
        trading: {
          feeExempt: req.user.trading?.feeExempt || false,
          customFeePercent: req.user.trading?.customFeePercent,
          totalTrades: req.user.trading?.totalTrades || 0,
          totalVolume: req.user.trading?.totalVolume || 0,
          totalFeesPaid: req.user.trading?.totalFeesPaid || 0,
        },
        lastLogin: req.user.lastLogin,
        createdAt: req.user.createdAt
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ GOOGLE OAUTH LOGIN/REGISTER ============
const googleLogin = async (req, res, next) => {
  try {
    const { idToken, accessToken } = req.body;

    // Validate token provided (either ID token or access token)
    if (!idToken && !accessToken) {
      return res.status(400).json({
        error: 'Google token required (idToken or accessToken)',
        code: 'MISSING_TOKEN'
      });
    }

    // Verify Google token and get user info
    let googleUser;
    try {
      if (accessToken) {
        // Chrome extension flow - uses access token
        googleUser = await getUserInfoFromAccessToken(accessToken);
      } else {
        // Web GSI flow - uses ID token
        googleUser = await verifyGoogleToken(idToken);
      }
    } catch (error) {
      return res.status(401).json({
        error: 'Invalid Google token',
        code: 'INVALID_GOOGLE_TOKEN'
      });
    }

    // Check if email is verified by Google
    if (!googleUser.emailVerified) {
      return res.status(400).json({
        error: 'Google email not verified',
        code: 'EMAIL_NOT_VERIFIED'
      });
    }

    // Try to find existing user by Google ID first
    let user = await User.findOne({ 'oauthProviders.google.id': googleUser.googleId });

    if (!user) {
      // Try to find by email (to link accounts)
      user = await User.findOne({ email: googleUser.email.toLowerCase() });

      if (user) {
        // Existing user - link Google account
        user.oauthProviders.google = {
          id: googleUser.googleId,
          email: googleUser.email,
          name: googleUser.name,
          picture: googleUser.picture,
          verified: googleUser.emailVerified,
          connectedAt: new Date()
        };
        user.authMethod = user.passwordHash ? 'both' : 'google';
        user.emailVerified = true; // Google verified the email
        await user.save();

        logger.auth('google_link', { userId: user._id, googleId: googleUser.googleId });
      } else {
        // New user - create account
        // Generate a username from email or name
        let baseUsername = googleUser.email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '');
        if (baseUsername.length < 3) baseUsername = 'user' + baseUsername;
        if (baseUsername.length > 30) baseUsername = baseUsername.substring(0, 30);

        // Check if username exists, add numbers if needed
        let username = baseUsername;
        let counter = 1;
        while (await User.findOne({ username })) {
          username = `${baseUsername}${counter}`;
          counter++;
          if (username.length > 30) {
            username = `${baseUsername.substring(0, 27)}${counter}`;
          }
        }

        user = await User.create({
          email: googleUser.email.toLowerCase(),
          username,
          authMethod: 'google',
          emailVerified: true,
          oauthProviders: {
            google: {
              id: googleUser.googleId,
              email: googleUser.email,
              name: googleUser.name,
              picture: googleUser.picture,
              verified: googleUser.emailVerified,
              connectedAt: new Date()
            }
          }
        });

        logger.auth('google_register', { userId: user._id, googleId: googleUser.googleId });
      }
    } else {
      // Update Google info if user found by Google ID
      user.oauthProviders.google.email = googleUser.email;
      user.oauthProviders.google.name = googleUser.name;
      user.oauthProviders.google.picture = googleUser.picture;
      await user.save();
    }

    // Check if account is locked
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    // Check if account is active
    if (!user.isActive) {
      return res.status(403).json({
        error: 'Account disabled',
        code: 'ACCOUNT_DISABLED'
      });
    }

    // Reset login attempts and update last login
    await user.resetLoginAttempts();

    // Create JWT token
    const token = jwt.sign(
      { userId: user._id },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRE || '24h' }
    );

    // Save session (token is hashed before storage)
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await Session.createSession(
      user._id,
      token,
      req.ip,
      req.get('user-agent'),
      expiresAt
    );

    logger.auth('google_login', { userId: user._id, success: true });

    // Return response
    res.status(200).json({
      success: true,
      message: 'Google login successful',
      token,
      expiresAt,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        role: user.role || 'user',
        isAdmin: user.role === 'admin' || user.role === 'superadmin',
        isSuperAdmin: user.role === 'superadmin',
        picture: user.oauthProviders?.google?.picture,
        needsPassword: !user.passwordHash // Flag for Google users without password
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ SET PASSWORD (for Google OAuth users) ============
const setPassword = async (req, res, next) => {
  try {
    const { password, confirmPassword } = req.body;
    const user = req.user;

    // Check if user already has a password
    if (user.passwordHash) {
      return res.status(400).json({
        error: 'Password already set. Use change password instead.',
        code: 'PASSWORD_EXISTS'
      });
    }

    // Validate password provided
    if (!password || !confirmPassword) {
      return res.status(400).json({
        error: 'Password and confirmation required',
        code: 'MISSING_FIELDS'
      });
    }

    // Validate password strength
    if (!validatePassword(password)) {
      return res.status(400).json({
        error: 'Password must be at least 8 chars with uppercase, lowercase, and number',
        code: 'WEAK_PASSWORD'
      });
    }

    // Confirm passwords match
    if (password !== confirmPassword) {
      return res.status(400).json({
        error: 'Passwords do not match',
        code: 'PASSWORD_MISMATCH'
      });
    }

    // Set password (will be hashed by pre-save middleware)
    user.passwordHash = password;
    user.authMethod = 'both'; // Now has both Google and password
    await user.save();

    logger.auth('set_password', { userId: user._id, success: true });

    res.status(200).json({
      success: true,
      message: 'Password set successfully',
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        authMethod: user.authMethod,
        needsPassword: false
      }
    });
  } catch (error) {
    next(error);
  }
};

// ============ CHANGE PASSWORD ============
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword, confirmNewPassword } = req.body;
    const user = req.user;

    // Validate all fields provided
    if (!currentPassword || !newPassword || !confirmNewPassword) {
      return res.status(400).json({
        error: 'Current password, new password, and confirmation required',
        code: 'MISSING_FIELDS'
      });
    }

    // Check if user has a password (might be Google-only user)
    if (!user.passwordHash) {
      return res.status(400).json({
        error: 'No password set. Use set password instead.',
        code: 'NO_PASSWORD'
      });
    }

    // Verify current password
    const isValid = await user.comparePassword(currentPassword);
    if (!isValid) {
      return res.status(401).json({
        error: 'Current password is incorrect',
        code: 'INVALID_PASSWORD'
      });
    }

    // Validate new password strength
    if (!validatePassword(newPassword)) {
      return res.status(400).json({
        error: 'New password must be at least 8 chars with uppercase, lowercase, and number',
        code: 'WEAK_PASSWORD'
      });
    }

    // Confirm new passwords match
    if (newPassword !== confirmNewPassword) {
      return res.status(400).json({
        error: 'New passwords do not match',
        code: 'PASSWORD_MISMATCH'
      });
    }

    // Ensure new password is different from current
    if (currentPassword === newPassword) {
      return res.status(400).json({
        error: 'New password must be different from current password',
        code: 'SAME_PASSWORD'
      });
    }

    // Re-encrypt all wallet private keys with new password
    const wallets = await Wallet.find({ userId: user._id });
    let walletsReEncrypted = 0;

    for (const wallet of wallets) {
      if (wallet.encryptedPrivateKey && wallet.encryptedPrivateKey.encrypted) {
        try {
          // Decrypt with old password
          const privateKey = decryptPrivateKey(wallet.encryptedPrivateKey, currentPassword);
          // Re-encrypt with new password
          wallet.encryptedPrivateKey = encryptPrivateKey(privateKey, newPassword);
          await wallet.save();
          walletsReEncrypted++;
        } catch (err) {
          logger.error('Failed to re-encrypt wallet', { walletId: wallet._id, error: err.message });
          // Continue with other wallets
        }
      }
    }

    // Update password (will be hashed by pre-save middleware)
    user.passwordHash = newPassword;
    await user.save();

    // Invalidate all other sessions (keep current session alive)
    const deletedSessions = await Session.deleteAllForUser(user._id, req.token);

    logger.auth('change_password', { userId: user._id, success: true, walletsReEncrypted, sessionsRevoked: deletedSessions.deletedCount });

    res.status(200).json({
      success: true,
      message: 'Password changed successfully',
      walletsUpdated: walletsReEncrypted
    });
  } catch (error) {
    next(error);
  }
};

// ============ VERIFY PASSWORD ============
const verifyPassword = async (req, res, next) => {
  try {
    const { password } = req.body;
    // Need to fetch fresh user to get loginAttempts (req.user might be stale)
    const user = await User.findById(req.user._id);

    if (!password) {
      return res.status(400).json({
        error: 'Password required',
        code: 'MISSING_PASSWORD'
      });
    }

    // Check if user has a password set
    if (!user.passwordHash) {
      return res.status(400).json({
        error: 'No password set for this account',
        code: 'NO_PASSWORD'
      });
    }

    // Check if account is locked
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    // Verify password
    const isValid = await user.comparePassword(password);
    if (!isValid) {
      // Increment failed attempts (applies progressive lockout)
      await user.incLoginAttempts();

      // Check if account is now locked after this attempt
      if (user.isLocked()) {
        const lockTimeRemaining = user.getLockoutRemaining();
        return res.status(429).json({
          error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
          code: 'ACCOUNT_LOCKED',
          retryAfter: lockTimeRemaining
        });
      }

      return res.status(401).json({
        error: 'Incorrect password',
        code: 'INVALID_PASSWORD'
      });
    }

    // Reset attempts on successful verification
    await user.resetLoginAttempts();

    res.status(200).json({
      success: true,
      message: 'Password verified'
    });
  } catch (error) {
    next(error);
  }
};

// ============ REQUEST NONCE ENDPOINT ============
// Generate a one-time nonce for secure password encryption
const requestNonce = async (req, res, next) => {
  try {
    const userId = req.user._id;

    // Create a new nonce tied to this user
    const { nonceId, nonce, expiresAt } = await createNonce(userId);

    logger.auth('nonce-requested', { userId });

    res.status(200).json({
      success: true,
      nonce,
      nonceId,
      expiresAt,
      expiresIn: NONCE_TTL_SECONDS
    });
  } catch (error) {
    logger.error('Failed to create nonce', error);
    next(error);
  }
};

// ============ REQUEST ACCOUNT DELETION (public, no auth) ============
const requestAccountDeletion = async (req, res, next) => {
  try {
    const { email } = req.body;

    // Validate email provided
    if (!email) {
      return res.status(400).json({
        error: 'Email is required',
        code: 'MISSING_EMAIL'
      });
    }

    // Validate email format
    if (!validateEmail(email)) {
      return res.status(400).json({
        error: 'Invalid email format',
        code: 'INVALID_EMAIL'
      });
    }

    const genericMessage = 'Your deletion request has been received. If an account exists with this email, it will be reviewed and processed within 48 hours.';

    // Look up user to attach userId (but don't leak existence)
    const user = await User.findOne({ email: email.toLowerCase() });

    // Record the request regardless of whether user exists
    await DeletionRequest.create({
      email: email.toLowerCase(),
      userId: user ? user._id : null,
      reason: req.body.reason || 'not_specified',
      ip: req.ip
    });

    logger.auth('deletion_request', { email: email.toLowerCase(), userFound: !!user, reason: req.body.reason || 'not_specified' });

    res.status(200).json({ success: true, message: genericMessage });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  register,
  login,
  logout,
  getCurrentUser,
  googleLogin,
  setPassword,
  changePassword,
  verifyPassword,
  requestNonce,
  requestAccountDeletion
};
