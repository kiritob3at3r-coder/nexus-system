/**
 * Settings Store - Zustand state management for app settings
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_SLIPPAGE, DEFAULT_BUY_AMOUNTS, SELL_PERCENTAGES } from '@/constants';

interface SettingsState {
  // Trading settings
  defaultSlippage: number;
  defaultBuyAmount: number;
  quickBuyAmounts: number[];
  quickSellPercentages: number[];
  confirmBeforeTrade: boolean;

  // App settings
  biometricEnabled: boolean;
  notifications: boolean;

  // 2FA
  twoFactorEnabled: boolean;
}

interface SettingsActions {
  setDefaultSlippage: (slippage: number) => void;
  setDefaultBuyAmount: (amount: number) => void;
  setQuickBuyAmounts: (amounts: number[]) => void;
  setQuickSellPercentages: (percentages: number[]) => void;
  setConfirmBeforeTrade: (confirm: boolean) => void;
  setBiometricEnabled: (enabled: boolean) => void;
  setNotifications: (enabled: boolean) => void;
  setTwoFactorEnabled: (enabled: boolean) => void;
  resetToDefaults: () => void;
}

type SettingsStore = SettingsState & SettingsActions;

const defaultState: SettingsState = {
  defaultSlippage: DEFAULT_SLIPPAGE,
  defaultBuyAmount: 0.1,
  quickBuyAmounts: DEFAULT_BUY_AMOUNTS,
  quickSellPercentages: SELL_PERCENTAGES,
  confirmBeforeTrade: true,
  biometricEnabled: false,
  notifications: true,
  twoFactorEnabled: false,
};

// Custom storage adapter for Zustand persist using SecureStore
const secureStorage = {
  getItem: async (name: string): Promise<string | null> => {
    try {
      return await SecureStore.getItemAsync(name);
    } catch {
      return null;
    }
  },
  setItem: async (name: string, value: string): Promise<void> => {
    try {
      await SecureStore.setItemAsync(name, value);
    } catch {
      // Ignore storage errors
    }
  },
  removeItem: async (name: string): Promise<void> => {
    try {
      await SecureStore.deleteItemAsync(name);
    } catch {
      // Ignore storage errors
    }
  },
};

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set) => ({
      ...defaultState,

      setDefaultSlippage: (slippage) => {
        set({ defaultSlippage: Math.max(0.1, Math.min(50, slippage)) });
      },

      setDefaultBuyAmount: (amount) => {
        set({ defaultBuyAmount: Math.max(0, amount) });
      },

      setQuickBuyAmounts: (amounts) => {
        set({ quickBuyAmounts: amounts.slice(0, 8) });
      },

      setQuickSellPercentages: (percentages) => {
        set({
          quickSellPercentages: percentages
            .filter((p) => p > 0 && p <= 100)
            .slice(0, 4),
        });
      },

      setConfirmBeforeTrade: (confirm) => {
        set({ confirmBeforeTrade: confirm });
      },

      setBiometricEnabled: (enabled) => {
        set({ biometricEnabled: enabled });
      },

      setNotifications: (enabled) => {
        set({ notifications: enabled });
      },

      setTwoFactorEnabled: (enabled) => {
        set({ twoFactorEnabled: enabled });
      },

      resetToDefaults: () => {
        set(defaultState);
      },
    }),
    {
      name: 'nexus-settings',
      storage: createJSONStorage(() => secureStorage),
    }
  )
);

export default useSettingsStore;
