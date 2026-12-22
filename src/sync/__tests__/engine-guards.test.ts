/**
 * Promises the sync engine keeps, against a stand-in server:
 * - a server whose database predates vehicles refuses them, and everything
 *   else still syncs while vehicles wait on the device;
 * - pages moved from one paper to another (merging duplicates) are never
 *   deleted from the server;
 * - what is removed here is removed there too, whatever happens in between.
 */
import { produce } from 'immer';

import type { DocItem, Family, FileRef } from '@/domain/types';
import { initCrypto, randomKey } from '@/lib/crypto';

import { CloudError, type CloudApi, type PushRow } from '../api';
import { kindsRefusedByServer, nextRetryAt, push, queueChanges, readyToSend, removalsLeft, removeOldFiles, resealAll, resetRefusedKinds, resetRetries, retryWaitMs, type Replica } from '../engine';
import { diffFamily, emptyFamily } from '../model';
import { emptySync, type FamilySync } from '../types';

const FAMILY = 'fam-test';

class Device implements Replica {
  readonly userId = 'user-1';
  families: Record<string, Family> = { [FAMILY]: emptyFamily(FAMILY, "Test's", 'm1') };
  syncs: Record<string, FamilySync> = { [FAMILY]: emptySync() };
  constructor(private readonly key: Uint8Array) {}
  family = (id: string) => this.families[id];
  sync = (id: string) => this.syncs[id];
  applyRemote(id: string, fn: (d: Family) => void) {
    this.families[id] = produce(this.families[id], fn);
  }
  updateSync(id: string, fn: (d: FamilySync) => void) {
    this.syncs[id] = produce(this.syncs[id], fn);
  }
  keyPair = () => undefined;
  familyKey = () => this.key;
  currentFamilyKey = () => ({ version: 1, key: this.key });
  edit(fn: (d: Family) => void) {
    const prev = this.families[FAMILY];
    const next = produce(prev, fn);
    this.families[FAMILY] = next;
    queueChanges(this, FAMILY, diffFamily(prev, next));
  }
}

/** Accepts every row, or refuses a batch with a vehicle the way an older Postgres check does. */
function server(opts: { knowsVehicles: boolean }) {
  let seq = 0;
  const pushed: PushRow[][] = [];
  const removed: string[] = [];
  const api = {
    push: async (_familyId: string, rows: PushRow[]) => {
      if (!opts.knowsVehicles && rows.some((r) => r.kind === 'vehicle')) {
        throw Object.assign(new Error('new row for relation "records" violates check constraint "records_kind_check"'), { code: '23514' });
      }
      pushed.push(rows);
      return rows.map((r) => ({ id: r.id, status: 'ok' as const, seq: ++seq }));
    },
    removeFiles: async (_familyId: string, ids: string[]) => void removed.push(...ids),
  } as unknown as CloudApi;
  return { api, pushed, removed, opts };
}

const file = (id: string): FileRef => ({ id, name: `${id}.jpg`, mime: 'image/jpeg', size: 1, kind: 'image' });
const doc = (id: string, files: FileRef[], extra: Partial<DocItem> = {}): DocItem => ({
  id, templateId: 'aadhaar', title: id, scope: 'personal', onlyMe: false, createdBy: 'm1', createdAt: 1, updatedAt: 1, files, mutedBy: [], ...extra,
});

let device: Device;
beforeAll(async () => {
  await initCrypto();
});
beforeEach(() => {
  resetRefusedKinds();
  resetRetries();
  device = new Device(randomKey());
});

