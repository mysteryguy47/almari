/**
 * Where links from emails and from Google land: finishes the sign-in, then
 * moves on, or explains plainly what went wrong.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { checkNewPassword } from '@/domain/validation';
import { activePinReset, useApp } from '@/store/app-store';
import { afterSignIn, finishRedirect, nextRoute, setNewPassword } from '@/sync/account';
import { supabase } from '@/sync/runtime';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { TextField } from './Fields';
import { Card, Screen } from './Layout';
import { useAppLockShowing } from './Security';
import { T } from './Text';

type Phase =
  | { kind: 'working' }
  | { kind: 'error'; message: string; confirmed?: boolean }
  | { kind: 'new-password' }
  /** A link that anyone could have made for their own account: say whose it is before going on. */
  | { kind: 'confirm'; email: string; recovery: boolean };

export function AuthLanding({ reset = false }: { reset?: boolean }) {
  const params = useLocalSearchParams<{ code?: string; token_hash?: string; type?: string; error?: string; error_code?: string; error_description?: string }>();
  const { palette } = useTheme();
  const [phase, setPhase] = useState<Phase>({ kind: 'working' });
  const started = useRef(false);
  // Opened while the app is locked (a link tapped on a locked phone): wait for the PIN first. The
  // one exception is "Forgot your PIN?" on the web, where Google brings the person back here.
  const lockShowing = useAppLockShowing();
  const resetting = useApp((s) => !!activePinReset(s.device));
  const canStart = !lockShowing || resetting;

  useEffect(() => {
    // A link works once: never finish it twice.
    if (started.current || !canStart) return;
    started.current = true;
    (async () => {
      const before = useApp.getState().cloud;
      const result = await finishRedirect(params);
      if (result.status === 'error') return setPhase({ kind: 'error', message: result.message, confirmed: result.confirmed });
      const { data } = await supabase().auth.getUser();
      const user = data.user;
      if (!user) return setPhase({ kind: 'error', message: 'The sign-in did not finish. Try again.' });
      if (before && before.userId !== user.id) {
        // A link for another account (someone may have sent it on purpose): this device stays with its own account.
        await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
        return setPhase({ kind: 'error', message: `This link was for another account. Almari on this device stays with ${before.email}; sign in as that account if it asks.` });
      }
      const recovery = reset || result.recovery;
      // A token link carries no secret from this browser, so it could have been made by someone else for
      // their own account. When no account is on this device yet, say whose account it is and ask.
      if (!before && params.token_hash) return setPhase({ kind: 'confirm', email: user.email ?? '', recovery });
      if (recovery) return setPhase({ kind: 'new-password' });
      await afterSignIn();
      router.replace(nextRoute());
    })().catch((e) => setPhase({ kind: 'error', message: (e as Error).message }));
  }, [params, reset, canStart]);

  if (phase.kind === 'new-password') return <NewPassword />;
  if (phase.kind === 'confirm') {
    return (
      <Screen back={false} testID="auth-landing">
        <Card style={styles.card}>
          <T variant="heading">Is this your account?</T>
          <T variant="body" color="ink2">This link signs this device in as {phase.email}. Go on only if that is your email.</T>
          <Button
            label="Yes, that is my email"
            testID="landing-continue"
            onPress={async () => {
              if (phase.recovery) return setPhase({ kind: 'new-password' });
              setPhase({ kind: 'working' });
              try {
                await afterSignIn();
                router.replace(nextRoute());
              } catch (e) {
                setPhase({ kind: 'error', message: (e as Error).message });
              }
            }}
          />
          <Button
            label="No, this is not me"
            variant="secondary"
            testID="landing-not-me"
            onPress={async () => {
              await supabase().auth.signOut({ scope: 'local' }).catch(() => undefined);
              router.replace('/');
            }}
          />
        </Card>
      </Screen>
    );
  }
  return (
    <Screen back={false} testID="auth-landing">
      <View style={styles.center}>
        {phase.kind === 'working' ? (
          <>
            <ActivityIndicator color={palette.accent} />
            <T variant="body" color="ink2" align="center">{canStart ? 'Signing you in…' : 'Unlock Almari to use this link.'}</T>
          </>
        ) : (
          <Card style={styles.card}>
            <T variant="heading">{phase.confirmed ? 'Your email is confirmed' : 'This link did not work'}</T>
            <T variant="body" color="ink2">{phase.message}</T>
            <Button label="Sign in" onPress={() => router.replace('/auth/sign-in')} testID="landing-sign-in" />
            {reset ? <Button label="Send a new reset link" variant="secondary" onPress={() => router.replace('/auth/forgot')} /> : null}
          </Card>
        )}
      </View>
    </Screen>
  );
}

function NewPassword() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async () => {
    const check = checkNewPassword(password);
    if (check.level === 'error') return setError(check.message);
    setBusy(true);
    const problem = await setNewPassword(password);
    if (problem) {
      setBusy(false);
      return setError(problem);
    }
    await afterSignIn();
    router.replace(nextRoute());
  };
  return (
    <Screen title="Choose a new password" back={false} testID="new-password-screen">
      <T variant="body" color="ink2" style={styles.lead}>Your family’s papers are not affected: they are locked with keys on your devices, not your password.</T>
      <TextField label="New password" value={password} onChangeText={setPassword} secure autoComplete="new-password" helper="At least 8 characters" onSubmitEditing={save} testID="new-password" />
      {error ? <T variant="smallStrong" color="sindoor" style={styles.lead}>{error}</T> : null}
      <Button label="Save new password" onPress={save} loading={busy} testID="save-password" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { paddingTop: 96, alignItems: 'center', gap: space.lg },
  card: { gap: space.md, alignSelf: 'stretch' },
  lead: { marginBottom: space.lg },
});
