import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { TextField } from '@/components/Fields';
import { Card, Screen } from '@/components/Layout';
import { T } from '@/components/Text';
import { READ_PROBLEM, readBackup, restoreFiles } from '@/lib/backup';
import { normaliseKitWords, validRecoveryWords } from '@/lib/crypto';
import { forgetCopies } from '@/lib/paper-cache';
import { useApp } from '@/store/app-store';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

const when = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Puts families kept on a device only back from a backup file, with their 12 recovery words. */
export default function Restore() {
  const [file, setFile] = useState<{ name: string; text: string }>();
  const [words, setWords] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setMessage(undefined);
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset) return;
    let text: string;
    try {
      // The web hands over the File; a phone a copy in the app's cache, read and then removed.
      text = asset.file ? await asset.file.text() : await new File(asset.uri).text();
    } catch {
      return setMessage('Could not read that file. Choose the backup file again.');
    } finally {
      if (!asset.file) forgetCopies([asset.uri]);
    }
    // Words not typed yet: this only checks that it is a backup file.
    const check = await readBackup(text, '');
    if (!check.ok && check.reason !== 'words') return setMessage(READ_PROBLEM[check.reason]);
    setFile({ name: asset.name, text });
  };

  const open = async () => {
    if (!file) return;
    const typed = normaliseKitWords(words);
    if (typed.length !== 12) return setMessage(`Type all 12 words, in order. You typed ${typed.length}.`);
    if (!validRecoveryWords(typed)) return setMessage('One of these words is misspelt or in the wrong place. Check them against your paper.');
    setBusy(true);
    setMessage(undefined);
    try {
      const read = await readBackup(file.text, typed.join(' '));
      if (!read.ok) return setMessage(READ_PROBLEM[read.reason]);
      const state = useApp.getState();
      const have = state.families;
      const fresh = read.families.filter((f) => !have[f.id]);
      if (!fresh.length) return setMessage('These families are already on this device.');
      await restoreFiles(read.files);
      const added = state.restoreLocalFamilies(read.families);
      if (!added.ok) return setMessage(added.error);
      // The same words keep working here: for the PIN, and for the next backup.
      if (!state.device.recoveryHash) await state.setRecoveryWords(typed.join(' '));
      toast(`Restored from the backup of ${when(read.createdAt)}`, { tone: 'success' });
      router.replace(useApp.getState().device.pinHash ? '/' : '/start/pin');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Restore from a backup file" testID="restore">
      <T variant="body" color="ink2" style={styles.lead}>
        For families that were kept on one device only. You need the backup file and the 12 recovery words it was saved with.
      </T>
      <Card style={styles.card}>
        {file ? (
          <>
            <T variant="bodyStrong" testID="restore-file">{file.name}</T>
            <TextField label="12 recovery words" value={words} onChangeText={setWords} multiline privateText testID="restore-words" />
            <Button label="Open the backup" loading={busy} onPress={open} testID="restore-open" />
            <Button label="Choose another file" variant="ghost" onPress={pick} testID="restore-pick-again" />
          </>
        ) : (
          <Button label="Choose the backup file" icon="Folder" onPress={pick} testID="restore-pick" />
        )}
        {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite" testID="restore-message">{message}</T> : null}
      </Card>
      <View style={styles.after}>
        <T variant="small" color="ink2">Nothing on this device changes until the backup opens.</T>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  card: { gap: space.md },
  after: { marginTop: space.lg },
});
