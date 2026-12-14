const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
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

    // Transaction Hash
    // Note: Don't use lowercase - Solana signatures are base58 (case-sensitive)
    txHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },

    // Blockchain Info
    chain: {
      type: String,
      enum: ['ethereum', 'base', 'arbitrum', 'polygon', 'optimism', 'avalanche', 'bsc', 'solana'],
      required: true,
      index: true
    },

    // Transaction Type
    type: {
      type: String,
      enum: ['buy', 'sell', 'transfer', 'swap', 'stake', 'unstake', 'approve', 'fee_payment'],
      required: true
    },

    // Transaction Status
    status: {
      type: String,
      enum: ['pending', 'confirmed', 'failed'],
      default: 'pending',
      index: true
    },

    // Token Information
    // Note: Don't use lowercase - Solana addresses are base58 (case-sensitive)
    tokenAddress: {
      type: String
    },
    tokenSymbol: String,
    tokenName: String,
    tokenDecimals: Number,

    // DEX Information
    dexId: {
      type: String,
      default: null
    },
    dexVersion: {
      type: String,
      default: null
    },

    // Trade Details
    amountIn: {
      type: String,
      required: true // wei/smallest unit as string for precision
    },
    amountOut: {
      type: String
    },
    amountInUsd: Number,      // USD value of amountIn at time of tx
    amountOutUsd: Number,     // USD value of amountOut at time of tx
    nativePriceUsd: Number,   // Price of native token (ETH/BNB) at time of tx
    pricePerUnit: Number,
    slippage: Number,

    // Bot Fee (tax)
    feeAmount: Number,        // Fee in native token
    feeAmountUsd: Number,     // Fee in USD

    // Addresses
    // Note: Don't use lowercase - Solana addresses are base58 (case-sensitive)
    from: {
      type: String,
      required: true
    },
    to: {
      type: String,
      required: true
    },
    contractAddress: String,

    // Gas Information (EVM chains)
    gasUsed: String,
    gasPrice: String,
    gasCostUsd: Number,

    // Block Information
    blockNumber: Number,
    blockTimestamp: Date,

    // Error Handling
    error: {
      message: String,
      code: String,
      reason: String
    },

    // Custom Metadata
    notes: {
      type: String,
      maxlength: 500
    }
  },
  {
    timestamps: true // createdAt, updatedAt
  }
);

// ============ INDEXES ============
// Note: txHash, userId, walletId, chain, and status already have index: true in schema
// Only add composite/compound indexes here
transactionSchema.index({ userId: 1, createdAt: -1 });
transactionSchema.index({ chain: 1, status: 1 });
transactionSchema.index({ walletId: 1, createdAt: -1 });

// ============ INSTANCE METHODS ============
// Check if transaction is completed
transactionSchema.methods.isCompleted = function () {
  return this.status === 'confirmed' || this.status === 'failed';
};

// Get transaction cost in USD
transactionSchema.methods.getTotalCost = function () {
  const gasCost = this.gasCostUsd || 0;
  return {
    tokenAmountIn: this.amountIn,
    gasCostUsd,
    totalCostUsd: gasCost
  };
};

// Get human-readable transaction details
transactionSchema.methods.getDetails = function () {
  return {
    hash: this.txHash,
    type: this.type,
    status: this.status,
    chain: this.chain,
    token: this.tokenSymbol || this.tokenAddress,
    amount: this.amountIn,
    from: this.from,
    to: this.to,
    timestamp: this.blockTimestamp || this.createdAt,
    blockNumber: this.blockNumber,
    error: this.error ? this.error.message : null
  };
};

module.exports = mongoose.model('Transaction', transactionSchema);