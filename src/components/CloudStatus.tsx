/**
 * Sync, in plain words: a line for Settings and the home screen, and the
 * screen shown while a just-joined family's papers arrive.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useApp, viewerIdIn } from '@/store/app-store';
import { useMyFamilies } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { deleteLockedFamily } from '@/sync/actions';
import { kitThere } from '@/sync/kit';
import { api, arrivalProblem, resyncFamily, syncNow, useSyncStatus, type ArrivalProblem } from '@/sync/runtime';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { AlmariArt } from './Art';
import { Button } from './Button';
import { Icon } from './Icon';
import { Screen } from './Layout';
import { Sheet } from './Sheet';
import { useSignOut } from './SignOut';
import { SlideToConfirm } from './SlideToConfirm';
import { T } from './Text';

function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** How many of this family's changes are still waiting to go to the server. */
export function usePendingCount(familyId: string | undefined): number {
  return useApp((s) => (familyId ? Object.keys(s.cloud?.sync[familyId]?.outbox ?? {}).length : 0));
}

export function SyncLine({ familyId }: { familyId: string }) {
  const { state, lastSyncedAt, message } = useSyncStatus();
  const pending = usePendingCount(familyId);
  const familySynced = useApp((s) => s.cloud?.sync[familyId]?.lastSyncedAt);
  const phoneOnly = useApp((s) => s.families[familyId]?.storage === 'local');
  const when = familySynced ?? lastSyncedAt;
  // A family kept on this phone only never syncs, by choice: say that, not "Not synced yet".
  if (phoneOnly) {
    return (
      <View style={styles.line} testID="sync-line">
        <Icon name="Smartphone" size={16} color="ink3" />
        <T variant="small" color="ink3" style={styles.flex} testID="sync-line-text">
          On this phone only. Nothing is sent to a server. Back it up to the cloud from Settings when you like.
        </T>
      </View>
    );
  }
  let icon: 'Cloud' | 'CloudOff' | 'RefreshCw' = 'Cloud';
  let text: string;
  if (state === 'syncing') {
    icon = 'RefreshCw';
    text = 'Syncing…';
  } else if (state === 'offline') {
    icon = 'CloudOff';
    text = pending ? `Offline. ${pending} change${pending > 1 ? 's' : ''} saved on this device, will sync later.` : 'Offline. Everything is on this device.';
  } else if (state === 'error') {
    icon = 'CloudOff';
    text = `Not synced: ${message ?? 'the server did not answer'}. Tap to retry.`;
  } else if (state === 'signed-out') {
    icon = 'CloudOff';
    text = 'Signed out on this device, perhaps after a password change. Tap to sign in again; nothing here is lost.';
  } else {
    text = pending ? `${pending} change${pending > 1 ? 's' : ''} waiting to sync` : when ? `Synced ${ago(when)}, locked on the way` : 'Not synced yet';
  }
  const problem = state === 'error' || state === 'signed-out';
  const onPress =
    state === 'signed-out' ? () => router.push('/auth/sign-in') : state === 'error' || state === 'offline' ? () => void syncNow() : undefined;
  return (
    <View style={styles.line} testID="sync-line">
      <Icon name={icon} size={16} color={problem ? 'sindoor' : 'ink3'} />
      <T variant="small" color={problem ? 'sindoor' : 'ink3'} style={styles.flex} onPress={onPress} testID="sync-line-text">
        {text}
      </T>
    </View>
  );
}

/**
 * Why a family has not opened yet, in plain words (re-test N36). A family only you are in has nobody
 * to bring its key (after a family member let you in elsewhere, 18 Dec 2026): say what can.
 */
function problemText(problem: ArrivalProblem, name: string, alone: { kit: boolean } | null): string {
  if (problem === 'no-key' && alone) {
    return alone.kit
      ? `Only you are in ${name}, and this device does not have its key. Your Recovery Kit opens it.`
      : `Only you are in ${name}, and this device does not have its key. Without your Recovery Kit or a device that still has it, it cannot be opened again.`;
  }
  if (problem === 'no-key') return `This device does not have the key for ${name} yet. It comes from the family: when someone in ${name} opens Almari, try again.`;
  if (problem === 'locked') return `Some of ${name}’s papers are locked with a key this device does not have yet. Try again; if it stays, ask someone in ${name} to open Almari.`;
  if (problem === 'no-card') return `Your place in ${name} has not come through yet. Try again to bring the family down afresh.`;
  return 'This is taking longer than usual.';
}

