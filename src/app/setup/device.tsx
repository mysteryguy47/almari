/**
 * This device is signed in but cannot open anything yet: the keys live on the
 * person's other devices. Ask to be let in (own device or family), use the
 * Recovery Kit, or, only when nobody could help, start fresh.
 */
import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Card, goOn, Screen } from '@/components/Layout';
import { useSignOut } from '@/components/SignOut';
import { Symbols } from '@/components/Symbols';
import { T } from '@/components/Text';
import { useApp } from '@/store/app-store';
import { useDeviceReady } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { nextRoute, setUpKeys, useDeviceSetup } from '@/sync/account';
import type { FreshStart } from '@/sync/api';
import { approvalMessage, beginApproval, pollApproval, startFreshAccount } from '@/sync/actions';
import { api, requestSync } from '@/sync/runtime';
import { pendingPublicKey, type DeviceState } from '@/sync/vault';
import { space } from '@/theme/tokens';

export default function DeviceSetup() {
  const cloud = useApp((s) => s.cloud);
  const deviceId = useApp((s) => s.device.deviceId);
  const ready = useDeviceReady();
  const pending = cloud?.pendingApproval;
  const [state, setState] = useState<DeviceState | null>(useDeviceSetup.get());
  const [busy, setBusy] = useState(false);
  const [confirmFresh, setConfirmFresh] = useState(false);
  const [fresh, setFresh] = useState<FreshStart | null>(null);
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const signOut = useSignOut();

  // A new account whose keys were being made when the connection dropped or the app was closed gets
  // them here, and one that needs nothing more goes on. Only the rest needs letting in.
  const signedIn = !!cloud;
  const needsLettingIn = state?.status === 'needs-approval';
  useEffect(() => {
    if (!signedIn || ready || needsLettingIn) return;
    let alive = true;
    setUpKeys()
      .then(() => {
        if (!alive) return;
        setError(undefined);
        setState(useDeviceSetup.get());
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [signedIn, ready, needsLettingIn, attempt]);

  // Re-test N37: a Start fresh asked for earlier from this device, still waiting or now ready.
  const canStartFresh = state?.status === 'needs-approval' && !state.familyCanHelp;
  useEffect(() => {
    if (!canStartFresh) return;
    let alive = true;
    api()
      .freshStartStatus()
      .then((row) => {
        if (alive && row?.device_id === deviceId) setFresh(row);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [canStartFresh, deviceId]);

  useEffect(() => {
    if (!pending) return;
    let checking = false;
    const tick = async () => {
      if (checking) return;
      checking = true;
      try {
        // An answer ends the wait, and so this effect, before it comes back here: it is said anyway
        // (it was dropped, 18 Dec 2026). Once let in, the screen below moves on by itself.
        const said = approvalMessage(await pollApproval());
        if (said) {
          toast(said.text, { tone: said.tone, action: said.useKit ? { label: 'Use the kit', onPress: () => router.push('/setup/kit') } : undefined });
        }
      } catch {
        // offline: keep waiting
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(tick, 3000);
    void tick();
    return () => clearInterval(timer);
  }, [pending]);

  // Let in, but the families are not known yet: wait for them, or a person just let in into their
  // family was shown the form for making a new one (18 Dec 2026).
  const familiesKnown = !!cloud?.membershipsAt;
  useEffect(() => {
    if (ready && !familiesKnown) requestSync(0);
  }, [ready, familiesKnown]);

  if (!cloud) return <Redirect href="/welcome" />;
  if (ready && familiesKnown) return <Redirect href={nextRoute()} />;
  if (ready) {
    return (
      <Screen title="Opening your family" back={false} testID="device-opening">
        <T variant="body" color="ink2" style={styles.lead}>You are in. Bringing in your families.</T>
        <ActivityIndicator />
      </Screen>
    );
  }

  const ask = async () => {
    setBusy(true);
    const result = await beginApproval();
    setBusy(false);
    if (!result.ok) setError(result.error);
  };

  if (pending) {
    return (
      <Screen title="Waiting for approval" back={false} testID="device-waiting">
        <T variant="body" color="ink2" style={styles.lead}>
          Open Almari on your other device, or ask someone in your family to open it on theirs. A request appears there. Approve it if it shows these same six symbols.
        </T>
        <Symbols publicKey={pendingPublicKey(pending)} testID="waiting-symbols" />
        <View style={styles.actions}>
          {state?.status === 'needs-approval' && !state.hasKit ? null : (
            <Button label="Use my Recovery Kit instead" variant="secondary" icon="QrCode" onPress={() => router.push('/setup/kit')} testID="use-kit" />
          )}
          <Button
            label="Cancel the request"
            variant="ghost"
            onPress={() =>
              useApp.setState((d) => {
                if (d.cloud) d.cloud.pendingApproval = undefined;
              })
            }
          />
        </View>
      </Screen>
    );
  }

  const s = state?.status === 'needs-approval' ? state : null;
  return (
    <Screen title="Set up this device" back={false} testID="device-setup">
      <T variant="body" color="ink2" style={styles.lead}>
        Your family’s papers are locked with keys that live on your devices, never on our server.{s ? ' This device needs letting in.' : ''}
      </T>
      {error ? <T variant="smallStrong" color="sindoor" style={styles.lead} testID="device-error">{error}</T> : null}
      {!s && !error ? <T variant="small" color="ink3">Checking…</T> : null}
      {!s && error ? (
        <View style={styles.again}>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setError(undefined);
              setAttempt((n) => n + 1);
            }}
            testID="device-try-again"
          />
        </View>
      ) : null}
      {s && (s.ownDevices.length > 0 || s.familyCanHelp) ? (
        <Card style={styles.card}>
          <T variant="heading">Ask to be let in</T>
          <T variant="small" color="ink2">
            {s.ownDevices.length ? `Approve from ${s.ownDevices.map((d) => d.name).join(', ')}` : ''}
            {s.ownDevices.length && s.familyCanHelp ? ', or ' : ''}
            {s.familyCanHelp ? `${s.ownDevices.length ? 'anyone' : 'Anyone'} in your family can approve from their phone.` : '.'}
          </T>
          <Button label="Ask now" icon="Smartphone" onPress={ask} loading={busy} testID="ask-approval" />
        </Card>
      ) : null}
      {s?.hasKit ? (
        <Card style={styles.card}>
          <T variant="heading">Use your Recovery Kit</T>
          <T variant="small" color="ink2">The printed page with 24 words and a QR code, kept in the almari.</T>
          <Button label="Use the kit" variant="secondary" icon="QrCode" onPress={() => router.push('/setup/kit')} testID="use-kit" />
        </Card>
      ) : null}
      {s && !s.familyCanHelp ? (
        <Card style={styles.card}>
          <T variant="heading">Start fresh</T>
          {fresh && !fresh.ready ? (
            <T variant="small" color="ink2" testID="start-fresh-waiting">
              You asked to start fresh. To keep your papers safe from someone who only has your password, it waits until {whenText(fresh.ready_at)}. Come back here then. Until that time, Almari shows this when it opens on your other devices, and any of them can stop it.
            </T>
          ) : (
            <T variant="small" color="ink2">
              {s.ownDevices.length || s.hasKit
                ? 'Only if you cannot use the options above. '
                : 'No other device, Recovery Kit or family member can let you in. '}
              Starting fresh makes new keys. Papers saved before cannot be opened again, by anyone. That is the price of “even we cannot read it”.
              {s.ownDevices.length
                ? ` Because ${s.ownDevices.map((d) => d.name).join(', ')} ${s.ownDevices.length > 1 ? 'are' : 'is'} still signed in, it waits seven days, in case someone else has your password. When Almari opens there, it shows this and can stop it. After the seven days, ${s.ownDevices.length > 1 ? 'they are' : 'it is'} signed out.`
                : ''}
            </T>
          )}
          {fresh && !fresh.ready ? null : confirmFresh || fresh?.ready ? (
            <Button
              label={fresh?.ready ? 'Start fresh now' : 'Yes, start fresh'}
              variant="danger"
              loading={busy}
              testID="start-fresh-confirm"
              onPress={async () => {
                setBusy(true);
                const result = await startFreshAccount();
                setBusy(false);
                if (!result.ok) return setError(result.error);
                if (result.value.waiting) {
                  setFresh(result.value.waiting);
                  setConfirmFresh(false);
                  return;
                }
                goOn(nextRoute());
              }}
            />
          ) : (
            <Button label="Start fresh" variant="secondary" onPress={() => setConfirmFresh(true)} testID="start-fresh" />
          )}
        </Card>
      ) : null}
      <T variant="smallStrong" color="accent" align="center" onPress={signOut.start} accessibilityRole="link" testID="device-sign-out">
        Sign out
      </T>
      {signOut.sheet}
    </Screen>
  );
}

function whenText(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  card: { gap: space.sm, marginBottom: space.lg },
  again: { marginBottom: space.lg },
  actions: { gap: space.md, marginTop: space.xxl },
});
