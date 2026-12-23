import { useIsFocused } from 'expo-router';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useAppLockShowing } from '@/store/hooks';
import { useTheme } from '@/theme/ThemeProvider';
import { MAX_WIDTH, radius, space } from '@/theme/tokens';

import { T } from './Text';

const SPRING = { damping: 22, stiffness: 240, mass: 0.8 };
const OFFSCREEN = 900;

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  testID?: string;
}

/**
 * A bottom sheet that follows the finger: drag the handle down, or tap outside, to close.
 *
 * Android draws it in a window of its own, in front of everything. So an open sheet is not drawn:
 * - while Almari is locked. A Share sheet left open could be used without the PIN (23 December 2026);
 * - while another page is in front of its own. Drawn again after the PIN, a sheet left open stood before the
 *   reminder or the invite just tapped (23 December 2026).
 * It is there again afterwards, but what is inside starts anew: what someone types is kept outside the sheet.
 */
export function Sheet({ visible, onClose, title, subtitle, children, testID }: SheetProps) {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const locked = useAppLockShowing();
  const inFront = useIsFocused();
  const [mounted, setMounted] = useState(visible);
  const [covered, setCovered] = useState(false);
  // Mount as soon as it should show (derived state, set during render, not in an effect).
  if (visible && !mounted) setMounted(true);
  // A page came in front of the open sheet. One that is closing already, as its own button opened that page, slides away as ever.
  if (visible && !inFront && !covered) setCovered(true);
  if (inFront && covered) setCovered(false);
  // Closed where nobody sees it: nothing is left to slide away.
  if (!visible && covered && mounted) setMounted(false);
  const drawn = mounted && !locked && !covered;
  const translateY = useSharedValue(OFFSCREEN);
  const backdrop = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      translateY.set(withSpring(0, SPRING));
      backdrop.set(withTiming(1, { duration: 200 }));
    } else {
      backdrop.set(withTiming(0, { duration: 180 }));
      translateY.set(
        withTiming(OFFSCREEN, { duration: 220 }, (finished) => {
          if (finished) scheduleOnRN(setMounted, false);
        }),
      );
    }
  }, [visible, translateY, backdrop]);

  const pan = usePanGesture({
    onUpdate: (e) => {
      'worklet';
      translateY.set(Math.max(0, e.translationY));
    },
    onDeactivate: (e) => {
      'worklet';
      if (e.translationY > 110 || e.velocityY > 900) scheduleOnRN(onClose);
      else translateY.set(withSpring(0, SPRING));
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.get() }] }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: backdrop.get() }));

  // Android Back with the keyboard up closes the keyboard, not the sheet (which threw away what was typed).
  const back = () => {
    if (Keyboard.isVisible()) return Keyboard.dismiss();
    onClose();
  };

  // The web Modal is a dialog with no name: point it at the sheet's title, so a screen reader says what opened.
  // The Modal's content attaches a frame or two after this effect, so it looks again until it finds it.
  const titleId = `sheet-title-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  useEffect(() => {
    if (Platform.OS !== 'web' || !drawn || !title) return;
    let frame = 0;
    let tries = 0;
    const look = () => {
      const dialog = document.getElementById(titleId)?.closest('[role="dialog"]');
      if (dialog) dialog.setAttribute('aria-labelledby', titleId);
      else if (tries++ < 30) frame = requestAnimationFrame(look);
    };
    look();
    return () => cancelAnimationFrame(frame);
  }, [drawn, title, titleId]);

  if (!drawn) return null;
  return (
    <Modal transparent visible animationType="none" onRequestClose={back} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: palette.overlay }, backdropStyle]}>
          <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        </Animated.View>
        {/* Edge to edge, Android no longer shrinks the window for the keyboard: the sheet lifts itself, so Save stays in reach. */}
        <KeyboardAvoidingView style={styles.anchor} behavior="padding" pointerEvents="box-none">
          <Animated.View
            testID={testID}
            accessibilityViewIsModal
            style={[styles.sheet, { backgroundColor: palette.bg, paddingBottom: insets.bottom + space.lg }, sheetStyle]}
          >
            <GestureDetector gesture={pan}>
              <View style={styles.grab}>
                <View style={[styles.handle, { backgroundColor: palette.line }]} />
                {title ? <T variant="title" align="center" nativeID={titleId}>{title}</T> : null}
                {subtitle ? <T variant="body" color="ink2" align="center">{subtitle}</T> : null}
              </View>
            </GestureDetector>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" bounces={false}>
              {children}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  anchor: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { width: '100%', maxWidth: MAX_WIDTH + 40, maxHeight: '88%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  grab: { alignItems: 'center', paddingTop: space.sm, paddingBottom: space.md, paddingHorizontal: space.xl, gap: 2 },
  handle: { width: 44, height: 5, borderRadius: 3, marginBottom: space.md },
  content: { paddingHorizontal: space.xl, paddingBottom: space.sm },
});
