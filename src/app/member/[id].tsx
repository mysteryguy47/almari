import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useSaveAnyway } from '@/components/SaveAnyway';
import { Button } from '@/components/Button';
import { ChipChoice, DateField, Segmented, TextField, ToggleRow, type HalfDate } from '@/components/Fields';
import { InviteActions, InviteSheet, inviteMessage } from '@/components/InviteShare';
import { PrivateNote } from '@/components/ItemBits';
import { Card, goBack, Screen, Section } from '@/components/Layout';
import { useLeaveGuard } from '@/components/LeaveGuard';
import { countFilled, More, MoreGroup } from '@/components/More';
import { Sheet } from '@/components/Sheet';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { T } from '@/components/Text';
import { displayName } from '@/domain/access';
import { ageFrom, ageWords } from '@/domain/dates';
import { checkRemoval, isAccountGone } from '@/domain/family-rules';
import { ID_KINDS, ID_LABELS, type Gender, type IdKind, type MemberKind } from '@/domain/types';
import { checkAadhaar, checkDrivingLicence, checkEmail, checkPan, checkPassport, checkPersonName, checkPhone, checkVoterId, OK, type Check } from '@/domain/validation';
import { BLOOD_GROUPS, GENDERS } from '@/lib/options';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import { cancelInvite, inviteMember, requestRemoval } from '@/sync/actions';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

const ID_CHECKS: Record<IdKind, (v: string) => Check> = {
  aadhaar: checkAadhaar, pan: checkPan, voter: checkVoterId, dl: checkDrivingLicence, passport: checkPassport,
};

