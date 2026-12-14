/**
 * WalletSelector Component
 * For selecting wallets
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Select, SelectOption } from '@/components/ui';
import { Wallet } from '@/types';
import { colors, fonts } from '@/constants/theme';

interface WalletSelectorProps {
  wallets: Wallet[];
  selectedWallet: Wallet | null;
  onSelect: (wallet: Wallet) => void;
}

export function WalletSelector({
  wallets,
  selectedWallet,
  onSelect,
}: WalletSelectorProps) {
  const options: SelectOption[] = wallets.map((wallet, index) => ({
    value: wallet.id ? String(wallet.id) : `wallet-${index}`,
    label: wallet.name || `Wallet ${index + 1}`,
    icon: (
      <View
        style={[
          styles.walletIcon,
          wallet.type === 'SOLANA' ? styles.solanaIcon : styles.evmIcon,
        ]}
      >
        <Text style={styles.walletSymbol}>
          {wallet.type === 'SOLANA' ? 'S' : 'E'}
        </Text>
      </View>
    ),
  }));

  const handleChange = (walletId: string) => {
    let wallet: Wallet | undefined;

    // Check if it's a fallback index-based key
    if (walletId.startsWith('wallet-')) {
      const index = parseInt(walletId.replace('wallet-', ''), 10);
      if (!isNaN(index) && index >= 0 && index < wallets.length) {
        wallet = wallets[index];
      }
    } else {
      // Find by actual wallet ID
      wallet = wallets.find((w) => String(w.id) === walletId);
    }

    if (wallet) {
      onSelect(wallet);
    }
  };

  return (
    <Select
      options={options}
      value={selectedWallet?.id ? String(selectedWallet.id) : ''}
      onChange={handleChange}
      placeholder="Select wallet"
    />
  );
}

const styles = StyleSheet.create({
  walletIcon: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  evmIcon: {
    backgroundColor: colors.accentDim,
  },
  solanaIcon: {
    backgroundColor: 'rgba(153, 69, 255, 0.15)',
  },
  walletSymbol: {
    fontFamily: fonts.mono.bold,
    fontSize: 10,
    color: colors.textPrimary,
  },
});

export default WalletSelector;
