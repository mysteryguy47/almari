/**
 * What keeps the family safe, on Home, until it is done (re-test N11, N15, N24, N37, N40, N41, N44):
 * - a new device asking to be let in, after its sheet was closed;
 * - this account's PIN reset, or a "Start fresh" asked for, on another device (with "Stop it");
 * - recovery words not made yet (a family on this phone only);
 * - the Recovery Kit not made yet (an account);
 * - no recent backup file (Android; the web has StorageWarning);
 * - phone notifications off while reminders are due (Android).
 * Requests and notices always show; of the rest, one at a time, and "Later" hides it for a week.
 */
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { IconTile } from '@/components/Bits';
import { Button } from '@/components/Button';
import type { IconName } from '@/domain/icons';
import { Card } from '@/components/Layout';
import { T } from '@/components/Text';
import { backupFamilies } from '@/lib/backup';
import { notifyStatus, turnOnNotifications } from '@/lib/notify';
import { reminderPlans } from '@/lib/reminder-plan';
import { BACKUP_NUDGE_MS } from '@/lib/storage-safety';
import { useApp, type HomeReminder } from '@/store/app-store';
import { useDeviceReady } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import type { AccountNotice, FreshStart } from '@/sync/api';
import { personName, stopFreshStart } from '@/sync/actions';
import { api, useDeviceRequests } from '@/sync/runtime';
import { space } from '@/theme/tokens';

const LATER_MS = 7 * 24 * 60 * 60 * 1000;

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
}

function SafetyCard({ icon, tint, title, text, children, testID }: { icon: IconName; tint: 'sindoor' | 'almari'; title: string; text: string; children: React.ReactNode; testID: string }) {
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <IconTile icon={icon} tint={tint} size={36} />
        <View style={styles.flex}>
          <T variant="bodyStrong">{title}</T>
          <T variant="small" color="ink2" testID={testID}>{text}</T>
        </View>
      </View>
      <View style={styles.actions}>{children}</View>
    </Card>
  );
}

/** New devices asking to be let in whose sheet was closed: Review opens it again. */
function RequestCards() {
  const requests = useDeviceRequests((s) => s.requests);
  const closed = useDeviceRequests((s) => s.closed);
  const userId = useApp((s) => s.cloud?.userId);
  const waiting = requests.filter((r) => closed.includes(r.id));
  return (
    <>
      {waiting.map((r) => (
        <SafetyCard
          key={r.id}
          icon="Smartphone"
          tint="almari"
          title={r.user_id === userId ? 'Your new device is waiting' : `${personName(r.user_id)}’s new device is waiting`}
          text={`${r.device_name} is asking to be let in. Approve it only if it shows the same six symbols.`}
          testID="safety-request"
        >
          <Button label="Review" size="md" full={false} onPress={() => useDeviceRequests.getState().review(r.id)} testID={`safety-request-${r.id}`} />
        </SafetyCard>
      ))}
    </>
  );
}

/** The oldest notice from another device not yet seen, and a Start fresh still waiting, if any. */
async function loadNotices(deviceId: string): Promise<{ notice: AccountNotice | null; fresh: FreshStart | null }> {
  let since = useApp.getState().device.noticesSeenAt;
  if (since === undefined) {
    // A device that never looked: what happened since it was set up, not before.
    const mine = (await api().devices()).find((d) => d.id === deviceId);
    const from = mine ? Date.parse(mine.created_at) : Date.now();
    useApp.setState((d) => {
      d.device.noticesSeenAt ??= from;
    });
    since = from;
  }
  const notices = (await api().accountNotices(since)).filter((n) => n.device_id !== deviceId).reverse();
  const pending = await api().freshStartStatus();
  const fresh = pending && pending.device_id !== deviceId ? pending : null;
  // A Start fresh notice matters while that Start fresh can still happen.
  const notice = notices.find((n) => n.kind === 'pin-reset' || (fresh && fresh.device_id === n.device_id)) ?? null;
  return { notice, fresh };
}

/** PIN resets and Start fresh requests made on this account's other devices. */
function NoticeCard() {
  const ready = useDeviceReady();
  const deviceId = useApp((s) => s.device.deviceId);
  const seenAt = useApp((s) => s.device.noticesSeenAt);
  const [{ notice, fresh }, setFound] = useState<{ notice: AccountNotice | null; fresh: FreshStart | null }>({ notice: null, fresh: null });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = () => {
      loadNotices(deviceId)
        .then((found) => {
          if (alive) setFound(found);
        })
        .catch(() => undefined); // offline: next time
    };
    load();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') load();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [ready, deviceId, seenAt]);

  if (!notice) return null;
  const seen = () => {
    useApp.setState((d) => {
      d.device.noticesSeenAt = Math.max(d.device.noticesSeenAt ?? 0, Date.parse(notice.at));
    });
    setFound((f) => ({ ...f, notice: null }));
  };
  const where = notice.device_name ?? 'another device';

  if (notice.kind === 'fresh-start' && fresh) {
    return (
      <SafetyCard
        icon="TriangleExclamationPoint"
        tint="sindoor"
        title="Someone asked to start fresh"
        text={`${where} asked on ${when(notice.at)} to start this account fresh. From ${when(fresh.ready_at)} it could make new keys and sign this device out, and papers saved before could not be opened again. If it was not you, stop it now and change your account password.`}
        testID="safety-fresh-start"
      >
        <Button
          label="Stop it"
          size="md"
          variant="danger"
          full={false}
          loading={busy}
          testID="safety-stop-fresh"
          onPress={async () => {
            setBusy(true);
            const result = await stopFreshStart();
            setBusy(false);
            if (!result.ok) return toast(result.error, { tone: 'warn' });
            toast('Stopped. Nothing changes on your devices.', { tone: 'success' });
            seen();
          }}
        />
        <Button label="It was me" size="md" variant="ghost" full={false} onPress={seen} testID="safety-fresh-mine" />
      </SafetyCard>
    );
  }
  return (
    <SafetyCard
      icon="TriangleExclamationPoint"
      tint="sindoor"
      title="Your Almari PIN was reset"
      text={`On ${where}, ${when(notice.at)}, by signing in to your account again. If that was not you, change your account password and remove that device in Settings → Devices.`}
      testID="safety-pin-reset"
    >
      <Button label="See devices" size="md" full={false} onPress={() => router.push('/settings/devices')} testID="safety-devices" />
      <Button label="It was me" size="md" variant="ghost" full={false} onPress={seen} testID="safety-reset-mine" />
    </SafetyCard>
  );
}

