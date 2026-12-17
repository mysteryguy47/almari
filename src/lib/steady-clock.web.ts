/**
 * The web's steady clock for the PIN wait (re-test N10): performance.now(), which changing the
 * computer's date and time does not move. It belongs to one page: a wait saved by another page
 * (a reload, another tab) counts on from when this page reads it.
 */
export interface ClockReading {
  clock: string;
  now: number;
}

const page = `page:${typeof performance !== 'undefined' ? performance.timeOrigin : 0}:${Math.random().toString(36).slice(2)}`;

export function steadyNow(): ClockReading {
  return { clock: page, now: performance.now() };
}
