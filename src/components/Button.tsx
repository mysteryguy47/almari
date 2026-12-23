import { Children, isValidElement, useRef, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import type { IconName } from '@/domain/icons';
import { useAfterDrawing } from '@/lib/after-drawing';
import { useLargeTap, useRoomyText, useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

import { Icon } from './Icon';
import { Pressy } from './Pressy';
import { T } from './Text';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  size?: 'md' | 'lg';
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  testID?: string;
}

/** Taps closer together than this count once: a quick double tap on Save made two (or three) copies. */
export const REPEAT_TAP_MS = 800;

export function Button({ label, onPress, variant = 'primary', icon, size = 'lg', disabled, loading, full = true, testID }: ButtonProps) {
  const tap = useLargeTap();
  const { palette } = useTheme();
  const lastPress = useRef(0);
  const carryOut = useAfterDrawing(disabled || loading ? undefined : onPress, label);
  const press = () => {
    const now = Date.now();
    if (now - lastPress.current < REPEAT_TAP_MS) return;
    lastPress.current = now;
    carryOut();
  };
  const colors = {
    primary: { bg: palette.accent, fg: 'onAccent' as const, border: palette.accent },
    secondary: { bg: palette.surface, fg: 'ink' as const, border: palette.line },
    ghost: { bg: 'transparent', fg: 'accent' as const, border: 'transparent' },
    danger: { bg: palette.sindoorSoft, fg: 'sindoor' as const, border: palette.sindoorSoft },
  }[variant];
  return (
    <Pressy
      testID={testID}
      onPress={press}
      disabled={disabled || loading}
      hapticOnPress
      accessibilityLabel={label}
      style={[
        styles.base,
        size === 'lg' ? styles.lg : styles.md,
        tap,
        { backgroundColor: colors.bg, borderColor: colors.border },
        full ? styles.full : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette[colors.fg]} />
      ) : (
        <View style={styles.row}>
          {icon ? <Icon name={icon} size={size === 'lg' ? 20 : 18} color={colors.fg} /> : null}
          <T variant={size === 'lg' ? 'bodyStrong' : 'smallStrong'} color={colors.fg}>
            {label}
          </T>
        </View>
      )}
    </Pressy>
  );
}

/**
 * Buttons (or short fields) side by side, sharing the width equally. When the text is large (the phone's font size
 * and "Bada text" together) they stack instead, each full width, so no label breaks mid-word
 * ("Camer/a" at 200%, re-test N19). Empty children are left out.
 */
export function ButtonRow({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const roomy = useRoomyText();
  const items = Children.toArray(children);
  return (
    <View style={[roomy ? styles.stack : styles.side, style]}>
      {items.map((child, i) => (
        <View key={isValidElement(child) && child.key != null ? child.key : i} style={roomy ? null : styles.share}>
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  side: { flexDirection: 'row', gap: space.md },
  stack: { gap: space.sm },
  share: { flex: 1 },
  base: { borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  lg: { minHeight: 54, paddingHorizontal: space.xxl },
  md: { minHeight: 44, paddingHorizontal: space.lg },
  full: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
