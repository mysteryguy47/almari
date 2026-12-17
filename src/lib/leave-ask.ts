/**
 * How a form with unsaved changes asks "Discard your changes?" (components/LeaveGuard), for the one
 * way of going back that the guard cannot tell from the app's own moves: the back arrow with nothing
 * to go back to (a form opened from a link, or after a reload on the web) goes Home by replacing the
 * page. The arrow asks through here first.
 */
type Ask = (go: () => void) => void;

// Forms with unsaved changes, newest last. With nothing to go back to there is only one on screen.
const askers: Ask[] = [];

/** Called by a form while it has unsaved changes; returns how to take it away again. */
export function setLeaveAsker(ask: Ask): () => void {
  askers.push(ask);
  return () => {
    const i = askers.lastIndexOf(ask);
    if (i >= 0) askers.splice(i, 1);
  };
}

/** Asks before `go` when a form has unsaved changes, and returns true; false when nothing needed asking. */
export function askBeforeLeaving(go: () => void): boolean {
  const ask = askers.at(-1);
  if (!ask) return false;
  ask(go);
  return true;
}
