import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { useShallow } from 'zustand/react/shallow';

import { Button } from '@/components/Button';
import { Card, Screen, Section } from '@/components/Layout';
import { RecoveryWords } from '@/components/RecoveryWords';
import { T } from '@/components/Text';
import { backupFamilies, backupFileName, makeBackup } from '@/lib/backup';
import { ensureReauth } from '@/lib/reauth';
import { useStorageSafety } from '@/lib/storage-safety';
import { useApp } from '@/store/app-store';
import { shareBytes } from '@/store/files';
import { toast } from '@/store/ui-store';
import { utf8 } from '@/lib/crypto';
import { space } from '@/theme/tokens';

const when = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * A backup file of the families kept on this device only, locked with the recovery words: on the
 * web, and on Android too (re-test N11: a lost phone meant lost papers).
 */
export default function BackupSettings() {
  const names = useApp(useShallow((s) => backupFamilies(s.families).map((f) => f.name)));
  const backupKey = useApp((s) => s.device.backupKey);
  const hadWords = useApp((s) => !!s.device.recoveryHash);
  const lastBackupAt = useApp((s) => s.device.lastBackupAt);
  const persisted = useStorageSafety((s) => s.persisted);
  const [makingWords, setMakingWords] = useState(false);
  const [busy, setBusy] = useState(false);
  // Android: the share sheet does not say whether the file was saved, so the person says it (with what it missed).
  const [asking, setAsking] = useState<{ missing: number }>();
  if (!names.length) return <Redirect href="/settings" />;

  const saved = (missing: number) => {
    useApp.getState().markBackedUp(Date.now());
    setAsking(undefined);
    toast(missing ? `Backup saved. ${missing} photo${missing === 1 ? ' was' : 's were'} not on this device and could not be included.` : 'Backup saved', { tone: missing ? 'warn' : 'success' });
  };

  const save = async () => {
    if (!(await ensureReauth('Save a backup file'))) return;
    setBusy(true);
    try {
      const state = useApp.getState();
      const { text, missing } = await makeBackup(backupFamilies(state.families), state.device.backupKey!);
      const shared = await shareBytes(utf8(text), backupFileName(), 'application/octet-stream');
      if (shared) {
        if (Platform.OS === 'web') saved(missing);
        else setAsking({ missing });
      }
    } catch (e) {
      console.warn('Backup failed', e);
      toast('Could not make the backup file. Try again.', { tone: 'warn' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Backup file" subtitle={names.join(', ')} testID="settings-backup-file">
      <T variant="body" color="ink2" style={styles.lead}>
        {names.length === 1 ? `${names[0]} is` : 'These families are'} kept on this device only. A backup file is a second copy, papers and photos included, that you keep somewhere else: {Platform.OS === 'web' ? 'Files, a drive, or an email to yourself' : 'Google Drive, a computer, or an email to yourself. If this phone is lost or reset, the file brings them back'}.
      </T>
      {persisted === false ? (
        <T variant="small" color="sindoor" style={styles.lead}>This browser has not promised to keep Almari&apos;s data, so a backup matters here.</T>
      ) : null}
      {backupKey && !makingWords ? (
        <Section title="Save">
          <Card style={styles.card}>
            <T variant="body">The file is locked with your 12 recovery words. It opens only with them, so keep the words on paper, apart from the file.</T>
            <T variant="small" color="ink2" testID="last-backup">{lastBackupAt ? `Last saved ${when(lastBackupAt)}` : 'No backup saved yet'}</T>
            {asking ? (
              <>
                <T variant="bodyStrong">Did the file get saved somewhere other than this phone?</T>
                <Button label="Yes, it is saved" icon="Check" onPress={() => saved(asking.missing)} testID="backup-confirm-saved" />
                <Button label="No, try again" variant="secondary" loading={busy} onPress={save} testID="backup-try-again" />
              </>
            ) : (
              <Button label="Save a backup file" icon="Download" loading={busy} onPress={save} testID="save-backup" />
            )}
          </Card>
          <T variant="small" color="ink2" style={styles.after}>
            To restore: on a {Platform.OS === 'web' ? 'device' : 'phone'} without Almari, open Almari, tap Restore from a backup file, choose the file and type the 12 words.
          </T>
        </Section>
      ) : (
        <Section title="First, your recovery words">
          {makingWords ? (
            <RecoveryWords onDone={() => setMakingWords(false)} />
          ) : (
            <Card style={styles.card}>
              <T variant="body">
                {hadWords
                  ? 'Backup files are locked with recovery words. Make a new set to use for both: it replaces the words you wrote down before.'
                  : 'Backup files are locked with 12 recovery words that you write on paper. The same words let you choose a new PIN if you forget it.'}
              </T>
              <Button label="Make recovery words" icon="KeyRound" onPress={async () => (await ensureReauth('Make recovery words')) && setMakingWords(true)} testID="backup-make-words" />
            </Card>
          )}
        </Section>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  card: { gap: space.md },
  after: { marginTop: space.md },
});
