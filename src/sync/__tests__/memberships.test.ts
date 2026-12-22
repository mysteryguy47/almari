/**
 * What the server's list of families may do to the ones on this device (22 Dec 2026), with the app's
 * own syncMemberships. A family moved to this phone only was erased from the server and then, when
 * the server's answer was lost, thrown away here too by the next sync: its last copy.
 */
type Row = { user_id: string; member_id: string };
const mockServer = {
  members: {} as Record<string, Row[]>,
  files: {} as Record<string, string[]>,
  /** The server does it, and the answer never arrives. */
  losesAnswer: false,
  refuses: false,
};
const mockMe = 'user-riya';

jest.mock('../api', () => {
  const actual = jest.requireActual('../api');
  class CloudApi {
    myFamilies = async () => Object.entries(mockServer.members).flatMap(([family_id, rows]) => rows.filter((r) => r.user_id === mockMe).map((r) => ({ family_id, member_id: r.member_id })));
    myFamilyKeys = async () => [];
    familyMembers = async (id: string) => mockServer.members[id] ?? [];
    listFiles = async (id: string) => mockServer.files[id] ?? [];
    removeFiles = async (id: string) => void (mockServer.files[id] = []);
    leaveFamily = async (id: string) => {
      if (mockServer.refuses) throw new actual.CloudError('The server is busy');
      mockServer.members[id] = mockServer.members[id].filter((r) => r.user_id !== mockMe);
      if (mockServer.losesAnswer) throw new actual.CloudError('No internet', 'offline', true);
      return true;
    };
  }
  return { ...actual, CloudApi };
});
const mockSaves = { fail: false };
jest.mock('@/store/kv', () => ({
  kv: {
    getItem: async () => null,
    setItem: async () => {
      if (mockSaves.fail) throw new Error('No space left');
    },
    removeItem: async () => undefined,
  },
}));
jest.mock('@supabase/supabase-js', () => {
  // The runtime reads these as it loads, and this is the first thing it loads.
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.test';
  process.env.EXPO_PUBLIC_SUPABASE_KEY = 'test';
  return { createClient: () => ({}) };
});

/* eslint-disable import/first -- after the mocks above */
import type { DocItem, Member } from '@/domain/types';
import { useApp } from '@/store/app-store';
import { useSaveHealth } from '@/store/persist-storage';

import { emptyFamily } from '../model';
import { syncMemberships } from '../runtime';
import { emptySync } from '../types';

const me: Member = { id: 'riya', kind: 'account', fullName: 'Riya Dekho', ids: {}, status: 'active', createdAt: 1 };
const paper = { id: 'pan', templateId: 'pan', title: 'PAN', scope: 'personal', ownerId: 'riya', onlyMe: false, createdBy: 'riya', createdAt: 1, updatedAt: 1, files: [], mutedBy: [] } as DocItem;
const store = () => useApp.getState();
const inCloud = (id: string) => ({ ...emptyFamily(id, id), members: [me], documents: [paper] });

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  Object.assign(mockServer, { members: { home: [{ user_id: mockMe, member_id: 'riya' }], maika: [{ user_id: mockMe, member_id: 'riya' }, { user_id: 'user-mummy', member_id: 'mummy' }] }, files: { home: ['h1'], maika: ['m1'] }, losesAnswer: false, refuses: false });
  mockSaves.fail = false;
  useSaveHealth.setState({ writeFailing: false });
  useApp.setState({
    families: { home: inCloud('home'), maika: inCloud('maika') },
    session: { familyId: 'home' },
    cloud: {
      userId: mockMe, email: 'riya@example.test', name: 'Riya', google: false, hasPassword: true, keyring: [], currentVersion: 1,
      memberships: { home: { memberId: 'riya' }, maika: { memberId: 'riya' } }, familyKeys: { home: { 1: 'a2V5' }, maika: { 1: 'a2V5' } }, sync: { home: emptySync(), maika: emptySync() },
    },
  } as never);
});
afterEach(() => jest.restoreAllMocks());

/** As keepOnThisPhoneOnly leaves it. */
const moveHomeToPhone = () => useApp.setState((s) => {
  Object.assign(s.families.home, { storage: 'local', localViewerId: 'riya' });
  delete s.cloud!.memberships.home;
  delete s.cloud!.familyKeys.home;
  delete s.cloud!.sync.home;
  s.cloud!.leaving = ['home'];
});

describe('a family moved to this phone only', () => {
  beforeEach(moveHomeToPhone);

  it('goes from the server, files and all, and stays here', async () => {
    await syncMemberships();
    expect(mockServer.members.home).toEqual([]);
    expect(mockServer.files).toEqual({ home: [], maika: ['m1'] });
    expect(store().families.home.documents).toHaveLength(1);
    expect(store().cloud?.memberships).toEqual({ maika: { memberId: 'riya' } });
    expect(store().cloud?.leaving).toEqual([]);
  });

  it('stays here when the answer from the server is lost', async () => {
    mockServer.losesAnswer = true;
    await syncMemberships();
    expect(store().cloud?.leaving).toEqual(['home']); // not known to be done
    await syncMemberships();
    expect(store().cloud?.leaving).toEqual([]);
    expect(store().families.home).toMatchObject({ storage: 'local', documents: [{ id: 'pan' }] });
    expect(store().cloud?.memberships.home).toBeUndefined();
  });

  it('is not taken back into the cloud while the server cannot be told, and nothing else waits for it', async () => {
    mockServer.refuses = true;
    await syncMemberships();
    expect(store().families.home.storage).toBe('local');
    expect(store().cloud?.memberships).toEqual({ maika: { memberId: 'riya' } });
    expect(store().cloud?.membershipsAt).toBeGreaterThan(0);
  });

  it('keeps its cloud copy until this phone has saved its own', async () => {
    mockSaves.fail = true;
    await syncMemberships();
    expect(useSaveHealth.getState().writeFailing).toBe(true);
    expect(mockServer.members.home).toHaveLength(1);
    expect(mockServer.files.home).toEqual(['h1']);
    mockSaves.fail = false;
    await syncMemberships();
    expect(mockServer.members.home).toEqual([]);
    expect(store().families.home.documents).toHaveLength(1);
  });

  it("is never the server's to take away, whatever this device still remembers about it", async () => {
    useApp.setState((s) => {
      s.cloud!.memberships.home = { memberId: 'riya' };
      s.cloud!.leaving = [];
    });
    mockServer.members.home = [];
    await syncMemberships();
    expect(store().families.home.documents).toHaveLength(1);
  });
});

describe('a family left on this device', () => {
  it('does not come back while the server still lists it, and the others stay', async () => {
    useApp.setState((s) => void (s.cloud!.leaving = ['maika']));
    store().forgetFamily('maika');
    mockServer.refuses = true;
    await syncMemberships();
    expect(store().families.maika).toBeUndefined();
    mockServer.refuses = false;
    await syncMemberships();
    expect(mockServer.members.maika).toEqual([{ user_id: 'user-mummy', member_id: 'mummy' }]);
    expect(mockServer.files.maika).toEqual(['m1']); // Mummy's still
    expect(Object.keys(store().families)).toEqual(['home']);
  });

  it('still goes from this device when the server took it away', async () => {
    mockServer.members.maika = [{ user_id: 'user-mummy', member_id: 'mummy' }]; // removed by the family
    await syncMemberships();
    expect(store().families.maika).toBeUndefined();
    expect(store().families.home).toBeDefined();
  });
});
