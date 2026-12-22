/**
 * Leaving, deleting the account and moving a family off the server, against a stand-in server
 * (22 Dec 2026). The server decides who is in a family: a device knows nobody in one still waiting
 * for its key, and deleting an account used to erase everyone's files there. And a try that cannot
 * finish changes nothing.
 */
type Row = { user_id: string; member_id: string };
type Invite = { id: string; family_id: string; accepted_at: string | null; revoked_at: string | null };
const mockServer = {
  members: {} as Record<string, Row[]>,
  files: {} as Record<string, string[]>,
  invites: [] as Invite[],
  offline: false,
  /** Goes offline when something is first sent. */
  dropsAtPush: false,
  deleted: false,
  left: [] as string[],
  stopped: [] as string[],
  /** Ids of what was removed there, by family. */
  purged: {} as Record<string, string[]>,
  invitesGone: false,
  refusesLeave: false,
  /** Someone uses an invite just as it is about to be cancelled. */
  joinsAtCancel: undefined as Row | undefined,
};
const mockMe = 'user-riya';
const ME = mockMe;
const mockForgotten = jest.fn(async () => undefined);

jest.mock('../api', () => {
  const actual = jest.requireActual('../api');
  const { CloudError, NO_INTERNET } = actual;
  const answer = async <T,>(value: () => T): Promise<T> => {
    if (mockServer.offline) throw new CloudError(NO_INTERNET, 'offline', true);
    return value();
  };
  let seq = 0;
  class CloudApi {
    touchDevice = () => answer(() => ({ revoked: false }));
    myFamilies = (user: string) => answer(() => Object.entries(mockServer.members).flatMap(([family_id, rows]) => rows.filter((r) => r.user_id === user).map((r) => ({ family_id, member_id: r.member_id }))));
    myFamilyKeys = () => answer(() => []);
    vault = () => answer(() => null);
    familyKeyStatus = () => answer(() => []);
    familyMembers = (id: string) => answer(() => mockServer.members[id] ?? []);
    publicKeys = () => answer(() => []);
    push = async (id: string, rows: { id: string; purge?: boolean }[]) => {
      if (mockServer.dropsAtPush) mockServer.offline = true;
      return answer(() => rows.map((r) => {
        if (r.purge) (mockServer.purged[id] ??= []).push(r.id);
        return { id: r.id, status: 'ok', seq: ++seq };
      }));
    };
    pull = () => answer(() => []);
    pendingJoins = () => answer(() => []);
    expiredFiles = () => answer(() => []);
    listFiles = (id: string) => answer(() => mockServer.files[id].slice(0, 1000));
    removeFiles = (id: string, ids: string[]) => answer(() => void (mockServer.files[id] = mockServer.files[id].filter((f) => !ids.includes(f))));
    familyInvites = (id: string) => answer(() => mockServer.invites.filter((i) => i.family_id === id));
    leaveFamily = (id: string) => answer(() => {
      if (mockServer.refusesLeave) throw new CloudError('The server is busy');
      mockServer.left.push(id);
      mockServer.members[id] = mockServer.members[id].filter((r) => r.user_id !== mockMe);
      return true;
    });
    deleteMyAccount = () => answer(() => void (mockServer.deleted = true));
    revokeInvite = (id: string) => answer(() => {
      if (mockServer.invitesGone) throw new CloudError('This invite no longer exists', '22023');
      const invite = mockServer.invites.find((i) => i.id === id);
      if (invite && mockServer.joinsAtCancel) mockServer.members[invite.family_id].push(mockServer.joinsAtCancel);
      if (invite) invite.revoked_at = 'now';
      mockServer.stopped.push(id);
    });
  }
  return { ...actual, CloudApi };
});
jest.mock('@supabase/supabase-js', () => {
  // The runtime reads these as it loads, and this is the first thing it loads.
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.test';
  process.env.EXPO_PUBLIC_SUPABASE_KEY = 'test';
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: 'user-riya' } } } }) }, channel: () => channel, removeChannel: () => undefined }) };
});
jest.mock('@/store/files', () => ({
  cipherStore: { has: async () => true, read: async () => null, write: async () => undefined, forget: async () => undefined },
  removeFile: async () => undefined, setFileRemote: () => undefined, setFileKeepPolicy: () => undefined,
}));
jest.mock('@/store/kv', () => ({ kv: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));
jest.mock('../account', () => ({ appOrigin: () => 'https://example.test', signOutAndForget: () => mockForgotten() }));

/* eslint-disable import/first -- after the mocks above */
import type { DocItem, Member } from '@/domain/types';
import { initCrypto } from '@/lib/crypto';
import { useApp } from '@/store/app-store';

import { deleteAccount, keepOnThisPhoneOnly, leaveFamily, requestRemoval } from '../actions';
import { emptyFamily } from '../model';
import { startCloud, syncNow, useSyncStatus } from '../runtime';
import { emptySync } from '../types';

const member = (id: string, fullName: string): Member => ({ id, kind: 'account', fullName, ids: {}, status: 'active', createdAt: 1 });
const doc = (id: string, ownerId: string): DocItem => ({
  id, templateId: 'pan', title: id, scope: 'personal', ownerId, onlyMe: false, createdBy: ownerId, createdAt: 1, updatedAt: 1, files: [], mutedBy: [],
});
const store = () => useApp.getState();
const docsIn = (id: string) => store().families[id].documents.filter((d) => !d.deletedAt).map((d) => d.id);

const key = `${'BwcH'.repeat(10)}Bwc`; // 32 bytes

/** "home": open here, Riya and Papa. "maika": Mummy's family, whose key has not reached this device. */
beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await initCrypto();
  Object.assign(mockServer, {
    members: { home: [{ user_id: ME, member_id: 'riya' }, { user_id: 'user-papa', member_id: 'papa' }], maika: [{ user_id: ME, member_id: 'riya-m' }, { user_id: 'user-mummy', member_id: 'mummy' }] },
    files: { home: ['h1', 'h2'], maika: ['m1', 'm2'] },
    invites: [], offline: false, dropsAtPush: false, deleted: false, left: [], stopped: [], purged: {}, invitesGone: false, refusesLeave: false, joinsAtCancel: undefined,
  });
  useSyncStatus.setState({ state: 'idle', message: undefined, lastSyncedAt: undefined });
  useApp.setState({ families: {}, cloud: undefined }); // or the new start would count as edits of the last test's end
  mockForgotten.mockClear();
  useApp.setState({
    families: {
      home: { ...emptyFamily('home', "Dekho's"), members: [{ ...member('riya', 'Riya Dekho'), accountId: ME }, member('papa', 'Papa Dekho')], documents: [doc('riya-pan', 'riya'), doc('papa-pan', 'papa')] },
      maika: emptyFamily('maika'),
    },
    session: { familyId: 'home' },
    cloud: {
      userId: ME, email: 'riya@example.test', name: 'Riya', google: false, hasPassword: true, keyring: [{ version: 1, amk: key }], currentVersion: 1,
      memberships: { home: { memberId: 'riya' }, maika: { memberId: 'riya-m' } },
      familyKeys: { home: { 1: key } },
      sync: { home: { ...emptySync(), members: { riya: ME, papa: 'user-papa' } }, maika: emptySync() },
    },
  } as never);
});

