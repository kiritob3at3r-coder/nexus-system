const mongoose = require('mongoose');

const walletSchema = new mongoose.Schema(
  {
    // Wallet Ownership
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      maxlength: 50
    },
    type: {
      type: String,
      enum: ['EVM', 'SOLANA'],
      required: true
    },

    // Wallet Address
    address: {
      type: String,
      required: true,
      index: true
    },

    // Encrypted Private Key (stored securely)
    // IMPORTANT: Private key is encrypted with AES-256-GCM
    // Decryption happens on client-side only, server never decrypts
    encryptedPrivateKey: {
      encrypted: String, // base64 encrypted key
      iv: String,        // initialization vector
      salt: String,      // salt for key derivation
      authTag: String    // authentication tag for verification
    },

    // Wallet Status
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    isPrimary: {
      type: Boolean,
      default: false
    },

    // Cached Balances (refreshed periodically)
    // Structure: [{token, balance, usdValue, lastUpdated}]
    // Supported chains: ethereum, base, arbitrum, polygon, avalanche, bsc, solana
    cachedBalances: {
      ethereum: [
        {
          token: String,      // contract address or 'ETH'
          balance: String,    // wei as string
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      base: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      arbitrum: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      polygon: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      avalanche: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      bsc: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ],
      solana: [
        {
          token: String,
          balance: String,
          usdValue: Number,
          lastUpdated: Date
        }
      ]
    },

    // One-time order authorization (encrypted password, same shape as Order.encryptedPassword)
    // If set, orders can be created without entering password each time
    orderAuth: {
      encrypted: String,
      iv: String,
      authTag: String,
    },

    // Notes about this wallet
    notes: {
      type: String,
      maxlength: 500,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

// ============ INDEXES ============
// Note: userId, address, and isActive already have index: true in schema
// Only add composite indexes here
walletSchema.index({ userId: 1, createdAt: -1 });
walletSchema.index({ userId: 1, type: 1 });

// ============ MIDDLEWARE ============
// Ensure only one primary wallet per user
walletSchema.pre('save', async function () {
  if (this.isPrimary) {
    await this.model('Wallet').updateMany(
      { userId: this.userId, _id: { $ne: this._id } },
      { isPrimary: false }
    );
  }
});

// ============ INSTANCE METHODS ============
// Get total portfolio value in USD across all chains
walletSchema.methods.getPortfolioValue = function () {
  let totalValue = 0;
  // Supported chains: ethereum, base, arbitrum, polygon, avalanche, bsc, solana
  const chains = ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc', 'solana'];
  
  chains.forEach(chain => {
    if (this.cachedBalances[chain] && Array.isArray(this.cachedBalances[chain])) {
      totalValue += this.cachedBalances[chain].reduce((sum, token) => sum + (token.usdValue || 0), 0);
    }
  });
  
  return totalValue;
};

// Get balances for a specific chain
walletSchema.methods.getChainBalances = function (chain) {
  return this.cachedBalances[chain] || [];
};

// Update cached balance for a specific token
walletSchema.methods.updateTokenBalance = async function (chain, token, balance, usdValue) {
  if (!this.cachedBalances[chain]) {
    this.cachedBalances[chain] = [];
  }

  const existingToken = this.cachedBalances[chain].find(t => t.token === token);
  if (existingToken) {
    existingToken.balance = balance;
    existingToken.usdValue = usdValue;
    existingToken.lastUpdated = new Date();
  } else {
    this.cachedBalances[chain].push({
      token,
      balance,
      usdValue,
      lastUpdated: new Date()
    });
  }

  return this.save();
};

// Get wallet info without exposing encrypted private key details
walletSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.encryptedPrivateKey;
  delete obj.orderAuth;
  return obj;
};

// Get chains this wallet supports based on type
walletSchema.methods.getSupportedChains = function () {
  if (this.type === 'EVM') {
    return ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc'];
  } else if (this.type === 'SOLANA') {
    return ['solana'];
  }
  return [];
};

module.exports = mongoose.model('Wallet', walletSchema);