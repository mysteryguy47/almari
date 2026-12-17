import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { ToggleRow } from '@/components/Fields';
import { Card, goHome, Screen } from '@/components/Layout';
import { PinPad } from '@/components/PinPad';
import { RecoveryWords } from '@/components/RecoveryWords';
import { setFingerprintUnlock } from '@/components/Security';
import { T } from '@/components/Text';
import { weakPinReason } from '@/domain/family-rules';
import { fingerprintAvailable } from '@/lib/fingerprint';
import { useApp } from '@/store/app-store';
import { useCtx, useDeviceReady } from '@/store/hooks';
import { toast, useUi } from '@/store/ui-store';
import { space } from '@/theme/tokens';

type Step = 'pin' | 'words' | 'done';

/**
 * Set the app PIN (and the fingerprint on Android) during setup. Opens the
 * app daily without internet or OTP. Only for a device with no PIN yet: a
 * PIN is changed in Settings, after the old one, and reset from the lock.
 */
export default function SetPin() {
  const ctx = useCtx();
  const setPin = useApp((s) => s.setPin);
  const biometrics = useApp((s) => s.device.biometrics);
  // Read once: whether this device had no PIN when the screen opened.
  const [noPinAtStart] = useState(() => !useApp.getState().device.pinHash);
  const phoneOnly = useApp((s) => !s.cloud);
  // Re-test N44: an account without a Recovery Kit is offered one as setup ends (and Home keeps asking).
  const needsKit = useApp((s) => !!s.cloud && !s.cloud.kitCreatedAt);
  const ready = useDeviceReady();
  const [first, setFirst] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [step, setStep] = useState<Step>('pin');
  const [bioAvailable, setBioAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    fingerprintAvailable()
      .then(setBioAvailable)
      .catch(() => setBioAvailable(false));
  }, []);

  if (!ctx || !noPinAtStart) return <Redirect href="/" />;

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
    // Unlocked first: the person just chose the PIN, and a lock appearing for a moment would
    // (on the web) take this screen away and start it again.
    useUi.getState().unlock();
    await setPin(pin);
    // Phone-only: recovery words, unless this device has them already (restored from a backup file).
    setStep(phoneOnly && !useApp.getState().device.recoveryHash ? 'words' : 'done');
    return true;
  };

  const finish = () => {
    toast(`Welcome to ${ctx.family.name}. Start with your Aadhaar.`, { tone: 'success' });
    goHome();
  };

  return (
    <Screen title={step === 'done' ? 'All set' : step === 'words' ? 'Your recovery words' : first ? 'Enter it once more' : 'Set your app PIN'} back={false} testID="start-pin">
      {step === 'pin' ? (
        <View style={styles.wrap}>
          <T variant="body" color="ink2" align="center" style={styles.lead}>
            4 digits to open {ctx.family.name} every day. No internet, no OTP. After five wrong tries the app makes you wait a little; nothing is ever deleted.
          </T>
          <PinPad key={first ? 'confirm' : 'first'} testID="set-pin" onSubmit={submit} message={message} />
        </View>
      ) : step === 'words' ? (
        <RecoveryWords
          onDone={() => setStep('done')}
          onSkip={() => {
            toast('You can make recovery words later in Settings → App lock', { tone: 'info' });
            setStep('done');
          }}
        />
      ) : (
        <View style={styles.wrap}>
          <T variant="body" color="ink2" style={styles.lead}>Your PIN is set.</T>
          {bioAvailable ? (
            <ToggleRow
              title="Unlock with fingerprint"
              subtitle="Quicker than the PIN. The PIN always works too."
              value={biometrics}
              // The PIN was chosen a moment ago: one fingerprint turns it on.
              onValueChange={(on) => void setFingerprintUnlock(on, { askPin: false })}
              testID="biometric-toggle"
            />
          ) : null}
          <View style={styles.gap} />
          {needsKit && ready ? (
            <Card style={styles.kit}>
              <T variant="heading">One more thing: your Recovery Kit</T>
              <T variant="small" color="ink2">
                If this phone is lost and you have no other device, the kit is how you get your papers back. It is one page with 24 words and a QR code. Print it or write it down, and keep it with your papers.
              </T>
              <Button label="Make my Recovery Kit" icon="QrCode" variant="secondary" onPress={() => router.push('/settings/kit')} testID="setup-kit" />
            </Card>
          ) : null}
          <Button label={`Open ${ctx.family.name}`} onPress={finish} testID="open-family" />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md, paddingTop: space.md },
  lead: { marginBottom: space.md },
  gap: { height: space.lg },
  kit: { gap: space.sm, marginBottom: space.md },
});
