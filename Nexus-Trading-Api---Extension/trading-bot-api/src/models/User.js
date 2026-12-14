const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    // Basic Auth
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      index: true,
      match: /.+\@.+\..+/
    },
    username: {
      type: String,
      required: true,
      unique: true,
      index: true,
      minlength: 3,
      maxlength: 30
    },
    passwordHash: {
      type: String,
      required: false, // Not required for OAuth users
      minlength: 8
    },
    masterPasswordHash: {
      type: String,
      default: null // Set when user enables master password
    },

    // OAuth Providers
    oauthProviders: {
      google: {
        id: { type: String, default: null },        // Google's unique user ID
        email: { type: String, default: null },     // Email from Google
        name: { type: String, default: null },      // Display name from Google
        picture: { type: String, default: null },   // Profile picture URL
        verified: { type: Boolean, default: false }, // Email verified by Google
        connectedAt: { type: Date, default: null }
      }
    },

    // Auth method tracking
    authMethod: {
      type: String,
      enum: ['email', 'google', 'both'],
      default: 'email'
    },

    // Two-Factor Authentication
    googleAuth: {
      enabled: {
        type: Boolean,
        default: false
      },
      secret: {
        type: String,
        default: null
      },
      backupCodes: [
        {
          code: String,
          used: {
            type: Boolean,
            default: false
          },
          usedAt: Date
        }
      ]
    },

    // Account Security
    loginAttempts: {
      type: Number,
      default: 0
    },
    lockedUntil: {
      type: Date,
      default: null
    },

    // User Preferences
    preferences: {
      currency: {
        type: String,
        enum: ['USD', 'EUR', 'GBP', 'JPY'],
        default: 'USD'
      },
      autoLockTimeout: {
        type: Number,
        default: 300 // seconds (5 minutes)
      },
      enableNotifications: {
        type: Boolean,
        default: true
      },
      theme: {
        type: String,
        enum: ['light', 'dark'],
        default: 'dark'
      }
    },

    // Account Status
    isActive: {
      type: Boolean,
      default: true
    },
    emailVerified: {
      type: Boolean,
      default: false
    },
    lastLogin: {
      type: Date,
      default: null
    },
    
    // Admin/Role
    role: {
      type: String,
      enum: ['user', 'admin', 'superadmin'],
      default: 'user'
    },

    // Grok AI API Key (encrypted)
    grokApiKey: {
      type: String,
      default: null
    },

    // Trading Settings
    trading: {
      // Tax/Fee exemption
      feeExempt: {
        type: Boolean,
        default: false
      },
      feeExemptReason: {
        type: String,
        default: null // e.g., "VIP", "Staff", "Promo"
      },
      feeExemptUntil: {
        type: Date,
        default: null // null = permanent, date = temporary
      },
      // Custom fee override (if set, uses this instead of default)
      customFeePercent: {
        type: Number,
        default: null // null = use default fee
      },
      // Stats
      totalTrades: {
        type: Number,
        default: 0
      },
      totalVolume: {
        type: Number,
        default: 0 // in USD
      },
      totalFeesPaid: {
        type: Number,
        default: 0 // in USD
      },
      // Pending fees per chain (accumulated until threshold is reached)
      // Each chain stores both native amount and USD value
      pendingFees: {
        type: Map,
        of: Object,
        default: new Map() // e.g., { "ethereum": { native: 0.003, usd: 8.50 }, "base": { native: 0.002, usd: 5.70 } }
      },
      // Total pending fees in USD (sum across all chains) - for quick threshold checks
      totalPendingFeesUsd: {
        type: Number,
        default: 0
      }
    }
  },
  {
    timestamps: true // adds createdAt, updatedAt
  }
);

// ============ INDEXES ============
// Note: email and username already have index: true in schema definition
// Only add composite/compound indexes here
userSchema.index({ createdAt: 1 });
userSchema.index({ 'oauthProviders.google.id': 1 }, { sparse: true });

