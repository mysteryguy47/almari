import { Redirect, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Avatar, Chip, Nameplate } from '@/components/Bits';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Fields';
import { Card, goHome, Row, Screen, Section } from '@/components/Layout';
import { SharingChoice } from '@/components/SharingChoice';
import { Sheet } from '@/components/Sheet';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { T } from '@/components/Text';
import { WheelColumn, WheelFrame } from '@/components/Wheel';
import { activeAccountMembers, displayName, familyRow, findMember } from '@/domain/access';
import { canApproveRemoval, canCancelRemoval, eldestBirthYear, establishedYear, isAccountGone } from '@/domain/family-rules';
import type { PersonalSharing } from '@/domain/types';
import { checkFamilyName, LIMITS } from '@/domain/validation';
import { ensureReauth } from '@/lib/reauth';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import * as cloudActions from '@/sync/actions';
import { useTheme } from '@/theme/ThemeProvider';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

/** Family name, the privacy setting everyone can see and change, members, removals, and leaving. */
export default function FamilySettings() {
  const ctx = useCtx();
  const renameFamily = useApp((s) => s.renameFamily);
  const setPersonalSharing = useApp((s) => s.setPersonalSharing);
  const serverMembers = useApp((s) => (ctx ? s.cloud?.sync[ctx.family.id]?.members : undefined));
  const { palette } = useTheme();
  const [name, setName] = useState(ctx?.family.name ?? '');
  const [pendingSharing, setPendingSharing] = useState<PersonalSharing>();
  const [leaving, setLeaving] = useState(false);
  // While it leaves or is deleted, this page has nothing to show but that: it may be the next family's by then.
  const [going, setGoing] = useState<string>();
  if (going) {
    return (
      <Screen title={going} back={false} testID="family-going">
        <ActivityIndicator color={palette.accent} style={styles.going} />
      </Screen>
    );
  }
  if (!ctx) return <Redirect href="/" />;
  const { family, viewerId } = ctx;
  const sample = !!family.isSample;
  const local = family.storage === 'local';
  // Nobody else is signed in to it, so leaving is deleting it, and the page says so.
  const lastOne = local || (!!serverMembers?.[viewerId] && Object.keys(serverMembers).length === 1);
  const approveRemoval = (memberId: string) => (sample ? Promise.resolve(useApp.getState().approveRemoval(memberId)) : cloudActions.approveRemoval(memberId));
  const cancelRemoval = (memberId: string) => (sample ? Promise.resolve(useApp.getState().cancelRemoval(memberId)) : cloudActions.cancelRemoval(memberId));

  const nameCheck = checkFamilyName(name);
  return (
    <Screen title="Family" subtitle={family.name} testID="settings-family-screen">
      <Section title="Name">
        <TextField label="Family name" value={name} onChangeText={setName} max={LIMITS.familyName} check={nameCheck} testID="rename" />
        {name.trim() !== family.name && nameCheck.level !== 'error' ? (
          <Button label="Save the name" size="md" onPress={() => { renameFamily(name); toast('Renamed. Everyone sees the new name.', { tone: 'success' }); }} />
        ) : null}
      </Section>

      <EstablishedYear />

      <Section title="Who sees personal papers">
        <SharingChoice value={family.personalSharing} onChange={(v) => v !== family.personalSharing && setPendingSharing(v)} />
        <T variant="small" color="ink2">Everyone in the family sees this setting and can change it. Every change is announced to all. There is no admin.</T>
      </Section>

      {family.removalRequests.length ? (
        <Section title="Waiting for a second member">
          <Card padded={false}>
            {family.removalRequests.map((r, i) => {
              const member = findMember(family, r.memberId);
              const canApprove = canApproveRemoval(family, viewerId, r.memberId);
              const aboutMe = r.memberId === viewerId;
              const askedBy = displayName(findMember(family, r.requestedBy));
              return (
                <View key={r.memberId} style={[styles.request, i > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line } : null]}>
                  <T variant="bodyStrong">{aboutMe ? 'A request to remove you' : `Remove ${member?.fullName ?? 'a member'}?`}</T>
                  <T variant="small" color="ink2">{aboutMe ? `${askedBy} asked to remove you from the family. It happens only if a second member approves.` : `Asked by ${askedBy}.`}</T>
                  <View style={styles.row}>
                    {canApprove ? (
                      <Button label="Approve" size="md" variant="danger" full={false} onPress={async () => { const res = await approveRemoval(r.memberId); toast(res.ok ? 'Removed' : res.error, { tone: res.ok ? 'success' : 'warn' }); }} testID="approve-removal" />
                    ) : aboutMe ? null : (
                      <T variant="small" color="ink3">{r.requestedBy === viewerId ? 'You asked; someone else must approve.' : 'Waiting for another member.'}</T>
                    )}
                    {canCancelRemoval(family, viewerId, r.memberId) ? (
                      <Button
                        label="Cancel request"
                        size="md"
                        variant="secondary"
                        full={false}
                        onPress={async () => { const res = await cancelRemoval(r.memberId); if (res && !res.ok) toast(res.error, { tone: 'warn' }); }}
                        testID="cancel-removal"
                      />
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>
        </Section>
      ) : null}

      <Section title={`Members (${family.members.length})`}>
        <Card padded={false}>
          {familyRow(family).map((m, i) => (
            <Row
              key={m.id}
              title={m.id === viewerId ? `${m.fullName} (you)` : m.fullName}
              subtitle={m.status === 'memorial' ? 'In loving memory' : m.status === 'invited' ? `Invited: ${m.email}` : isAccountGone(m, serverMembers) ? 'No longer in this family' : m.kind === 'account' ? m.email : m.isPet ? 'Pet' : 'Profile only'}
              left={<Avatar member={m} size={40} />}
              divider={i > 0}
              onPress={() => router.push(`/member/${m.id}`)}
            />
          ))}
        </Card>
        <Button label="Add a member" icon="UserPlus" variant="secondary" onPress={() => router.push('/member/new')} />
      </Section>

      {!family.isSample ? (
        <Section title={lastOne ? 'Delete' : 'Leave'}>
          <T variant="small" color="ink2">
            {local
              ? `${family.name} is kept on this phone only. Deleting it takes every paper in it off this phone, for good. To keep them, save a backup file first.`
              : lastOne
              ? `Only you are signed in to ${family.name}. Deleting it takes every paper in it off your devices and our server, for good. Need any of them? Share or save them first.`
              : 'You keep nothing of the family’s common papers; your own personal papers leave with you. The family keeps going without you.'}
          </T>
          {local ? <Button label="Save a backup file" icon="Download" variant="secondary" onPress={() => router.push('/settings/backup')} testID="family-backup" /> : null}
          <Button label={`${lastOne ? 'Delete' : 'Leave'} ${family.name}`} icon={lastOne ? 'Trash' : 'LogOut'} variant="danger" onPress={() => setLeaving(true)} testID="leave-family" />
        </Section>
      ) : null}

      <Sheet
        visible={!!pendingSharing}
        onClose={() => setPendingSharing(undefined)}
        title={pendingSharing === 'private' ? 'Make personal papers private?' : 'Share personal papers with everyone?'}
        subtitle={pendingSharing === 'private' ? 'Each person will see only their own personal papers, plus the family’s. Everyone is told.' : 'Everyone will see everyone’s personal papers. Only me items stay private. Everyone is told.'}
      >
        <SlideToConfirm
          label="Slide to change"
          testID="slide-sharing"
          onConfirm={() => {
            if (pendingSharing) setPersonalSharing(pendingSharing);
            setPendingSharing(undefined);
            // Told by a card on their Home (SafetyCards), when their Almari next opens (22 Dec 2026).
            const others = activeAccountMembers(family).some((m) => m.id !== viewerId);
            toast(others ? 'Changed. The others see it on Home when they next open Almari.' : 'Changed.', { tone: 'success' });
          }}
        />
      </Sheet>
      <Sheet
        visible={leaving}
        onClose={() => setLeaving(false)}
        title={`${lastOne ? 'Delete' : 'Leave'} ${family.name}?`}
        subtitle={local ? 'It is on this phone only, so this cannot be undone.' : lastOne ? 'Nobody else is signed in to it, so this cannot be undone.' : 'You can be invited back any time.'}
      >
        <SlideToConfirm
          label={lastOne ? 'Slide to delete' : 'Slide to leave'}
          tone="sindoor"
          testID="slide-leave"
          onConfirm={async () => {
            setLeaving(false);
            if (lastOne && !(await ensureReauth(`Deleting ${family.name} cannot be undone.`, { fresh: true }))) return;
            setGoing(`${lastOne ? 'Deleting' : 'Leaving'} ${family.name}`);
            const result = await cloudActions.leaveFamily(family.id, lastOne);
            if (!result.ok) {
              setGoing(undefined);
              return toast(result.error, { tone: 'warn' });
            }
            const later = result.value === 'later';
            toast(
              lastOne
                ? later ? `${family.name} was deleted here. Our server’s copy goes as soon as there is internet.` : `${family.name} was deleted`
                : later ? `You are leaving ${family.name}. It finishes as soon as there is internet.` : 'You left the family',
            );
            goHome();
          }}
        />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  request: { padding: space.lg, gap: 4 },
  row: { flexDirection: 'row', gap: space.md, marginTop: space.sm, alignItems: 'center', flexWrap: 'wrap' },
  going: { marginTop: space.xxl },
});

/**
 * The nameplate's "Est." year. There is none until the family picks one: a birth year on the home
 * screen tells anyone holding the phone how old someone is. The eldest member's birth year is
 * offered as one choice, never filled in on its own.
 */
function EstablishedYear() {
  const ctx = useCtx();
  const setEstablishedYear = useApp((st) => st.setEstablishedYear);
  const thisYear = new Date().getFullYear();
  const current = ctx ? establishedYear(ctx.family) : undefined;
  const [picking, setPicking] = useState(false);
  const [year, setYear] = useState(current ?? thisYear);
  const years = useMemo(() => Array.from({ length: thisYear - 1850 + 1 }, (_, i) => ({ value: thisYear - i, label: String(thisYear - i) })), [thisYear]);
  if (!ctx) return null;
  const eldest = eldestBirthYear(ctx.family);
  const open = picking || !!current;
  const save = (y: number) => {
    setEstablishedYear(y);
    setYear(y);
    toast(`The nameplate now says Est. ${y}`, { tone: 'success' });
  };
  return (
    <Section title="Year on the nameplate">
      <View style={yearStyles.preview}>
        <Nameplate name={ctx.family.name} est={open ? year : undefined} />
      </View>
      {open ? (
        <WheelFrame>
          <WheelColumn items={years} value={year} onChange={setYear} width={110} label="Year of establishment" testID="family-year" />
        </WheelFrame>
      ) : null}
      <View style={yearStyles.actions}>
        {open && year !== current ? <Button label={`Save ${year}`} size="md" onPress={() => save(year)} testID="family-year-save" /> : null}
        {!open ? <Button label="Add a year" icon="Plus" size="md" variant="secondary" full={false} onPress={() => setPicking(true)} testID="family-year-add" /> : null}
        {eldest && year !== eldest && current !== eldest ? (
          <Chip label={`Use the eldest member’s birth year (${eldest})`} onPress={() => save(eldest)} testID="family-year-eldest" />
        ) : null}
        {open ? (
          <Chip
            label="No year on the nameplate"
            onPress={() => {
              if (current) {
                setEstablishedYear(undefined);
                toast('The year is off the nameplate', { tone: 'success' });
              }
              setPicking(false);
              setYear(thisYear);
            }}
            testID="family-year-none"
          />
        ) : null}
        <T variant="small" color="ink3">
          {current ? 'Everyone in the family sees this year on their home screen.' : 'No year is shown. Add the year your family dates from, if you like.'}
        </T>
      </View>
    </Section>
  );
}

const yearStyles = StyleSheet.create({
  preview: { alignItems: 'center', marginBottom: space.md },
  actions: { gap: space.sm, marginTop: space.md, alignItems: 'flex-start' },
});

