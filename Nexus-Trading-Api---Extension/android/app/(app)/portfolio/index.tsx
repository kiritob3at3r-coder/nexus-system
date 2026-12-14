/**
 * Portfolio Screen - Holdings list (matching extension layout)
 */

import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Platform,
  Alert,
  TextInput,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useWalletStore } from '@/store/walletStore';
import { api } from '@/services/api';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import { chains } from '@/constants/chains';
import { Holding } from '@/types';
import Storage, { STORAGE_KEYS } from '@/services/storage';

// Chain options for filter
const CHAIN_OPTIONS = [
  { value: '', label: 'All Chains' },
  { value: 'ethereum', label: 'ETH' },
  { value: 'base', label: 'BASE' },
  { value: 'arbitrum', label: 'ARB' },
  { value: 'polygon', label: 'POLY' },
  { value: 'avalanche', label: 'AVAX' },
  { value: 'bsc', label: 'BSC' },
  { value: 'solana', label: 'SOL' },
];

// GMGN chain name mapping
const getGmgnChainName = (chain: string): string => {
  const map: Record<string, string> = {
    ethereum: 'eth',
    base: 'base',
    arbitrum: 'arb',
    polygon: 'matic',
    avalanche: 'avax',
    bsc: 'bsc',
    solana: 'sol',
  };
  return map[chain] || chain;
};

