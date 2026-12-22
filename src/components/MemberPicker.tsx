import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { displayName } from '@/domain/access';
import type { ID, Member } from '@/domain/types';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';

import { Avatar } from './Bits';
import { Icon } from './Icon';
import { Pressy } from './Pressy';
import { T } from './Text';

export const FAMILY = 'family';

/** "For whom?" A row of faces. Optionally a Family choice first, and multiple selection for tasks. */
export function MemberPicker({
  members, value, onChange, allowFamily, familyLabel = 'Family', multiple, testID,
}: {
  members: Member[];
  value: ID[];
  onChange: (value: ID[]) => void;
  allowFamily?: boolean;
  familyLabel?: string;
  multiple?: boolean;
  testID?: string;
}) {
  const { palette } = useTheme();
  // Two people tapped while the page is still opening come together, before the faces are drawn again: both count.
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  const toggle = (id: ID) => {
    if (!multiple) return onChange([id]);
    const now = latest.current;
    latest.current = id === FAMILY ? [] : now.includes(id) ? now.filter((v) => v !== id) : [...now.filter((v) => v !== FAMILY), id];
    onChange(latest.current);
  };
  const isOn = (id: ID) => (multiple && id === FAMILY ? value.length === 0 : value.includes(id));
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {allowFamily ? (
        <Pressy testID={testID ? `${testID}-family` : undefined} onPress={() => toggle(FAMILY)} style={styles.item} accessibilityState={{ selected: isOn(FAMILY) }} accessibilityLabel={familyLabel}>
          <View style={[styles.familyIcon, { backgroundColor: palette.inlandSoft, borderColor: isOn(FAMILY) ? palette.accent : 'transparent' }]}>
            <Icon name="Users" size={24} color="inland" />
          </View>
          <T variant="smallStrong" color={isOn(FAMILY) ? 'accent' : 'ink2'} numberOfLines={1}>{familyLabel}</T>
        </Pressy>
      ) : null}
      {members.map((m) => (
        <Pressy key={m.id} testID={testID ? `${testID}-${m.id}` : undefined} onPress={() => toggle(m.id)} style={styles.item} accessibilityState={{ selected: isOn(m.id) }} accessibilityLabel={m.fullName}>
          <Avatar member={m} size={56} ring={isOn(m.id)} />
          <T variant="smallStrong" color={isOn(m.id) ? 'accent' : 'ink2'} numberOfLines={1}>{displayName(m)}</T>
        </Pressy>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.md, paddingVertical: space.xs },
  item: { alignItems: 'center', gap: 6, width: 72 },
  familyIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
});
