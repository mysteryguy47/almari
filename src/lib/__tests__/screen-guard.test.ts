/** Android: every page is closed to screenshots and the recent-apps view from the moment it is built. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const module = join(__dirname, '../../../modules/almari-clock');

test('the flag is set on every page Android builds, not only on the first', () => {
  // Expo finds the class by its file name and this import, and calls it as each page is created.
  const src = readFileSync(join(module, 'android/src/main/java/expo/modules/almariclock/AlmariClockPackage.kt'), 'utf8');
  expect(src).toMatch(/^import expo\.modules\.core\.interfaces\.Package$/m);
  expect(src).toMatch(/class AlmariClockPackage : Package/);
  expect(src).toMatch(/override fun onCreate\(activity: Activity[^{]*\{\s*activity\.window\.addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/);
  expect(JSON.parse(readFileSync(join(module, 'expo-module.config.json'), 'utf8')).platforms).toContain('android');
});
