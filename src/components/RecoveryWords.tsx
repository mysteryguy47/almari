/**
 * Twelve recovery words for families kept on this phone only (no account):
 * written on paper, they let the owner choose a new app PIN. Only a hash of
 * them is kept, so Almari cannot show them again; new ones can be made.
 *
 * "I have written them down" is checked (re-test N24): two of the words, picked
 * at random, are asked back from the paper before the words are kept. Until then
 * nothing is saved, and Home keeps reminding (SafetyCards).
 */
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { newRecoveryWords } from '@/lib/crypto';
import { useApp } from '@/store/app-store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { TextField } from './Fields';
import { T } from './Text';

/** Two different word positions (0-based), in order. */
function twoPositions(count: number): [number, number] {
  const [a, b] = Crypto.getRandomBytes(2);
  const first = a % count;
  const second = (first + 1 + (b % (count - 1))) % count;
  return first < second ? [first, second] : [second, first];
}

const same = (typed: string, word: string) => typed.trim().toLowerCase() === word;

export function RecoveryWords({ onDone, onSkip }: { onDone: () => void; onSkip?: () => void }) {
  const { palette } = useTheme();
  const setRecoveryWords = useApp((s) => s.setRecoveryWords);
  const [words] = useState(() => newRecoveryWords(Crypto.getRandomBytes(16)));
  const [asked] = useState(() => twoPositions(12));
  const [checking, setChecking] = useState(false);
  const [answers, setAnswers] = useState<[string, string]>(['', '']);
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const check = async () => {
    if (!asked.every((n, i) => same(answers[i], words[n]))) {
      setMessage(`That is not what your paper should say for word ${asked[0] + 1} and word ${asked[1] + 1}. Look again, or see the words once more.`);
      return;
    }
    setBusy(true);
    await setRecoveryWords(words.join(' '));
    setBusy(false);
    onDone();
  };

  if (checking) {
    return (
      <View style={styles.wrap} testID="recovery-check-card">
        <T variant="body" color="ink2">Now check your paper. Type word {asked[0] + 1} and word {asked[1] + 1}, as you wrote them.</T>
        {asked.map((n, i) => (
          <TextField
            key={n}
            label={`Word ${n + 1}`}
            value={answers[i]}
            onChangeText={(v) => setAnswers((a) => (i === 0 ? [v, a[1]] : [a[0], v]))}
            privateText
            testID={`recovery-check-${n + 1}`}
          />
        ))}
        {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite">{message}</T> : null}
        <Button label="Check" onPress={check} loading={busy} disabled={!answers[0].trim() || !answers[1].trim()} testID="recovery-check" />
        <Button
          label="See the words again"
          variant="secondary"
          onPress={() => {
            setMessage(undefined);
            setChecking(false);
          }}
          testID="recovery-show-again"
        />
      </View>
    );
  }

  return (
    <View style={styles.wrap} testID="recovery-words-card">
      <T variant="body" color="ink2">
        Write these 12 words on paper, in order, and keep it with your important papers. If you ever forget the PIN, they let you choose a new one. Without them, a forgotten PIN means erasing this phone’s Almari.
      </T>
      <View style={[styles.grid, { borderColor: palette.line, backgroundColor: palette.surface }]} accessibilityLabel={`Recovery words: ${words.join(', ')}`}>
        {words.map((word, i) => (
          <View key={i} style={styles.cell}>
            <T variant="small" color="ink3" style={styles.n}>{i + 1}</T>
            <T variant="bodyStrong" testID={`recovery-word-${i + 1}`}>{word}</T>
          </View>
        ))}
      </View>
      <T variant="small" color="ink3">Almari keeps no copy of these words, and nobody at Almari can see them. Next, two of them are asked back from your paper.</T>
      <Button
        label="I have written them down"
        onPress={() => {
          setAnswers(['', '']);
          setChecking(true);
        }}
        testID="recovery-saved"
      />
      {onSkip ? <Button label="Do this later" variant="ghost" onPress={onSkip} testID="recovery-later" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space.md },
  cell: { width: '50%', flexDirection: 'row', alignItems: 'baseline', gap: space.sm, paddingVertical: space.xs },
  n: { width: 22, textAlign: 'right' },
});
