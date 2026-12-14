/**
 * API Client
 * Matches extension API client implementation
 */

import axios, { AxiosError, AxiosInstance, AxiosRequestConfig } from 'axios';
import { API_BASE_URL } from '@/constants';
import { Crypto } from './crypto';
import Storage, { STORAGE_KEYS } from './storage';
import type {
  User,
  Wallet,
  WalletBalance,
  Transaction,
  Holding,
  PortfolioSummary,
  TwoFASetup,
  TwoFAStatus,
  LoginResponse,
  TradeResponse,
  BuyRequest,
  SellRequest,
  Order,
  CreateOrderRequest,
} from '@/types';

export class APIError extends Error {
  code: string | null;
  retryAfter: number | null;

  constructor(message: string, code: string | null = null, retryAfter: number | null = null) {
    super(message);
    this.name = 'APIError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

class API {
  private client: AxiosInstance;
  private baseUrl: string;

  constructor() {
    this.baseUrl = API_BASE_URL;
    this.client = axios.create({
      baseURL: this.baseUrl,
      headers: {
        'Content-Type': 'application/json',
      },
      timeout: 30000,
    });

    // Request interceptor to add auth token
    this.client.interceptors.request.use(async (config) => {
      const token = await Storage.get(STORAGE_KEYS.TOKEN);
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
      return config;
    });
  }

  private cleanErrorMessage(message: string | null, status: number): string {
    if (!message || message.startsWith('HTTP ')) {
      const errorMap: Record<number, string> = {
        400: 'Invalid request',
        401: 'Invalid credentials',
        403: 'Access denied',
        404: 'Not found',
        429: 'Too many attempts',
        500: 'Server error, try again',
        502: 'Server unavailable',
        503: 'Service unavailable',
      };
      return errorMap[status] || 'Something went wrong';
    }
    return message;
  }

  private async request<T>(
    method: string,
    endpoint: string,
    data?: Record<string, unknown>
  ): Promise<T> {
    try {
      const config: AxiosRequestConfig = {
        method,
        url: endpoint,
      };

      if (data) {
        config.data = data;
      }

      console.log(`[API] ${method} ${endpoint}`);
      const response = await this.client.request<T>(config);
      console.log(`[API] Response:`, response.status);
      return response.data;
    } catch (error) {
      if (error instanceof AxiosError) {
        const status = error.response?.status || 500;
        const responseData = error.response?.data as Record<string, unknown> | undefined;
        const message = responseData?.error || responseData?.message || null;
        const cleanMessage = this.cleanErrorMessage(
          typeof message === 'string' ? message : null,
          status
        );

        if (responseData?.code === 'ACCOUNT_LOCKED' && responseData?.retryAfter) {
          throw new APIError(
            cleanMessage,
            'ACCOUNT_LOCKED',
            responseData.retryAfter as number
          );
        }

        throw new APIError(
          cleanMessage,
          (responseData?.code as string) || null
        );
      }

      throw new APIError('Connection failed. Check your internet');
    }
  }

  /**
   * Request a nonce for secure operations
   */
  async requestNonce(): Promise<{ nonce: string }> {
    return this.request('POST', '/auth/request-nonce');
  }

  /**
   * Make a secure request with nonce-encrypted fields
   * Matches extension secureRequest pattern
   */
  async secureRequest<T>(
    method: string,
    endpoint: string,
    data: Record<string, unknown>,
    secureFields: string[] = ['password']
  ): Promise<T> {
    // Get nonce first
    const { nonce } = await this.requestNonce();

    // Encrypt secure fields
    const secureData: Record<string, string> = {};
    const cleanData = { ...data };

    for (const field of secureFields) {
      if (cleanData[field]) {
        secureData[field] = await Crypto.encryptWithNonce(
          cleanData[field] as string,
          nonce
        );
        delete cleanData[field];
      }
    }

    // Make request with encrypted data
    return this.request(method, endpoint, {
      ...cleanData,
      _nonce: nonce,
      _secureData: secureData,
    });
  }

  // =====================
  // Authentication
  // =====================

  async login(email: string, password: string): Promise<LoginResponse> {
    return this.request('POST', '/auth/login', { email, password });
  }

  async register(
    email: string,
    password: string,
    confirmPassword: string,
    username?: string
  ): Promise<LoginResponse> {
    return this.request('POST', '/auth/register', {
      email,
      password,
      confirmPassword,
      username,
    });
  }

  async googleLogin(token: string, tokenType: 'id_token' | 'access_token' = 'replace_me'): Promise<LoginResponse> {
    if (tokenType === 'access_token') {
      return this.request('POST', '/auth/google', { accessToken: token });
    }
    return this.request('POST', '/auth/google', { idToken: token });
  }

  async getMe(): Promise<{ user: User }> {
    const response = await this.request<{ user: Record<string, unknown> }>('GET', '/auth/me');
    // Extract trading stats from the response
    const user: User = {
      id: String(response.user._id || response.user.id),
      email: String(response.user.email || ''),
      username: response.user.username ? String(response.user.username) : undefined,
      role: (response.user.role as 'user' | 'admin') || 'user',
      authMethod: (response.user.authMethod as 'email' | 'google') || 'email',
      twoFactorEnabled: Boolean(response.user.twoFactorEnabled),
      createdAt: String(response.user.createdAt || ''),
      trading: response.user.trading ? {
        totalTrades: Number((response.user.trading as Record<string, unknown>).totalTrades) || 0,
        totalVolume: Number((response.user.trading as Record<string, unknown>).totalVolume) || 0,
      } : undefined,
    };
    return { user };
  }

  async logout(): Promise<void> {
    return this.request('POST', '/auth/logout');
  }

  async verifyPassword(password: string): Promise<{ valid: boolean }> {
    return this.secureRequest('POST', '/auth/verify-password', { password }, ['password']);
  }

  async setPassword(password: string, confirmPassword: string): Promise<{ success: boolean }> {
    return this.secureRequest(
      'POST',
      '/auth/set-password',
      { password, confirmPassword },
      ['password', 'confirmPassword']
    );
  }

  async changePassword(
    currentPassword: string,
    newPassword: string,
    confirmNewPassword: string
  ): Promise<{ success: boolean }> {
    return this.secureRequest(
      'POST',
      '/auth/change-password',
      { currentPassword, newPassword, confirmNewPassword },
      ['currentPassword', 'newPassword', 'confirmNewPassword']
    );
  }

  // =====================
  // 2FA
  // =====================

  async setup2FA(): Promise<TwoFASetup> {
    return this.request('POST', '/2fa/setup');
  }

  async verify2FA(code: string): Promise<{ success: boolean }> {
    return this.request('POST', '/2fa/verify', { code });
  }

  async get2FAStatus(): Promise<TwoFAStatus> {
    return this.request('GET', '/2fa/status');
  }

  async disable2FA(password: string): Promise<{ success: boolean }> {
    return this.secureRequest('POST', '/2fa/disable', { password }, ['password']);
  }

  async verify2FALogin(code: string): Promise<LoginResponse> {
    return this.request('POST', '/2fa/code', { code });
  }

  // =====================
  // Wallets
  // =====================

  async listWallets(): Promise<{ wallets: Wallet[] }> {
    const response = await this.request<{ wallets: Array<Record<string, unknown>> }>('GET', '/wallet/list');
    // Transform MongoDB _id to id
    const wallets: Wallet[] = response.wallets.map((w) => ({
      id: String(w._id || w.id),
      name: String(w.name || ''),
      address: String(w.address || ''),
      type: (w.type as 'EVM' | 'SOLANA') || 'EVM',
      isPrimary: Boolean(w.isPrimary),
      orderAuthorized: Boolean(w.orderAuthorized),
      createdAt: String(w.createdAt || ''),
    }));
    return { wallets };
  }

  async getWallet(id: string): Promise<{ wallet: Wallet }> {
    return this.request('GET', `/wallet/${id}`);
  }

  async getBalance(walletId: string | number): Promise<WalletBalance> {
    const response = await this.request<{ success: boolean; wallet: WalletBalance }>(
      'GET',
      `/wallet/${String(walletId)}/balance`
    );
    return response.wallet;
  }

  async updateWallet(id: string, data: Partial<Wallet>): Promise<{ wallet: Wallet }> {
    return this.request('PUT', `/wallet/${id}`, data as Record<string, unknown>);
  }

  async deleteWallet(id: string): Promise<void> {
    return this.request('DELETE', `/wallet/${id}`);
  }

  async setPrimaryWallet(walletId: string): Promise<{ wallet: Wallet }> {
    return this.request('POST', '/wallet/switch', { walletId });
  }

  async importWallet(
    name: string,
    type: 'EVM' | 'SOLANA',
    privateKey: string,
    password: string,
    address?: string
  ): Promise<{ wallet: Wallet }> {
    return this.secureRequest(
      'POST',
      '/wallet/add',
      { name, type, privateKey, password, address },
      ['password']
    );
  }

  async generateWallet(
    name: string,
    type: 'EVM' | 'SOLANA',
    masterPassword: string
  ): Promise<{ wallet: Wallet; address: string }> {
    return this.secureRequest(
      'POST',
      '/wallet/generate',
      { name, type, masterPassword },
      ['masterPassword']
    );
  }

  async getWalletPrivateKey(
    walletId: string,
    masterPassword: string
  ): Promise<{ privateKey: string }> {
    return this.secureRequest(
      'POST',
      `/wallet/${walletId}/private-key`,
      { masterPassword },
      ['masterPassword']
    );
  }

  async authorizeWalletOrders(
    walletId: string,
    password: string
  ): Promise<{ success: boolean; authorized: boolean }> {
    return this.secureRequest(
      'POST',
      `/wallet/${walletId}/authorize-orders`,
      { password },
      ['password']
    );
  }

  async revokeWalletOrders(
    walletId: string
  ): Promise<{ success: boolean; authorized: boolean }> {
    return this.request('POST', `/wallet/${walletId}/revoke-orders`);
  }

  // =====================
  // Trading
  // =====================

  async executeBuy(params: BuyRequest): Promise<TradeResponse> {
    return this.secureRequest('POST', '/transactions/execute-buy', params as unknown as Record<string, unknown>, ['password']);
  }

  async executeSell(params: SellRequest): Promise<TradeResponse> {
    return this.secureRequest('POST', '/transactions/execute-sell', params as unknown as Record<string, unknown>, ['password']);
  }

  async getTokenBalance(
    walletId: string,
    chain: string,
    tokenAddress: string
  ): Promise<{ balance: string; decimals: number }> {
    return this.request(
      'GET',
      `/transactions/token-balance?walletId=${walletId}&chain=${chain}&tokenAddress=${tokenAddress}`
    );
  }

  async getTxStatus(hash: string, chain: string): Promise<Transaction> {
    return this.request('GET', `/transactions/status/${hash}?chain=${chain}`);
  }

  async checkApproval(
    tokenAddress: string,
    walletAddress: string,
    chain: string,
    spenderAddress?: string
  ): Promise<{ approved: boolean; allowance: string }> {
    let url = `/transactions/check-approval?tokenAddress=${tokenAddress}&walletAddress=${walletAddress}&chain=${chain}`;
    if (spenderAddress) {
      url += `&spenderAddress=${spenderAddress}`;
    }
    return this.request('GET', url);
  }

  // =====================
  // Transaction History
  // =====================

  async getTxHistory(
    walletId?: string,
    chain?: string,
    limit = 50,
    offset = 0,
    type?: 'buy' | 'sell'
  ): Promise<{ transactions: Transaction[]; total: number }> {
    let url = `/transactions/history?limit=${limit}&offset=${offset}`;
    if (walletId) url += `&walletId=${walletId}`;
    if (chain) url += `&chain=${chain}`;
    if (type) url += `&type=${type}`;

    const response = await this.request<{ transactions: Array<Record<string, unknown>>; total: number }>('GET', url);

    // Transform MongoDB _id to id and use formatted amounts from backend
    const transactions: Transaction[] = response.transactions.map((tx) => ({
      id: String(tx._id || tx.id || ''),
      hash: String(tx.txHash || tx.hash || ''),
      chain: String(tx.chain || ''),
      type: (tx.type as 'buy' | 'sell') || 'buy',
      status: (tx.status as 'pending' | 'confirmed' | 'failed') || 'pending',
      tokenAddress: String(tx.tokenAddress || ''),
      tokenSymbol: tx.tokenSymbol ? String(tx.tokenSymbol) : undefined,
      nativeSymbol: tx.nativeSymbol ? String(tx.nativeSymbol) : undefined,
      // Use formatted amounts from backend (already converted from wei)
      amountIn: String(tx.amountInFormatted || tx.amountIn || '0'),
      amountOut: String(tx.amountOutFormatted || tx.amountOut || '0'),
      explorerUrl: tx.explorerUrl ? String(tx.explorerUrl) : undefined,
      walletId: String(tx.walletId || tx.wallet || ''),
      createdAt: String(tx.createdAt || new Date().toISOString()),
      updatedAt: tx.updatedAt ? String(tx.updatedAt) : undefined,
    }));

    return { transactions, total: response.total || 0 };
  }

  async clearTxHistory(): Promise<void> {
    return this.request('DELETE', '/transactions/history');
  }

  async generateTradingReport(filters: {
    walletId?: string;
    chain?: string;
    type?: string;
    timeframe?: string;
  }): Promise<{ success: boolean; html?: string; stats?: Record<string, unknown> }> {
    return this.request('POST', '/reports/trading-report', filters);
  }

  // =====================
  // Portfolio
  // =====================

  async getPortfolio(
    chain?: string,
    walletId?: string,
    page = 1,
    limit = 10
  ): Promise<{ holdings: Holding[]; total: number; page: number }> {
    let url = `/portfolio?page=${page}&limit=${limit}`;
    if (chain) url += `&chain=${chain}`;
    if (walletId) url += `&walletId=${walletId}`;
    return this.request('GET', url);
  }

  async searchPortfolio(
    query: string,
    chain?: string,
    walletId?: string
  ): Promise<{ holdings: Holding[] }> {
    let url = `/portfolio/search?q=${encodeURIComponent(query)}`;
    if (chain) url += `&chain=${chain}`;
    if (walletId) url += `&walletId=${walletId}`;
    return this.request('GET', url);
  }

  async getPortfolioSummary(
    chain?: string,
    walletId?: string
  ): Promise<PortfolioSummary> {
    let url = '/portfolio/summary';
    const params: string[] = [];
    if (chain) params.push(`chain=${chain}`);
    if (walletId) params.push(`walletId=${walletId}`);
    if (params.length) url += '?' + params.join('&');
    return this.request('GET', url);
  }

  async hideHolding(holdingId: string, hide = true): Promise<void> {
    return this.request('PATCH', `/portfolio/${holdingId}/hide`, { hide });
  }

  async deleteHolding(holdingId: string): Promise<void> {
    return this.request('DELETE', `/portfolio/${holdingId}`);
  }

  // =====================
  // Fees
  // =====================

  async getPendingFees(): Promise<{ fees: number; chain: string }[]> {
    return this.request('GET', '/transactions/pending-fees');
  }

  async payPendingFees(password: string): Promise<{ success: boolean }> {
    return this.secureRequest('POST', '/transactions/pay-fees', { password }, ['password']);
  }

  // =====================
  // Grok AI
  // =====================

  async getGrokStatus(): Promise<{ hasApiKey: boolean; configured: boolean }> {
    return this.request('GET', '/grok/status');
  }

  async saveGrokApiKey(apiKey: string): Promise<{ success: boolean; message: string }> {
    return this.request('POST', '/grok/api-key', { apiKey });
  }

  async removeGrokApiKey(): Promise<{ success: boolean; message: string }> {
    return this.request('DELETE', '/grok/api-key');
  }

  async analyzeToken(tokenData: Record<string, unknown>): Promise<{ success: boolean; message: string; usage?: unknown }> {
    return this.request('POST', '/grok/analyze', { tokenData });
  }

  async chatWithGrok(
    message: string,
    tokenData?: Record<string, unknown>,
    conversationHistory?: Array<{ role: string; content: string }>
  ): Promise<{ success: boolean; message: string; usage?: unknown }> {
    return this.request('POST', '/grok/chat', { message, tokenData, conversationHistory });
  }

  // =====================
  // Admin
  // =====================

  async getAdminFeeStats(): Promise<{ stats: { totalTrades: number; totalVolume: number; totalFees: number; exemptUsers: number } }> {
    return this.request('GET', '/admin/fee-stats');
  }

  async searchUsers(query: string): Promise<{ users: Array<Record<string, unknown>> }> {
    return this.request('GET', `/admin/users/search?q=${encodeURIComponent(query)}`);
  }

  async getUserFeeInfo(userId: string): Promise<{ user: Record<string, unknown>; feeInfo: Record<string, unknown> }> {
    return this.request('GET', `/admin/user/${userId}/fee`);
  }

  async setUserFeeExempt(userId: string, exempt: boolean, reason?: string): Promise<{ success: boolean }> {
    return this.request('POST', `/admin/user/${userId}/fee-exempt`, { exempt, reason });
  }

  async setUserCustomFee(userId: string, feePercent: number | null): Promise<{ success: boolean }> {
    return this.request('POST', `/admin/user/${userId}/custom-fee`, { feePercent });
  }

  async getExemptUsers(): Promise<{ users: Array<Record<string, unknown>>; count: number }> {
    return this.request('GET', '/admin/exempt-users');
  }

  async setUserRole(userId: string, role: 'user' | 'admin'): Promise<{ success: boolean }> {
    return this.request('POST', `/admin/user/${userId}/role`, { role });
  }

  // ============ ORDERS ============

  async getOrders(params: {
    status?: string;
    chain?: string;
    type?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<{ orders: Order[]; total: number }> {
    const queryParts: string[] = [];
    if (params.status) queryParts.push(`status=${params.status}`);
    if (params.chain) queryParts.push(`chain=${params.chain}`);
    if (params.type) queryParts.push(`type=${params.type}`);
    if (params.limit) queryParts.push(`limit=${params.limit}`);
    if (params.offset) queryParts.push(`offset=${params.offset}`);
    const query = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
    return this.request('GET', `/orders${query}`);
  }

  async createOrder(data: CreateOrderRequest): Promise<{ success: boolean; order: Order }> {
    return this.secureRequest('POST', '/orders', data as unknown as Record<string, unknown>, ['password']);
  }

  async cancelOrder(orderId: string): Promise<{ success: boolean; order: Order }> {
    return this.request('DELETE', `/orders/${orderId}`);
  }

  async updateOrder(orderId: string, data: Record<string, unknown>): Promise<{ success: boolean; order: Order }> {
    return this.secureRequest('PATCH', `/orders/${orderId}`, data, ['password']);
  }
}

export const api = new API();
export default api;
