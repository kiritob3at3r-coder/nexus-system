/**
 * App Layout - Stack based navigation (no bottom tabs)
 */

import { Stack } from 'expo-router';

export default function AppLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
      }}
    >
      <Stack.Screen name="dashboard" />
      <Stack.Screen name="portfolio" />
      <Stack.Screen name="wallets" />
      <Stack.Screen name="settings" />
      <Stack.Screen name="profile" />
      <Stack.Screen name="gas" />
      <Stack.Screen name="grok" />
      <Stack.Screen name="orders" />
    </Stack>
  );
}
