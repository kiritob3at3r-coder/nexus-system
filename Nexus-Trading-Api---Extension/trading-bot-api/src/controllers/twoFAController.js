const User = require('../models/User');
const TwoFactor = require('../models/TwoFactor');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const crypto = require('crypto');
const logger = require('../utils/logger');

// ============ GENERATE BACKUP CODES ============
const generateBackupCodes = () => {
  const codes = [];
  for (let i = 0; i < 10; i++) {
    const code = crypto.randomBytes(4).toString('hex').toUpperCase();
    codes.push({
      code,
      used: false,
      usedAt: null
    });
  }
  return codes;
};

// ============ 2FA CONTROLLERS ============

// Setup 2FA - Generate secret and QR code
exports.setup2FA = async (req, res) => {
  try {
    const userId = req.user.id;
    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Check if 2FA already enabled
    let twoFA = await TwoFactor.findOne({ userId });
    if (twoFA && twoFA.enabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is already enabled. Disable it first to set up again.'
      });
    }

    // Generate secret
    const secret = speakeasy.generateSecret({
      name: `Nexus AI (${user.email})`,
      issuer: 'Nexus AI',
      length: 32
    });

    // Generate QR code
    const qrCode = await QRCode.toDataURL(secret.otpauth_url);

    // Generate backup codes
    const backupCodes = generateBackupCodes();

    // Save 2FA record (not enabled yet, waiting for verification)
    if (!twoFA) {
      twoFA = new TwoFactor({
        userId,
        enabled: false,
        secret: secret.base32,
        backupCodes,
        qrCode
      });
    } else {
      twoFA.secret = secret.base32;
      twoFA.backupCodes = backupCodes;
      twoFA.qrCode = qrCode;
      twoFA.enabled = false;
    }

    await twoFA.save();

    res.status(200).json({
      success: true,
      message: '2FA setup initiated. Scan the QR code and verify with a code.',
      qrCode,
      secret: secret.base32,
      backupCodes: backupCodes.map(code => code.code),
      instructions: [
        '1. Scan the QR code with Google Authenticator or similar app',
        '2. Enter the 6-digit code from your app in the verify endpoint',
        '3. Save the backup codes in a secure location',
        '4. You can use backup codes if you lose access to your authenticator'
      ]
    });
  } catch (error) {
    logger.error('Failed to setup 2FA', error);
    logger.auth('2fa-setup', { userId, success: false });
    res.status(500).json({
      success: false,
      message: 'Failed to setup 2FA',
    });
  }
};

// Verify 2FA code and enable (called after scanning QR code in settings)
exports.verify2FA = async (req, res) => {
  try {
    const { code } = req.body;
    const userId = req.user.id;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Code is required'
      });
    }

    const twoFA = await TwoFactor.findOne({ userId });

    if (!twoFA) {
      return res.status(404).json({
        success: false,
        message: '2FA not setup. Run setup endpoint first.'
      });
    }

    if (twoFA.enabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is already enabled'
      });
    }

    // Verify code
    const verified = speakeasy.totp.verify({
      secret: twoFA.secret,
      encoding: 'base32',
      token: code,
      window: 2
    });

    if (!verified) {
      return res.status(401).json({
        success: false,
        message: 'Invalid 2FA code'
      });
    }

    // Enable 2FA
    twoFA.enabled = true;
    twoFA.lastVerified = new Date();
    await twoFA.save();

    // Update user preferences
    const user = await User.findById(userId);
    if (!user.preferences) {
      user.preferences = {};
    }
    user.preferences.twoFactorEnabled = true;
    await user.save();

    res.status(200).json({
      success: true,
      message: '2FA enabled successfully',
      backupCodes: twoFA.backupCodes.map(code => code.code),
      note: 'Save these backup codes in a secure location. You can use them to access your account if you lose your authenticator.'
    });
  } catch (error) {
    logger.error('Failed to verify 2FA', error);
    logger.auth('2fa-verify', { userId, success: false });
    res.status(500).json({
      success: false,
      message: 'Failed to verify 2FA',
    });
  }
};

// ============ VERIFY CODE DURING LOGIN ============
// Called by extension during login when user enters 2FA code
exports.verifyCode = async (req, res) => {
  try {
    const { code } = req.body;
    const userId = req.user.id;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Code is required'
      });
    }

    // Get fresh user for lockout check
    const user = await User.findById(userId);

    // Check if account is locked
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        success: false,
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    const twoFA = await TwoFactor.findOne({ userId });

    if (!twoFA || !twoFA.enabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is not enabled for this user'
      });
    }

    // Try TOTP code first
    const verified = speakeasy.totp.verify({
      secret: twoFA.secret,
      encoding: 'base32',
      token: code,
      window: 2
    });

    if (verified) {
      // Valid TOTP code - reset attempts
      await user.resetLoginAttempts();
      twoFA.lastVerified = new Date();
      await twoFA.save();

      return res.status(200).json({
        success: true,
        message: '2FA code verified',
        type: 'totp'
      });
    }

    // Try backup code
    const backupCode = twoFA.backupCodes.find(
      bc => bc.code === code && !bc.used
    );

    if (backupCode) {
      // Valid backup code - reset attempts
      await user.resetLoginAttempts();
      backupCode.used = true;
      backupCode.usedAt = new Date();
      await twoFA.save();

      return res.status(200).json({
        success: true,
        message: 'Backup code verified',
        type: 'backup',
        warning: 'This was a backup code. Please save your new backup codes.'
      });
    }

    // Code is invalid - increment failed attempts
    await user.incLoginAttempts();

    // Check if account is now locked
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        success: false,
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    return res.status(401).json({
      success: false,
      error: 'Invalid code',
      code: 'INVALID_CODE'
    });

  } catch (error) {
    logger.error('Failed to verify 2FA code', error);
    logger.auth('2fa-verify-code', { userId: req.user?.id, success: false });
    res.status(500).json({
      success: false,
      message: 'Failed to verify code',
    });
  }
};

