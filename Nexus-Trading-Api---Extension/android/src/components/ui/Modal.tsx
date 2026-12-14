/**
 * Modal Component
 * Styled to match extension design
 */

import React from 'react';
import {
  View,
  Modal as RNModal,
  StyleSheet,
  TouchableOpacity,
  Text,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { colors, fonts, spacing, radius } from '@/constants/theme';

interface ModalProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  fullScreen?: boolean;
}

export function Modal({ visible, onClose, title, children, fullScreen }: ModalProps) {
  return (
    <RNModal
      visible={visible}
      transparent
      animationType={fullScreen ? 'slide' : 'fade'}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={fullScreen ? styles.overlayFull : styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {!fullScreen && (
          <TouchableOpacity
            style={styles.backdrop}
            activeOpacity={1}
            onPress={onClose}
          />
        )}
        <View style={fullScreen ? styles.contentFull : styles.content}>
          {title && <Text style={styles.title}>{title}</Text>}
          {children}
        </View>
      </KeyboardAvoidingView>
    </RNModal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  overlayFull: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
  },
  content: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: colors.bgSecondary,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
  },
  contentFull: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingTop: spacing.xl + 20,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
  },
  title: {
    fontFamily: fonts.mono.semiBold,
    fontSize: 16,
    color: colors.accent,
    marginBottom: spacing.md,
  },
});

export default Modal;
