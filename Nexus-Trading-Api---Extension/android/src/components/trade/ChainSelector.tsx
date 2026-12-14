/**
 * ChainSelector Component
 * For selecting blockchain networks
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Select, SelectOption } from '@/components/ui';
import { chainList, ChainConfig } from '@/constants/chains';
import { colors, fonts, spacing } from '@/constants/theme';

interface ChainSelectorProps {
  value: string;
  onChange: (chain: string) => void;
  walletType?: 'EVM' | 'SOLANA';
}

export function ChainSelector({
  value,
  onChange,
  walletType,
}: ChainSelectorProps) {
  // Filter chains based on wallet type
  const availableChains = walletType
    ? chainList.filter((c) => c.type === walletType)
    : chainList;

  const options: SelectOption[] = availableChains.map((chain) => ({
    value: chain.id,
    label: chain.name.toUpperCase(),
    icon: (
      <View style={[styles.chainIcon, getChainStyle(chain.id)]}>
        <Text style={styles.chainSymbol}>{chain.symbol[0]}</Text>
      </View>
    ),
  }));

  return <Select options={options} value={value} onChange={onChange} />;
}

function getChainStyle(chainId: string): { backgroundColor: string } {
  const chainColors: Record<string, string> = {
    ethereum: 'rgba(98, 126, 234, 0.3)',
    base: 'rgba(0, 82, 255, 0.3)',
    arbitrum: 'rgba(40, 160, 240, 0.3)',
    polygon: 'rgba(130, 71, 229, 0.3)',
    avalanche: 'rgba(232, 65, 66, 0.3)',
    bsc: 'rgba(243, 186, 47, 0.3)',
    solana: 'rgba(153, 69, 255, 0.3)',
  };

  return { backgroundColor: chainColors[chainId] || colors.accentDim };
}

const styles = StyleSheet.create({
  chainIcon: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chainSymbol: {
    fontFamily: fonts.mono.bold,
    fontSize: 10,
    color: colors.textPrimary,
  },
});

export default ChainSelector;
