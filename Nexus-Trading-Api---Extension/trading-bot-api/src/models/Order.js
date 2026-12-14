const mongoose = require('mongoose');
const crypto = require('crypto');

const ORDER_ENCRYPTION_KEY = process.env.ORDER_ENCRYPTION_KEY;

// Validate ORDER_ENCRYPTION_KEY at startup
if (!ORDER_ENCRYPTION_KEY || !/^[a-fA-F0-9]{64}$/.test(ORDER_ENCRYPTION_KEY)) {
  console.error('FATAL: ORDER_ENCRYPTION_KEY must be set as a 64-char hex string (256 bits). Orders will not work.');
  process.exit(1);
}

const orderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      required: true,
      index: true,
    },

    // Order type
    type: {
      type: String,
      enum: ['limit_buy', 'limit_sell', 'stop_loss', 'take_profit'], // take_profit deprecated but kept for old records
      required: true,
    },

    // Chain
    chain: {
      type: String,
      enum: ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc', 'solana'],
      required: true,
      index: true,
    },

    // Token info
    tokenAddress: { type: String, required: true, index: true },
    tokenSymbol: { type: String, required: true },
    tokenName: { type: String },
    tokenDecimals: { type: Number, default: 18 },

    // Pair/DEX info (for trading execution)
    pairAddress: { type: String },
    dexId: { type: String },
    dexVersion: { type: String },
    quoteToken: {
      address: String,
      symbol: String,
    },
    labels: [String],

    // Trigger conditions (market cap based)
    triggerMarketCap: { type: Number, required: true }, // Target market cap in USD
    currentMarketCap: { type: Number }, // Market cap at time of order creation
    triggerComparison: {
      type: String,
      enum: ['lte', 'gte'],
      required: true,
    },

    // Trade parameters
    amountIn: { type: String, required: true }, // Native amount for buys, percentage (1-100) for sells
    slippage: { type: Number, default: 1 },

    // Estimated output (computed at creation for display)
    estimatedOutput: {
      nativeAmount: Number,   // Estimated native tokens (ETH/SOL/etc) out for sells, tokens out for buys
      nativeSymbol: String,   // 'ETH', 'SOL', etc.
      usdAmount: Number,      // Estimated USD value
      tokensAmount: Number,   // For buys: estimated tokens received. For sells: tokens being sold
    },

    // Trailing — auto-adjusts trigger as price moves in user's favor
    trailingPercent: { type: Number, default: 10, min: 0, max: 50 }, // default 10% trailing
    trailingActive: { type: Boolean, default: false },
    trailingPeakMcap: { type: Number, default: 0 }, // Highest mcap for sells, lowest mcap for buys

    // Encrypted password (AES-256-GCM with server key, no PBKDF2)
    encryptedPassword: {
      encrypted: String,
      iv: String,
      authTag: String,
    },

    // Status
    status: {
      type: String,
      enum: ['active', 'executing', 'filled', 'failed', 'cancelled', 'expired'],
      default: 'active',
      index: true,
    },

    // Execution results
    executionTxHash: { type: String },
    executionMarketCap: { type: Number }, // Market cap when order filled
    executionError: { type: String },
    retryCount: { type: Number, default: 0 },
    transactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction' },

    // Expiry
    expiresAt: { type: Date },
  },
  {
    timestamps: true,
  }
);

// Compound indexes for efficient queries
orderSchema.index({ userId: 1, status: 1, createdAt: -1 });
orderSchema.index({ chain: 1, tokenAddress: 1, status: 1 });
orderSchema.index({ status: 1, expiresAt: 1 });

// Encrypt password with server key (AES-256-GCM, no PBKDF2 — key is already high-entropy)
orderSchema.statics.encryptPassword = function (password) {
  const key = Buffer.from(ORDER_ENCRYPTION_KEY, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(password, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag();
  return {
    encrypted,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  };
};

// Decrypt password with server key
orderSchema.statics.decryptPassword = function (encryptedData) {
  const key = Buffer.from(ORDER_ENCRYPTION_KEY, 'hex');
  const { encrypted, iv, authTag } = encryptedData;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(authTag, 'hex'));
  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
};

// Never return encryptedPassword in API responses
orderSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.encryptedPassword;
  return obj;
};

module.exports = mongoose.model('Order', orderSchema);
