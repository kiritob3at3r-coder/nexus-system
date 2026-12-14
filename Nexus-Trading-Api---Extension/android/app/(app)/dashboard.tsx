/**
 * Dashboard - Main Trading Screen (Extension-style layout)
 */

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  RefreshControl,
  Platform,
  Keyboard,
  ActivityIndicator,
  Alert,
  Linking,
  Dimensions,
  Animated,
  Easing,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, router } from 'expo-router';
import { useWalletStore } from '@/store/walletStore';
import { useAuthStore } from '@/store/authStore';
import { ChainSelector, WalletSelector } from '@/components/trade';
import { Toast, IconButton } from '@/components/ui';
import { colors, spacing, radius, fontSizes, shadows } from '@/constants/theme';
import { getChainById } from '@/constants/chains';
import { DEFAULT_SLIPPAGE, DEFAULT_BUY_AMOUNTS, SELL_PERCENTAGES } from '@/constants';
import Storage, { STORAGE_KEYS } from '@/services/storage';
import { api } from '@/services/api';
import { useGrokStore } from '@/store/grokStore';
import { useOrderStore } from '@/store/orderStore';

// Token info interface for DexScreener data (basic info for trading UI)
interface TokenInfo {
  symbol: string;
  name: string;
  address: string;
  priceNative: string;
  priceUsd: string;
  decimals: number;
  pairAddress?: string;
}

