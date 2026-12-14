/**
 * Encryption Utilities
 *
 * Shared encryption/decryption functions for wallet private keys
 * Uses AES-256-GCM with PBKDF2 key derivation
 */

const crypto = require('crypto');

const PBKDF2_ITERATIONS = 100000;
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 16;
const SALT_LENGTH = 32;

/**
 * Encrypt a private key using AES-256-GCM
 * @param {string} privateKey - The plaintext private key
 * @param {string} password - The master password for encryption
 * @returns {{encrypted: string, iv: string, salt: string, authTag: string}}
 */
function encryptPrivateKey(privateKey, password) {
  try {
    const iv = crypto.randomBytes(IV_LENGTH);
    const salt = crypto.randomBytes(SALT_LENGTH);
    const key = crypto.pbkdf2Sync(password, salt, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    let encrypted = cipher.update(privateKey, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag();

    return {
      encrypted,
      iv: iv.toString('hex'),
      salt: salt.toString('hex'),
      authTag: authTag.toString('hex')
    };
  } catch (error) {
    throw new Error(`Encryption failed: ${error.message}`);
  }
}

/**
 * Decrypt an encrypted private key
 * @param {{encrypted: string, iv: string, salt: string, authTag: string}} encryptedData
 * @param {string} password - The master password for decryption
 * @returns {string} The decrypted private key
 */
function decryptPrivateKey(encryptedData, password) {
  try {
    const { encrypted, iv, salt, authTag } = encryptedData;
    const key = crypto.pbkdf2Sync(password, Buffer.from(salt, 'hex'), PBKDF2_ITERATIONS, KEY_LENGTH, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (error) {
    throw new Error(`Decryption failed: ${error.message}`);
  }
}

/**
 * Verify if encrypted data has valid structure
 * @param {object} encryptedData
 * @returns {boolean}
 */
function isValidEncryptedData(encryptedData) {
  if (!encryptedData || typeof encryptedData !== 'object') return false;
  const { encrypted, iv, salt, authTag } = encryptedData;
  return (
    typeof encrypted === 'string' && encrypted.length > 0 &&
    typeof iv === 'string' && iv.length === IV_LENGTH * 2 &&
    typeof salt === 'string' && salt.length === SALT_LENGTH * 2 &&
    typeof authTag === 'string' && authTag.length === 32 // 16 bytes = 32 hex chars
  );
}

module.exports = {
  encryptPrivateKey,
  decryptPrivateKey,
  isValidEncryptedData,
  PBKDF2_ITERATIONS,
};
