import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Platform, StyleSheet, View } from 'react-native';

import { AlmariArt } from '@/components/Art';
import { Stamp } from '@/components/Bits';
import { Card, Row, Screen, Section } from '@/components/Layout';
import { T } from '@/components/Text';
import { space } from '@/theme/tokens';

/** "Version 1.0.0 (build 11)": what to quote when something goes wrong. The web has no build number. */
function versionLine(): string {
  const version = Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '';
  const build = Application.nativeBuildVersion;
  return `Version ${version}${build ? ` (build ${build})` : ''}`;
}

const LOCKED = [
  'Every paper, number, password and file is encrypted on your device before it is saved or sent, with keys that never leave your family’s devices (libsodium: XChaCha20-Poly1305 and X25519).',
  'Our server in Mumbai stores only locked boxes, plus what it needs to route them: emails, who is in which family, sizes and times.',
  'Shared items open for everyone in the family; Only me items open only for you. Making an item private seals it for you alone.',
  'A new phone is let in by your other device or a family member, after both screens show the same six symbols, or by your printed Recovery Kit.',
  Platform.OS === 'web'
    ? 'On this device, everything Almari saves is encrypted with a key the browser keeps and never lets out, and opens only with your PIN.'
    : 'On this phone, everything Almari saves is encrypted with a key held in the Android Keystore, which never lets it out. Its screens cannot be screenshotted or recorded, and stay blank in recent apps.',
];

/** What the PIN protects against, and what it cannot (re-test N9 and N15). */
const PIN_LIMITS = [
  Platform.OS === 'web'
    ? 'On the website, the 4-digit PIN locks what this browser saves, and wrong tries make you wait. Someone who can run their own code in this browser, such as a harmful extension or a skilled person at this computer, can try every PIN in under an hour. Use the website only on a computer that is yours alone.'
    : 'On the phone, the PIN keeps Almari closed to someone holding your phone, and wrong tries make them wait. It cannot protect a phone that has been rooted or carries harmful apps: the phone’s own screen lock and updates matter as much.',
  'For a family with an account, anyone who can sign in to that account (its password, its email or its Google account) can choose a new PIN with “Forgot your PIN?”. Almari shows this when it next opens on your other devices, and it works at most five times a day. For a family kept on one phone, the 12 recovery words can do the same, so keep them as safe as the PIN.',
];

const LIMITS = [
  ...PIN_LIMITS,
  'If you lose every device, have no Recovery Kit and nobody in your family can approve you, your Only me items cannot be recovered. That is the price of “even we cannot read it”.',
  'Encryption protects the family from outsiders, not from choices inside it: a member can forward what is shared with them.',
  'Making an item private later removes it from others’ phones at their next sync, but cannot recall a copy already shared.',
  'On iPhone, reminders need Almari added to the Home Screen first.',
  'Hindi and an independent security audit are still to come.',
];

export default function About() {
  return (
    <Screen title="About Almari" testID="about">
      <View style={styles.hero}>
        <AlmariArt size={72} />
        <T variant="title">Almari</T>
        <T variant="small" color="ink2">Ghar ke saare kaagaz, ek jagah.</T>
        <Stamp text="Beta · 2026" />
        <T variant="small" color="ink3" selectable testID="about-version">{versionLine()}</T>
      </View>
      <Section title="How your papers are locked">
        <Card style={styles.list}>{LOCKED.map((w) => <T key={w} variant="small">• {w}</T>)}</Card>
      </Section>
      <Section title="Honest limits">
        <Card style={styles.list}>{LIMITS.map((w) => <T key={w} variant="small" color="ink2">• {w}</T>)}</Card>
      </Section>
      <Section title="Fine print">
        <Card style={styles.list}>
          <T variant="small" color="ink2">Almari is not affiliated with the Government of India, UIDAI, or any bank. Copies kept here are for convenience and are not legally valid IDs; DigiLocker and mParivahan hold the official digital versions.</T>
          <T variant="small" color="ink2">The e-Aadhaar password hint uses the widely published pattern and may not match every name.</T>
        </Card>
      </Section>
      <Card style={styles.links}>
        <Row title="Privacy policy" icon="ShieldCheck" onPress={() => router.push('/privacy')} divider testID="about-privacy" />
        <Row title="How to delete your account" icon="Trash" onPress={() => router.push('/delete-account')} testID="about-delete" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, marginBottom: space.xl },
  list: { gap: space.sm },
  links: { padding: 0, marginTop: space.lg, marginBottom: space.xl },
});
