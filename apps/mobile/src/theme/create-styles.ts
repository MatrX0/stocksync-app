import { StyleSheet } from 'react-native';
import { useTheme } from './theme-context';
import type { Theme } from './tokens';

/** The style-map constraint accepted by StyleSheet.create (RN's internal type, by inference). */
type StyleDefinitions = Parameters<typeof StyleSheet.create>[0];

/**
 * Theme-aware StyleSheet factory. Styles are created once per theme (there are only two
 * stable theme objects) and cached, so components never build style objects in render.
 *
 *   const useStyles = createStyles((t) => ({ root: { backgroundColor: t.colors.bg } }));
 *   const styles = useStyles();
 *
 * `T & StyleDefinitions` mirrors StyleSheet.create's signature so literals such as
 * `flexDirection: 'row'` keep their literal types.
 */
export function createStyles<T extends StyleDefinitions>(factory: (theme: Theme) => T & StyleDefinitions) {
  const cache = new WeakMap<Theme, Readonly<T>>();
  return function useStyles(): Readonly<T> {
    const theme = useTheme();
    let styles = cache.get(theme);
    if (!styles) {
      styles = StyleSheet.create(factory(theme));
      cache.set(theme, styles);
    }
    return styles;
  };
}
