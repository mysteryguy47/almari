import * as SystemUI from 'expo-system-ui';
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { Platform, useColorScheme, useWindowDimensions } from 'react-native';

import { useApp } from '@/store/app-store';

import { dark, light, type Palette } from './tokens';

interface ThemeValue {
  palette: Palette;
  scheme: 'light' | 'dark';
  /** "Bada text": text 1.125x (16 px body becomes 18), darker secondary text, tap targets at least 48. */
  large: boolean;
  /** Multiply font sizes by this. */
  textScale: number;
  /** The phone's own font size (1 is normal). */
  fontScale: number;
}

const ThemeContext = createContext<ThemeValue>({ palette: light, scheme: 'light', large: false, textScale: 1, fontScale: 1 });

/** The smallest tap target in "Bada text". */
export const LARGE_TAP = 48;

/** Secondary text one step darker (light) or brighter (dark), for eyes that need more contrast. */
function strongerInk(palette: Palette, scheme: 'light' | 'dark'): Palette {
  return { ...palette, ink2: scheme === 'dark' ? '#DDD6C9' : '#3B3730', ink3: palette.ink2 };
}

/** Follows the phone's light or dark setting unless the person picked Day or Night. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const pref = useApp((s) => s.device.theme);
  const system = useColorScheme();
  const scheme: 'light' | 'dark' = pref === 'system' ? (system === 'dark' ? 'dark' : 'light') : pref;
  const large = useApp((s) => s.device.textSize === 'large');
  const base = scheme === 'dark' ? dark : light;
  const palette = useMemo(() => (large ? strongerInk(base, scheme) : base), [base, large, scheme]);
  const { fontScale } = useWindowDimensions();
  const value = useMemo(() => ({ palette, scheme, large, textScale: large ? 1.125 : 1, fontScale }), [palette, scheme, large, fontScale]);

  useEffect(() => {
    // The window behind the app, so screen transitions never flash white.
    SystemUI.setBackgroundColorAsync(palette.bg).catch(() => undefined);
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.body.style.backgroundColor = palette.bg;
      document.documentElement.style.colorScheme = scheme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette.bg);
    }
  }, [palette.bg, scheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  return useContext(ThemeContext);
}

/**
 * Text set large enough, by the phone's font size and "Bada text" together, that buttons side by
 * side would break their words ("Camer/a" at 200%, re-test N19): such rows stack instead.
 */
export function useRoomyText(): boolean {
  const { fontScale } = useWindowDimensions();
  const { textScale } = useTheme();
  return fontScale * textScale >= 1.3;
}

/**
 * In "Bada text", the extra size a small control needs to reach a 48 px tap target.
 * Pass round for circular buttons, so they stay circles.
 */
export function useLargeTap(round = false) {
  const { large } = useTheme();
  if (!large) return undefined;
  return round ? { width: LARGE_TAP, height: LARGE_TAP, borderRadius: LARGE_TAP / 2 } : { minHeight: LARGE_TAP };
}
