/**
 * Wallets Screen - List and manage wallets
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Platform,
  Alert,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useWalletStore } from '@/store/walletStore';
import { api } from '@/services/api';
import { Modal, Card, Button } from '@/components/ui';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';
import { Wallet } from '@/types';

type DetailsSubView = 'main' | 'authorize';

type ModalType = 'import' | 'generate' | 'details' | null;

export default function WalletsScreen() {
  const [modalType, setModalType] = useState<ModalType>(null);
  const [selectedWallet, setSelectedWallet] = useState<Wallet | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [detailsSubView, setDetailsSubView] = useState<DetailsSubView>('main');
  const [authPassword, setAuthPassword] = useState('');

  // Form states
  const [walletName, setWalletName] = useState('');
  const [walletType, setWalletType] = useState<'EVM' | 'SOLANA'>('EVM');
  const [privateKey, setPrivateKey] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const {
    wallets,
    loadWallets,
    isLoading,
    isRefreshing,
    selectWallet,
    selectedWallet: currentWallet,
    authorizeWalletForOrders,
    revokeWalletOrders,
  } = useWalletStore();

  useFocusEffect(
    useCallback(() => {
      loadWallets();
    }, [])
  );

  const resetForm = () => {
    setWalletName('');
    setWalletType('EVM');
    setPrivateKey('');
    setWalletAddress('');
    setPassword('');
    setError('');
    setShowPassword(false);
    setAuthPassword('');
    setDetailsSubView('main');
  };

  const closeModal = () => {
    setModalType(null);
    setSelectedWallet(null);
    resetForm();
  };

  const handleImportWallet = async () => {
    if (!walletName.trim()) {
      setError('Wallet name is required');
      return;
    }
    if (!privateKey.trim()) {
      setError('Private key is required');
      return;
    }
    if (!walletAddress.trim()) {
      setError('Wallet address is required');
      return;
    }
    if (!password.trim()) {
      setError('Password is required');
      return;
    }

    try {
      setIsSubmitting(true);
      setError('');
      await api.importWallet(walletName, walletType, privateKey, password, walletAddress);
      await loadWallets();
      closeModal();
    } catch (err: any) {
      setError(err.message || 'Failed to import wallet');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGenerateWallet = async () => {
    if (!walletName.trim()) {
      setError('Wallet name is required');
      return;
    }
    if (!password.trim()) {
      setError('Password is required');
      return;
    }

    try {
      setIsSubmitting(true);
      setError('');
      await api.generateWallet(walletName, walletType, password);
      await loadWallets();
      closeModal();
    } catch (err: any) {
      setError(err.message || 'Failed to generate wallet');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteWallet = async (wallet: Wallet) => {
    Alert.alert(
      'Delete Wallet',
      `Are you sure you want to delete "${wallet.name}"? This action cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.deleteWallet(wallet.id);
              await loadWallets();
              closeModal();
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to delete wallet');
            }
          },
        },
      ]
    );
  };

  const handleSetPrimary = async (wallet: Wallet) => {
    try {
      await api.setPrimaryWallet(wallet.id);
      await loadWallets();
      Alert.alert('Success', `${wallet.name} is now the primary wallet`);
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to set primary wallet');
    }
  };

  const handleAuthorizeWallet = async () => {
    if (!selectedWallet || !authPassword.trim()) {
      setError('Password is required');
      return;
    }
    try {
      setIsSubmitting(true);
      setError('');
      const result = await authorizeWalletForOrders(selectedWallet.id, authPassword);
      if (result.success) {
        // Update selectedWallet to reflect new auth state
        setSelectedWallet({ ...selectedWallet, orderAuthorized: true });
        setDetailsSubView('main');
        setAuthPassword('');
        Alert.alert('Success', 'Wallet authorized for orders');
      } else {
        setError(result.error || 'Authorization failed');
      }
    } catch (err: any) {
      setError(err.message || 'Authorization failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevokeWallet = async (wallet: Wallet) => {
    Alert.alert(
      'Revoke Authorization',
      'Future orders will require password entry. Existing orders are unaffected.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke',
          style: 'destructive',
          onPress: async () => {
            try {
              const result = await revokeWalletOrders(wallet.id);
              if (result.success) {
                setSelectedWallet({ ...wallet, orderAuthorized: false });
                Alert.alert('Success', 'Wallet authorization revoked');
              } else {
                Alert.alert('Error', result.error || 'Revoke failed');
              }
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Revoke failed');
            }
          },
        },
      ]
    );
  };

  const truncateAddress = (address: string) => {
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  };

  const copyAddress = async (address: string) => {
    try {
      const Clipboard = require('expo-clipboard');
      await Clipboard.setStringAsync(address);
      Alert.alert('Copied', 'Address copied to clipboard');
    } catch (e) {
      // Clipboard not available
    }
  };

  return (
    <View style={styles.container}>
      {/* Header Bar */}
      <View style={styles.headerBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>WALLETS</Text>
        <Text style={styles.walletCount}>{wallets.length}</Text>
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing || isLoading}
            onRefresh={loadWallets}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.actionBtn}
            onPress={() => setModalType('import')}
          >
            <Text style={styles.actionBtnText}>+ IMPORT</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.actionBtn, styles.actionBtnSecondary]}
            onPress={() => setModalType('generate')}
          >
            <Text style={styles.actionBtnTextSecondary}>+ GENERATE</Text>
          </TouchableOpacity>
        </View>

        {/* Wallet List */}
        {wallets.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>No wallets yet</Text>
            <Text style={styles.emptySubtext}>Import or generate a wallet to get started</Text>
          </View>
        ) : (
          <View style={styles.walletList}>
            {wallets.map((wallet) => (
              <TouchableOpacity
                key={String(wallet.id)}
                style={[
                  styles.walletCard,
                  currentWallet?.id === wallet.id && styles.walletCardSelected,
                ]}
                onPress={() => {
                  setSelectedWallet(wallet);
                  setModalType('details');
                }}
                activeOpacity={0.8}
              >
                <View style={styles.walletHeader}>
                  <View style={[
                    styles.walletTypeIcon,
                    wallet.type === 'SOLANA' ? styles.solanaIcon : styles.evmIcon,
                  ]}>
                    <Text style={styles.walletTypeText}>
                      {wallet.type === 'SOLANA' ? 'SOL' : 'EVM'}
                    </Text>
                  </View>
                  <View style={styles.walletInfo}>
                    <Text style={styles.walletName}>{wallet.name}</Text>
                    <TouchableOpacity onPress={() => copyAddress(wallet.address)}>
                      <Text style={styles.walletAddress}>
                        {truncateAddress(wallet.address)}
                      </Text>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.badgeRow}>
                    {wallet.isPrimary && (
                      <View style={styles.primaryBadge}>
                        <Text style={styles.primaryBadgeText}>PRIMARY</Text>
                      </View>
                    )}
                    {wallet.orderAuthorized && (
                      <View style={styles.authBadge}>
                        <Text style={styles.authBadgeText}>ORDERS</Text>
                      </View>
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Import Wallet Modal */}
      <Modal
        visible={modalType === 'import'}
        onClose={closeModal}
        title="Import Wallet"
      >
        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>WALLET NAME</Text>
            <TextInput
              style={styles.input}
              value={walletName}
              onChangeText={setWalletName}
              placeholder="My Wallet"
              placeholderTextColor={colors.textMuted}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>TYPE</Text>
            <View style={styles.typeButtons}>
              <TouchableOpacity
                style={[styles.typeBtn, walletType === 'EVM' && styles.typeBtnActive]}
                onPress={() => setWalletType('EVM')}
              >
                <Text style={[styles.typeBtnText, walletType === 'EVM' && styles.typeBtnTextActive]}>
                  EVM
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.typeBtn, walletType === 'SOLANA' && styles.typeBtnActive]}
                onPress={() => setWalletType('SOLANA')}
              >
                <Text style={[styles.typeBtnText, walletType === 'SOLANA' && styles.typeBtnTextActive]}>
                  SOLANA
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>PRIVATE KEY</Text>
            <TextInput
              style={[styles.input, styles.inputMono]}
              value={privateKey}
              onChangeText={setPrivateKey}
              placeholder="Enter private key"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>WALLET ADDRESS</Text>
            <TextInput
              style={[styles.input, styles.inputMono]}
              value={walletAddress}
              onChangeText={setWalletAddress}
              placeholder="Enter wallet address"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>PASSWORD</Text>
            <View style={styles.passwordContainer}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={password}
                onChangeText={setPassword}
                placeholder="Your account password"
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity
                style={styles.showBtn}
                onPress={() => setShowPassword(!showPassword)}
              >
                <Text style={styles.showBtnText}>{showPassword ? 'HIDE' : 'SHOW'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}

          <View style={styles.modalActions}>
            <Button
              title="Cancel"
              variant="secondary"
              onPress={closeModal}
              style={styles.modalBtn}
            />
            <Button
              title="Import"
              onPress={handleImportWallet}
              loading={isSubmitting}
              style={styles.modalBtn}
            />
          </View>
        </View>
      </Modal>

      {/* Generate Wallet Modal */}
      <Modal
        visible={modalType === 'generate'}
        onClose={closeModal}
        title="Generate Wallet"
      >
        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>WALLET NAME</Text>
            <TextInput
              style={styles.input}
              value={walletName}
              onChangeText={setWalletName}
              placeholder="My Wallet"
              placeholderTextColor={colors.textMuted}
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>TYPE</Text>
            <View style={styles.typeButtons}>
              <TouchableOpacity
                style={[styles.typeBtn, walletType === 'EVM' && styles.typeBtnActive]}
                onPress={() => setWalletType('EVM')}
              >
                <Text style={[styles.typeBtnText, walletType === 'EVM' && styles.typeBtnTextActive]}>
                  EVM
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.typeBtn, walletType === 'SOLANA' && styles.typeBtnActive]}
                onPress={() => setWalletType('SOLANA')}
              >
                <Text style={[styles.typeBtnText, walletType === 'SOLANA' && styles.typeBtnTextActive]}>
                  SOLANA
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>PASSWORD</Text>
            <View style={styles.passwordContainer}>
              <TextInput
                style={[styles.input, styles.passwordInput]}
                value={password}
                onChangeText={setPassword}
                placeholder="Your account password"
                placeholderTextColor={colors.textMuted}
                secureTextEntry={!showPassword}
              />
              <TouchableOpacity
                style={styles.showBtn}
                onPress={() => setShowPassword(!showPassword)}
              >
                <Text style={styles.showBtnText}>{showPassword ? 'HIDE' : 'SHOW'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}

          <View style={styles.modalActions}>
            <Button
              title="Cancel"
              variant="secondary"
              onPress={closeModal}
              style={styles.modalBtn}
            />
            <Button
              title="Generate"
              onPress={handleGenerateWallet}
              loading={isSubmitting}
              style={styles.modalBtn}
            />
          </View>
        </View>
      </Modal>

      {/* Wallet Details Modal */}
      <Modal
        visible={modalType === 'details' && selectedWallet !== null}
        onClose={closeModal}
        title={selectedWallet?.name || 'Wallet Details'}
      >
        {selectedWallet && detailsSubView === 'main' && (
          <View style={styles.form}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>TYPE</Text>
              <Text style={styles.detailValue}>{selectedWallet.type}</Text>
            </View>

            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>ADDRESS</Text>
              <TouchableOpacity onPress={() => copyAddress(selectedWallet.address)}>
                <Text style={[styles.detailValue, styles.detailMono]} numberOfLines={1}>
                  {selectedWallet.address}
                </Text>
                <Text style={styles.copyHint}>Tap to copy</Text>
              </TouchableOpacity>
            </View>

            {/* Order Authorization Status */}
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>ORDER AUTHORIZATION</Text>
              <View style={styles.authStatusRow}>
                <View style={[
                  styles.authStatusDot,
                  selectedWallet.orderAuthorized ? styles.authStatusActive : styles.authStatusInactive,
                ]} />
                <Text style={[
                  styles.detailValue,
                  { color: selectedWallet.orderAuthorized ? colors.accent : colors.textMuted },
                ]}>
                  {selectedWallet.orderAuthorized ? 'Authorized' : 'Not authorized'}
                </Text>
              </View>
              <Text style={styles.authHint}>
                {selectedWallet.orderAuthorized
                  ? 'Orders use stored password — no re-entry needed'
                  : 'Authorize to create orders without entering password each time'}
              </Text>
            </View>

            {/* Order Auth Action */}
            {selectedWallet.orderAuthorized ? (
              <Button
                title="Revoke Order Auth"
                variant="secondary"
                onPress={() => handleRevokeWallet(selectedWallet)}
                style={styles.fullWidthBtn}
              />
            ) : (
              <Button
                title="Authorize for Orders"
                variant="secondary"
                onPress={() => {
                  setDetailsSubView('authorize');
                  setError('');
                }}
                style={styles.fullWidthBtn}
              />
            )}

            <View style={styles.modalActions}>
              {!selectedWallet.isPrimary && (
                <Button
                  title="Set Primary"
                  variant="secondary"
                  onPress={() => {
                    handleSetPrimary(selectedWallet);
                    closeModal();
                  }}
                  style={styles.modalBtn}
                />
              )}
              <Button
                title="Delete"
                variant="danger"
                onPress={() => handleDeleteWallet(selectedWallet)}
                style={styles.modalBtn}
              />
            </View>
          </View>
        )}

        {/* Authorize sub-view: password entry */}
        {selectedWallet && detailsSubView === 'authorize' && (
          <View style={styles.form}>
            <Text style={[styles.detailValue, { textAlign: 'center', marginBottom: spacing.sm }]}>
              Enter your wallet password to authorize for orders
            </Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>PASSWORD</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  value={authPassword}
                  onChangeText={setAuthPassword}
                  placeholder="Your wallet password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry={!showPassword}
                  autoFocus
                />
                <TouchableOpacity
                  style={styles.showBtn}
                  onPress={() => setShowPassword(!showPassword)}
                >
                  <Text style={styles.showBtnText}>{showPassword ? 'HIDE' : 'SHOW'}</Text>
                </TouchableOpacity>
              </View>
            </View>

            {error ? (
              <Text style={styles.errorText}>{error}</Text>
            ) : null}

            <View style={styles.modalActions}>
              <Button
                title="Back"
                variant="secondary"
                onPress={() => {
                  setDetailsSubView('main');
                  setAuthPassword('');
                  setError('');
                  setShowPassword(false);
                }}
                style={styles.modalBtn}
              />
              <Button
                title="Authorize"
                onPress={handleAuthorizeWallet}
                loading={isSubmitting}
                style={styles.modalBtn}
              />
            </View>
          </View>
        )}
      </Modal>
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
  walletCount: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textMuted,
    backgroundColor: colors.bgElevated,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  actionBtn: {
    flex: 1,
    backgroundColor: colors.accent,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  actionBtnSecondary: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.accent,
  },
  actionBtnText: {
    color: colors.bgVoid,
    fontSize: fontSizes.sm,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  actionBtnTextSecondary: {
    color: colors.accent,
    fontSize: fontSizes.sm,
    fontWeight: 'bold',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: spacing.xxl * 2,
  },
  emptyText: {
    fontSize: fontSizes.lg,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  emptySubtext: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
  walletList: {
    gap: spacing.md,
  },
  walletCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  walletCardSelected: {
    borderColor: colors.accent,
  },
  walletHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  walletTypeIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  evmIcon: {
    backgroundColor: colors.accentDim,
  },
  solanaIcon: {
    backgroundColor: 'rgba(153, 69, 255, 0.15)',
  },
  walletTypeText: {
    fontSize: fontSizes.xs,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  walletInfo: {
    flex: 1,
  },
  walletName: {
    fontSize: fontSizes.md,
    fontWeight: '600',
    color: colors.textPrimary,
    marginBottom: 2,
  },
  walletAddress: {
    fontSize: fontSizes.sm,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  badgeRow: {
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 4,
  },
  primaryBadge: {
    backgroundColor: colors.accentDim,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
  },
  primaryBadgeText: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 0.5,
  },
  authBadge: {
    backgroundColor: 'rgba(0, 200, 83, 0.12)',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
  },
  authBadgeText: {
    fontSize: fontSizes.xs,
    color: '#00c853',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 0.5,
  },
  form: {
    gap: spacing.md,
  },
  inputGroup: {
    gap: spacing.xs,
  },
  inputLabel: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  input: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    color: colors.textPrimary,
    fontSize: fontSizes.md,
  },
  inputMono: {
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    fontSize: fontSizes.sm,
  },
  typeButtons: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  typeBtn: {
    flex: 1,
    paddingVertical: spacing.md,
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  typeBtnActive: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  typeBtnText: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  typeBtnTextActive: {
    color: colors.accent,
  },
  passwordContainer: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 70,
  },
  showBtn: {
    position: 'absolute',
    right: spacing.md,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  showBtnText: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  errorText: {
    color: colors.error,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  modalBtn: {
    flex: 1,
  },
  detailRow: {
    gap: spacing.xs,
  },
  detailLabel: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  detailValue: {
    fontSize: fontSizes.md,
    color: colors.textPrimary,
  },
  detailMono: {
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    fontSize: fontSizes.sm,
  },
  copyHint: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    marginTop: 2,
  },
  authStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: 2,
  },
  authStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  authStatusActive: {
    backgroundColor: '#00c853',
  },
  authStatusInactive: {
    backgroundColor: colors.textMuted,
  },
  authHint: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginTop: 4,
  },
  fullWidthBtn: {
    width: '100%',
  },
});
