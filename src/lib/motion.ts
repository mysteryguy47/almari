/**
 * Which animations may run on this device.
 *
 * Reanimated starts something that fades in at opacity 0, and only the animation makes it visible.
 * When its frames are lost, it stays invisible, for good. That happened twice:
 *
 * - With Android's "Remove animations" (or reduced motion on iOS and in the browser) the animation
 *   is a single frame from its starting values. On a cold start that frame could be lost, and the
 *   welcome screen stayed blank (re-test N3).
 * - On any Android phone: when React draws something anew just as a fade ends (a quick tap, news from
 *   the server), Reanimated 4.7 throws the fade's last frame away. Coming back to Almari after a minute,
 *   the PIN screen was there and took taps, but could not be seen: an empty page until Almari was closed
 *   (23 December 2026; builds up to 24, 4 of 24 returns with a quick tap, now and then without one).
 *
 * So on Android nothing fades in: there is no starting value to be left at.
 */
import { Platform } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/**
 * True when movement may run: springs, slides, the pill of the tabs. For values that Reanimated keeps
 * for a view that is there anyway, where a lost frame costs nothing. Read once, at start, as Reanimated
 * itself does.
 */
export function useMotion(): boolean {
  return !useReducedMotion();
}

/** True when things may fade in, fade out or glide to their place: every `entering`, `exiting` and `layout` asks this. */
export function useFades(): boolean {
  return useMotion() && Platform.OS !== 'android';
}
