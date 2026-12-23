/** A moment to measure from, on a steady clock and on the ordinary one (the computer's or phone's date and time). */
export interface Moment {
  steady: number;
  wall: number;
}

/** A correction this small is the computer keeping time, not someone changing it. */
const CORRECTION_MS = 1000;

/** Milliseconds by the ordinary clock. Set back in between, it cannot tell, and what guards a secret takes that as long ago. */
export function sinceWall(then: Moment, wall = Date.now()): number {
  return wall < then.wall - CORRECTION_MS ? Infinity : Math.max(0, wall - then.wall);
}
