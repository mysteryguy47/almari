/**
 * Leaving, deleting the account and moving a family off the server, against a stand-in server
 * (22 Dec 2026). The server decides who is in a family: a device knows nobody in one still waiting
 * for its key, and deleting an account used to erase everyone's files there. And a try that cannot
 * finish changes nothing.
 */
import { diffFamily, emptyFamily } from '../model';
import { emptySync, type FamilySync } from '../types';

type Row = { user_id: string; member_id: string };
const mockServer = {
  members: {} as Record<string, Row[]>,
  files: {} as Record<string, string[]>,
  offline: false,
  /** Goes offline when this many syncs have run. */
  dropsAfter: Infinity,
  syncs: 0,
  deleted: false,
  left: [] as string[],
  stopped: [] as string[],
  invites: true,
  refusesLeave: false,
};
const mockMe = 'user-riya';
const ME = mockMe;
const mockStatus = { state: 'idle', message: undefined as string | undefined };
const mockForgotten = jest.fn(async () => undefined);

jest.mock('../runtime', () => {
  const { CloudError } = jest.requireActual('../api');
  const { tellServer } = jest.requireActual('../erase');
  const { useApp } = jest.requireActual('@/store/app-store');
  const answer = async <T,>(value: T): Promise<T> => {
    if (mockServer.offline) throw new CloudError('No internet. Your changes are saved on this phone and will sync later.', 'offline', true);
    return value;
  };
  const appReplica = {
    currentFamilyKey: (id: string) => (Object.keys(useApp.getState().cloud?.familyKeys[id] ?? {}).length ? { version: 1, key: new Uint8Array(32) } : undefined),
    updateSync: (id: string, fn: (s: FamilySync) => void) => useApp.setState((s: { cloud: { sync: Record<string, FamilySync> } }) => void fn(s.cloud.sync[id])),
    applyRemote: (id: string, fn: (f: unknown) => void) => {
      mockApplying.on = true;
      useApp.setState((s: { families: Record<string, unknown> }) => void fn(s.families[id]));
      mockApplying.on = false;
    },
  };
  const mine = (user: string) => Object.entries(mockServer.members).filter(([, rows]) => rows.some((r) => r.user_id === user)).map(([id]) => id);
  const mockApi = {
      myFamilies: async (user: string) => answer(Object.entries(mockServer.members).flatMap(([family_id, rows]) => rows.filter((r) => r.user_id === user).map((r) => ({ family_id, member_id: r.member_id })))),
      familyMembers: async (id: string) => answer(mockServer.members[id] ?? []),
      listFiles: async (id: string) => answer(mockServer.files[id].slice(0, 1000)),
      removeFiles: async (id: string, ids: string[]) => answer(void (mockServer.files[id] = mockServer.files[id].filter((f) => !ids.includes(f)))),
      leaveFamily: async (id: string) => {
        await answer(undefined);
        if (mockServer.refusesLeave) throw new CloudError('The server is busy');
        mockServer.left.push(id);
        mockServer.members[id] = mockServer.members[id].filter((r) => r.user_id !== mockMe);
      },
      deleteMyAccount: async () => answer(void (mockServer.deleted = true)),
      revokeInvite: async (id: string) => {
        await answer(undefined);
        if (!mockServer.invites) throw new CloudError('This invite no longer exists', '22023');
        mockServer.stopped.push(id);
      },
  };
  return {
    api: () => mockApi,
    appReplica,
    deviceName: () => 'Test phone',
    deviceReady: () => true,
    requestSync: jest.fn(),
    setKeyChangedHandler: jest.fn(),
    syncMemberships: jest.fn(),
    useSyncStatus: { getState: () => mockStatus },
    // Like the real one: never throws, sends what waits, and passes over a family without its key.
    syncNow: async () => {
      if (++mockServer.syncs > mockServer.dropsAfter) mockServer.offline = true;
      mockStatus.state = mockServer.offline ? 'offline' : 'idle';
      if (mockServer.offline) return;
      // The families left here are told to the server first, as syncMemberships does it (memberships.test.ts).
      const { userId, leaving = [] } = useApp.getState().cloud;
      const heard = await tellServer(mockApi, userId, leaving, mine(userId));
      useApp.setState((s: { cloud: { leaving?: string[] } }) => void (s.cloud.leaving = leaving.filter((id: string) => !heard.includes(id))));
      for (const id of Object.keys(useApp.getState().cloud?.memberships ?? {})) {
        if (appReplica.currentFamilyKey(id)) appReplica.updateSync(id, (s) => { s.outbox = {}; s.lastSyncedAt = Date.now(); });
      }
    },
  };
});
jest.mock('../account', () => ({ appOrigin: () => 'https://example.test', signOutAndForget: () => mockForgotten() }));
const mockApplying = { on: false };

/* eslint-disable import/first -- after the mocks above */
import type { DocItem, Member } from '@/domain/types';
import { initCrypto } from '@/lib/crypto';
import { useApp } from '@/store/app-store';

import { deleteAccount, keepOnThisPhoneOnly, leaveFamily, requestRemoval } from '../actions';
import { syncNow } from '../runtime';

const member = (id: string, fullName: string): Member => ({ id, kind: 'account', fullName, ids: {}, status: 'active', createdAt: 1 });
const doc = (id: string, ownerId: string): DocItem => ({
  id, templateId: 'pan', title: id, scope: 'personal', ownerId, onlyMe: false, createdBy: ownerId, createdAt: 1, updatedAt: 1, files: [], mutedBy: [],
});
const store = () => useApp.getState();
const docsIn = (id: string) => store().families[id].documents.filter((d) => !d.deletedAt).map((d) => d.id);

