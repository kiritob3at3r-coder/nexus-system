/**
 * Card Component
 * Styled to match extension design
 */

import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import { colors, spacing, radius } from '@/constants/theme';

interface CardProps {
  children: React.ReactNode;
  variant?: 'default' | 'elevated' | 'buy' | 'sell';
  style?: ViewStyle;
  padding?: keyof typeof spacing;
}

export function Card({
  children,
  variant = 'default',
  style,
  padding = 'md',
}: CardProps) {
  return (
    <View
      style={[
        styles.base,
        styles[variant],
        { padding: spacing[padding] },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    borderWidth: 1,
  },
  default: {
    backgroundColor: colors.bgSecondary,
    borderColor: colors.border,
  },
  elevated: {
    backgroundColor: colors.bgElevated,
    borderColor: colors.border,
  },
  buy: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  sell: {
    backgroundColor: colors.errorDim,
    borderColor: colors.error,
  },
});

export default Card;
