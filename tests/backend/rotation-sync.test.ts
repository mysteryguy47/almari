/**
 * Report L14, end to end with the sync engine: after someone is removed the family key changes,
 * every family record is sealed again with it and a new record key, a device that had not heard
 * yet is caught up, and someone who joins later with only the new key opens everything.
 */
import { produce } from 'immer';

import type { DocItem, Family, Member } from '@/domain/types';
import { decryptBytes, decryptJson, fromB64, openSealed, randomKey, seal, type KeyPair } from '@/lib/crypto';
import { CloudApi } from '@/sync/api';
import { ikContext, recordContext } from '@/sync/contexts';
import { queueChanges, resealAll, syncFamily, type Replica } from '@/sync/engine';
import { diffFamily, emptyFamily } from '@/sync/model';
import { emptySync, type FamilySync } from '@/sync/types';

import { addToFamily, admin, cleanUp, createFamily, newUser, type TestUser } from './harness';

afterAll(cleanUp);

class Device implements Replica {
  families: Record<string, Family> = {};
  syncs: Record<string, FamilySync> = {};
  keys: Record<string, Record<number, Uint8Array>> = {};
  readonly api: CloudApi;
  readonly userId: string;
  private readonly pair: KeyPair;
  constructor(readonly user: TestUser) {
    this.api = new CloudApi(user.client);
    this.userId = user.id;
    this.pair = user.pair;
  }
  join(familyId: string, version: number, key: Uint8Array) {
    (this.keys[familyId] ??= {})[version] = key;
    this.families[familyId] ??= emptyFamily(familyId);
    this.syncs[familyId] ??= emptySync();
  }
  /** What syncMemberships does: opens every family key the server holds for this account. */
  async fetchKeys(familyId: string) {
    const rows = (await this.user.client.from('family_keys').select('key_version, box').eq('family_id', familyId)).data ?? [];
    for (const r of rows) (this.keys[familyId] ??= {})[r.key_version] = openSealed(r.box, this.pair);
  }
  family = (id: string) => this.families[id];
  sync = (id: string) => this.syncs[id];
  applyRemote(id: string, fn: (d: Family) => void) {
    this.families[id] = produce(this.families[id], fn);
  }
  updateSync(id: string, fn: (d: FamilySync) => void) {
    this.syncs[id] = produce(this.syncs[id], fn);
  }
  keyPair = (v: number) => (v === 1 ? this.pair : undefined);
  familyKey = (id: string, v: number) => this.keys[id]?.[v];
  currentFamilyKey = (id: string) => {
    const versions = Object.keys(this.keys[id] ?? {}).map(Number);
    if (!versions.length) return undefined;
    const version = Math.max(...versions);
    return { version, key: this.keys[id][version] };
  };
  edit(familyId: string, fn: (d: Family) => void) {
    const prev = this.families[familyId];
    const next = produce(prev, fn);
    this.families[familyId] = next;
    queueChanges(this, familyId, diffFamily(prev, next));
  }
  run(familyId: string) {
    return syncFamily(this.api, this, familyId);
  }
}

const member = (id: string, extra: Partial<Member> = {}): Member => ({ id, kind: 'account', fullName: `${id} Rao`, ids: {}, status: 'active', createdAt: 1, ...extra });
const doc = (id: string, extra: Partial<DocItem> = {}): DocItem => ({
  id, templateId: 'pan', title: id, scope: 'common', onlyMe: false, createdBy: 'm-papa', createdAt: 1, updatedAt: 1, files: [], mutedBy: [], ...extra,
});

async function serverRows(familyId: string) {
  return (await admin().from('records').select('id, kind, key_ref, key_box, data_box, visible_to, purged').eq('family_id', familyId)).data ?? [];
}

