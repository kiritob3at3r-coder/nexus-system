/**
 * Secure Storage Service
 * Wraps expo-secure-store for encrypted key-value storage
 */

import * as SecureStore from 'expo-secure-store';

// Storage keys
export const STORAGE_KEYS = {
  TOKEN: 'auth_token',
  USER: 'user_data',
  PASSWORD: 'replace_me',
  SETTINGS: 'app_settings',
  WALLETS: 'wallet_cache',
  SELECTED_WALLET: 'selected_wallet',
  SELECTED_CHAIN: 'selected_chain',
  BIOMETRIC_ENABLED: 'biometric_enabled',
  PENDING_TOKEN: 'pending_token',
} as const;

type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

/**
 * Store a value securely
 */
export async function set(key: StorageKey, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
  } catch (error) {
    console.error(`Storage set error for ${key}:`, error);
    throw error;
  }
}

/**
 * Retrieve a value from secure storage
 */
export async function get(key: StorageKey): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch (error) {
    console.error(`Storage get error for ${key}:`, error);
    return null;
  }
}

/**
 * Remove a value from secure storage
 */
export async function remove(key: StorageKey): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (error) {
    console.error(`Storage remove error for ${key}:`, error);
  }
}

/**
 * Store an object as JSON
 */
export async function setObject<T>(key: StorageKey, value: T): Promise<void> {
  await set(key, JSON.stringify(value));
}

/**
 * Retrieve and parse an object from storage
 */
export async function getObject<T>(key: StorageKey): Promise<T | null> {
  const value = await get(key);
  if (!value) return null;

  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

/**
 * Clear all app storage
 */
export async function clearAll(): Promise<void> {
  await Promise.all(
    Object.values(STORAGE_KEYS).map((key) => remove(key))
  );
}

/**
 * Clear only auth-related storage (preserves settings)
 */
export async function clearAuth(): Promise<void> {
  const authKeys = [
    STORAGE_KEYS.TOKEN,
    STORAGE_KEYS.USER,
    STORAGE_KEYS.PASSWORD,
    STORAGE_KEYS.PENDING_TOKEN,
  ];
  await Promise.all(authKeys.map((key) => remove(key)));
}

/**
 * Check if a key exists
 */
export async function exists(key: StorageKey): Promise<boolean> {
  const value = await get(key);
  return value !== null;
}

export const Storage = {
  KEYS: STORAGE_KEYS,
  get,
  set,
  remove,
  getObject,
  setObject,
  clearAll,
  clearAuth,
  exists,
};

export default Storage;
