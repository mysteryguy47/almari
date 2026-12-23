/**
 * Pieces shared by the Locker screens: who an item belongs to, the Only me
 * switch, and the delete-with-undo flow.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { displayName, findMember, keepsToThemselves, seenByOthers, theirsOnceJoined } from '@/domain/access';
import type { Family, ID, Member, Ownable } from '@/domain/types';
import type { Collection } from '@/store/app-store';
import { useApp } from '@/store/app-store';
import { useCtx } from '@/store/hooks';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { ToggleRow } from './Fields';
import { Icon } from './Icon';
import { Card, goBack, goHome, Section } from './Layout';
import { FAMILY, MemberPicker } from './MemberPicker';
import { Sheet } from './Sheet';
import { SlideToConfirm } from './SlideToConfirm';
import { T } from './Text';

export function OwnerPicker({ family, viewerId, value, onChange, allowFamily, title = 'Whose is it?' }: {
  family: Family; viewerId: ID; value: ID | undefined; onChange: (id: ID | undefined) => void; allowFamily?: boolean; title?: string;
}) {
  const members = family.members.filter((m: Member) => m.status !== 'memorial' && !m.isPet);
  return (
    <Section title={title}>
      <MemberPicker
        members={members}
        value={[value ?? FAMILY]}
        onChange={(v) => onChange(v[0] === FAMILY ? undefined : v[0])}
        allowFamily={allowFamily}
        familyLabel="Family"
        testID="owner"
      />
      <HandOverNote family={family} viewerId={viewerId} ownerId={value} />
    </Section>
  );
}

/** Why something is, or soon will be, for one person alone: "This family keeps personal papers private." and what that means here. */
export function PrivateNote({ line, testID }: { line: string; testID?: string }) {
  return (
    <Card style={styles.private}>
      <Icon name="Lock" size={20} color="inland" />
      <T variant="small" color="ink2" style={styles.flex} testID={testID}>This family keeps personal papers private. {line}</T>
    </Card>
  );
}

/**
 * Said before saving: in a family that keeps personal papers private, what is saved for another adult
 * is theirs alone from then on (for someone invited: once they join). It was nowhere said, and after
 * Save the page answered "Not available. It may be private to someone else, or it was removed", as if
 * the paper was lost (23 Dec 2026).
 */
export function HandOverNote({ family, viewerId, ownerId }: { family: Family; viewerId: ID; ownerId: ID | undefined }) {
  const now = keepsToThemselves(family, viewerId, ownerId);
  const later = theirsOnceJoined(family, ownerId);
  if (now) return <PrivateNote line={`Once you save this, only ${displayName(now)} can open it.`} testID="hand-over" />;
  if (later) return <PrivateNote line={`Once ${displayName(later)} joins, only ${displayName(later)} can open this.`} testID="hand-over" />;
  return null;
}

/** The pages the form lies on, as `useNavigation().getState()` gives them. */
type Pages = { index: number; routes: readonly { name: string; params?: object }[] } | undefined;

/**
 * The end of such a save: says whose it is now, and goes back to where the form was opened. The page
 * of item `itemId` may lie under the form: it has nothing to show any more, so it is left as well.
 */
export function leaveHandedOver(to: Member, pages?: Pages, itemId?: ID) {
  toast(`Saved. Now only ${displayName(to)} can open it.`, { tone: 'success' });
  const under = pages?.routes[pages.index - 1]?.params as { id?: ID } | undefined;
  if (!pages || !itemId || under?.id !== itemId) goBack();
  else if (pages.index > 1) router.dismiss(2);
  else goHome(); // the item was opened by its address: its page is the first one
}

export function OnlyMeToggle({ visible, value, onChange }: { visible: boolean; value: boolean; onChange: (v: boolean) => void }) {
  if (!visible) return null;
  return (
    <Card style={{ marginBottom: space.lg }}>
      <ToggleRow title="Only me" subtitle="Nobody else in the family sees this, whatever the family setting." value={value} onValueChange={onChange} testID="only-me" />
    </Card>
  );
}

export function ownerName(family: Family, viewerId: ID, ownerId: ID | undefined): string {
  if (!ownerId) return 'Family';
  if (ownerId === viewerId) return 'Yours';
  return displayName(findMember(family, ownerId));
}

/** Who can bring it back from Recently deleted. What only the viewer sees stays theirs alone there too. */
export function restoredBy(family: Family | undefined, item: Ownable | undefined): string {
  return family && item && !seenByOthers(family, item) ? 'Only you can restore it.' : 'Anyone in the family can restore it.';
}

/** A Delete button that asks once (slide to confirm) and offers Undo. */
export function DeleteItem({ collection, id, title }: { collection: Collection; id: ID; title: string }) {
  const ctx = useCtx();
  const deleteItem = useApp((s) => s.deleteItem);
  const restoreItem = useApp((s) => s.restoreItem);
  const [open, setOpen] = useState(false);
  const item = ((ctx?.family[collection] ?? []) as Ownable[]).find((i) => i.id === id);
  return (
    <View style={{ marginTop: space.lg }}>
      <Button label="Delete" icon="Trash" variant="danger" onPress={() => setOpen(true)} testID="delete" />
      <Sheet visible={open} onClose={() => setOpen(false)} title={`Delete ${title}?`} subtitle={`Kept in Recently deleted for 30 days. ${restoredBy(ctx?.family, item)}`}>
        <SlideToConfirm
          label="Slide to delete"
          tone="sindoor"
          testID="slide-delete"
          onConfirm={() => {
            setOpen(false);
            deleteItem(collection, id);
            toast(`Deleted ${title}`, { action: { label: 'Undo', onPress: () => restoreItem(collection, id) } });
            goBack();
          }}
        />
      </Sheet>
    </View>
  );
}

export function NotFound() {
  return (
    <Card>
      <T variant="body" color="ink2">This item is not available. It may be private to someone else, or it was deleted.</T>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  private: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md },
});
