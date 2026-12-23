/**
 * The app's state on the device: families, profile numbers, privacy, deletes
 * and restores, the PIN lockout, the sample family, saving, and wiping on
 * sign-out. Signing in itself is real now and tested against the server
 * (tests/backend).
 */
import { canSee } from '@/domain/access';
import { SAMPLE_FAMILY_ID, SAMPLE_VIEWER_ID } from '@/domain/sample';
import { emptyFamily } from '@/sync/model';
import { emptySync } from '@/sync/types';

jest.mock('expo-crypto', () => {
  const nodeCrypto = jest.requireActual('crypto');
  return {
    randomUUID: () => nodeCrypto.randomUUID(),
    getRandomBytes: (n: number) => new Uint8Array(nodeCrypto.randomBytes(n)),
    digestStringAsync: async (_alg: string, data: string) => nodeCrypto.createHash('sha256').update(data).digest('hex'),
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  };
});

const mockMemory = new Map<string, string>();
jest.mock('@/store/kv', () => ({
  kv: {
    // The store loads as it is imported, before this file's own lines run: empty storage then.
    getItem: async (k: string) => mockMemory?.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockMemory.set(k, v),
    removeItem: async (k: string) => void mockMemory.delete(k),
  },
}));
jest.mock('@/store/files', () => ({ removeFile: jest.fn(async () => undefined) }));

// Imported after the mocks on purpose: the store reads storage as it is created.
// eslint-disable-next-line import/first
import { useApp, viewerIdOf } from '../app-store';
// eslint-disable-next-line import/first
import { flushSaves } from '../persist-storage';

const store = () => useApp.getState();
const family = () => {
  const s = store();
  return s.families[s.session.familyId as string];
};
const viewer = () => viewerIdOf(store()) as string;

/** Signed in as Ayush, with one family where he is member "m-ayush". */
function signedInFamily(name = "Khurana's", familyId = 'fam-1') {
  useApp.setState((d) => {
    d.cloud ??= {
      userId: 'user-ayush', email: 'ayush@example.com', name: 'Ayush Khurana', google: false, hasPassword: true,
      keyring: [{ version: 1, amk: 'x' }], currentVersion: 1, familyKeys: {}, memberships: {}, sync: {},
    };
    d.cloud.memberships[familyId] = { memberId: 'm-ayush' };
    d.cloud.sync[familyId] = emptySync();
  });
  const f = emptyFamily(familyId, name, 'm-ayush');
  f.members.push({ id: 'm-ayush', kind: 'account', accountId: 'user-ayush', email: 'ayush@example.com', fullName: 'Ayush Khurana', ids: {}, status: 'active', createdAt: 1 });
  store().addFamily(f, true);
}

const you = (fullName: string) => ({ fullName, dob: '1990-01-01', gender: 'female' as const });

beforeEach(() => {
  mockMemory.clear();
  useApp.setState({
    families: {}, session: {}, cloud: undefined,
    device: { theme: 'system', pinFailures: 0, biometrics: false, seenPrototypeNote: false, deviceId: 'dev-1' },
  });
});

