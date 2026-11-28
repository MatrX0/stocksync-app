/**
 * StockSync design tokens — "Instrument Panel".
 *
 * Neutrals are a cool graphite (readable under fluorescent warehouse light).
 * Semantic colors carry *state only* — never decoration:
 *   synced  (emerald) — synced / healthy stock
 *   pending (amber)   — waiting to sync / low stock
 *   failed  (crimson) — sync failed / out of stock
 *   info    (sky)     — sync in progress
 *   primary (indigo)  — actions
 */

export type ColorScheme = 'dark' | 'light';

export interface ColorTokens {
  bg: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  textDisabled: string;
  primary: string;
  primaryPressed: string;
  onPrimary: string;
  primarySoft: string;
  synced: string;
  syncedSoft: string;
  pending: string;
  pendingSoft: string;
  failed: string;
  failedSoft: string;
  info: string;
  infoSoft: string;
  overlay: string;
  /** Camera chrome is always dark, whatever the theme. */
  cameraChrome: string;
}

const dark: ColorTokens = {
  bg: '#0E1116',
  surface: '#161A21',
  surfaceRaised: '#1E232C',
  border: '#2A303B',
  borderStrong: '#3A4250',
  text: '#E8ECF2',
  textMuted: '#8B94A3',
  textDisabled: '#566070',
  primary: '#818CF8',
  primaryPressed: '#6C77EE',
  onPrimary: '#0E1116',
  primarySoft: 'rgba(129, 140, 248, 0.14)',
  synced: '#34D399',
  syncedSoft: 'rgba(52, 211, 153, 0.12)',
  pending: '#FBBF24',
  pendingSoft: 'rgba(251, 191, 36, 0.12)',
  failed: '#F43F5E',
  failedSoft: 'rgba(244, 63, 94, 0.12)',
  info: '#38BDF8',
  infoSoft: 'rgba(56, 189, 248, 0.12)',
  overlay: 'rgba(4, 6, 9, 0.72)',
  cameraChrome: 'rgba(14, 17, 22, 0.78)',
};

const light: ColorTokens = {
  bg: '#F3F5F8',
  surface: '#FFFFFF',
  surfaceRaised: '#EEF1F5',
  border: '#D9DEE6',
  borderStrong: '#B9C1CD',
  text: '#0E1116',
  textMuted: '#5B6472',
  textDisabled: '#9AA3B0',
  primary: '#4338CA',
  primaryPressed: '#3730A3',
  onPrimary: '#FFFFFF',
  primarySoft: 'rgba(67, 56, 202, 0.10)',
  synced: '#047857',
  syncedSoft: 'rgba(4, 120, 87, 0.10)',
  pending: '#B45309',
  pendingSoft: 'rgba(180, 83, 9, 0.10)',
  failed: '#BE123C',
  failedSoft: 'rgba(190, 18, 60, 0.09)',
  info: '#0369A1',
  infoSoft: 'rgba(3, 105, 161, 0.10)',
  overlay: 'rgba(14, 17, 22, 0.48)',
  cameraChrome: 'rgba(14, 17, 22, 0.78)',
};

export const palette: Record<ColorScheme, ColorTokens> = { dark, light };

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/** Radius by role, not one radius for everything. */
export const radius = {
  chip: 6,
  control: 10,
  card: 14,
  sheet: 20,
  pill: 999,
} as const;

/** Minimum touch target (gloved-thumb friendly). */
export const touch = { min: 48, large: 56 } as const;

/**
 * Font family names as registered by @expo-google-fonts. Custom fonts on Android do not
 * synthesize weights, so every weight is its own family and presets never set fontWeight.
 */
export const fontFamily = {
  sansRegular: 'IBMPlexSans_400Regular',
  sansMedium: 'IBMPlexSans_500Medium',
  sansSemiBold: 'IBMPlexSans_600SemiBold',
  sansBold: 'IBMPlexSans_700Bold',
  monoRegular: 'IBMPlexMono_400Regular',
  monoMedium: 'IBMPlexMono_500Medium',
  monoSemiBold: 'IBMPlexMono_600SemiBold',
} as const;

