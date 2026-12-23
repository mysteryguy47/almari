/**
 * The app lock ("Kaun hai?") and the fingerprint-or-PIN re-check used before
 * showing secrets.
 *
 * - Wrong PINs never sign anyone out and never unlock anything: after five,
 *   the pad waits (30 seconds, then 5 minutes, then an hour each time).
 * - "Forgot your PIN?" sets a new PIN only after proof: signing in again as
 *   the same account, or the 12 recovery words of a family kept on this phone
 *   only. Otherwise the only way on is to erase Almari from this device.
 * - On the web the PIN also locks the saved data (VaultLock, vault.web.ts): opening Almari
 *   asks for it before anything is decrypted, and locking again reloads the page. This lock
 *   is then only for web devices from before that, until their first unlock, and for Android.
 *   Nothing is drawn behind it on the web (see LockGate).
 */
import { router, usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { AppState, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';

import { weakPinReason } from '@/domain/family-rules';
import { maskEmail } from '@/domain/validation';
import { normaliseKitWords, validRecoveryWords } from '@/lib/crypto';
import { checkFingerprint, enrolFingerprint, fingerprintAvailable, forgetFingerprint } from '@/lib/fingerprint';
import { useMotion } from '@/lib/motion';
import { ensureReauth } from '@/lib/reauth';
import { activePinReset, pinWaitNow, useApp } from '@/store/app-store';
import { useAppLockShowing } from '@/store/hooks';
import { flushSaves } from '@/store/persist-storage';
import * as vault from '@/store/vault';
import { LOCK_AFTER_BACKGROUND_MS, toast, useUi } from '@/store/ui-store';
import { signIn, signOutAndForget } from '@/sync/account';
import { LARGE_TAP, useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { GoogleButton } from './AuthBits';
import { Button } from './Button';
import { TextField } from './Fields';
import { PinPad } from './PinPad';
import { Sheet } from './Sheet';
import { SlideToConfirm } from './SlideToConfirm';
import { T } from './Text';

const FINGERPRINT_CHANGED = 'Fingerprints on this phone changed, so fingerprint unlock is off. Enter your PIN. You can turn it on again in Settings → App lock.';

/** A fingerprint that opens the Keystore key, or why not. A changed set of fingerprints turns it off. */
async function tryFingerprint(prompt: string): Promise<'ok' | 'cancelled' | 'changed'> {
  const result = await checkFingerprint(prompt, useApp.getState().device.biometricCheck);
  if (result === 'changed') {
    useApp.getState().setBiometrics(false);
    await forgetFingerprint();
  }
  return result;
}

/**
 * Turns fingerprint unlock on or off (re-test N12, N43). On asks for the PIN first, unless it was
 * chosen a moment ago, then for one fingerprint, which keeps the secret behind it.
 */
export async function setFingerprintUnlock(on: boolean, { askPin = true }: { askPin?: boolean } = {}): Promise<boolean> {
  if (!on) {
    useApp.getState().setBiometrics(false);
    await forgetFingerprint();
    return true;
  }
  if (askPin && !(await ensureReauth('Turn on fingerprint unlock', { fresh: true }))) return false;
  const check = await enrolFingerprint('Turn on fingerprint unlock');
  if (!check) {
    toast('Fingerprint unlock is still off.', { tone: 'info' });
    return false;
  }
  useApp.getState().setBiometrics(true, check);
  return true;
}

/** "28 seconds", "5 minutes", "1 hour". */
export function waitText(ms: number): string {
  if (ms < 60_000) {
    const s = Math.max(1, Math.ceil(ms / 1000));
    return `${s} second${s === 1 ? '' : 's'}`;
  }
  if (ms < 3_600_000) {
    const m = Math.ceil(ms / 60_000);
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  return '1 hour';
}

/** The current time, ticking once a second while `active`. */
function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Checks a PIN, and keeps the pad waiting while wrong PINs require it. */
function usePinCheck(onOk: () => void) {
  const verifyPin = useApp((s) => s.verifyPin);
  const device = useApp(useShallow((s) => ({ pinFailures: s.device.pinFailures, pinWait: s.device.pinWait, pinWaitUntil: s.device.pinWaitUntil })));
  useClock(!!(device.pinWait || device.pinWaitUntil));
  const left = pinWaitNow(device);
  const [message, setMessage] = useState<string>();
  const submit = async (pin: string) => {
    const result = await verifyPin(pin);
    if (result.status === 'ok') {
      setMessage(undefined);
      onOk();
      return true;
    }
    if (result.status === 'wait') {
      setMessage(undefined); // the wait itself is the message
      return false;
    }
    setMessage(result.attemptsLeft === 1 ? 'Wrong PIN. One more and Almari makes you wait.' : `Wrong PIN. ${result.attemptsLeft} tries left.`);
    return false;
  };
  const waiting = left > 0;
  return {
    submit,
    waiting,
    message: waiting ? `Too many wrong PINs. Try again in ${waitText(left)}. Nothing was deleted.` : message,
  };
}

/** Whether this device has a family worth locking: any but the sample. */
export { useAppLockShowing };

/** "Forgot your PIN?" is waiting for the account to sign in again (not yet done). */
function useResetPending(): boolean {
  return useApp((s) => {
    const reset = activePinReset(s.device);
    return !!reset && !reset.verified;
  });
}

/**
 * While a PIN reset waits for the sign-in, the sign-in pages (and the page
 * Google or a password-reset link comes back to) may show over the lock.
 * Nothing else does.
 */
const isAuthRoute = (name: string) => name === 'auth' || name.startsWith('auth/') || name.startsWith('/auth');

/**
 * Wraps every screen of the app. On the web, while the app is locked, a
 * screen draws nothing at all: the family's papers are not on the page to
 * be selected, copied or uncovered with the browser's developer tools. (On
 * Android the screens stay as they were under the lock, so a half-typed form
 * survives a minute in the background; the system keeps other apps from
 * reading them, and BehindLock hides them from accessibility services.)
 */
export function LockGate({ routeName, children }: { routeName: string; children: ReactNode }) {
  const showing = useAppLockShowing();
  const resetPending = useResetPending();
  if (Platform.OS !== 'web' || !showing) return children;
  if (resetPending && isAuthRoute(routeName)) return children;
  return null;
}

/**
 * The screens under the PIN screen. While it shows, they are hidden from
 * screen readers and from Android accessibility services, which could
 * otherwise read the family's papers through the lock. They take no touches
 * or keyboard focus either (on Android a text field under the lock was focused
 * at start and could be typed into), and any field that had the keyboard loses it.
 */
export function BehindLock({ children }: { children: ReactNode }) {
  const showing = useAppLockShowing();
  const resetPending = useResetPending();
  const pathname = usePathname();
  // While a PIN reset waits for the sign-in, the lock steps aside for the sign-in pages (AppLock below).
  const hidden = showing && !(resetPending && isAuthRoute(pathname));
  useEffect(() => {
    if (!hidden) return;
    // React Native for the web has no TextInput.State: there the browser knows what has focus.
    if (Platform.OS === 'web') (globalThis.document?.activeElement as HTMLElement | null)?.blur?.();
    else TextInput.State.currentlyFocusedInput()?.blur();
    Keyboard.dismiss();
  }, [hidden]);
  return (
    <View
      // Out of the layout while locked, yet still mounted, so a half-filled form survives:
      // Android cannot give keyboard focus (Tab, a hardware keyboard) to anything in it.
      style={[styles.behind, hidden ? styles.gone : null]}
      pointerEvents={hidden ? 'none' : 'auto'}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      aria-hidden={hidden || undefined}
    >
      {children}
    </View>
  );
}

type Pane = 'pin' | 'forgot' | 'sign-in' | 'words' | 'erase';

/** Covers the app until the PIN or fingerprint; re-locks after a minute in the background. */
export function AppLock() {
  const lock = useUi((s) => s.lock);
  const markBackground = useUi((s) => s.markBackground);
  const showing = useAppLockShowing();
  const resetPending = useResetPending();
  const resetVerified = useApp((s) => !!activePinReset(s.device)?.verified);
  const pathname = usePathname();
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const motion = useMotion();
  const [pane, setPane] = useState<Pane>(resetPending ? 'sign-in' : 'pin');
  const [wordsOk, setWordsOk] = useState(false);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') markBackground(Date.now());
      if (state === 'active') {
        const since = useUi.getState().backgroundAt;
        if (!since || Date.now() - since <= LOCK_AFTER_BACKGROUND_MS) return;
        // The web with its vault locked by the PIN (report H1): save, then reload, which drops
        // everything decrypted; the PIN opens it again before anything loads.
        // The PIN screen covers the page first, so nothing shows while that is on its way.
        lock();
        if (vault.VAULT_LOCK && vault.hasPin() && useApp.getState().device.pinHash) void vault.lockNow(flushSaves);
      }
    });
    return () => sub.remove();
  }, [lock, markBackground]);

  if (!showing) return null;
  // The sign-in pages step in front while a PIN reset waits for the sign-in.
  if (resetPending && isAuthRoute(pathname)) return null;

  const body = resetVerified || wordsOk
    ? <NewPinPane />
    : pane === 'forgot' ? <ForgotPane onPick={setPane} />
    : pane === 'sign-in' ? <SignInAgainPane onBack={() => setPane('forgot')} />
    : pane === 'words' ? <WordsPane onBack={() => setPane('forgot')} onOk={() => setWordsOk(true)} />
    : pane === 'erase' ? <ErasePane onBack={() => setPane('forgot')} />
    : <PinPane onForgot={() => setPane('forgot')} />;

  return (
    <Animated.View
      entering={motion ? FadeIn.duration(120) : undefined}
      exiting={motion ? FadeOut.duration(200) : undefined}
      style={[StyleSheet.absoluteFill, styles.lock, { backgroundColor: palette.bg, paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.lg }]}
      accessibilityViewIsModal
      aria-modal
      testID="app-lock"
    >
      {body}
    </Animated.View>
  );
}

