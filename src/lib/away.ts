/**
 * How long Almari was away (another app or tab in front, the screen off), told each time it is back.
 *
 * On Android the phone itself notes both moments (modules/almari-clock). It used to be worked out here from
 * React Native's AppState and the phone's date and time, and Almari opened without its PIN after the clock
 * was set back, after Android had thrown the page away meanwhile (nothing here heard of the return), and
 * now and then on a phone too busy to say at once that Almari was left (23 December 2026).
 * A browser says so the moment it happens, and a page it threw away asks for the PIN when it loads again.
 */
import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';

import type { Moment } from './moment';
import { moment, msSince } from './steady-clock';

declare class AlmariClock extends NativeModule<{ onBack: () => void }> {
  takeAway(): number;
}

const native = requireOptionalNativeModule<AlmariClock>('AlmariClock');

/** The longest time away that nobody was told of yet, in milliseconds; 0 when there was none. */
export function timeAway(): number {
  return native?.takeAway() ?? 0;
}

/**
 * Calls `told` with the milliseconds each time Almari is back. A time away that ended before anyone
 * listened (the page was not there) is told at once. Returns how to stop.
 */
export function onBack(told: (awayMs: number) => void): () => void {
  if (!native) return watchAppState(told);
  const tell = () => {
    const ms = timeAway();
    if (ms > 0) told(ms);
  };
  const sub = native.addListener('onBack', tell);
  tell();
  return () => sub.remove();
}

function watchAppState(told: (awayMs: number) => void): () => void {
  let left: Moment | undefined;
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'background') left ??= moment();
    if (state !== 'active' || !left) return;
    const ms = msSince(left);
    left = undefined;
    told(ms);
  });
  return () => sub.remove();
}