describe('families on this device', () => {
  it('knows who the viewer is from the account’s membership', () => {
    signedInFamily();
    expect(viewer()).toBe('m-ayush');
  });

  it('switches only between families the account belongs to', () => {
    signedInFamily("Khurana's", 'fam-1');
    signedInFamily("Arora's", 'fam-2');
    store().switchFamily('fam-1');
    expect(family().name).toBe("Khurana's");
    store().switchFamily('not-mine');
    expect(family().name).toBe("Khurana's");
  });

  it('forgets a family the account left, and opens another', () => {
    signedInFamily("Khurana's", 'fam-1');
    signedInFamily("Arora's", 'fam-2');
    store().forgetFamily('fam-2');
    expect(store().families['fam-2']).toBeUndefined();
    expect(store().cloud?.memberships['fam-2']).toBeUndefined();
    expect(store().session.familyId).toBe('fam-1');
  });

  it('marks an invited email as invited, and announces privacy changes', () => {
    signedInFamily();
    expect(store().saveMember({ kind: 'account', fullName: 'Riya Khurana', email: 'Riya@Example.com', ids: {} }).ok).toBe(true);
    const riya = family().members.find((m) => m.fullName === 'Riya Khurana');
    expect(riya).toMatchObject({ status: 'invited', email: 'riya@example.com' });
    store().setPersonalSharing('private');
    expect(family().personalSharing).toBe('private');
    expect(family().activity[0].text).toMatch(/private/);
  });

  it('leaving takes the viewer’s personal items and member card with them', () => {
    signedInFamily();
    const me = viewer();
    store().saveNote({ title: 'Mine', body: 'x', onlyMe: true });
    store().saveDocument({ templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: me, onlyMe: false, files: [] });
    store().saveDocument({ templateId: 'house-deed', title: 'Flat', scope: 'common', onlyMe: false, files: [] });
    store().leaveLocally();
    expect(family().notes).toHaveLength(0);
    expect(family().documents.map((d) => d.title)).toEqual(['Flat']);
    expect(family().members.some((m) => m.id === me)).toBe(false);
  });

  // 19 Dec 2026: once someone left, Activity said "Someone" for everything they had done.
  it('Activity keeps the names of people who have since left', () => {
    signedInFamily();
    store().saveNote({ title: 'Shopping', body: 'x', onlyMe: false });
    expect(family().activity[0]).toMatchObject({ by: 'm-ayush', byName: 'Ayush' });
    store().leaveLocally();
    expect(family().activity[0]).toMatchObject({ text: 'left the family', byName: 'Ayush' });
    expect(family().activity.every((a) => a.byName === 'Ayush')).toBe(true);
  });

  it('a member who left on another device keeps their name in Activity', () => {
    signedInFamily();
    useApp.setState((d) => {
      d.families['fam-1'].members.push({ id: 'm-riya', kind: 'account', fullName: 'Riya Khurana', relation: 'Didi', ids: {}, status: 'active', createdAt: 2 });
    });
    store().dropMember('m-riya', 'm-riya');
    expect(family().activity[0]).toMatchObject({ by: 'm-riya', text: 'left the family', byName: 'Didi' });
  });
});

describe('on this phone only, and cloud only', () => {
  it('makes a phone-only family without an account, with the viewer set', () => {
    store().useWithoutAccount();
    const r = store().createLocalFamily("Arora's", you('Neha Arora'));
    expect(r.ok).toBe(true);
    expect(family()).toMatchObject({ name: "Arora's", storage: 'local' });
    expect(family().members.find((m) => m.id === viewer())?.fullName).toBe('Neha Arora');
    expect(store().cloud).toBeUndefined();
  });

  it('writes no papers of a cloud-only family to the device, and starts its sync again', async () => {
    signedInFamily();
    store().saveNote({ title: 'Locker', body: 'SBI 214', onlyMe: false });
    useApp.setState((d) => {
      if (d.cloud) d.cloud.sync['fam-1'].cursor = 99;
    });
    store().setCloudOnly('fam-1', true);
    await flushSaves();
    const saved = JSON.parse(mockMemory.get('almari-state') as string).state;
    expect(saved.families['fam-1'].notes).toEqual([]);
    expect(saved.families['fam-1'].members).toEqual([]);
    expect(saved.cloud.sync['fam-1'].cursor).toBe(0);
    expect(JSON.stringify(saved)).not.toContain('SBI 214');
    expect(family().notes).toHaveLength(1); // still open in memory
    store().setCloudOnly('fam-1', false);
    await flushSaves();
    expect(JSON.parse(mockMemory.get('almari-state') as string).state.families['fam-1'].notes).toHaveLength(1);
  });

  it('Bada text is on or off for this device; off leaves no field behind', () => {
    store().setTextSize('large');
    expect(store().device.textSize).toBe('large');
    store().setTextSize('normal');
    expect('textSize' in store().device).toBe(false);
  });

  it('sets and clears the family year', () => {
    signedInFamily();
    store().setEstablishedYear(1931);
    expect(family().establishedYear).toBe(1931);
    store().setEstablishedYear(undefined);
    expect(family().establishedYear).toBeUndefined();
  });
});

