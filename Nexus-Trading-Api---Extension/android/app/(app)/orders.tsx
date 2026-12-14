/**
 * Orders Screen - Active + History tabs with order cards
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Alert,
  Linking,
} from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useOrderStore } from '@/store/orderStore';
import { useWalletStore } from '@/store/walletStore';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import CreateOrderModal from '@/components/trade/CreateOrderModal';
import type { Order, OrderType, CreateOrderRequest } from '@/types';

const ORDER_TYPE_LABELS: Record<string, string> = {
  limit_buy: 'LIMIT BUY',
  limit_sell: 'LIMIT SELL',
  stop_loss: 'STOP LOSS',
};

const STATUS_COLORS: Record<string, string> = {
  active: colors.accent,
  executing: '#fbbf24',
  filled: colors.success,
  failed: colors.error,
  cancelled: colors.textMuted,
  expired: colors.textMuted,
};

const TYPE_COLORS: Record<string, { text: string; bg: string }> = {
  limit_buy: { text: colors.success, bg: colors.successDim },
  limit_sell: { text: colors.accent, bg: colors.accentDim },
  stop_loss: { text: colors.error, bg: colors.errorDim },
};

const CHAIN_EXPLORERS: Record<string, string> = {
  ethereum: 'https://etherscan.io/tx/',
  base: 'https://basescan.org/tx/',
  arbitrum: 'https://arbiscan.io/tx/',
  polygon: 'https://polygonscan.com/tx/',
  avalanche: 'https://snowscan.xyz/tx/',
  bsc: 'https://bscscan.com/tx/',
  solana: 'https://solscan.io/tx/',
};

const DEXSCREENER_CHAIN: Record<string, string> = {
  ethereum: 'ethereum', base: 'base', arbitrum: 'arbitrum',
  polygon: 'polygon', avalanche: 'avalanche', bsc: 'bsc', solana: 'solana',
};
const GMGN_CHAIN: Record<string, string> = {
  ethereum: 'eth', base: 'base', arbitrum: 'arbitrum',
  polygon: 'polygon', avalanche: 'avax', bsc: 'bsc', solana: 'sol',
};

export default function OrdersScreen() {
  const [activeTab, setActiveTab] = useState<'active' | 'history'>('active');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [presetType, setPresetType] = useState<OrderType>('limit_buy');

  const { activeOrders, historyOrders, isLoading, loadActiveOrders, loadHistoryOrders, createOrder, cancelOrder, currentToken } =
    useOrderStore();
  const { selectedWallet, selectedChain } = useWalletStore();

  useFocusEffect(
    useCallback(() => {
      loadActiveOrders();
      loadHistoryOrders();
    }, [])
  );

  const handleRefresh = () => {
    if (activeTab === 'active') {
      loadActiveOrders();
    } else {
      loadHistoryOrders();
    }
  };

  const handleCancel = (orderId: string) => {
    Alert.alert('Cancel Order', 'Are you sure you want to cancel this order?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Yes',
        style: 'destructive',
        onPress: async () => {
          const result = await cancelOrder(orderId);
          if (!result.success) {
            Alert.alert('Error', result.error || 'Failed to cancel order');
          }
        },
      },
    ]);
  };

  const handleCreateOrder = async (data: CreateOrderRequest) => {
    return createOrder(data);
  };

  const openTx = (chain: string, hash: string) => {
    const explorer = CHAIN_EXPLORERS[chain];
    if (explorer) {
      Linking.openURL(explorer + hash);
    }
  };

  const openDexScreener = (chain: string, tokenAddress: string) => {
    const slug = DEXSCREENER_CHAIN[chain] || chain;
    Linking.openURL(`https://dexscreener.com/${slug}/${tokenAddress}`);
  };

  const openGmgn = (chain: string, tokenAddress: string) => {
    const slug = GMGN_CHAIN[chain] || chain;
    Linking.openURL(`https://gmgn.ai/${slug}/token/${tokenAddress}`);
  };

  const formatMarketCap = (value: number | undefined | null): string => {
    if (value == null || isNaN(value)) return '$--';
    if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
    if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
    if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(value);
  };

  const renderOrderCard = ({ item: order }: { item: Order }) => {
    const typeColors = TYPE_COLORS[order.type] || { text: colors.textSecondary, bg: 'transparent' };
    const statusColor = STATUS_COLORS[order.status] || colors.textMuted;
    const isBuy = order.type === 'limit_buy';

    return (
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={[styles.typeBadge, { backgroundColor: typeColors.bg }]}>
            <Text style={[styles.typeBadgeText, { color: typeColors.text }]}>
              {ORDER_TYPE_LABELS[order.type] || order.type}
            </Text>
          </View>
          {order.trailingPercent ? (
            <View style={[styles.trailBadge, { backgroundColor: order.trailingActive ? '#fbbf2422' : colors.bgSecondary }]}>
              <Text style={[styles.trailBadgeText, { color: order.trailingActive ? '#fbbf24' : colors.textMuted }]}>
                Trail {order.trailingPercent}%{order.trailingActive && order.trailingPeakMcap ? ` ${isBuy ? '↓' : '↑'}${formatMarketCap(order.trailingPeakMcap)}` : ''}
              </Text>
            </View>
          ) : null}
          <View style={[styles.statusBadge, { backgroundColor: statusColor + '22' }]}>
            <Text style={[styles.statusBadgeText, { color: statusColor }]}>{order.status}</Text>
          </View>
        </View>

        <View style={styles.cardBody}>
          <Text style={styles.cardToken}>{order.tokenSymbol}</Text>
          <Text style={styles.cardPrice}>@ {formatMarketCap(order.triggerMarketCap)} mcap</Text>
          <Text style={styles.cardAmount}>
            {isBuy ? `${order.amountIn} native` : `${order.amountIn}%`}
          </Text>
        </View>

        {order.estimatedOutput?.usdAmount ? (
          <Text style={styles.cardEstimate}>
            {isBuy
              ? `~${order.estimatedOutput.tokensAmount?.toLocaleString() ?? '?'} ${order.tokenSymbol} ($${order.estimatedOutput.usdAmount.toFixed(2)})`
              : `~${order.estimatedOutput.nativeAmount?.toFixed(4) ?? '?'} ${order.estimatedOutput.nativeSymbol ?? ''} ($${order.estimatedOutput.usdAmount.toFixed(2)})`
            }
          </Text>
        ) : null}

        <View style={styles.cardFooter}>
          <Text style={styles.cardChain}>{order.chain.toUpperCase()}</Text>
          <View style={styles.cardActions}>
            <TouchableOpacity
              style={styles.extLinkBtn}
              onPress={() => openDexScreener(order.chain, order.tokenAddress)}
            >
              <Text style={styles.extLinkText}>DEX</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.extLinkBtn}
              onPress={() => openGmgn(order.chain, order.tokenAddress)}
            >
              <Text style={styles.extLinkText}>GMGN</Text>
            </TouchableOpacity>
            {order.status === 'active' && (
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => handleCancel(order._id)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
            )}
            {order.executionTxHash && (
              <TouchableOpacity onPress={() => openTx(order.chain, order.executionTxHash!)}>
                <Text style={styles.txLink}>TX</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    );
  };

  const data = activeTab === 'active' ? activeOrders : historyOrders;

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backBtnText}>{'<'}</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Orders</Text>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => {
            setPresetType('limit_buy');
            setShowCreateModal(true);
          }}
        >
          <Text style={styles.addBtnText}>+</Text>
        </TouchableOpacity>
      </View>

      {/* Tabs */}
      <View style={styles.tabs}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'active' && styles.tabActive]}
          onPress={() => setActiveTab('active')}
        >
          <Text style={[styles.tabText, activeTab === 'active' && styles.tabTextActive]}>
            Active
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'history' && styles.tabActive]}
          onPress={() => setActiveTab('history')}
        >
          <Text style={[styles.tabText, activeTab === 'history' && styles.tabTextActive]}>
            History
          </Text>
        </TouchableOpacity>
      </View>

      {/* Order List */}
      <FlatList
        data={data}
        keyExtractor={(item) => item._id}
        renderItem={renderOrderCard}
        refreshControl={
          <RefreshControl
            refreshing={isLoading}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
          />
        }
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyText}>
              {activeTab === 'active' ? 'No active orders' : 'No order history'}
            </Text>
          </View>
        }
      />

      {/* Create Order Modal */}
      <CreateOrderModal
        visible={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreateOrder}
        walletId={selectedWallet?.id || ''}
        chain={selectedChain}
        presetType={presetType}
        walletAuthorized={selectedWallet?.orderAuthorized}
        tokenAddress={currentToken?.address}
        tokenSymbol={currentToken?.symbol}
        tokenName={currentToken?.name}
        tokenDecimals={currentToken?.decimals}
        currentPrice={currentToken?.priceUsd}
        currentMarketCap={currentToken?.marketCap}
        tokenBalance={currentToken?.tokenBalance}
        tokenBalanceUsd={currentToken?.tokenBalanceUsd}
        pairAddress={currentToken?.pairAddress}
        dexId={currentToken?.dexId}
        dexVersion={currentToken?.dexVersion}
        quoteToken={currentToken?.quoteToken}
        labels={currentToken?.labels}
        nativePriceUsd={currentToken?.nativePriceUsd}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    paddingTop: spacing.xl + 20,
  },
  backBtn: {
    padding: spacing.sm,
  },
  backBtnText: {
    fontSize: 18,
    color: colors.accent,
    fontWeight: '600',
  },
  title: {
    flex: 1,
    fontSize: fontSizes.lg,
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
  },
  addBtn: {
    width: 32,
    height: 32,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: {
    fontSize: 18,
    color: colors.accent,
    fontWeight: '600',
  },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  tab: {
    flex: 1,
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  tabActive: {
    backgroundColor: colors.accentDim,
  },
  tabText: {
    fontSize: fontSizes.xs,
    fontWeight: '600',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tabTextActive: {
    color: colors.accent,
  },
  listContent: {
    padding: spacing.md,
    paddingTop: spacing.xs,
  },
  card: {
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  typeBadge: {
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
    borderRadius: 3,
  },
  typeBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: 'JetBrainsMono',
  },
  trailBadge: {
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
    borderRadius: 3,
  },
  trailBadgeText: {
    fontSize: 8,
    fontWeight: '600',
    letterSpacing: 0.3,
    fontFamily: 'JetBrainsMono',
  },
  statusBadge: {
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
    borderRadius: 3,
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: 'JetBrainsMono',
  },
  cardBody: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  cardToken: {
    fontSize: fontSizes.sm,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  cardPrice: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  cardAmount: {
    fontSize: fontSizes.xs,
    color: colors.textSecondary,
  },
  cardEstimate: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginBottom: spacing.xs,
    fontStyle: 'italic',
  },
  cardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardChain: {
    fontSize: 10,
    color: colors.textMuted,
    letterSpacing: 0.5,
  },
  cardActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  extLinkBtn: {
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
  },
  extLinkText: {
    fontSize: 9,
    color: colors.textMuted,
    fontWeight: '600',
  },
  cancelBtn: {
    paddingVertical: 2,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.errorDim,
    borderRadius: radius.sm,
  },
  cancelBtnText: {
    fontSize: 9,
    color: colors.error,
    fontWeight: '600',
  },
  txLink: {
    fontSize: 9,
    color: colors.accent,
    fontWeight: '600',
  },
  empty: {
    alignItems: 'center',
    paddingVertical: spacing.xxl,
  },
  emptyText: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
});
