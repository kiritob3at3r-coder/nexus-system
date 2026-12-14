const mongoose = require('mongoose');
const config = require('./config');

// V4 Pool Schema
const v4PoolSchema = new mongoose.Schema(
  {
    poolId: {
      type: String,
      required: true,
    },
    chain: {
      type: String,
      required: true,
      enum: ['base', 'ethereum'],
    },
    currency0: {
      type: String,
      required: true,
      lowercase: true,
    },
    currency1: {
      type: String,
      required: true,
      lowercase: true,
    },
    fee: {
      type: Number,
      required: true,
    },
    tickSpacing: {
      type: Number,
      required: true,
    },
    hooks: {
      type: String,
      required: true,
      lowercase: true,
    },
    hasHooks: {
      type: Boolean,
      required: true,
    },
    sqrtPriceX96: {
      type: String,
      required: true,
    },
    initialTick: {
      type: Number,
      required: true,
    },
    blockNumber: {
      type: Number,
      required: true,
    },
    txHash: {
      type: String,
      required: true,
    },
    timestamp: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: { createdAt: 'createdAt', updatedAt: false },
    collection: 'v4pools',
  }
);

// Indexes
v4PoolSchema.index({ poolId: 1, chain: 1 }, { unique: true });
v4PoolSchema.index({ chain: 1, hasHooks: 1 });
v4PoolSchema.index({ currency0: 1, currency1: 1, chain: 1 });
v4PoolSchema.index({ currency0: 1, chain: 1 }); // For single token search
v4PoolSchema.index({ currency1: 1, chain: 1 }); // For single token search
v4PoolSchema.index({ blockNumber: 1, chain: 1 });
v4PoolSchema.index({ timestamp: -1 });

const V4Pool = mongoose.model('V4Pool', v4PoolSchema);

// Sent Token Schema (tracks tokens already sent to WebSocket)
const sentTokenSchema = new mongoose.Schema(
  {
    tokenAddress: {
      type: String,
      required: true,
      lowercase: true,
    },
    chain: {
      type: String,
      required: true,
      enum: ['base', 'ethereum'],
    },
    symbol: {
      type: String,
      default: 'UNKNOWN',
    },
    name: {
      type: String,
      default: 'Unknown Token',
    },
    poolId: {
      type: String,
      required: true,
    },
    sentAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    collection: 'senttokens',
  }
);

sentTokenSchema.index({ tokenAddress: 1, chain: 1 }, { unique: true });

const SentToken = mongoose.model('SentToken', sentTokenSchema);

// Connect to MongoDB
async function connectDB() {
  try {
    console.log('[DB] Connecting to MongoDB...');
    await mongoose.connect(config.mongodb.uri);
    console.log('[DB] Connected to MongoDB:', mongoose.connection.name);
    return mongoose.connection;
  } catch (error) {
    console.error('[DB] Connection error:', error.message);
    process.exit(1);
  }
}

// Disconnect
async function disconnectDB() {
  await mongoose.disconnect();
  console.log('[DB] Disconnected from MongoDB');
}

module.exports = { V4Pool, SentToken, connectDB, disconnectDB };
