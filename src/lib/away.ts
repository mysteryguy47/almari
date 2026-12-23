/**
 * How long Almari was away (another app or tab in front, the screen off), told each time it is back.
 *
 * On Android the phone itself notes both moments (modules/almari-clock). It used to be worked out here from
 * React Native's AppState and the phone's date and time, and Almari opened without its PIN after the clock
 * was set back, after Android had thrown the page away meanwhile (nothing here heard of the return), and
 * now and then on a phone too busy to say at once that Almari was left (23 December 2026).
 * The phone also keeps Almari blank from the moment it is out of sight. Its first picture on a return was the
 * old page, or the sheet that was open, before the PIN screen came. After a short time away it shows Almari
 * by itself; after a long one it waits until what is to be seen now is drawn.
 * A browser says so the moment it happens, and a page it threw away asks for the PIN when it loads again.
 */
import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';

import type { Moment } from './moment';
import { moment, msSince } from './steady-clock';

declare class AlmariClock extends NativeModule<{ onBack: () => void }> {
  takeAway(): number;
  hideAfter(ms: number | null): void;
  show(): void;
}

const native = requireOptionalNativeModule<AlmariClock>('AlmariClock');

/** How many pages listen: Android may be building a new one while the old one goes. */
let listening = 0;

/** The longest time away that nobody was told of yet, in milliseconds; 0 when there was none. */
export function timeAway(): number {
  return native?.takeAway() ?? 0;
}

/**
 * Calls `told` with the milliseconds each time Almari is back. A time away that ended before anyone
 * listened (the page was not there) is told at once. Returns how to stop.
 * On Android, back after more than `hideAfterMs`, nothing of Almari is seen before `told` has done its work
 * and the page is drawn with it.
 */
export function onBack(told: (awayMs: number) => void, hideAfterMs: number): () => void {
  if (!native) return watchAppState(told);
  const tell = () => {
    try {
      const ms = timeAway();
      if (ms > 0) told(ms);
    } finally {
      // After React has handed the new page over.
      requestAnimationFrame(() => native.show());
    }
  };
  const sub = native.addListener('onBack', tell);
  listening += 1;
  native.hideAfter(hideAfterMs);
  tell();
  return () => {
    listening -= 1;
    if (!listening) native.hideAfter(null);
    sub.remove();
  };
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
