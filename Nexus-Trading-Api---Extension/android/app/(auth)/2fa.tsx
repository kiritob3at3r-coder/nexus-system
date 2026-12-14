/**
 * 2FA Verification Screen
 */

import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import { router } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';

const CODE_LENGTH = 6;

export default function TwoFAScreen() {
  const [code, setCode] = useState('');
  const inputRef = useRef<TextInput>(null);

  const {
    verify2FA,
    isLoading,
    error,
    clearError,
    isAuthenticated,
    requires2FA,
  } = useAuthStore();

  // Redirect if authenticated
  useEffect(() => {
    if (isAuthenticated) {
      router.replace('/(app)/dashboard');
    }
  }, [isAuthenticated]);

  // Redirect back if 2FA not required
  useEffect(() => {
    if (!requires2FA && !isAuthenticated) {
      router.replace('/(auth)/login');
    }
  }, [requires2FA, isAuthenticated]);

  // Focus input on mount
  useEffect(() => {
    setTimeout(() => {
      inputRef.current?.focus();
    }, 100);
  }, []);

  // Clear error when code changes
  useEffect(() => {
    if (error) {
      clearError();
    }
  }, [code]);

  // Auto-submit when code is complete
  useEffect(() => {
    if (code.length === CODE_LENGTH) {
      handleVerify();
    }
  }, [code]);

  const handleVerify = async () => {
    if (code.length !== CODE_LENGTH) return;

    Keyboard.dismiss();
    try {
      await verify2FA(code);
    } catch (e) {
      // Error is handled by the store
      setCode('');
      setTimeout(() => {
        inputRef.current?.focus();
      }, 100);
    }
  };

  const handleCodeChange = (text: string) => {
    // Only allow numbers
    const cleaned = text.replace(/[^0-9]/g, '');
    if (cleaned.length <= CODE_LENGTH) {
      setCode(cleaned);
    }
  };

  const handleBack = () => {
    router.back();
  };

  // Render code boxes
  const renderCodeBoxes = () => {
    const boxes = [];
    for (let i = 0; i < CODE_LENGTH; i++) {
      const isFilled = code.length > i;
      const isActive = code.length === i;

      boxes.push(
        <View
          key={i}
          style={[
            styles.codeBox,
            isFilled && styles.codeBoxFilled,
            isActive && styles.codeBoxActive,
            error && styles.codeBoxError,
          ]}
        >
          <Text style={styles.codeText}>
            {code[i] || ''}
          </Text>
        </View>
      );
    }
    return boxes;
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        {/* Back Button */}
        <TouchableOpacity style={styles.backBtn} onPress={handleBack}>
          <Text style={styles.backBtnText}>{'< BACK'}</Text>
        </TouchableOpacity>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Two-Factor Authentication</Text>
          <Text style={styles.subtitle}>
            Enter the 6-digit code from your authenticator app
          </Text>
        </View>

        {/* Code Input */}
        <TouchableOpacity
          style={styles.codeContainer}
          activeOpacity={1}
          onPress={() => inputRef.current?.focus()}
        >
          {renderCodeBoxes()}
        </TouchableOpacity>

        {/* Hidden Input */}
        <TextInput
          ref={inputRef}
          style={styles.hiddenInput}
          value={code}
          onChangeText={handleCodeChange}
          keyboardType="number-pad"
          maxLength={CODE_LENGTH}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
        />

        {/* Error Message */}
        {error && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Verify Button */}
        <TouchableOpacity
          style={[
            styles.verifyBtn,
            (code.length !== CODE_LENGTH || isLoading) && styles.verifyBtnDisabled,
          ]}
          onPress={handleVerify}
          disabled={code.length !== CODE_LENGTH || isLoading}
          activeOpacity={0.8}
        >
          {isLoading ? (
            <ActivityIndicator color={colors.bgVoid} size="small" />
          ) : (
            <Text style={styles.verifyBtnText}>VERIFY</Text>
          )}
        </TouchableOpacity>

        {/* Help Text */}
        <Text style={styles.helpText}>
          Open your authenticator app (Google Authenticator, Authy, etc.) to get your verification code.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgVoid,
  },
  content: {
    flex: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl + spacing.xl,
  },
  backBtn: {
    marginBottom: spacing.xxl,
  },
  backBtnText: {
    color: colors.accent,
    fontSize: fontSizes.sm,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  header: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  title: {
    fontSize: fontSizes.xl,
    fontWeight: 'bold',
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  subtitle: {
    fontSize: fontSizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  codeContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  codeBox: {
    width: 45,
    height: 56,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  codeBoxFilled: {
    borderColor: colors.accent,
    backgroundColor: colors.accentDim,
  },
  codeBoxActive: {
    borderColor: colors.accent,
    borderWidth: 2,
  },
  codeBoxError: {
    borderColor: colors.error,
  },
  codeText: {
    fontSize: fontSizes.xl,
    fontWeight: 'bold',
    color: colors.textPrimary,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  hiddenInput: {
    position: 'absolute',
    opacity: 0,
    height: 0,
    width: 0,
  },
  errorContainer: {
    backgroundColor: colors.errorDim,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.3)',
  },
  errorText: {
    color: colors.error,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  verifyBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    marginBottom: spacing.xl,
  },
  verifyBtnDisabled: {
    opacity: 0.5,
  },
  verifyBtnText: {
    color: colors.bgVoid,
    fontSize: fontSizes.md,
    fontWeight: 'bold',
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  helpText: {
    color: colors.textMuted,
    fontSize: fontSizes.sm,
    textAlign: 'center',
    lineHeight: 20,
  },
});
