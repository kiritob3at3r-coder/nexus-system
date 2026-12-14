/**
 * HeaderBar Component - Dashboard header with action buttons
 */

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  Linking,
} from 'react-native';
import { router } from 'expo-router';
import { colors, spacing, radius } from '@/constants/theme';

interface HeaderBarProps {
  onRefresh?: () => void;
  onLogout?: () => void;
  isRefreshing?: boolean;
  showGrokButton?: boolean;
}

export function HeaderBar({
  onRefresh,
  onLogout,
  isRefreshing = false,
  showGrokButton = false,
}: HeaderBarProps) {
  const openDocs = () => {
    Linking.openURL('https://docs.nexus-aio.com');
  };

  const openPrivacy = () => {
    Linking.openURL('https://nexus-aio.com/privacy-policy.html');
  };

  return (
    <View style={styles.container}>
      {/* Left side - Status */}
      <View style={styles.leftSection}>
        <View style={styles.statusDot} />
        <Text style={styles.statusText}>ONLINE</Text>
      </View>

      {/* Right side - Action buttons */}
      <View style={styles.rightSection}>
        {/* Refresh */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={onRefresh}
          disabled={isRefreshing}
        >
          <Text style={[styles.actionIcon, isRefreshing && styles.spinning]}>
            ↻
          </Text>
        </TouchableOpacity>

        {/* Grok AI - Conditionally shown */}
        {showGrokButton && (
          <TouchableOpacity
            style={[styles.actionBtn, styles.aiBtn]}
            onPress={() => router.push('/(app)/grok' as any)}
          >
            <Text style={styles.actionIcon}>🤖</Text>
          </TouchableOpacity>
        )}

        {/* Gas Settings */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => router.push('/(app)/gas' as any)}
        >
          <Text style={styles.actionIcon}>⛽</Text>
        </TouchableOpacity>

        {/* Settings */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => router.push('/(app)/settings' as any)}
        >
          <Text style={styles.actionIcon}>⚙</Text>
        </TouchableOpacity>

        {/* Profile */}
        <TouchableOpacity
          style={styles.actionBtn}
          onPress={() => router.push('/(app)/profile' as any)}
        >
          <Text style={styles.actionIcon}>👤</Text>
        </TouchableOpacity>

        {/* Docs */}
        <TouchableOpacity style={styles.actionBtn} onPress={openDocs}>
          <Text style={styles.actionIcon}>?</Text>
        </TouchableOpacity>

        {/* Privacy */}
        <TouchableOpacity style={styles.actionBtn} onPress={openPrivacy}>
          <Text style={styles.actionIcon}>🔒</Text>
        </TouchableOpacity>

        {/* Logout */}
        <TouchableOpacity
          style={[styles.actionBtn, styles.logoutBtn]}
          onPress={onLogout}
        >
          <Text style={styles.logoutIcon}>⏻</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.bgSecondary,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  leftSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.success,
    shadowColor: colors.success,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 4,
    elevation: 4,
  },
  statusText: {
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    fontSize: 9,
    fontWeight: '600',
    letterSpacing: 2,
    color: colors.success,
  },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  actionBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  actionIcon: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  aiBtn: {
    backgroundColor: colors.accentDim,
  },
  logoutBtn: {
    marginLeft: spacing.xs,
  },
  logoutIcon: {
    fontSize: 14,
    color: colors.error,
  },
  spinning: {
    opacity: 0.5,
  },
});

export default HeaderBar;