// The app's own start-up: from here every edit is queued for the server. Without its every-minute sync.
const everyMinute = jest.spyOn(global, 'setInterval').mockReturnValue(0 as never);
startCloud();
everyMinute.mockRestore();
afterEach(() => jest.restoreAllMocks());
afterAll(() => useApp.setState({ cloud: undefined })); // nothing more to sync

/** Everything the app still had to do in the background is done. */
const catchUp = async () => {
  mockServer.offline = false;
  mockServer.dropsAtPush = false;
  await syncNow();
};

describe('deleting the account', () => {
  it("never touches the files of a family others are in, even one whose key has not reached this device", async () => {
    expect(await deleteAccount()).toEqual({ ok: true, value: undefined });
    expect(mockServer.files).toEqual({ home: ['h1', 'h2'], maika: ['m1', 'm2'] });
    expect(mockServer.deleted).toBe(true);
    expect(mockForgotten).toHaveBeenCalled();
  });

  it('believes the server, not an old list on the device', async () => {
    useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME })); // from before Papa joined
    await deleteAccount();
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
  });

  it('erases a family nobody else is in, all of it, however many files', async () => {
    mockServer.members.maika = [{ user_id: ME, member_id: 'riya-m' }];
    mockServer.files.maika = Array.from({ length: 2300 }, (_, i) => `f${String(i).padStart(5, '0')}`);
    await deleteAccount();
    expect(mockServer.files.maika).toEqual([]);
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
  });

  it('changes nothing without internet, and says the account was not deleted', async () => {
    mockServer.offline = true;
    const before = store().families;
    const result = await deleteAccount();
    expect(result).toEqual({ ok: false, error: 'No internet, so your account was not deleted. Connect to the internet, then try again.' });
    expect(store().families).toBe(before);
    expect(mockForgotten).not.toHaveBeenCalled();
  });

  it('when the connection drops partway, says so; what was begun goes on by itself, and doing it again finishes', async () => {
    mockServer.dropsAtPush = true; // reached first, then lost as their own papers were being taken out
    expect(await deleteAccount()).toEqual({ ok: false, error: 'The internet dropped before everything was deleted. Connect to the internet, then do this again to finish.' });
    expect(mockServer.deleted).toBe(false);
    expect(store().cloud?.leaving).toEqual(['home']);
    await catchUp();
    expect(mockServer.purged.home.sort()).toEqual(['riya', 'riya-pan']);
    expect(mockServer.left).toEqual(['home']);
    expect((await deleteAccount()).ok).toBe(true);
    expect(mockServer.deleted).toBe(true);
    expect(mockServer.files).toEqual({ home: ['h1', 'h2'], maika: ['m1', 'm2'] });
  });
});

