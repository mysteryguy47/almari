import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/**
 * React Native hands over all waiting letters and touches in one go, and draws again only after them. Whatever works
 * with what was last drawn then misses what came just before it: while the phone was busy, a title typed and saved in
 * one breath was kept without its last letters (23 Dec 2026). A browser draws after every key and click.
 */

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
    (asked.name === name ? run : asked.run)?.();
  });
  // In a browser, sharing and choosing a file work only from within the click itself.
  return Platform.OS === 'web' ? () => run?.() : () => setAsked({ run, name });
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
