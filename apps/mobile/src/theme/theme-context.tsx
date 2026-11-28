import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SystemUI from 'expo-system-ui';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { themes, type ColorScheme, type Theme } from './tokens';

const STORAGE_KEY = 'stocksync.color-scheme';
const DEFAULT_SCHEME: ColorScheme = 'dark';

interface ThemeContextValue {
  theme: Theme;
  setScheme: (scheme: ColorScheme) => void;
  /** False until the saved preference has been read (used by the splash guard). */
  hydrated: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isColorScheme(value: unknown): value is ColorScheme {
  return value === 'dark' || value === 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [scheme, setSchemeState] = useState<ColorScheme>(DEFAULT_SCHEME);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((saved) => {
        if (!cancelled && isColorScheme(saved)) setSchemeState(saved);
      })
      .catch(() => {
        // Unreadable preference: keep the dark default.
      })
      .finally(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const theme = themes[scheme];

  // Native root background follows the theme, so transitions and the keyboard never flash white.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.colors.bg);
  }, [theme]);

  const setScheme = useCallback((next: ColorScheme) => {
    setSchemeState(next);
    void AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo(() => ({ theme, setScheme, hydrated }), [theme, setScheme, hydrated]);
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

function useThemeContext(): ThemeContextValue {
  const context = use(ThemeContext);
  if (!context) throw new Error('useTheme must be used inside <ThemeProvider>');
  return context;
}

export function useTheme(): Theme {
  return useThemeContext().theme;
}

export function useThemeController(): ThemeContextValue {
  return useThemeContext();
}

/**
 * Theme without the provider requirement, for error fallbacks: a crash in the root layout
 * unmounts <ThemeProvider>, and the fallback must still render (dark default).
 */
export function useThemeOrDefault(): Theme {
  return use(ThemeContext)?.theme ?? themes[DEFAULT_SCHEME];
}
