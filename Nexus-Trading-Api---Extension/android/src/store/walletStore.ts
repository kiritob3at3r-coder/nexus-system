/**
 * Wallet Store - Zustand state management for wallets
 */

import { create } from 'zustand';
import { api, APIError } from '@/services/api';
import Storage, { STORAGE_KEYS } from '@/services/storage';
import type { Wallet, WalletBalance, Holding, Transaction } from '@/types';

interface WalletState {
  wallets: Wallet[];
  selectedWallet: Wallet | null;
  selectedChain: string;
  balance: WalletBalance | null;
  holdings: Holding[];
  transactions: Transaction[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
}

interface WalletActions {
  loadWallets: () => Promise<void>;
  selectWallet: (wallet: Wallet) => Promise<void>;
  selectChain: (chain: string) => Promise<void>;
  refreshBalance: () => Promise<void>;
  loadHoldings: (page?: number) => Promise<void>;
  loadTransactions: (limit?: number, offset?: number) => Promise<void>;
  executeBuy: (
    tokenAddress: string,
    amount: string,
    slippage: number,
    tokenSymbol?: string,
    pairAddress?: string
  ) => Promise<{ success: boolean; hash?: string; error?: string }>;
  executeSell: (
    tokenAddress: string,
    percentage: number,
    slippage: number,
    tokenSymbol?: string,
    pairAddress?: string
  ) => Promise<{ success: boolean; hash?: string; error?: string }>;
  authorizeWalletForOrders: (walletId: string, password: string) => Promise<{ success: boolean; error?: string }>;
  revokeWalletOrders: (walletId: string) => Promise<{ success: boolean; error?: string }>;
  clearError: () => void;
}

type WalletStore = WalletState & WalletActions;

const initialState: WalletState = {
  wallets: [],
  selectedWallet: null,
  selectedChain: 'ethereum',
  balance: null,
  holdings: [],
  transactions: [],
  isLoading: false,
  isRefreshing: false,
  error: null,
};

export const useWalletStore = create<WalletStore>((set, get) => ({
  ...initialState,

  loadWallets: async () => {
    try {
      set({ isLoading: true, error: null });

      const { wallets } = await api.listWallets();
      console.log('[WalletStore] Loaded wallets:', wallets.map(w => ({ id: w.id, name: w.name, type: typeof w.id })));
      set({ wallets });

      // Load selected wallet from storage or use primary
      const savedWalletId = await Storage.get(STORAGE_KEYS.SELECTED_WALLET);
      const savedChain = await Storage.get(STORAGE_KEYS.SELECTED_CHAIN);

      let selectedWallet: Wallet | null = null;

      if (savedWalletId) {
        selectedWallet = wallets.find((w) => w.id === savedWalletId) || null;
      }

      if (!selectedWallet) {
        selectedWallet = wallets.find((w) => w.isPrimary) || wallets[0] || null;
      }

      set({
        selectedWallet,
        selectedChain: savedChain || 'ethereum',
        isLoading: false,
      });

      // Load balance for selected wallet
      if (selectedWallet) {
        get().refreshBalance();
      }
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to load wallets';
      set({ error: message, isLoading: false });
    }
  },

  selectWallet: async (wallet: Wallet) => {
    console.log('[WalletStore] Selecting wallet:', wallet.id, wallet.name);
    set({ selectedWallet: wallet, balance: null });
    await Storage.set(STORAGE_KEYS.SELECTED_WALLET, String(wallet.id));
    await get().refreshBalance();
  },

  selectChain: async (chain: string) => {
    set({ selectedChain: chain, balance: null });
    await Storage.set(STORAGE_KEYS.SELECTED_CHAIN, String(chain));
    get().refreshBalance();
  },

  refreshBalance: async () => {
    const { selectedWallet } = get();
    if (!selectedWallet) {
      console.log('[WalletStore] No wallet selected for balance refresh');
      return;
    }

    try {
      set({ isRefreshing: true });
      const walletId = String(selectedWallet.id);
      console.log('[WalletStore] Fetching balance for wallet:', walletId);
      const balance = await api.getBalance(walletId);
      console.log('[WalletStore] Balance received:', balance);
      set({ balance, isRefreshing: false });
    } catch (error) {
      console.error('[WalletStore] Balance fetch error:', error);
      set({ isRefreshing: false });
    }
  },

  loadHoldings: async (page = 1) => {
    const { selectedWallet, selectedChain } = get();

    try {
      set({ isLoading: true, error: null });

      const { holdings } = await api.getPortfolio(
        selectedChain,
        selectedWallet?.id,
        page,
        20
      );

      set({ holdings, isLoading: false });
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to load holdings';
      set({ error: message, isLoading: false });
    }
  },

  loadTransactions: async (limit = 50, offset = 0) => {
    const { selectedWallet, selectedChain } = get();

    try {
      set({ isLoading: true, error: null });

      const { transactions } = await api.getTxHistory(
        selectedWallet?.id,
        selectedChain,
        limit,
        offset
      );

      set({ transactions, isLoading: false });
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to load transactions';
      set({ error: message, isLoading: false });
    }
  },

  executeBuy: async (tokenAddress, amount, slippage, tokenSymbol?: string, pairAddress?: string) => {
    const { selectedWallet, selectedChain } = get();

    if (!selectedWallet) {
      return { success: false, error: 'No wallet selected' };
    }

    // Get stored password (like extension does)
    const password = await Storage.get(STORAGE_KEYS.PASSWORD);
    if (!password) {
      return { success: false, error: 'Please login again' };
    }

    try {
      set({ isLoading: true, error: null });

      const result = await api.executeBuy({
        walletId: selectedWallet.id,
        chain: selectedChain,
        tokenAddress,
        pairAddress,
        amountIn: amount,  // Backend expects amountIn
        slippage,
        password,
        tokenSymbol,
        tokenDecimals: selectedChain === 'solana' ? 9 : 18,
      });

      set({ isLoading: false });

      // Refresh balance after trade
      setTimeout(() => get().refreshBalance(), 2000);

      return result;
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Buy failed';
      set({ error: message, isLoading: false });
      return { success: false, error: message };
    }
  },

  executeSell: async (tokenAddress, percentage, slippage, tokenSymbol?: string, pairAddress?: string) => {
    const { selectedWallet, selectedChain } = get();

    if (!selectedWallet) {
      return { success: false, error: 'No wallet selected' };
    }

    // Get stored password (like extension does)
    const password = await Storage.get(STORAGE_KEYS.PASSWORD);
    if (!password) {
      return { success: false, error: 'Please login again' };
    }

    try {
      set({ isLoading: true, error: null });

      const result = await api.executeSell({
        walletId: selectedWallet.id,
        chain: selectedChain,
        tokenAddress,
        pairAddress,
        sellPercent: percentage,  // Backend expects sellPercent
        slippage,
        password,
        tokenSymbol,
      });

      set({ isLoading: false });

      // Refresh balance after trade
      setTimeout(() => get().refreshBalance(), 2000);

      return result;
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Sell failed';
      set({ error: message, isLoading: false });
      return { success: false, error: message };
    }
  },

  authorizeWalletForOrders: async (walletId, password) => {
    try {
      await api.authorizeWalletOrders(walletId, password);
      await get().loadWallets();
      return { success: true };
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to authorize wallet';
      return { success: false, error: message };
    }
  },

  revokeWalletOrders: async (walletId) => {
    try {
      await api.revokeWalletOrders(walletId);
      await get().loadWallets();
      return { success: true };
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to revoke authorization';
      return { success: false, error: message };
    }
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useWalletStore;
