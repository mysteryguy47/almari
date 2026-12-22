import { Redirect, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/Bits';
import { Button } from '@/components/Button';
import { TextField } from '@/components/Fields';
import { goBack, Screen, Section } from '@/components/Layout';
import { useLeaveGuard } from '@/components/LeaveGuard';
import { NotFound } from '@/components/ItemBits';
import { countFilled, More } from '@/components/More';
import { Sheet } from '@/components/Sheet';
import { SlideToConfirm } from '@/components/SlideToConfirm';
import { checkPhone, checkRequiredText } from '@/domain/validation';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

const ROLES = ['Family doctor', 'CA', 'Lawyer', 'Insurance agent', 'Electrician', 'Plumber', 'Society office', 'Gas agency', 'Car mechanic'];

/** Kaam ke numbers: the diary that once sat beside the landline. */
export default function ContactScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ctx = useCtx();
  const saveContact = useApp((s) => s.saveContact);
  const deleteContact = useApp((s) => s.deleteContact);
  const c = ctx && id !== 'new' ? ctx.family.contacts.find((x) => x.id === id) : undefined;
  const [name, setName] = useState(c?.name ?? '');
  const [role, setRole] = useState(c?.role ?? '');
  const [phone, setPhone] = useState(c?.phone ?? '+91 ');
  const [notes, setNotes] = useState(c?.notes ?? '');
  const [tried, setTried] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const leave = useLeaveGuard({ name, role, phone, notes });
  if (!ctx) return <Redirect href="/" />;
  if (id !== 'new' && !c) {
    return (
      <Screen title="Kaam ka number" testID="contact">
        <NotFound />
      </Screen>
    );
  }

  const checks = { name: checkRequiredText(name, 'Name', 60), phone: checkRequiredText(phone.replace('+91', ''), 'Number', 20) };
  const save = () => {
    setTried(true);
    const problem = [checks.name, checks.phone].find((x) => x.level === 'error');
    if (problem) return toast(problem.message ?? 'Something is missing', { tone: 'warn' });
    saveContact({ id: c?.id, name: name.trim(), role: role.trim() || 'Other', phone: phone.trim(), notes: notes.trim() || undefined });
    toast('Number saved', { tone: 'success' });
    leave.allow();
    goBack();
  };

  return (
    <Screen title={c ? 'Edit number' : 'Kaam ka number'} footer={<Button label="Save" onPress={save} testID="contact-save" />} testID="contact">
      <TextField label="Name" value={name} onChangeText={setName} autoCapitalize="words" required check={checks.name} showCheck={tried} placeholder="Dr. Mehta" testID="contact-name" />
      <TextField label="Number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" required check={checks.phone.level === 'error' ? checks.phone : checkPhone(phone)} showCheck={tried || phone.length > 6} testID="contact-phone" />
      <Section title="Who are they?">
        <View style={styles.chips}>
          {ROLES.map((r) => <Chip key={r} label={r} selected={role === r} onPress={() => setRole(r)} />)}
        </View>
        <TextField label="Or type it" value={role} onChangeText={setRole} />
      </Section>
      <More summary="Notes: clinic timings, account number with them" filled={countFilled(notes)} initiallyOpen={countFilled(notes) > 0} testID="contact-more">
        <TextField label="Notes" value={notes} onChangeText={setNotes} multiline max={200} placeholder="Clinic timings, account number with them…" />
      </More>
      {c ? (
        <>
          <Button label="Delete" icon="Trash" variant="danger" onPress={() => setConfirmDelete(true)} testID="contact-delete" />
          <Sheet visible={confirmDelete} onClose={() => setConfirmDelete(false)} title={`Delete ${c.name}?`} subtitle="The number and notes go for everyone in the family.">
            <SlideToConfirm
              label="Slide to delete"
              tone="sindoor"
              testID="slide-delete-contact"
              onConfirm={() => {
                setConfirmDelete(false);
                deleteContact(c.id);
                toast(`Deleted ${c.name}`);
                leave.allow();
                goBack();
              }}
            />
          </Sheet>
        </>
      ) : null}
      {leave.sheet}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
