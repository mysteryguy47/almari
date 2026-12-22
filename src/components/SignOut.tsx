/**
 * Signing out erases everything Almari keeps on this device, keys included.
 * Every "Sign out" in the app goes through this sheet, which first says what
 * would be lost:
 * - families kept on this phone only (gone for good);
 * - changes not yet sent to the cloud;
 * - and, worst, the cloud papers themselves, when this is the only device
 *   with the keys and there is no Recovery Kit and nobody in the family who
 *   could let this account back in.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useApp } from '@/store/app-store';
import { signOutAndForget } from '@/sync/account';
import { api, deviceReady } from '@/sync/runtime';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Sheet } from './Sheet';
import { SlideToConfirm } from './SlideToConfirm';
import { T } from './Text';

export interface SignOutRisk {
  /** Families on this device only: signing out deletes them. */
  localFamilies: string[];
  /** Changes made here that have not reached the cloud yet. */
  unsent: number;
  /** The cloud papers could not be opened again (no kit, no other device, no family member to help). */
  cloudLost: boolean;
  /** No Recovery Kit, but another device or a family member can let this account back in. */
  noKit: boolean;
}

/** Other devices of this account that are still allowed in; null when the server could not be asked. */
async function otherDevices(timeoutMs = 4000): Promise<number | null> {
  const s = useApp.getState();
  if (!s.cloud) return 0;
  try {
    const rows = await Promise.race([api().devices(), new Promise<null>((r) => setTimeout(() => r(null), timeoutMs))]);
    if (!rows) return null;
    return rows.filter((d) => d.user_id === s.cloud?.userId && !d.revoked_at && d.id !== s.device.deviceId).length;
  } catch {
    return null;
  }
}

export async function signOutRisk(): Promise<SignOutRisk> {
  const s = useApp.getState();
  const localFamilies = Object.values(s.families).filter((f) => f.storage === 'local' && !f.isSample).map((f) => f.name);
  const cloud = s.cloud;
  if (!cloud || !deviceReady()) return { localFamilies, unsent: 0, cloudLost: false, noKit: false };
  // Families left while the server could not be told count too: signing out would leave this account in them.
  const unsent = Object.values(cloud.sync).reduce((n, sync) => n + Object.keys(sync.outbox ?? {}).length, 0) + (cloud.leaving?.length ?? 0);
  if (cloud.kitCreatedAt) return { localFamilies, unsent, cloudLost: false, noKit: false };
  // Someone else in one of this account's families can approve this account on a new device.
  const familyHelp = Object.keys(cloud.memberships).some((id) => Object.values(cloud.sync[id]?.members ?? {}).some((u) => u !== cloud.userId));
  if (familyHelp) return { localFamilies, unsent, cloudLost: false, noKit: true };
  const others = await otherDevices();
  // Unknown (offline): assume the worst, so the warning is never missing when it matters.
  return { localFamilies, unsent, cloudLost: !others, noKit: true };
}

/**
 * The sign-out sheet. `after` runs once signed out (usually a move to the
 * welcome or sign-in screen).
 */
export function SignOutSheet({ visible, onClose: close, after = () => router.replace('/welcome') }: { visible: boolean; onClose: () => void; after?: () => void }) {
  const { palette } = useTheme();
  const [risk, setRisk] = useState<SignOutRisk | null>(null);
  const [busy, setBusy] = useState(false);
  // Worked out again each time the sheet opens.
  const onClose = () => {
    setRisk(null);
    close();
  };

  useEffect(() => {
    if (!visible) return;
    let live = true;
    signOutRisk().then((r) => live && setRisk(r));
    return () => {
      live = false;
    };
  }, [visible]);

  const go = async () => {
    setBusy(true);
    await signOutAndForget();
    setBusy(false);
    onClose();
    after();
  };

  const serious = !!risk && (risk.cloudLost || risk.localFamilies.length > 0);
  const names = risk?.localFamilies.join(', ') ?? '';
  const many = (risk?.localFamilies.length ?? 0) > 1;

  return (
    <Sheet visible={visible} onClose={onClose} title={serious ? 'Before you sign out' : 'Sign out?'} testID="sign-out-sheet">
      {!risk ? (
        <ActivityIndicator color={palette.accent} />
      ) : (
        <View style={styles.wrap}>
          <T variant="body" color="ink2">Signing out removes Almari’s papers and keys from this device.</T>
          {risk.cloudLost ? (
            <T variant="bodyStrong" color="sindoor" testID="sign-out-cloud-lost">
              This is your only device with the keys, you have no Recovery Kit, and nobody in your family can let you back in. If you sign out now, your papers in the cloud can never be opened again. Make your Recovery Kit first.
            </T>
          ) : risk.noKit ? (
            <T variant="small" color="ink2">You have no Recovery Kit. To get back in, another of your devices or someone in your family will have to let you in.</T>
          ) : null}
          {risk.localFamilies.length ? (
            <T variant="bodyStrong" color="sindoor" testID="sign-out-local">
              {names} {many ? 'are' : 'is'} kept on this phone only. Signing out deletes {many ? 'them' : 'it'} for good. Move {many ? 'them' : 'it'} to the cloud first to keep {many ? 'them' : 'it'}.
            </T>
          ) : null}
          {risk.unsent ? (
            <T variant="small" color="sindoor">{risk.unsent} change{risk.unsent === 1 ? ' has' : 's have'} not reached the cloud yet and would be lost. Connect to the internet and wait a moment first.</T>
          ) : null}
          {risk.noKit ? (
            <Button
              label="Make my Recovery Kit"
              icon="QrCode"
              variant={risk.cloudLost ? 'primary' : 'secondary'}
              onPress={() => {
                onClose();
                router.push('/settings/kit');
              }}
              testID="sign-out-make-kit"
            />
          ) : null}
          {serious ? (
            <SlideToConfirm label={risk.cloudLost ? 'Slide to sign out anyway' : 'Slide to sign out and delete'} tone="sindoor" onConfirm={go} testID="sign-out-slide" />
          ) : (
            <Button label="Sign out" variant="danger" onPress={go} loading={busy} testID="sign-out-confirm" />
          )}
          <Button label="Cancel" variant="secondary" onPress={onClose} testID="sign-out-cancel" />
        </View>
      )}
    </Sheet>
  );
}

/** A "Sign out" button's state and sheet, for screens that have one. */
export function useSignOut(after?: () => void) {
  const [open, setOpen] = useState(false);
  return {
    start: () => setOpen(true),
    sheet: <SignOutSheet visible={open} onClose={() => setOpen(false)} after={after} />,
  };
}

const styles = StyleSheet.create({
  wrap: { gap: space.md, paddingBottom: space.md },
});
