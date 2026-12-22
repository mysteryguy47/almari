import { SHARING_ACTIVITY } from '@/domain/family-news';
import { family } from '@/domain/__tests__/factory';
import type { Family, PersonalSharing } from '@/domain/types';
import type { PersistedState } from '@/store/app-store';

import { familyNews } from '../family-news';

const NOW = 1_797_900_000_000;
const change = { id: 'c', at: NOW - 1000, by: 'mummy', kind: 'privacy' as const, text: SHARING_ACTIVITY.family };

/** Papa's phone, with one family from the server. `arrived`: its own record has come. */
function state(f: Family, { known, arrived = true }: { known?: PersonalSharing; arrived?: boolean } = {}): PersistedState {
  return {
    families: { [f.id]: f },
    session: { familyId: f.id },
    device: { sharingKnown: known ? { [f.id]: known } : undefined },
    cloud: { memberships: { [f.id]: { memberId: 'papa' } }, sync: { [f.id]: { base: arrived ? { family: {} } : {} } } },
  } as unknown as PersistedState;
}

describe('what Home tells about the families on this device', () => {
  it('tells of a changed setting, naming the family', () => {
    const f = family({ activity: [change] });
    expect(familyNews(state(f, { known: 'private' }), NOW).sharing).toEqual([{ value: 'family', by: 'Mummy', at: NOW - 1000, familyId: 'fam', familyName: "Sharma's" }]);
  });

  it('waits until the family has arrived: until then it only holds the ordinary setting', () => {
    const news = familyNews(state(family({ activity: [change] }), { known: 'private', arrived: false }), NOW);
    expect(news).toEqual({ learn: [], sharing: [], removals: [] });
    expect(familyNews(state(family(), { arrived: false }), NOW).learn).toEqual([]);
  });

  it('notes a family it sees for the first time', () => {
    expect(familyNews(state(family()), NOW)).toEqual({ learn: ['fam'], sharing: [], removals: [] });
  });

  it('says nothing of the sample family or one kept on this phone only', () => {
    expect(familyNews(state(family({ isSample: true, activity: [change] }), { known: 'private' }), NOW).sharing).toEqual([]);
    expect(familyNews(state(family({ storage: 'local', localViewerId: 'papa', activity: [change] }), { known: 'private' }), NOW).sharing).toEqual([]);
  });

  it('tells of a removal waiting for this person', () => {
    const f = family({ removalRequests: [{ memberId: 'ananya', requestedBy: 'mummy', at: NOW }] });
    expect(familyNews(state(f, { known: 'family' }), NOW).removals).toEqual([{ memberId: 'ananya', member: 'Ananya', by: 'Mummy', familyId: 'fam', familyName: "Sharma's" }]);
  });
});
