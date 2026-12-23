// Must come first: fills in what Android's JavaScript engine lacks (no-op on the web).
import '@/lib/polyfills';

import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { DeviceRequestsHost } from '@/components/DeviceRequests';
import { AppLock, BehindLock, LockGate, lockIfAwayLong, ReauthHost } from '@/components/Security';
import { LoadFailedPane, OtherTabPane, useSaveProblemToasts, useStorageBlock } from '@/components/StorageGate';
import { ToastHost } from '@/components/Toast';
import { VaultLock } from '@/components/VaultLock';
import { useApp, viewerIdOf } from '@/store/app-store';
import { useUi } from '@/store/ui-store';
import * as vault from '@/store/vault';
import { startVaultSync } from '@/store/vault-sync';
import { useAppFonts } from '@/lib/app-fonts';
import { startNotifications } from '@/lib/notify';
import { guardNavigation } from '@/lib/navigation-guard';
import { guardScreen } from '@/lib/screen-guard';
import { checkStorageSafety } from '@/lib/storage-safety';
import { resumeSession } from '@/sync/account';
// Registers what happens after this device changes a family's key (new invite links), before any sync runs.
import '@/sync/actions';
import { startPaperCache } from '@/lib/paper-cache';
import { bringDraftBack } from '@/lib/paper-draft';
import { useRouterKept } from '@/lib/router-kept';
import { cloudConfigured, startCloud, useSyncStatus } from '@/sync/runtime';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

SplashScreen.preventAutoHideAsync().catch(() => undefined);
// A tap while Android rebuilds the screen must not close the app (see navigation-guard).
guardNavigation();

/**
 * The web vault (report H1): 'locked' while the PIN must open the saved data, which nothing
 * can read until then; 'opening' from the right PIN until the data has loaded.
 */
function useVaultGate(): { gate: 'checking' | 'locked' | 'opening' | 'open'; opened: () => void } {
  const [gate, setGate] = useState<'checking' | 'locked' | 'opening' | 'open'>(vault.VAULT_LOCK ? 'checking' : 'open');
  useEffect(() => {
    if (!vault.VAULT_LOCK) return;
    vault
      .startVault()
      .then((info) => setGate(info.locked ? 'locked' : 'open'))
      // The saved data cannot be read: loading it fails the same way and says so (LoadFailedPane).
      .catch(() => setGate('open'));
  }, []);
  return {
    gate,
    opened: () => {
      // The PIN was just typed: the app's own lock need not ask again.
      useUi.getState().unlock();
      setGate('opening');
    },
  };
}

/** How long "Opening" waits for a cloud-only family to arrive before showing the app anyway. */
const CLOUD_WAIT_MS = 20_000;

/**
 * Web, just after the PIN: a family kept "cloud only" is saved on this device as an empty shell
 * and loads from the server once the vault is open. Until it arrives (or the sync stops, or
 * 20 seconds pass), keep "Opening" up, so the screen the person opened is not drawn without
 * its family and sent Home.
 */
