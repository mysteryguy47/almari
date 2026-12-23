/**
 * What shows instead of the app when this tab or device must not use the
 * saved data: another tab has Almari open (web), or the saved data could not
 * be read. Also says so when saving keeps failing.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { T } from '@/components/Text';
import { openAlmariHere, useTab } from '@/lib/one-tab';
import { useApp } from '@/store/app-store';
import { useSaveHealth } from '@/store/persist-storage';
import { toast } from '@/store/ui-store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

function Pane({ title, children, testID }: { title: string; children: ReactNode; testID: string }) {
  const { palette } = useTheme();
  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: palette.bg }]} testID={testID}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <T variant="display" align="center">{title}</T>
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Another tab or window of this browser has Almari open. */
export function OtherTabPane() {
  const [busy, setBusy] = useState(false);
  return (
    <Pane title="Almari is open in another tab" testID="other-tab">
      <T variant="body" color="ink2" align="center">
        Almari works in one tab or window at a time, so that two copies never overwrite each other&apos;s changes.
      </T>
      <Button
        label="Use Almari here"
        loading={busy}
        onPress={() => {
          setBusy(true);
          void openAlmariHere().finally(() => setBusy(false));
        }}
        testID="use-here"
      />
      <T variant="small" color="ink3" align="center">The other tab stops. Everything saved there is safe; only a form left half filled is not kept.</T>
    </Pane>
  );
}

/** The saved data could not be read: nothing is written over it, and the person decides. */
export function LoadFailedPane() {
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);
  const tryAgain = async () => {
    setBusy(true);
    // The problem screen stays until a read works (a good read clears the flag).
    await useApp.persist.rehydrate();
    setTries((n) => n + 1);
    setBusy(false);
  };
  const startAgain = async () => {
    await useApp.persist.getOptions().storage?.removeItem('almari-state');
    await useApp.persist.rehydrate();
    toast('Almari starts again on this device', { tone: 'info' });
  };
  return (
    <Pane title="Almari could not open its saved data" testID="load-failed">
      <T variant="body" color="ink2" align="center">
        Nothing was changed or deleted. This can happen when the device is short of space or busy. Try again, or restart the device and open Almari again.
      </T>
      <Button label="Try again" loading={busy} onPress={tryAgain} testID="load-retry" />
      {tries >= 2 ? (
        <View style={styles.choices}>
          <T variant="small" color="sindoor">
            If it still does not open, you can start again on this device. Families kept in the cloud come back when you sign in. Anything kept only on this device is lost.
          </T>
          <SlideToConfirm label="Slide to start again here" tone="sindoor" onConfirm={() => void startAgain()} confirmWord="ERASE" testID="load-start-again" />
        </View>
      ) : null}
    </Pane>
  );
}

/** Says when saving on this device fails (it keeps trying), and when it works again. */
export function useSaveProblemToasts() {
  const failing = useSaveHealth((s) => s.writeFailing);
  const told = useRef(false);
  useEffect(() => {
    if (failing) {
      told.current = true;
      toast('Almari could not save on this device. It keeps trying; free up some space if this stays.', { tone: 'warn' });
    } else if (told.current) {
      told.current = false;
      toast('Saved on this device again', { tone: 'success' });
    }
  }, [failing]);
}

/** Which screen the root shows instead of the app, if any. */
export function useStorageBlock(): 'other-tab' | 'load-failed' | 'checking' | null {
  const tab = useTab((s) => s.state);
  const loadFailed = useSaveHealth((s) => s.loadFailed);
  if (tab === 'elsewhere') return 'other-tab';
  if (loadFailed) return 'load-failed';
  if (tab === 'checking') return 'checking';
  return null;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 1, padding: space.xl, gap: space.lg, justifyContent: 'center', maxWidth: 520, width: '100%', alignSelf: 'center' },
  choices: { gap: space.md, marginTop: space.lg },
});
