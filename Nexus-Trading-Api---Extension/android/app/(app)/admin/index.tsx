/**
 * Admin Panel Screen
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/services/api';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';

interface FeeStats {
  totalTrades: number;
  totalVolume: number;
  totalFees: number;
  exemptUsers: number;
}

interface SearchUser {
  _id: string;
  email: string;
  username?: string;
  role: string;
  feeExempt: boolean;
  customFeePercent?: number;
  totalTrades: number;
}

interface SelectedUser {
  _id: string;
  email: string;
  username?: string;
  role: string;
  feeExempt: boolean;
  feeExemptReason?: string;
  customFeePercent?: number;
  totalTrades: number;
  totalVolume?: number;
  totalFeesPaid?: number;
  feePercent?: number;
}

export default function AdminScreen() {
  const [stats, setStats] = useState<FeeStats | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<SelectedUser | null>(null);
  const [exemptUsers, setExemptUsers] = useState<SearchUser[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [customFee, setCustomFee] = useState('');
  const [exemptReason, setExemptReason] = useState('');

  const { user } = useAuthStore();
  const isSuperAdmin = user?.isSuperAdmin || user?.role === 'superadmin';

  const loadStats = async () => {
    try {
      setIsLoading(true);
      const [statsRes, exemptRes] = await Promise.all([
        api.getAdminFeeStats(),
        api.getExemptUsers(),
      ]);
      setStats(statsRes.stats);
      setExemptUsers(exemptRes.users as SearchUser[]);
    } catch (err: any) {
      console.error('Failed to load admin stats:', err);
      Alert.alert('Error', err.message || 'Failed to load admin data');
    } finally {
      setIsLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadStats();
    }, [])
  );

  const handleSearch = async () => {
    if (!searchQuery.trim()) return;

    try {
      setIsSearching(true);
      const res = await api.searchUsers(searchQuery);
      setSearchResults(res.users as SearchUser[]);
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Search failed');
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectUser = async (userId: string) => {
    try {
      setIsLoading(true);
      const res = await api.getUserFeeInfo(userId);
      setSelectedUser(res.user as SelectedUser);
      setCustomFee(res.user.customFeePercent?.toString() || '');
      setExemptReason('');
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to load user');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSetExempt = async (exempt: boolean) => {
    if (!selectedUser) return;

    try {
      setIsLoading(true);
      await api.setUserFeeExempt(selectedUser._id, exempt, exemptReason || undefined);
      Alert.alert('Success', `Fee exemption ${exempt ? 'enabled' : 'disabled'}`);
      handleSelectUser(selectedUser._id);
      loadStats();
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to update');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSetCustomFee = async () => {
    if (!selectedUser) return;

    const fee = customFee ? parseFloat(customFee) : null;
    if (customFee && (isNaN(fee!) || fee! < 0 || fee! > 10)) {
      Alert.alert('Error', 'Fee must be between 0 and 10%');
      return;
    }

    try {
      setIsLoading(true);
      await api.setUserCustomFee(selectedUser._id, fee);
      Alert.alert('Success', fee ? `Custom fee set to ${fee}%` : 'Fee reset to default');
      handleSelectUser(selectedUser._id);
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to update');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSetRole = async (role: 'user' | 'admin') => {
    if (!selectedUser) return;

    Alert.alert(
      'Confirm Role Change',
      `Set ${selectedUser.email} as ${role}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm',
          onPress: async () => {
            try {
              setIsLoading(true);
              await api.setUserRole(selectedUser._id, role);
              Alert.alert('Success', `Role set to ${role}`);
              handleSelectUser(selectedUser._id);
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to update');
            } finally {
              setIsLoading(false);
            }
          },
        },
      ]
    );
  };

  const formatNumber = (num: number | undefined) => {
    if (!num) return '0';
    if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(2)}K`;
    return num.toFixed(2);
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.headerBar}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>ADMIN PANEL</Text>
        <TouchableOpacity style={styles.refreshBtn} onPress={loadStats}>
          <Text style={styles.refreshIcon}>↻</Text>
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.content}>
        {/* System Stats */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SYSTEM STATS</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TOTAL TRADES</Text>
              <Text style={styles.statValue}>{formatNumber(stats?.totalTrades)}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TOTAL VOLUME</Text>
              <Text style={styles.statValue}>${formatNumber(stats?.totalVolume)}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TOTAL FEES</Text>
              <Text style={styles.statValue}>${formatNumber(stats?.totalFees)}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>EXEMPT USERS</Text>
              <Text style={styles.statValue}>{stats?.exemptUsers || 0}</Text>
            </View>
          </View>
        </View>

        {/* User Search */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>USER MANAGEMENT</Text>
          <View style={styles.searchRow}>
            <TextInput
              style={styles.searchInput}
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search by email or username"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              onSubmitEditing={handleSearch}
            />
            <TouchableOpacity
              style={[styles.searchBtn, isSearching && styles.btnDisabled]}
              onPress={handleSearch}
              disabled={isSearching}
            >
              {isSearching ? (
                <ActivityIndicator size="small" color={colors.bgVoid} />
              ) : (
                <Text style={styles.searchBtnText}>SEARCH</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Search Results */}
          {searchResults.length > 0 && (
            <View style={styles.resultsList}>
              {searchResults.map((u) => (
                <TouchableOpacity
                  key={u._id}
                  style={[
                    styles.resultItem,
                    selectedUser?._id === u._id && styles.resultItemActive,
                  ]}
                  onPress={() => handleSelectUser(u._id)}
                >
                  <View style={styles.resultInfo}>
                    <Text style={styles.resultEmail}>{u.email}</Text>
                    <Text style={styles.resultMeta}>
                      {u.username || '-'} · {u.role} · {u.totalTrades} trades
                    </Text>
                  </View>
                  {u.feeExempt && (
                    <View style={styles.exemptBadge}>
                      <Text style={styles.exemptBadgeText}>EXEMPT</Text>
                    </View>
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>

        {/* Selected User Details */}
        {selectedUser && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>USER: {selectedUser.email}</Text>
            <View style={styles.card}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>ID</Text>
                <Text style={styles.infoValue}>{selectedUser._id}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Role</Text>
                <Text style={styles.infoValue}>{selectedUser.role}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Fee Exempt</Text>
                <Text style={[styles.infoValue, selectedUser.feeExempt && styles.exemptText]}>
                  {selectedUser.feeExempt ? 'Yes' : 'No'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Custom Fee</Text>
                <Text style={styles.infoValue}>
                  {selectedUser.customFeePercent != null ? `${selectedUser.customFeePercent}%` : 'Default'}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>Total Trades</Text>
                <Text style={styles.infoValue}>{selectedUser.totalTrades}</Text>
              </View>
            </View>

            {/* Actions */}
            <View style={styles.actionsSection}>
              {/* Fee Exemption */}
              <View style={styles.actionCard}>
                <Text style={styles.actionTitle}>Fee Exemption</Text>
                <TextInput
                  style={styles.actionInput}
                  value={exemptReason}
                  onChangeText={setExemptReason}
                  placeholder="Reason (optional)"
                  placeholderTextColor={colors.textMuted}
                />
                <View style={styles.actionBtns}>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnSuccess]}
                    onPress={() => handleSetExempt(true)}
                    disabled={isLoading}
                  >
                    <Text style={styles.actionBtnText}>ENABLE</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnDanger]}
                    onPress={() => handleSetExempt(false)}
                    disabled={isLoading}
                  >
                    <Text style={styles.actionBtnText}>DISABLE</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Custom Fee */}
              <View style={styles.actionCard}>
                <Text style={styles.actionTitle}>Custom Fee %</Text>
                <View style={styles.actionRow}>
                  <TextInput
                    style={[styles.actionInput, styles.actionInputSmall]}
                    value={customFee}
                    onChangeText={setCustomFee}
                    placeholder="0.2"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="decimal-pad"
                  />
                  <TouchableOpacity
                    style={styles.actionBtn}
                    onPress={handleSetCustomFee}
                    disabled={isLoading}
                  >
                    <Text style={styles.actionBtnText}>SET</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnSecondary]}
                    onPress={() => {
                      setCustomFee('');
                      handleSetCustomFee();
                    }}
                    disabled={isLoading}
                  >
                    <Text style={styles.actionBtnTextSecondary}>RESET</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Role (Superadmin only) */}
              {isSuperAdmin && (
                <View style={styles.actionCard}>
                  <Text style={styles.actionTitle}>User Role</Text>
                  <View style={styles.actionBtns}>
                    <TouchableOpacity
                      style={[
                        styles.actionBtn,
                        selectedUser.role === 'user' && styles.actionBtnActive,
                      ]}
                      onPress={() => handleSetRole('user')}
                      disabled={isLoading}
                    >
                      <Text style={styles.actionBtnText}>USER</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.actionBtn,
                        selectedUser.role === 'admin' && styles.actionBtnActive,
                      ]}
                      onPress={() => handleSetRole('admin')}
                      disabled={isLoading}
                    >
                      <Text style={styles.actionBtnText}>ADMIN</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Exempt Users List */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>FEE EXEMPT USERS ({exemptUsers.length})</Text>
          {exemptUsers.length === 0 ? (
            <Text style={styles.emptyText}>No exempt users</Text>
          ) : (
            <View style={styles.exemptList}>
              {exemptUsers.map((u) => (
                <TouchableOpacity
                  key={u._id}
                  style={styles.exemptItem}
                  onPress={() => handleSelectUser(u._id)}
                >
                  <Text style={styles.exemptEmail}>{u.email}</Text>
                  <Text style={styles.exemptMeta}>{u.username || '-'}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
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
  refreshBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgPrimary,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  refreshIcon: {
    fontSize: 16,
    color: colors.accent,
  },
  scrollView: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionTitle: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    letterSpacing: 1.5,
    marginBottom: spacing.sm,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  statCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
  },
  statLabel: {
    fontSize: 9,
    color: colors.textMuted,
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  statValue: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  searchRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  searchInput: {
    flex: 1,
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: fontSizes.sm,
  },
  searchBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDisabled: {
    opacity: 0.5,
  },
  searchBtnText: {
    color: colors.bgVoid,
    fontSize: fontSizes.xs,
    fontWeight: '600',
    letterSpacing: 1,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  resultsList: {
    marginTop: spacing.md,
    gap: spacing.xs,
  },
  resultItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
  },
  resultItemActive: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  resultInfo: {
    flex: 1,
  },
  resultEmail: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    fontWeight: '500',
  },
  resultMeta: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginTop: 2,
  },
  exemptBadge: {
    backgroundColor: colors.successDim,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
  },
  exemptBadgeText: {
    fontSize: 9,
    color: colors.success,
    fontWeight: '600',
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  card: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoLabel: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
  infoValue: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  exemptText: {
    color: colors.success,
  },
  actionsSection: {
    marginTop: spacing.md,
    gap: spacing.md,
  },
  actionCard: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  actionTitle: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  actionInput: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: fontSizes.sm,
  },
  actionInputSmall: {
    flex: 1,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionBtns: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionBtn: {
    flex: 1,
    backgroundColor: colors.accent,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    alignItems: 'center',
  },
  actionBtnSuccess: {
    backgroundColor: colors.success,
  },
  actionBtnDanger: {
    backgroundColor: colors.error,
  },
  actionBtnSecondary: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionBtnActive: {
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: colors.accent,
  },
  actionBtnText: {
    color: '#fff',
    fontSize: fontSizes.xs,
    fontWeight: '600',
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  actionBtnTextSecondary: {
    color: colors.textSecondary,
    fontSize: fontSizes.xs,
    fontWeight: '600',
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  exemptList: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  exemptItem: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  exemptEmail: {
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
  },
  exemptMeta: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    marginTop: 2,
  },
  emptyText: {
    fontSize: fontSizes.sm,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: spacing.lg,
  },
});
