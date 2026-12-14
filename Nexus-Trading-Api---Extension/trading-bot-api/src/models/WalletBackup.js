const mongoose = require('mongoose');

const walletBackupSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    // Encrypted backup data (entire wallet encrypted)
    encryptedData: {
      type: String, // base64 encoded encrypted JSON
      required: true
    },
    filename: {
      type: String,
      required: true
    },
    // SHA256 checksum for integrity verification
    checksum: {
      type: String,
      required: true
    },
    fileSize: {
      type: Number,
      required: true
    },
    // Backup version for compatibility tracking
    version: {
      type: String,
      default: '1.0.0'
    },
    // Metadata
    walletCount: {
      type: Number,
      required: true
    },
    description: {
      type: String,
      maxlength: 500,
      default: ''
    },
    // Whether this is the latest backup
    isLatest: {
      type: Boolean,
      default: true
    }
  },
  {
    timestamps: true
  }
);

// ============ INDEXES ============
// Note: userId already has index: true in schema
// Only add composite and additional indexes
walletBackupSchema.index({ userId: 1, createdAt: -1 });
walletBackupSchema.index({ checksum: 1 });

// ============ MIDDLEWARE ============
// When creating a new backup, mark others as not latest
walletBackupSchema.pre('save', async function (next) {
  if (this.isNew) {
    await this.model('WalletBackup').updateMany(
      { userId: this.userId, _id: { $ne: this._id } },
      { isLatest: false }
    );
  }
  next();
});

// ============ INSTANCE METHODS ============
// Verify backup integrity using checksum
walletBackupSchema.methods.verifyIntegrity = async function (crypto) {
  const hash = crypto.createHash('sha256');
  hash.update(this.encryptedData);
  const calculatedChecksum = hash.digest('hex');
  return calculatedChecksum === this.checksum;
};

module.exports = mongoose.model('WalletBackup', walletBackupSchema);