describe('leaving a family', () => {
  it('takes only their own papers, and leaves the files when someone joined that this device has not heard of', async () => {
    useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME }));
    expect((await leaveFamily('home', false)).ok).toBe(true);
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(mockServer.purged.home.sort()).toEqual(['riya', 'riya-pan']);
    expect(mockServer.left).toEqual(['home']);
    expect(store().families.home).toBeUndefined();
  });

  it('as the last one, deletes it, files and all', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect((await leaveFamily('home', true)).ok).toBe(true);
    expect(mockServer.files.home).toEqual([]);
    expect(mockServer.left).toEqual(['home']);
  });

  it('as the last one, first cancels its open invites: nobody can come into a family without its files', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    mockServer.invites = [{ id: 'used', family_id: 'home', accepted_at: 'then', revoked_at: null }, { id: 'open', family_id: 'home', accepted_at: null, revoked_at: null }];
    expect((await leaveFamily('home', true)).ok).toBe(true);
    expect(mockServer.stopped).toEqual(['open']);
  });

  it('stops when someone comes in by one just then, and no card shows a link that was cancelled', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    mockServer.invites = [{ id: 'open', family_id: 'home', accepted_at: null, revoked_at: null }];
    mockServer.joinsAtCancel = { user_id: 'user-chhotu', member_id: 'chhotu' };
    useApp.setState((s) => void s.families.home.members.push({ ...member('dadi', 'Dadi Dekho'), status: 'invited', inviteId: 'open', inviteLink: 'https://example.test/join/open#x' }));
    expect((await leaveFamily('home', true)).ok).toBe(false);
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
    expect(store().families.home.members.find((m) => m.id === 'dadi')?.inviteLink).toBeUndefined();
  });

  it('is the family that was confirmed, whichever is open by then', async () => {
    store().switchFamily('maika');
    expect((await leaveFamily('home', false)).ok).toBe(true);
    expect(mockServer.left).toEqual(['home']);
    expect(store().session.familyId).toBe('maika');
  });

  it('goes on by itself when the connection drops partway, and another family opens meanwhile', async () => {
    mockServer.dropsAtPush = true;
    expect(await leaveFamily('home', false)).toEqual({ ok: true, value: 'later' });
    expect(mockServer.left).toEqual([]);
    expect(store().session.familyId).toBe('maika');
    await catchUp();
    expect(mockServer.purged.home.sort()).toEqual(['riya', 'riya-pan']);
    expect(mockServer.left).toEqual(['home']);
    expect(store().families.home).toBeUndefined();
    expect(store().cloud?.leaving).toEqual([]);
  });

  it('never deletes the family of someone who was only told that they would leave it', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect(await leaveFamily('home', false)).toEqual({ ok: false, error: "Only you are in Dekho's now, so leaving would delete it. Nothing was changed: read this page again, then choose." });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(mockServer.left).toEqual([]);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
  });

  it('is over on the device even when the server cannot be told; the next sync tells it', async () => {
    mockServer.refusesLeave = true;
    expect(await leaveFamily('home', false)).toEqual({ ok: true, value: 'later' });
    expect(store().families.home).toBeUndefined();
    expect(store().cloud?.leaving).toEqual(['home']);
    mockServer.refusesLeave = false;
    await syncNow();
    expect(mockServer.left).toEqual(['home']);
    expect(store().cloud?.leaving).toEqual([]);
  });

  it('stops when someone has joined the family that was to be deleted', async () => {
    expect(await leaveFamily('home', true)).toEqual({ ok: false, error: "Someone else is in Dekho's now, so it would not be deleted. Nothing was changed: read this page again, then choose." });
    expect(mockServer.left).toEqual([]);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
  });

  it('changes nothing without internet', async () => {
    mockServer.offline = true;
    expect(await leaveFamily('home', false)).toEqual({ ok: false, error: 'No internet. Connect to the internet, then try again.' });
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
    expect(store().families.home.members.map((m) => m.id)).toEqual(['riya', 'papa']);
  });
});

