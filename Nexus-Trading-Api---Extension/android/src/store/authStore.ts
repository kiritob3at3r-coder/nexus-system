/**
 * Auth Store - Zustand state management for authentication
 */

import { create } from 'zustand';
import { api, APIError } from '@/services/api';
import Storage, { STORAGE_KEYS } from '@/services/storage';
import type { User, LoginResponse } from '@/types';

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isInitialized: boolean;
  requires2FA: boolean;
  requiresPassword: boolean;
  error: string | null;
}

interface AuthActions {
  initialize: () => Promise<void>;
  login: (email: string, password: string) => Promise<LoginResponse>;
  register: (email: string, password: string, confirmPassword: string, username?: string) => Promise<LoginResponse>;
  verify2FA: (code: string) => Promise<void>;
  setPassword: (password: string, confirmPassword: string) => Promise<void>;
  logout: () => Promise<void>;
  setToken: (token: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  clearError: () => void;
}

type AuthStore = AuthState & AuthActions;

const initialState: AuthState = {
  user: null,
  token: null,
  isAuthenticated: false,
  isLoading: false,
  isInitialized: false,
  requires2FA: false,
  requiresPassword: false,
  error: null,
};

export const useAuthStore = create<AuthStore>((set, get) => ({
  ...initialState,

  initialize: async () => {
    try {
      set({ isLoading: true });

      // Check for stored token
      const token = await Storage.get(STORAGE_KEYS.TOKEN);
      if (!token) {
        set({ isInitialized: true, isLoading: false });
        return;
      }

      // Validate token by fetching user
      set({ token });
      const { user } = await api.getMe();

      set({
        user,
        token,
        isAuthenticated: true,
        isInitialized: true,
        isLoading: false,
      });
    } catch (error) {
      // Token invalid, clear it
      await Storage.remove(STORAGE_KEYS.TOKEN);
      set({
        ...initialState,
        isInitialized: true,
      });
    }
  },

  login: async (email: string, password: string) => {
    try {
      set({ isLoading: true, error: null });

      const response = await api.login(email, password);

      if (response.requiresPassword) {
        set({ requiresPassword: true, isLoading: false });
        return response;
      }

      if (response.token) {
        await get().setToken(response.token);
        // Store password for trade operations (like extension does)
        await Storage.set(STORAGE_KEYS.PASSWORD, password);

        // Check if 2FA is enabled (like extension does after login)
        try {
          const twoFAStatus = await api.get2FAStatus();
          if (twoFAStatus.enabled) {
            set({ requires2FA: true, isLoading: false });
            return { ...response, requires2FA: true };
          }
        } catch (e) {
          // If 2FA check fails, proceed without 2FA
          console.log('[Auth] 2FA status check failed:', e);
        }

        if (response.user) {
          set({ user: response.user, isAuthenticated: true });
        }
      }

      set({ isLoading: false });
      return response;
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Login failed';
      set({ error: message, isLoading: false });
      throw error;
    }
  },

  register: async (email: string, password: string, confirmPassword: string, username?: string) => {
    try {
      set({ isLoading: true, error: null });

      const response = await api.register(email, password, confirmPassword, username);

      if (response.token) {
        await get().setToken(response.token);
        // Store password for trade operations
        await Storage.set(STORAGE_KEYS.PASSWORD, password);

        if (response.user) {
          set({ user: response.user, isAuthenticated: true });
        }
      }

      set({ isLoading: false });
      return response;
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Registration failed';
      set({ error: message, isLoading: false });
      throw error;
    }
  },

  verify2FA: async (code: string) => {
    try {
      set({ isLoading: true, error: null });

      const response = await api.verify2FALogin(code);

      // Check for success (extension pattern) - we already have token from login
      if (response.success || response.token) {
        if (response.token) {
          await get().setToken(response.token);
        }
        if (response.user) {
          set({ user: response.user });
        }
        set({
          isAuthenticated: true,
          requires2FA: false,
          isLoading: false,
        });
      } else {
        throw new Error('Invalid 2FA code');
      }
    } catch (error) {
      const message = error instanceof APIError ? error.message : '2FA verification failed';
      set({ error: message, isLoading: false });
      throw error;
    }
  },

  setPassword: async (password: string, confirmPassword: string) => {
    try {
      set({ isLoading: true, error: null });

      await api.setPassword(password, confirmPassword);

      // After setting password, user should be able to continue
      set({
        requiresPassword: false,
        isAuthenticated: true,
        isLoading: false,
      });
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to set password';
      set({ error: message, isLoading: false });
      throw error;
    }
  },

  logout: async () => {
    try {
      await api.logout();
    } catch {
      // Ignore logout errors
    } finally {
      // Only clear auth data, preserve settings (selected wallet, chain, slippage, etc.)
      await Storage.clearAuth();
      set(initialState);
      set({ isInitialized: true });
    }
  },

  setToken: async (token: string) => {
    await Storage.set(STORAGE_KEYS.TOKEN, token);
    set({ token });
  },

  refreshUser: async () => {
    try {
      const { user } = await api.getMe();
      set({ user });
    } catch (error) {
      // If refresh fails, logout
      await get().logout();
    }
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useAuthStore;
