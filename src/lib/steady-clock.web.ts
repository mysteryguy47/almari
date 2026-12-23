/**
 * The web's steady clock for the PIN wait (re-test N10): performance.now(), which changing the
 * computer's date and time does not move. It belongs to one page: a wait saved by another page
 * (a reload, another tab) counts on from when this page reads it.
 */
import { sinceWall, type Moment } from './moment';

export interface ClockReading {
  clock: string;
  now: number;
}

const page = `page:${typeof performance !== 'undefined' ? performance.timeOrigin : 0}:${Math.random().toString(36).slice(2)}`;

export function steadyNow(): ClockReading {
  return { clock: page, now: performance.now() };
}

/** Now, to measure from in this page. */
export function moment(): Moment {
  return { steady: performance.now(), wall: Date.now() };
}

/**
 * Milliseconds since then: the longer of what the two clocks say. Most browsers stop the steady one
 * while the computer sleeps; the ordinary one goes on, but can be changed by hand.
 */
export function msSince(then: Moment): number {
  return Math.max(performance.now() - then.steady, sinceWall(then));
}
