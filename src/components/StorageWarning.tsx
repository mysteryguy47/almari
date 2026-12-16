/**
 * On the web: when the browser has not promised to keep Almari's storage and
 * a family is kept on this device only, say so on Home, with what to do.
 * On an iPhone not yet using the Home Screen app, a steady hint to add it.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';

import { IconTile } from '@/components/Bits';
import { Icon } from '@/components/Icon';
import { Button } from '@/components/Button';
import { Card } from '@/components/Layout';
import { T } from '@/components/Text';
import { backupFamilies } from '@/lib/backup';
import { BACKUP_NUDGE_MS, useStorageSafety } from '@/lib/storage-safety';
import { useApp } from '@/store/app-store';
import { space } from '@/theme/tokens';

/** The phone-only families the storage warning is about, or none when it is not shown. */
function useWarnedFamilies(): string[] {
  const { persisted } = useStorageSafety();
  const names = useApp(useShallow((s) => backupFamilies(s.families).map((f) => f.name)));
  const lastBackupAt = useApp((s) => s.device.lastBackupAt);
  const [openedAt] = useState(() => Date.now());
  if (Platform.OS !== 'web' || persisted !== false || !names.length) return [];
  if (lastBackupAt && openedAt - lastBackupAt < BACKUP_NUDGE_MS) return [];
  return names;
}

export function StorageWarning() {
  const { installed } = useStorageSafety();
  const names = useWarnedFamilies();
  if (!names.length) return <InstallHint />;
  const which = names.length === 1 ? names[0] : 'Your families';
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <IconTile icon="TriangleExclamationPoint" tint="sindoor" size={36} />
        <View style={styles.flex}>
          <T variant="bodyStrong">This browser may clear Almari</T>
          <T variant="small" color="ink2" testID="storage-warning">
            {which} {names.length === 1 ? 'is' : 'are'} kept on this device only, and this browser has not promised to keep {names.length === 1 ? 'it' : 'them'}.
            {installed ? ' It can clear site data when the device is short of space.' : ' Safari clears sites that are not on the Home Screen after 7 days without a visit.'}
          </T>
          {!installed ? (
            <T variant="small" color="ink2">On iPhone: tap Share, then Add to Home Screen, and open Almari from there.</T>
          ) : null}
        </View>
      </View>
      <View style={styles.actions}>
        <Button label="Save a backup file" icon="Download" size="md" full={false} onPress={() => router.push('/settings/backup')} testID="storage-warning-backup" />
        <Button label="Back up to the cloud" size="md" variant="ghost" full={false} onPress={() => router.push('/auth/sign-up')} testID="storage-warning-cloud" />
      </View>
    </Card>
  );
}

/**
 * iPhone Safari keeps a site's data only while it is visited, and sends reminders only to Home Screen
 * apps: until Almari is opened from the Home Screen, Home says so and shows how. It stays until then.
 */
function InstallHint() {
  const { ios, installed } = useStorageSafety();
  const sample = useApp((s) => !!s.families[s.session.familyId ?? '']?.isSample);
  if (Platform.OS !== 'web' || !ios || installed || sample) return null;
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <IconTile icon="Smartphone" tint="almari" size={36} />
        <View style={styles.flex}>
          <T variant="bodyStrong" testID="install-hint">Add Almari to your Home Screen</T>
          <T variant="small" color="ink2">On iPhone, that keeps your papers safe on this phone, opens Almari like an app, and lets reminders reach you.</T>
          <View style={styles.how}>
            <Icon name="Share" size={18} color="ink2" />
            <T variant="small" color="ink2" style={styles.flex}>In Safari, tap Share (this sign, at the bottom), then Add to Home Screen. Open Almari from there.</T>
          </View>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  how: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, marginTop: 2 },
  card: { gap: space.md, marginBottom: space.lg },
  head: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  flex: { flex: 1, gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
