import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Avatar } from '@/components/Bits';
import { Button } from '@/components/Button';
import { SyncLine } from '@/components/CloudStatus';
import { Segmented } from '@/components/Fields';
import { useSignOut } from '@/components/SignOut';
import { Card, goHome, Row, Screen, Section } from '@/components/Layout';
import { T } from '@/components/Text';
import type { TextSizePref, ThemePref } from '@/domain/types';
import { useApp } from '@/store/app-store';
import { useAccount, useCtx } from '@/store/hooks';
import { useUi } from '@/store/ui-store';
import { space, TAB_BAR_HEIGHT } from '@/theme/tokens';

export default function Settings() {
  const ctx = useCtx();
  const account = useAccount();
  const theme = useApp((s) => s.device.theme);
  const setTheme = useApp((s) => s.setTheme);
  const textSize = useApp((s) => s.device.textSize ?? 'normal');
  const setTextSize = useApp((s) => s.setTextSize);
  const kitMade = useApp((s) => !!s.cloud?.kitCreatedAt);
  const kitUnsaid = useApp((s) => !s.cloud?.kitCreatedAt && !!s.cloud?.hasKit);
  const signedIn = useApp((s) => !!s.cloud);
  const hasLocal = useApp((s) => Object.values(s.families).some((f) => f.storage === 'local' && !f.isSample));
  const lastBackupAt = useApp((s) => s.device.lastBackupAt);
  const familyStorage = useApp((s) => (ctx ? (ctx.family.storage === 'local' ? 'This phone only' : s.device.cloudOnly?.[ctx.family.id] ? 'Cloud only' : 'This phone and the cloud') : ''));
  const signOut = useSignOut();
  const exitSample = useApp((s) => s.exitSample);
  if (!ctx) return null;
  const { family, viewer } = ctx;
  const sample = !!family.isSample;

  return (
    <Screen title="Settings" large back={false} bottomInset={TAB_BAR_HEIGHT} testID="settings">
      <Card style={styles.me}>
        <Avatar member={viewer} size={52} />
        <View style={styles.flex}>
          <T variant="heading">{viewer.fullName}</T>
          <T variant="small" color="ink2">{sample ? 'Sample family member' : account?.email ?? 'No account: on this phone only'}</T>
        </View>
      </Card>
      {!sample ? (
        <View style={styles.sync}>
          <SyncLine familyId={family.id} />
        </View>
      ) : null}

      <Section title="Look">
        <Segmented<ThemePref>
          testID="theme"
          value={theme}
          onChange={setTheme}
          options={[{ value: 'light', label: 'Din (Day)' }, { value: 'dark', label: 'Raat (Night)' }, { value: 'system', label: 'Like phone' }]}
        />
        <T variant="smallStrong" color="ink2">Text size</T>
        <Segmented<TextSizePref>
          testID="text-size"
          value={textSize}
          onChange={setTextSize}
          options={[{ value: 'normal', label: 'Normal' }, { value: 'large', label: 'Bada text' }]}
        />
        <T variant="small" color="ink3">Bada text makes words bigger and darker, and buttons easier to tap, on this phone only.</T>
      </Section>

      <Section title="Family">
        <Card padded={false}>
          <Row title={family.name} subtitle={`${family.members.length} ${family.members.length === 1 ? 'member' : 'members'} · personal papers ${family.personalSharing === 'private' ? 'private' : 'shared'}`} icon="House" tint="inland" onPress={() => router.push('/settings/family')} testID="settings-family" />
          <Row title="Your families" subtitle="Switch, or start another (up to 3)" icon="Users" tint="almari" divider onPress={() => router.push('/settings/families')} />
          {!sample ? <Row title="Where papers are kept" subtitle={familyStorage} icon={family.storage === 'local' ? 'Smartphone' : 'Cloud'} tint="inland" divider onPress={() => router.push('/settings/storage')} testID="settings-storage" /> : null}
          <Row title="Reminders" subtitle="What you are told about, and when" icon="Bell" tint="haldi" divider onPress={() => router.push('/settings/reminders')} testID="settings-reminders" />
          <Row title="Activity" subtitle="Who added, changed or deleted what" icon="Activity" tint="stamp" divider onPress={() => router.push('/settings/activity')} />
          <Row title="Recently deleted" subtitle="Restore anything for 30 days" icon="Trash" tint="sindoor" divider onPress={() => router.push('/settings/deleted')} />
        </Card>
      </Section>

      <Section title="You and this phone">
        <Card padded={false}>
          {!sample && !signedIn ? <Row title="Back up to the cloud" subtitle="Create an account: papers stay locked, and come back on a new phone" icon="Cloud" tint="almari" onPress={() => router.push('/auth/sign-up')} testID="settings-backup" /> : null}
          {hasLocal ? (
            <Row title="Backup file" subtitle={lastBackupAt ? `A second copy of phone-only families. Last saved ${new Date(lastBackupAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.` : 'A second copy of phone-only families, kept somewhere else'} icon="Download" tint={lastBackupAt ? 'almari' : 'haldi'} divider onPress={() => router.push('/settings/backup')} testID="settings-backup-file-row" />
          ) : null}
          {!sample && signedIn ? <Row title="Sign-in" subtitle={account?.google ? (account.hasPassword ? 'Google and password' : 'Google. Add a password too?') : 'Email and password'} icon="Mail" tint="inland" onPress={() => router.push('/settings/sign-in')} testID="settings-sign-in" /> : null}
          {!sample ? <Row title="App lock" subtitle="PIN and fingerprint" icon="Lock" tint="stamp" divider onPress={() => router.push('/settings/lock')} /> : null}
          {!sample && signedIn ? <Row title="Recovery Kit" subtitle={kitMade ? 'Made. Keep it in the almari.' : kitUnsaid ? 'Not finished. Are its words on paper?' : 'Not made yet. It lets you back in if you lose every phone.'} icon="QrCode" tint={kitMade ? 'almari' : 'haldi'} divider onPress={() => router.push('/settings/kit')} testID="settings-kit" /> : null}
          {!sample && signedIn ? <Row title="Devices" subtitle="Where your family is signed in. Remove a lost phone." icon="Smartphone" tint="inland" divider onPress={() => router.push('/settings/devices')} testID="settings-devices" /> : null}
          <Row title="About Almari" subtitle="How your papers are locked, what is coming, the fine print" icon="Info" tint="almari" divider={!sample} onPress={() => router.push('/settings/about')} />
          {!sample && signedIn ? <Row title="Delete account" subtitle="In the app, any time" icon="Trash" danger divider onPress={() => router.push('/settings/account')} /> : null}
        </Card>
      </Section>

      {sample || signedIn ? (
        <Button
          label={sample ? 'Leave the sample family' : 'Sign out'}
          variant="secondary"
          icon="LogOut"
          testID="sign-out"
          onPress={async () => {
            if (sample) {
              exitSample();
              useUi.getState().lock();
              return goHome();
            }
            signOut.start();
          }}
        />
      ) : null}
      {signOut.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  me: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  sheet: { paddingBottom: space.md },
  sync: { marginBottom: space.xxl, paddingHorizontal: space.sm },
});