function LockHead({ title, line }: { title: string; line: string }) {
  return (
    <View style={styles.lockHead}>
      <T variant="display" align="center">{title}</T>
      <T variant="body" color="ink2" align="center">{line}</T>
    </View>
  );
}

function PinPane({ onForgot }: { onForgot: () => void }) {
  const unlock = useUi((s) => s.unlock);
  const locked = useUi((s) => s.locked);
  const biometrics = useApp((s) => s.device.biometrics);
  const noteUnlocked = useApp((s) => s.noteUnlocked);
  const [bioReady, setBioReady] = useState(false);
  const [bioMessage, setBioMessage] = useState<string>();
  const { submit, message, waiting } = usePinCheck(unlock);

  useEffect(() => {
    fingerprintAvailable().then((ok) => setBioReady(ok && biometrics));
  }, [biometrics]);

  const fingerprint = () =>
    tryFingerprint('Unlock your family vault').then((result) => {
      if (result === 'changed') setBioMessage(FINGERPRINT_CHANGED);
      if (result !== 'ok') return;
      noteUnlocked();
      unlock();
    });

  useEffect(() => {
    if (locked && bioReady) void fingerprint();
    // Ask once each time the lock appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked, bioReady]);

  return (
    <View style={styles.pane}>
      {/* Nothing about whose phone or family it is before the PIN (re-test N33). */}
      <LockHead title="Kaun hai?" line="Almari is locked. Enter your PIN." />
      <PinPad testID="lock-pin" onSubmit={submit} message={message ?? bioMessage} disabled={waiting} onBiometric={bioReady ? fingerprint : undefined} />
      {/* A full 48 dp target, not a 20 dp line of text (re-test N28). */}
      <Pressable onPress={onForgot} accessibilityRole="button" style={styles.forgot} testID="forgot-pin">
        <T variant="smallStrong" color="accent" align="center">Forgot your PIN?</T>
      </Pressable>
    </View>
  );
}

function ForgotPane({ onPick }: { onPick: (pane: Pane) => void }) {
  const cloud = useApp((s) => s.cloud);
  const hasWords = useApp((s) => !!s.device.recoveryHash);
  const startPinReset = useApp((s) => s.startPinReset);
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <LockHead title="Forgot your PIN?" line="Wrong PINs only make you wait a little. Nothing is ever deleted by them." />
      <View style={styles.choices}>
        {cloud ? (
          <Button
            label={`Sign in again as ${maskEmail(cloud.email)}`}
            icon="LogIn"
            testID="forgot-sign-in"
            onPress={() => {
              startPinReset(cloud.userId);
              onPick('sign-in');
            }}
          />
        ) : null}
        {hasWords ? <Button label="Use my 12 recovery words" icon="KeyRound" variant={cloud ? 'secondary' : 'primary'} testID="forgot-words" onPress={() => onPick('words')} /> : null}
        {!cloud && !hasWords ? (
          <T variant="small" color="ink2">
            This family is kept on this phone only and has no recovery words, so the PIN is the only way in. Try again after the wait, or erase Almari from this phone and start again.
          </T>
        ) : null}
        <Button label="Erase Almari on this device" icon="Trash" variant="ghost" testID="forgot-erase" onPress={() => onPick('erase')} />
        <Button label="Back to the PIN" variant="secondary" testID="forgot-back" onPress={() => onPick('pin')} />
      </View>
    </ScrollView>
  );
}

function SignInAgainPane({ onBack }: { onBack: () => void }) {
  const cloud = useApp((s) => s.cloud);
  const cancelPinReset = useApp((s) => s.cancelPinReset);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!cloud) return null;

  const back = () => {
    cancelPinReset();
    onBack();
  };

  const submit = async () => {
    if (!password) return setMessage('Please enter your password');
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await signIn(cloud.email, password);
      if (result.status === 'ok') return; // the lock screen now asks for a new PIN
      setMessage(
        result.status === 'wrong' ? 'Wrong password. If you signed up with Google, use Continue with Google.'
          : result.status === 'unconfirmed' ? 'Confirm your email first: open the link we sent when you signed up.'
          : result.message,
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <LockHead title="Sign in again" line={`Sign in as ${maskEmail(cloud.email)} to choose a new PIN. Another account cannot open this family.`} />
        <View style={styles.choices}>
          {cloud.google ? <GoogleButton onSignedIn={() => undefined} /> : null}
          {cloud.hasPassword ? (
            <>
              <TextField label="Password" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmitEditing={submit} testID="reset-password" />
              {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite">{message}</T> : null}
              <Button label="Sign in" onPress={submit} loading={busy} testID="reset-sign-in" />
              <T variant="smallStrong" color="accent" accessibilityRole="link" onPress={() => router.push('/auth/forgot')}>Forgot password?</T>
            </>
          ) : null}
          <Button label="Back" variant="secondary" onPress={back} testID="reset-back" />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function WordsPane({ onBack, onOk }: { onBack: () => void; onOk: () => void }) {
  const checkRecoveryWords = useApp((s) => s.checkRecoveryWords);
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const words = normaliseKitWords(text);
    if (words.length !== 12) return setMessage(`Type all 12 words, in order. You typed ${words.length}.`);
    if (!validRecoveryWords(words)) return setMessage('One of these words is misspelt or in the wrong place. Check them against your paper.');
    setBusy(true);
    const ok = await checkRecoveryWords(words.join(' '));
    setBusy(false);
    if (!ok) return setMessage('These are not the recovery words for this phone.');
    onOk();
  };
  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <LockHead title="Your recovery words" line="Type the 12 words you wrote down when you set the PIN, in order." />
        <View style={styles.choices}>
          <TextField label="12 recovery words" value={text} onChangeText={setText} multiline privateText testID="recovery-words" />
          {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite">{message}</T> : null}
          <Button label="Check the words" onPress={submit} loading={busy} testID="recovery-check" />
          <Button label="Back" variant="secondary" onPress={onBack} testID="words-back" />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ErasePane({ onBack }: { onBack: () => void }) {
  const cloud = useApp((s) => s.cloud);
  // A count, not names: this pane is open to anyone holding the phone (re-test N33).
  const localCount = useApp((s) => Object.values(s.families).filter((f) => f.storage === 'local' && !f.isSample).length);
  const neverBackedUp = useApp((s) => !s.device.lastBackupAt);
  const erase = async () => {
    if (cloud) await signOutAndForget();
    else {
      useApp.getState().clearLocal();
      await flushSaves();
    }
    // Nothing is left for the next setup on this device: an invite opened earlier, answers typed in setup.
    useUi.getState().setPendingInvite(undefined);
    useUi.getState().setSetupAbout(undefined);
    useUi.getState().unlock();
    router.replace('/welcome');
    toast('Almari was erased from this device', { tone: 'info' });
  };
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <LockHead title="Erase Almari here?" line="This removes every paper, number and key Almari keeps on this device." />
      <View style={styles.choices}>
        {localCount ? (
          <T variant="bodyStrong" color="sindoor">
            {localCount === 1 ? 'A family is' : `${localCount} families are`} kept on this device only. Erasing deletes {localCount === 1 ? 'it' : 'them'} for good
            {neverBackedUp ? `: no backup file was ever saved, so nothing can bring ${localCount === 1 ? 'it' : 'them'} back.` : ', except what is in your last backup file.'}
          </T>
        ) : null}
        {cloud ? (
          <T variant="body" color="ink2">
            {cloud.kitCreatedAt
              ? `Your families stay safe in the cloud. Sign in as ${maskEmail(cloud.email)} and use your Recovery Kit, or ask another of your devices or a family member to let this device in.`
              : `Your families stay in the cloud, but you have no Recovery Kit. To open them again you will need another of your devices, or someone in your family, to let this device in. With neither, they cannot be opened again.`}
          </T>
        ) : null}
        <SlideToConfirm label="Slide to erase this device" tone="sindoor" onConfirm={erase} confirmWord="ERASE" testID="erase-slide" />
        <Button label="Back" variant="secondary" onPress={onBack} testID="erase-back" />
      </View>
    </ScrollView>
  );
}

/** After the sign-in or the recovery words: choose a new PIN, twice. */
function NewPinPane() {
  const setPin = useApp((s) => s.setPin);
  const people = useApp(useShallow((s) => Object.values(s.families).filter((f) => !f.isSample).flatMap((f) => f.members)));
  const unlock = useUi((s) => s.unlock);
  const [first, setFirst] = useState<string>();
  const [message, setMessage] = useState<string>();
  const submit = async (pin: string) => {
    if (!first) {
      const weak = weakPinReason(pin, people);
      if (weak) {
        setMessage(weak);
        return false;
      }
      setFirst(pin);
      setMessage(undefined);
      return true;
    }
    if (pin !== first) {
      setFirst(undefined);
      setMessage('The two PINs did not match. Start again.');
      return false;
    }
    await setPin(pin);
    unlock();
    toast('New PIN set', { tone: 'success' });
    return true;
  };
  return (
    <View style={styles.pane}>
      <LockHead title={first ? 'Once more' : 'Choose a new PIN'} line={first ? 'Enter the new PIN again.' : 'It worked. Now choose a new 4-digit PIN.'} />
      <PinPad key={first ? 'again' : 'new'} testID="new-pin" onSubmit={submit} message={message} />
      <View />
    </View>
  );
}

/** Answers ensureReauth(): fingerprint first if switched on, else the PIN. */
export function ReauthHost() {
  const request = useUi((s) => s.reauth);
  const finish = useUi((s) => s.finishReauth);
  const biometrics = useApp((s) => s.device.biometrics);
  const noteUnlocked = useApp((s) => s.noteUnlocked);
  const { submit, message, waiting } = usePinCheck(() => finish(true));

  const [bioMessage, setBioMessage] = useState<string>();

  useEffect(() => {
    if (!request || !biometrics) return;
    fingerprintAvailable().then(async (ok) => {
      if (!ok) return;
      const result = await tryFingerprint(request.reason);
      if (result === 'changed') setBioMessage(FINGERPRINT_CHANGED);
      if (result !== 'ok') return;
      noteUnlocked();
      finish(true);
    });
  }, [request, biometrics, finish, noteUnlocked]);

  return (
    <Sheet visible={!!request} onClose={() => finish(false)} title="Is it you?" subtitle={request?.reason} testID="reauth-sheet">
      <PinPad testID="reauth-pin" onSubmit={submit} message={message ?? bioMessage} disabled={waiting} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  forgot: { minHeight: LARGE_TAP, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: space.lg },
  behind: { flex: 1 },
  gone: { display: 'none' },
  lock: { zIndex: 100 },
  flex: { flex: 1 },
  pane: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  scroll: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xl, justifyContent: 'center' },
  lockHead: { gap: space.sm, paddingHorizontal: space.xxl },
  choices: { gap: space.md },
});
