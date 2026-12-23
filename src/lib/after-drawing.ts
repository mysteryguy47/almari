import { useEffect, useRef, useState } from 'react';
import { Platform, TextInput } from 'react-native';

/**
 * React Native hands over all waiting letters and touches in one go, and draws again only after them. Whatever works
 * with what was last drawn then misses what came just before it: while the phone was busy, a title typed and saved in
 * one breath was kept without its last letters (23 Dec 2026). A browser draws after every key and click.
 *
 * On Android the last letter can also come in behind the tap that followed it: the keyboard is an app of its own, and
 * a touch goes past it. And a letter that comes between the finger going down and up is drawn after what the tap
 * changes. So a tap waits a moment while a text box is in use. Nobody notices it, and no letter is left behind.
 */

/** How long after a tap a letter typed before it can still come in. */
export const LETTERS_LAND_MS = 120;

function afterLetters(ask: () => void): void {
  // Out of the tap itself in any case: what a tap changes at once is drawn before the letters around it.
  if (!TextInput.State?.currentlyFocusedInput?.()) return void Promise.resolve().then(ask);
  // In two steps: a timer comes from the same thread as the letters, so each step lets the waiting ones through.
  setTimeout(() => setTimeout(ask, LETTERS_LAND_MS / 2), LETTERS_LAND_MS / 2);
}

/**
 * A press is carried out inside React's own work here. An error in it would make React take the whole page down,
 * and would not pass where a press's errors are looked at (lib/navigation-guard): so it is sent there.
 */
function carryOut(run: (() => void) | undefined): void {
  const errors = (globalThis as { ErrorUtils?: { reportFatalError(error: unknown): void } }).ErrorUtils;
  if (!errors) return run?.();
  try {
    run?.();
  } catch (error) {
    errors.reportFatalError(error);
  }
}

/**
 * Carries out a press with the drawing that comes after it, so it knows everything typed or picked before it.
 * `name` is what the button says. If it has become another one by then ("Make one PDF" into "Share the PDF"), the
 * press still means the one that was tapped. `run` is undefined while the button is greyed out: then nothing happens.
 */
export function useAfterDrawing(run: (() => void) | undefined, name = ''): () => void {
  const [asked, setAsked] = useState<{ run: typeof run; name: string }>();
  const done = useRef<typeof asked>(undefined);
  useEffect(() => {
    if (!asked || done.current === asked) return;
    done.current = asked;
    carryOut(asked.name === name ? run : asked.run);
  });
  // In a browser, sharing and choosing a file work only from within the click itself.
  return Platform.OS === 'web' ? () => run?.() : () => afterLetters(() => setAsked({ run, name }));
}

/**
 * For a control that works out its next value from the one it has, like people ticked one after the other. Of two
 * changes that come together, the second builds on the first, not on what was last drawn: both count.
 */
export function useChange<V>(value: V, onChange: (value: V) => void): (next: (now: V) => V) => void {
  const now = useRef(value);
  useEffect(() => {
    now.current = value;
  });
  return (next) => {
    now.current = next(now.current);
    onChange(now.current);
  };
}
