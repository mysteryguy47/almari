/**
 * The Recovery Kit: 24 words and a QR code, printed and kept in the almari.
 * It opens the account if every device is lost. Shown once; never stored.
 *
 * An older kit stops working the moment a new one is made, so the new words go on the screen at once
 * and the PDF is made after them. Until 23 Dec 2026 the PDF came first. On the web its code is fetched
 * the first time it is used, and when that failed nobody ever saw the words, while every device said
 * "Made". The kit now counts as made once it is saved or written down, and going back asks before that.
 *
 * After the family let someone back in, their Only me papers from before open only with the kit they
 * already have. The page says so and asks before a new kit cancels it (the same day; see sync/kit).
 */
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Stamp } from '@/components/Bits';
import { Button } from '@/components/Button';
import { Card, Screen } from '@/components/Layout';
import { useLeaveGuard } from '@/components/LeaveGuard';
import { Qr } from '@/components/Qr';
import { Sheet } from '@/components/Sheet';
import { T } from '@/components/Text';
import { buildKitPdf } from '@/lib/pdf-lazy';
import { todayLabel } from '@/lib/doc-sources';
import { qrGrid } from '@/lib/qr';
import { useApp } from '@/store/app-store';
import { shareBytes } from '@/store/files';
import { ensureReauth } from '@/lib/reauth';
import { toast } from '@/store/ui-store';
import { keepRecoveryKit, makeRecoveryKit } from '@/sync/actions';
import { kitCouldOpenMore } from '@/sync/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';

type Kit = { words: string[]; qr: string };
type Pdf = { state: 'making' } | { state: 'failed' } | { state: 'ready'; bytes: Uint8Array };

const notOnPaper = (replaced: boolean) => ({
  title: 'Leave without the words?',
  subtitle: `They are shown only this once${replaced ? ', and your older page no longer works' : ''}. Write them down or save the PDF first.`,
  stay: 'Stay here',
  leave: 'Leave',
});
const NOT_SAID = {
  title: 'Is the kit safe?',
  subtitle: 'If it is printed or saved, go back and tap “Done, it is safe”. The words are not shown again.',
  stay: 'Go back to it',
  leave: 'Leave without it',
};