export default function PortfolioScreen() {
  const [holdings, setHoldings] = useState<(Holding & { estimatedUsd?: number })[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterChain, setFilterChain] = useState('');
  const [showChainPicker, setShowChainPicker] = useState(false);
  const [sellingId, setSellingId] = useState<string | null>(null);

  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const { selectedWallet, selectedChain } = useWalletStore();

  // Fetch USD price from DexScreener
  const fetchTokenPrice = async (tokenAddress: string, chain: string): Promise<number> => {
    try {
      const response = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${tokenAddress}`);
      if (!response.ok) return 0;

      const data = await response.json();
      if (data.pairs && data.pairs.length > 0) {
        // Find pairs matching chain
        const chainIdMap: Record<string, string> = {
          ethereum: 'ethereum', base: 'base', arbitrum: 'arbitrum',
          polygon: 'polygon', bsc: 'bsc', avalanche: 'avalanche', solana: 'solana',
        };
        const targetChain = chainIdMap[chain] || chain;
        const chainPairs = data.pairs.filter((p: any) => p.chainId === targetChain);
        // Pick the pair with highest liquidity (most accurate price)
        const pair = chainPairs.length > 0
          ? chainPairs.reduce((best: any, p: any) =>
              (p.liquidity?.usd || 0) > (best.liquidity?.usd || 0) ? p : best
            )
          : data.pairs[0];
        return parseFloat(pair.priceUsd) || 0;
      }
    } catch (e) {
      console.log('Failed to fetch price:', e);
    }
    return 0;
  };

  const loadData = async () => {
    try {
      setIsLoading(true);

      let portfolioRes;
      if (searchQuery.length >= 2) {
        portfolioRes = await api.searchPortfolio(searchQuery, filterChain || undefined, selectedWallet?.id);
      } else {
        portfolioRes = await api.getPortfolio(filterChain || undefined, selectedWallet?.id, 1, 50);
      }

      // Transform holdings
      const transformedHoldings = (portfolioRes.holdings || []).map((h: any) => ({
        ...h,
        id: h._id || h.id,
        decimals: h.tokenDecimals || h.decimals || 18,
      }));

      // Fetch USD prices for each holding (in parallel, max 5 at a time)
      const holdingsWithPrices = await Promise.all(
        transformedHoldings.map(async (h: Holding) => {
          const price = await fetchTokenPrice(h.tokenAddress, h.chain);
          const balance = parseFloat(h.balanceFormatted || '0') || parseFloat(h.balance || '0') / Math.pow(10, h.tokenDecimals || 18);
          const estimatedUsd = price * balance;
          return { ...h, estimatedUsd, priceUsd: price };
        })
      );

      setHoldings(holdingsWithPrices);
    } catch (err) {
      console.error('Failed to load portfolio:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [selectedWallet?.id, filterChain])
  );

  // Debounced search
  const handleSearch = (text: string) => {
    setSearchQuery(text);
    if (searchTimeoutRef.current) {
      clearTimeout(searchTimeoutRef.current);
    }
    searchTimeoutRef.current = setTimeout(() => {
      loadData();
    }, 300);
  };

  // Navigate to dashboard with token
  const handleTradeToken = async (holding: Holding) => {
    // Get the formatted balance
    const balanceStr = (holding as any).balanceFormatted || holding.balance || '0';
    let balanceNum = parseFloat(balanceStr);
    // If balance looks like wei, divide by decimals
    if (!(holding as any).balanceFormatted && balanceNum > 1e10) {
      balanceNum = balanceNum / Math.pow(10, holding.tokenDecimals || holding.decimals || 18);
    }

    await Storage.set(STORAGE_KEYS.PENDING_TOKEN, JSON.stringify({
      address: holding.tokenAddress,
      chain: holding.chain,
      symbol: holding.tokenSymbol,
      name: holding.tokenName,
      pairAddress: (holding as any).pairAddress,
      balance: balanceNum.toString(), // Pass balance to dashboard
    }));

    if (holding.chain !== selectedChain) {
      useWalletStore.getState().selectChain(holding.chain);
    }

    router.push('/(app)/dashboard');
  };

  // Quick sell 100%
  const handleQuickSell = async (holding: Holding) => {
    Alert.alert(
      'Quick Sell 100%',
      `Sell all ${holding.tokenSymbol}? This will sell your entire balance.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sell All',
          style: 'destructive',
          onPress: () => {
            // Navigate to dashboard with token and trigger sell
            handleTradeToken(holding);
          },
        },
      ]
    );
  };

  // Open DexScreener
  const openDexScreener = (holding: Holding) => {
    const pairAddress = (holding as any).pairAddress;
    const url = pairAddress
      ? `https://dexscreener.com/${holding.chain}/${pairAddress}`
      : `https://dexscreener.com/search?q=${holding.tokenAddress}`;
    Linking.openURL(url);
  };

  // Open GMGN
  const openGmgn = (holding: Holding) => {
    const chainName = getGmgnChainName(holding.chain);
    const url = `https://gmgn.ai/${chainName}/token/${holding.tokenAddress}`;
    Linking.openURL(url);
  };

  // Delete holding
  const handleDeleteHolding = (holding: Holding) => {
    Alert.alert(
      'Remove from Portfolio',
      `Remove ${holding.tokenSymbol} from your portfolio?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteHolding(holding.id);
              setHoldings(prev => prev.filter(h => h.id !== holding.id));
            } catch (err) {
              console.error('Failed to delete holding:', err);
            }
          },
        },
      ]
    );
  };

  const formatBalance = (holding: Holding): string => {
    const balanceStr = (holding as any).balanceFormatted || holding.balance || '0';
    let num = parseFloat(balanceStr);

    // If balance looks like wei, divide by decimals
    if (!(holding as any).balanceFormatted && num > 1e10) {
      num = num / Math.pow(10, holding.tokenDecimals || holding.decimals || 18);
    }

    if (isNaN(num) || num === 0) return '0';
    if (num < 0.0001) return '<0.0001';
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(2)}K`;
    return num.toFixed(4);
  };

  const formatUsd = (value: number | undefined): string => {
    if (!value || value === 0) return '$0.00';
    if (value < 0.01) return '<$0.01';
    if (value >= 1000) return `$${(value / 1000).toFixed(2)}K`;
    return `$${value.toFixed(2)}`;
  };

  const getChainColor = (chain: string): string => {
    const chainColors: Record<string, string> = {
      ethereum: 'rgba(98, 126, 234, 0.3)',
      base: 'rgba(0, 82, 255, 0.3)',
      arbitrum: 'rgba(40, 160, 240, 0.3)',
      polygon: 'rgba(130, 71, 229, 0.3)',
      avalanche: 'rgba(232, 65, 66, 0.3)',
      bsc: 'rgba(243, 186, 47, 0.3)',
      solana: 'rgba(153, 69, 255, 0.3)',
    };
    return chainColors[chain] || colors.accentDim;
  };

  const totalValue = holdings.reduce((sum, h) => sum + (h.estimatedUsd || 0), 0);

  return (
    <View style={styles.container}>
      {/* Header Bar */}
      <View style={styles.headerBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>PORTFOLIO</Text>
        <TouchableOpacity style={styles.historyBtn} onPress={() => router.push('/(app)/portfolio/history')}>
          <Text style={styles.historyBtnText}>HISTORY</Text>
        </TouchableOpacity>
      </View>

      {/* Filters Row */}
      <View style={styles.filtersRow}>
        {/* Chain Dropdown */}
        <TouchableOpacity
          style={styles.chainDropdown}
          onPress={() => setShowChainPicker(!showChainPicker)}
        >
          <Text style={styles.chainDropdownText}>
            {CHAIN_OPTIONS.find(c => c.value === filterChain)?.label || 'All Chains'}
          </Text>
          <Text style={styles.dropdownArrow}>▼</Text>
        </TouchableOpacity>

        {/* Search Input */}
        <TextInput
          style={styles.searchInput}
          placeholder="Search..."
          placeholderTextColor={colors.textMuted}
          value={searchQuery}
          onChangeText={handleSearch}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {/* Refresh Button */}
        <TouchableOpacity style={styles.refreshBtn} onPress={loadData} disabled={isLoading}>
          {isLoading ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <Text style={styles.refreshIcon}>↻</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Chain Picker Modal */}
      {showChainPicker && (
        <View style={styles.chainPickerOverlay}>
          <TouchableOpacity
            style={styles.chainPickerBackdrop}
            onPress={() => setShowChainPicker(false)}
          />
          <View style={styles.chainPicker}>
            {CHAIN_OPTIONS.map(option => (
              <TouchableOpacity
                key={option.value}
                style={[
                  styles.chainOption,
                  filterChain === option.value && styles.chainOptionActive,
                ]}
                onPress={() => {
                  setFilterChain(option.value);
                  setShowChainPicker(false);
                  loadData();
                }}
              >
                <Text style={[
                  styles.chainOptionText,
                  filterChain === option.value && styles.chainOptionTextActive,
                ]}>
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      {/* Summary */}
      <View style={styles.summaryRow}>
        <Text style={styles.summaryCount}>{holdings.length} token{holdings.length !== 1 ? 's' : ''}</Text>
        <Text style={styles.summaryValue}>{formatUsd(totalValue)}</Text>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={loadData}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* Holdings List */}
        {holdings.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>No tokens found</Text>
          </View>
        ) : (
          <View style={styles.holdingsList}>
            {holdings.map((holding, index) => (
              <TouchableOpacity
                key={holding.id || holding.tokenAddress || `holding-${index}`}
                style={styles.holdingCard}
                onPress={() => handleTradeToken(holding)}
                activeOpacity={0.7}
              >
                {/* Token Icon */}
                <View style={[styles.tokenIcon, { backgroundColor: getChainColor(holding.chain) }]}>
                  <Text style={styles.tokenIconText}>
                    {(holding.tokenSymbol || '???').substring(0, 3).toUpperCase()}
                  </Text>
                </View>

                {/* Token Info */}
                <View style={styles.tokenInfo}>
                  <Text style={styles.tokenSymbol} numberOfLines={1}>
                    {holding.tokenSymbol}
                  </Text>
                  <Text style={styles.tokenBalance} numberOfLines={1}>
                    {formatBalance(holding)}
                  </Text>
                </View>

                {/* USD Value */}
                <Text style={styles.tokenValue}>
                  {formatUsd(holding.estimatedUsd)}
                </Text>

                {/* Chain Badge */}
                <View style={[styles.chainBadge, { backgroundColor: getChainColor(holding.chain) }]}>
                  <Text style={styles.chainBadgeText}>
                    {CHAIN_OPTIONS.find(c => c.value === holding.chain)?.label || holding.chain.substring(0, 4).toUpperCase()}
                  </Text>
                </View>

                {/* Action Buttons */}
                <View style={styles.actionButtons}>
                  {/* Quick Sell 100% */}
                  <TouchableOpacity
                    style={styles.sellBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      handleQuickSell(holding);
                    }}
                  >
                    <Text style={styles.sellBtnText}>⚡100</Text>
                  </TouchableOpacity>

                  {/* DexScreener */}
                  <TouchableOpacity
                    style={styles.linkBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      openDexScreener(holding);
                    }}
                  >
                    <Text style={styles.linkBtnText}>📈</Text>
                  </TouchableOpacity>

                  {/* GMGN */}
                  <TouchableOpacity
                    style={styles.linkBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      openGmgn(holding);
                    }}
                  >
                    <Text style={styles.linkBtnText}>🔍</Text>
                  </TouchableOpacity>

                  {/* Delete */}
                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      handleDeleteHolding(holding);
                    }}
                  >
                    <Text style={styles.deleteBtnText}>✕</Text>
                  </TouchableOpacity>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    paddingTop: spacing.xxl + spacing.md,
    backgroundColor: colors.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgPrimary,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  backIcon: {
    fontSize: 16,
    color: colors.textSecondary,
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  historyBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  historyBtnText: {
    fontSize: 10,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 0.5,
  },
  filtersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  chainDropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgElevated,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  chainDropdownText: {
    fontSize: 11,
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  dropdownArrow: {
    fontSize: 8,
    color: colors.textMuted,
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: 12,
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  refreshBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  refreshIcon: {
    fontSize: 16,
    color: colors.accent,
  },
  chainPickerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 100,
  },
  chainPickerBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  chainPicker: {
    position: 'absolute',
    top: 140,
    left: spacing.lg,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xs,
    zIndex: 101,
  },
  chainOption: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
  },
  chainOptionActive: {
    backgroundColor: colors.accentDim,
  },
  chainOptionText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  chainOptionTextActive: {
    color: colors.accent,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    backgroundColor: colors.bgSecondary,
  },
  summaryCount: {
    fontSize: 11,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.success,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: spacing.md,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl * 2,
  },
  emptyText: {
    fontSize: fontSizes.md,
    color: colors.textMuted,
  },
  holdingsList: {
    gap: spacing.sm,
  },
  holdingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.bgSecondary,
    padding: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tokenIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenIconText: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tokenInfo: {
    flex: 1,
    minWidth: 0,
  },
  tokenSymbol: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  tokenBalance: {
    fontSize: 10,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  tokenValue: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.success,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    marginRight: spacing.xs,
  },
  chainBadge: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 3,
  },
  chainBadgeText: {
    fontSize: 9,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sellBtn: {
    backgroundColor: colors.errorDim,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.error,
  },
  sellBtnText: {
    fontSize: 9,
    fontWeight: '600',
    color: colors.error,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  linkBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  linkBtnText: {
    fontSize: 10,
  },
  deleteBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.5,
  },
  deleteBtnText: {
    fontSize: 12,
    color: colors.textMuted,
  },
});
