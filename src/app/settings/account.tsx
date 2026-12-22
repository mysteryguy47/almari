import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { useShallow } from 'zustand/react/shallow';

import { Button } from '@/components/Button';
import { Card, Screen } from '@/components/Layout';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { T } from '@/components/Text';
import { backupFamilies } from '@/lib/backup';
import { ensureReauth } from '@/lib/reauth';
import { useApp } from '@/store/app-store';
import { useAccount } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { deleteAccount } from '@/sync/actions';
import { space } from '@/theme/tokens';

/** Account deletion inside the app, as Google Play requires (a web page does the same for people without the app). */
export default function DeleteAccount() {
  const account = useAccount();
  // Deleting the account clears this device, as signing out does, and that is the only place these are (22 Dec 2026).
  const localOnly = useApp(useShallow((s) => backupFamilies(s.families).map((f) => f.name)));
  const unopened = useApp((s) => Object.keys(s.cloud?.memberships ?? {}).some((id) => !Object.keys(s.cloud?.familyKeys[id] ?? {}).length));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!account) return <Redirect href="/" />;
  const many = localOnly.length > 1;
  return (
    <Screen title="Delete account" testID="delete-account">
      <Card style={styles.card}>
        <T variant="bodyStrong">What happens</T>
        <T variant="body" color="ink2">• You leave every family you are in{account.familyIds.length ? ` (${account.familyIds.length})` : ''}.</T>
        <T variant="body" color="ink2">• Your own personal papers, passwords and cards are deleted.</T>
        <T variant="body" color="ink2">• The family’s common papers stay with the family.</T>
        <T variant="body" color="ink2">• A family with no one else signed in is deleted completely, files and all.</T>
        {unopened ? (
          <T variant="body" color="ink2" testID="delete-unopened">
            • One of your families has not opened on this device yet. If others are in it, the papers you shared there stay with them. To delete those too, wait until it opens here.
          </T>
        ) : null}
        <T variant="body" color="ink2">• Your sign-in, keys and devices are removed from our server.</T>
        <T variant="body" color="ink2">• Your papers leave your other phones and browsers too, the next time Almari opens there with internet.</T>
        {localOnly.length ? (
          <T variant="bodyStrong" color="sindoor" testID="delete-local">
            • {localOnly.join(', ')} {many ? 'are' : 'is'} kept on this phone only. Deleting your account deletes {many ? 'them' : 'it'} too, for good. To keep {many ? 'them' : 'it'}, save a backup file first.
          </T>
        ) : null}
        <T variant="body" color="ink2">• This cannot be undone.</T>
        {localOnly.length ? <Button label="Save a backup file" icon="Download" variant="secondary" onPress={() => router.push('/settings/backup')} testID="delete-backup" /> : null}
      </Card>
      <T variant="small" color="ink2" style={styles.note}>Need any paper? Share or save it first: after this, nobody can recover it.</T>
      {error ? <T variant="smallStrong" color="sindoor" style={styles.note}>{error}</T> : null}
      {busy ? (
        <ActivityIndicator />
      ) : (
        <SlideToConfirm
          label="Slide to delete everything"
          tone="sindoor"
          testID="slide-delete-account"
          confirmWord="DELETE"
          onConfirm={async () => {
            // The PIN (or fingerprint) again, even just after unlocking (re-test N47).
            if (!(await ensureReauth('Deleting your account cannot be undone.', { fresh: true }))) return;
            setBusy(true);
            const result = await deleteAccount();
            setBusy(false);
            if (!result.ok) return setError(result.error);
            toast('Your account was deleted');
            router.replace('/welcome');
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, marginBottom: space.lg },
  note: { marginBottom: space.xl },
});
