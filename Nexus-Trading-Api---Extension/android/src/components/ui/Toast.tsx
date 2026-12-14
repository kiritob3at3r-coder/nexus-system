/**
 * Toast Component
 * For displaying notifications
 */

import React, { useEffect, useRef } from 'react';
import { Animated, Text, StyleSheet, ViewStyle } from 'react-native';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface ToastProps {
  message: string;
  type?: 'success' | 'error' | 'info';
  visible: boolean;
  onHide: () => void;
  duration?: number;
  style?: ViewStyle;
}

export function Toast({
  message,
  type = 'info',
  visible,
  onHide,
  duration = 3000,
  style,
}: ToastProps) {
  const translateY = useRef(new Animated.Value(100)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }),
      ]).start();

      const timer = setTimeout(() => {
        Animated.parallel([
          Animated.timing(translateY, {
            toValue: 100,
            duration: 300,
            useNativeDriver: true,
          }),
          Animated.timing(opacity, {
            toValue: 0,
            duration: 300,
            useNativeDriver: true,
          }),
        ]).start(() => onHide());
      }, duration);

      return () => clearTimeout(timer);
    }
  }, [visible, duration, onHide, translateY, opacity]);

  if (!visible) return null;

  return (
    <Animated.View
      style={[
        styles.container,
        styles[type],
        { transform: [{ translateY }], opacity },
        style,
      ]}
    >
      <Text style={[styles.text, styles[`${type}Text`]]}>{message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 100,
    left: spacing.lg,
    right: spacing.lg,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  success: {
    backgroundColor: colors.successDim,
    borderColor: colors.success,
  },
  error: {
    backgroundColor: colors.errorDim,
    borderColor: colors.error,
  },
  info: {
    backgroundColor: colors.accentDim,
    borderColor: colors.accent,
  },
  text: {
    fontFamily: fonts.mono.medium,
    fontSize: 12,
    textAlign: 'center',
  },
  successText: {
    color: colors.success,
  },
  errorText: {
    color: colors.error,
  },
  infoText: {
    color: colors.accent,
  },
});

export default Toast;
