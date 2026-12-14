/**
 * QuickAmountGrid Component
 * Grid of quick buy amount buttons
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface QuickAmountGridProps {
  amounts: number[];
  selectedAmount: number | null;
  onSelect: (amount: number) => void;
  symbol?: string;
}

export function QuickAmountGrid({
  amounts,
  selectedAmount,
  onSelect,
  symbol = 'ETH',
}: QuickAmountGridProps) {
  const formatAmount = (amount: number) => {
    return amount >= 1 ? amount.toString() : amount.toFixed(2);
  };

  return (
    <View style={styles.grid}>
      {amounts.map((amount) => {
        const isSelected = selectedAmount === amount;
        return (
          <TouchableOpacity
            key={amount}
            style={[
              styles.button,
              isSelected && styles.buttonSelected,
            ]}
            onPress={() => onSelect(amount)}
            activeOpacity={0.7}
          >
            <Text style={[styles.buttonText, isSelected && styles.buttonTextSelected]}>
              {formatAmount(amount)}
            </Text>
            <Text style={[styles.symbol, isSelected && styles.symbolSelected]}>
              {symbol}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  button: {
    flexBasis: '23%',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSelected: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  buttonText: {
    fontFamily: fonts.mono.semiBold,
    fontSize: 12,
    color: colors.textSecondary,
  },
  buttonTextSelected: {
    color: colors.accent,
  },
  symbol: {
    fontFamily: fonts.mono.regular,
    fontSize: 9,
    color: colors.textMuted,
    marginTop: 2,
  },
  symbolSelected: {
    color: colors.accent,
  },
});

export default QuickAmountGrid;
