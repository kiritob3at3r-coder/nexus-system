/**
 * Transaction History Screen
 * Matches extension functionality with filters, pagination, and report generation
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
  Linking,
  Modal,
  ActivityIndicator,
  Alert,
  Share,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { useFocusEffect, router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useWalletStore } from '@/store/walletStore';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/services/api';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import { chains, getScannerUrl } from '@/constants/chains';
import { Transaction, Wallet } from '@/types';

// Filter options
const CHAIN_OPTIONS = [
  { value: '', label: 'All Chains' },
  { value: 'ethereum', label: 'ETH' },
  { value: 'base', label: 'BASE' },
  { value: 'arbitrum', label: 'ARB' },
  { value: 'polygon', label: 'POLY' },
  { value: 'avalanche', label: 'AVAX' },
  { value: 'bsc', label: 'BSC' },
];

const TYPE_OPTIONS = [
  { value: '', label: 'All Types' },
  { value: 'buy', label: 'Buys' },
  { value: 'sell', label: 'Sells' },
];

const TIMEFRAME_OPTIONS = [
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last year' },
  { value: 'all', label: 'All time' },
];

// Format amount with abbreviations (K, M, B) and proper decimals
// Backend provides pre-formatted amounts (converted from wei), this just adds display formatting
const formatAmount = (value: string | number | undefined): string => {
  if (!value || value === '0') return '0';

  const num = typeof value === 'string' ? parseFloat(value) : value;
  if (isNaN(num) || num === 0) return '0';

  const absNum = Math.abs(num);

  // Very small numbers - scientific notation
  if (absNum > 0 && absNum < 0.000001) {
    return num.toExponential(2);
  }

  // Small numbers - show more decimals
  if (absNum < 0.0001) {
    return num.toFixed(8);
  }

  if (absNum < 0.01) {
    return num.toFixed(6);
  }

  if (absNum < 1) {
    return num.toFixed(4);
  }

  // Regular numbers
  if (absNum < 1000) {
    // Remove trailing zeros
    return parseFloat(num.toFixed(4)).toString();
  }

  // Thousands
  if (absNum < 1000000) {
    return (num / 1000).toFixed(2) + 'K';
  }

  // Millions
  if (absNum < 1000000000) {
    return (num / 1000000).toFixed(2) + 'M';
  }

  // Billions
  return (num / 1000000000).toFixed(2) + 'B';
};

export default function HistoryScreen() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const limit = 50;

  // Filters
  const [chainFilter, setChainFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | 'buy' | 'sell'>('');
  const [showChainDropdown, setShowChainDropdown] = useState(false);
  const [showTypeDropdown, setShowTypeDropdown] = useState(false);

  // Report modal
  const [showReportModal, setShowReportModal] = useState(false);
  const [showReportViewer, setShowReportViewer] = useState(false);
  const [reportHtml, setReportHtml] = useState('');
  const [reportLoading, setReportLoading] = useState(false);
  const [reportWallet, setReportWallet] = useState<string>('');
  const [reportChain, setReportChain] = useState('');
  const [reportType, setReportType] = useState('');
  const [reportTimeframe, setReportTimeframe] = useState('30');
  const [showReportWalletDropdown, setShowReportWalletDropdown] = useState(false);
  const [showReportChainDropdown, setShowReportChainDropdown] = useState(false);
  const [showReportTypeDropdown, setShowReportTypeDropdown] = useState(false);
  const [showReportTimeframeDropdown, setShowReportTimeframeDropdown] = useState(false);

  const { selectedWallet, wallets } = useWalletStore();
  const { user } = useAuthStore();

  const loadData = async (reset = false) => {
    try {
      setIsLoading(true);
      const newOffset = reset ? 0 : offset;

      const { transactions: txs, total: totalCount } = await api.getTxHistory(
        selectedWallet?.id,
        chainFilter || undefined,
        limit,
        newOffset,
        typeFilter || undefined
      );

      if (reset) {
        setTransactions(txs);
        setOffset(limit);
      } else {
        setTransactions(prev => [...prev, ...txs]);
        setOffset(prev => prev + limit);
      }

      setTotal(totalCount);
      setHasMore(txs.length === limit && (newOffset + txs.length) < totalCount);
    } catch (err) {
      console.error('Failed to load transactions:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData(true);
    }, [selectedWallet?.id, chainFilter, typeFilter])
  );

  const loadMore = () => {
    if (!isLoading && hasMore) {
      loadData(false);
    }
  };

  const openTransaction = (tx: Transaction) => {
    const url = getScannerUrl(tx.chain, tx.hash);
    if (url) {
      Linking.openURL(url);
    }
  };

  const formatTime = (dateStr: string) => {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();

    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    if (diff < 604800000) return `${Math.floor(diff / 86400000)}d ago`;

    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const getStatusStyle = (status: Transaction['status']) => {
    switch (status) {
      case 'confirmed':
        return styles.statusConfirmed;
      case 'failed':
        return styles.statusFailed;
      default:
        return styles.statusPending;
    }
  };

  const generateReport = async () => {
    try {
      setReportLoading(true);

      const response = await api.generateTradingReport({
        walletId: reportWallet || undefined,
        chain: reportChain || undefined,
        type: reportType || undefined,
        timeframe: reportTimeframe,
      });

      if (response.success && response.html) {
        setReportHtml(response.html);
        setShowReportModal(false);
        setShowReportViewer(true);
      } else {
        Alert.alert('Error', 'Failed to generate report');
      }
    } catch (err) {
      console.error('Failed to generate report:', err);
      Alert.alert('Error', 'Failed to generate report. Please try again.');
    } finally {
      setReportLoading(false);
    }
  };

  const openReportModal = () => {
    setReportWallet(selectedWallet?.id || '');
    setReportChain(chainFilter);
    setReportType(typeFilter);
    setReportTimeframe('30');
    setShowReportModal(true);
  };

  // Dropdown component
  const Dropdown = ({
    options,
    value,
    onChange,
    isOpen,
    setIsOpen,
    placeholder
  }: {
    options: { value: string; label: string }[];
    value: string;
    onChange: (value: string) => void;
    isOpen: boolean;
    setIsOpen: (open: boolean) => void;
    placeholder?: string;
  }) => {
    const selectedOption = options.find(o => o.value === value);

    return (
      <View style={styles.dropdownContainer}>
        <TouchableOpacity
          style={styles.dropdownButton}
          onPress={() => setIsOpen(!isOpen)}
        >
          <Text style={styles.dropdownButtonText}>
            {selectedOption?.label || placeholder}
          </Text>
          <Text style={styles.dropdownArrow}>{isOpen ? '▲' : '▼'}</Text>
        </TouchableOpacity>

        {isOpen && (
          <View style={styles.dropdownList}>
            {options.map((option) => (
              <TouchableOpacity
                key={option.value}
                style={[
                  styles.dropdownItem,
                  value === option.value && styles.dropdownItemSelected
                ]}
                onPress={() => {
                  onChange(option.value);
                  setIsOpen(false);
                }}
              >
                <Text style={[
                  styles.dropdownItemText,
                  value === option.value && styles.dropdownItemTextSelected
                ]}>
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isLoading && offset === 0}
            onRefresh={() => loadData(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={styles.backBtn}>{'< BACK'}</Text>
          </TouchableOpacity>
          <Text style={styles.title}>HISTORY</Text>
          <TouchableOpacity onPress={openReportModal} style={styles.reportBtn}>
            <Text style={styles.reportBtnText}>PDF</Text>
          </TouchableOpacity>
        </View>

        {/* Filters */}
        <View style={styles.filtersRow}>
          <View style={styles.filterItem}>
            <Dropdown
              options={CHAIN_OPTIONS}
              value={chainFilter}
              onChange={(v) => setChainFilter(v)}
              isOpen={showChainDropdown}
              setIsOpen={setShowChainDropdown}
              placeholder="All Chains"
            />
          </View>
          <View style={styles.filterItem}>
            <Dropdown
              options={TYPE_OPTIONS}
              value={typeFilter}
              onChange={(v) => setTypeFilter(v as '' | 'buy' | 'sell')}
              isOpen={showTypeDropdown}
              setIsOpen={setShowTypeDropdown}
              placeholder="All Types"
            />
          </View>
        </View>

        {/* Summary Row */}
        <View style={styles.summaryRow}>
          <Text style={styles.txCount}>{total} transactions</Text>
          <TouchableOpacity onPress={() => loadData(true)} style={styles.refreshBtn}>
            <Text style={styles.refreshBtnText}>↻</Text>
          </TouchableOpacity>
        </View>

        {/* Transactions List */}
        {transactions.length === 0 && !isLoading ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>📋</Text>
            <Text style={styles.emptyText}>No transactions yet</Text>
            <Text style={styles.emptySubtext}>Your trading history will appear here</Text>
          </View>
        ) : (
          <View style={styles.txList}>
            {transactions.map((tx, index) => (
              <TouchableOpacity
                key={tx.id || tx.hash || `tx-${index}`}
                style={styles.txCard}
                onPress={() => openTransaction(tx)}
                activeOpacity={0.8}
              >
                <View style={styles.txRow}>
                  {/* Type Badge */}
                  <View style={[
                    styles.txTypeBadge,
                    tx.type === 'buy' ? styles.buyBadge : styles.sellBadge,
                  ]}>
                    <Text style={[
                      styles.txTypeText,
                      tx.type === 'buy' ? styles.buyText : styles.sellText,
                    ]}>
                      {tx.type.toUpperCase()}
                    </Text>
                  </View>

                  {/* Token Info */}
                  <View style={styles.txInfo}>
                    <Text style={styles.txToken} numberOfLines={1}>
                      {tx.tokenSymbol || 'Unknown'}
                    </Text>
                    <View style={styles.txAmounts}>
                      <Text style={styles.txAmountIn}>
                        -{formatAmount(tx.amountIn)}
                      </Text>
                      <Text style={styles.txArrow}>→</Text>
                      <Text style={styles.txAmountOut}>
                        +{formatAmount(tx.amountOut)}
                      </Text>
                    </View>
                  </View>

                  {/* Meta Info */}
                  <View style={styles.txMeta}>
                    <View style={styles.chainBadge}>
                      <Text style={styles.chainText}>
                        {(tx.chain || '').toUpperCase().slice(0, 4)}
                      </Text>
                    </View>
                    <Text style={styles.txTime}>{formatTime(tx.createdAt)}</Text>
                    <View style={[styles.statusBadge, getStatusStyle(tx.status)]}>
                      <Text style={styles.statusText}>
                        {tx.status === 'confirmed' ? '✓' : tx.status === 'failed' ? '✗' : '...'}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Explorer Link */}
                <View style={styles.txFooter}>
                  <Text style={styles.txLink}>View on explorer →</Text>
                </View>
              </TouchableOpacity>
            ))}

            {/* Load More Button */}
            {hasMore && (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                onPress={loadMore}
                disabled={isLoading}
              >
                {isLoading ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Text style={styles.loadMoreText}>Load More</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>

      {/* Report Viewer Modal */}
      <Modal
        visible={showReportViewer}
        animationType="slide"
        onRequestClose={() => setShowReportViewer(false)}
      >
        <View style={styles.reportViewerContainer}>
          <View style={styles.reportViewerHeader}>
            <Text style={styles.reportViewerTitle}>Trading Report</Text>
            <TouchableOpacity onPress={() => setShowReportViewer(false)}>
              <Text style={styles.modalClose}>✕</Text>
            </TouchableOpacity>
          </View>
          <WebView
            source={{ html: reportHtml }}
            style={styles.webView}
            originWhitelist={['*']}
          />
        </View>
      </Modal>

      {/* Report Modal */}
      <Modal
        visible={showReportModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowReportModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Generate Report</Text>
              <TouchableOpacity onPress={() => setShowReportModal(false)}>
                <Text style={styles.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody}>
              {/* Wallet Filter */}
              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>Wallet</Text>
                <TouchableOpacity
                  style={styles.modalDropdown}
                  onPress={() => setShowReportWalletDropdown(!showReportWalletDropdown)}
                >
                  <Text style={styles.modalDropdownText}>
                    {reportWallet
                      ? wallets.find(w => w.id === reportWallet)?.name || 'Unknown'
                      : 'All Wallets'
                    }
                  </Text>
                  <Text style={styles.dropdownArrow}>▼</Text>
                </TouchableOpacity>
                {showReportWalletDropdown && (
                  <View style={styles.modalDropdownList}>
                    <TouchableOpacity
                      style={styles.modalDropdownItem}
                      onPress={() => {
                        setReportWallet('');
                        setShowReportWalletDropdown(false);
                      }}
                    >
                      <Text style={styles.modalDropdownItemText}>All Wallets</Text>
                    </TouchableOpacity>
                    {wallets.map((wallet) => (
                      <TouchableOpacity
                        key={wallet.id}
                        style={styles.modalDropdownItem}
                        onPress={() => {
                          setReportWallet(wallet.id);
                          setShowReportWalletDropdown(false);
                        }}
                      >
                        <Text style={styles.modalDropdownItemText}>{wallet.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>

              {/* Chain Filter */}
              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>Chain</Text>
                <TouchableOpacity
                  style={styles.modalDropdown}
                  onPress={() => setShowReportChainDropdown(!showReportChainDropdown)}
                >
                  <Text style={styles.modalDropdownText}>
                    {CHAIN_OPTIONS.find(c => c.value === reportChain)?.label || 'All Chains'}
                  </Text>
                  <Text style={styles.dropdownArrow}>▼</Text>
                </TouchableOpacity>
                {showReportChainDropdown && (
                  <View style={styles.modalDropdownList}>
                    {CHAIN_OPTIONS.map((option) => (
                      <TouchableOpacity
                        key={option.value}
                        style={styles.modalDropdownItem}
                        onPress={() => {
                          setReportChain(option.value);
                          setShowReportChainDropdown(false);
                        }}
                      >
                        <Text style={styles.modalDropdownItemText}>{option.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>

              {/* Type Filter */}
              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>Type</Text>
                <TouchableOpacity
                  style={styles.modalDropdown}
                  onPress={() => setShowReportTypeDropdown(!showReportTypeDropdown)}
                >
                  <Text style={styles.modalDropdownText}>
                    {TYPE_OPTIONS.find(t => t.value === reportType)?.label || 'All Types'}
                  </Text>
                  <Text style={styles.dropdownArrow}>▼</Text>
                </TouchableOpacity>
                {showReportTypeDropdown && (
                  <View style={styles.modalDropdownList}>
                    {TYPE_OPTIONS.map((option) => (
                      <TouchableOpacity
                        key={option.value}
                        style={styles.modalDropdownItem}
                        onPress={() => {
                          setReportType(option.value);
                          setShowReportTypeDropdown(false);
                        }}
                      >
                        <Text style={styles.modalDropdownItemText}>{option.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>

              {/* Timeframe Filter */}
              <View style={styles.modalField}>
                <Text style={styles.modalLabel}>Timeframe</Text>
                <TouchableOpacity
                  style={styles.modalDropdown}
                  onPress={() => setShowReportTimeframeDropdown(!showReportTimeframeDropdown)}
                >
                  <Text style={styles.modalDropdownText}>
                    {TIMEFRAME_OPTIONS.find(t => t.value === reportTimeframe)?.label || 'Last 30 days'}
                  </Text>
                  <Text style={styles.dropdownArrow}>▼</Text>
                </TouchableOpacity>
                {showReportTimeframeDropdown && (
                  <View style={styles.modalDropdownList}>
                    {TIMEFRAME_OPTIONS.map((option) => (
                      <TouchableOpacity
                        key={option.value}
                        style={styles.modalDropdownItem}
                        onPress={() => {
                          setReportTimeframe(option.value);
                          setShowReportTimeframeDropdown(false);
                        }}
                      >
                        <Text style={styles.modalDropdownItemText}>{option.label}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            </ScrollView>

            {/* Generate Button */}
            <TouchableOpacity
              style={[styles.generateBtn, reportLoading && styles.generateBtnDisabled]}
              onPress={generateReport}
              disabled={reportLoading}
            >
              <LinearGradient
                colors={['#00e5ff', '#00b8d4']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.generateBtnGradient}
              >
                {reportLoading ? (
                  <ActivityIndicator size="small" color={colors.bgVoid} />
                ) : (
                  <Text style={styles.generateBtnText}>GENERATE REPORT</Text>
                )}
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
    padding: spacing.lg,
    paddingTop: spacing.xxl + spacing.lg,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  backBtn: {
    fontSize: fontSizes.sm,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 3,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  reportBtn: {
    backgroundColor: colors.accentDim,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  reportBtnText: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },

  // Filters
  filtersRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.md,
    zIndex: 100,
  },
  filterItem: {
    flex: 1,
    zIndex: 100,
  },
  dropdownContainer: {
    position: 'relative',
    zIndex: 100,
  },
  dropdownButton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  dropdownButtonText: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
  },
  dropdownArrow: {
    fontSize: 10,
    color: colors.textMuted,
  },
  dropdownList: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    marginTop: 4,
    zIndex: 1000,
    elevation: 5,
  },
  dropdownItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  dropdownItemSelected: {
    backgroundColor: colors.accentDim,
  },
  dropdownItemText: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
  },
  dropdownItemTextSelected: {
    color: colors.accent,
  },

  // Summary Row
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  txCount: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
  refreshBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.sm,
  },
  refreshBtnText: {
    fontSize: 18,
    color: colors.accent,
  },

  // Empty State
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl * 2,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: spacing.md,
  },
  emptyText: {
    fontSize: fontSizes.lg,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  emptySubtext: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },

  // Transaction List
  txList: {
    gap: spacing.sm,
  },
  txCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  txTypeBadge: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  buyBadge: {
    backgroundColor: colors.accentDim,
  },
  sellBadge: {
    backgroundColor: colors.errorDim,
  },
  txTypeText: {
    fontSize: fontSizes.xs,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  buyText: {
    color: colors.accent,
  },
  sellText: {
    color: colors.error,
  },
  txInfo: {
    flex: 1,
  },
  txToken: {
    fontSize: fontSizes.md,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  txAmounts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  txAmountIn: {
    fontSize: fontSizes.xs,
    color: colors.error,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  txArrow: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
  },
  txAmountOut: {
    fontSize: fontSizes.xs,
    color: colors.success,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  txMeta: {
    alignItems: 'flex-end',
    gap: 4,
  },
  chainBadge: {
    backgroundColor: colors.accentDim,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.xs,
  },
  chainText: {
    fontSize: 10,
    color: colors.accent,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  txTime: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
  },
  statusBadge: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  statusConfirmed: {
    backgroundColor: 'rgba(0, 255, 136, 0.2)',
  },
  statusFailed: {
    backgroundColor: 'rgba(255, 51, 102, 0.2)',
  },
  statusPending: {
    backgroundColor: 'rgba(255, 193, 7, 0.2)',
  },
  statusText: {
    fontSize: 10,
    color: colors.textPrimary,
  },
  txFooter: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    alignItems: 'flex-end',
  },
  txLink: {
    fontSize: fontSizes.xs,
    color: colors.accent,
  },

  // Load More
  loadMoreBtn: {
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  loadMoreText: {
    fontSize: fontSizes.sm,
    color: colors.accent,
    fontWeight: '600',
  },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalContent: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    width: '100%',
    maxWidth: 400,
    maxHeight: '80%',
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: fontSizes.lg,
    fontWeight: 'bold',
    color: colors.textPrimary,
  },
  modalClose: {
    fontSize: 20,
    color: colors.textMuted,
  },
  modalBody: {
    padding: spacing.lg,
  },
  modalField: {
    marginBottom: spacing.lg,
    zIndex: 100,
  },
  modalLabel: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    marginBottom: spacing.sm,
  },
  modalDropdown: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.bgVoid,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  modalDropdownText: {
    fontSize: fontSizes.md,
    color: colors.textPrimary,
  },
  modalDropdownList: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    marginTop: spacing.xs,
  },
  modalDropdownItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalDropdownItemText: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
  },
  generateBtn: {
    margin: spacing.lg,
    marginTop: 0,
  },
  generateBtnDisabled: {
    opacity: 0.5,
  },
  generateBtnGradient: {
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  generateBtnText: {
    fontSize: fontSizes.md,
    fontWeight: 'bold',
    color: colors.bgVoid,
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },

  // Report Viewer
  reportViewerContainer: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  reportViewerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
    paddingTop: spacing.xxl + spacing.lg,
    backgroundColor: colors.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  reportViewerTitle: {
    fontSize: fontSizes.lg,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  webView: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
});
