/**
 * HoldingCard Component
 * Displays token holding information
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Holding } from '@/types';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface HoldingCardProps {
  holding: Holding;
  onSell?: (holding: Holding) => void;
  onPress?: (holding: Holding) => void;
}

export function HoldingCard({ holding, onSell, onPress }: HoldingCardProps) {
  const formatBalance = (balance: string, decimals: number) => {
    const value = parseFloat(balance) / Math.pow(10, decimals);
    if (value >= 1000000) {
      return (value / 1000000).toFixed(2) + 'M';
    }
    if (value >= 1000) {
      return (value / 1000).toFixed(2) + 'K';
    }
    if (value < 0.001) {
      return value.toExponential(2);
    }
    return value.toFixed(4);
  };

  const formatUsd = (value: number | undefined) => {
    if (!value) return '$0.00';
    if (value >= 1000) {
      return '$' + (value / 1000).toFixed(2) + 'K';
    }
    return '$' + value.toFixed(2);
  };

  return (
    <TouchableOpacity
      style={styles.container}
      onPress={() => onPress?.(holding)}
      activeOpacity={0.8}
    >
      <View style={styles.icon}>
        <Text style={styles.iconText}>
          {holding.tokenSymbol.slice(0, 2).toUpperCase()}
        </Text>
      </View>

      <View style={styles.info}>
        <Text style={styles.symbol} numberOfLines={1}>
          {holding.tokenSymbol}
        </Text>
        <Text style={styles.balance} numberOfLines={1}>
          {formatBalance(holding.balance, holding.decimals)}
        </Text>
      </View>

      <View style={styles.meta}>
        <Text style={styles.chain}>{holding.chain.toUpperCase()}</Text>
        {holding.usdValue !== undefined && (
          <Text style={styles.usd}>{formatUsd(holding.usdValue)}</Text>
        )}
      </View>

      {onSell && (
        <TouchableOpacity
          style={styles.sellButton}
          onPress={() => onSell(holding)}
        >
          <Text style={styles.sellText}>SELL</Text>
        </TouchableOpacity>
      )}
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
  icon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    fontFamily: fonts.mono.bold,
    fontSize: 10,
    color: colors.accent,
  },
  info: {
    flex: 1,
    minWidth: 0,
  },
  symbol: {
    fontFamily: fonts.mono.semiBold,
    fontSize: 12,
    color: colors.textPrimary,
  },
  balance: {
    fontFamily: fonts.mono.regular,
    fontSize: 10,
    color: colors.textMuted,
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
  usd: {
    fontFamily: fonts.mono.medium,
    fontSize: 10,
    color: colors.textSecondary,
  },
  sellButton: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    backgroundColor: colors.errorDim,
    borderRadius: radius.sm,
  },
  sellText: {
    fontFamily: fonts.mono.bold,
    fontSize: 9,
    color: colors.error,
  },
});

export default HoldingCard;
