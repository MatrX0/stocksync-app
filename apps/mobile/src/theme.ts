export const colors = {
  background: '#F5F6F8',
  surface: '#FFFFFF',
  border: '#E3E6EB',
  text: '#111827',
  textMuted: '#6B7280',
  primary: '#1D4ED8',
  primaryPressed: '#1E40AF',
  danger: '#B91C1C',
  dangerSurface: '#FEF2F2',
  warning: '#B45309',
  warningSurface: '#FFFBEB',
  success: '#047857',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 6, md: 10, lg: 14 } as const;

export const font = {
  title: { fontSize: 24, fontWeight: '700' },
  heading: { fontSize: 17, fontWeight: '600' },
  body: { fontSize: 15, fontWeight: '400' },
  label: { fontSize: 13, fontWeight: '600' },
  caption: { fontSize: 13, fontWeight: '400' },
} as const;
