import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { Button } from '@/components/Button';
import { ToggleRow } from '@/components/Fields';
import { Card, Screen, Section } from '@/components/Layout';
import { PinPad } from '@/components/PinPad';
import { RecoveryWords } from '@/components/RecoveryWords';
import { setFingerprintUnlock } from '@/components/Security';
import { T } from '@/components/Text';
import { weakPinReason } from '@/domain/family-rules';
import { fingerprintAvailable } from '@/lib/fingerprint';
import { ensureReauth } from '@/lib/reauth';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

export default function LockSettings() {
  const ctx = useCtx();
  const setPin = useApp((s) => s.setPin);
  const biometrics = useApp((s) => s.device.biometrics);
  const [changing, setChanging] = useState(false);
  const [first, setFirst] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [bioAvailable, setBioAvailable] = useState(false);
  const hasLocal = useApp((s) => !s.cloud && Object.values(s.families).some((f) => f.storage === 'local' && !f.isSample));
  const hasWords = useApp((s) => !!s.device.recoveryHash);
  const [makingWords, setMakingWords] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    fingerprintAvailable().then(setBioAvailable).catch(() => undefined);
  }, []);
  if (!ctx) return <Redirect href="/" />;

  const submit = async (pin: string) => {
    if (!first) {
      const weak = weakPinReason(pin, ctx.family.members);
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
    setChanging(false);
    setFirst(undefined);
    toast('New PIN set', { tone: 'success' });
    return true;
  };

  return (
    <Screen title="App lock" testID="lock-settings">
      <Card style={styles.card}>
        <T variant="body">The app locks after a minute in the background and opens with your PIN{bioAvailable ? ' or fingerprint' : ''}. No internet or OTP needed.</T>
        <T variant="small" color="ink2">After five wrong PINs the app makes you wait: 30 seconds, then 5 minutes, then an hour. Wrong PINs never erase anything, so a grandchild playing with the phone cannot delete the family’s papers.</T>
      </Card>
      {bioAvailable ? (
        <Card style={styles.card}>
          <ToggleRow
            title="Unlock with fingerprint"
            subtitle="Asks for your PIN to turn on. Adding a fingerprint to this phone turns it off."
            value={biometrics}
            onValueChange={(on) => void setFingerprintUnlock(on)}
            testID="fingerprint-toggle"
          />
        </Card>
      ) : Platform.OS === 'web' ? (
        <T variant="small" color="ink3" style={styles.card}>On the iPhone web app the PIN is the lock. Face ID support is being checked for the full app.</T>
      ) : null}
      <Section title="PIN">
        {changing ? (
          <>
            <T variant="body" color="ink2" align="center">{first ? 'Enter the new PIN again' : 'Enter a new 4-digit PIN'}</T>
            <PinPad key={first ? 'b' : 'a'} onSubmit={submit} message={message} testID="change-pin" />
          </>
        ) : (
          <Button label="Change PIN" icon="Lock" variant="secondary" onPress={async () => (await ensureReauth('Change your PIN')) && setChanging(true)} testID="change-pin-button" />
        )}
      </Section>
      {hasLocal ? (
        <Section title="Recovery words">
          {makingWords ? (
            <RecoveryWords
              onDone={() => {
                setMakingWords(false);
                toast('New recovery words saved. The old ones no longer work.', { tone: 'success' });
              }}
            />
          ) : (
            <>
              <T variant="small" color="ink2" style={styles.card}>
                {hasWords
                  ? 'You have recovery words for a forgotten PIN. Lost the paper? Make new ones; the old words stop working.'
                  : 'This family has no account, so without recovery words a forgotten PIN means erasing it. Make them now and keep the paper safe.'}
              </T>
              <Button
                label={hasWords ? 'Make new recovery words' : 'Make my recovery words'}
                icon="KeyRound"
                variant={hasWords ? 'secondary' : 'primary'}
                onPress={async () => (await ensureReauth('Make recovery words')) && setMakingWords(true)}
                testID="make-recovery-words"
              />
            </>
          )}
        </Section>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm, marginBottom: space.lg },
});
