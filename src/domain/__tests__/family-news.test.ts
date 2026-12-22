import { removalsToApprove, SHARING_ACTIVITY, sharingNews } from '../family-news';
import type { ActivityEntry, PersonalSharing } from '../types';
import { family, member } from './factory';

const DAY = 86_400_000;
const NOW = 1_797_900_000_000;
const changed = (by: string, value: PersonalSharing, at = NOW - DAY, extra: Partial<ActivityEntry> = {}): ActivityEntry => ({ id: `${by}-${value}-${at}`, at, by, kind: 'privacy', text: SHARING_ACTIVITY[value], ...extra });
const joined = (by: string, at: number): ActivityEntry => ({ id: `${by}-joined`, at, by, kind: 'member', text: 'joined the family' });

// 22 Dec 2026: "Everyone in the family has been told" was said, and nobody was. A change to "Everyone sees
// everything" makes each person's own phone share their private papers, so it must be told.
describe('who sees personal papers changed', () => {
  it('is told with who changed it, until noted', () => {
    const f = family({ personalSharing: 'family', activity: [changed('mummy', 'family')] });
    expect(sharingNews(f, 'papa', 'private', NOW)).toEqual({ value: 'family', by: 'Mummy', at: NOW - DAY });
    expect(sharingNews(f, 'papa', 'family', NOW)).toBeNull();
  });

  it('is told both ways', () => {
    const f = family({ personalSharing: 'private', activity: [changed('mummy', 'private')] });
    expect(sharingNews(f, 'papa', 'family', NOW)).toMatchObject({ value: 'private', by: 'Mummy' });
  });

  it('is not told to the person who changed it on another device', () => {
    const f = family({ personalSharing: 'private', activity: [changed('papa', 'private')] });
    expect(sharingNews(f, 'papa', 'family', NOW)).toBe('learn');
  });

  it('is told without a name when its Activity line has not arrived, even after their own older change', () => {
    // The setting and the line travel as two records.
    const f = family({ personalSharing: 'family', activity: [changed('papa', 'private', NOW - 9 * DAY)] });
    expect(sharingNews(f, 'papa', 'private', NOW)).toEqual({ value: 'family', by: undefined, at: undefined });
  });

  it('is told however long ago it happened, on a device that knew the old setting', () => {
    const f = family({ personalSharing: 'family', activity: [changed('mummy', 'family', NOW - 90 * DAY)] });
    expect(sharingNews(f, 'papa', 'private', NOW)).toMatchObject({ by: 'Mummy' });
  });

  it('keeps the name of someone who has left since', () => {
    const f = family({ personalSharing: 'family', activity: [changed('chachi', 'family', NOW - DAY, { byName: 'Chachi' })] });
    expect(sharingNews(f, 'papa', 'private', NOW)).toMatchObject({ by: 'Chachi' });
  });

  describe('on a device that never noted the setting (a new phone, or the first start after this update)', () => {
    it('tells a recent change by someone else', () => {
      const f = family({ personalSharing: 'family', activity: [changed('mummy', 'family'), joined('papa', NOW - 60 * DAY)] });
      expect(sharingNews(f, 'papa', undefined, NOW)).toMatchObject({ value: 'family', by: 'Mummy' });
    });

    it('notes it quietly when nothing changed, or long ago, or before they joined', () => {
      expect(sharingNews(family(), 'papa', undefined, NOW)).toBe('learn');
      expect(sharingNews(family({ activity: [changed('mummy', 'family', NOW - 31 * DAY)] }), 'papa', undefined, NOW)).toBe('learn');
      expect(sharingNews(family({ activity: [joined('papa', NOW - DAY), changed('mummy', 'family', NOW - 2 * DAY)] }), 'papa', undefined, NOW)).toBe('learn');
    });
  });
});

describe('a removal waiting for a second member', () => {
  const f = family({
    members: [...family().members, member('chachi', { relation: 'Chachi' })],
    removalRequests: [{ memberId: 'chachi', requestedBy: 'papa', at: NOW }],
  });

  it('is shown to those who can approve it', () => {
    expect(removalsToApprove(f, 'mummy')).toEqual([{ memberId: 'chachi', member: 'Chachi', by: 'Papa' }]);
  });

  it('is not shown to the one who asked, the one it is about, or a child', () => {
    for (const id of ['papa', 'chachi', 'kabir']) expect(removalsToApprove(f, id)).toEqual([]);
  });

  it('goes once the member has left', () => {
    expect(removalsToApprove({ ...f, members: family().members }, 'mummy')).toEqual([]);
  });
});
