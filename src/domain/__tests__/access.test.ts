import { canRestore, canSee, familyListRow, keepsToThemselves, seenByOthers, seenByWholeFamily, theirsOnceJoined } from '../access';
import type { DocItem, Family, Member } from '../types';
import { doc, family, member } from './factory';

describe('a family as a list shows it', () => {
  // 18 Dec 2026: a family this device has no key for yet showed as a blank row with "0 members".
  const base = { id: 'f', name: '', members: [], storage: 'cloud' } as unknown as Family;
  it('says a family not opened here is not opened here, not that it is empty', () => {
    expect(familyListRow(base)).toEqual({ title: 'Not opened on this device', subtitle: 'Its key is not here yet' });
  });
  it('names an opened family and counts its members', () => {
    const opened = { ...base, name: 'Khurana', members: [{}, {}] } as unknown as Family;
    expect(familyListRow(opened)).toEqual({ title: 'Khurana', subtitle: '2 members' });
    expect(familyListRow({ ...opened, members: [{}], storage: 'local' } as unknown as Family)).toEqual({ title: 'Khurana', subtitle: '1 member · on this phone only' });
  });
});

describe('another adult’s own papers, in a family that keeps them private', () => {
  // 23 Dec 2026: a PAN card saved for Mummy ended on "Not available … or it was removed", as if it was lost.
  const shut = family({ personalSharing: 'private' });

  it('are theirs alone', () => {
    expect(keepsToThemselves(shut, 'papa', 'mummy')?.id).toBe('mummy');
  });

  it('is nobody’s case but theirs: yourself, a child, an elder without the app, the whole family', () => {
    for (const id of ['papa', 'kabir', 'dadi', 'somebody-removed', undefined]) expect(keepsToThemselves(shut, 'papa', id)).toBeUndefined();
  });

  it('and nobody’s at all where everyone sees everything', () => {
    for (const m of family().members) expect(keepsToThemselves(family(), 'papa', m.id)).toBeUndefined();
  });
});

describe('someone invited who has not joined, in a family that keeps personal papers private', () => {
  // 23 Dec 2026: from the moment Dadi's profile was claimed until she joined, nobody at all could open
  // her papers, not even who had saved them. On a family kept on one phone she cannot even join yet.
  const withNani = (nani: Partial<Member>) => family({ personalSharing: 'private', members: [member('papa'), member('mummy'), member('nani', nani)] });
  const invited = withNani({ status: 'invited' });
  const joined = withNani({ status: 'active' });
  const voterId = doc('voter', { ownerId: 'nani', createdBy: 'papa' });

  it('the family keeps their papers until they join, then only they see them', () => {
    for (const id of ['papa', 'mummy']) {
      expect(canSee(invited, id, voterId)).toBe(true);
      expect(keepsToThemselves(invited, id, 'nani')).toBeUndefined();
      expect(canSee(joined, id, voterId)).toBe(false);
      expect(keepsToThemselves(joined, id, 'nani')?.id).toBe('nani');
    }
    expect(canSee(joined, 'nani', voterId)).toBe(true);
  });

  it('what is "Only me" stays with who saved it', () => {
    const mine = { ...voterId, onlyMe: true };
    expect(['papa', 'mummy', 'nani'].filter((id) => canSee(invited, id, mine))).toEqual(['papa']);
  });

  it('is known beforehand, so the form can say it', () => {
    expect(theirsOnceJoined(invited, 'nani')?.id).toBe('nani');
    expect(theirsOnceJoined(joined, 'nani')).toBeUndefined();
    expect(theirsOnceJoined({ ...invited, personalSharing: 'family' }, 'nani')).toBeUndefined();
    expect(theirsOnceJoined(invited, 'papa')).toBeUndefined();
  });

  it('is not named where it would stay readable after they join (Activity, the profile)', () => {
    expect(seenByOthers(invited, voterId)).toBe(true);
    expect(seenByWholeFamily(invited, voterId)).toBe(false);
  });
});

describe('who finds a deleted paper in Recently deleted', () => {
  const gone = (extra: Partial<DocItem>) => doc('d', { deletedAt: 1, deletedBy: 'papa', ...extra });
  const who = (f: Family, d: DocItem) => ['papa', 'mummy', 'ananya'].filter((id) => canRestore(f, id, d));

  it('the one who marked it Only me', () => {
    expect(who(family(), gone({ ownerId: 'papa', createdBy: 'papa', onlyMe: true }))).toEqual(['papa']);
  });

  it('its owner alone, where personal papers are private', () => {
    expect(who(family({ personalSharing: 'private' }), gone({ ownerId: 'mummy', createdBy: 'papa' }))).toEqual(['mummy']);
  });

  it('everyone, for the family’s papers, a child’s, and those kept for someone since removed', () => {
    const shut = family({ personalSharing: 'private' });
    for (const ownerId of [undefined, 'kabir', 'somebody-removed']) expect(who(shut, gone({ ownerId }))).toEqual(['papa', 'mummy', 'ananya']);
    expect(who(family(), gone({ ownerId: 'mummy' }))).toEqual(['papa', 'mummy', 'ananya']);
  });
});