// Full pair data for Grok AI analysis (matches backend expectations)
interface FullPairData {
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

// Wrapped native tokens to detect base/quote swap
const WRAPPED_NATIVE_TOKENS = [
  '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', // WBNB
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', // WETH
  '0x4200000000000000000000000000000000000006', // WETH (Base)
  '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', // WETH (Arbitrum)
  '0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270', // WMATIC
  '0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7', // WAVAX
];

const isWrappedNativeToken = (address: string): boolean => {
  return address ? WRAPPED_NATIVE_TOKENS.includes(address.toLowerCase()) : false;
};

// Map chain IDs to DexScreener chain names
const DEXSCREENER_CHAINS: Record<string, string> = {
  ethereum: 'ethereum',
  base: 'base',
  arbitrum: 'arbitrum',
  polygon: 'polygon',
  bsc: 'bsc',
  avalanche: 'avalanche',
  solana: 'solana',
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Reverse map for extracting chain from DexScreener URL
const DEXSCREENER_TO_APP_CHAIN: Record<string, string> = {
  ethereum: 'ethereum',
  eth: 'ethereum',
  base: 'base',
  arbitrum: 'arbitrum',
  arb: 'arbitrum',
  polygon: 'polygon',
  matic: 'polygon',
  bsc: 'bsc',
  avalanche: 'avalanche',
  avax: 'avalanche',
  solana: 'solana',
  sol: 'solana',
};

// Settings interface matching the settings page
interface TradingSettings {
  defaultBuyAmount: string;
  defaultSlippage: string;
  buyButtons: string[];
  sellButtons: string[];
  approveAfterBuy: boolean;
}

export default function DashboardScreen() {
  const [tokenAddress, setTokenAddress] = useState('');
  const [buyAmount, setBuyAmount] = useState('');
  const [sellAmount, setSellAmount] = useState('');
  const [sellPercentage, setSellPercentage] = useState<number | null>(null);
  const [slippage, setSlippage] = useState(DEFAULT_SLIPPAGE);
  const [pendingTradeType, setPendingTradeType] = useState<'buy' | 'sell'>('buy');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Token info from DexScreener
  const [tokenInfo, setTokenInfo] = useState<TokenInfo | null>(null);
  const [fullPairData, setFullPairData] = useState<FullPairData | null>(null);
  const [isLoadingToken, setIsLoadingToken] = useState(false);
  const [tokenBalance, setTokenBalance] = useState<string | null>(null);
  const [isLoadingBalance, setIsLoadingBalance] = useState(false);
  const fetchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const lastFetchedAddress = useRef<string>('');
  const lastFetchedBalance = useRef<string>('');

  // Logo rotation animation (matches extension's 12s rotation)
  const logoRotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(logoRotation, {
        toValue: 1,
        duration: 12000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, []);

  const logoRotateInterpolate = logoRotation.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  // Custom settings from saved preferences
  const [buyButtons, setBuyButtons] = useState<number[]>(DEFAULT_BUY_AMOUNTS);
  const [sellButtons, setSellButtons] = useState<number[]>(SELL_PERCENTAGES);

  const { user, logout } = useAuthStore();
  const {
    wallets,
    selectedWallet,
    selectedChain,
    balance,
    isLoading,
    isRefreshing,
    error,
    loadWallets,
    selectWallet,
    selectChain,
    refreshBalance,
    executeBuy,
    executeSell,
    clearError,
  } = useWalletStore();

  // Load saved settings from storage
  const loadSettings = async () => {
    try {
      const savedSettings = await Storage.get(STORAGE_KEYS.SETTINGS);
      if (savedSettings) {
        const parsed: TradingSettings = JSON.parse(savedSettings);

        // Apply slippage
        if (parsed.defaultSlippage) {
          setSlippage(parseInt(parsed.defaultSlippage) || DEFAULT_SLIPPAGE);
        }

        // Apply buy buttons
        if (parsed.buyButtons && parsed.buyButtons.length > 0) {
          const buyNums = parsed.buyButtons
            .map(v => parseFloat(v))
            .filter(v => !isNaN(v) && v > 0);
          if (buyNums.length > 0) {
            setBuyButtons(buyNums);
          }
        }

        // Apply sell buttons
        if (parsed.sellButtons && parsed.sellButtons.length > 0) {
          const sellNums = parsed.sellButtons
            .map(v => parseInt(v))
            .filter(v => !isNaN(v) && v > 0 && v <= 100);
          if (sellNums.length > 0) {
            setSellButtons(sellNums);
          }
        }
      }
    } catch (err) {
      console.log('Failed to load settings:', err);
    }
  };

  // Process pair data from DexScreener API response
  const processPairData = (pair: any, chainId: string): { tokenInfo: TokenInfo; fullPairData: FullPairData } => {
    let baseToken = pair.baseToken;
    let quoteToken = pair.quoteToken;
    let priceNative = pair.priceNative || '0';

    // Swap if baseToken is wrapped native (we want the actual token as base)
    if (baseToken && quoteToken &&
        isWrappedNativeToken(baseToken.address) &&
        !isWrappedNativeToken(quoteToken.address)) {
      const temp = baseToken;
      baseToken = quoteToken;
      quoteToken = temp;
      // Invert price
      if (priceNative && parseFloat(priceNative) > 0) {
        priceNative = (1 / parseFloat(priceNative)).toString();
      }
    }

    // Basic token info for trading UI
    const tokenInfo: TokenInfo = {
      symbol: baseToken?.symbol || '???',
      name: baseToken?.name || 'Unknown Token',
      address: baseToken?.address || pair.pairAddress,
      priceNative: priceNative,
      priceUsd: pair.priceUsd || '0',
      decimals: baseToken?.decimals || 18,
      pairAddress: pair.pairAddress,
    };

    // Full pair data for Grok AI analysis (matches backend expectations)
    const fullPairData: FullPairData = {
      baseToken: {
        address: baseToken?.address || '',
        symbol: baseToken?.symbol || '???',
        name: baseToken?.name || 'Unknown Token',
      },
      quoteToken: quoteToken ? {
        address: quoteToken.address,
        symbol: quoteToken.symbol,
        name: quoteToken.name,
      } : undefined,
      chainId: pair.chainId || chainId,
      dexId: pair.dexId,
      pairAddress: pair.pairAddress,
      priceUsd: pair.priceUsd || '0',
      priceNative: priceNative,
      priceChange: pair.priceChange,
      volume: pair.volume,
      txns: pair.txns,
      liquidity: pair.liquidity,
      marketCap: pair.marketCap,
      fdv: pair.fdv,
      pairCreatedAt: pair.pairCreatedAt,
      info: pair.info,
      labels: pair.labels,
    };

    return { tokenInfo, fullPairData };
  };

  // Fetch token info from DexScreener API
  const fetchTokenInfo = useCallback(async (address: string, chain: string) => {
    if (!address || address.length < 10) {
      setTokenInfo(null);
      setFullPairData(null);
      setTokenBalance(null);
      return;
    }

    // Prevent duplicate fetches for the same address
    const cacheKey = `${chain}:${address.toLowerCase()}`;
    if (lastFetchedAddress.current === cacheKey) {
      return;
    }

    setIsLoadingToken(true);
    lastFetchedAddress.current = cacheKey;

    // Map chain names to DexScreener chainId
    const chainIdMap: Record<string, string> = {
      ethereum: 'ethereum',
      base: 'base',
      arbitrum: 'arbitrum',
      polygon: 'polygon',
      bsc: 'bsc',
      avalanche: 'avalanche',
      solana: 'solana',
    };
    const targetChainId = chainIdMap[chain] || chain;

    try {
      // First try the tokens endpoint
      let response = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
      let data = response.ok ? await response.json() : null;

      // If no results from tokens, try the pairs endpoint
      if (!data?.pairs?.length) {
        console.log('[DexScreener] No token data, trying pairs endpoint...');
        response = await fetch(`https://api.dexscreener.com/latest/dex/pairs/${targetChainId}/${address}`);
        data = response.ok ? await response.json() : null;

        // Pairs endpoint returns { pair: {} } instead of { pairs: [] }
        if (data?.pair) {
          data.pairs = [data.pair];
        }
      }

      if (data?.pairs?.length > 0) {
        // Find pair matching our chain, sorted by liquidity
        const chainPairs = data.pairs
          .filter((p: any) => p.chainId === targetChainId)
          .sort((a: any, b: any) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));

        const pair = chainPairs[0] || data.pairs[0];

        if (pair) {
          const { tokenInfo: tokenData, fullPairData: pairData } = processPairData(pair, targetChainId);
          setTokenInfo(tokenData);
          setFullPairData(pairData);
          console.log('[DexScreener] Token info loaded:', tokenData.symbol, 'Price:', tokenData.priceNative);
          console.log('[DexScreener] Full pair data for Grok:', pairData.baseToken.symbol, 'Vol24h:', pairData.volume?.h24, 'MCap:', pairData.marketCap);
          // Also fetch the token balance
          fetchTokenBalance(address, chain);
          return;
        }
      }

      console.log('[DexScreener] No pair data found for:', address);
      setTokenInfo(null);
      setFullPairData(null);
      // Still try to fetch balance even without DexScreener data
      fetchTokenBalance(address, chain);
    } catch (error) {
      console.log('[DexScreener] Failed to fetch token info:', error);
      setTokenInfo(null);
      setFullPairData(null);
      // Still try to fetch balance
      fetchTokenBalance(address, chain);
    } finally {
      setIsLoadingToken(false);
    }
  }, [fetchTokenBalance]);

  // Debounced token address change handler
  const handleTokenAddressChange = useCallback((address: string) => {
    setTokenAddress(address);

    // Clear previous timeout
    if (fetchTimeoutRef.current) {
      clearTimeout(fetchTimeoutRef.current);
    }

    // Reset token info if address is cleared
    if (!address || address.length < 10) {
      setTokenInfo(null);
      setFullPairData(null);
      setTokenBalance(null);
      lastFetchedAddress.current = '';
      lastFetchedBalance.current = '';
      return;
    }

    // Debounce the fetch
    fetchTimeoutRef.current = setTimeout(() => {
      fetchTokenInfo(address, selectedChain);
    }, 500);
  }, [selectedChain, fetchTokenInfo]);

  // Calculate estimated buy output
  const estimatedBuyOutput = useMemo(() => {
    if (!buyAmount || !tokenInfo?.priceNative) return null;

    const amount = parseFloat(buyAmount);
    const price = parseFloat(tokenInfo.priceNative);

    if (isNaN(amount) || isNaN(price) || amount <= 0 || price <= 0) return null;

    const output = amount / price;
    const slippageMultiplier = (100 - slippage) / 100;
    const minOutput = output * slippageMultiplier;

    return {
      expected: output,
      minimum: minOutput,
    };
  }, [buyAmount, tokenInfo?.priceNative, slippage]);

  // Calculate estimated sell output (sellAmount is percentage of balance)
  const estimatedSellOutput = useMemo(() => {
    if (!sellAmount || !tokenInfo?.priceNative || !tokenBalance) return null;

    const percentage = parseFloat(sellAmount);
    const balance = parseFloat(tokenBalance);
    const price = parseFloat(tokenInfo.priceNative);

    if (isNaN(percentage) || isNaN(balance) || isNaN(price) || percentage <= 0 || balance <= 0 || price <= 0) return null;

    // Calculate actual token amount from percentage
    const tokenAmount = (balance * percentage) / 100;
    const output = tokenAmount * price;
    const slippageMultiplier = (100 - slippage) / 100;
    const minOutput = output * slippageMultiplier;

    return {
      tokenAmount,
      expected: output,
      minimum: minOutput,
    };
  }, [sellAmount, tokenInfo?.priceNative, tokenBalance, slippage]);

  // Fetch token balance from backend
  const fetchTokenBalance = useCallback(async (address: string, chain: string) => {
    if (!address || !selectedWallet?.id) {
      setTokenBalance(null);
      return;
    }

    // Prevent duplicate fetches
    const cacheKey = `${selectedWallet.id}:${chain}:${address.toLowerCase()}`;
    if (lastFetchedBalance.current === cacheKey) {
      return;
    }

    setIsLoadingBalance(true);
    lastFetchedBalance.current = cacheKey;

    try {
      const response = await api.getTokenBalance(selectedWallet.id, chain, address);
      if (response?.balance) {
        // Format the balance - backend returns raw balance with decimals info
        const rawBalance = parseFloat(response.balance);
        const decimals = response.decimals || 18;
        const formattedBalance = rawBalance / Math.pow(10, decimals);
        setTokenBalance(formattedBalance.toString());
        console.log('[Dashboard] Token balance loaded:', formattedBalance);
      } else {
        setTokenBalance('0');
      }
    } catch (err) {
      console.log('[Dashboard] Failed to fetch token balance:', err);
      setTokenBalance(null);
    } finally {
      setIsLoadingBalance(false);
    }
  }, [selectedWallet?.id]);

  // Format large/small numbers nicely
  const formatTokenAmount = (value: number): string => {
    if (value === 0) return '0';
    if (value < 0.00000001) return value.toExponential(2); // Show scientific notation for very tiny values
    if (value < 0.000001) return value.toFixed(10).replace(/\.?0+$/, '');
    if (value < 1) return value.toPrecision(4);
    if (value < 1000) return value.toFixed(4);
    if (value < 1000000) return (value / 1000).toFixed(2) + 'K';
    if (value < 1000000000) return (value / 1000000).toFixed(2) + 'M';
    return (value / 1000000000).toFixed(2) + 'B';
  };

  // Check for pending token from portfolio navigation
  const checkPendingToken = async () => {
    try {
      const pendingToken = await Storage.get(STORAGE_KEYS.PENDING_TOKEN);
      if (pendingToken) {
        const tokenData = JSON.parse(pendingToken);
        // Clear the pending token
        await Storage.remove(STORAGE_KEYS.PENDING_TOKEN);

        // Set the token address
        if (tokenData.address) {
          setTokenAddress(tokenData.address);
          lastFetchedAddress.current = ''; // Force fetch
          lastFetchedBalance.current = ''; // Force balance fetch

          // If balance was passed from portfolio, use it initially
          if (tokenData.balance) {
            setTokenBalance(tokenData.balance);
            console.log('[Dashboard] Using balance from portfolio:', tokenData.balance);
          }

          // Fetch full token info (which will also refresh the balance)
          fetchTokenInfo(tokenData.address, tokenData.chain || selectedChain);
        }
      }
    } catch (err) {
      console.log('Failed to check pending token:', err);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadWallets();
      loadSettings();
      checkPendingToken();
      loadOrders();
    }, [])
  );

  // Fetch token info when chain changes and we have an address
  useEffect(() => {
    if (tokenAddress && tokenAddress.length >= 10) {
      lastFetchedAddress.current = ''; // Reset to force refetch on chain change
      lastFetchedBalance.current = ''; // Reset balance cache too
      setTokenBalance(null);
      fetchTokenInfo(tokenAddress, selectedChain);
    }
  }, [selectedChain]);

  const chainConfig = getChainById(selectedChain);
  const walletType = selectedWallet?.type;
  const currentChainBalance = balance?.chainBalances?.[selectedChain] || null;
  const nativeUsdPrice = currentChainBalance?.native?.priceUsd || 0;

  // Active order count for current token (for badge)
  const { activeOrders, loadActiveOrders: loadOrders } = useOrderStore();
  const tokenOrderCount = useMemo(() => {
    if (!tokenInfo?.address) return 0;
    return activeOrders.filter(
      (o) => o.tokenAddress.toLowerCase() === tokenInfo.address.toLowerCase() && o.status === 'active'
    ).length;
  }, [activeOrders, tokenInfo?.address]);

  // Build DexScreener URL based on token/pair address and chain
  const dexScreenerUrl = useMemo(() => {
    const baseParams = 'embed=1&loadChartSettings=0&trades=0&chartLeftToolbar=0&chartDefaultOnMobile=1&chartTheme=dark&theme=dark&chartStyle=1&chartType=usd&interval=1';
    const dexChain = DEXSCREENER_CHAINS[selectedChain] || 'ethereum';

    if (!tokenAddress || tokenAddress.trim().length < 10) {
      // No token selected - show chain's trending page
      return `https://dexscreener.com/${dexChain}?${baseParams}`;
    }

    // Use pair address if available (better for DexScreener embed), otherwise use token address
    const chartAddress = tokenInfo?.pairAddress || tokenAddress.trim();
    return `https://dexscreener.com/${dexChain}/${chartAddress}?${baseParams}`;
  }, [tokenAddress, selectedChain, tokenInfo?.pairAddress]);

  const formatBalance = (value: string | number | undefined) => {
    if (!value) return '0.000000';
    const num = typeof value === 'string' ? parseFloat(value) : value;
    if (num === 0) return '0.000000';
    if (num < 0.000001) return '<0.000001';
    return num.toFixed(6);
  };

  const formatUsd = (value: number | undefined) => {
    if (!value) return '$0.00';
    return `$${value.toFixed(2)}`;
  };

  const handleLogout = () => {
    Alert.alert('Logout', 'Are you sure you want to logout?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          await logout();
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const handleBuy = async () => {
    if (!tokenAddress.trim()) {
      setToast({ message: 'Enter token address', type: 'error' });
      return;
    }
    if (!buyAmount || parseFloat(buyAmount) <= 0) {
      setToast({ message: 'Enter buy amount', type: 'error' });
      return;
    }
    Keyboard.dismiss();
    setPendingTradeType('buy');

    try {
      const result = await executeBuy(
        tokenAddress,
        buyAmount,
        slippage,
        tokenInfo?.symbol,
        tokenInfo?.pairAddress
      );
      if (result.success) {
        setToast({ message: 'Buy executed!', type: 'success' });
        setBuyAmount('');
        // Refresh token balance after trade
        lastFetchedBalance.current = '';
        if (selectedWallet?.id) {
          fetchTokenBalance(tokenAddress, selectedChain);
        }
      } else {
        setToast({ message: result.error || 'Buy failed', type: 'error' });
      }
    } catch (err: any) {
      setToast({ message: err.message || 'Buy failed', type: 'error' });
    }
  };

  const handleSell = async () => {
    if (!tokenAddress.trim()) {
      setToast({ message: 'Enter token address', type: 'error' });
      return;
    }
    if (!sellAmount || parseFloat(sellAmount) <= 0) {
      setToast({ message: 'Enter sell percentage', type: 'error' });
      return;
    }
    Keyboard.dismiss();
    setPendingTradeType('sell');

    try {
      const result = await executeSell(
        tokenAddress,
        parseFloat(sellAmount),
        slippage,
        tokenInfo?.symbol,
        tokenInfo?.pairAddress
      );
      if (result.success) {
        setToast({ message: 'Sell executed!', type: 'success' });
        setSellAmount('');
        setSellPercentage(null);
        // Refresh token balance after trade
        lastFetchedBalance.current = '';
        if (selectedWallet?.id) {
          fetchTokenBalance(tokenAddress, selectedChain);
        }
      } else {
        setToast({ message: result.error || 'Sell failed', type: 'error' });
      }
    } catch (err: any) {
      setToast({ message: err.message || 'Sell failed', type: 'error' });
    }
  };

  const handlePaste = async () => {
    try {
      const Clipboard = require('expo-clipboard');
      const text = await Clipboard.getStringAsync();
      if (text) {
        const trimmed = text.trim();
        handleTokenAddressChange(trimmed);
      }
    } catch (e) {}
  };

  const handleSellPercentage = (pct: number) => {
    setSellPercentage(pct);
    // Sell amount IS the percentage (not the token amount)
    setSellAmount(String(pct));
  };

  const openDocs = () => Linking.openURL('https://docs.nexus-aio.com');
  const openPrivacy = () => Linking.openURL('https://nexus-aio.com/privacy-policy.html');

  // Extract token and chain from DexScreener URL
  const extractFromDexScreenerUrl = useCallback((url: string) => {
    try {
      // Pattern: dexscreener.com/{chain}/{tokenOrPair}
      const match = url.match(/dexscreener\.com\/([a-zA-Z0-9]+)\/([a-zA-Z0-9]+)/i);
      if (match && match[1] && match[2]) {
        const urlChain = match[1].toLowerCase();
        const tokenOrPair = match[2];

        // Map DexScreener chain to app chain
        const appChain = DEXSCREENER_TO_APP_CHAIN[urlChain];

        // Check if it looks like a valid address (at least 10 chars)
        if (tokenOrPair.length >= 10) {
          return { chain: appChain, token: tokenOrPair };
        }
      }
    } catch (e) {
      console.log('Failed to extract from DexScreener URL:', e);
    }
    return null;
  }, []);

  // Handle WebView navigation state change
  const handleWebViewNavigationChange = useCallback((navState: { url: string }) => {
    const extracted = extractFromDexScreenerUrl(navState.url);
    if (extracted && extracted.token) {
      // Only update if different from current token AND not the pair address we set
      const normalizedToken = extracted.token.toLowerCase();
      const currentToken = tokenAddress.toLowerCase();
      const currentPairAddress = tokenInfo?.pairAddress?.toLowerCase() || '';

      // Skip if this is the pair address we're already showing
      if (normalizedToken === currentPairAddress) {
        return;
      }

      if (normalizedToken !== currentToken && normalizedToken.length >= 10) {
        console.log('[DexScreener] Detected navigation to:', extracted);
        setTokenAddress(extracted.token);
        lastFetchedAddress.current = ''; // Reset to force fetch
        lastFetchedBalance.current = ''; // Reset balance cache

        // Also update chain if valid and different
        const targetChain = extracted.chain || selectedChain;
        if (extracted.chain && extracted.chain !== selectedChain) {
          selectChain(extracted.chain);
        }

        // Fetch token info
        fetchTokenInfo(extracted.token, targetChain);
      }
    }
  }, [tokenAddress, tokenInfo?.pairAddress, selectedChain, selectChain, extractFromDexScreenerUrl, fetchTokenInfo]);

  // Handle messages from WebView (for SPA navigation detection)
  const handleWebViewMessage = useCallback((event: { nativeEvent: { data: string } }) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);
      if (data.type === 'URL_CHANGE' && data.url) {
        const extracted = extractFromDexScreenerUrl(data.url);
        if (extracted && extracted.token) {
          const normalizedToken = extracted.token.toLowerCase();
          const currentToken = tokenAddress.toLowerCase();
          const currentPairAddress = tokenInfo?.pairAddress?.toLowerCase() || '';

          // Skip if this is the pair address we're already showing
          if (normalizedToken === currentPairAddress) {
            return;
          }

          if (normalizedToken !== currentToken && normalizedToken.length >= 10) {
            console.log('[DexScreener] SPA navigation detected:', extracted);
            setTokenAddress(extracted.token);
            lastFetchedAddress.current = ''; // Reset to force fetch
            lastFetchedBalance.current = ''; // Reset balance cache

            const targetChain = extracted.chain || selectedChain;
            if (extracted.chain && extracted.chain !== selectedChain) {
              selectChain(extracted.chain);
            }

            // Fetch token info
            fetchTokenInfo(extracted.token, targetChain);
          }
        }
      }
    } catch (e) {
      // Not JSON or not our message
    }
  }, [tokenAddress, tokenInfo?.pairAddress, selectedChain, selectChain, extractFromDexScreenerUrl, fetchTokenInfo]);

