import { Text, type TextProps, type TextStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts, type Palette } from '@/theme/tokens';

export type Variant =
  | 'display' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'small' | 'smallStrong' | 'label' | 'number' | 'numberLarge';

const VARIANTS: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.display, fontSize: 32, lineHeight: 40 },
  title: { fontFamily: fonts.displaySemi, fontSize: 24, lineHeight: 31 },
  heading: { fontFamily: fonts.semibold, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23 },
  small: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  smallStrong: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  label: { fontFamily: fonts.semibold, fontSize: 12, lineHeight: 16, letterSpacing: 0.9, textTransform: 'uppercase' },
  number: { fontFamily: fonts.medium, fontSize: 18, lineHeight: 24, letterSpacing: 0.6, fontVariant: ['tabular-nums'] },
  numberLarge: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, letterSpacing: 1, fontVariant: ['tabular-nums'] },
};

export interface TProps extends TextProps {
  variant?: Variant;
  color?: keyof Palette;
  align?: TextStyle['textAlign'];
}

const SCALED: Record<number, Record<Variant, TextStyle>> = {};

/** The type scale at a text size: "Bada text" makes every variant 1.125x (body 16 to 18). */
export function variantsAt(scale: number): Record<Variant, TextStyle> {
  if (scale === 1) return VARIANTS;
  SCALED[scale] ??= Object.fromEntries(
    Object.entries(VARIANTS).map(([k, v]) => [k, { ...v, fontSize: Math.round(v.fontSize! * scale), lineHeight: Math.round(v.lineHeight! * scale) }]),
  ) as Record<Variant, TextStyle>;
  return SCALED[scale];
}

/** Text in the app's type scale. Follows the phone's font size, up to double, and the app's "Bada text". */
export function T({ variant = 'body', color = 'ink', align, style, ...rest }: TProps) {
  const { palette, textScale, fontScale } = useTheme();
  return (
    <Text
      // Android no longer restarts Almari when the phone's font size changes (re-test N20), and a
      // text keeps the size it was first laid out at: a new key draws it again at the new size.
      key={fontScale}
      maxFontSizeMultiplier={2}
      {...rest}
      style={[variantsAt(textScale)[variant], { color: palette[color], textAlign: align }, style]}
    />
  );
}