describe('documents and profile numbers', () => {
  beforeEach(() => signedInFamily());

  it('a PAN document fills the profile, and editing the profile updates the document', () => {
    const me = viewer();
    const docId = store().saveDocument({
      templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: me, onlyMe: false, number: 'abcpe 1234f',
      files: [{ id: 'f1', name: 'pan.jpg', mime: 'image/jpeg', size: 1000, kind: 'image' }],
    });
    expect(family().members.find((m) => m.id === me)?.ids.pan).toBe('ABCPE1234F');

    const meMember = family().members.find((m) => m.id === me)!;
    store().saveMember({ ...meMember, ids: { ...meMember.ids, pan: 'ABCPE9999F' } });
    expect(family().documents.find((d) => d.id === docId)?.number).toBe('ABCPE9999F');
  });

  it('an "Only me" number never reaches the profile the family reads (report M7)', () => {
    const me = viewer();
    const file = { id: 'f1', name: 'pan.jpg', mime: 'image/jpeg', size: 1000, kind: 'image' as const };
    const docId = store().saveDocument({ templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: me, onlyMe: true, number: 'ABCPE1234F', files: [file] });
    expect(family().members.find((m) => m.id === me)?.ids.pan).toBeUndefined();

    // Shared, then made private: the number it put on the profile comes off again.
    store().saveDocument({ id: docId, templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: me, onlyMe: false, number: 'ABCPE1234F', files: [file] });
    expect(family().members.find((m) => m.id === me)?.ids.pan).toBe('ABCPE1234F');
    store().saveDocument({ id: docId, templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: me, onlyMe: true, number: 'ABCPE1234F', files: [file] });
    expect(family().members.find((m) => m.id === me)?.ids.pan).toBeUndefined();

    // A profile edit leaves the private paper's own number alone.
    const meMember = family().members.find((m) => m.id === me)!;
    store().saveMember({ ...meMember, ids: { ...meMember.ids, pan: 'ZZZPZ9999Z' } });
    expect(family().documents.find((d) => d.id === docId)?.number).toBe('ABCPE1234F');
  });

  it('a paper moved to the right person takes its number off the wrong one (23 Dec 2026)', () => {
    const me = viewer();
    const nani = store().saveMember({ kind: 'profile', fullName: 'Nani Khurana', ids: {} });
    if (!nani.ok) throw new Error('no Nani');
    const ids = (id: string) => family().members.find((m) => m.id === id)?.ids;
    const paper = { templateId: 'pan', title: 'PAN card', scope: 'personal' as const, onlyMe: false, number: 'ABCPE1234F', files: [] };
    const id = store().saveDocument({ ...paper, ownerId: me });
    expect(ids(me)?.pan).toBe('ABCPE1234F');

    store().saveDocument({ ...paper, id, ownerId: nani.value });
    expect(ids(nani.value)?.pan).toBe('ABCPE1234F');
    expect(ids(me)?.pan).toBeUndefined();
  });

  it('…but not a number that is the first person’s own all the same', () => {
    const me = viewer();
    const nani = store().saveMember({ kind: 'profile', fullName: 'Nani Khurana', ids: {} });
    if (!nani.ok) throw new Error('no Nani');
    const pan = () => family().members.find((m) => m.id === me)?.ids.pan;
    const paper = { templateId: 'pan', title: 'PAN card', scope: 'personal' as const, onlyMe: false, number: 'ABCPE1234F', files: [] };
    // Saved twice, as papers could be before the one-per-person rule: the other one still says so.
    const twice = store().saveDocument({ ...paper, ownerId: me });
    store().saveDocument({ ...paper, ownerId: me });
    store().saveDocument({ ...paper, id: twice, ownerId: nani.value });
    expect(pan()).toBe('ABCPE1234F');
  });

  it('repairs a number an older version copied from an "Only me" paper (report M7)', () => {
    const me = viewer();
    const file = { id: 'f1', name: 'a.jpg', mime: 'image/jpeg', size: 1000, kind: 'image' as const };
    store().saveDocument({ templateId: 'voter-id', title: 'Voter ID', scope: 'personal', ownerId: me, onlyMe: true, number: 'ABC1234567', files: [file] });
    // What the old version did: the same number on the profile.
    const meMember = family().members.find((m) => m.id === me)!;
    store().saveMember({ ...meMember, ids: { ...meMember.ids, voter: 'ABC1234567', pan: 'ABCPE1234F' } });
    store().unsharePrivateNumbers();
    const after = family().members.find((m) => m.id === me)!;
    expect(after.ids.voter).toBeUndefined();
    expect(after.ids.pan).toBe('ABCPE1234F'); // a number with no private paper stays
  });

  it('deletes are soft, restorable, and purged after 30 days', () => {
    const id = store().saveNote({ title: 'Locker', body: 'SBI 214', onlyMe: false });
    store().deleteItem('notes', id);
    expect(family().notes.find((n) => n.id === id)?.deletedAt).toBeDefined();
    store().restoreItem('notes', id);
    expect(family().notes.find((n) => n.id === id)?.deletedAt).toBeUndefined();
    store().deleteItem('notes', id);
    store().purgeDeleted(Date.now() + 29 * 86_400_000);
    expect(family().notes).toHaveLength(1);
    store().purgeDeleted(Date.now() + 31 * 86_400_000);
    expect(family().notes).toHaveLength(0);
  });

  it('only credit cards keep a limit, statement day and due day', () => {
    const id = store().saveCard({
      type: 'debit', bank: 'SBI', number: '4111111111111111', network: 'visa', onlyMe: false,
      creditLimit: 5000, statementDay: 3, dueDay: 20,
    });
    const saved = family().cards.find((c) => c.id === id)!;
    expect([saved.creditLimit, saved.statementDay, saved.dueDay]).toEqual([undefined, undefined, undefined]);
  });

  it('removing a child puts their papers in Recently deleted, and they can come back', () => {
    // Seen on a tester: "Their papers move to Recently deleted", but they were wiped with their files.
    signedInFamily();
    const kid = store().saveMember({ kind: 'profile', fullName: 'Chotu Khurana', ids: {} });
    const kidId = kid.ok ? kid.value : '';
    const doc = store().saveDocument({ templateId: 'birth-certificate', title: 'Chotu birth certificate', scope: 'personal', ownerId: kidId, onlyMe: false, files: [] });
    const docId = typeof doc === 'string' ? doc : (doc as { ok: boolean; value: string }).value;
    expect(store().requestRemoval(kidId).ok).toBe(true);
    const binned = family().documents.find((d) => d.title === 'Chotu birth certificate');
    expect(binned?.deletedAt).toBeDefined();
    expect(family().members.some((m) => m.id === kidId)).toBe(false);
    store().restoreItem('documents', binned?.id ?? docId);
    const back = family().documents.find((d) => d.title === 'Chotu birth certificate');
    expect(back?.deletedAt).toBeUndefined();
    expect(back?.ownerId).toBeUndefined(); // a family paper now that Chotu is gone
  });

  // 22 Dec 2026: what this person knows of the setting, so that only someone else's change is told on Home.
  it('knows the setting for personal papers it changed itself, and notes a change it was told of', () => {
    const id = family().id;
    store().setPersonalSharing('private');
    expect(store().device.sharingKnown?.[id]).toBe('private');
    // Someone else's change arrives from the server.
    useApp.setState((s) => {
      s.families[id].personalSharing = 'family';
    });
    expect(store().device.sharingKnown?.[id]).toBe('private');
    store().noteSharing(id);
    expect(store().device.sharingKnown?.[id]).toBe('family');
    store().forgetFamily(id);
    expect(store().device.sharingKnown?.[id]).toBeUndefined();
  });

  it('a repeating task comes round again once it is done, only once', () => {
    // Seen on a tester: "Repeat: monthly" was saved but nothing ever came round again.
    const t = store().saveTask({ title: 'Pay the maid', assignees: [], repeat: 'monthly', dueAt: '2026-12-04T18:00' });
    const id = t.ok ? t.value : '';
    const copies = () => family().tasks.filter((x) => x.title === 'Pay the maid' && !x.deletedAt);
    store().setTaskDone(id, true);
    expect(copies()).toHaveLength(2);
    const next = copies().find((x) => x.id !== id);
    expect(next?.done).toBe(false);
    expect(next?.repeat).toBe('monthly');
    expect(next?.dueAt && next.dueAt > '2026-12-04T18:00').toBe(true);
    // Reopened and ticked again: still one next task.
    store().setTaskDone(id, false);
    store().setTaskDone(id, true);
    expect(copies()).toHaveLength(2);
    // A one-off task just ends.
    const once = store().saveTask({ title: 'Buy a gas cylinder', assignees: [], repeat: 'none', dueAt: '2026-12-04T18:00' });
    store().setTaskDone(once.ok ? once.value : '', true);
    expect(family().tasks.filter((x) => x.title === 'Buy a gas cylinder')).toHaveLength(1);
  });

  it('a monthly task on the 31st stays on month ends, not the 28th (report M3)', () => {
    jest.useFakeTimers({ now: new Date(2027, 0, 31, 12), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      const t = store().saveTask({ title: 'Pay rent', assignees: [], repeat: 'monthly', dueAt: '2027-01-31T10:00' });
      let id = t.ok ? t.value : '';
      const seen: string[] = [];
      for (const day of [new Date(2027, 1, 28, 12), new Date(2027, 2, 31, 12), new Date(2027, 3, 30, 12)]) {
        store().setTaskDone(id, true);
        const next = family().tasks.find((x) => x.id === family().tasks.find((y) => y.id === id)?.nextTaskId)!;
        seen.push(next.dueAt!);
        id = next.id;
        jest.setSystemTime(day);
      }
      expect(seen).toEqual(['2027-02-28T10:00', '2027-03-31T10:00', '2027-04-30T10:00']);
      // Moving a copy's date by hand makes that the new day.
      store().saveTask({ ...family().tasks.find((x) => x.id === id)!, dueAt: '2027-04-15T10:00' });
      store().setTaskDone(id, true);
      const after = family().tasks.find((x) => x.id === family().tasks.find((y) => y.id === id)?.nextTaskId)!;
      expect(after.dueAt).toBe('2027-05-15T10:00');
    } finally {
      jest.useRealTimers();
    }
  });

  it('reopening a repeating task takes back its next copy, unless someone changed that copy', () => {
    // Seen on a tester: ticked by mistake, unticked, and two "life certificate" tasks stayed open.
    const t = store().saveTask({ title: 'Life certificate', assignees: [], repeat: 'yearly', dueAt: '2026-12-26T11:00' });
    const id = t.ok ? t.value : '';
    const open = () => family().tasks.filter((x) => x.title === 'Life certificate' && !x.done && !x.deletedAt);
    store().setTaskDone(id, true);
    store().setTaskDone(id, false);
    expect(open().map((x) => x.id)).toEqual([id]);
    expect(family().tasks.find((x) => x.id === id)?.nextTaskId).toBeUndefined();
    // The next copy was edited before the undo: it is kept.
    store().setTaskDone(id, true);
    const nextId = family().tasks.find((x) => x.id === id)?.nextTaskId ?? '';
    const next = family().tasks.find((x) => x.id === nextId);
    store().saveTask({ id: nextId, title: 'Life certificate', assignees: [], repeat: 'yearly', dueAt: '2027-11-30T11:00', note: next?.note });
    store().setTaskDone(id, false);
    expect(open()).toHaveLength(2);
  });

  it('a deleted task waits in Recently deleted and comes back', () => {
    const t = store().saveTask({ title: 'Book the plumber', assignees: [], repeat: 'none' });
    const id = t.ok ? t.value : '';
    store().deleteTask(id);
    const gone = family().tasks.find((x) => x.id === id);
    expect(gone?.deletedAt).toBeDefined();
    expect(gone?.deletedBy).toBeDefined();
    store().restoreTask(id);
    expect(family().tasks.find((x) => x.id === id)?.deletedAt).toBeUndefined();
    expect(family().activity[0].text).toBe('restored the task Book the plumber');
  });

  it('deleting a contact is written in the activity log', () => {
    const id = store().saveContact({ name: 'Sharma ji', role: 'Plumber', phone: '+91 98765 01234' });
    store().deleteContact(id);
    expect(family().contacts.some((c) => c.id === id)).toBe(false);
    expect(family().activity[0].text).toBe('removed Sharma ji from Kaam ke numbers');
  });
});

describe('removing a member needs a second member', () => {
  it('works in the sample family of three account members', () => {
    store().startSample();
    expect(store().requestRemoval('s-papa')).toEqual({ ok: true, value: 'requested' });
    expect(store().approveRemoval('s-papa').ok).toBe(false); // the requester cannot approve
    store().setViewAs('s-mummy');
    expect(store().approveRemoval('s-papa').ok).toBe(true);
    expect(family().members.some((m) => m.id === 's-papa')).toBe(false);
  });
});

describe('app PIN', () => {
  it('five wrong PINs make the pad wait, longer each time; nothing is wiped and nothing unlocks', async () => {
    signedInFamily();
    await store().setPin('4826');
    const t = 1_000_000_000;
    const at = (now: number) => ({ clock: 'boot', now });
    expect(await store().verifyPin('4826', at(t))).toEqual({ status: 'ok' });
    for (let left = 4; left >= 1; left--) {
      expect(await store().verifyPin('0000', at(t))).toEqual({ status: 'wrong', attemptsLeft: left });
    }
    expect(await store().verifyPin('0000', at(t))).toEqual({ status: 'wait', left: 30_000 });
    // While waiting, even the right PIN is not checked.
    expect(await store().verifyPin('4826', at(t + 29_000))).toEqual({ status: 'wait', left: 1_000 });
    // The count is kept across the wait: the next wrong PIN waits 5 minutes, then an hour.
    expect(await store().verifyPin('0000', at(t + 30_000))).toEqual({ status: 'wait', left: 300_000 });
    expect(await store().verifyPin('0000', at(t + 330_000))).toEqual({ status: 'wait', left: 3_600_000 });
    expect(store().device.pinFailures).toBe(7);
    expect(Object.keys(store().families)).toHaveLength(1);
    expect(store().cloud?.userId).toBe('user-ayush');
    // The right PIN after the wait opens and starts the count again.
    expect(await store().verifyPin('4826', at(t + 3_930_000))).toEqual({ status: 'ok' });
    expect(store().device.pinFailures).toBe(0);
    expect(store().device.pinWait).toBeUndefined();
    expect(store().device.pinWaitUntil).toBeUndefined();
  });

  it('re-test N10: moving the date and time forward does not end the wait; a restart counts only the time since it', async () => {
    signedInFamily();
    await store().setPin('4826');
    const at = (now: number) => ({ clock: 'boot', now });
    for (let i = 0; i < 5; i++) await store().verifyPin('0000', at(50_000));
    // The phone's date moved two hours ahead: the ordinary clock is not what the wait reads.
    const wall = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3_600_000);
    try {
      expect(await store().verifyPin('4826', at(60_000))).toEqual({ status: 'wait', left: 20_000 });
    } finally {
      wall.mockRestore();
    }
    // The phone restarted (its boot clock starts again from 0): only the 5 s since then count.
    expect(await store().verifyPin('4826', at(5_000))).toEqual({ status: 'wait', left: 25_000 });
    expect(await store().verifyPin('4826', at(80_001))).toEqual({ status: 'ok' });
  });

  it('a wait saved by an older version goes on from what is left of it, then on the steady clock', async () => {
    signedInFamily();
    await store().setPin('4826');
    useApp.setState((d) => {
      d.device.pinFailures = 5;
      d.device.pinWaitUntil = Date.now() + 20_000;
    });
    const first = await store().verifyPin('4826', { clock: 'boot', now: 1_000 });
    expect(first.status).toBe('wait');
    expect((first as { left: number }).left).toBeGreaterThan(19_000);
    expect(store().device.pinWaitUntil).toBeUndefined();
    expect(store().device.pinWait).toMatchObject({ at: 1_000, clock: 'boot' });
    expect(await store().verifyPin('4826', { clock: 'boot', now: 21_001 })).toEqual({ status: 'ok' });
  });

  it('recovery words: only a hash is kept, typed in any case and spacing they still match', async () => {
    const words = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    await store().setRecoveryWords(words);
    expect(JSON.stringify(store().device)).not.toContain('abandon');
    expect(await store().checkRecoveryWords(`  ABANDON ability\nable about above absent absorb abstract absurd abuse access accident `)).toBe(true);
    expect(await store().checkRecoveryWords(words.replace('accident', 'account'))).toBe(false);
  });

  it('a new PIN clears the wait and any reset in progress', async () => {
    signedInFamily();
    await store().setPin('4826');
    for (let i = 0; i < 6; i++) await store().verifyPin('0000', { clock: 'boot', now: 1_000 });
    store().startPinReset('user-ayush');
    store().markPinResetVerified();
    await store().setPin('7351');
    expect(store().device.pinFailures).toBe(0);
    expect(store().device.pinWait).toBeUndefined();
    expect(store().device.pinReset).toBeUndefined();
    expect(await store().verifyPin('7351')).toEqual({ status: 'ok' });
  });
});

