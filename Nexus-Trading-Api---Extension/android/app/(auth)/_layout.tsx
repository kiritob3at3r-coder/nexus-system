/**
 * Auth Layout - Debug Version
 */

import { Stack } from 'expo-router';

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: '#030508' },
        animation: 'fade',
      }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen name="2fa" />
      <Stack.Screen name="unlock" />
    </Stack>
  );
}