function useWaitingForCloud(gate: string): boolean {
  const hydrated = useApp((s) => s.hydrated);
  const emptyShell = useApp((s) => Object.keys(s.device.cloudOnly ?? {}).some((id) => s.families[id] && s.families[id].members.length === 0));
  const sync = useSyncStatus((s) => s.state);
  const [timedOut, setTimedOut] = useState(false);
  const waiting = gate === 'opening' && hydrated && emptyShell && !timedOut && sync !== 'offline' && sync !== 'error' && sync !== 'signed-out';
  useEffect(() => {
    if (!waiting) return;
    // Counted from the PIN (when waiting starts), not from page load.
    const t = setTimeout(() => setTimedOut(true), CLOUD_WAIT_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  return waiting;
}

export default function RootLayout() {
  useState(lockIfAwayLong);
  useRouterKept();
  const [fontsLoaded, fontError] = useAppFonts();
  const hydrated = useApp((s) => s.hydrated);
  const { gate, opened } = useVaultGate();
  // Another tab has Almari open, or the saved data could not be read: show that instead of the app.
  const block = useStorageBlock();
  const fontsReady = fontsLoaded || !!fontError;
  const waitingForCloud = useWaitingForCloud(gate);
  const ready = fontsReady && hydrated && !block && !waitingForCloud;
  // Once the PIN has opened the vault, a failed load shows its own screen (LoadFailedPane), not "Opening" for ever.
  const vaultLock = fontsReady && block !== 'other-tab' && !ready && (gate === 'locked' || (gate === 'opening' && block !== 'load-failed'));
  const shown = fontsReady && (ready || vaultLock || block === 'other-tab' || block === 'load-failed');
  useSaveProblemToasts();

  useEffect(() => {
    if (!shown) return;
    SplashScreen.hideAsync().catch(() => undefined);
    // The web app's boot screen (public/index.html) fades out once the first screen is drawn.
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const boot = document.getElementById('boot');
      if (boot) {
        requestAnimationFrame(() => boot.classList.add('gone'));
        setTimeout(() => boot.remove(), 600);
      }
    }
  }, [shown]);

  // Unlocked copies of papers in the phone's cache: cleared at start and when the app locks (re-test N14).
  useEffect(() => startPaperCache(), []);

  useEffect(() => {
    // Once saved data has loaded: check the sign-in is still good, then keep the family in sync.
    if (!hydrated || block || !cloudConfigured()) return;
    startCloud();
    resumeSession().catch((e) => console.warn('Could not check the sign-in', e));
  }, [hydrated, block]);

  useEffect(() => {
    // After the cloud is watching (the effect above), so these changes are sent to the family too:
    // the 30-day clean-up of Recently deleted (report M8), and private numbers off profiles (M7).
    if (!hydrated || block) return;
    useApp.getState().purgeDeleted();
    useApp.getState().unsharePrivateNumbers();
  }, [hydrated, block]);

  useEffect(() => {
    // Web: keeps the vault's locks (PIN, recovery words, account) in step with the app.
    if (!hydrated || block) return;
    return startVaultSync();
  }, [hydrated, block]);

  useEffect(() => {
    // Reminders: on Android scheduled on the phone, on the web as empty pushes (notify.web.ts). Starts once the screens exist,
    // so a tap on a notification that opened the app can go straight to its paper or task.
    if (!ready) return;
    return startNotifications();
  }, [ready]);

  useEffect(() => {
    // A paper was being added when Android closed Almari behind the camera: its form opens again, behind the PIN.
    if (!ready) return;
    const state = useApp.getState();
    const family = state.session.familyId ? state.families[state.session.familyId] : undefined;
    const viewerId = viewerIdOf(state);
    void bringDraftBack(family && viewerId ? { family, viewerId } : undefined, (params) => router.push({ pathname: '/doc/new', params }));
  }, [ready]);

  useEffect(() => {
    // On the web (the iPhone app), ask the browser to keep our storage.
    if (Platform.OS === 'web') checkStorageSafety().catch(() => undefined);
    // On Android, no screenshots, recordings or previews in the recent-apps view.
    guardScreen();
  }, []);

  if (!shown) return null;
  if (vaultLock) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <ThemeProvider>
            <VaultLock opening={gate === 'opening'} onOpened={opened} />
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    );
  }
  if (!ready) {
    return (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <ThemeProvider>
            {block === 'other-tab' ? <OtherTabPane /> : <LoadFailedPane />}
            <ToastHost />
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    );
  }
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <BehindLock>
            <ThemedStack />
          </BehindLock>
          <AppLock />
          <ReauthHost />
          <DeviceRequestsHost />
          <ToastHost />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ThemedStack() {
  const { palette, scheme } = useTheme();
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.bg }, animation: 'slide_from_right' }}
        // Every screen goes through the lock: on the web a locked app draws no screen at all.
        screenLayout={({ route, children }) => <LockGate routeName={route.name}>{children}</LockGate>}
      />
    </>
  );
}
