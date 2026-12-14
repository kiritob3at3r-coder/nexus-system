/**
 * Grok Store - Zustand state management for Grok AI
 * Matches extension's aiState pattern
 */

import { create } from 'zustand';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Full token data structure matching DexScreener API and backend expectations
interface TokenData {
  baseToken: {
    address: string;
    symbol: string;
    name: string;
  };
  quoteToken?: {
    address?: string;
    symbol?: string;
    name?: string;
  };
  chainId: string;
  dexId?: string;
  pairAddress?: string;
  priceUsd: string;
  priceNative: string;
  priceChange?: {
    m5?: number;
    h1?: number;
    h6?: number;
    h24?: number;
  };
  volume?: {
    m5?: number;
    h1?: number;
    h6?: number;
    h24?: number;
  };
  txns?: {
    m5?: { buys: number; sells: number };
    h1?: { buys: number; sells: number };
    h6?: { buys: number; sells: number };
    h24?: { buys: number; sells: number };
  };
  liquidity?: {
    usd?: number;
    base?: number;
    quote?: number;
  };
  marketCap?: number;
  fdv?: number;
  pairCreatedAt?: string;
  info?: {
    websites?: Array<{ label?: string; url: string }>;
    socials?: Array<{ type: string; url: string }>;
  };
  labels?: string[];
}

interface GrokState {
  isConfigured: boolean;
  isLoading: boolean;
  conversationHistory: ChatMessage[];
  currentTokenAddress: string | null;
  currentTokenData: TokenData | null;
}

interface GrokActions {
  setConfigured: (configured: boolean) => void;
  setLoading: (loading: boolean) => void;
  setTokenData: (tokenData: TokenData | null) => void;
  addMessage: (message: ChatMessage) => void;
  clearHistory: () => void;
  checkTokenChanged: (address: string | null) => boolean;
  reset: () => void;
}

type GrokStore = GrokState & GrokActions;

const initialState: GrokState = {
  isConfigured: false,
  isLoading: false,
  conversationHistory: [],
  currentTokenAddress: null,
  currentTokenData: null,
};

export const useGrokStore = create<GrokStore>((set, get) => ({
  ...initialState,

  setConfigured: (configured: boolean) => {
    set({ isConfigured: configured });
  },

  setLoading: (loading: boolean) => {
    set({ isLoading: loading });
  },

  setTokenData: (tokenData: TokenData | null) => {
    const state = get();
    const newAddress = tokenData?.baseToken?.address?.toLowerCase() || null;
    const currentAddress = state.currentTokenAddress?.toLowerCase() || null;

    // If token changed, clear conversation history
    if (newAddress !== currentAddress) {
      set({
        currentTokenAddress: tokenData?.baseToken?.address || null,
        currentTokenData: tokenData,
        conversationHistory: [],
      });
    } else {
      // Same token, just update data
      set({ currentTokenData: tokenData });
    }
  },

  addMessage: (message: ChatMessage) => {
    set((state) => ({
      conversationHistory: [...state.conversationHistory, message],
    }));
  },

  clearHistory: () => {
    set({ conversationHistory: [] });
  },

  checkTokenChanged: (address: string | null) => {
    const state = get();
    const newAddress = address?.toLowerCase() || null;
    const currentAddress = state.currentTokenAddress?.toLowerCase() || null;
    return newAddress !== currentAddress;
  },

  reset: () => {
    set(initialState);
  },
}));

export default useGrokStore;
