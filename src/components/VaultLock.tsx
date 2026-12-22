/**
 * The web lock before anything is opened (report H1, vault.web.ts). Nothing of the family's
 * has been decrypted or loaded while this shows: the PIN opens the key first.
 *
 * - Wrong PINs make the pad wait (30 seconds, then 5 minutes, then an hour), never delete.
 * - "Forgot your PIN?": sign in again as the same account (a code by email, or the password),
 *   or the 12 recovery words of a family kept in this browser only; then a new PIN.
 *   Otherwise the only way on is to erase Almari from this browser.
 * - Removed from its account on another device: wiped here, without waiting for a PIN.
 */
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { pinWaitRemaining, weakPinReason } from '@/domain/family-rules';
import { maskEmail } from '@/domain/validation';
import { steadyNow } from '@/lib/steady-clock';
import { normaliseKitWords, validRecoveryWords } from '@/lib/crypto';
import { STATE_KEY, useApp } from '@/store/app-store';
import { toast } from '@/store/ui-store';
import * as vault from '@/store/vault';
import { resetWithCode, resetWithPassword, sendResetCode, wasRemoved } from '@/sync/reset-sign-in';
import { LARGE_TAP, useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { TextField } from './Fields';
import { PinPad } from './PinPad';
import { waitText } from './Security';
import { SlideToConfirm } from './SlideToConfirm';
import { T } from './Text';

type Pane = 'pin' | 'forgot' | 'code' | 'password' | 'words' | 'erase' | 'new-pin' | 'removed';

export function VaultLock({ opening, onOpened }: { opening: boolean; onOpened: () => void }) {
  const { palette } = useTheme();
  const insets = useSafeAreaInsets();
  const [pane, setPane] = useState<Pane>('pin');
  const [info, setInfo] = useState(() => vault.info());

  useEffect(() => {
    // The lock screen in the person's own look (light or dark, text size), before their settings can be read.
    const { theme, textSize } = vault.info();
    if (theme || textSize) {
      useApp.setState((s) => {
        if (theme) s.device.theme = theme;
        if (textSize) s.device.textSize = textSize;
      });
    }
  }, []);

  useEffect(() => {
    const device = vault.accountUnlock()?.deviceId;
    if (!device) return;
    let live = true;
    const ask = async () => {
      if (!(await wasRemoved(device)) || !live) return;
      setPane('removed');
      await eraseHere();
    };
    void ask();
    window.addEventListener('online', ask);
    return () => {
      live = false;
      window.removeEventListener('online', ask);
    };
  }, []);

  const refresh = () => setInfo(vault.info());
  const body = pane === 'removed' ? <RemovedPane />
    : opening ? <Opening />
    : pane === 'forgot' ? <ForgotPane info={info} onPick={setPane} />
    : pane === 'code' ? <CodePane info={info} onBack={() => setPane('forgot')} onPassword={() => setPane('password')} onOk={() => setPane('new-pin')} />
    : pane === 'password' ? <PasswordPane info={info} onBack={() => setPane('code')} onOk={() => setPane('new-pin')} />
    : pane === 'words' ? <WordsPane onBack={() => setPane('forgot')} onOk={() => setPane('new-pin')} />
    : pane === 'erase' ? <ErasePane info={info} onBack={() => setPane('forgot')} />
    : pane === 'new-pin' ? <NewPinPane onDone={onOpened} />
    : <PinPane info={info} onChecked={refresh} onOk={onOpened} onForgot={() => setPane('forgot')} />;

  return (
    <View
      style={[styles.lock, { backgroundColor: palette.bg, paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.lg }]}
      aria-modal
      testID="app-lock"
    >
      {body}
    </View>
  );
}

function LockHead({ title, line }: { title: string; line: string }) {
  return (
    <View style={styles.lockHead}>
      <T variant="display" align="center" accessibilityRole="header">{title}</T>
      <T variant="body" color="ink2" align="center">{line}</T>
    </View>
  );
}

function Opening() {
  return (
    <View style={styles.pane}>
      <View />
      <LockHead title="Opening" line="Unlocking your family’s papers on this device." />
      <View />
    </View>
  );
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

function PinPane({ info, onChecked, onOk, onForgot }: { info: vault.VaultInfo; onChecked: () => void; onOk: () => void; onForgot: () => void }) {
  useClock(!!info.wait);
  const left = pinWaitRemaining(info.failures, info.wait, steadyNow());
  const waitingNow = left > 0;
  // The time this page counts is saved as it goes: closing it keeps what was waited (re-test N10).
  useEffect(() => {
    if (!waitingNow) return;
    const timer = setInterval(() => void vault.keepWait().catch(() => undefined), 5000);
    return () => clearInterval(timer);
  }, [waitingNow]);
  const [message, setMessage] = useState<string>();
  const waiting = left > 0;

  const submit = async (pin: string) => {
    const result = await vault.unlockWithPin(pin);
    onChecked();
    if (result.status === 'ok') {
      setMessage(undefined);
      onOk();
      return true;
    }
    if (result.status === 'wait') {
      setMessage(undefined);
      return false;
    }
    setMessage(result.attemptsLeft === 1 ? 'Wrong PIN. One more and Almari makes you wait.' : `Wrong PIN. ${result.attemptsLeft} tries left.`);
    return false;
  };

  return (
    <View style={styles.pane}>
      <LockHead title="Kaun hai?" line="Almari is locked. Enter your PIN." />
      <PinPad
        testID="lock-pin"
        onSubmit={submit}
        message={waiting ? `Too many wrong PINs. Try again in ${waitText(left)}, with Almari open. Nothing was deleted.` : message}
        disabled={waiting}
      />
      {/* A full 48 dp target, not a 20 dp line of text (re-test N28). */}
      <Pressable onPress={onForgot} accessibilityRole="button" style={styles.forgot} testID="forgot-pin">
        <T variant="smallStrong" color="accent" align="center">Forgot your PIN?</T>
      </Pressable>
    </View>
  );
}

function ForgotPane({ info, onPick }: { info: vault.VaultInfo; onPick: (pane: Pane) => void }) {
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <LockHead title="Forgot your PIN?" line="Wrong PINs only make you wait a little. Nothing is ever deleted by them." />
      <View style={styles.choices}>
        {info.account ? (
          <Button label={`Sign in again as ${maskEmail(info.account.email)}`} icon="LogIn" testID="forgot-sign-in" onPress={() => onPick('code')} />
        ) : null}
        {info.hasWords ? (
          <Button label="Use my 12 recovery words" icon="KeyRound" variant={info.account ? 'secondary' : 'primary'} testID="forgot-words" onPress={() => onPick('words')} />
        ) : null}
        {!info.account && !info.hasWords ? (
          <T variant="small" color="ink2">
            Nothing else can open Almari in this browser: no account and no recovery words were set up here. Try again after the wait, or erase Almari from this browser and start again.
          </T>
        ) : null}
        <Button label="Erase Almari on this device" icon="Trash" variant="ghost" testID="forgot-erase" onPress={() => onPick('erase')} />
        <Button label="Back to the PIN" variant="secondary" testID="forgot-back" onPress={() => onPick('pin')} />
      </View>
    </ScrollView>
  );
}

function useResetTarget() {
  const target = vault.accountUnlock();
  return target ? { email: target.email, userId: target.userId, deviceId: target.deviceId } : null;
}

function CodePane({ info, onBack, onPassword, onOk }: { info: vault.VaultInfo; onBack: () => void; onPassword: () => void; onOk: () => void }) {
  const target = useResetTarget();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!target || !info.account) return null;

  const send = async () => {
    setBusy(true);
    setMessage(undefined);
    const result = await sendResetCode(target.email);
    setBusy(false);
    if (result.ok) setSent(true);
    else setMessage(result.message);
  };
  const check = async () => {
    // Supabase sends 6 to 10 digits (its email OTP length setting; new projects send 8).
    const digits = code.replace(/\D/g, '').length;
    if (digits < 6 || digits > 10) return setMessage('Type the code from the email: all of its digits.');
    setBusy(true);
    setMessage(undefined);
    const result = await resetWithCode(target.email, code, target.userId, target.deviceId);
    if (result.status === 'ok' && (await vault.recoverWithAccount(result.secret))) {
      setBusy(false);
      return onOk();
    }
    setBusy(false);
    setMessage(result.status === 'ok' ? 'The account could not open this device. Erase Almari here and sign in again.' : result.message);
  };

  return (
    <KeyboardAvoidingView style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <LockHead
          title="Sign in again"
          line={sent ? `We emailed a code to ${maskEmail(target.email)}. It works once, for a short time.` : `Almari will email a code to ${maskEmail(target.email)}. Another account cannot open this device.`}
        />
        <View style={styles.choices}>
          {sent ? (
            <>
              <TextField label="Code from the email" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" onSubmitEditing={check} testID="reset-code" />
              {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite" testID="reset-message">{message}</T> : null}
              <Button label="Check the code" onPress={check} loading={busy} testID="reset-check-code" />
              <Button label="Send a new code" variant="ghost" onPress={send} testID="reset-send-again" />
            </>
          ) : (
            <>
              {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite" testID="reset-message">{message}</T> : null}
              <Button label="Email me a code" icon="Mail" onPress={send} loading={busy} testID="reset-send-code" />
            </>
          )}
          <T variant="smallStrong" color="accent" accessibilityRole="link" onPress={onPassword} testID="reset-use-password">Use my password instead</T>
          <Button label="Back" variant="secondary" onPress={onBack} testID="reset-back" />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PasswordPane({ info, onBack, onOk }: { info: vault.VaultInfo; onBack: () => void; onOk: () => void }) {
  const target = useResetTarget();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  if (!target || !info.account) return null;

  const submit = async () => {
    if (!password) return setMessage('Please enter your password');
    setBusy(true);
    setMessage(undefined);
    const result = await resetWithPassword(target.email, password, target.userId, target.deviceId);
    if (result.status === 'ok' && (await vault.recoverWithAccount(result.secret))) {
      setBusy(false);
      return onOk();
    }
    setBusy(false);
    setMessage(result.status === 'ok' ? 'The account could not open this device. Erase Almari here and sign in again.' : result.message);
  };

  return (
    <KeyboardAvoidingView style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <LockHead title="Sign in again" line={`Your password for ${maskEmail(target.email)}. Another account cannot open this device.`} />
        <View style={styles.choices}>
          <TextField label="Password" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmitEditing={submit} testID="reset-password" />
          {message ? <T variant="smallStrong" color="sindoor" accessibilityLiveRegion="polite" testID="reset-message">{message}</T> : null}
          <Button label="Sign in" onPress={submit} loading={busy} testID="reset-sign-in" />
          <Button label="Back" variant="secondary" onPress={onBack} testID="reset-back" />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function WordsPane({ onBack, onOk }: { onBack: () => void; onOk: () => void }) {
  const [text, setText] = useState('');
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const words = normaliseKitWords(text);
    if (words.length !== 12) return setMessage(`Type all 12 words, in order. You typed ${words.length}.`);
    if (!validRecoveryWords(words)) return setMessage('One of these words is misspelt or in the wrong place. Check them against your paper.');
    setBusy(true);
    const ok = await vault.recoverWithWords(words);
    setBusy(false);
    if (!ok) return setMessage('These are not the recovery words for this device.');
    onOk();
  };
  return (
    <KeyboardAvoidingView style={styles.flex}>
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

async function eraseHere(): Promise<void> {
  // Reminders stop too: the push address is dropped, so the server's next try finds it gone.
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/');
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    // no push here
  }
  await vault.eraseThisBrowser();
}

const startAgain = () => window.location.replace('/welcome');

function RemovedPane() {
  return (
    <View style={styles.pane}>
      <View />
      <LockHead title="Removed" line="This device was removed from your account, so Almari’s data has left it." />
      <Button label="Continue" onPress={startAgain} testID="removed-continue" />
    </View>
  );
}

function ErasePane({ info, onBack }: { info: vault.VaultInfo; onBack: () => void }) {
  const erase = () => eraseHere().then(startAgain);
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <LockHead title="Erase Almari here?" line="This removes every paper, number and key Almari keeps in this browser." />
      <View style={styles.choices}>
        <T variant="bodyStrong" color="sindoor">Families kept in this browser only are deleted for good: there is no other copy.</T>
        {info.account ? (
          <T variant="body" color="ink2">
            {`Families in the account ${maskEmail(info.account.email)} stay safe in the cloud. Sign in again and use your Recovery Kit, or ask another of your devices or a family member to let this device in.`}
          </T>
        ) : null}
        <SlideToConfirm label="Slide to erase this device" tone="sindoor" onConfirm={erase} confirmWord="ERASE" testID="erase-slide" />
        <Button label="Back" variant="secondary" onPress={onBack} testID="erase-back" />
      </View>
    </ScrollView>
  );
}

/** After the sign-in or the recovery words: a new PIN, twice. It then opens Almari. */
function NewPinPane({ onDone }: { onDone: () => void }) {
  const [first, setFirst] = useState<string>();
  const [message, setMessage] = useState<string>();
  const submit = async (pin: string) => {
    if (!first) {
      // Birth dates and mobiles in the family count too, read with the key just recovered (re-test N17).
      const weak = weakPinReason(pin, await vault.recoveredPeople(STATE_KEY));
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
    await vault.finishRecovery(pin);
    onDone();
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

const styles = StyleSheet.create({
  forgot: { minHeight: LARGE_TAP, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: space.lg },
  lock: { flex: 1 },
  flex: { flex: 1 },
  pane: { flex: 1, alignItems: 'center', justifyContent: 'space-between' },
  scroll: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xl, justifyContent: 'center', maxWidth: 520, width: '100%', alignSelf: 'center' },
  lockHead: { gap: space.sm, paddingHorizontal: space.xxl },
  choices: { gap: space.md },
});
