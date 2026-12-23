import { useContext } from 'react';
import { ThemeContext, type ThemeContextValue } from './themeContext';

// Used only when a screen renders without ThemeProvider (e.g. a unit test
// that mounts one page): light theme, and the toggle does nothing.
const FALLBACK: ThemeContextValue = {
  theme: 'light',
  setTheme: () => {},
  toggleTheme: () => {},
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext) ?? FALLBACK;
}
