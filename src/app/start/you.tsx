import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { useSaveAnyway } from '@/components/SaveAnyway';
import { Button } from '@/components/Button';
import { ChipChoice, DateField, TextField, type HalfDate } from '@/components/Fields';
import { Card, goOn, Screen, Section } from '@/components/Layout';
import { T } from '@/components/Text';
import type { Gender } from '@/domain/types';
import { checkPersonName, checkPhone } from '@/domain/validation';
import { GENDERS } from '@/lib/options';
import { useApp } from '@/store/app-store';
import { useAccount } from '@/store/hooks';
import { hasOwnFamily, nextRoute } from '@/sync/account';
import { loadSetupDraft, saveSetupDraft, toast, useUi } from '@/store/ui-store';
import { askToJoin, invitesForMe } from '@/sync/actions';
import type { InviteRow } from '@/sync/api';
import { requestSync } from '@/sync/runtime';
import { space } from '@/theme/tokens';

/** First-run step 1: about you. Only the name is required. */
export default function AboutYou() {
  const account = useAccount();
  const [fullName, setFullName] = useState(account?.name ?? '');
  const [dob, setDob] = useState<string>();
  const [halfDob, setHalfDob] = useState<HalfDate>();
  const [gender, setGender] = useState<Gender>();
  const [phone, setPhone] = useState('+91 ');
  const [tried, setTried] = useState(false);
  const saveAnyway = useSaveAnyway();
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [asked, setAsked] = useState(false);
  const joined = useApp((s) => Object.keys(s.cloud?.memberships ?? {}).length > 0);
  const noAccount = useApp((s) => !!s.device.noAccount);

  // What was typed survives a reload (phones reload background tabs often, re-test N18): sealed in
  // this tab's session storage, never in the page address. Brought back unless typing began first.
  const typed = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [restored, setRestored] = useState(0);
  useEffect(() => {
    let live = true;
    void loadSetupDraft().then((draft) => {
      if (!live || !draft || typed.current) return;
      setFullName(draft.about.fullName);
      setDob(draft.about.dob);
      setGender(draft.about.gender);
      setPhone(draft.about.phone ?? '+91 ');
      setRestored((n) => n + 1); // the date field reads its value again
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!typed.current) return;
    saveTimer.current = setTimeout(() => void saveSetupDraft({ about: { fullName, dob, gender, phone }, confirmed: false }), 400);
    return () => clearTimeout(saveTimer.current);
  }, [fullName, dob, gender, phone]);
  const typing = <V,>(set: (value: V) => void) => (value: V) => {
    typed.current = true;
    set(value);
  };

  useEffect(() => {
    if (account) invitesForMe().then(setInvites).catch(() => undefined);
  }, [account]);

  // After asking to join: the family's next sync lets us in; check every few seconds.
  useEffect(() => {
    if (!asked) return;
    const timer = setInterval(() => requestSync(0), 4000);
    return () => clearInterval(timer);
  }, [asked]);

  // Leaves this step once, however many reasons there are to leave.
  const left = useRef(false);
  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    goOn(nextRoute());
  }, []);
  // Back from a later step, once the family is made: go on from where setup is (re-test N6).
  useFocusEffect(
    useCallback(() => {
      left.current = false;
      if (hasOwnFamily()) leave();
    }, [leave]),
  );
  useEffect(() => {
    if (joined) leave();
  }, [joined, leave]);

  if (!account && !noAccount) return <Redirect href="/welcome" />;

  const nameCheck = checkPersonName(fullName);
  const next = () => {
    setTried(true);
    if (nameCheck.level === 'error') return toast(nameCheck.message ?? 'Write your name', { tone: 'warn' });
    if (halfDob) return toast(`Date of birth: ${halfDob.why}`, { tone: 'warn' });
    saveAnyway.confirm([['Mobile number', checkPhone(phone.trim() === '+91' ? '' : phone)]], commit);
  };

  const commit = () => {
    clearTimeout(saveTimer.current); // the answers below are the ones kept now
    useUi.getState().setSetupAbout({
      fullName: fullName.trim(),
      dob,
      gender,
      phone: phone.trim() === '+91' ? undefined : phone.trim(),
    });
    router.push('/start/family');
  };

  return (
    <Screen title="About you" subtitle="Step 1 of 4" back={false} footer={<Button label="Continue" onPress={next} testID="you-continue" />} testID="start-you">
      {invites.length ? (
        <Card style={styles.invite}>
          <T variant="bodyStrong">You have an invitation</T>
          {asked ? (
            <T variant="small" color="ink2" testID="join-asked">Asked. You are in as soon as someone in that family opens Almari. Or open the invite link they sent you, which works at once.</T>
          ) : (
            <>
              <T variant="small" color="ink2">A family invited {account?.email}. Open the link they sent you, or ask to join here and anyone in the family lets you in when they next open Almari.</T>
              <Button
                label="Ask to join"
                size="md"
                variant="secondary"
                testID="ask-to-join"
                onPress={async () => {
                  for (const invite of invites) await askToJoin(invite.id);
                  setAsked(true);
                }}
              />
            </>
          )}
        </Card>
      ) : null}
      <T variant="body" color="ink2" style={{ marginBottom: 16 }}>{invites.length ? 'Or start your own family. ' : ''}Write your name as it is on your Aadhaar. Everything else can wait.</T>
      <TextField label="Full name" value={fullName} onChangeText={typing(setFullName)} autoCapitalize="words" required autoComplete="name" check={nameCheck} showCheck={tried} testID="you-name" />
      <DateField key={restored} label="Date of birth" value={dob} onChange={typing(setDob)} allowYearOnly past half={halfDob} onHalf={setHalfDob} helper="Only the year is fine, as on some older Aadhaar cards" testID="you-dob" />
      <Section title="Gender">
        <ChipChoice options={GENDERS} value={gender} onChange={typing(setGender)} testID="you-gender" />
      </Section>
      <TextField label="Mobile number" value={phone} onChangeText={typing(setPhone)} keyboardType="phone-pad" autoComplete="tel" check={checkPhone(phone.trim() === '+91' ? '' : phone)} testID="you-phone" />
      {saveAnyway.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  invite: { gap: space.sm, marginBottom: space.xl },
});