  // JavaScript to inject into WebView to detect SPA navigation
  const injectedJavaScript = `
    (function() {
      let lastUrl = window.location.href;

      // Override pushState
      const originalPushState = history.pushState;
      history.pushState = function() {
        originalPushState.apply(this, arguments);
        if (window.location.href !== lastUrl) {
          lastUrl = window.location.href;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'URL_CHANGE',
            url: window.location.href
          }));
        }
      };

      // Override replaceState
      const originalReplaceState = history.replaceState;
      history.replaceState = function() {
        originalReplaceState.apply(this, arguments);
        if (window.location.href !== lastUrl) {
          lastUrl = window.location.href;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'URL_CHANGE',
            url: window.location.href
          }));
        }
      };

      // Listen for popstate
      window.addEventListener('popstate', function() {
        if (window.location.href !== lastUrl) {
          lastUrl = window.location.href;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'URL_CHANGE',
            url: window.location.href
          }));
        }
      });

      // Also poll for URL changes (fallback)
      setInterval(function() {
        if (window.location.href !== lastUrl) {
          lastUrl = window.location.href;
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'URL_CHANGE',
            url: window.location.href
          }));
        }
      }, 1000);

      true;
    })();
  `;

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={refreshBalance}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
        keyboardShouldPersistTaps="handled"
      >
        {/* Logo Header */}
        <View style={styles.logoHeader}>
          <View style={styles.logoSection}>
            {/* Animated Hexagon Logo - matches extension */}
            <Animated.View style={[styles.logoHex, { transform: [{ rotate: logoRotateInterpolate }] }]}>
              <LinearGradient
                colors={['#00e5ff', '#ff00aa']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.logoHexGradient}
              />
            </Animated.View>
            <Text style={styles.logoText}>NEXUS</Text>
          </View>
          <View style={styles.headerActions}>
            <IconButton
              icon="help-circle"
              iconSet="feather"
              size={16}
              onPress={openDocs}
              style={styles.headerIconBtn}
            />
            <IconButton
              icon="lock"
              iconSet="feather"
              size={16}
              onPress={openPrivacy}
              style={styles.headerIconBtn}
            />
            <IconButton
              icon="log-out"
              iconSet="feather"
              size={16}
              color={colors.error}
              onPress={handleLogout}
              style={styles.headerIconBtn}
            />
          </View>
        </View>

