/**
 * Twelve recovery words for families kept on this phone only (no account):
 * written on paper, they let the owner choose a new app PIN. Only a hash of
 * them is kept, so Almari cannot show them again; new ones can be made.
 */
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { newRecoveryWords } from '@/lib/crypto';
import { useApp } from '@/store/app-store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

import { Button } from './Button';
import { T } from './Text';

export function RecoveryWords({ onDone, onSkip }: { onDone: () => void; onSkip?: () => void }) {
  const { palette } = useTheme();
  const setRecoveryWords = useApp((s) => s.setRecoveryWords);
  const [words] = useState(() => newRecoveryWords(Crypto.getRandomBytes(16)));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await setRecoveryWords(words.join(' '));
    setBusy(false);
    onDone();
  };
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
      <T variant="small" color="ink3">Almari keeps no copy of these words, and nobody at Almari can see them.</T>
      <Button label="I have written them down" onPress={save} loading={busy} testID="recovery-saved" />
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
