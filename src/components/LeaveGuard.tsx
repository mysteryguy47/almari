import { usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { setLeaveAsker } from '@/lib/leave-ask';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';

/**
 * Ways of leaving that the person chose by going back: the in-app back arrow and Android's back
 * (GO_BACK, POP…) and, on the web, the browser's back button (a RESET to the earlier page). Any
 * other move off the form (after a save, signing out, a redirect) is the app's and goes ahead.
 */
const GOING_BACK = new Set(['GO_BACK', 'POP', 'POP_TO', 'POP_TO_TOP', 'RESET']);

export interface LeaveWords {
  title: string;
  subtitle: string;
  stay: string;
  leave: string;
}

const FORM: LeaveWords = { title: 'Discard your changes?', subtitle: 'What you typed here is not saved yet.', stay: 'Keep editing', leave: 'Discard' };

/**
 * Going back from a form with unsaved changes asks first, "Discard your changes?" (re-test N27:
 * Back on a half-filled form threw the typing away). `values` are the form's fields: it counts as
 * changed when they differ from what they were when editing began. `editing` is false while a saved
 * item is only being viewed; each new round of editing starts from what is there then. On the web
 * the browser also asks before a reload or closing the tab. `already`: it opened with changes in it
 * (a form Android had closed, brought back with what was typed).
 *
 * Render `sheet` in the screen, and call `allow()` right before leaving on purpose (after a save or
 * delete that goes back), so that is not asked about. `words`: what it says, where it is not a form.
 */
export function useLeaveGuard(values: unknown, editing = true, words = FORM, already = false) {
  // Spaces alone, or a field typed in and cleared again, are no change.
  const json = JSON.stringify(values, (_, v: unknown) => (typeof v === 'string' ? v.trim() || undefined : v));
  const [start, setStart] = useState({ json, editing });
  // Derived state, set during render: editing began again, so compare with what is there now.
  if (start.editing !== editing) setStart({ json, editing });
  const [left, setLeft] = useState(false);
  const [asking, setAsking] = useState<{ go: () => void }>();
  const changed = editing && !left && (already || json !== start.json);

  const disable = usePreventRemove(changed, ({ data, repeat }) => {
    if (GOING_BACK.has(data.action.type)) return setAsking({ go: repeat });
    setLeft(true);
    repeat();
  });

  // The back arrow with nothing to go back to replaces the page with Home: it asks through here
  // (Layout's goBack), as the guard above cannot tell that from the app's own moves.
  const stopAsking = useRef<() => void>(undefined);
  useEffect(() => {
    if (!changed) return;
    const off = setLeaveAsker((go) =>
      setAsking({
        go: () => {
          stopAsking.current?.();
          disable();
          go();
        },
      }),
    );
    stopAsking.current = off;
    return () => {
      off();
      stopAsking.current = undefined;
    };
  }, [changed, disable]);

  const allow = () => {
    setLeft(true);
    // At once: a save calls allow() and goes back in the same moment.
    stopAsking.current?.();
    disable();
  };

  const sheet = (
    <Sheet visible={!!asking} onClose={() => setAsking(undefined)} title={words.title} subtitle={words.subtitle} testID="leave-sheet">
      <View style={styles.buttons}>
        <Button label={words.stay} onPress={() => setAsking(undefined)} testID="leave-keep" />
        <Button
          label={words.leave}
          variant="danger"
          onPress={() => {
            const go = asking?.go;
            setAsking(undefined);
            setLeft(true);
            go?.();
          }}
          testID="leave-discard"
        />
      </View>
    </Sheet>
  );

  return { allow, sheet, changed };
}

const styles = StyleSheet.create({
  buttons: { gap: space.sm },
});
