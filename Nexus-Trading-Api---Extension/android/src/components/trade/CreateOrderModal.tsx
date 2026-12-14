/**
 * Create Order Modal - Form for creating limit/stop-loss orders
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  ScrollView,
  Alert,
} from 'react-native';
import { Modal } from '@/components/ui/Modal';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import type { OrderType, CreateOrderRequest } from '@/types';

const ORDER_TYPES: { value: OrderType; label: string }[] = [
  { value: 'limit_buy', label: 'Limit Buy' },
  { value: 'limit_sell', label: 'Limit Sell' },
  { value: 'stop_loss', label: 'Stop Loss' },
];

const EXPIRY_OPTIONS = [
  { value: '', label: 'Never' },
  { value: '1h', label: '1 Hour' },
  { value: '6h', label: '6 Hours' },
  { value: '24h', label: '24 Hours' },
  { value: '7d', label: '7 Days' },
  { value: '30d', label: '30 Days' },
];

interface Props {
  visible: boolean;
  onClose: () => void;
  onSubmit: (data: CreateOrderRequest) => Promise<{ success: boolean; error?: string }>;
  walletId: string;
  chain: string;
  tokenAddress?: string;
  tokenSymbol?: string;
  tokenName?: string;
  tokenDecimals?: number;
  currentPrice?: number;
  currentMarketCap?: number;
  tokenBalance?: number;
  tokenBalanceUsd?: number;
  pairAddress?: string;
  dexId?: string;
  dexVersion?: string;
  quoteToken?: { address: string; symbol: string };
  labels?: string[];
  presetType?: OrderType;
  nativePriceUsd?: number;
  walletAuthorized?: boolean;
}

const NATIVE_SYMBOLS: Record<string, string> = {
  ethereum: 'ETH', base: 'ETH', arbitrum: 'ETH',
  polygon: 'MATIC', avalanche: 'AVAX', bsc: 'BNB', solana: 'SOL',
};

function formatMarketCap(value: number | undefined | null): string {
  if (value == null || isNaN(value)) return '$--';
  if (value >= 1e9) return '$' + (value / 1e9).toFixed(2) + 'B';
  if (value >= 1e6) return '$' + (value / 1e6).toFixed(2) + 'M';
  if (value >= 1e3) return '$' + (value / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(value);
}

export default function CreateOrderModal({
  visible,
  onClose,
  onSubmit,
  walletId,
  chain,
  tokenAddress,
  tokenSymbol,
  tokenName,
  tokenDecimals,
  currentPrice,
  currentMarketCap,
  tokenBalance,
  tokenBalanceUsd,
  pairAddress,
  dexId,
  dexVersion,
  quoteToken,
  labels,
  presetType,
  nativePriceUsd,
  walletAuthorized,
}: Props) {
  const [orderType, setOrderType] = useState<OrderType>(presetType || 'limit_buy');
  const [triggerMcap, setTriggerMcap] = useState('');
  const [amountIn, setAmountIn] = useState('');
  const [slippage, setSlippage] = useState('1');
  const [expiresIn, setExpiresIn] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (presetType) setOrderType(presetType);
  }, [presetType]);

  useEffect(() => {
    if (visible) {
      setTriggerMcap('');
      setAmountIn('');
      setSlippage('1');
      setExpiresIn('');
      setError('');
    }
  }, [visible]);

  const isBuy = orderType === 'limit_buy';
  const isSell = !isBuy;
  const amountLabel = isBuy ? 'Amount (native)' : 'Sell % (1-100)';
  const nativeSym = NATIVE_SYMBOLS[chain] || 'ETH';

  // Sell estimation
  const sellEstimate = (() => {
    if (!isSell) return null;
    const targetMcap = parseFloat(triggerMcap);
    const pct = parseFloat(amountIn);
    if (!targetMcap || !pct || !currentMarketCap || !currentPrice || !tokenBalance || tokenBalance <= 0) return null;
    const priceAtTarget = currentPrice * (targetMcap / currentMarketCap);
    const tokensToSell = tokenBalance * (pct / 100);
    const usdValue = tokensToSell * priceAtTarget;
    const nativeValue = nativePriceUsd && nativePriceUsd > 0 ? usdValue / nativePriceUsd : 0;
    return { nativeValue, usdValue, nativeSym };
  })();

  const handleSubmit = async () => {
    setError('');

    if (!triggerMcap || !amountIn) {
      setError('Fill all required fields');
      return;
    }

    if (!walletAuthorized) {
      setError('Authorize your wallet first in wallet settings');
      return;
    }

    if (!tokenAddress || !tokenSymbol) {
      setError('No token loaded');
      return;
    }

    // Chain validation — orders only on Ethereum
    if (chain !== 'ethereum') {
      setError('Orders are currently only available on Ethereum');
      return;
    }

    // Market cap validation
    const mcapVal = parseFloat(triggerMcap);
    if (isNaN(mcapVal) || mcapVal <= 0) {
      setError('Target market cap must be greater than $0');
      return;
    }

    // Amount validation
    const amtVal = parseFloat(amountIn);
    if (isBuy) {
      if (isNaN(amtVal) || amtVal <= 0) {
        setError('Buy amount must be greater than 0');
        return;
      }
    } else {
      if (isNaN(amtVal) || amtVal < 1 || amtVal > 100) {
        setError('Sell percentage must be between 1 and 100');
        return;
      }
    }

    // Slippage validation
    const slippageVal = parseFloat(slippage);
    if (isNaN(slippageVal) || slippageVal < 0.1 || slippageVal > 50) {
      setError('Slippage must be between 0.1% and 50%');
      return;
    }

    if (isSell && (!tokenBalance || tokenBalance <= 0)) {
      setError('No token balance to sell');
      return;
    }

    // Calculate expiry
    let expiresAt: string | undefined;
    if (expiresIn) {
      const now = Date.now();
      const map: Record<string, number> = {
        '1h': 3600000,
        '6h': 21600000,
        '24h': 86400000,
        '7d': 604800000,
        '30d': 2592000000,
      };
      expiresAt = new Date(now + (map[expiresIn] || 0)).toISOString();
    }

    setIsLoading(true);
    try {
      const orderData: CreateOrderRequest = {
        walletId,
        type: orderType,
        chain,
        tokenAddress,
        tokenSymbol,
        tokenName: tokenName || tokenSymbol,
        tokenDecimals: tokenDecimals || (chain === 'solana' ? 9 : 18),
        pairAddress,
        dexId,
        dexVersion,
        quoteToken,
        labels,
        triggerMarketCap: parseFloat(triggerMcap),
        currentMarketCap: currentMarketCap || undefined,
        amountIn,
        slippage: parseFloat(slippage) || 1,
        password: '',
        expiresAt,
      };
      delete (orderData as any).password;

      const result = await onSubmit(orderData);

      if (result.success) {
        onClose();
      } else {
        setError(result.error || 'Failed to create order');
      }
    } catch (e: any) {
      setError(e.message || 'Failed to create order');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal visible={visible} onClose={onClose} title="Create Order" fullScreen>
      <ScrollView style={styles.content} keyboardShouldPersistTaps="handled">
        {/* Type Selector */}
        <View style={styles.typeGrid}>
          {ORDER_TYPES.map(({ value, label }) => (
            <TouchableOpacity
              key={value}
              style={[styles.typeBtn, orderType === value && styles.typeBtnActive]}
              onPress={() => setOrderType(value)}
            >
              <Text style={[styles.typeBtnText, orderType === value && styles.typeBtnTextActive]}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Token Info */}
        <View style={styles.tokenInfo}>
          <Text style={styles.tokenSymbol}>{tokenSymbol || '--'}</Text>
          <Text style={styles.tokenPrice}>
            {currentMarketCap ? `MCap: ${formatMarketCap(currentMarketCap)}` : 'MCap: $--'}
          </Text>
        </View>

        {/* Sell order balance info */}
        {isSell && tokenBalance != null && tokenBalance > 0 && (
          <View style={styles.tokenInfo}>
            <Text style={[styles.label, { marginBottom: 0 }]}>
              {tokenBalance.toLocaleString(undefined, { maximumFractionDigits: 4 })} {tokenSymbol}
            </Text>
            <Text style={[styles.label, { marginBottom: 0, color: colors.textSecondary }]}>
              ${tokenBalanceUsd != null ? tokenBalanceUsd.toFixed(2) : '--'}
            </Text>
          </View>
        )}

        {/* Sell estimation */}
        {sellEstimate && (
          <View style={[styles.tokenInfo, { borderColor: colors.accent + '33' }]}>
            <Text style={[styles.label, { marginBottom: 0, color: colors.textSecondary }]}>
              Sell {amountIn}% at {formatMarketCap(parseFloat(triggerMcap))}
            </Text>
            <Text style={[styles.label, { marginBottom: 0, color: colors.accent }]}>
              ~{sellEstimate.nativeValue.toFixed(4)} {sellEstimate.nativeSym} (~${sellEstimate.usdValue.toFixed(2)})
            </Text>
          </View>
        )}

        {/* Chain notice */}
        {chain !== 'ethereum' && (
          <View style={[styles.tokenInfo, { borderColor: colors.warning + '33' }]}>
            <Text style={[styles.label, { marginBottom: 0, color: colors.warning }]}>
              Orders only available on Ethereum
            </Text>
          </View>
        )}

        {/* Fields */}
        <View style={styles.field}>
          <Text style={styles.label}>Target Market Cap ($)</Text>
          <TextInput
            style={styles.input}
            value={triggerMcap}
            onChangeText={setTriggerMcap}
            placeholder="1000000"
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
          />
          <Text style={styles.hint}>Must be greater than $0</Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>{amountLabel}</Text>
          <TextInput
            style={styles.input}
            value={amountIn}
            onChangeText={setAmountIn}
            placeholder={isBuy ? '0.01' : '100'}
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
          />
          <Text style={styles.hint}>
            {isBuy ? `Amount in ${nativeSym} (must be > 0)` : 'Percentage 1-100% (total sell orders cannot exceed 100%)'}
          </Text>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>Slippage (%)</Text>
          <TextInput
            style={styles.input}
            value={slippage}
            onChangeText={setSlippage}
            placeholder="1"
            placeholderTextColor={colors.textMuted}
            keyboardType="decimal-pad"
          />
          <Text style={styles.hint}>0.1% - 50%</Text>
        </View>

        {/* Expiry Selector */}
        <View style={styles.field}>
          <Text style={styles.label}>Expires</Text>
          <View style={styles.expiryRow}>
            {EXPIRY_OPTIONS.map(({ value, label }) => (
              <TouchableOpacity
                key={value || 'never'}
                style={[styles.expiryBtn, expiresIn === value && styles.expiryBtnActive]}
                onPress={() => setExpiresIn(value)}
              >
                <Text
                  style={[
                    styles.expiryBtnText,
                    expiresIn === value && styles.expiryBtnTextActive,
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {walletAuthorized ? (
          <View style={[styles.tokenInfo, { borderColor: colors.accent + '33' }]}>
            <Text style={[styles.label, { marginBottom: 0, color: colors.accent }]}>Wallet authorized</Text>
          </View>
        ) : (
          <View style={[styles.tokenInfo, { borderColor: colors.error + '33' }]}>
            <Text style={[styles.label, { marginBottom: 0, color: colors.error }]}>
              Authorize wallet in settings first
            </Text>
          </View>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.submitBtn, isLoading && styles.submitBtnDisabled]}
            onPress={handleSubmit}
            disabled={isLoading}
          >
            {isLoading ? (
              <ActivityIndicator size="small" color={colors.bgPrimary} />
            ) : (
              <Text style={styles.submitBtnText}>Create Order</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
  },
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  typeBtn: {
    flex: 1,
    minWidth: '45%',
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  typeBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  typeBtnText: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    fontFamily: 'JetBrainsMono',
  },
  typeBtnTextActive: {
    color: colors.accent,
  },
  tokenInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.sm,
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    marginBottom: spacing.md,
  },
  tokenSymbol: {
    fontSize: fontSizes.sm,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  tokenPrice: {
    fontSize: fontSizes.sm,
    color: colors.accent,
  },
  field: {
    marginBottom: spacing.sm,
  },
  label: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: spacing.xs,
    fontFamily: 'JetBrainsMono',
  },
  input: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
    color: colors.textPrimary,
    fontSize: fontSizes.sm,
    fontFamily: 'JetBrainsMono',
  },
  expiryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  expiryBtn: {
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
  },
  expiryBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  expiryBtnText: {
    fontSize: 10,
    color: colors.textSecondary,
    fontFamily: 'JetBrainsMono',
  },
  expiryBtnTextActive: {
    color: colors.accent,
  },
  hint: {
    fontSize: 9,
    color: colors.textMuted,
    marginTop: 2,
    fontFamily: 'JetBrainsMono',
  },
  error: {
    fontSize: fontSizes.xs,
    color: colors.error,
    marginBottom: spacing.sm,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  submitBtn: {
    flex: 1,
    padding: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    fontSize: fontSizes.sm,
    color: colors.bgPrimary,
    fontWeight: '700',
  },
});
