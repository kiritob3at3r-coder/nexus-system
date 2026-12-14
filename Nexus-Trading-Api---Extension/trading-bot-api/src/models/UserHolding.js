const mongoose = require('mongoose');

const userHoldingSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      required: true,
      index: true
    },

    // Chain
    chain: {
      type: String,
      enum: ['ethereum', 'base', 'arbitrum', 'polygon', 'avalanche', 'bsc', 'solana'],
      required: true,
      index: true
    },

    // Token Information
    tokenAddress: {
      type: String,
      required: true,
      // Note: Don't use lowercase:true - Solana addresses are case-sensitive (base58)
      index: true
    },
    tokenSymbol: {
      type: String,
      required: true,
      index: true
    },
    tokenName: String,
    tokenDecimals: {
      type: Number,
      default: 18
    },

    // Pair/DEX Information (for trading and links)
    pairAddress: {
      type: String
      // Note: Don't use lowercase:true - Solana addresses are case-sensitive (base58)
    },
    dexId: String,        // e.g., "uniswap", "pancakeswap"
    dexVersion: String,   // e.g., "v2", "v3"
    quoteToken: {
      address: String,
      symbol: String
    },

    // Balance (updated on request)
    balance: {
      type: String,       // Raw balance in wei
      default: '0'
    },
    balanceFormatted: {
      type: String,       // Human readable balance
      default: '0'
    },
    balanceUpdatedAt: Date,

    // Value Information
    priceNative: String,  // Price in native token (ETH, BNB, etc.)
    priceUsd: Number,     // Price in USD
    valueUsd: Number,     // Total value in USD

    // Purchase Information
    avgBuyPrice: Number,  // Average purchase price
    totalInvested: Number, // Total invested in USD

    // Status
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    isHidden: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

// Compound indexes for efficient queries
userHoldingSchema.index({ userId: 1, chain: 1, isActive: 1 });
userHoldingSchema.index({ userId: 1, walletId: 1, chain: 1 });
userHoldingSchema.index({ userId: 1, tokenAddress: 1, chain: 1, walletId: 1 }, { unique: true });
userHoldingSchema.index({ tokenSymbol: 'text', tokenName: 'text' }); // Text search

// Static method to find or create holding
userHoldingSchema.statics.findOrCreate = async function(data) {
  // Solana addresses are case-sensitive (base58), EVM addresses are not
  const isSolana = data.chain === 'solana';
  const normalizedAddress = isSolana ? data.tokenAddress : data.tokenAddress.toLowerCase();

  const existing = await this.findOne({
    userId: data.userId,
    walletId: data.walletId,
    chain: data.chain,
    tokenAddress: normalizedAddress
  });

  if (existing) {
    // Update with new data
    Object.assign(existing, {
      tokenSymbol: data.tokenSymbol || existing.tokenSymbol,
      tokenName: data.tokenName || existing.tokenName,
      tokenDecimals: data.tokenDecimals || existing.tokenDecimals,
      pairAddress: data.pairAddress || existing.pairAddress,
      dexId: data.dexId || existing.dexId,
      dexVersion: data.dexVersion || existing.dexVersion,
      quoteToken: data.quoteToken || existing.quoteToken,
      isActive: true
    });
    return existing.save();
  }

  return this.create({
    ...data,
    tokenAddress: normalizedAddress
  });
};

// Instance method to update balance
userHoldingSchema.methods.updateBalance = function(balance, balanceFormatted) {
  this.balance = balance;
  this.balanceFormatted = balanceFormatted;
  this.balanceUpdatedAt = new Date();

  // Mark as inactive if balance is 0
  if (balance === '0' || parseFloat(balanceFormatted) === 0) {
    this.isActive = false;
  } else {
    this.isActive = true;
  }

  return this.save();
};

module.exports = mongoose.model('UserHolding', userHoldingSchema);
