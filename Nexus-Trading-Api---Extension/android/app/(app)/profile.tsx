/**
 * Profile Screen - User profile, stats, and password change
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Platform,
  Alert,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { api } from '@/services/api';
import { colors, spacing, radius, fontSizes, shadows } from '@/constants/theme';

interface TradingStats {
  totalTrades: number;
  totalVolume: number;
  pendingFees: number;
  memberSince: string;
}

export default function ProfileScreen() {
  const { user, refreshUser } = useAuthStore();
  const [stats, setStats] = useState<TradingStats>({
    totalTrades: 0,
    totalVolume: 0,
    pendingFees: 0,
    memberSince: user?.createdAt || '',
  });
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Refresh user data and stats when screen focuses
  useFocusEffect(
    useCallback(() => {
      refreshUser().then(() => loadStats());
    }, [])
  );

  // Update stats when user data changes
  useEffect(() => {
    loadStats();
  }, [user?.trading?.totalTrades, user?.trading?.totalVolume]);

  const loadStats = async () => {
    try {
      // Load pending fees - handle various response formats
      let totalPending = 0;
      try {
        const feesResponse = await api.getPendingFees();
        // Handle array format
        if (Array.isArray(feesResponse)) {
          totalPending = feesResponse.reduce((sum: number, f: any) => sum + (f.fees || f.amount || 0), 0);
        }
        // Handle object with fees array
        else if (feesResponse && Array.isArray((feesResponse as any).fees)) {
          totalPending = (feesResponse as any).fees.reduce((sum: number, f: any) => sum + (f.fees || f.amount || 0), 0);
        }
        // Handle object with total
        else if (feesResponse && typeof (feesResponse as any).total === 'number') {
          totalPending = (feesResponse as any).total;
        }
      } catch (feeErr) {
        console.log('Failed to load fees:', feeErr);
      }

      // Use trading stats from user object (comes from /auth/me)
      setStats({
        totalTrades: user?.trading?.totalTrades || 0,
        totalVolume: user?.trading?.totalVolume || 0,
        pendingFees: totalPending,
        memberSince: user?.createdAt || '',
      });
    } catch (err) {
      console.error('Failed to load stats:', err);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('All fields are required');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    try {
      setIsLoading(true);
      setError('');
      await api.changePassword(currentPassword, newPassword, confirmPassword);
      setSuccess('Password updated successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        setShowChangePassword(false);
        setSuccess('');
      }, 2000);
    } catch (err: any) {
      setError(err.message || 'Failed to change password');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePayFees = async () => {
    Alert.prompt(
      'Pay Pending Fees',
      'Enter your password to pay pending fees',
      async (password) => {
        if (!password) return;
        try {
          await api.payPendingFees(password);
          Alert.alert('Success', 'Fees paid successfully');
          loadStats();
        } catch (err: any) {
          Alert.alert('Error', err.message || 'Failed to pay fees');
        }
      },
      'secure-text'
    );
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '-';
    const date = new Date(dateStr);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      year: 'numeric',
    });
  };

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Text style={styles.backIcon}>←</Text>
        </TouchableOpacity>
        <Text style={styles.title}>PROFILE</Text>
        <View style={styles.placeholder} />
      </View>

      <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
        {/* User Info Card */}
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarIcon}>👤</Text>
          </View>
          <View style={styles.profileInfo}>
            <Text style={styles.username}>
              {user?.username || user?.email?.split('@')[0] || 'User'}
            </Text>
            <Text style={styles.email}>{user?.email || '-'}</Text>
            <Text style={styles.authMethod}>
              {user?.authMethod === 'google' ? '🔗 Google Account' : '📧 Email Account'}
            </Text>
          </View>
        </View>

        {/* Trading Stats */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>TRADING STATISTICS</Text>
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TOTAL TRADES</Text>
              <Text style={styles.statValue}>{stats.totalTrades}</Text>
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>TOTAL VOLUME</Text>
              <Text style={styles.statValue}>${stats.totalVolume.toFixed(2)}</Text>
            </View>
            <View style={[styles.statCard, styles.feesCard]}>
              <Text style={styles.statLabel}>FEES PENDING</Text>
              <Text style={[styles.statValue, stats.pendingFees > 0 && styles.feesPending]}>
                ${stats.pendingFees.toFixed(2)}
              </Text>
              {stats.pendingFees > 0 && (
                <TouchableOpacity style={styles.payFeesBtn} onPress={handlePayFees}>
                  <Text style={styles.payFeesBtnText}>PAY FEES</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.statCard}>
              <Text style={styles.statLabel}>MEMBER SINCE</Text>
              <Text style={styles.statValue}>{formatDate(stats.memberSince)}</Text>
            </View>
          </View>
        </View>

        {/* Security Section */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>SECURITY</Text>

          {!showChangePassword ? (
            <TouchableOpacity
              style={styles.securityBtn}
              onPress={() => setShowChangePassword(true)}
            >
              <Text style={styles.securityBtnIcon}>🔐</Text>
              <Text style={styles.securityBtnText}>Change Password</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.passwordForm}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>CURRENT PASSWORD</Text>
                <TextInput
                  style={styles.input}
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  placeholder="Enter current password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                />
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>NEW PASSWORD</Text>
                <TextInput
                  style={styles.input}
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="Enter new password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                />
              </View>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>CONFIRM PASSWORD</Text>
                <TextInput
                  style={styles.input}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="Confirm new password"
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                />
              </View>
              <Text style={styles.passwordHint}>
                Min 8 chars with uppercase, lowercase, and number
              </Text>

              {error ? <Text style={styles.error}>{error}</Text> : null}
              {success ? <Text style={styles.success}>{success}</Text> : null}

              <View style={styles.formActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => {
                    setShowChangePassword(false);
                    setError('');
                    setSuccess('');
                  }}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.submitBtn, isLoading && styles.submitBtnDisabled]}
                  onPress={handleChangePassword}
                  disabled={isLoading}
                >
                  <Text style={styles.submitBtnText}>
                    {isLoading ? 'Updating...' : 'Update'}
                  </Text>
                </TouchableOpacity>
              </View>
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
    fontSize: 16,
    fontWeight: 'bold',
    color: colors.accent,
    letterSpacing: 3,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  placeholder: {
    width: 32,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: spacing.lg,
    gap: spacing.lg,
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing.lg,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarIcon: {
    fontSize: 28,
  },
  profileInfo: {
    flex: 1,
    gap: 4,
  },
  username: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  email: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  authMethod: {
    fontSize: 10,
    color: colors.accent,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    marginTop: 4,
  },
  section: {
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
    letterSpacing: 1,
    marginBottom: spacing.md,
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
    backgroundColor: colors.bgPrimary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
  },
  feesCard: {
    minWidth: '100%',
  },
  statLabel: {
    fontSize: 9,
    color: colors.textMuted,
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  statValue: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  feesPending: {
    color: colors.warning,
  },
  payFeesBtn: {
    marginTop: spacing.sm,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.sm,
    alignSelf: 'flex-start',
  },
  payFeesBtnText: {
    fontSize: 9,
    fontWeight: '600',
    color: colors.bgPrimary,
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  securityBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.bgPrimary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  securityBtnIcon: {
    fontSize: 18,
  },
  securityBtnText: {
    fontSize: 14,
    color: colors.textPrimary,
  },
  passwordForm: {
    gap: spacing.md,
  },
  inputGroup: {
    gap: spacing.xs,
  },
  inputLabel: {
    fontSize: 10,
    color: colors.textMuted,
    letterSpacing: 0.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  input: {
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.textPrimary,
    fontSize: 14,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  passwordHint: {
    fontSize: 10,
    color: colors.textMuted,
    textAlign: 'center',
  },
  error: {
    fontSize: 11,
    color: colors.error,
    backgroundColor: colors.errorDim,
    padding: spacing.sm,
    borderRadius: radius.sm,
    textAlign: 'center',
  },
  success: {
    fontSize: 11,
    color: colors.success,
    backgroundColor: colors.successDim,
    padding: spacing.sm,
    borderRadius: radius.sm,
    textAlign: 'center',
  },
  formActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cancelBtn: {
    flex: 1,
    padding: spacing.md,
    backgroundColor: colors.bgPrimary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  submitBtn: {
    flex: 1,
    padding: spacing.md,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    alignItems: 'center',
    ...shadows.accent,
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.bgPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
});
