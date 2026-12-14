/**
 * TransactionItem Component
 * Displays transaction history item
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { Transaction } from '@/types';
import { getScannerUrl } from '@/constants/chains';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface TransactionItemProps {
  transaction: Transaction;
}

export function TransactionItem({ transaction }: TransactionItemProps) {
  const formatAmount = (amount: string) => {
    const value = parseFloat(amount);
    if (value >= 1000000) {
      return (value / 1000000).toFixed(2) + 'M';
    }
    if (value >= 1000) {
      return (value / 1000).toFixed(2) + 'K';
    }
    if (value < 0.001 && value > 0) {
      return value.toExponential(2);
    }
    return value.toFixed(4);
  };

  const formatTime = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(hours / 24);

    if (days > 0) return `${days}d ago`;
    if (hours > 0) return `${hours}h ago`;
    return 'Just now';
  };

  const openExplorer = () => {
    const url = getScannerUrl(transaction.chain, transaction.hash);
    if (url) {
      Linking.openURL(url);
    }
  };

  return (
    <TouchableOpacity
      style={styles.container}
      onPress={openExplorer}
      activeOpacity={0.8}
    >
      <View
        style={[
          styles.typeIcon,
          transaction.type === 'buy' ? styles.buyIcon : styles.sellIcon,
        ]}
      >
        <Text style={styles.typeText}>
          {transaction.type === 'buy' ? 'BUY' : 'SELL'}
        </Text>
      </View>

      <View style={styles.info}>
        <Text style={styles.token} numberOfLines={1}>
          {transaction.tokenSymbol || 'Unknown Token'}
        </Text>
        <View style={styles.amounts}>
          <Text style={styles.amountIn}>
            -{formatAmount(transaction.amountIn)}
          </Text>
          <Text style={styles.arrow}>→</Text>
          <Text style={styles.amountOut}>
            +{formatAmount(transaction.amountOut)}
          </Text>
        </View>
      </View>

      <View style={styles.meta}>
        <Text style={styles.chain}>{transaction.chain.toUpperCase()}</Text>
        <Text style={styles.time}>{formatTime(transaction.createdAt)}</Text>
        <Text
          style={[
            styles.status,
            transaction.status === 'confirmed' && styles.statusConfirmed,
            transaction.status === 'pending' && styles.statusPending,
            transaction.status === 'failed' && styles.statusFailed,
          ]}
        >
          {transaction.status.toUpperCase()}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    marginBottom: spacing.xs,
  },
  typeIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buyIcon: {
    backgroundColor: colors.successDim,
  },
  sellIcon: {
    backgroundColor: colors.errorDim,
  },
  typeText: {
    fontFamily: fonts.mono.bold,
    fontSize: 10,
    color: colors.textPrimary,
  },
  info: {
    flex: 1,
    minWidth: 0,
  },
  token: {
    fontFamily: fonts.mono.semiBold,
    fontSize: 12,
    color: colors.textPrimary,
  },
  amounts: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  amountIn: {
    fontFamily: fonts.mono.regular,
    fontSize: 10,
    color: colors.error,
  },
  arrow: {
    fontFamily: fonts.mono.regular,
    fontSize: 10,
    color: colors.textMuted,
  },
  amountOut: {
    fontFamily: fonts.mono.regular,
    fontSize: 10,
    color: colors.success,
  },
  meta: {
    alignItems: 'flex-end',
    gap: 2,
  },
  chain: {
    fontFamily: fonts.mono.medium,
    fontSize: 9,
    paddingHorizontal: 4,
    paddingVertical: 2,
    backgroundColor: colors.accentDim,
    color: colors.accent,
    borderRadius: 3,
  },
  time: {
    fontFamily: fonts.mono.regular,
    fontSize: 9,
    color: colors.textMuted,
  },
  status: {
    fontFamily: fonts.mono.medium,
    fontSize: 8,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 2,
  },
  statusConfirmed: {
    backgroundColor: colors.successDim,
    color: colors.success,
  },
  statusPending: {
    backgroundColor: colors.warningDim,
    color: colors.warning,
  },
  statusFailed: {
    backgroundColor: colors.errorDim,
    color: colors.error,
  },
});

export default TransactionItem;
