/**
 * Unlock Screen - Debug Version
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function UnlockScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>Unlock Screen</Text>
      <Text style={styles.subText}>Coming soon</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#030508',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    color: '#00e5ff',
    fontSize: 20,
    fontWeight: 'bold',
  },
  subText: {
    color: '#8b949e',
    fontSize: 14,
    marginTop: 8,
  },
});