        {/* Status Bar */}
        <View style={styles.statusBar}>
          <View style={styles.statusLeft}>
            <View style={styles.statusDot} />
            <Text style={styles.statusText}>ONLINE</Text>
          </View>
          <View style={styles.statusActions}>
            <IconButton
              icon="refresh-cw"
              iconSet="feather"
              size={14}
              onPress={refreshBalance}
              disabled={isRefreshing}
              backgroundColor="transparent"
              borderColor="transparent"
              style={styles.statusIconBtn}
            />
            <IconButton
              icon="sparkles"
              iconSet="ionicons"
              size={14}
              color={colors.accent}
              onPress={() => {
                // Pass full pair data to Grok store before navigation (matches extension behavior)
                if (fullPairData) {
                  useGrokStore.getState().setTokenData(fullPairData);
                } else {
                  useGrokStore.getState().setTokenData(null);
                }
                router.push('/(app)/grok' as any);
              }}
              backgroundColor="transparent"
              borderColor="transparent"
              style={styles.statusIconBtn}
            />
            <View>
              <IconButton
                icon="file-text"
                iconSet="feather"
                size={14}
                color={tokenOrderCount > 0 ? '#fbbf24' : colors.textSecondary}
                onPress={() => {
                  // Pass current token data to order store before navigating
                  if (tokenInfo && fullPairData) {
                    useOrderStore.getState().setCurrentToken({
                      address: tokenInfo.address,
                      symbol: tokenInfo.symbol,
                      name: tokenInfo.name,
                      decimals: tokenInfo.decimals,
                      priceUsd: parseFloat(tokenInfo.priceUsd) || 0,
                      marketCap: fullPairData.marketCap || 0,
                      pairAddress: tokenInfo.pairAddress,
                      dexId: fullPairData.dexId,
                      quoteToken: fullPairData.quoteToken ? {
                        address: fullPairData.quoteToken.address || '',
                        symbol: fullPairData.quoteToken.symbol || '',
                      } : undefined,
                      labels: fullPairData.labels,
                      nativePriceUsd: nativeUsdPrice,
                      tokenBalance: tokenBalance ? parseFloat(tokenBalance) : undefined,
                    });
                  } else {
                    useOrderStore.getState().setCurrentToken(null);
                  }
                  router.push('/(app)/orders' as any);
                }}
                backgroundColor="transparent"
                borderColor="transparent"
                style={styles.statusIconBtn}
              />
              {tokenOrderCount > 0 && (
                <View style={styles.orderBadge}>
                  <Text style={styles.orderBadgeText}>{tokenOrderCount}</Text>
                </View>
              )}
            </View>
            <IconButton
              icon="gas-station"
              iconSet="material"
              size={16}
              onPress={() => router.push('/(app)/gas' as any)}
              backgroundColor="transparent"
              borderColor="transparent"
              style={styles.statusIconBtn}
            />
            <IconButton
              icon="settings"
              iconSet="feather"
              size={14}
              onPress={() => router.push('/(app)/settings' as any)}
              backgroundColor="transparent"
              borderColor="transparent"
              style={styles.statusIconBtn}
            />
            <IconButton
              icon="user"
              iconSet="feather"
              size={14}
              onPress={() => router.push('/(app)/profile' as any)}
              backgroundColor="transparent"
              borderColor="transparent"
              style={styles.statusIconBtn}
            />
          </View>
        </View>

