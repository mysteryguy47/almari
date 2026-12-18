import { familyListRow } from '../access';
import type { Family } from '../types';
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