describe('a server that does not know vehicles yet', () => {
  it('keeps vehicles on the device and sends everything else', async () => {
    const s = server({ knowsVehicles: false });
    device.edit((f) => {
      f.documents.push(doc('d1', []));
      f.vehicles = [{ id: 'v1', name: 'Swift', kind: 'car', onlyMe: false, createdBy: 'm1', createdAt: 1, updatedAt: 1 }];
    });
    await push(s.api, device, FAMILY);
    expect(s.pushed.flat().map((r) => r.id)).toEqual(['d1']);
    expect(Object.keys(device.sync(FAMILY).outbox)).toEqual(['v1']);
    expect(kindsRefusedByServer()).toEqual(['vehicle']);

    // More edits keep flowing without trying the vehicle again.
    device.edit((f) => {
      f.documents[0] = { ...f.documents[0], title: 'Renamed' };
    });
    await push(s.api, device, FAMILY);
    expect(s.pushed).toHaveLength(2);
    expect(s.pushed[1].map((r) => r.id)).toEqual(['d1']);
  });

  it('sends the waiting vehicles once the server knows them (the next app start)', async () => {
    const s = server({ knowsVehicles: false });
    device.edit((f) => {
      f.vehicles = [{ id: 'v1', name: 'Swift', kind: 'car', onlyMe: false, createdBy: 'm1', createdAt: 1, updatedAt: 1 }];
    });
    await push(s.api, device, FAMILY);
    expect(device.sync(FAMILY).outbox.v1).toBeDefined();

    s.opts.knowsVehicles = true;
    resetRefusedKinds();
    await push(s.api, device, FAMILY);
    expect(s.pushed.flat().map((r) => [r.id, r.kind])).toEqual([['v1', 'vehicle']]);
    expect(device.sync(FAMILY).outbox).toEqual({});
  });

  it('still reports any other failure', async () => {
    const api = { push: async () => { throw new Error('offline'); } } as unknown as CloudApi;
    device.edit((f) => {
      f.vehicles = [{ id: 'v1', name: 'Swift', kind: 'car', onlyMe: false, createdBy: 'm1', createdAt: 1, updatedAt: 1 }];
    });
    await expect(push(api, device, FAMILY)).rejects.toThrow('offline');
    expect(kindsRefusedByServer()).toEqual([]);
  });
});

describe('pages that moved to another paper', () => {
  it('are not deleted from the server when their old paper goes', async () => {
    const s = server({ knowsVehicles: true });
    device.edit((f) => {
      f.documents.push(doc('keep', [file('f1')]), doc('dup', [file('f2'), file('f3')]));
    });
    await push(s.api, device, FAMILY);

    // Merge: the duplicate's pages join the kept paper; the duplicate is removed.
    device.edit((f) => {
      const keep = f.documents.find((d) => d.id === 'keep')!;
      keep.files = [...keep.files, { ...file('f2'), versionId: 'v2' }, { ...file('f3'), versionId: 'v2' }];
      f.documents = f.documents.filter((d) => d.id !== 'dup');
    });
    await push(s.api, device, FAMILY);
    await removeOldFiles(s.api, device, FAMILY);
    expect(s.removed).toEqual([]);

    // A page really removed from the only paper that had it does go.
    device.edit((f) => {
      const keep = f.documents.find((d) => d.id === 'keep')!;
      keep.files = keep.files.filter((x) => x.id !== 'f3');
    });
    await push(s.api, device, FAMILY);
    await removeOldFiles(s.api, device, FAMILY);
    expect(s.removed).toEqual(['f3']);
  });
});

describe('what is removed here, when the server cannot be told at once (22 Dec 2026)', () => {
  it('leaves the server with the next sync: the files of a paper stay noted until it has erased them', async () => {
    const s = server({ knowsVehicles: true });
    device.edit((f) => {
      f.documents.push(doc('d1', [file('f1')]));
    });
    await push(s.api, device, FAMILY);
    device.edit((f) => {
      f.documents = [];
    });
    await push(s.api, device, FAMILY);
    const down = { removeFiles: async () => { throw new CloudError('The storage is busy'); } } as unknown as CloudApi;
    await expect(removeOldFiles(down, device, FAMILY)).rejects.toThrow('busy');
    expect(removalsLeft(device, FAMILY)).toBe(1);
    await removeOldFiles(s.api, device, FAMILY);
    expect(s.removed).toEqual(['f1']);
    expect(removalsLeft(device, FAMILY)).toBe(0);
  });

  it('is asked of the server even when this device no longer knows which version it had', async () => {
    const s = server({ knowsVehicles: true });
    device.edit((f) => {
      f.documents.push(doc('d1', [file('f1')]));
    });
    await push(s.api, device, FAMILY);
    device.edit((f) => {
      f.documents = [];
    });
    device.updateSync(FAMILY, (sync) => {
      sync.base = {}; // brought down afresh, or a cloud-only family after a restart
    });
    await push(s.api, device, FAMILY);
    expect(s.pushed.at(-1)).toEqual([{ id: 'd1', purge: true, base_seq: null }]);
  });

  it('takes along the files of a paper removed before it was ever sent', async () => {
    const s = server({ knowsVehicles: true });
    device.edit((f) => {
      f.documents.push(doc('d1', [file('f1')]));
    });
    device.edit((f) => {
      f.documents = [];
    });
    expect(device.sync(FAMILY).outbox.d1).toMatchObject({ data: null, files: ['f1'] });
    await push(s.api, device, FAMILY);
    await removeOldFiles(s.api, device, FAMILY);
    expect(s.removed).toEqual(['f1']); // its upload may have got there
  });
});

