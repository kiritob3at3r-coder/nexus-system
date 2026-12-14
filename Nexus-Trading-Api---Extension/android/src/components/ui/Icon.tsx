/**
 * Icon Component - Vector icons using @expo/vector-icons
 */

import React from 'react';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { colors } from '@/constants/theme';

export type IconName =
  | 'refresh'
  | 'gas'
  | 'ai'
  | 'settings'
  | 'profile'
  | 'logout'
  | 'docs'
  | 'privacy'
  | 'back'
  | 'portfolio'
  | 'wallet'
  | 'trade'
  | 'check'
  | 'x'
  | 'copy'
  | 'eye'
  | 'eyeOff'
  | 'plus'
  | 'minus'
  | 'edit'
  | 'delete'
  | 'key'
  | 'lock'
  | 'shield'
  | 'warning'
  | 'info'
  | 'link'
  | 'send'
  | 'chart'
  | 'search';

interface IconProps {
  name: IconName;
  size?: number;
  color?: string;
}

// Map icon names to Feather/Ionicons names
type IconConfig = {
  set: 'feather' | 'ionicons' | 'material';
  name: string;
};

const iconMap: Record<IconName, IconConfig> = {
  refresh: { set: 'feather', name: 'refresh-cw' },
  gas: { set: 'material', name: 'gas-station' },
  ai: { set: 'ionicons', name: 'sparkles' },
  settings: { set: 'feather', name: 'settings' },
  profile: { set: 'feather', name: 'user' },
  logout: { set: 'feather', name: 'log-out' },
  docs: { set: 'feather', name: 'help-circle' },
  privacy: { set: 'feather', name: 'lock' },
  back: { set: 'feather', name: 'arrow-left' },
  portfolio: { set: 'feather', name: 'bar-chart-2' },
  wallet: { set: 'ionicons', name: 'wallet-outline' },
  trade: { set: 'feather', name: 'repeat' },
  check: { set: 'feather', name: 'check' },
  x: { set: 'feather', name: 'x' },
  copy: { set: 'feather', name: 'copy' },
  eye: { set: 'feather', name: 'eye' },
  eyeOff: { set: 'feather', name: 'eye-off' },
  plus: { set: 'feather', name: 'plus' },
  minus: { set: 'feather', name: 'minus' },
  edit: { set: 'feather', name: 'edit-2' },
  delete: { set: 'feather', name: 'trash-2' },
  key: { set: 'feather', name: 'key' },
  lock: { set: 'feather', name: 'lock' },
  shield: { set: 'feather', name: 'shield' },
  warning: { set: 'feather', name: 'alert-triangle' },
  info: { set: 'feather', name: 'info' },
  link: { set: 'feather', name: 'external-link' },
  send: { set: 'feather', name: 'send' },
  chart: { set: 'feather', name: 'trending-up' },
  search: { set: 'feather', name: 'search' },
};

export function Icon({ name, size = 18, color = colors.textSecondary }: IconProps) {
  const config = iconMap[name];

  if (!config) {
    return <Feather name="help-circle" size={size} color={color} />;
  }

  switch (config.set) {
    case 'ionicons':
      return <Ionicons name={config.name as any} size={size} color={color} />;
    case 'material':
      return <MaterialCommunityIcons name={config.name as any} size={size} color={color} />;
    case 'feather':
    default:
      return <Feather name={config.name as any} size={size} color={color} />;
  }
}

export default Icon;
