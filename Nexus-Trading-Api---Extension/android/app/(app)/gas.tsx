/**
 * Gas Settings Screen - Configure gas per chain
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { router } from 'expo-router';
import Storage, { STORAGE_KEYS } from '@/services/storage';
import { colors, spacing, radius, fontSizes, shadows } from '@/constants/theme';

interface ChainGasConfig {
  mode: 'multiplier' | 'custom';
  multiplier: number;
  maxFee?: number;
  priorityFee?: number;
  gasPrice?: number; // For legacy chains (BSC)
}

interface GasSettings {
  [chain: string]: ChainGasConfig;
}

const CHAINS = [
  { id: 'ethereum', name: 'Ethereum', type: 'eip1559' },
  { id: 'base', name: 'Base', type: 'eip1559' },
  { id: 'arbitrum', name: 'Arbitrum', type: 'eip1559' },
  { id: 'polygon', name: 'Polygon', type: 'eip1559' },
  { id: 'avalanche', name: 'Avalanche', type: 'eip1559' },
  { id: 'bsc', name: 'BSC', type: 'legacy' },
  { id: 'solana', name: 'Solana', type: 'priority' },
];

const DEFAULT_CONFIG: ChainGasConfig = {
  mode: 'multiplier',
  multiplier: 1.1,
};

export default function GasSettingsScreen() {
  const [settings, setSettings] = useState<GasSettings>({});
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const saved = await Storage.get('gas_settings');
      if (saved) {
        setSettings(JSON.parse(saved));
      } else {
        // Initialize with defaults
        const defaults: GasSettings = {};
        CHAINS.forEach((chain) => {
          defaults[chain.id] = { ...DEFAULT_CONFIG };
        });
        setSettings(defaults);
      }
    } catch (err) {
      console.error('Failed to load gas settings:', err);
    }
  };

  const saveSettings = async () => {
    try {
      setIsSaving(true);
      await Storage.set('gas_settings', JSON.stringify(settings));
      setMessage('Settings saved!');
      setTimeout(() => setMessage(''), 2000);
    } catch (err) {
      setMessage('Failed to save settings');
    } finally {
      setIsSaving(false);
    }
  };

  const updateChainConfig = (chainId: string, updates: Partial<ChainGasConfig>) => {
    setSettings((prev) => ({
      ...prev,
      [chainId]: {
        ...prev[chainId],
        ...updates,
      },
    }));
  };

  const getChainConfig = (chainId: string): ChainGasConfig => {
    return settings[chainId] || DEFAULT_CONFIG;
  };

  const renderChainCard = (chain: { id: string; name: string; type: string }) => {
    const config = getChainConfig(chain.id);

    return (
      <View key={chain.id} style={styles.chainCard}>
        {/* Chain Header */}
        <View style={styles.chainHeader}>
          <Text style={styles.chainName}>{chain.name}</Text>
          <View style={[styles.chainTypeBadge, styles[`type_${chain.type}` as keyof typeof styles] || {}]}>
            <Text style={styles.chainTypeText}>
              {chain.type === 'eip1559' ? 'EIP-1559' : chain.type === 'legacy' ? 'Legacy' : 'Priority Fee'}
            </Text>
          </View>
        </View>

        {/* Mode Toggle */}
        <View style={styles.modeToggle}>
          <TouchableOpacity
            style={[styles.modeBtn, config.mode === 'multiplier' && styles.modeBtnActive]}
            onPress={() => updateChainConfig(chain.id, { mode: 'multiplier' })}
          >
            <Text style={[styles.modeBtnText, config.mode === 'multiplier' && styles.modeBtnTextActive]}>
              Multiplier
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeBtn, config.mode === 'custom' && styles.modeBtnActive]}
            onPress={() => updateChainConfig(chain.id, { mode: 'custom' })}
          >
            <Text style={[styles.modeBtnText, config.mode === 'custom' && styles.modeBtnTextActive]}>
              Custom
            </Text>
          </TouchableOpacity>
        </View>

        {/* Multiplier Mode */}
        {config.mode === 'multiplier' && (
          <View style={styles.multiplierSection}>
            <View style={styles.multiplierRow}>
              <TextInput
                style={styles.multiplierInput}
                value={String(config.multiplier || 1.1)}
                onChangeText={(v) => updateChainConfig(chain.id, { multiplier: parseFloat(v) || 1.1 })}
                keyboardType="decimal-pad"
                placeholder="1.1"
                placeholderTextColor={colors.textMuted}
              />
              <Text style={styles.multiplierLabel}>x</Text>
            </View>
            <Text style={styles.gasHint}>Current gas × multiplier</Text>
          </View>
        )}

        {/* Custom Mode */}
        {config.mode === 'custom' && (
          <View style={styles.customSection}>
            {chain.type === 'eip1559' && (
              <>
                <View style={styles.customRow}>
                  <Text style={styles.customLabel}>Max Fee (Gwei)</Text>
                  <TextInput
                    style={styles.customInput}
                    value={config.maxFee ? String(config.maxFee) : ''}
                    onChangeText={(v) => updateChainConfig(chain.id, { maxFee: parseFloat(v) || undefined })}
                    keyboardType="decimal-pad"
                    placeholder="Auto"
                    placeholderTextColor={colors.textMuted}
                  />
                </View>
                <View style={styles.customRow}>
                  <Text style={styles.customLabel}>Priority Fee (Gwei)</Text>
                  <TextInput
                    style={styles.customInput}
                    value={config.priorityFee ? String(config.priorityFee) : ''}
                    onChangeText={(v) => updateChainConfig(chain.id, { priorityFee: parseFloat(v) || undefined })}
                    keyboardType="decimal-pad"
                    placeholder="Auto"
                    placeholderTextColor={colors.textMuted}
                  />
                </View>
              </>
            )}
            {chain.type === 'legacy' && (
              <View style={styles.customRow}>
                <Text style={styles.customLabel}>Gas Price (Gwei)</Text>
                <TextInput
                  style={styles.customInput}
                  value={config.gasPrice ? String(config.gasPrice) : ''}
                  onChangeText={(v) => updateChainConfig(chain.id, { gasPrice: parseFloat(v) || undefined })}
                  keyboardType="decimal-pad"
                  placeholder="Auto"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            )}
            {chain.type === 'priority' && (
              <View style={styles.customRow}>
                <Text style={styles.customLabel}>Priority Fee (SOL)</Text>
                <TextInput
                  style={styles.customInput}
                  value={config.priorityFee ? String(config.priorityFee) : ''}
                  onChangeText={(v) => updateChainConfig(chain.id, { priorityFee: parseFloat(v) || undefined })}
                  keyboardType="decimal-pad"
                  placeholder="0.0001"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            )}
            <Text style={styles.gasHint}>Leave empty for chain defaults</Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>GAS SETTINGS</Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
        <Text style={styles.description}>
          Configure gas settings for each chain. Use multiplier for dynamic gas or set custom values.
        </Text>

        {CHAINS.map(renderChainCard)}

        {/* Save Button */}
        <TouchableOpacity
          style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
          onPress={saveSettings}
          disabled={isSaving}
        >
          <Text style={styles.saveBtnText}>
            {isSaving ? 'SAVING...' : 'SAVE GAS SETTINGS'}
          </Text>
        </TouchableOpacity>

        {message ? (
          <Text style={[styles.message, message.includes('Failed') && styles.errorMessage]}>
            {message}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  header: {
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
  title: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  placeholder: {
    width: 32,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: spacing.md,
    gap: spacing.sm,
  },
  description: {
    fontSize: 11,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
    lineHeight: 16,
  },
  chainCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  chainHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chainName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  chainTypeBadge: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: colors.accentDim,
  },
  type_eip1559: {
    backgroundColor: colors.accentDim,
  },
  type_legacy: {
    backgroundColor: colors.warningDim,
  },
  type_priority: {
    backgroundColor: 'rgba(153, 69, 255, 0.15)',
  },
  chainTypeText: {
    fontSize: 8,
    fontWeight: '600',
    color: colors.accent,
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  modeToggle: {
    flexDirection: 'row',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: colors.accent,
  },
  modeBtnText: {
    fontSize: 9,
    fontWeight: '500',
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  modeBtnTextActive: {
    color: colors.bgVoid,
  },
  multiplierSection: {
    gap: spacing.xs,
  },
  multiplierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  multiplierInput: {
    flex: 1,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
    color: colors.accent,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  multiplierLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  gasHint: {
    fontSize: 9,
    color: colors.textMuted,
    textAlign: 'center',
  },
  customSection: {
    gap: spacing.sm,
  },
  customRow: {
    gap: spacing.xs,
  },
  customLabel: {
    fontSize: 9,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  customInput: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
    color: colors.textPrimary,
    fontSize: 12,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  saveBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    marginTop: spacing.md,
    ...shadows.accent,
  },
  saveBtnDisabled: {
    opacity: 0.5,
  },
  saveBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.bgVoid,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  message: {
    fontSize: 11,
    color: colors.success,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  errorMessage: {
    color: colors.error,
  },
});