export default function RecoveryKit() {
  const cloud = useApp((s) => s.cloud);
  const locked = useApp((s) => kitCouldOpenMore(s.cloud));
  const { palette } = useTheme();
  const [kit, setKit] = useState<Kit>();
  const [pdf, setPdf] = useState<Pdf>({ state: 'making' });
  const [busy, setBusy] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The PDF went to the share sheet; on Android that is all the phone tells. */
  const [saved, setSaved] = useState(false);
  /** Every device now says "Made". */
  const [kept, setKept] = useState(false);
  const leave = useLeaveGuard(kit && !kept ? 'shown' : '', true, saved ? NOT_SAID : notOnPaper(replaced));
  if (!cloud) return <Redirect href="/" />;

  const makePdf = async (of: Kit) => {
    setPdf({ state: 'making' });
    try {
      setPdf({ state: 'ready', bytes: await buildKitPdf({ email: cloud.email, words: of.words, qr: qrGrid(of.qr), createdOn: todayLabel() }) });
    } catch {
      setPdf({ state: 'failed' });
    }
  };

  const make = async () => {
    if (!(await ensureReauth('Make a new Recovery Kit'))) return;
    setBusy(true);
    setReplaced(!!cloud.kitCreatedAt);
    const result = await makeRecoveryKit();
    setBusy(false);
    if (!result.ok) return toast(result.error, { tone: 'warn' });
    setSaved(false);
    setKept(false);
    setKit(result.value);
    await makePdf(result.value);
  };

  const keep = async () => {
    const result = await keepRecoveryKit();
    if (result.ok) setKept(true);
    return result;
  };

  if (!kit) {
    const there = !!cloud.kitCreatedAt || !!cloud.hasKit;
    const use = () => router.push('/setup/kit');
    return (
      <Screen title="Recovery Kit" subtitle={cloud.kitCreatedAt ? `Made ${new Date(cloud.kitCreatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : there ? 'Not finished' : 'Not made yet'} testID="kit">
        <T variant="body" color="ink2" style={styles.lead}>
          If you lose every phone, this page lets you back in. Print it, or write the words down, and keep it where the family keeps the property papers.
        </T>
        {locked ? (
          <Card style={styles.card}>
            <T variant="bodyStrong" color="sindoor">Some of your papers are locked here</T>
            <T variant="small" color="ink2" testID="kit-locked">
              You saved them before someone in your family let this device in. Only the kit you already have opens them. Use it here first: a new kit cancels it.
            </T>
            <Button label="Use the kit on this device" icon="KeyRound" onPress={use} testID="use-kit-here" />
          </Card>
        ) : null}
        <Card style={styles.card}>
          <T variant="bodyStrong">What it is</T>
          <T variant="small" color="ink2">24 words and a QR code. They work only together with signing in as you, so a lost kit alone opens nothing.</T>
          <T variant="small" color="ink2">Almari never sees or keeps these words. If the kit and every device are lost, nobody can open your Only me items, not even us.</T>
        </Card>
        {cloud.kitCreatedAt ? (
          <Card style={styles.card}>
            <Stamp text="Already made" tone="stamp" />
            <T variant="small" color="ink2">Making a new kit cancels the old one. Do it if the old page is lost or seen by someone else.</T>
          </Card>
        ) : there ? (
          <Card style={styles.card}>
            <T variant="bodyStrong">Are its words on paper?</T>
            <T variant="small" color="ink2" testID="kit-unsaid">
              A kit was made, but nobody said that its words were saved or written down. If you have them, use the kit here once and it counts as made. If not, make a new one.
            </T>
          </Card>
        ) : null}
        <Button
          label={there ? 'Make a new kit' : 'Make my Recovery Kit'}
          variant={locked ? 'secondary' : 'primary'}
          icon="QrCode"
          onPress={() => (locked ? setAsking(true) : void make())}
          loading={busy}
          testID="make-kit"
        />
        {there && !locked ? (
          <>
            <T variant="small" color="ink2" style={styles.lead}>You can use the kit here once, to check that the page works.</T>
            <Button label="Use the kit on this device" variant="secondary" icon="KeyRound" onPress={use} testID="use-kit-here" />
          </>
        ) : null}
        <Sheet
          visible={asking}
          onClose={() => setAsking(false)}
          title="Give up the locked papers?"
          subtitle="Some of your papers open only with the kit you already have. A new kit cancels it, and then nobody can ever open them, not even us."
          testID="kit-give-up"
        >
          <View style={styles.actions}>
            <Button
              label="Use the kit I have"
              icon="KeyRound"
              onPress={() => {
                setAsking(false);
                use();
              }}
              testID="kit-use-first"
            />
            <Button
              label="Make a new kit anyway"
              variant="danger"
              onPress={() => {
                setAsking(false);
                void make();
              }}
              testID="kit-make-anyway"
            />
          </View>
        </Sheet>
      </Screen>
    );
  }

  const savePdf = async () => {
    if (pdf.state !== 'ready') return makePdf(kit);
    if (!(await shareBytes(pdf.bytes, 'almari-recovery-kit.pdf', 'application/pdf'))) return;
    setSaved(true);
    // A browser saves the file or says that it did not. If this gets no answer, "Done" says it again.
    if (Platform.OS === 'web') await keep();
  };

  const done = async () => {
    setBusy(true);
    const result = await keep();
    setBusy(false);
    // The words stay on the screen, so nothing is lost and the button can be pressed again.
    if (!result.ok) return toast(result.error, { tone: 'warn' });
    setKit(undefined);
    toast('Recovery Kit ready. Keep it in the almari.', { tone: 'success' });
  };

  return (
    <Screen title="Your Recovery Kit" subtitle="Shown once. Print or write it down now." testID="kit-made">
      <View style={[styles.qrWrap, { borderColor: palette.line }]}>
        <Qr text={kit.qr} label="Recovery Kit QR code" size={200} testID="kit-qr" />
      </View>
      <View style={styles.words} testID="kit-words-list">
        {kit.words.map((w, i) => (
          <View key={i} style={[styles.word, { backgroundColor: palette.surface, borderColor: palette.line }]}>
            <T variant="small" color="ink3" style={styles.num}>{i + 1}</T>
            <T variant="bodyStrong">{w}</T>
          </View>
        ))}
      </View>
      <View style={styles.actions}>
        {pdf.state === 'failed' ? (
          <T variant="small" color="sindoor" accessibilityLiveRegion="polite" testID="kit-pdf-failed">
            The PDF could not be made just now. The words above are the whole kit: write them down, or try the PDF again.
          </T>
        ) : null}
        <Button label={pdf.state === 'failed' ? 'Make the PDF again' : 'Save or print the PDF'} icon="Printer" loading={pdf.state === 'making'} onPress={savePdf} testID="kit-pdf" />
        <Button label={saved ? 'Done, it is safe' : 'I have written the words down'} variant="secondary" loading={busy} onPress={done} testID="kit-done" />
      </View>
      <T variant="small" color="ink3">Do not photograph it into your gallery or send it on WhatsApp: anyone with it and your login could open your papers.</T>
      {leave.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: space.lg },
  card: { gap: space.sm, marginBottom: space.lg },
  qrWrap: { alignSelf: 'center', padding: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, backgroundColor: '#FFFFFF', marginBottom: space.lg },
  words: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.lg },
  word: { width: '31%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 8, paddingHorizontal: space.sm, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth },
  num: { width: 18 },
  actions: { gap: space.md, marginBottom: space.lg },
});