/** The first reminder still to act on, unless put off. */
function useReminder(): HomeReminder | null {
  const ready = useDeviceReady();
  const now = useState(() => Date.now())[0];
  const later = useApp((s) => s.device.remindLater);
  const words = useApp((s) => !s.cloud && !!s.device.pinHash && !s.device.recoveryHash && backupFamilies(s.families).length > 0);
  const kit = useApp((s) => !!s.cloud && !s.cloud.kitCreatedAt);
  const backup = useApp(
    (s) => Platform.OS === 'android' && !!s.device.backupKey && backupFamilies(s.families).length > 0 && (!s.device.lastBackupAt || now - s.device.lastBackupAt > BACKUP_NUDGE_MS),
  );
  const families = useApp((s) => s.families);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the plans are worked out again when the families change
  const due = useMemo(() => Platform.OS === 'android' && reminderPlans(useApp.getState(), new Date(now)).length > 0, [families, now]);
  const [alertsOff, setAlertsOff] = useState(false);

  useEffect(() => {
    if (!due) return;
    const check = () => {
      notifyStatus()
        .then((status) => setAlertsOff(status !== 'on'))
        .catch(() => undefined);
    };
    check();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, [due]);

  const open = (kind: HomeReminder) => !(later?.[kind] && later[kind]! > now);
  if (words && open('words')) return 'words';
  if (kit && ready && open('kit')) return 'kit';
  if (backup && open('backup')) return 'backup';
  if (due && alertsOff && open('alerts')) return 'alerts';
  return null;
}

function ReminderCard() {
  const kind = useReminder();
  if (!kind) return null;
  const later = (
    <Button
      label="Later"
      size="md"
      variant="ghost"
      full={false}
      testID={`safety-later-${kind}`}
      onPress={() =>
        useApp.setState((d) => {
          d.device.remindLater = { ...d.device.remindLater, [kind]: Date.now() + LATER_MS };
        })
      }
    />
  );
  if (kind === 'words') {
    return (
      <SafetyCard icon="KeyRound" tint="sindoor" title="Make your recovery words" text="Without them, a forgotten PIN means erasing this phone’s Almari and every paper in it. It takes a minute and a pen." testID="safety-words">
        <Button label="Make them now" size="md" full={false} onPress={() => router.push('/settings/lock')} testID="safety-words-go" />
        {later}
      </SafetyCard>
    );
  }
  if (kind === 'kit') {
    return (
      <SafetyCard icon="QrCode" tint="almari" title="Make your Recovery Kit" text="If you lose this phone and have no other device, the kit is how you get your papers back. Print it or write it down, and keep it with your papers." testID="safety-kit">
        <Button label="Make it now" size="md" full={false} onPress={() => router.push('/settings/kit')} testID="safety-kit-go" />
        {later}
      </SafetyCard>
    );
  }
  if (kind === 'backup') {
    return (
      <SafetyCard icon="Download" tint="sindoor" title="Save a backup file" text="Your papers are kept on this phone only. If it is lost or reset, a backup file saved somewhere else is the only way to get them back." testID="safety-backup">
        <Button label="Save a backup" size="md" full={false} onPress={() => router.push('/settings/backup')} testID="safety-backup-go" />
        {later}
      </SafetyCard>
    );
  }
  return (
    <SafetyCard icon="Bell" tint="almari" title="Turn on reminders" text="Phone notifications are off for Almari, so papers about to expire and tasks due will not remind you." testID="safety-alerts">
      <Button
        label="Turn on"
        size="md"
        full={false}
        testID="safety-alerts-go"
        onPress={async () => {
          const status = await turnOnNotifications();
          if (status === 'on') toast('Reminders are on.', { tone: 'success' });
        }}
      />
      {later}
    </SafetyCard>
  );
}

export function SafetyCards() {
  const sample = useApp((s) => !!s.families[s.session.familyId ?? '']?.isSample);
  if (sample) return null;
  return (
    <>
      <RequestCards />
      <NoticeCard />
      <ReminderCard />
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md, marginBottom: space.lg },
  head: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  flex: { flex: 1, gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
