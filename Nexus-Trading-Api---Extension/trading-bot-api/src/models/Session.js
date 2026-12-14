const mongoose = require('mongoose');
const crypto = require('crypto');

// Hash token for secure storage (tokens are not stored in plaintext)
const hashToken = (token) => {
  return crypto.createHash('sha256').update(token).digest('hex');
};

const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    token: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    ipAddress: {
      type: String,
      required: true
    },
    userAgent: {
      type: String,
      required: true
    },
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

// ============ TTL INDEX ============
// Automatically delete expired sessions 24 hours after they expire
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// ============ INDEXES ============
// Note: userId, token, and expiresAt already have index: true in schema
// Only add composite indexes here
sessionSchema.index({ userId: 1, createdAt: -1 });

// ============ INSTANCE METHODS ============
// Check if session is still valid
sessionSchema.methods.isValid = function () {
  return this.expiresAt > new Date();
};

// ============ STATIC METHODS ============
// Create a new session with hashed token
sessionSchema.statics.createSession = async function (userId, token, ipAddress, userAgent, expiresAt) {
  const hashedToken = hashToken(token);
  return this.create({
    userId,
    token: hashedToken,
    ipAddress,
    userAgent,
    expiresAt
  });
};

// Find session by raw token (hashes it first)
sessionSchema.statics.findByToken = async function (token, userId) {
  const hashedToken = hashToken(token);
  return this.findOne({
    token: hashedToken,
    userId,
    expiresAt: { $gt: new Date() }
  });
};

// Delete session by raw token
sessionSchema.statics.deleteByToken = async function (token) {
  const hashedToken = hashToken(token);
  return this.deleteOne({ token: hashedToken });
};

// Delete all sessions for a user (used on password change)
// Optionally exclude a specific token (to keep current session alive)
sessionSchema.statics.deleteAllForUser = async function (userId, excludeToken) {
  const filter = { userId };
  if (excludeToken) {
    const hashedExclude = hashToken(excludeToken);
    filter.token = { $ne: hashedExclude };
  }
  return this.deleteMany(filter);
};

const Session = mongoose.model('Session', sessionSchema);

// Export both the model and the hashToken function for use elsewhere
module.exports = Session;
module.exports.hashToken = hashToken;