/** Add or edit a member. Email only for people who will open the app. */
export default function MemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ctx = useCtx();
  const saveMember = useApp((s) => s.saveMember);
  const serverMembers = useApp((s) => (ctx ? s.cloud?.sync[ctx.family.id]?.members : undefined));
  const setMemorial = useApp((s) => s.setMemorial);
  const m = ctx && id !== 'new' ? ctx.family.members.find((x) => x.id === id) : undefined;
  const isMe = !!m && m.id === ctx?.viewerId;

  const [kind, setKind] = useState<MemberKind>(m?.kind ?? 'account');
  const [fullName, setFullName] = useState(m?.fullName ?? '');
  const [relation, setRelation] = useState(m?.relation ?? '');
  const [gender, setGender] = useState<Gender | undefined>(m?.gender);
  const [dob, setDob] = useState<string | undefined>(m?.dob);
  const [halfDob, setHalfDob] = useState<HalfDate>();
  const [phone, setPhone] = useState(m?.phone ?? '');
  const [email, setEmail] = useState(m?.email ?? '');
  const [bloodGroup, setBloodGroup] = useState(m?.bloodGroup);
  const [petTicked, setPetTicked] = useState(m?.isPet ?? false);
  const [ids, setIds] = useState<Partial<Record<IdKind, string>>>(m?.ids ?? {});
  const [emergency, setEmergency] = useState(m?.emergency ?? {});
  const [moreOpen, setMoreOpen] = useState(!!m && countFilled(m.dob, m.gender, m.phone, m.bloodGroup) > 0);
  const [tried, setTried] = useState(false);
  const saveAnyway = useSaveAnyway();
  const [error, setError] = useState<string>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<{ link: string; name: string; email: string }>();
  const leave = useLeaveGuard({ kind, fullName, relation, gender, dob, halfDob, phone, email, bloodGroup, petTicked, ids, emergency });

  if (!ctx) return <Redirect href="/" />;
  if (id !== 'new' && !m) return <Redirect href="/" />;
  const { family } = ctx;
  const accountLocked = !!m?.accountId; // a signed-in member's email is their login

  // What the page asks follows these two. What it does not ask is neither checked nor saved: half an
  // email typed before "No" stopped every save without a word, and "This is a pet", ticked before
  // "Yes, with their email", kept the person as a pet with no invite (23 Dec 2026).
  const isPet = kind === 'profile' && petTicked;
  const asksEmail = kind === 'account' || !!m?.email;
  const asksMore = !isPet;
  // Their own papers are theirs alone, or will be once they join: the numbers on them are kept off this card.
  const privateNumbers = kind === 'account' && family.personalSharing === 'private';

  const age = ageFrom(dob);
  const checks = {
    name: checkPersonName(fullName),
    email: asksEmail ? checkEmail(email, kind === 'account') : OK,
  };

  const save = async () => {
    setTried(true);
    setError(undefined);
    // The message sits by the field; the toast says it wherever the screen is scrolled.
    const problem = [checks.name, checks.email].find((c) => c.level === 'error');
    if (problem) return toast(problem.message ?? 'Something is missing', { tone: 'warn' });
    if (asksMore && halfDob) {
      setMoreOpen(true);
      return toast(`Date of birth: ${halfDob.why}`, { tone: 'warn' });
    }
    // Numbers saved before and left as they were are not asked about again: a stored typo (or the
    // sample family's made-up numbers) never blocks saving other changes.
    const changed = (k: IdKind) => (ids[k] ?? '').trim() !== (m?.ids?.[k] ?? '').trim();
    const numbers = asksMore ? [...ID_KINDS.filter(changed).map((k) => [ID_LABELS[k], ID_CHECKS[k](ids[k] ?? '')] as [string, Check]), ['Mobile', checkPhone(phone)] as [string, Check]] : [];
    saveAnyway.confirm([...numbers, ['Email', checks.email]], () => void commit());
  };

  const commit = async () => {
    const more = asksMore || m ? { gender, dob, phone: phone.trim() || undefined, bloodGroup, ids, emergency } : { ids: {}, emergency: {} };
    const result = saveMember({
      id: m?.id, kind, accountId: m?.accountId, fullName: fullName.trim(), relation: relation.trim() || undefined,
      email: asksEmail ? email.trim() || undefined : undefined, isPet, ...more,
    });
    if (!result.ok) return setError(result.error);
    leave.allow(); // saved: every way out from here is fine
    // Someone who will open the app gets an invite link (a new one if their email changed).
    // A family on this phone only has no server to make an invite on: that waits for cloud backup.
    const needsInvite = !family.isSample && family.storage !== 'local' && kind === 'account' && !m?.accountId && (!m?.inviteLink || m.email !== email.trim().toLowerCase());
    if (needsInvite) {
      setBusy(true);
      const made = await inviteMember(result.value);
      setBusy(false);
      if (!made.ok) {
        toast(`Saved, but the invite could not be made: ${made.error}`, { tone: 'warn' });
        return goBack();
      }
      return setInvite({ link: made.value, name: relation.trim() || fullName.trim().split(/\s+/)[0], email: email.trim().toLowerCase() });
    }
    const later = !m && kind === 'account' && family.storage === 'local' ? '. Invite them after cloud backup.' : '';
    toast(m ? 'Saved' : `${fullName.trim()} added${later}`, { tone: 'success' });
    goBack();
  };

  const accountGone = isAccountGone(m, serverMembers);
  const removal = m ? checkRemoval(family, ctx.viewerId, m.id, accountGone) : undefined;
  const pending = m ? family.removalRequests.find((r) => r.memberId === m.id) : undefined;

  return (
    <Screen title={m ? (isMe ? 'Your profile' : `Edit ${fullName || 'member'}`) : 'Add a family member'} footer={<Button label="Save" onPress={save} loading={busy} testID="member-save" />} testID="member">
      {!m ? (
        <Section title="Will they open the app?">
          <Segmented<MemberKind>
            value={kind}
            onChange={setKind}
            options={[{ value: 'account', label: 'Yes, with their email' }, { value: 'profile', label: 'No (child, elder, pet)' }]}
            testID="member-kind"
          />
          <T variant="small" color="ink3">
            {kind === 'account'
              ? family.storage === 'local'
                ? 'This family is on this phone only. Save their email now; once you back up to the cloud from Settings, you get a link to send them.'
                : 'You get a link to send them. They open it, sign in with this email, and they are in.'
              : 'The family keeps their papers. They can claim the profile later with their own email.'}
          </T>
        </Section>
      ) : null}
      {m && m.kind === 'profile' && !m.isPet && m.status !== 'memorial' ? (
        <Card style={styles.claim}>
          <ToggleRow
            title="Claim this profile"
            subtitle="Got their own email? They sign in and their papers come with them."
            value={kind === 'account'}
            onValueChange={(v) => setKind(v ? 'account' : 'profile')}
            testID="member-claim"
          />
          {privateNumbers ? (
            <PrivateNote line={`Once ${displayName(m)} joins, only ${displayName(m)} can open ${displayName(m)}’s papers. Until then the whole family can.`} testID="claim-private" />
          ) : null}
        </Card>
      ) : null}
      {kind === 'profile' && !m ? <ToggleRow title="This is a pet" subtitle="Vaccinations, registration, the vet’s number" value={petTicked} onValueChange={setPetTicked} testID="member-pet" /> : null}

      <TextField label={isPet ? 'Name' : 'Full name, as on Aadhaar'} value={fullName} onChangeText={setFullName} autoCapitalize="words" required check={checks.name} showCheck={tried} testID="member-name" />
      <TextField label="What you call them (optional)" value={relation} onChangeText={setRelation} placeholder="Papa, Mummy, Dadi, Chotu" testID="member-relation" />
      {asksEmail ? (
        <TextField
          label="Email"
          value={email}
          onChangeText={accountLocked ? () => undefined : setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          required={kind === 'account'}
          check={checks.email}
          showCheck={tried}
          helper={accountLocked ? 'This is how they sign in, so it cannot be changed here.' : 'Their Google or sign-in email'}
          testID="member-email"
        />
      ) : null}
      {asksMore ? (
        <>
          <More
            summary="Date of birth, gender, mobile, blood group"
            filled={countFilled(dob, gender, phone, bloodGroup)}
            open={moreOpen}
            onToggle={setMoreOpen}
            testID="member-more"
          >
            <DateField label="Date of birth" value={dob} onChange={setDob} allowYearOnly past half={halfDob} onHalf={setHalfDob} helper={age ? `${ageWords(age, { mark: ' (approx.)' })} old` : 'Only the year is fine. Used for age-based reminders.'} testID="member-dob" />
            <MoreGroup title="Gender">
              <ChipChoice options={GENDERS} value={gender} onChange={setGender} />
            </MoreGroup>
            <TextField label="Mobile" value={phone} onChangeText={setPhone} keyboardType="phone-pad" check={checkPhone(phone)} />
            <MoreGroup title="Blood group">
              <View style={styles.blood}>
                <ChipChoice options={BLOOD_GROUPS} value={bloodGroup} onChange={setBloodGroup} />
              </View>
            </MoreGroup>
          </More>
          <More
            title="ID numbers"
            summary={`Aadhaar, PAN, voter ID, licence, passport.${privateNumbers ? '' : ' They fill in by themselves when the papers are added.'}`}
            filled={countFilled(...ID_KINDS.map((k) => ids[k]))}
            initiallyOpen={tried && ID_KINDS.some((k) => ID_CHECKS[k](ids[k] ?? '').level === 'error')}
            testID="member-ids"
          >
            {privateNumbers ? (
              <T variant="small" color="ink2" testID="ids-read-by-all">The whole family can read what is typed here. The number on a private paper is not copied here: only its owner sees it.</T>
            ) : null}
            {ID_KINDS.map((k) => (
              <TextField
                key={k}
                label={ID_LABELS[k]}
                value={ids[k] ?? ''}
                onChangeText={(v) => setIds((cur) => ({ ...cur, [k]: v }))}
                keyboardType={k === 'aadhaar' ? 'number-pad' : undefined}
                autoCapitalize={k === 'aadhaar' ? 'none' : 'characters'}
                check={ID_CHECKS[k](ids[k] ?? '')}
                testID={`member-id-${k}`}
              />
            ))}
          </More>
          <More
            title="Emergency card"
            summary="Allergies, conditions, medicines, doctor, who to call"
            filled={countFilled(emergency.allergies, emergency.conditions, emergency.medicines, emergency.doctor, emergency.contacts)}
            testID="member-emergency"
          >
            <TextField label="Allergies" value={emergency.allergies ?? ''} onChangeText={(v) => setEmergency((e) => ({ ...e, allergies: v }))} />
            <TextField label="Conditions" value={emergency.conditions ?? ''} onChangeText={(v) => setEmergency((e) => ({ ...e, conditions: v }))} />
            <TextField label="Regular medicines" value={emergency.medicines ?? ''} onChangeText={(v) => setEmergency((e) => ({ ...e, medicines: v }))} multiline />
            <TextField label="Doctor" value={emergency.doctor ?? ''} onChangeText={(v) => setEmergency((e) => ({ ...e, doctor: v }))} />
            <TextField label="Emergency contacts" value={emergency.contacts ?? ''} onChangeText={(v) => setEmergency((e) => ({ ...e, contacts: v }))} multiline />
          </More>
        </>
      ) : null}
      {error ? <T variant="smallStrong" color="sindoor">{error}</T> : null}

      {m && m.status === 'invited' && m.inviteLink && !family.isSample ? (
        <Card style={styles.danger}>
          <T variant="bodyStrong">Invited, not joined yet</T>
          <T variant="small" color="ink2">Send this link again if they cannot find it. It works only for {m.email}.</T>
          <InviteActions link={m.inviteLink} message={inviteMessage(m.relation || m.fullName.split(/\s+/)[0], family.name, m.inviteLink)} />
          <Button
            label="Cancel the invite"
            variant="ghost"
            testID="invite-cancel"
            onPress={async () => {
              const r = await cancelInvite(m.id);
              toast(r.ok ? 'Invite cancelled. Save again to make a new one.' : r.error, { tone: r.ok ? 'info' : 'warn' });
            }}
          />
        </Card>
      ) : null}

      {m && !isMe ? (
        <Card style={styles.danger}>
          {m.kind === 'profile' && !m.isPet ? (
            <ToggleRow
              title="In loving memory"
              subtitle="The profile becomes read-only, reminders stop, and the papers stay for claims."
              value={m.status === 'memorial'}
              onValueChange={(v) => setMemorial(m.id, v)}
              testID="member-memorial"
            />
          ) : null}
          {pending && !accountGone ? (
            <T variant="small" color="haldi">A request to remove {m.fullName} is waiting for a second member to approve it in Settings → Family.</T>
          ) : removal?.ok ? (
            <>
              {accountGone ? <T variant="small" color="ink2" testID="member-account-gone">{m.fullName} has left this family, or deleted their Almari account. You can remove their card.</T> : null}
              <Button label={removal.needsApproval ? 'Ask to remove from the family' : 'Remove from the family'} icon="Trash" variant="danger" onPress={() => setConfirmRemove(true)} testID="member-remove" />
            </>
          ) : removal ? (
            <T variant="small" color="ink2">{removal.reason}</T>
          ) : null}
        </Card>
      ) : null}

      <Sheet
        visible={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={`Remove ${m?.fullName ?? ''}?`}
        subtitle={removal?.ok && removal.needsApproval ? 'Nobody is the boss: a second member must approve before it happens.' : m?.status === 'invited' ? 'Their invite stops working, and papers kept for them move to Recently deleted.' : 'Their papers move to Recently deleted.'}
      >
        <View style={styles.sheet}>
          <SlideToConfirm
            label={removal?.ok && removal.needsApproval ? 'Slide to ask' : 'Slide to remove'}
            tone="sindoor"
            testID="slide-remove"
            onConfirm={async () => {
              setConfirmRemove(false);
              if (!m) return;
              const r = family.isSample ? useApp.getState().requestRemoval(m.id) : await requestRemoval(m.id);
              if (!r.ok) return toast(r.error, { tone: 'warn' });
              toast(r.value === 'removed' ? `${m.fullName} removed` : 'Asked. Another member must approve.', { tone: 'success' });
              leave.allow();
              goBack();
            }}
          />
        </View>
      </Sheet>
      {invite ? (
        <InviteSheet
          visible
          onClose={() => {
            setInvite(undefined);
            goBack();
          }}
          name={invite.name}
          email={invite.email}
          familyName={family.name}
          link={invite.link}
        />
      ) : null}
      {saveAnyway.sheet}
      {leave.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  danger: { gap: space.md, marginTop: space.lg },
  claim: { marginBottom: space.lg },
  sheet: { paddingBottom: space.md },
  blood: { marginBottom: space.lg },
});
