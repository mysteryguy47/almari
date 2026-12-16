import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Check } from '@/domain/validation';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';
import { T } from './Text';

/**
 * Save stops when something entered looks wrong (an Aadhaar number starting
 * with 1, a card number that fails its check digit) and asks first: such a
 * number is usually a typo, and a wrong one saved is worse than none. The
 * person can still save it, since a check can be wrong too.
 */
export function useSaveAnyway() {
  const [problems, setProblems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [go, setGo] = useState<() => void>(() => () => undefined);

  /** Runs `save` at once when every check is fine; otherwise asks. Entries are [what it is, its check]. */
  const confirm = (entries: [label: string, check: Check][], save: () => void) => {
    const doubts = entries.filter(([, c]) => c.level === 'warn' && c.message).map(([label, c]) => `${label}: ${c.message}`);
    if (!doubts.length) return save();
    setProblems(doubts);
    setGo(() => save);
    setOpen(true);
  };

  const sheet = (
    <Sheet
      visible={open}
      onClose={() => setOpen(false)}
      title={problems.length > 1 ? 'These may be mistyped' : 'This may be mistyped'}
      subtitle="Look again before saving. A wrong number saved is easy to trust later."
      testID="save-anyway"
    >
      <View style={styles.list}>
        {problems.map((p) => (
          <T key={p} variant="body" color="sindoor">{p}</T>
        ))}
      </View>
      <View style={styles.buttons}>
        <Button label="Check it" onPress={() => setOpen(false)} testID="save-anyway-check" />
        <Button
          label="Save anyway"
          variant="secondary"
          onPress={() => {
            setOpen(false);
            go();
          }}
          testID="save-anyway-save"
        />
      </View>
    </Sheet>
  );

  return { confirm, sheet };
}

const styles = StyleSheet.create({
  list: { gap: space.xs, marginBottom: space.lg },
  buttons: { gap: space.sm },
});