describe('keeping a family on this phone only', () => {
  beforeEach(() => useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME })));

  it('leaves the cloud copy when someone else is in it by now', async () => {
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: false, error: "Others in Dekho's use its cloud copy on their phones, so it cannot be kept on this phone only. Start a separate family for papers you want only here." });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(store().families.home.storage).not.toBe('local');
  });

  it('and when someone comes in by an open invite just then', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    mockServer.invites = [{ id: 'open', family_id: 'home', accepted_at: null, revoked_at: null }];
    mockServer.joinsAtCancel = { user_id: 'user-chhotu', member_id: 'chhotu' };
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: false, error: 'Someone else is in this family now, so its cloud copy stays. Nothing was changed.' });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(store().families.home.storage).not.toBe('local');
  });

  it('leaves the cloud copy when some papers are still locked here', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    useApp.setState((s) => void (s.cloud!.sync.home.locked = { r1: 'document' } as never));
    const result = await keepOnThisPhoneOnly('home');
    expect(result).toEqual({ ok: false, error: 'Some of Dekho\'s’s papers are still locked on this phone and would be lost. Nothing was changed.' });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
  });

  it('forgets the invite links, which went with the cloud copy', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    useApp.setState((s) => {
      s.cloud!.sync.home.members = { riya: ME };
      s.families.home.members = [s.families.home.members[0], { ...member('chhotu', 'Chhotu Dekho'), status: 'invited', inviteId: 'inv-1', inviteLink: 'https://example.test/join/inv-1#x' }];
    });
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: true, value: 'done' });
    const chhotu = store().families.home.members.find((m) => m.id === 'chhotu');
    expect(chhotu).toMatchObject({ status: 'invited' });
    expect(chhotu?.inviteLink).toBeUndefined();
    expect(chhotu?.inviteId).toBeUndefined();
  });

  it('is on the phone before the server is told, so nothing is lost if that fails', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME }));
    mockServer.refusesLeave = true;
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: true, value: 'later' });
    expect(store().families.home).toMatchObject({ storage: 'local', localViewerId: 'riya' });
    expect(store().cloud?.memberships.home).toBeUndefined();
    mockServer.refusesLeave = false;
    await syncNow();
    expect(mockServer.left).toEqual(['home']);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
  });

  it('moves it off the server when only this person is in it', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: true, value: 'done' });
    expect(mockServer.files.home).toEqual([]);
    expect(store().families.home.storage).toBe('local');
  });
});