// ============ MIDDLEWARE ============
// Hash password before saving
userSchema.pre('save', async function () {
  // Skip if no password (OAuth users)
  if (!this.passwordHash) {
    return;
  }

  // Only hash if password is modified
  if (!this.isModified('passwordHash')) {
    return;
  }

  try {
    const salt = await bcrypt.genSalt(parseInt(process.env.BCRYPT_ROUNDS) || 12);
    this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
  } catch (error) {
    throw error;
  }
});

// ============ INSTANCE METHODS ============
// Compare password with hash
userSchema.methods.comparePassword = async function (candidatePassword) {
  // OAuth-only users don't have passwords
  if (!this.passwordHash) {
    return false;
  }
  return await bcrypt.compare(candidatePassword, this.passwordHash);
};

// Check if user has password (for OAuth users who may not have one)
userSchema.methods.hasPassword = function () {
  return !!this.passwordHash;
};

// Check if user has Google OAuth connected
userSchema.methods.hasGoogleOAuth = function () {
  return !!this.oauthProviders?.google?.id;
};

// Progressive lockout times in seconds based on failed attempts
// 3 failures → 10s, 4 → 30s, 5 → 60s, 6 → 120s, 7 → 180s, 8 → 240s, 9+ → 300s (max 5 min)
const LOCKOUT_TIMES = {
  3: 10,      // 10 seconds
  4: 30,      // 30 seconds
  5: 60,      // 1 minute
  6: 120,     // 2 minutes
  7: 180,     // 3 minutes
  8: 240,     // 4 minutes
  9: 300,     // 5 minutes (max)
};

// Get lockout duration based on attempt count
const getLockoutDuration = (attempts) => {
  if (attempts < 3) return 0;
  if (attempts >= 9) return LOCKOUT_TIMES[9];
  return LOCKOUT_TIMES[attempts] || 0;
};

// Check if account is locked due to failed login attempts
userSchema.methods.isLocked = function () {
  return this.lockedUntil && this.lockedUntil > Date.now();
};

// Get remaining lockout time in seconds
userSchema.methods.getLockoutRemaining = function () {
  if (!this.isLocked()) return 0;
  return Math.ceil((this.lockedUntil - Date.now()) / 1000);
};

// Increment login attempts and apply progressive lockout
userSchema.methods.incLoginAttempts = async function () {
  // If lock has expired, continue counting from where we were
  // (don't reset - they need to wait the full time)
  if (this.lockedUntil && this.lockedUntil < Date.now()) {
    this.lockedUntil = null;
  }

  // Increment attempts
  this.loginAttempts += 1;

  // Apply progressive lockout starting at 3 failed attempts
  const lockoutSeconds = getLockoutDuration(this.loginAttempts);
  if (lockoutSeconds > 0) {
    this.lockedUntil = new Date(Date.now() + lockoutSeconds * 1000);
  }

  return this.save();
};

// Reset login attempts on successful login
userSchema.methods.resetLoginAttempts = async function () {
  this.loginAttempts = 0;
  this.lockedUntil = null;
  this.lastLogin = new Date();
  return this.save();
};

// Check if user is exempt from trading fees
userSchema.methods.isFeeExempt = function () {
  if (!this.trading?.feeExempt) {
    return false;
  }
  
  // Check if exemption has expired
  if (this.trading.feeExemptUntil && this.trading.feeExemptUntil < Date.now()) {
    return false;
  }
  
  return true;
};

// Get the fee percentage for this user
userSchema.methods.getFeePercent = function () {
  // If exempt, no fee
  if (this.isFeeExempt()) {
    return 0;
  }
  
  // If custom fee is set, use it
  if (this.trading?.customFeePercent !== null && this.trading?.customFeePercent !== undefined) {
    return this.trading.customFeePercent;
  }
  
  // Otherwise use default from env
  return parseFloat(process.env.TRADING_FEE) || 0.002;
};

