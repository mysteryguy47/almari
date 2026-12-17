/**
 * Android settings Almari needs beyond what its libraries set (QA re-test N13, N20, N29).
 *
 * - Backups: Android's own backup copies the app's preferences files. SecureStore's rules leave out
 *   only its own file; the reminders library keeps the next reminders' texts ("Tomorrow: Renew
 *   Kavya car insurance") in another, so that one is left out too, for cloud backup and for moving
 *   to a new phone. The papers themselves were never in a backup.
 * - A font size changed in Android's settings no longer restarts Almari (which dropped a half-filled
 *   form back to the lock screen); the text is drawn again at the new size (components/Text.tsx).
 * - Leftovers of libraries Almari does not use are taken out: the push-message receiver here, and
 *   in app.json's blockedPermissions its permission (reminders are scheduled on the phone), the Play
 *   install-referrer permission and the launcher-badge permissions (Almari never sets a badge).
 *   Screenshot detection (DETECT_SCREEN_CAPTURE) stays: expo-screen-capture uses it on Android 14
 *   and later even though Almari only blocks screenshots, and the app crashed without it.
 */
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const NOT_BACKED_UP = ['SecureStore', 'expo.modules.notifications.SharedPreferencesNotificationsStore.xml'];

const excludes = (indent) => NOT_BACKED_UP.map((file) => `${indent}<exclude domain="sharedpref" path="${file}"/>`).join('\n');

const BACKUP_RULES = `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 11 and lower: only preferences, never SecureStore or the reminder texts. -->
<full-backup-content>
  <include domain="sharedpref" path="."/>
${excludes('  ')}
</full-backup-content>
`;

const EXTRACTION_RULES = `<?xml version="1.0" encoding="utf-8"?>
<!-- Android 12 and higher: only preferences, never SecureStore or the reminder texts. -->
<data-extraction-rules>
  <cloud-backup>
    <include domain="sharedpref" path="."/>
${excludes('    ')}
  </cloud-backup>
  <device-transfer>
    <include domain="sharedpref" path="."/>
${excludes('    ')}
  </device-transfer>
</data-extraction-rules>
`;

const RECEIVERS_REMOVED = ['com.google.firebase.iid.FirebaseInstanceIdReceiver'];

function withBackupRuleFiles(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(path.join(dir, 'almari_backup_rules.xml'), BACKUP_RULES);
      await fs.promises.writeFile(path.join(dir, 'almari_data_extraction_rules.xml'), EXTRACTION_RULES);
      return cfg;
    },
  ]);
}

function withManifestChanges(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$ = { ...manifest.$, 'xmlns:tools': 'http://schemas.android.com/tools' };
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(cfg.modResults);
    app.$['android:fullBackupContent'] = '@xml/almari_backup_rules';
    app.$['android:dataExtractionRules'] = '@xml/almari_data_extraction_rules';
    // The libraries' own rules would otherwise clash in the manifest merge.
    app.$['tools:replace'] = mergeList(app.$['tools:replace'], ['android:fullBackupContent', 'android:dataExtractionRules']);

    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(cfg.modResults);
    const changes = (activity.$['android:configChanges'] ?? '').split('|').filter(Boolean);
    if (!changes.includes('fontScale')) changes.push('fontScale');
    activity.$['android:configChanges'] = changes.join('|');

    const receivers = (app.receiver = app.receiver ?? []);
    for (const name of RECEIVERS_REMOVED) {
      if (!receivers.some((r) => r.$?.['android:name'] === name)) receivers.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
    }
    return cfg;
  });
}

function mergeList(existing, more) {
  const items = new Set((existing ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  for (const m of more) items.add(m);
  return [...items].join(',');
}

module.exports = function withAndroidHardening(config) {
  return withManifestChanges(withBackupRuleFiles(config));
};
