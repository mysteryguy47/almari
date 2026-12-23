/**
 * An invite link: almari.blackmonkey.in/join/<id>#<secret>. The secret after
 * the # never reaches any server; it opens the family key inside the invite.
 * Not signed in yet? The invite waits on this device while the person signs up.
 */
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { AlmariArt } from '@/components/Art';
import { Nameplate } from '@/components/Bits';
import { Button } from '@/components/Button';
import { Card, goOn, Screen } from '@/components/Layout';
import { useSignOut } from '@/components/SignOut';
import { T } from '@/components/Text';
import { useApp } from '@/store/app-store';
import { useDeviceReady } from '@/store/hooks';
import { toast, useUi } from '@/store/ui-store';
import { nextRoute } from '@/sync/account';
import { acceptInvite, readInvite, wrongAccount } from '@/sync/actions';
import { space } from '@/theme/tokens';

function secretFromUrl(): string | undefined {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
  const hash = window.location.hash.replace(/^#/, '');
  return /^[A-Za-z0-9_-]{40,}$/.test(hash) ? hash : undefined;
}

export default function Join() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const cloud = useApp((s) => s.cloud);
  const ready = useDeviceReady();
  const pending = useUi((s) => s.pendingInvite);
  const setPending = useUi((s) => s.setPendingInvite);
  const [info, setInfo] = useState<{ familyName: string; invitedBy: string; email: string; familyId: string; joined: boolean; alreadyIn: boolean }>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Once joined, the invite is done with: it is not kept again from the address (re-test N38).
  const [joinedId, setJoinedId] = useState<string>();
  const switchFamily = useApp((s) => s.switchFamily);
  const signOut = useSignOut(() => router.replace('/auth/sign-in'));

  const secret = joinedId ? undefined : secretFromUrl() ?? (pending?.id === id ? pending.secret : undefined);

  // Keep the invite through sign-up and the Google redirect.
  useEffect(() => {
    if (id && secret && !joinedId && pending?.id !== id) setPending({ id, secret });
  }, [id, secret, joinedId, pending, setPending]);

  useEffect(() => {
    if (!cloud || !ready || !id || !secret || joinedId) return;
    readInvite(id, secret).then((r) => {
      if (r.ok) {
        const { box, invite, joined, alreadyIn } = r.value;
        setInfo({ familyName: box.familyName, invitedBy: box.invitedBy, email: invite.email, familyId: invite.family_id, joined, alreadyIn });
        if (joined || alreadyIn) setPending(undefined);
      } else setError(r.error);
    });
  }, [cloud, ready, id, secret, joinedId, setPending]);

  const openFamily = (familyId: string) => {
    // Done with the link: its secret leaves the address bar and the saved invite, or "Open" led back here.
    setPending(undefined);
    if (Platform.OS === 'web' && typeof window !== 'undefined') window.history.replaceState(window.history.state, '', window.location.pathname);
    switchFamily(familyId);
    goOn(nextRoute());
  };

  if (joinedId || info?.joined) {
    const familyId = joinedId ?? info?.familyId ?? '';
    return (
      <Screen back={false} testID="join">
        <View style={styles.hero}>
          <AlmariArt size={96} />
          <T variant="title" align="center">You’re in{info ? ` ${info.familyName}` : ''}</T>
          <T variant="body" color="ink2" align="center">The family’s papers are coming to this device now. Your own papers stay yours.</T>
        </View>
        <Button label={info ? `Open ${info.familyName}` : 'Open the family'} onPress={() => openFamily(familyId)} testID="join-open" />
      </Screen>
    );
  }

  if (info?.alreadyIn) {
    return (
      <Screen title="Join the family" back={false} testID="join">
        <View style={styles.plate}>
          <Nameplate name={info.familyName} />
        </View>
        <T variant="body" color="ink2" align="center" style={styles.lead} testID="join-already-in">
          This invite is for {info.email}. You are already in {info.familyName}, so there is nothing to join.
        </T>
        <Button label={`Open ${info.familyName}`} onPress={() => openFamily(info.familyId)} testID="join-open" />
      </Screen>
    );
  }

  if (!secret) {
    return (
      <Screen title="Join a family" testID="join">
        <Card style={styles.card}>
          <T variant="body">This link is incomplete.</T>
          <T variant="small" color="ink2">Open the whole link from the message. It is long, with a # in the middle; some apps cut it.</T>
        </Card>
      </Screen>
    );
  }
  if (cloud && !ready) return <Redirect href="/setup/device" />;

  if (!cloud) {
    return (
      <Screen back={false} testID="join">
        <View style={styles.hero}>
          <AlmariArt size={96} />
          <T variant="title" align="center">You are invited to a family on Almari</T>
          <T variant="body" color="ink2" align="center">Create an account, or sign in, with the email the invite was sent to. Then you join in one tap.</T>
        </View>
        <View style={styles.actions}>
          <Button label="Create an account" onPress={() => router.push('/auth/sign-up')} testID="join-sign-up" />
          <Button label="I already have an account" variant="secondary" onPress={() => router.push('/auth/sign-in')} testID="join-sign-in" />
        </View>
      </Screen>
    );
  }

  const join = async () => {
    setBusy(true);
    const result = await acceptInvite(id, secret);
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setJoinedId(result.value);
    toast(`You joined ${info?.familyName ?? 'the family'}`, { tone: 'success' });
    openFamily(result.value);
  };

  return (
    <Screen title="Join the family" back={false} testID="join">
      {info ? (
        <>
          <View style={styles.plate}>
            <Nameplate name={info.familyName} />
          </View>
          <T variant="body" color="ink2" align="center" style={styles.lead}>
            {info.invitedBy} invited {info.email}. You will see the family’s shared papers, and your own stay yours.
          </T>
          <Button label={`Join ${info.familyName}`} onPress={join} loading={busy} testID="join-accept" />
        </>
      ) : null}
      {error ? (
        <Card style={styles.card}>
          <T variant="smallStrong" color="sindoor" testID="join-error">{error}</T>
          {/* Only when another email is the answer: a cancelled or used link is not fixed by signing out. */}
          {wrongAccount(error) ? (
            <Button label="Sign in with another email" variant="secondary" size="md" onPress={signOut.start} testID="join-other-email" />
          ) : null}
        </Card>
      ) : null}
      {!info && !error ? <T variant="body" color="ink2">Opening the invite…</T> : null}
      <T
        variant="smallStrong"
        color="accent"
        align="center"
        style={styles.later}
        onPress={() => {
          setPending(undefined);
          goOn(nextRoute());
        }}
      >
        Not now
      </T>
      {signOut.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.md, paddingTop: space.xl, marginBottom: space.xxl },
  actions: { gap: space.md },
  card: { gap: space.md, marginTop: space.lg },
  plate: { alignItems: 'center', marginVertical: space.xl },
  lead: { marginBottom: space.xl },
  later: { marginTop: space.xl },
});
