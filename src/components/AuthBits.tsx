/** Pieces the sign-in screens share. */
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { nextRoute, signInWithGoogle } from '@/sync/account';
import { cloudConfigured } from '@/sync/runtime';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Card } from './Layout';
import { T } from './Text';

/** `onSignedIn` replaces the usual "go where the app should open next" (the lock screen uses it). */
export function GoogleButton({ onSignedIn }: { onSignedIn?: () => void } = {}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        label="Continue with Google"
        variant="secondary"
        icon="Globe"
        loading={busy}
        testID="google"
        onPress={async () => {
          setBusy(true);
          setError(null);
          const result = await signInWithGoogle();
          if (result.status === 'redirecting') return; // the page is leaving for Google
          setBusy(false);
          if (result.status === 'signed-in') {
            if (onSignedIn) onSignedIn();
            else router.replace(nextRoute());
          } else if (result.status === 'error') setError(result.message);
        }}
      />
      {error ? <T variant="smallStrong" color="sindoor" style={styles.error}>{error}</T> : null}
    </>
  );
}

/** Shown instead of a form when this build has no server address (a developer setting). */
export function NotConnected() {
  if (cloudConfigured()) return null;
  return (
    <Card style={styles.card}>
      <T variant="bodyStrong">Not connected to the server</T>
      <T variant="small" color="ink2">This copy of Almari was built without its server address, so accounts cannot be used. The sample family still works.</T>
    </Card>
  );
}

const styles = StyleSheet.create({
  error: { marginTop: space.sm },
  card: { gap: space.sm, marginBottom: space.lg },
});