describe('a member whose account is gone', () => {
  it('can be removed in a family of two, and their papers wait in Recently deleted', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect(await requestRemoval('papa')).toEqual({ ok: true, value: 'removed' });
    expect(store().families.home.members.map((m) => m.id)).toEqual(['riya']);
    expect(store().families.home.documents.find((d) => d.id === 'papa-pan')?.deletedAt).toBeGreaterThan(0);
  });

  it('takes a waiting request to remove them along with the card', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    useApp.setState((s) => void (s.families.home.removalRequests = [{ memberId: 'papa', requestedBy: 'riya', at: 1 }]));
    expect(await requestRemoval('papa')).toEqual({ ok: true, value: 'removed' });
    expect(store().families.home.removalRequests).toEqual([]);
  });

  it('is not someone who has only just joined: the server is asked', async () => {
    useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME }));
    expect(await requestRemoval('papa')).toEqual({ ok: false, error: 'In a family of two, either of you can leave, but neither can remove the other' });
    expect(store().families.home.members.map((m) => m.id)).toEqual(['riya', 'papa']);
  });
});

describe('someone invited who never joined', () => {
  beforeEach(() => useApp.setState((s) => {
    s.families.home.members.push({ ...member('chhotu', 'Chhotu Dekho'), status: 'invited', inviteId: 'inv-1' });
    s.families.home.documents.push(doc('chhotu-pan', 'chhotu'));
  }));

  it('can be removed in a family of two: the invite stops, and papers kept for them wait in Recently deleted', async () => {
    expect(await requestRemoval('chhotu')).toEqual({ ok: true, value: 'removed' });
    expect(mockServer.stopped).toEqual(['inv-1']);
    expect(store().families.home.members.map((m) => m.id)).toEqual(['riya', 'papa']);
    expect(store().families.home.documents.find((d) => d.id === 'chhotu-pan')?.deletedAt).toBeGreaterThan(0);
  });

  it('can be removed when the server no longer has the invite', async () => {
    mockServer.invitesGone = true;
    expect(await requestRemoval('chhotu')).toEqual({ ok: true, value: 'removed' });
  });

  it('stays while their invite still works', async () => {
    mockServer.offline = true;
    expect((await requestRemoval('chhotu')).ok).toBe(false);
    expect(store().families.home.members.map((m) => m.id)).toContain('chhotu');
  });

  it('is left alone if they have just joined', async () => {
    mockServer.members.home.push({ user_id: 'user-chhotu', member_id: 'chhotu' });
    expect(await requestRemoval('chhotu')).toEqual({ ok: false, error: 'Chhotu has just joined the family.' });
    expect(mockServer.stopped).toEqual([]);
    expect(docsIn('home')).toContain('chhotu-pan');
  });
});

describe('a family kept on this phone only', () => {
  beforeEach(() => {
    mockServer.offline = true; // and never asked
    useApp.setState((s) => {
      s.families.mine = { ...emptyFamily('mine', "Riya's"), storage: 'local', localViewerId: 'me', members: [member('me', 'Riya Dekho'), { ...member('dadi', 'Dadi Dekho'), kind: 'profile' }], documents: [doc('dadi-pan', 'dadi')] };
      s.session = { familyId: 'mine' };
    });
  });

  it('lets a profile be removed', async () => {
    expect(await requestRemoval('dadi')).toEqual({ ok: true, value: 'removed' });
    expect(store().families.mine.members.map((m) => m.id)).toEqual(['me']);
    expect(store().families.mine.documents[0].deletedAt).toBeGreaterThan(0);
  });

  it('lets a card left from when it was in the cloud be removed: nobody else is signed in to it', async () => {
    useApp.setState((s) => void s.families.mine.members.push(member('papa', 'Papa Dekho')));
    expect(await requestRemoval('papa')).toEqual({ ok: true, value: 'removed' });
    expect(store().families.mine.members.map((m) => m.id)).toEqual(['me', 'dadi']);
  });

  it('can be deleted, and another family opens', async () => {
    expect(await leaveFamily('mine', true)).toEqual({ ok: true, value: 'done' });
    expect(store().families.mine).toBeUndefined();
    expect(store().session.familyId).toBe('home');
  });

  it('opens after the last family in the cloud is left', () => {
    useApp.setState((s) => void (s.session = { familyId: 'home' }));
    store().forgetFamily('maika');
    store().forgetFamily('home');
    expect(store().session.familyId).toBe('mine');
  });
});