const tabular = ['tabular-nums'] as ['tabular-nums'];

/** Type scale. Mono is used for data: SKUs, barcodes, counts, deltas, timestamps, payloads. */
export const typography = {
  gauge: { fontFamily: fontFamily.monoSemiBold, fontSize: 44, lineHeight: 50, letterSpacing: -1, fontVariant: tabular },
  kpi: { fontFamily: fontFamily.monoSemiBold, fontSize: 28, lineHeight: 34, letterSpacing: -0.5, fontVariant: tabular },
  title: { fontFamily: fontFamily.sansSemiBold, fontSize: 22, lineHeight: 28, letterSpacing: -0.2 },
  heading: { fontFamily: fontFamily.sansSemiBold, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: fontFamily.sansRegular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fontFamily.sansMedium, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: fontFamily.sansMedium, fontSize: 13, lineHeight: 18 },
  caption: { fontFamily: fontFamily.sansRegular, fontSize: 12, lineHeight: 16 },
  monoLarge: { fontFamily: fontFamily.monoSemiBold, fontSize: 20, lineHeight: 24, fontVariant: tabular },
  mono: { fontFamily: fontFamily.monoRegular, fontSize: 15, lineHeight: 20, fontVariant: tabular },
  monoStrong: { fontFamily: fontFamily.monoMedium, fontSize: 15, lineHeight: 20, fontVariant: tabular },
  monoSmall: { fontFamily: fontFamily.monoRegular, fontSize: 12, lineHeight: 16, fontVariant: tabular },
} as const;

export type TypographyVariant = keyof typeof typography;

interface Elevation {
  shadowColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffset: { width: number; height: number };
  elevation: number;
}

const none: Elevation = {
  shadowColor: '#000',
  shadowOpacity: 0,
  shadowRadius: 0,
  shadowOffset: { width: 0, height: 0 },
  elevation: 0,
};

/** Dark mode separates layers with borders and surface steps; light mode adds soft shadows. */
export const elevation: Record<ColorScheme, { none: Elevation; raised: Elevation; overlay: Elevation }> = {
  dark: {
    none,
    raised: none,
    overlay: { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 24, shadowOffset: { width: 0, height: -4 }, elevation: 16 },
  },
  light: {
    none,
    raised: { shadowColor: '#0E1116', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
    overlay: { shadowColor: '#0E1116', shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: -4 }, elevation: 16 },
  },
};

export interface Theme {
  scheme: ColorScheme;
  isDark: boolean;
  colors: ColorTokens;
  spacing: typeof spacing;
  radius: typeof radius;
  touch: typeof touch;
  typography: typeof typography;
  elevation: (typeof elevation)[ColorScheme];
}

function buildTheme(scheme: ColorScheme): Theme {
  return {
    scheme,
    isDark: scheme === 'dark',
    colors: palette[scheme],
    spacing,
    radius,
    touch,
    typography,
    elevation: elevation[scheme],
  };
}

/** Two stable theme objects — identity is used as a style-cache key. */
export const themes: Record<ColorScheme, Theme> = { dark: buildTheme('dark'), light: buildTheme('light') };

/** Semantic status → color pair, shared by Badge, StockBar, banner, sync rows. */
export type Tone = 'neutral' | 'primary' | 'synced' | 'pending' | 'failed' | 'info';

export function toneColors(colors: ColorTokens, tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'primary':
      return { fg: colors.primary, bg: colors.primarySoft };
    case 'synced':
      return { fg: colors.synced, bg: colors.syncedSoft };
    case 'pending':
      return { fg: colors.pending, bg: colors.pendingSoft };
    case 'failed':
      return { fg: colors.failed, bg: colors.failedSoft };
    case 'info':
      return { fg: colors.info, bg: colors.infoSoft };
    case 'neutral':
      return { fg: colors.textMuted, bg: colors.surfaceRaised };
  }
}