// Update trading stats
userSchema.methods.recordTrade = async function (volumeUsd, feeUsd) {
  this.trading = this.trading || {};
  this.trading.totalTrades = (this.trading.totalTrades || 0) + 1;
  this.trading.totalVolume = (this.trading.totalVolume || 0) + volumeUsd;
  this.trading.totalFeesPaid = (this.trading.totalFeesPaid || 0) + feeUsd;
  return this.save();
};

// Add pending fee for a chain (stores both native amount and USD value)
userSchema.methods.addPendingFee = async function (chain, amountNative, amountUsd) {
  this.trading = this.trading || {};
  if (!this.trading.pendingFees) {
    this.trading.pendingFees = new Map();
  }

  const currentPending = this.trading.pendingFees.get(chain) || { native: 0, usd: 0 };
  this.trading.pendingFees.set(chain, {
    native: (currentPending.native || 0) + amountNative,
    usd: (currentPending.usd || 0) + amountUsd
  });

  // Update total USD
  this.trading.totalPendingFeesUsd = (this.trading.totalPendingFeesUsd || 0) + amountUsd;

  this.markModified('trading.pendingFees');
  this.markModified('trading.totalPendingFeesUsd');
  return this.save();
};

// Get pending fee for a chain (returns { native, usd })
// Handles both old format (plain number) and new format (object)
userSchema.methods.getPendingFee = function (chain) {
  if (!this.trading?.pendingFees) return { native: 0, usd: 0 };
  const value = this.trading.pendingFees.get(chain);
  if (!value) return { native: 0, usd: 0 };
  // Handle old format (plain number) - treat as native amount with usd: 0
  if (typeof value === 'number') {
    return { native: value, usd: 0 };
  }
  return { native: value.native || 0, usd: value.usd || 0 };
};

// Get total pending fees in USD across all chains
userSchema.methods.getTotalPendingFeesUsd = function () {
  return this.trading?.totalPendingFeesUsd || 0;
};

// Clear pending fee for a chain (after collection)
// Handles both old format (plain number) and new format (object)
userSchema.methods.clearPendingFee = async function (chain) {
  if (this.trading?.pendingFees) {
    const rawValue = this.trading.pendingFees.get(chain);
    // Handle old format (plain number)
    const chainFee = typeof rawValue === 'number'
      ? { native: rawValue, usd: 0 }
      : (rawValue || { native: 0, usd: 0 });
    // Subtract from total USD
    this.trading.totalPendingFeesUsd = Math.max(0, (this.trading.totalPendingFeesUsd || 0) - (chainFee.usd || 0));
    this.trading.pendingFees.set(chain, { native: 0, usd: 0 });
    this.markModified('trading.pendingFees');
    this.markModified('trading.totalPendingFeesUsd');
    return this.save();
  }
  return this;
};

// Clear ALL pending fees (after full collection)
userSchema.methods.clearAllPendingFees = async function () {
  if (this.trading?.pendingFees) {
    this.trading.pendingFees = new Map();
    this.trading.totalPendingFeesUsd = 0;
    this.markModified('trading.pendingFees');
    this.markModified('trading.totalPendingFeesUsd');
    return this.save();
  }
  return this;
};

// Get all pending fees (normalized to { native, usd } format)
// Handles both old format (plain number) and new format (object)
userSchema.methods.getAllPendingFees = function () {
  if (!this.trading?.pendingFees) return {};
  const result = {};
  for (const [chain, value] of this.trading.pendingFees.entries()) {
    // Handle old format (plain number)
    if (typeof value === 'number') {
      result[chain] = { native: value, usd: 0 };
    } else {
      result[chain] = { native: value?.native || 0, usd: value?.usd || 0 };
    }
  }
  return result;
};

// Remove sensitive fields from JSON response
userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.passwordHash;
  delete obj.masterPasswordHash;
  delete obj.googleAuth.secret;
  delete obj.loginAttempts;
  delete obj.lockedUntil;
  return obj;
};

module.exports = mongoose.model('User', userSchema);