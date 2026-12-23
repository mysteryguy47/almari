/**
 * A clock that changing the phone's date and time does not move: for the PIN wait (re-test N10), for
 * how long Almari was away before it asks for the PIN again (away.ts), and for the two minutes after
 * a PIN in which it is not asked again (reauth.ts).
 * On Android: the time since the phone started, counting sleep (SystemClock.elapsedRealtime, from
 * modules/almari-clock). It starts again from zero when the phone restarts.
 */
import { requireOptionalNativeModule } from 'expo';

import { sinceWall, type Moment } from './moment';

export interface ClockReading {
  /** Which clock: 'boot' (Android), 'page:…' (one web page), or 'wall' (no steady clock here). */
  clock: string;
  now: number;
}

const native = requireOptionalNativeModule<{ elapsedRealtime(): number }>('AlmariClock');

export function steadyNow(): ClockReading {
  if (native) return { clock: 'boot', now: native.elapsedRealtime() };
  // Without the module (tests): the ordinary clock.
  return { clock: 'wall', now: Date.now() };
}

/** Now, to measure from (while Almari runs: it is not for saving). */
export function moment(): Moment {
  return { steady: steadyNow().now, wall: Date.now() };
}

/** Milliseconds since then. */
export function msSince(then: Moment): number {
  return native ? native.elapsedRealtime() - then.steady : sinceWall(then);
}
