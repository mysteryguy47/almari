/**
 * A clock that changing the phone's date and time does not move, for the PIN wait (re-test N10).
 * On Android: the time since the phone started, counting sleep (SystemClock.elapsedRealtime, from
 * modules/almari-clock). It starts again from zero when the phone restarts.
 */
import { requireOptionalNativeModule } from 'expo';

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
