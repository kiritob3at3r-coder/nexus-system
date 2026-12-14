/**
 * Order Store - Zustand state management for limit orders
 */

import { create } from 'zustand';
import { api, APIError } from '@/services/api';
import type { Order, CreateOrderRequest } from '@/types';

interface CurrentToken {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  priceUsd: number;
  marketCap: number;
  pairAddress?: string;
  dexId?: string;
  dexVersion?: string;
  quoteToken?: { address: string; symbol: string };
  labels?: string[];
  nativePriceUsd?: number;
  tokenBalance?: number;
  tokenBalanceUsd?: number;
}

interface OrderState {
  activeOrders: Order[];
  historyOrders: Order[];
  isLoading: boolean;
  error: string | null;
  currentToken: CurrentToken | null;
}

interface OrderActions {
  loadActiveOrders: () => Promise<void>;
  loadHistoryOrders: () => Promise<void>;
  createOrder: (req: CreateOrderRequest) => Promise<{ success: boolean; error?: string }>;
  cancelOrder: (orderId: string) => Promise<{ success: boolean; error?: string }>;
  setCurrentToken: (token: CurrentToken | null) => void;
  clearError: () => void;
}

type OrderStore = OrderState & OrderActions;

const initialState: OrderState = {
  activeOrders: [],
  historyOrders: [],
  isLoading: false,
  error: null,
  currentToken: null,
};

export const useOrderStore = create<OrderStore>((set, get) => ({
  ...initialState,

  loadActiveOrders: async () => {
    try {
      set({ isLoading: true, error: null });
      const { orders } = await api.getOrders({ status: 'active', limit: 100 });
      set({ activeOrders: orders, isLoading: false });
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to load orders';
      set({ error: message, isLoading: false });
    }
  },

  loadHistoryOrders: async () => {
    try {
      set({ isLoading: true, error: null });
      const { orders } = await api.getOrders({ limit: 50 });
      const history = orders.filter((o) => o.status !== 'active');
      set({ historyOrders: history, isLoading: false });
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to load order history';
      set({ error: message, isLoading: false });
    }
  },

  createOrder: async (req: CreateOrderRequest) => {
    try {
      set({ isLoading: true, error: null });
      await api.createOrder(req);
      set({ isLoading: false });
      // Refresh active orders
      get().loadActiveOrders();
      return { success: true };
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to create order';
      set({ error: message, isLoading: false });
      return { success: false, error: message };
    }
  },

  cancelOrder: async (orderId: string) => {
    try {
      await api.cancelOrder(orderId);
      // Refresh lists
      get().loadActiveOrders();
      return { success: true };
    } catch (error) {
      const message = error instanceof APIError ? error.message : 'Failed to cancel order';
      set({ error: message });
      return { success: false, error: message };
    }
  },

  setCurrentToken: (token) => {
    set({ currentToken: token });
  },

  clearError: () => {
    set({ error: null });
  },
}));

export default useOrderStore;
