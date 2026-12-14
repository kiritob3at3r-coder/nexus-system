/**
 * Crypto shim for React Native
 * Provides minimal interface needed by axios
 */

import * as ExpoCrypto from 'expo-crypto';

// Minimal crypto interface for axios compatibility
export function randomBytes(size) {
  // This is a sync shim - axios doesn't await this
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return {
    toString: (encoding) => {
      if (encoding === 'hex') {
        return Array.from(bytes)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
      }
      return String.fromCharCode.apply(null, bytes);
    },
  };
}

export function createHash(algorithm) {
  let data = '';
  return {
    update(input) {
      data += input;
      return this;
    },
    digest(encoding) {
      // Return a mock hash - axios uses this for HTTP digest auth which we don't use
      const mockHash = 'a'.repeat(32);
      return encoding === 'hex' ? mockHash : Buffer.from(mockHash, 'hex');
    },
  };
}

export function createHmac(algorithm, key) {
  let data = '';
  return {
    update(input) {
      data += input;
      return this;
    },
    digest(encoding) {
      const mockHash = 'b'.repeat(32);
      return encoding === 'hex' ? mockHash : Buffer.from(mockHash, 'hex');
    },
  };
}

export default {
  randomBytes,
  createHash,
  createHmac,
};
