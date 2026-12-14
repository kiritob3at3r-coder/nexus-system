/**
 * Login Screen
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Keyboard,
  TouchableWithoutFeedback,
  Animated,
  Easing,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, radius, fontSizes } from '@/constants/theme';

// Animated Hex Icon Component
const AnimatedHexIcon = () => {
  const rotateAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.loop(
      Animated.timing(rotateAnim, {
        toValue: 1,
        duration: 8000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    ).start();
  }, []);

  const rotate = rotateAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <View style={styles.hexContainer}>
      <Animated.View style={[styles.hexOuter, { transform: [{ rotate }] }]}>
        <LinearGradient
          colors={['#00e5ff', '#ff00aa']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.hexGradient}
        />
      </Animated.View>
      <View style={styles.hexInner} />
    </View>
  );
};

// Pulse Ring Component
const PulseRing = ({ delay = 0 }: { delay?: number }) => {
  const scaleAnim = useRef(new Animated.Value(0.5)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const animate = () => {
      scaleAnim.setValue(0.5);
      opacityAnim.setValue(1);

      Animated.parallel([
        Animated.timing(scaleAnim, {
          toValue: 1.5,
          duration: 2000,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 0,
          duration: 2000,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start(() => animate());
    };

    const timeout = setTimeout(animate, delay);
    return () => clearTimeout(timeout);
  }, [delay]);

  return (
    <Animated.View
      style={[
        styles.pulseRing,
        {
          transform: [{ scale: scaleAnim }],
          opacity: opacityAnim,
        },
      ]}
    />
  );
};

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const {
    login,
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

  // Redirect if 2FA required
  useEffect(() => {
    if (requires2FA) {
      router.push('/(auth)/2fa');
    }
  }, [requires2FA]);

  // Clear error when inputs change
  useEffect(() => {
    if (error) {
      clearError();
    }
  }, [email, password]);

  const handleLogin = async () => {
    if (!email.trim() || !password.trim()) return;

    Keyboard.dismiss();
    try {
      await login(email.trim(), password);
    } catch (e) {
      // Error is handled by the store
    }
  };

  const isValidEmail = email.includes('@') && email.includes('.');
  const canSubmit = email.trim() && password.trim() && isValidEmail && !isLoading;

  return (
    <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.container}
      >
        <View style={styles.content}>
          {/* Animated Brand Section */}
          <View style={styles.brandContainer}>
            {/* Pulse Rings */}
            <View style={styles.pulseContainer}>
              <PulseRing delay={0} />
              <PulseRing delay={400} />
              <PulseRing delay={800} />
              <AnimatedHexIcon />
            </View>

            {/* NEXUS Title */}
            <Text style={styles.logo}>NEXUS</Text>
            <Text style={styles.tagline}>Quantum Trading Interface</Text>
          </View>

          {/* Form */}
          <View style={styles.form}>
            {/* Email Input */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>EMAIL</Text>
              <TextInput
                style={[
                  styles.input,
                  error && styles.inputError,
                ]}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="your@email.com"
                placeholderTextColor={colors.textMuted}
                editable={!isLoading}
              />
            </View>

            {/* Password Input */}
            <View style={styles.inputGroup}>
              <Text style={styles.label}>PASSWORD</Text>
              <View style={styles.passwordContainer}>
                <TextInput
                  style={[
                    styles.input,
                    styles.passwordInput,
                    error && styles.inputError,
                  ]}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  placeholder="Enter password"
                  placeholderTextColor={colors.textMuted}
                  editable={!isLoading}
                  onSubmitEditing={handleLogin}
                />
                <TouchableOpacity
                  style={styles.showPasswordBtn}
                  onPress={() => setShowPassword(!showPassword)}
                >
                  <Text style={styles.showPasswordText}>
                    {showPassword ? 'HIDE' : 'SHOW'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Error Message */}
            {error && (
              <View style={styles.errorContainer}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {/* Login Button */}
            <TouchableOpacity
              style={[
                styles.loginBtn,
                !canSubmit && styles.loginBtnDisabled,
              ]}
              onPress={handleLogin}
              disabled={!canSubmit}
              activeOpacity={0.8}
            >
              {isLoading ? (
                <ActivityIndicator color={colors.bgVoid} size="small" />
              ) : (
                <Text style={styles.loginBtnText}>INITIALIZE</Text>
              )}
            </TouchableOpacity>
          </View>

          {/* Footer */}
          <View style={styles.footer}>
            <Text style={styles.footerText}>
              Don't have an account?{' '}
              <Text
                style={styles.footerLink}
                onPress={() => router.push('/(auth)/signup')}
              >
                Sign Up
              </Text>
            </Text>
          </View>
        </View>
      </KeyboardAvoidingView>
    </TouchableWithoutFeedback>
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
    justifyContent: 'center',
  },
  brandContainer: {
    alignItems: 'center',
    marginBottom: spacing.xxl,
  },
  pulseContainer: {
    width: 80,
    height: 80,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  pulseRing: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  hexContainer: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hexOuter: {
    position: 'absolute',
    width: 56,
    height: 56,
    overflow: 'hidden',
  },
  hexGradient: {
    width: '100%',
    height: '100%',
    borderRadius: 8,
  },
  hexInner: {
    width: 48,
    height: 48,
    backgroundColor: colors.bgVoid,
    borderRadius: 6,
  },
  logo: {
    fontSize: 32,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 6,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    textShadowColor: 'rgba(0, 229, 255, 0.4)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 20,
  },
  tagline: {
    fontSize: 11,
    color: colors.textMuted,
    marginTop: spacing.xs,
    letterSpacing: 3,
    textTransform: 'uppercase',
  },
  form: {
    gap: spacing.md,
  },
  inputGroup: {
    gap: spacing.xs,
  },
  label: {
    fontSize: fontSizes.xs,
    color: colors.accent,
    letterSpacing: 1.5,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  input: {
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md + 2,
    color: colors.textPrimary,
    fontSize: fontSizes.md,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  inputError: {
    borderColor: colors.error,
  },
  passwordContainer: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 70,
  },
  showPasswordBtn: {
    position: 'absolute',
    right: spacing.lg,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  showPasswordText: {
    color: colors.textMuted,
    fontSize: fontSizes.xs,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
    letterSpacing: 1,
  },
  errorContainer: {
    backgroundColor: colors.errorDim,
    borderRadius: radius.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.3)',
  },
  errorText: {
    color: colors.error,
    fontSize: fontSizes.sm,
    textAlign: 'center',
  },
  loginBtn: {
    backgroundColor: colors.accent,
    paddingVertical: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  loginBtnDisabled: {
    opacity: 0.5,
  },
  loginBtnText: {
    color: colors.bgVoid,
    fontSize: fontSizes.md,
    fontWeight: 'bold',
    letterSpacing: 2,
    fontFamily: Platform.select({ android: 'monospace', ios: 'Menlo' }),
  },
  footer: {
    marginTop: spacing.xxl,
    alignItems: 'center',
  },
  footerText: {
    color: colors.textSecondary,
    fontSize: fontSizes.sm,
  },
  footerLink: {
    color: colors.accent,
  },
});
