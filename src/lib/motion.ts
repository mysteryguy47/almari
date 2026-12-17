/**
 * Layout animations (a fade as a screen, row or sheet appears) run only when the device allows motion.
 *
 * With Android's "Remove animations" (or reduced motion on iOS and in the browser), Reanimated runs
 * an entering animation in a single frame from its starting values. On a cold start that frame
 * could be lost, and the welcome screen stayed at opacity 0: blank (re-test N3). With reduced
 * motion no layout animation is given at all, so there is no starting value to be left at.
 */
import { useReducedMotion } from 'react-native-reanimated';

/** True when layout animations may run. Read once, at start, as Reanimated itself does. */
export function useMotion(): boolean {
  return !useReducedMotion();
}
