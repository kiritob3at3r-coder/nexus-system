/**
 * IconButton - Pressable icon button with haptic feedback and animations
 */

import React, { useCallback, useRef } from 'react';
import {
  Pressable,
  StyleSheet,
  ViewStyle,
  Platform,
  Animated,
} from 'react-native';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { colors, radius } from '@/constants/theme';

type IconSet = 'ionicons' | 'feather' | 'material';

interface IconButtonProps {
  icon: string;
  iconSet?: IconSet;
  size?: number;
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
  onPress: () => void;
  disabled?: boolean;
  style?: ViewStyle;
  haptic?: boolean;
}

export function IconButton({
  icon,
  iconSet = 'feather',
  size = 18,
  color = colors.textSecondary,
  backgroundColor = colors.bgSecondary,
  borderColor = colors.border,
  onPress,
  disabled = false,
  style,
  haptic = true,
}: IconButtonProps) {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;

  const handlePressIn = useCallback(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 0.9,
        useNativeDriver: true,
        speed: 50,
        bounciness: 4,
      }),
      Animated.timing(opacityAnim, {
        toValue: 0.7,
        duration: 100,
        useNativeDriver: true,
      }),
    ]).start();
  }, [scaleAnim, opacityAnim]);

  const handlePressOut = useCallback(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        useNativeDriver: true,
        speed: 50,
        bounciness: 4,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 100,
        useNativeDriver: true,
      }),
    ]).start();
  }, [scaleAnim, opacityAnim]);

  const handlePress = useCallback(() => {
    if (haptic && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    onPress();
  }, [haptic, onPress]);

  const renderIcon = () => {
    const iconProps = {
      size,
      color: disabled ? colors.textMuted : color,
    };

    switch (iconSet) {
      case 'ionicons':
        return <Ionicons name={icon as any} {...iconProps} />;
      case 'material':
        return <MaterialCommunityIcons name={icon as any} {...iconProps} />;
      case 'feather':
      default:
        return <Feather name={icon as any} {...iconProps} />;
    }
  };

  return (
    <Animated.View
      style={[
        {
          transform: [{ scale: scaleAnim }],
          opacity: opacityAnim,
        },
      ]}
    >
      <Pressable
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        style={[
          styles.button,
          {
            backgroundColor,
            borderColor,
          },
          disabled && styles.disabled,
          style,
        ]}
      >
        {renderIcon()}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
  },
  disabled: {
    opacity: 0.5,
  },
});

export default IconButton;
