/**
 * Settings Screen - Trading defaults, buttons, and security
 */

import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  Alert,
  Switch,
} from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/services/api';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import { TwoFAStatus } from '@/types';
import Storage, { STORAGE_KEYS } from '@/services/storage';

interface TradingSettings {
  defaultBuyAmount: string;
  defaultSlippage: string;
  buyButtons: string[];
  sellButtons: string[];
  approveAfterBuy: boolean;
}

const DEFAULT_SETTINGS: TradingSettings = {
  defaultBuyAmount: '0.1',
  defaultSlippage: '1',
  buyButtons: ['0.1', '0.5', '1', '2', '3', '4', '5', '6'],
  sellButtons: ['10', '25', '50', '100'],
  approveAfterBuy: false,
};

export default function SettingsScreen() {
  const [twoFAStatus, setTwoFAStatus] = useState<TwoFAStatus | null>(null);
  const [settings, setSettings] = useState<TradingSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const { user, logout } = useAuthStore();

  const loadSettings = async () => {
    try {
      setIsLoading(true);
      // Load 2FA status
      const status = await api.get2FAStatus();
      setTwoFAStatus(status);

      // Load saved trading settings from local storage
      const savedSettings = await Storage.get(STORAGE_KEYS.SETTINGS);
      if (savedSettings) {
        try {
          const parsed = JSON.parse(savedSettings);
          setSettings({ ...DEFAULT_SETTINGS, ...parsed });
        } catch {
          // Use defaults
        }
      }
    } catch (err) {
      console.error('Failed to load settings:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadSettings();
    }, [])
  );

  const handleSaveSettings = async () => {
    try {
      setIsSaving(true);
      await Storage.set(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
      Alert.alert('Success', 'Settings saved');
    } catch (err) {
      Alert.alert('Error', 'Failed to save settings');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogout = () => {
    Alert.alert(
      'Logout',
      'Are you sure you want to logout?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Logout',
          style: 'destructive',
          onPress: async () => {
            await logout();
            router.replace('/(auth)/login');
          },
        },
      ]
    );
  };

  const handle2FAToggle = () => {
    if (twoFAStatus?.enabled) {
      Alert.alert(
        'Disable 2FA',
        'Two-factor authentication can only be disabled from the web dashboard for security reasons.',
        [{ text: 'OK' }]
      );
    } else {
      Alert.alert(
        'Enable 2FA',
        'Two-factor authentication can only be enabled from the web dashboard. Visit nexus-aio.com to set up 2FA.',
        [{ text: 'OK' }]
      );
    }
  };

  const updateBuyButton = (index: number, value: string) => {
    const newButtons = [...settings.buyButtons];
    newButtons[index] = value;
    setSettings({ ...settings, buyButtons: newButtons });
  };

  const updateSellButton = (index: number, value: string) => {
    const newButtons = [...settings.sellButtons];
    newButtons[index] = value;
    setSettings({ ...settings, sellButtons: newButtons });
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.headerBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>SETTINGS</Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
      >

        {/* Trading Defaults */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>TRADING DEFAULTS</Text>
          <View style={styles.card}>
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Default Buy</Text>
              <TextInput
                style={styles.input}
                value={settings.defaultBuyAmount}
                onChangeText={(v) => setSettings({ ...settings, defaultBuyAmount: v })}
                placeholder="0.1"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
              />
            </View>
            <View style={styles.divider} />
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>Slippage %</Text>
              <TextInput
                style={styles.input}
                value={settings.defaultSlippage}
                onChangeText={(v) => setSettings({ ...settings, defaultSlippage: v })}
                placeholder="1"
                placeholderTextColor={colors.textMuted}
                keyboardType="decimal-pad"
              />
            </View>
          </View>
        </View>

        {/* Buy Buttons */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>BUY BUTTONS (8 VALUES)</Text>
          <View style={styles.card}>
            <View style={styles.buttonsGrid}>
              {settings.buyButtons.map((value, index) => (
                <TextInput
                  key={`buy-${index}`}
                  style={styles.gridInput}
                  value={value}
                  onChangeText={(v) => updateBuyButton(index, v)}
                  placeholder={`${index + 1}`}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="decimal-pad"
                />
              ))}
            </View>
          </View>
        </View>

        {/* Sell Buttons */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SELL BUTTONS (4 VALUES %)</Text>
          <View style={styles.card}>
            <View style={styles.buttonsGridFour}>
              {settings.sellButtons.map((value, index) => (
                <TextInput
                  key={`sell-${index}`}
                  style={styles.gridInput}
                  value={value}
                  onChangeText={(v) => updateSellButton(index, v)}
                  placeholder={`${(index + 1) * 25}`}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                />
              ))}
            </View>
          </View>
        </View>

        {/* Trading Options */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>TRADING</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowContent}>
                <Text style={styles.rowLabel}>Approve after buy</Text>
                <Text style={styles.rowHint}>
                  Pre-approve tokens for selling immediately after purchase
                </Text>
              </View>
              <Switch
                value={settings.approveAfterBuy}
                onValueChange={(v) => setSettings({ ...settings, approveAfterBuy: v })}
                trackColor={{ false: colors.bgElevated, true: colors.accentDim }}
                thumbColor={settings.approveAfterBuy ? colors.accent : colors.textMuted}
              />
            </View>
          </View>
        </View>

        {/* Security Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SECURITY</Text>
          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowContent}>
                <Text style={styles.rowLabel}>Two-Factor Auth</Text>
                <Text style={styles.rowHint}>
                  {twoFAStatus?.enabled
                    ? 'Your account is protected'
                    : 'Add extra security to your account'}
                </Text>
              </View>
              <Switch
                value={twoFAStatus?.enabled || false}
                onValueChange={handle2FAToggle}
                trackColor={{ false: colors.bgElevated, true: colors.accentDim }}
                thumbColor={twoFAStatus?.enabled ? colors.accent : colors.textMuted}
              />
            </View>
          </View>
        </View>

        {/* Admin Section (only visible for admins) */}
        {(user?.isAdmin || user?.role === 'admin' || user?.role === 'superadmin') && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>ADMIN</Text>
            <TouchableOpacity
              style={styles.adminBtn}
              onPress={() => router.push('/(app)/admin/' as any)}
            >
              <Text style={styles.adminBtnText}>OPEN ADMIN PANEL</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Save Button */}
        <TouchableOpacity
          style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]}
          onPress={handleSaveSettings}
          disabled={isSaving}
        >
          <Text style={styles.saveBtnText}>
            {isSaving ? 'SAVING...' : 'SAVE SETTINGS'}
          </Text>
        </TouchableOpacity>

        {/* Logout Button */}
        <View style={styles.section}>
          <TouchableOpacity
            style={styles.logoutBtn}
            onPress={handleLogout}
            activeOpacity={0.8}
          >
            <Text style={styles.logoutBtnText}>LOGOUT</Text>
          </TouchableOpacity>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>NEXUS Trading Terminal</Text>
          <Text style={styles.footerSubtext}>v1.0.0</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  headerBar: {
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
  headerTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  placeholder: {
    width: 32,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionTitle: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: 1.5,
    marginBottom: spacing.sm,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  card: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    minHeight: 48,
  },
  inputLabel: {
    fontSize: fontSizes.md,
    color: colors.textPrimary,
    flex: 1,
  },
  input: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: fontSizes.md,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    width: 80,
    textAlign: 'center',
  },
  buttonsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: spacing.md,
    gap: spacing.sm,
  },
  buttonsGridFour: {
    flexDirection: 'row',
    padding: spacing.md,
    gap: spacing.sm,
  },
  gridInput: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: fontSizes.sm,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    width: '23%',
    textAlign: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    minHeight: 52,
  },
  rowContent: {
    flex: 1,
    paddingRight: spacing.md,
  },
  rowLabel: {
    fontSize: fontSizes.md,
    color: colors.textPrimary,
  },
  rowHint: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginLeft: spacing.lg,
  },
  adminBtn: {
    backgroundColor: colors.accentDim,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  adminBtnText: {
    color: colors.accent,
    fontSize: fontSizes.sm,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  saveBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  saveBtnDisabled: {
    opacity: 0.5,
  },
  saveBtnText: {
    color: colors.bgPrimary,
    fontSize: fontSizes.md,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 2,
  },
  logoutBtn: {
    backgroundColor: colors.errorDim,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.3)',
  },
  logoutBtnText: {
    color: colors.error,
    fontSize: fontSizes.md,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 2,
  },
  footer: {
    alignItems: 'center',
    paddingTop: spacing.xl,
  },
  footerText: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  footerSubtext: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    marginTop: spacing.xs,
  },
});