        {/* Wallet & Chain Row */}
        <View style={styles.selectorRow}>
          <View style={styles.selectorItem}>
            <WalletSelector
              wallets={wallets.filter(w =>
                !walletType || w.type === walletType ||
                (selectedChain === 'solana' ? w.type === 'SOLANA' : w.type === 'EVM')
              )}
              selectedWallet={selectedWallet}
              onSelect={selectWallet}
            />
          </View>
          <View style={styles.selectorItem}>
            <ChainSelector
              value={selectedChain}
              onChange={selectChain}
              walletType={walletType}
            />
          </View>
          <IconButton
            icon="bar-chart-2"
            iconSet="feather"
            size={18}
            onPress={() => router.push('/(app)/portfolio' as any)}
            style={styles.selectorIconBtn}
          />
          <IconButton
            icon="wallet-outline"
            iconSet="ionicons"
            size={18}
            onPress={() => router.push('/(app)/wallets' as any)}
            style={styles.selectorIconBtn}
          />
        </View>

        {/* Balance Bar */}
        <View style={styles.balanceBar}>
          <View style={styles.balanceLeft}>
            <Text style={styles.balanceSymbol}>{chainConfig?.symbol || 'ETH'}</Text>
            <Text style={styles.balanceValue}>
              {isRefreshing ? '...' : formatBalance(currentChainBalance?.native?.balance)}
            </Text>
          </View>
          <Text style={styles.balanceUsd}>
            <Text style={styles.usdLabel}>USD </Text>
            {formatUsd(currentChainBalance?.native?.usdValue || balance?.totalUsdValue)}
          </Text>
          <View style={styles.slippageSection}>
            <Text style={styles.slipLabel}>SLIP</Text>
            <TextInput
              style={styles.slipInput}
              value={String(slippage)}
              onChangeText={(v) => setSlippage(parseInt(v) || DEFAULT_SLIPPAGE)}
              keyboardType="number-pad"
              maxLength={2}
            />
            <Text style={styles.slipPercent}>%</Text>
          </View>
        </View>

