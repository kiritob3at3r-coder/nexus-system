const mongoose = require('mongoose');

const nonceSchema = new mongoose.Schema(
  {
    // The nonce value (random string)
    nonce: {
      type: String,
      required: true,
      unique: true,
      index: true
    },

    // User who requested this nonce (tied to JWT)
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },

    // Whether the nonce has been used
    used: {
      type: Boolean,
      default: false
    },

    // When the nonce expires (short TTL - 60 seconds)
    expiresAt: {
      type: Date,
      required: true,
      index: true
    }
  },
  {
    timestamps: true
  }
);

// TTL index - MongoDB will automatically delete expired documents
nonceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Compound index for efficient lookups
nonceSchema.index({ nonce: 1, userId: 1, used: 1 });

module.exports = mongoose.model('Nonce', nonceSchema);