/** "home": open here, Riya and Papa. "maika": Mummy's family, whose key has not reached this device. */
beforeEach(async () => {
  await initCrypto();
  Object.assign(mockServer, {
    members: { home: [{ user_id: ME, member_id: 'riya' }, { user_id: 'user-papa', member_id: 'papa' }], maika: [{ user_id: ME, member_id: 'riya-m' }, { user_id: 'user-mummy', member_id: 'mummy' }] },
    files: { home: ['h1', 'h2'], maika: ['m1', 'm2'] },
    offline: false, dropsAfter: Infinity, syncs: 0, deleted: false, left: [], stopped: [], invites: true, refusesLeave: false,
  });
  Object.assign(mockStatus, { state: 'idle', message: undefined });
  mockForgotten.mockClear();
  useApp.setState({
    families: {
      home: { ...emptyFamily('home', "Dekho's"), members: [member('riya', 'Riya Dekho'), member('papa', 'Papa Dekho')], documents: [doc('riya-pan', 'riya'), doc('papa-pan', 'papa')] },
      maika: emptyFamily('maika'),
    },
    session: { familyId: 'home' },
    cloud: {
      userId: ME, email: 'riya@example.test', name: 'Riya', google: false, hasPassword: true, keyring: [], currentVersion: 1,
      memberships: { home: { memberId: 'riya' }, maika: { memberId: 'riya-m' } },
      familyKeys: { home: { 1: 'a2V5' } },
      sync: { home: { ...emptySync(), members: { riya: ME, papa: 'user-papa' } }, maika: emptySync() },
    },
  } as never);
});

// The store's edits are queued for the server, as the app does it.
useApp.subscribe((state, prev) => {
  if (mockApplying.on || state.families === prev.families) return;
  for (const [id, family] of Object.entries(state.families)) {
    const before = prev.families[id];
    const sync = state.cloud?.sync[id];
    if (!before || before === family || !sync) continue;
    for (const c of diffFamily(before, family)) useApp.setState((s) => void (s.cloud!.sync[id].outbox[c.id] = { kind: c.kind, data: c.data, at: 1 }));
  }
});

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

  it('when the connection drops partway, the family comes down again and nothing waits to be removed', async () => {
    mockServer.dropsAfter = 2; // reached first, then lost before their own papers were taken out
    expect((await deleteAccount()).ok).toBe(false);
    expect(mockServer.deleted).toBe(false);
    expect(store().cloud!.sync.home).toEqual(emptySync());
    expect(store().families.home.name).toBe("Dekho's");
    expect(store().session.familyId).toBe('home');
  });
});

describe('leaving a family', () => {
  it('takes only their own papers, and leaves the files when someone joined that this device has not heard of', async () => {
    useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME }));
    expect((await leaveFamily(false)).ok).toBe(true);
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(mockServer.left).toEqual(['home']);
    expect(store().families.home).toBeUndefined();
  });

  it('as the last one, deletes it, files and all', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect((await leaveFamily(true)).ok).toBe(true);
    expect(mockServer.files.home).toEqual([]);
    expect(mockServer.left).toEqual(['home']);
  });

  it('never deletes the family of someone who was only told that they would leave it', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    expect(await leaveFamily(false)).toEqual({ ok: false, error: "Only you are in Dekho's now, so leaving would delete it. Nothing was changed: read this page again, then choose." });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(mockServer.left).toEqual([]);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
  });

  it('is over on the device even when the server cannot be told; the next sync tells it', async () => {
    mockServer.refusesLeave = true;
    expect(await leaveFamily(false)).toEqual({ ok: true, value: 'later' });
    expect(store().families.home).toBeUndefined();
    expect(store().cloud?.leaving).toEqual(['home']);
    mockServer.refusesLeave = false;
    await syncNow();
    expect(mockServer.left).toEqual(['home']);
    expect(store().cloud?.leaving).toEqual([]);
  });

  it('stops when someone has joined the family that was to be deleted', async () => {
    expect(await leaveFamily(true)).toEqual({ ok: false, error: "Someone else is in Dekho's now, so it would not be deleted. Nothing was changed: read this page again, then choose." });
    expect(mockServer.left).toEqual([]);
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
  });

  it('changes nothing without internet', async () => {
    mockServer.offline = true;
    expect(await leaveFamily(false)).toEqual({ ok: false, error: 'No internet. Connect to the internet, then try again.' });
    expect(docsIn('home')).toEqual(['riya-pan', 'papa-pan']);
    expect(store().families.home.members.map((m) => m.id)).toEqual(['riya', 'papa']);
  });
});

describe('keeping a family on this phone only', () => {
  beforeEach(() => useApp.setState((s) => void (s.cloud!.sync.home.members = { riya: ME })));

  it('leaves the cloud copy when someone else is in it by now', async () => {
    expect(await keepOnThisPhoneOnly('home')).toEqual({ ok: false, error: 'Someone else is in this family now, so its cloud copy stays. Nothing was changed.' });
    expect(mockServer.files.home).toEqual(['h1', 'h2']);
    expect(store().families.home.storage).not.toBe('local');
  });

  it('leaves the cloud copy when some papers are still locked here', async () => {
    mockServer.members.home = [{ user_id: ME, member_id: 'riya' }];
    useApp.setState((s) => void (s.cloud!.sync.home.locked = { r1: { kind: 'document' } } as never));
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
    mockServer.invites = false;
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
    expect(await leaveFamily(true)).toEqual({ ok: true, value: 'done' });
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
