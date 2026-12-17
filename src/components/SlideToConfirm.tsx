import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic } from '@/lib/device';
import { useTheme, useLargeTap } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { useMotion } from '@/lib/motion';

import { TextField } from './Fields';
import { Icon } from './Icon';
import { T } from './Text';

const KNOB = 52;
const PAD = 4;
const SPRING = { damping: 20, stiffness: 260 };

/**
 * Slide to confirm a big action (delete, leave, change privacy). Hard to do by
 * accident, satisfying to do on purpose. Screen readers get it as a button, and
 * a plain button under it does the same for a keyboard, a mouse, or a hand that
 * cannot drag: it is already the second step, in a sheet that asked first.
 *
 * `confirmWord`: for what cannot be undone and can be reached without the PIN (erasing from the
 * lock screen) or deletes an account, the word must be typed first. Until then neither the
 * slider nor the plain button does anything (re-test N4, N47). Typing works for everyone.
 */
export function SlideToConfirm({ label, onConfirm, tone = 'accent', testID, confirmWord }: { label: string; onConfirm: () => void; tone?: 'accent' | 'sindoor'; testID?: string; confirmWord?: string }) {
  const tap = useLargeTap();
  const { palette } = useTheme();
  const [width, setWidth] = useState(0);
  const [typed, setTyped] = useState('');
  const x = useSharedValue(0);
  const motion = useMotion();
  const max = Math.max(0, width - KNOB - PAD * 2);
  const color = palette[tone];
  const armed = !confirmWord || typed.trim().toUpperCase() === confirmWord.toUpperCase();

  const confirm = () => {
    if (!armed) return;
    haptic.success();
    onConfirm();
  };

  const pan = usePanGesture({
    onUpdate: (e) => {
      'worklet';
      if (!armed) return;
      x.set(Math.min(max, Math.max(0, e.translationX)));
    },
    onDeactivate: () => {
      'worklet';
      if (armed && max > 0 && x.get() > max * 0.85) {
        x.set(motion ? withSpring(max, SPRING) : max);
        scheduleOnRN(confirm);
      } else {
        x.set(motion ? withSpring(0, SPRING) : 0);
      }
    },
  });

  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const labelStyle = useAnimatedStyle(() => ({ opacity: max > 0 ? interpolate(x.get(), [0, max * 0.6], [1, 0]) : 1 }));
  const fillStyle = useAnimatedStyle(() => ({ width: x.get() + KNOB + PAD }));

  const plain = label.replace(/^slide to /i, '');
  const tapLabel = `${plain[0].toUpperCase()}${plain.slice(1)} without sliding`;

  return (
    <View style={styles.wrap}>
      {confirmWord ? (
        <TextField
          label={`Type ${confirmWord} to confirm`}
          value={typed}
          onChangeText={setTyped}
          privateText
          helper={armed ? undefined : `Type the word ${confirmWord}, then slide.`}
          testID={testID ? `${testID}-word` : undefined}
        />
      ) : null}
      <View
        testID={testID}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={armed ? 'Slide right to confirm, or double-tap' : `Type ${confirmWord} above first`}
        accessibilityState={{ disabled: !armed }}
        accessibilityActions={[{ name: 'activate' }]}
        onAccessibilityAction={(e) => e.nativeEvent.actionName === 'activate' && confirm()}
        style={[styles.track, { backgroundColor: palette.surfaceAlt, borderColor: palette.line }, armed ? null : styles.off]}
      >
        <Animated.View style={[styles.fill, { backgroundColor: tone === 'accent' ? palette.accentSoft : palette.sindoorSoft }, fillStyle]} />
        <Animated.View style={[styles.labelWrap, labelStyle]} pointerEvents="none">
          <T variant="bodyStrong" color="ink2">{label}</T>
        </Animated.View>
        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.knob, { backgroundColor: color }, knobStyle]}>
            <Icon name="ChevronRight" size={26} color={tone === 'accent' ? 'onAccent' : 'surface'} strokeWidth={2.4} />
          </Animated.View>
        </GestureDetector>
      </View>
      <Pressable
        onPress={confirm}
        disabled={!armed}
        accessibilityRole="button"
        accessibilityLabel={tapLabel}
        accessibilityState={{ disabled: !armed }}
        hitSlop={8}
        style={[styles.tap, tap, armed ? null : styles.off]}
        testID={testID ? `${testID}-tap` : undefined}
      >
        <T variant="smallStrong" color={tone === 'accent' ? 'accent' : 'sindoor'} align="center">{tapLabel}</T>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  tap: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  track: { height: KNOB + PAD * 2, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: radius.pill },
  labelWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingLeft: KNOB },
  knob: { position: 'absolute', left: PAD, width: KNOB, height: KNOB, borderRadius: KNOB / 2, alignItems: 'center', justifyContent: 'center' },
});