// Disable 2FA
exports.disable2FA = async (req, res) => {
  try {
    const { password } = req.body;
    const userId = req.user.id;

    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Password is required to disable 2FA'
      });
    }

    // Verify password with lockout protection
    const user = await User.findById(userId);

    // Check if account is locked
    if (user.isLocked()) {
      const lockTimeRemaining = user.getLockoutRemaining();
      return res.status(429).json({
        success: false,
        error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
        code: 'ACCOUNT_LOCKED',
        retryAfter: lockTimeRemaining
      });
    }

    const isPasswordValid = await user.comparePassword(password);

    if (!isPasswordValid) {
      // Increment failed attempts
      await user.incLoginAttempts();

      // Check if account is now locked
      if (user.isLocked()) {
        const lockTimeRemaining = user.getLockoutRemaining();
        return res.status(429).json({
          success: false,
          error: `Too many attempts. Try again in ${lockTimeRemaining} seconds`,
          code: 'ACCOUNT_LOCKED',
          retryAfter: lockTimeRemaining
        });
      }

      return res.status(401).json({
        success: false,
        error: 'Incorrect password',
        code: 'INVALID_PASSWORD'
      });
    }

    // Password correct - reset attempts
    await user.resetLoginAttempts();

    // Disable 2FA
    const twoFA = await TwoFactor.findOne({ userId });

    if (!twoFA || !twoFA.enabled) {
      return res.status(400).json({
        success: false,
        message: '2FA is not enabled'
      });
    }

    twoFA.enabled = false;
    twoFA.secret = null;
    twoFA.backupCodes = [];
    await twoFA.save();

    // Update user preferences
    user.preferences.twoFactorEnabled = false;
    await user.save();

    res.status(200).json({
      success: true,
      message: '2FA disabled successfully'
    });
  } catch (error) {
    logger.error('Failed to disable 2FA', error);
    logger.auth('2fa-disable', { userId: req.user?.id, success: false });
    res.status(500).json({
      success: false,
      message: 'Failed to disable 2FA',
    });
  }
};

// Get 2FA status
exports.get2FAStatus = async (req, res) => {
  try {
    const userId = req.user.id;

    const twoFA = await TwoFactor.findOne({ userId }).select('-secret -backupCodes -qrCode');

    if (!twoFA) {
      return res.status(200).json({
        success: true,
        enabled: false,
        message: '2FA not setup'
      });
    }

    res.status(200).json({
      success: true,
      enabled: twoFA.enabled,
      lastVerified: twoFA.lastVerified,
      createdAt: twoFA.createdAt
    });
  } catch (error) {
    logger.error('Failed to get 2FA status', error);
    logger.auth('2fa-status', { userId, success: false });
    res.status(500).json({
      success: false,
      message: 'Failed to get 2FA status',
    });
  }
};

// Verify 2FA code for login (used during authentication - internal function)
exports.verifyLoginCode = async (userId, code, useBackupCode = false) => {
  try {
    const twoFA = await TwoFactor.findOne({ userId });

    if (!twoFA || !twoFA.enabled) {
      return {
        valid: true,
        message: '2FA not enabled'
      };
    }

    if (useBackupCode) {
      // Verify backup code
      const backupCode = twoFA.backupCodes.find(
        bc => bc.code === code && !bc.used
      );

      if (!backupCode) {
        return {
          valid: false,
          message: 'Invalid backup code'
        };
      }

      // Mark backup code as used
      backupCode.used = true;
      backupCode.usedAt = new Date();
      await twoFA.save();

      return {
        valid: true,
        message: 'Backup code verified',
        usedBackupCode: true
      };
    } else {
      // Verify TOTP code
      const verified = speakeasy.totp.verify({
        secret: twoFA.secret,
        encoding: 'base32',
        token: code,
        window: 2
      });

      if (!verified) {
        return {
          valid: false,
          message: 'Invalid 2FA code'
        };
      }

      twoFA.lastVerified = new Date();
      await twoFA.save();

      return {
        valid: true,
        message: '2FA code verified'
      };
    }
  } catch (error) {
    logger.error('Failed to verify login code', error);
    logger.auth('2fa-login-verify', { userId, success: false });
    return {
      valid: false,
      message: 'Failed to verify code'
    };
  }
};

module.exports = exports;