describe('an answer this version does not understand (report L15)', () => {
  it('keeps the item and its outbox entry, warns, and sends it again after a growing wait (re-test N45)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    let now = 1_000_000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    let answer: string = 'throttled';
    let calls = 0;
    const sentD2 = () => pushedIds.filter((id) => id === 'd2').length;
    const pushedIds: string[] = [];
    const api = {
      push: async (_familyId: string, rows: PushRow[]) => {
        calls++;
        pushedIds.push(...rows.map((r) => r.id));
        return rows.map((r) => (r.id === 'd2' ? { id: r.id, status: answer } : { id: r.id, status: 'ok', seq: calls * 10 }));
      },
      removeFiles: async () => undefined,
    } as unknown as CloudApi;
    device.edit((f) => {
      f.documents.push(doc('d1', []), doc('d2', []));
    });

    await push(api, device, FAMILY);
    expect(calls).toBe(1); // no busy loop over the held item
    expect(device.family(FAMILY).documents.map((d) => d.id).sort()).toEqual(['d1', 'd2']);
    expect(Object.keys(device.sync(FAMILY).outbox)).toEqual(['d2']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"throttled"'));
    expect(nextRetryAt()).toBe(now + 2_000);
    expect(readyToSend(device, FAMILY)).toBe(0);

    // Asked again at once (another sync, the app coming back): it waits, and nothing is sent.
    await push(api, device, FAMILY);
    now += 1_900;
    await push(api, device, FAMILY);
    expect(sentD2()).toBe(1);

    // After 2 s it goes again. An "ok" missing its sequence number is not trusted either: now 4 s.
    now += 100;
    answer = 'ok';
    expect(readyToSend(device, FAMILY)).toBe(1);
    await push(api, device, FAMILY);
    expect(sentD2()).toBe(2);
    expect(Object.keys(device.sync(FAMILY).outbox)).toEqual(['d2']);
    expect(nextRetryAt()).toBe(now + 4_000);
    now += 3_999;
    await push(api, device, FAMILY);
    expect(sentD2()).toBe(2);

    now += 1;
    answer = 'gone';
    await push(api, device, FAMILY);
    expect(sentD2()).toBe(3);
    expect(device.family(FAMILY).documents.map((d) => d.id)).toEqual(['d1']);
    expect(device.sync(FAMILY).outbox).toEqual({});
    expect(nextRetryAt()).toBeUndefined();
    clock.mockRestore();
    warn.mockRestore();
  });

  it('waits 2, 4, 8… seconds, never more than 5 minutes', () => {
    expect([1, 2, 3, 4, 5, 8, 9, 30].map(retryWaitMs)).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 256_000, 300_000, 300_000]);
  });
});

describe('sealing again after the family key changed (report L14)', () => {
  it('queues every family record with a new record key, and leaves private records and purges alone', () => {
    device.updateSync(FAMILY, (s) => {
      s.base = {
        shared: { seq: 1, kind: 'document', data: doc('shared', []), ik: 'aWs=', visibleTo: null },
        mine: { seq: 2, kind: 'document', data: doc('mine', []), ik: 'aWs=', visibleTo: 'user-1' },
        gone: { seq: 3, kind: 'document', data: null, visibleTo: null },
        editing: { seq: 4, kind: 'document', data: doc('editing', []), ik: 'aWs=', visibleTo: null },
        purging: { seq: 5, kind: 'document', data: doc('purging', []), ik: 'aWs=', visibleTo: null },
      };
      s.outbox = {
        editing: { kind: 'document', data: doc('editing', [], { title: 'Edited here' }), at: 1 },
        purging: { kind: 'document', data: null, at: 2 },
      };
    });
    expect(resealAll(device, FAMILY)).toBe(2);
    const out = device.sync(FAMILY).outbox;
    expect(Object.keys(out).sort()).toEqual(['editing', 'purging', 'shared']);
    expect(out.shared.fresh).toBe(true);
    expect(out.editing).toMatchObject({ fresh: true, data: { title: 'Edited here' } }); // the edit is kept
    expect(out.purging.fresh).toBeUndefined();
  });

  it('a new record key is used once, then kept', async () => {
    const s = server({ knowsVehicles: true });
    device.edit((f) => {
      f.documents.push(doc('d1', []));
    });
    await push(s.api, device, FAMILY);
    const first = device.sync(FAMILY).base.d1.ik;
    resealAll(device, FAMILY);
    await push(s.api, device, FAMILY);
    const second = device.sync(FAMILY).base.d1.ik;
    expect(second).not.toBe(first);
    device.edit((f) => {
      f.documents[0].title = 'Again';
    });
    await push(s.api, device, FAMILY);
    expect(device.sync(FAMILY).base.d1.ik).toBe(second);
  });
});