it('changes the key after a removal, seals everything again, and a later joiner opens it all', async () => {
  const papaU = await newUser('rs-papa');
  const mummyU = await newUser('rs-mummy');
  const riyaU = await newUser('rs-riya');
  const { familyId, familyKey } = await createFamily(papaU, 'm-papa');
  await addToFamily(papaU, familyId, familyKey, mummyU, 'm-mummy');
  await addToFamily(papaU, familyId, familyKey, riyaU, 'm-riya');
  const papa = new Device(papaU);
  const mummy = new Device(mummyU);
  const riya = new Device(riyaU);
  for (const d of [papa, mummy, riya]) d.join(familyId, 1, familyKey);

  papa.edit(familyId, (f) => {
    f.name = "Rao's";
    f.members.push(member('m-papa', { accountId: papaU.id }), member('m-mummy', { accountId: mummyU.id }), member('m-riya', { accountId: riyaU.id }));
    f.documents.push(doc('d1', { number: 'ABCPE1234F' }), doc('d2'));
  });
  await papa.run(familyId);
  await mummy.run(familyId);
  await riya.run(familyId);
  // What riya could keep: the old family key and d1's record key.
  const riyaIk = fromB64(riya.sync(familyId).base.d1.ik!);

  await papaU.client.rpc('request_removal', { p_family_id: familyId, p_user_id: riyaU.id });
  expect((await mummyU.client.rpc('approve_removal', { p_family_id: familyId, p_user_id: riyaU.id })).error).toBeNull();

  // Papa's device changes the key (what changeKeysIfDue does) and seals everything again.
  const targets = (await papaU.client.rpc('rotation_targets', { p_family_id: familyId })).data as { user_id: string; user_key_version: number; public_key: string }[];
  const v2 = randomKey();
  const rotated = await papaU.client.rpc('rotate_family_key', {
    p_family_id: familyId, p_from_version: 1,
    p_boxes: targets.map((t) => ({ user_id: t.user_id, user_key_version: t.user_key_version, box: seal(v2, fromB64(t.public_key)) })),
  });
  expect(rotated.data).toBe(2);
  papa.join(familyId, 2, v2);
  expect(resealAll(papa, familyId)).toBeGreaterThanOrEqual(4); // family, 3 members, 2 papers…
  await papa.run(familyId);

  let rows = (await serverRows(familyId)).filter((r) => !r.purged && r.visible_to === null);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter((r) => r.key_ref !== 'f:2').map((r) => `${r.kind}:${r.id}:${r.key_ref}`)).toEqual([]);

  // Riya's old keys open none of it.
  const d1 = rows.find((r) => r.id === 'd1')!;
  expect(() => decryptBytes(d1.key_box, familyKey, ikContext(familyId, 'd1'))).toThrow();
  expect(() => decryptJson(d1.data_box, riyaIk, recordContext(familyId, 'd1', 'document'))).toThrow();

  // Mummy's device had not fetched the new key; a device of hers still on the old one adds a paper.
  const mummyOld = new Device(mummyU);
  mummyOld.join(familyId, 1, familyKey);
  await mummyOld.run(familyId);
  mummyOld.edit(familyId, (f) => {
    f.documents.push(doc('d3', { createdBy: 'm-mummy' }));
  });
  await mummyOld.run(familyId);
  expect((await serverRows(familyId)).find((r) => r.id === 'd3')?.key_ref).toBe('f:1');
  // Papa's next sync catches it up.
  await papa.run(familyId);
  expect((await serverRows(familyId)).find((r) => r.id === 'd3')?.key_ref).toBe('f:2');

  // Mummy fetches the new key as syncMemberships does, and reads everything.
  await mummy.fetchKeys(familyId);
  await mummy.run(familyId);
  expect(mummy.families[familyId].documents.map((d) => d.id).sort()).toEqual(['d1', 'd2', 'd3']);

  // Dadi joins later and only ever gets the new key: nothing is locked for her.
  const dadiU = await newUser('rs-dadi');
  await addToFamily(papaU, familyId, v2, dadiU, 'm-dadi');
  const dadi = new Device(dadiU);
  await dadi.fetchKeys(familyId);
  dadi.families[familyId] = emptyFamily(familyId);
  dadi.syncs[familyId] = emptySync();
  expect(Object.keys(dadi.keys[familyId])).toEqual(['2']);
  await dadi.run(familyId);
  expect(dadi.sync(familyId).locked).toEqual({});
  expect(dadi.families[familyId].name).toBe("Rao's");
  expect(dadi.families[familyId].documents.map((d) => d.id).sort()).toEqual(['d1', 'd2', 'd3']);
  expect(dadi.families[familyId].documents.find((d) => d.id === 'd1')?.number).toBe('ABCPE1234F');
  rows = (await serverRows(familyId)).filter((r) => !r.purged && r.visible_to === null);
  expect(rows.filter((r) => r.key_ref !== 'f:2')).toEqual([]);
});
