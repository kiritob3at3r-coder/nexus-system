/**
 * Theme constants matching the extension design
 */

export const colors = {
  // Backgrounds
  bgVoid: '#030508',
  bgPrimary: '#080b12',
  bgSecondary: '#0d1117',
  bgElevated: '#151b26',
  bgGlass: 'rgba(13, 17, 23, 0.85)',

  // Accents
  accent: '#00e5ff',
  accentDim: 'rgba(0, 229, 255, 0.15)',
  accentGlow: 'rgba(0, 229, 255, 0.4)',
  accentBright: '#4ff8ff',

  // Status
  success: '#00ff88',
  successDim: 'rgba(0, 255, 136, 0.15)',
  error: '#ff3366',
  errorDim: 'rgba(255, 51, 102, 0.1)',
  warning: '#ffb400',
  warningDim: 'rgba(255, 180, 0, 0.15)',

  // Text
  textPrimary: '#e8eaed',
  textSecondary: '#8b949e',
  textMuted: '#484f58',

  // Borders
  border: 'rgba(0, 229, 255, 0.12)',
  borderHover: 'rgba(0, 229, 255, 0.3)',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 4,
  md: 6,
  lg: 10,
  xl: 16,
  full: 9999,
} as const;

export const fonts = {
  mono: {
    regular: 'JetBrainsMono-Regular',
    medium: 'JetBrainsMono-Medium',
    semiBold: 'JetBrainsMono-SemiBold',
    bold: 'JetBrainsMono-Bold',
  },
  sans: {
    regular: 'Outfit-Regular',
    medium: 'Outfit-Medium',
    semiBold: 'Outfit-SemiBold',
    bold: 'Outfit-Bold',
  },
} as const;

export const fontSizes = {
  xs: 9,
  sm: 11,
  base: 13,
  md: 14,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const shadows = {
  accent: {
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  accentGlow: {
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 12,
  },
  error: {
    shadowColor: colors.error,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  errorGlow: {
    shadowColor: colors.error,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 20,
    elevation: 12,
  },
  success: {
    shadowColor: colors.success,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
  subtle: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
} as const;

export const theme = {
  colors,
  spacing,
  radius,
  fonts,
  fontSizes,
  shadows,
} as const;

export type Theme = typeof theme;
export type Colors = typeof colors;
export type Spacing = typeof spacing;