        {/* Token Address Input */}
        <View style={styles.tokenInputSection}>
          {tokenAddress ? (
            <TouchableOpacity style={styles.clearBtn} onPress={() => {
              setTokenAddress('');
              setTokenInfo(null);
              setFullPairData(null);
              setTokenBalance(null);
              lastFetchedAddress.current = '';
              lastFetchedBalance.current = '';
            }}>
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          ) : null}
          <TextInput
            style={[styles.tokenInput, tokenAddress && styles.tokenInputWithClear]}
            value={tokenAddress}
            onChangeText={handleTokenAddressChange}
            placeholder="Token address or paste..."
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {!tokenAddress ? (
            <TouchableOpacity style={styles.pasteBtn} onPress={handlePaste}>
              <Text style={styles.pasteBtnText}>PASTE</Text>
            </TouchableOpacity>
          ) : isLoadingToken ? (
            <View style={styles.tokenInfoLoading}>
              <ActivityIndicator size="small" color={colors.accent} />
            </View>
          ) : tokenInfo ? (
            <View style={styles.tokenSymbolBadge}>
              <Text style={styles.tokenSymbolText}>{tokenInfo.symbol}</Text>
            </View>
          ) : null}
        </View>

        {/* DexScreener Chart Embed */}
        <View style={styles.chartContainer}>
          <WebView
            source={{ uri: dexScreenerUrl }}
            style={styles.chartWebView}
            scrollEnabled={true}
            nestedScrollEnabled={true}
            javaScriptEnabled={true}
            domStorageEnabled={true}
            startInLoadingState={true}
            injectedJavaScript={injectedJavaScript}
            onNavigationStateChange={handleWebViewNavigationChange}
            onMessage={handleWebViewMessage}
            renderLoading={() => (
              <View style={styles.chartLoading}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.chartLoadingText}>Loading chart...</Text>
              </View>
            )}
            onError={() => {
              console.log('DexScreener WebView error');
            }}
          />
        </View>

        {/* BUY Card */}
        <View style={styles.tradeCard}>
          <View style={styles.tradeInputRow}>
            <TextInput
              style={styles.tradeInput}
              value={buyAmount}
              onChangeText={setBuyAmount}
              placeholder="0.00"
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
            />
            <TouchableOpacity
              style={[styles.buyBtn, isLoading && styles.btnDisabled]}
              onPress={handleBuy}
              disabled={isLoading}
            >
              {isLoading && pendingTradeType === 'buy' ? (
                <ActivityIndicator size="small" color={colors.bgVoid} />
              ) : (
                <Text style={styles.buyBtnText}>BUY</Text>
              )}
            </TouchableOpacity>
          </View>
          <View style={styles.quickAmounts}>
            {buyButtons.map((amt, index) => (
              <TouchableOpacity
                key={`buy-${index}-${amt}`}
                style={[styles.quickBtn, buyAmount === String(amt) && styles.quickBtnActive]}
                onPress={() => setBuyAmount(String(amt))}
              >
                <Text style={[styles.quickBtnText, buyAmount === String(amt) && styles.quickBtnTextActive]}>
                  {amt}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {buyAmount && tokenAddress && (
            <View style={styles.estimateRow}>
              {isLoadingToken ? (
                <Text style={styles.estimateText}>Loading price...</Text>
              ) : estimatedBuyOutput ? (
                <>
                  <Text style={styles.estimateText}>
                    ≈ {formatTokenAmount(estimatedBuyOutput.expected)} {tokenInfo?.symbol || 'TOKEN'}
                  </Text>
                  {tokenInfo?.priceUsd && (
                    <Text style={styles.estimateUsdText}>
                      (${(estimatedBuyOutput.expected * parseFloat(tokenInfo.priceUsd)).toFixed(2)} USD)
                    </Text>
                  )}
                </>
              ) : tokenInfo ? (
                <Text style={styles.estimateText}>Calculating...</Text>
              ) : (
                <Text style={styles.estimateText}>Fetching price...</Text>
              )}
            </View>
          )}
        </View>

        {/* SELL Card */}
        <View style={[styles.tradeCard, styles.sellCard]}>
          <View style={styles.tokenBalanceRow}>
            <Text style={styles.tokenBalanceLabel}>Token Balance:</Text>
            <Text style={styles.tokenBalanceValue}>
              {isLoadingBalance ? 'Loading...' :
                tokenBalance ? `${formatTokenAmount(parseFloat(tokenBalance))} ` : '-- '}
              {!isLoadingBalance && (tokenInfo?.symbol || 'TOKEN')}
            </Text>
          </View>
          <View style={styles.tradeInputRow}>
            <TextInput
              style={styles.tradeInput}
              value={sellAmount}
              onChangeText={setSellAmount}
              placeholder="0"
              placeholderTextColor={colors.textMuted}
              keyboardType="decimal-pad"
            />
            <TouchableOpacity
              style={[styles.sellBtn, isLoading && styles.btnDisabled]}
              onPress={handleSell}
              disabled={isLoading}
            >
              {isLoading && pendingTradeType === 'sell' ? (
                <ActivityIndicator size="small" color={colors.bgVoid} />
              ) : (
                <Text style={styles.sellBtnText}>SELL</Text>
              )}
            </TouchableOpacity>
          </View>
          <View style={styles.quickAmounts}>
            {sellButtons.map((pct, index) => (
              <TouchableOpacity
                key={`sell-${index}-${pct}`}
                style={[styles.quickBtn, sellPercentage === pct && styles.quickBtnActiveSell]}
                onPress={() => handleSellPercentage(pct)}
              >
                <Text style={[styles.quickBtnText, sellPercentage === pct && styles.quickBtnTextActiveSell]}>
                  {pct}%
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {sellAmount && tokenAddress && (
            <View style={styles.estimateRow}>
              {isLoadingToken || isLoadingBalance ? (
                <Text style={styles.estimateText}>Loading...</Text>
              ) : estimatedSellOutput ? (
                <>
                  <Text style={styles.estimateText}>
                    {formatTokenAmount(estimatedSellOutput.tokenAmount)} {tokenInfo?.symbol || 'TOKEN'} → {formatTokenAmount(estimatedSellOutput.expected)} {chainConfig?.symbol || 'ETH'}
                  </Text>
                  {tokenInfo?.priceUsd && (
                    <Text style={styles.estimateUsdText}>
                      (${(estimatedSellOutput.tokenAmount * parseFloat(tokenInfo.priceUsd)).toFixed(2)} USD)
                    </Text>
                  )}
                </>
              ) : !tokenBalance ? (
                <Text style={styles.estimateText}>No balance</Text>
              ) : tokenInfo ? (
                <Text style={styles.estimateText}>Enter percentage</Text>
              ) : (
                <Text style={styles.estimateText}>Fetching price...</Text>
              )}
            </View>
          )}
        </View>

        {/* Error Banner */}
        {error && (
          <TouchableOpacity style={styles.errorBanner} onPress={clearError}>
            <Text style={styles.errorText}>{error}</Text>
            <Text style={styles.errorDismiss}>Tap to dismiss</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Toast */}
      {toast && (
        <Toast
          visible={true}
          message={toast.message}
          type={toast.type}
          onHide={() => setToast(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xxl + spacing.sm,
    paddingBottom: spacing.xxl,
    gap: spacing.sm,
  },
  // Logo Header
  logoHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  logoSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  logoHex: {
    width: 18,
    height: 18,
    transform: [{ rotate: '45deg' }],
    overflow: 'hidden',
    borderRadius: 4,
  },
  logoHexGradient: {
    width: '100%',
    height: '100%',
  },
  logoText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 3,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    textShadowColor: 'rgba(0, 229, 255, 0.5)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 10,
  },
  headerActions: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  headerIconBtn: {
    width: 32,
    height: 32,
  },
  // Status Bar
  statusBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  statusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.success,
    shadowColor: colors.success,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 6,
    elevation: 4,
  },
  statusText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.success,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  statusActions: {
    flexDirection: 'row',
    gap: 2,
  },
  statusIconBtn: {
    width: 28,
    height: 28,
  },
  orderBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#fbbf24',
    borderRadius: 8,
    minWidth: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  orderBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#000',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  // Selector Row
  selectorRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'center',
  },
  selectorItem: {
    flex: 1,
  },
  selectorIconBtn: {
    width: 40,
    height: 40,
  },
  // Balance Bar
  balanceBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  balanceLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.xs,
  },
  balanceSymbol: {
    fontSize: 10,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  balanceValue: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  balanceUsd: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.success,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  usdLabel: {
    fontSize: 10,
    color: colors.textMuted,
  },
  slippageSection: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  slipLabel: {
    fontSize: 9,
    color: colors.textMuted,
    fontWeight: '600',
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    marginRight: spacing.xs,
  },
  slipInput: {
    width: 28,
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
    textAlign: 'center',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    padding: 0,
  },
  slipPercent: {
    fontSize: 12,
    color: colors.accent,
    fontWeight: '600',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  // Token Input
  tokenInputSection: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentDim,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  clearBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.xs,
  },
  clearBtnText: {
    fontSize: 14,
    color: colors.accent,
    fontWeight: 'bold',
  },
  tokenInput: {
    flex: 1,
    fontSize: 12,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    paddingVertical: spacing.sm,
  },
  tokenInputWithClear: {
    paddingLeft: 0,
  },
  pasteBtn: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  pasteBtnText: {
    fontSize: 10,
    color: colors.accent,
    fontWeight: '600',
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tokenInfoLoading: {
    paddingHorizontal: spacing.sm,
  },
  tokenSymbolBadge: {
    backgroundColor: colors.accentDim,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
    marginLeft: spacing.xs,
  },
  tokenSymbolText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 0.5,
  },
  // Chart Container
  chartContainer: {
    width: '100%',
    height: SCREEN_WIDTH * 1.1,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  chartWebView: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  chartLoading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSecondary,
  },
  chartLoadingText: {
    marginTop: spacing.sm,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  // Trade Cards
  tradeCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  sellCard: {
    borderColor: 'rgba(255, 51, 102, 0.2)',
  },
  tokenBalanceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tokenBalanceLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  tokenBalanceValue: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.error,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tradeInputRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  tradeInput: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    fontSize: 18,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  buyBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.accentGlow,
  },
  sellBtn: {
    backgroundColor: colors.error,
    paddingHorizontal: spacing.xl,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.errorGlow,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  buyBtnText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.bgVoid,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  sellBtnText: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#fff',
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  quickAmounts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  quickBtn: {
    flex: 1,
    minWidth: '22%',
    paddingVertical: spacing.sm,
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  quickBtnActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  quickBtnActiveSell: {
    backgroundColor: colors.errorDim,
    borderColor: colors.error,
  },
  quickBtnText: {
    fontSize: 11,
    color: colors.textSecondary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    fontWeight: '500',
  },
  quickBtnTextActive: {
    color: colors.accent,
  },
  quickBtnTextActiveSell: {
    color: colors.error,
  },
  estimateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  estimateText: {
    fontSize: 11,
    color: colors.textMuted,
    textAlign: 'center',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  estimateMinText: {
    fontSize: 10,
    color: colors.textMuted,
    opacity: 0.7,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  estimateUsdText: {
    fontSize: 11,
    color: colors.success,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  // Error
  errorBanner: {
    backgroundColor: colors.errorDim,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.3)',
  },
  errorText: {
    color: colors.error,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  errorDismiss: {
    color: colors.textMuted,
    fontSize: fontSizes.xs,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
});
