import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';

import { haptic } from '@/lib/device';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { Icon } from './Icon';
import { T } from './Text';

export const PIN_LENGTH = 4;

/**
 * Four dots and big keys. `onSubmit` returns true when the PIN is accepted;
 * otherwise the dots shake and clear. While `disabled` (waiting after wrong
 * PINs) the digit keys do nothing; the fingerprint key still works.
 */
export function PinPad({ onSubmit, onBiometric, message, disabled = false, testID }: {
  onSubmit: (pin: string) => Promise<boolean> | boolean;
  onBiometric?: () => void;
  message?: string;
  disabled?: boolean;
  testID?: string;
}) {
  const { palette } = useTheme();
  const [pin, setPin] = useState('');
  // The same digits, known at once. Taps made while the phone is busy (Almari just came back) are
  // handed over together, before the pad is drawn again: each must add to the one before it, not to
  // what was last drawn. A quickly typed PIN lost a digit that way (23 Dec 2026).
  const typed = useRef('');
  const checking = useRef(false);
  const shake = useSharedValue(0);
  const dotsStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));

  const show = (digits: string) => {
    typed.current = digits;
    setPin(digits);
  };

  const press = async (digit: string) => {
    if (checking.current || disabled || typed.current.length >= PIN_LENGTH) return;
    haptic.tap();
    show(typed.current + digit);
    if (typed.current.length < PIN_LENGTH) return;
    checking.current = true;
    const accepted = await onSubmit(typed.current);
    checking.current = false;
    if (accepted) return;
    haptic.warn();
    shake.set(withSequence(
      withTiming(-12, { duration: 50 }), withTiming(12, { duration: 50 }), withTiming(-8, { duration: 50 }),
      withTiming(8, { duration: 50 }), withTiming(0, { duration: 50 }),
    ));
    show('');
  };

  const id = (name: string) => (testID ? `${testID}-${name}` : undefined);

  return (
    <View style={styles.wrap}>
      <Animated.View style={[styles.dots, dotsStyle]} accessibilityLabel={`${pin.length} of ${PIN_LENGTH} digits entered`}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View key={i} style={[styles.dot, { borderColor: palette.ink2, backgroundColor: i < pin.length ? palette.ink : 'transparent' }]} />
        ))}
      </Animated.View>
      <T variant="small" color={message ? 'sindoor' : 'ink2'} align="center" accessibilityLiveRegion="polite" style={styles.message}>
        {message ?? ' '}
      </T>
      <View style={styles.grid}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <Key key={d} name={d} onPress={() => press(d)} off={disabled} testID={id(d)} />)}
        {onBiometric
          ? <Key name="Use fingerprint" onPress={onBiometric} testID={id('Use fingerprint')}><Icon name="FingerprintPattern" size={28} color="accent" /></Key>
          : <View style={styles.keySpacer} />}
        <Key name="0" onPress={() => press('0')} off={disabled} testID={id('0')} />
        <Key name="Delete" onPress={() => show(typed.current.slice(0, -1))} off={disabled} testID={id('Delete')}><Icon name="ChevronLeft" size={26} color="ink2" /></Key>
      </View>
    </View>
  );
}

/** One round key: its digit, or a picture. */
function Key({ name, onPress, off = false, testID, children }: { name: string; onPress: () => void; off?: boolean; testID?: string; children?: ReactNode }) {
  const { palette } = useTheme();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ disabled: off }}
      style={({ pressed }) => [styles.key, { backgroundColor: pressed ? palette.surfaceAlt : palette.surface, borderColor: palette.line, opacity: off ? 0.4 : 1 }]}
    >
      {children ?? <T variant="numberLarge">{name}</T>}
    </Pressable>
  );
}

const KEY = 72;
const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: space.md },
  dots: { flexDirection: 'row', gap: space.lg, paddingVertical: space.md },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5 },
  message: { minHeight: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', width: KEY * 3 + space.lg * 2, gap: space.lg, justifyContent: 'center' },
  key: { width: KEY, height: KEY, borderRadius: KEY / 2, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  keySpacer: { width: KEY, height: KEY },
});
