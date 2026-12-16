import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import {
  NOTIFY_AVAILABLE, notifyBlocker, notifyStatus, turnOffNotifications, turnOnNotifications, type NotifyBlocker, type NotifyStatus,
} from '@/lib/notify';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Card, Row } from './Layout';
import { T } from './Text';

const WEB = Platform.OS === 'web';

const BLOCKED: Record<NotifyBlocker, { title: string; subtitle: string }> = {
  install: {
    title: 'Reminders need Almari on your Home Screen',
    subtitle: 'On iPhone, Safari sends reminders only to apps added to the Home Screen: tap Share, then Add to Home Screen, and open Almari from there.',
  },
  account: {
    title: 'Reminders in this browser need an account',
    subtitle: 'Sign in to an Almari account to get reminders here when Almari is closed. Until then they show on Home and on this screen.',
  },
  unsupported: {
    title: 'This browser cannot show reminders',
    subtitle: 'Reminders show on Home and on this screen. Chrome, Edge, Firefox and Safari can show them when Almari is closed.',
  },
};

/** Whether this device shows reminders as notifications, and the way to turn them on (Android, and web push). */
export function NotifyCard() {
  const [status, setStatus] = useState<NotifyStatus | null>(null);
  const [blocker, setBlocker] = useState<NotifyBlocker | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!NOTIFY_AVAILABLE) return;
    const check = () => {
      setBlocker(notifyBlocker());
      notifyStatus().then(setStatus).catch(() => undefined);
    };
    check();
    // Coming back from the system settings: show what was chosen there.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') check();
    });
    return () => sub.remove();
  }, []);

  if (!NOTIFY_AVAILABLE || !status) return null;
  if (blocker) {
    const b = BLOCKED[blocker];
    return (
      <Card padded={false} style={styles.card}>
        <Row title={b.title} icon="BellOff" tint="haldi" testID={`notify-blocked-${blocker}`} />
        <T variant="small" color="ink2" style={styles.note}>{b.subtitle}</T>
      </Card>
    );
  }
  const on = status === 'on';
  const run = async (what: () => Promise<NotifyStatus | void>) => {
    setBusy(true);
    setProblem(null);
    // A browser that has just started can take half a minute to give a push address.
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const next = await what();
      setStatus(next ?? (await notifyStatus()));
    } catch (e) {
      console.warn('Could not change reminders', e);
      setProblem('That did not work. Check the internet and try again.');
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setBusy(false);
    }
  };
  // Row subtitles show two lines at most: the short line there, the rest as a note below.
  const [subtitle, note] = on
    ? WEB
      ? ['Quiet hours 10 pm to 8 am.', 'A note says only that something needs you; Almari shows what once it is open.']
      : ['Quiet hours 10 pm to 8 am. They name the paper or task, never its number.', null]
    : status === 'blocked' && WEB
      ? ['This browser was told not to show them.', 'Allow notifications for this site in the browser’s site settings, then come back here.']
      : WEB
        ? ['Hear about expiries, bills and tasks when Almari is closed.', 'Only the times go to Almari’s server, never what they are about.']
        : ['Turn them on to hear about expiries, bills and tasks even when Almari is closed.', null];
  return (
    <Card padded={false} style={styles.card}>
      <Row
        title={on ? `${WEB ? 'Browser' : 'Phone'} notifications are on` : `${WEB ? 'Browser' : 'Phone'} notifications are off`}
        subtitle={subtitle}
        icon={on ? 'Bell' : 'BellOff'}
        tint={on ? 'almari' : 'haldi'}
        testID="notify-status"
      />
      {slow ? (
        <T variant="small" color="ink2" style={styles.note} testID="notify-slow">Waiting for the browser. The first time can take up to a minute.</T>
      ) : problem ?? note ? (
        <T variant="small" color={problem ? 'sindoor' : 'ink2'} style={styles.note} testID={problem ? 'notify-problem' : undefined}>{problem ?? note}</T>
      ) : null}
      {!on && !(WEB && status === 'blocked') ? (
        <View style={styles.action}>
          <Button
            label={status === 'blocked' ? 'Open settings' : 'Turn on'}
            variant="secondary"
            size="md"
            loading={busy}
            testID="notify-turn-on"
            onPress={() => run(turnOnNotifications)}
          />
        </View>
      ) : null}
      {on && WEB ? (
        <View style={styles.action}>
          <Button label="Turn off" variant="ghost" size="md" loading={busy} testID="notify-turn-off" onPress={() => run(turnOffNotifications)} />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: space.xxl },
  action: { paddingHorizontal: space.lg, paddingBottom: space.lg },
  note: { paddingHorizontal: space.lg, paddingBottom: space.lg, marginTop: -space.sm },
});
