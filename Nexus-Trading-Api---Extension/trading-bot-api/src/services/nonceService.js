/**
 * Nonce Service
 * Provides one-time nonce generation for secure password transmission
 * and encryption/decryption utilities using AES-256-GCM
 */

const crypto = require('crypto');
const Nonce = require('../models/Nonce');
const logger = require('../utils/logger');

// Constants
const NONCE_TTL_SECONDS = 60; // Nonce expires in 60 seconds
const NONCE_LENGTH = 32; // 32 bytes = 256 bits

/**
 * Generate a cryptographically secure random nonce
 * @returns {string} Hex-encoded nonce
 */
function generateRandomNonce() {
  return crypto.randomBytes(NONCE_LENGTH).toString('hex');
}

/**
 * Create and store a new nonce for a user
 * @param {string} userId - The user's ID (from JWT)
 * @returns {Promise<{nonceId: string, nonce: string, expiresAt: Date}>}
 */
async function createNonce(userId) {
  const nonce = generateRandomNonce();
  const expiresAt = new Date(Date.now() + NONCE_TTL_SECONDS * 1000);

  const nonceDoc = await Nonce.create({
    nonce,
    userId,
    used: false,
    expiresAt
  });

  logger.debug('Nonce created', { userId, nonceId: nonceDoc._id, expiresIn: NONCE_TTL_SECONDS });

  return {
    nonceId: nonceDoc._id.toString(),
    nonce: nonceDoc.nonce,
    expiresAt: nonceDoc.expiresAt
  };
}

/**
 * Validate and consume a nonce (marks it as used)
 * @param {string} nonceValue - The nonce value to validate
 * @param {string} userId - The user's ID (must match)
 * @returns {Promise<{valid: boolean, error?: string}>}
 */
async function validateAndConsumeNonce(nonceValue, userId) {
  if (!nonceValue || !userId) {
    return { valid: false, error: 'Missing nonce or userId' };
  }

  // Find the nonce
  const nonceDoc = await Nonce.findOne({
    nonce: nonceValue,
    userId,
    used: false
  });

  if (!nonceDoc) {
    logger.warn('Nonce validation failed: not found or already used', { userId });
    return { valid: false, error: 'Invalid or expired nonce' };
  }

  // Check if expired
  if (new Date() > nonceDoc.expiresAt) {
    logger.warn('Nonce validation failed: expired', { userId, nonceId: nonceDoc._id });
    // Mark as used anyway to prevent future attempts
    await Nonce.updateOne({ _id: nonceDoc._id }, { used: true });
    return { valid: false, error: 'Nonce expired' };
  }

  // Mark as used (atomic operation to prevent race conditions)
  const result = await Nonce.updateOne(
    { _id: nonceDoc._id, used: false },
    { used: true }
  );

  if (result.modifiedCount === 0) {
    // Race condition - nonce was used by another request
    logger.warn('Nonce validation failed: race condition', { userId, nonceId: nonceDoc._id });
    return { valid: false, error: 'Nonce already used' };
  }

  logger.debug('Nonce validated and consumed', { userId, nonceId: nonceDoc._id });
  return { valid: true };
}

/**
 * Encrypt a password using a nonce
 * Uses AES-256-GCM for authenticated encryption
 *
 * @param {string} password - The plaintext password
 * @param {string} nonce - The hex-encoded nonce (64 chars = 32 bytes)
 * @returns {string} JSON string containing encrypted data
 */
function encryptPassword(password, nonce) {
  // Derive a key from the nonce using SHA-256
  // Convert hex nonce to bytes first (must match extension's crypto.js)
  const key = crypto.createHash('sha256').update(Buffer.from(nonce, 'hex')).digest();

  // Generate a random IV for this encryption
  const iv = crypto.randomBytes(12); // 96 bits for GCM

  // Create cipher
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  // Encrypt
  let encrypted = cipher.update(password, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  // Get auth tag
  const authTag = cipher.getAuthTag();

  // Return as JSON string
  return JSON.stringify({
    encrypted,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex')
  });
}

/**
 * Decrypt a password using a nonce
 *
 * @param {string} encryptedData - JSON string from encryptPassword
 * @param {string} nonce - The hex-encoded nonce used for encryption
 * @returns {string} The decrypted password
 * @throws {Error} If decryption fails
 */
function decryptPassword(encryptedData, nonce) {
  try {
    // Parse the encrypted data
    const { encrypted, iv, authTag } = JSON.parse(encryptedData);

    // Derive the same key from the nonce
    // Convert hex nonce to bytes first (must match extension's crypto.js)
    const key = crypto.createHash('sha256').update(Buffer.from(nonce, 'hex')).digest();

    // Create decipher
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));

    // Decrypt
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  } catch (error) {
    logger.error('Password decryption failed', error);
    throw new Error('Failed to decrypt password: invalid or tampered data');
  }
}

/**
 * Clean up expired nonces (called periodically)
 * Note: MongoDB TTL index handles this automatically, but this can be called manually
 */
async function cleanupExpiredNonces() {
  const result = await Nonce.deleteMany({
    $or: [
      { expiresAt: { $lt: new Date() } },
      { used: true, createdAt: { $lt: new Date(Date.now() - 300000) } } // Delete used nonces older than 5 min
    ]
  });

  if (result.deletedCount > 0) {
    logger.debug('Cleaned up expired nonces', { count: result.deletedCount });
  }

  return result.deletedCount;
}

module.exports = {
  createNonce,
  validateAndConsumeNonce,
  encryptPassword,
  decryptPassword,
  cleanupExpiredNonces,
  NONCE_TTL_SECONDS
};
