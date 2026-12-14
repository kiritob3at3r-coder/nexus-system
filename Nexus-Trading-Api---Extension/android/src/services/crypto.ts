/**
 * Crypto module for AES-GCM encryption
 * Must match extension implementation exactly for API compatibility
 *
 * Uses @noble/ciphers for proper AES-GCM (same algorithm as WebCrypto)
 * Uses @noble/hashes for PBKDF2 and SHA-256
 */

import { gcm } from '@noble/ciphers/aes';
import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';
import { hmac } from '@noble/hashes/hmac';
import * as ExpoCrypto from 'expo-crypto';

// PBKDF2 iterations - must match extension (100000)
const PBKDF2_ITERATIONS = 100000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const KEY_LENGTH = 32; // 256 bits
const AUTH_TAG_LENGTH = 16;

export interface EncryptedData {
  encrypted: string;
  iv: string;
  salt: string;
  authTag: string;
}

export interface NonceEncryptedData {
  encrypted: string;
  iv: string;
  authTag: string;
}

/**
 * Convert Uint8Array to hex string
 */
export function toHex(buffer: Uint8Array | ArrayBuffer): string {
  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Convert hex string to Uint8Array
 */
export function fromHex(hex: string): Uint8Array {
  const result = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    result[i / 2] = parseInt(hex.substr(i, 2), 16);
  }
  return result;
}

/**
 * Generate random bytes using expo-crypto
 */
async function randomBytes(length: number): Promise<Uint8Array> {
  return await ExpoCrypto.getRandomBytesAsync(length);
}

/**
 * Derive encryption key using PBKDF2-SHA256
 * Matches extension's deriveKey function
 */
function deriveKey(password: string, salt: Uint8Array): Uint8Array {
  const passwordBytes = new TextEncoder().encode(password);
  return pbkdf2(sha256, passwordBytes, salt, {
    c: PBKDF2_ITERATIONS,
    dkLen: KEY_LENGTH,
  });
}

/**
 * Encrypt plaintext with password using AES-256-GCM
 * Matches extension Crypto.encrypt()
 */
export async function encrypt(
  plaintext: string,
  password: string
): Promise<EncryptedData> {
  const salt = await randomBytes(SALT_LENGTH);
  const iv = await randomBytes(IV_LENGTH);
  const key = deriveKey(password, salt);
  const plaintextBuffer = new TextEncoder().encode(plaintext);

  // AES-GCM encrypt (returns ciphertext + authTag concatenated)
  const aes = gcm(key, iv);
  const encrypted = aes.encrypt(plaintextBuffer);

  // encrypted includes authTag at the end (last 16 bytes)
  // This matches WebCrypto behavior exactly
  const authTag = encrypted.slice(encrypted.length - AUTH_TAG_LENGTH);

  return {
    encrypted: toHex(encrypted), // ciphertext + authTag
    iv: toHex(iv),
    salt: toHex(salt),
    authTag: toHex(authTag),
  };
}

/**
 * Decrypt ciphertext with password
 * Matches extension Crypto.decrypt()
 */
export async function decrypt(
  data: EncryptedData,
  password: string
): Promise<string> {
  const { encrypted, iv, salt } = data;

  if (!encrypted || !iv || !salt) {
    throw new Error('Missing encryption data');
  }

  const encryptedBytes = fromHex(encrypted);
  const ivBytes = fromHex(iv);
  const saltBytes = fromHex(salt);

  const key = deriveKey(password, saltBytes);

  // AES-GCM decrypt (expects ciphertext + authTag concatenated)
  const aes = gcm(key, ivBytes);
  const decrypted = aes.decrypt(encryptedBytes);

  return new TextDecoder().decode(decrypted);
}

/**
 * Encrypt data with nonce for API requests
 * Matches extension Crypto.encryptWithNonce()
 *
 * Key derivation: SHA-256(nonce)
 * Algorithm: AES-256-GCM
 */
export async function encryptWithNonce(
  plaintext: string,
  nonce: string
): Promise<string> {
  const nonceBytes = fromHex(nonce);

  // Derive key: SHA-256 of nonce bytes (matches extension)
  const key = sha256(nonceBytes);

  const iv = await randomBytes(IV_LENGTH);
  const plaintextBuffer = new TextEncoder().encode(plaintext);

  // AES-GCM encrypt
  const aes = gcm(key, iv);
  const encrypted = aes.encrypt(plaintextBuffer);

  // Split ciphertext and authTag
  const ciphertext = encrypted.slice(0, encrypted.length - AUTH_TAG_LENGTH);
  const authTag = encrypted.slice(encrypted.length - AUTH_TAG_LENGTH);

  const result: NonceEncryptedData = {
    encrypted: toHex(ciphertext),
    iv: toHex(iv),
    authTag: toHex(authTag),
  };

  return JSON.stringify(result);
}

/**
 * Create HMAC-SHA256 signature
 * Matches extension Crypto.sign()
 */
export async function sign(message: string, secret: string): Promise<string> {
  const messageBytes = new TextEncoder().encode(message);
  const secretBytes = new TextEncoder().encode(secret);
  const signature = hmac(sha256, secretBytes, messageBytes);
  return '0x' + toHex(signature);
}

/**
 * Generate random bytes as hex
 */
export async function randomHex(length: number): Promise<string> {
  const bytes = await randomBytes(length);
  return toHex(bytes);
}

/**
 * Clear sensitive data from memory
 */
export function clearSensitiveData(data: string | Uint8Array | null): null {
  if (data instanceof Uint8Array) {
    data.fill(0);
  }
  return null;
}

export const Crypto = {
  encrypt,
  decrypt,
  encryptWithNonce,
  sign,
  toHex,
  fromHex,
  randomHex,
  clearSensitiveData,
};

export default Crypto;