/** Shown after joining, until the first pull brings the family down. */
export function FamilyArriving() {
  const { palette } = useTheme();
  const { state, message } = useSyncStatus();
  const familyId = useApp((s) => s.session.familyId);
  // A family not opened yet has no name on this device (it is inside the locked papers).
  const name = useApp((s) => (s.session.familyId ? s.families[s.session.familyId]?.name : undefined)) || undefined;
  const userId = useApp((s) => s.cloud?.userId);
  const kit = useApp((s) => kitThere(s.cloud) && !s.cloud?.olderKeyGone);
  const switchFamily = useApp((s) => s.switchFamily);
  const mine = useMyFamilies();
  const signOut = useSignOut();
  const [slowFor, setSlowFor] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Never a dead end (re-test N36): after a while, say why it waits, and offer a fresh try and the other families.
  useEffect(() => {
    const timer = setTimeout(() => setSlowFor(familyId), 15_000);
    return () => clearTimeout(timer);
  }, [familyId]);
  // On its way out, not in: this person's papers and card have left it here, and the server has yet to hear.
  const leaving = useApp((s) => !!familyId && !!s.cloud?.leaving?.includes(familyId));
  const slow = !!familyId && slowFor === familyId;
  const problem = slow && familyId && !leaving ? arrivalProblem(familyId) : null;
  useEffect(() => {
    if (slow && familyId) console.warn(`Still opening family ${familyId}: ${arrivalProblem(familyId) ?? 'the first sync has not finished'}`);
  }, [slow, familyId]);
  // No key: is anyone else in the family, who could bring it?
  const [aloneIn, setAloneIn] = useState<string>();
  useEffect(() => {
    if (problem !== 'no-key' || !familyId || !userId) return;
    let live = true;
    api()
      .familyMembers(familyId)
      .then((rows) => {
        if (live && rows.length > 0 && rows.every((r) => r.user_id === userId)) setAloneIn(familyId);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [problem, familyId, userId]);
  const alone = problem === 'no-key' && aloneIn === familyId ? { kit } : null;
  // Nobody can bring its key and there is no kit: say so plainly, not "Opening… bringing in the papers".
  const lockedForGood = !!alone && !alone.kit;
  const s = useApp.getState();
  const others = mine.filter((f) => f.id !== familyId && viewerIdIn(s, f));
  const failed = state === 'offline' || state === 'error';

  const retry = async () => {
    if (!familyId) return;
    setBusy(true);
    await (leaving ? syncNow() : resyncFamily(familyId).catch(() => undefined));
    setBusy(false);
  };

  return (
    <Screen back={false} testID="family-arriving">
      <View style={styles.arriving}>
        <AlmariArt size={96} />
        <T variant="title" align="center" testID="arriving-title">
          {lockedForGood ? 'This family is locked' : `${leaving ? 'Leaving' : 'Opening'} ${name ?? 'your family'}`}
        </T>
        {lockedForGood ? null : (
          <T variant="body" color="ink2" align="center">
            {leaving
              ? 'Your own papers are leaving it, and then you do. This finishes by itself, as soon as there is internet.'
              : 'Bringing in the family’s papers. They travel locked and open only on this device.'}
          </T>
        )}
        {failed ? (
          <T variant="smallStrong" color="sindoor" align="center">{state === 'offline' ? 'No internet. Connect to finish.' : message}</T>
        ) : slow && !leaving ? (
          <T variant="small" color="ink2" align="center" testID="arriving-problem">{problemText(problem, name ?? 'this family', alone)}</T>
        ) : (
          <ActivityIndicator color={palette.accent} />
        )}
        {alone?.kit ? (
          <Button label="Use my Recovery Kit" icon="QrCode" onPress={() => router.push('/setup/kit')} testID="arriving-use-kit" />
        ) : null}
        {lockedForGood ? (
          <Button label="Delete this family" variant="secondary" icon="Trash" onPress={() => setDeleting(true)} testID="arriving-delete" />
        ) : null}
        {(failed || slow) && !lockedForGood ? (
          <Button label="Try again" variant="secondary" icon="RefreshCw" loading={busy} onPress={() => void retry()} testID="arriving-retry" />
        ) : null}
        {slow || leaving
          ? others.map((f) => (
              <Button
                key={f.id}
                label={`Open ${f.name} instead`}
                variant="secondary"
                icon="House"
                onPress={() => {
                  switchFamily(f.id);
                  toast(`Switched to ${f.name}`);
                }}
                testID={`arriving-open-${f.id}`}
              />
            ))
          : null}
        <T
          variant="smallStrong"
          color="accent"
          align="center"
          onPress={signOut.start}
          accessibilityRole="link"
        >
          Sign out
        </T>
      </View>
      {signOut.sheet}
      <Sheet
        visible={deleting}
        onClose={() => setDeleting(false)}
        title="Delete this family?"
        subtitle="If another device of yours still opens it, open it there instead. Otherwise nobody can open its papers again, and deleting it lets you start afresh."
      >
        <SlideToConfirm
          label="Slide to delete"
          tone="sindoor"
          testID="slide-delete-locked"
          onConfirm={async () => {
            setDeleting(false);
            if (!familyId) return;
            const result = await deleteLockedFamily(familyId);
            toast(result.ok ? 'The locked family was deleted.' : result.error, { tone: result.ok ? 'success' : 'warn' });
          }}
        />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  arriving: { alignItems: 'center', gap: space.lg, paddingTop: space.huge },
});