describe('sample family', () => {
  it('opens as Ananya, can be viewed as another account member, and leaves no trace', () => {
    store().startSample();
    expect(viewer()).toBe(SAMPLE_VIEWER_ID);
    store().setViewAs('s-kabir'); // profile-only members cannot be "viewed as"
    expect(viewer()).toBe(SAMPLE_VIEWER_ID);
    store().setViewAs('s-papa');
    expect(viewer()).toBe('s-papa');
    store().exitSample();
    expect(store().families[SAMPLE_FAMILY_ID]).toBeUndefined();
  });

  it('returns to the account’s own family after the sample', () => {
    signedInFamily();
    store().startSample();
    store().exitSample();
    expect(store().session.familyId).toBe('fam-1');
  });
});

describe('saving on this device', () => {
  it('writes changes to storage, without the loading flag', async () => {
    signedInFamily();
    await flushSaves();
    const saved = JSON.parse(mockMemory.get('almari-state') as string);
    expect(saved.state.families['fam-1'].name).toBe("Khurana's");
    expect(saved.state.cloud.userId).toBe('user-ayush');
    expect(saved.state.hydrated).toBeUndefined();
  });

  it('signing out wipes everything but the look (theme and text size)', async () => {
    signedInFamily();
    store().setTheme('dark');
    store().setTextSize('large');
    const before = store().device.deviceId;
    store().clearLocal();
    expect(store().families).toEqual({});
    expect(store().cloud).toBeUndefined();
    expect(store().device.theme).toBe('dark');
    expect(store().device.textSize).toBe('large');
    expect(store().device.deviceId).not.toBe(before);
  });

  it('a deleted account takes its families; one kept on this phone only stays, unless its person was told', () => {
    signedInFamily();
    const dukaan = store().createLocalFamily('Dukaan', { fullName: 'Ayush Khurana' });
    if (!dukaan.ok) throw new Error(dukaan.error);
    const [before, asked] = [store().device.deviceId, store()];
    store().forgetAccount();
    expect(Object.keys(store().families)).toEqual([dukaan.value]);
    expect(store()).toMatchObject({ cloud: undefined, session: { familyId: dukaan.value }, device: { noAccount: true } });
    expect(store().device.deviceId).not.toBe(before);
    // Asked for here, with the warning that Dukaan goes too: everything goes.
    useApp.setState({ families: asked.families, session: asked.session, device: asked.device, cloud: { ...asked.cloud!, deleting: [dukaan.value] } });
    store().forgetAccount();
    expect(store()).toMatchObject({ families: {}, session: {}, cloud: undefined });
    expect(store().device.noAccount).toBeUndefined();
  });
});

