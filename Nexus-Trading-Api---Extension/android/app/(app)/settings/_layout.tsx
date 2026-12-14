/**
 * Settings Layout - Debug Version
 */

import { Stack } from 'expo-router';

export default function SettingsLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: '#030508' },
      }}
    >
      <Stack.Screen name="index" />
    </Stack>
  );
}
