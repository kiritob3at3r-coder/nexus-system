/**
 * Input Component
 * Styled to match extension design
 */

import React, { useState } from 'react';
import {
  View,
  TextInput,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInputProps,
  ViewStyle,
} from 'react-native';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  hint?: string;
  containerStyle?: ViewStyle;
  rightIcon?: React.ReactNode;
  onRightIconPress?: () => void;
  mono?: boolean;
}

export function Input({
  label,
  error,
  hint,
  containerStyle,
  rightIcon,
  onRightIconPress,
  mono = false,
  style,
  ...props
}: InputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const hasValue = props.value && props.value.length > 0;

  return (
    <View style={[styles.container, containerStyle]}>
      <View
        style={[
          styles.inputContainer,
          isFocused && styles.inputFocused,
          error && styles.inputError,
        ]}
      >
        <TextInput
          style={[
            styles.input,
            mono ? styles.inputMono : undefined,
            rightIcon ? styles.inputWithIcon : undefined,
            style,
          ]}
          placeholderTextColor={colors.textMuted}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          {...props}
        />
        {label && (
          <Text
            style={[
              styles.label,
              (isFocused || hasValue) && styles.labelFloating,
            ]}
          >
            {label}
          </Text>
        )}
        {rightIcon && (
          <TouchableOpacity
            style={styles.iconButton}
            onPress={onRightIconPress}
            disabled={!onRightIconPress}
          >
            {rightIcon}
          </TouchableOpacity>
        )}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
      {hint && !error && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  inputContainer: {
    position: 'relative',
    backgroundColor: colors.bgSecondary,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  inputFocused: {
    borderColor: colors.accent,
  },
  inputError: {
    borderColor: colors.error,
  },
  input: {
    width: '100%',
    paddingVertical: spacing.md + 4,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg + 2,
    fontFamily: fonts.sans.regular,
    fontSize: 13,
    color: colors.textPrimary,
  },
  inputMono: {
    fontFamily: fonts.mono.regular,
  },
  inputWithIcon: {
    paddingRight: 44,
  },
  label: {
    position: 'absolute',
    left: spacing.md,
    top: '50%',
    transform: [{ translateY: -8 }],
    fontFamily: fonts.sans.regular,
    fontSize: 12,
    color: colors.textMuted,
  },
  labelFloating: {
    top: 6,
    transform: [{ translateY: 0 }],
    fontSize: 9,
    color: colors.accent,
    letterSpacing: 1,
  },
  iconButton: {
    position: 'absolute',
    right: spacing.sm,
    top: '50%',
    transform: [{ translateY: -14 }],
    padding: spacing.xs,
  },
  error: {
    marginTop: spacing.xs,
    fontFamily: fonts.sans.regular,
    fontSize: 11,
    color: colors.error,
  },
  hint: {
    marginTop: spacing.xs,
    fontFamily: fonts.sans.regular,
    fontSize: 10,
    color: colors.textMuted,
  },
});

export default Input;