describe('version labels in the activity log', () => {
  it('keep capitals that matter', () => {
    const { inSentence } = jest.requireActual('../app-store');
    expect(inSentence('Attested by CA')).toBe('attested by CA');
    expect(inSentence('Self-attested copy')).toBe('self-attested copy');
    expect(inSentence('PVC card')).toBe('PVC card');
  });
});

describe('private items stay out of what the whole family reads', () => {
  // Found on production, 18 Dec 2026: another member's Activity read "Ayush added the note QA only me
  // note on phone 1", and a PAN kept private by the family setting still put its number on the profile.
  beforeEach(() => signedInFamily());
  const latest = () => family().activity[0].text;
  const meNow = () => family().members.find((m) => m.id === viewer())!;

  it('Activity names an Only me note by its kind alone, and a shared one by its title', () => {
    store().saveNote({ title: 'Loan from Sharma ji', body: 'x', onlyMe: true });
    expect(latest()).toBe('added a private note');
    store().saveNote({ title: 'Locker', body: 'SBI 214', onlyMe: false });
    expect(latest()).toBe('added the note Locker');
  });

  it('a private login, bank account or card names neither its title nor its bank', () => {
    store().saveLogin({ title: 'Dating app', username: 'me', kind: 'login', onlyMe: true });
    expect(latest()).toBe('added a private login');
    store().saveBankAccount({ bank: 'Kotak', type: 'savings', accountNumber: '1234567890', onlyMe: true });
    expect(latest()).toBe('added a private bank account');
    store().saveCard({ type: 'credit', bank: 'Amex', number: '378282246310005', network: 'amex', onlyMe: true });
    expect(latest()).toBe('added a private card');
    expect(family().activity.map((a) => a.text).join(' ')).not.toMatch(/Dating|Kotak|Amex/);
  });

  it('deleting, restoring and adding a version to an Only me paper do not name it', () => {
    const id = store().saveDocument({ templateId: 'medical-report', title: 'HIV test', scope: 'personal', ownerId: viewer(), onlyMe: true, files: [] });
    store().addDocVersion(id, 'Second opinion', [{ id: 'f1', name: 'p.jpg', mime: 'image/jpeg', size: 10 } as never]);
    expect(latest()).toBe('added a version of a private paper');
    store().deleteItem('documents', id);
    expect(latest()).toBe('deleted a private paper');
    store().restoreItem('documents', id);
    expect(latest()).toBe('restored a private paper');
    expect(family().activity.map((a) => a.text).join(' ')).not.toMatch(/HIV|opinion/);
  });

  it('a personal paper the family keeps to its owner is not named, and its number stays off the profile', () => {
    store().setPersonalSharing('private');
    store().saveDocument({ templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: viewer(), onlyMe: false, number: 'ABCPE1234F', files: [] });
    expect(latest()).toBe('added a private paper');
    expect(meNow().ids.pan).toBeUndefined();
  });

  it('making personal papers private takes their numbers back off the profiles', () => {
    store().saveDocument({ templateId: 'pan', title: 'My PAN', scope: 'personal', ownerId: viewer(), onlyMe: false, number: 'ABCPE1234F', files: [] });
    expect(meNow().ids.pan).toBe('ABCPE1234F');
    expect(latest()).toBe('added My PAN');
    store().setPersonalSharing('private');
    expect(meNow().ids.pan).toBeUndefined();
  });

  it('claimed with an email, a profile’s numbers leave the card with their papers, which the family still sees until they join', () => {
    store().setPersonalSharing('private');
    expect(store().saveMember({ kind: 'profile', fullName: 'Dadi Khurana', ids: { aadhaar: '234567890124' } }).ok).toBe(true);
    const dadi = () => family().members.find((m) => m.fullName === 'Dadi Khurana')!;
    const id = store().saveDocument({ templateId: 'voter-id', title: 'Dadi’s voter ID', scope: 'personal', ownerId: dadi().id, onlyMe: false, number: 'ABC1234567', files: [] });
    expect(dadi().ids.voter).toBe('ABC1234567');
    expect(store().saveMember({ ...dadi(), kind: 'account', email: 'dadi@example.com' }).ok).toBe(true);
    expect(dadi()).toMatchObject({ status: 'invited', ids: { aadhaar: '2345 6789 0124' } }); // typed on the profile, with no paper: it stays
    expect(dadi().ids.voter).toBeUndefined();
    const paper = family().documents.find((d) => d.id === id)!;
    expect(paper.number).toBe('ABC1234567');
    expect(canSee(family(), viewer(), paper)).toBe(true);
  });

  it('a child profile’s papers stay named, with their numbers: the whole family manages them', () => {
    store().setPersonalSharing('private');
    expect(store().saveMember({ kind: 'profile', fullName: 'Chotu Khurana', ids: {} }).ok).toBe(true);
    const kid = family().members.find((m) => m.fullName === 'Chotu Khurana')!;
    store().saveDocument({ templateId: 'pan', title: 'Chotu PAN', scope: 'personal', ownerId: kid.id, onlyMe: false, number: 'ABCPE1234G', files: [] });
    expect(latest()).toBe('added Chotu PAN');
    expect(family().members.find((m) => m.id === kid.id)!.ids.pan).toBe('ABCPE1234G');
  });
});
