/**
 * PasswordModal Component
 * For confirming trades with password
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Modal, Input, Button } from '@/components/ui';
import { colors, fonts, spacing } from '@/constants/theme';

interface PasswordModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (password: string) => Promise<void>;
  title?: string;
  description?: string;
  isLoading?: boolean;
}

export function PasswordModal({
  visible,
  onClose,
  onSubmit,
  title = 'Confirm Trade',
  description = 'Enter your password to execute the trade',
  isLoading = false,
}: PasswordModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!password) {
      setError('Password is required');
      return;
    }

    try {
      setError('');
      await onSubmit(password);
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid password');
    }
  };

  const handleClose = () => {
    setPassword('');
    setError('');
    onClose();
  };

  return (
    <Modal visible={visible} onClose={handleClose} title={title}>
      <Text style={styles.description}>{description}</Text>

      <Input
        placeholder=" "
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        error={error}
        rightIcon={
          <Text style={styles.eyeIcon}>{showPassword ? '👁️' : '👁️‍🗨️'}</Text>
        }
        onRightIconPress={() => setShowPassword(!showPassword)}
      />

      <View style={styles.actions}>
        <Button
          title="Cancel"
          variant="secondary"
          onPress={handleClose}
          style={styles.button}
        />
        <Button
          title="Confirm"
          onPress={handleSubmit}
          loading={isLoading}
          disabled={!password}
          style={styles.button}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  description: {
    fontFamily: fonts.sans.regular,
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  button: {
    flex: 1,
  },
  eyeIcon: {
    fontSize: 16,
  },
});

export default PasswordModal;
