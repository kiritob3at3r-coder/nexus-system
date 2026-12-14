const mongoose = require('mongoose');

const twoFactorSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true
    },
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
    ],
    qrCode: {
      type: String,
      default: null
    },
    lastVerified: Date
  },
  {
    timestamps: true
  }
);

// ============ INDEXES ============
// userId already has index and unique constraint

module.exports = mongoose.model('TwoFactor', twoFactorSchema);