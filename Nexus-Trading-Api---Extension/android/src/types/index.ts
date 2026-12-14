/**
 * TypeScript type definitions
 */

// User & Auth types
export interface UserTradingStats {
  totalTrades: number;
  totalVolume: number;
}

export interface User {
  id: string;
  email: string;
  username?: string;
  role: 'user' | 'admin' | 'superadmin';
  authMethod: 'email' | 'google';
  twoFactorEnabled: boolean;
  createdAt: string;
  trading?: UserTradingStats;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
}

// Admin types
export interface AdminFeeStats {
  totalTrades: number;
  totalVolume: number;
  totalFees: number;
  exemptUsers: number;
}

export interface AdminUser {
  _id: string;
  email: string;
  username?: string;
  role: string;
  feeExempt: boolean;
  feeExemptReason?: string;
  customFeePercent?: number;
  totalTrades: number;
  totalVolume?: number;
  createdAt: string;
  lastLogin?: string;
}

export interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  requires2FA: boolean;
  requiresPassword: boolean;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginResponse {
  token?: string;
  user?: User;
  requires2FA?: boolean;
  requiresPassword?: boolean;
  message?: string;
}

// Wallet types
export interface Wallet {
  id: string;
  name: string;
  address: string;
  type: 'EVM' | 'SOLANA';
  isPrimary: boolean;
  orderAuthorized?: boolean;
  createdAt: string;
}

export interface ChainNativeBalance {
  coin: string;
  balance: string | number;
  priceUsd: number;
  usdValue: number;
}

export interface ChainBalance {
  native: ChainNativeBalance;
  tokens: TokenBalance[];
  totalUsd: number;
  error?: string;
}

export interface WalletBalance {
  id?: string;
  name?: string;
  address?: string;
  type?: 'EVM' | 'SOLANA';
  chainBalances: Record<string, ChainBalance>;
  totalUsdValue: number;
  cached?: boolean;
  lastUpdated?: string;
  cacheExpiry?: string;
}

// Legacy format for backwards compatibility
export interface SimpleWalletBalance {
  native: string;
  nativeUsd?: number;
  tokens?: TokenBalance[];
}

export interface TokenBalance {
  address: string;
  symbol: string;
  name: string;
  balance: string;
  decimals: number;
  usdValue?: number;
}

// Transaction types
export interface Transaction {
  id: string;
  hash: string;
  type: 'buy' | 'sell';
  status: 'pending' | 'confirmed' | 'failed';
  chain: string;
  walletId: string;
  tokenAddress: string;
  tokenSymbol?: string;
  tokenName?: string;
  nativeSymbol?: string;
  amountIn: string;
  amountOut: string;
  amountInFormatted?: string;
  amountOutFormatted?: string;
  fee?: string;
  gasCostUsd?: number;
  explorerUrl?: string;
  createdAt: string;
  updatedAt?: string;
  confirmedAt?: string;
}

export interface BuyRequest {
  walletId: string;
  chain: string;
  tokenAddress: string;
  pairAddress?: string;
  amountIn: string;  // Amount in native currency (ETH, BNB, etc.)
  slippage: number;
  password: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
}

export interface SellRequest {
  walletId: string;
  chain: string;
  tokenAddress: string;
  pairAddress?: string;
  sellPercent: number;  // Percentage to sell (1-100)
  slippage: number;
  password: string;
  tokenSymbol?: string;
}

export interface TradeResponse {
  success: boolean;
  hash?: string;
  message?: string;
  error?: string;
}

// Portfolio types
export interface Holding {
  id: string;
  _id?: string;  // Backend uses _id
  walletId: string;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenName: string;
  balance: string;           // Raw balance in wei
  balanceFormatted?: string; // Human readable balance from backend
  tokenDecimals?: number;    // Backend uses tokenDecimals
  decimals?: number;         // Alias for compatibility
  priceUsd?: number;         // Price per token in USD
  valueUsd?: number;         // Total value in USD
  usdValue?: number;         // Alias for compatibility
  priceChange24h?: number;
  isHidden: boolean;
  isActive?: boolean;
}

export interface PortfolioSummary {
  totalValue?: number;
  summary?: {
    totalHoldings: number;
    byChain: Record<string, number>;
  };
  holdings: Holding[];
  chains: Record<string, number>;
}

// Order types
export type OrderType = 'limit_buy' | 'limit_sell' | 'stop_loss';
export type OrderStatus = 'active' | 'executing' | 'filled' | 'failed' | 'cancelled' | 'expired';

export interface Order {
  _id: string;
  userId: string;
  walletId: string;
  type: OrderType;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenName?: string;
  tokenDecimals: number;
  pairAddress?: string;
  dexId?: string;
  dexVersion?: string;
  quoteToken?: { address: string; symbol: string };
  labels?: string[];
  triggerMarketCap: number;
  currentMarketCap?: number;
  triggerComparison: 'lte' | 'gte';
  trailingPercent?: number;
  trailingActive?: boolean;
  trailingPeakMcap?: number;
  amountIn: string;
  slippage: number;
  status: OrderStatus;
  executionTxHash?: string;
  executionMarketCap?: number;
  executionError?: string;
  estimatedOutput?: {
    nativeAmount?: number;
    nativeSymbol?: string;
    usdAmount?: number;
    tokensAmount?: number;
  };
  retryCount: number;
  transactionId?: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOrderRequest {
  walletId: string;
  type: OrderType;
  chain: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenName?: string;
  tokenDecimals?: number;
  pairAddress?: string;
  dexId?: string;
  dexVersion?: string;
  quoteToken?: { address: string; symbol: string };
  labels?: string[];
  triggerMarketCap: number;
  currentMarketCap?: number;
  trailingPercent?: number;
  amountIn: string;
  slippage?: number;
  password: string;
  expiresAt?: string;
}

// Settings types
export interface TradingSettings {
  defaultSlippage: number;
  defaultBuyAmount: number;
  quickBuyAmounts: number[];
  quickSellPercentages: number[];
  confirmBeforeTrade: boolean;
}

export interface AppSettings extends TradingSettings {
  biometricEnabled: boolean;
  notifications: boolean;
  theme: 'dark';
}

// API types
export interface ApiError {
  message: string;
  code?: string;
  retryAfter?: number;
}

export interface SecureData {
  encrypted: string;
  iv: string;
  authTag: string;
}

export interface NonceResponse {
  nonce: string;
}

// 2FA types
export interface TwoFASetup {
  secret: string;
  qrCode: string;
  backupCodes?: string[];
}

export interface TwoFAStatus {
  enabled: boolean;
  method?: 'authenticator';
}
