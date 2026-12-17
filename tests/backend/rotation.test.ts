/**
 * Report L14: when someone leaves or is removed, the family gets a new key that reaches
 * everyone left, and nobody else. Runs against the local Supabase.
 */
import { openSealed, randomKey, seal, toB64 } from '@/lib/crypto';

import { addToFamily, admin, cleanUp, createFamily, newUser, type TestUser } from './harness';

afterAll(cleanUp);

const due = async (familyId: string) =>
  (await admin().from('families').select('key_version, key_rotation_due').eq('id', familyId).single()).data;

async function boxesFor(by: TestUser, familyId: string, key: Uint8Array) {
  const { data, error } = await by.client.rpc('rotation_targets', { p_family_id: familyId });
  if (error) throw error;
  return (data as { user_id: string; user_key_version: number; public_key: string }[]).map((t) => ({
    user_id: t.user_id, user_key_version: t.user_key_version,
    box: seal(key, Buffer.from(t.public_key, 'base64')),
  }));
}

describe('changing the family key after someone goes', () => {
  it('is due after a removal, reaches everyone left, and refuses to leave anyone out', async () => {
    const papa = await newUser('rot-papa');
    const mummy = await newUser('rot-mummy');
    const riya = await newUser('rot-riya');
    const { familyId, familyKey } = await createFamily(papa);
    await addToFamily(papa, familyId, familyKey, mummy, 'm-mummy');
    await addToFamily(papa, familyId, familyKey, riya, 'm-riya');
    expect(await due(familyId)).toEqual({ key_version: 1, key_rotation_due: false });

    // Not due yet: nobody may change it.
    const early = await papa.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: [{ user_id: papa.id, user_key_version: 1, box: 'x' }] });
    expect(early.error?.message).toMatch(/does not need changing/);

    // An open invite, made before riya goes.
    const { data: invite } = await papa.client.from('invites')
      .insert({ family_id: familyId, email: 'later@example.test', member_id: 'm-later', box: '1.x', created_by: papa.id }).select('id').single();

    // Riya is removed (asked by papa, approved by mummy).
    expect((await papa.client.rpc('request_removal', { p_family_id: familyId, p_user_id: riya.id })).error).toBeNull();
    expect((await mummy.client.rpc('approve_removal', { p_family_id: familyId, p_user_id: riya.id })).error).toBeNull();
    expect(await due(familyId)).toEqual({ key_version: 1, key_rotation_due: true });

    // The targets are papa and mummy, not riya.
    const { data: targets } = await mummy.client.rpc('rotation_targets', { p_family_id: familyId });
    expect((targets as { user_id: string }[]).map((t) => t.user_id).sort()).toEqual([papa.id, mummy.id].sort());
    // Riya cannot ask.
    expect((await riya.client.rpc('rotation_targets', { p_family_id: familyId })).error?.message).toMatch(/not in this family/);

    const next = randomKey();
    const boxes = await boxesFor(mummy, familyId, next);
    // Leaving papa out is refused.
    const partial = await mummy.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: boxes.filter((b) => b.user_id !== papa.id) });
    expect(partial.error?.message).toMatch(/must reach everyone/);
    // Sealing it for riya too is refused.
    const extra = await mummy.client.rpc('rotate_family_key', {
      p_family_id: familyId, p_from_version: 1, p_boxes: [...boxes, { user_id: riya.id, user_key_version: 1, box: seal(next, riya.pair.publicKey) }],
    });
    expect(extra.error?.message).toMatch(/not in the family/);
    // Riya cannot change it.
    expect((await riya.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: boxes })).error?.message).toMatch(/not in this family/);

    const done = await mummy.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: boxes });
    expect(done.error).toBeNull();
    expect(done.data).toBe(2);
    expect(await due(familyId)).toEqual({ key_version: 2, key_rotation_due: false });

    // Papa opens the new key; riya has no copy of it.
    const papaKeys = (await papa.client.from('family_keys').select('key_version, box').eq('family_id', familyId)).data!;
    const v2 = papaKeys.find((k) => k.key_version === 2)!;
    expect(toB64(openSealed(v2.box, papa.pair))).toBe(toB64(next));
    expect((await admin().from('family_keys').select('user_id').eq('family_id', familyId).eq('user_id', riya.id)).data).toEqual([]);

    // A second change from the old version is refused (another device got there first).
    const again = await papa.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: boxes });
    expect(again.error).not.toBeNull();

    // The open invite was cancelled.
    const inv = (await admin().from('invites').select('revoked_at').eq('id', invite!.id).single()).data!;
    expect(inv.revoked_at).not.toBeNull();
  });

  it('a new device or a join must get the current key, not an old one', async () => {
    const papa = await newUser('rot2-papa');
    const mummy = await newUser('rot2-mummy');
    const { familyId, familyKey } = await createFamily(papa);
    await addToFamily(papa, familyId, familyKey, mummy, 'm-mummy');
    // Mummy leaves: due; papa changes the key.
    expect((await mummy.client.rpc('leave_family', { p_family_id: familyId })).error).toBeNull();
    expect((await due(familyId))?.key_rotation_due).toBe(true);
    const next = randomKey();
    expect((await papa.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: await boxesFor(papa, familyId, next) })).error).toBeNull();

    // complete_join with the old version is refused, before anything is written.
    const { data: invite } = await papa.client.from('invites')
      .insert({ family_id: familyId, email: 'j@example.test', member_id: 'm-j', box: '1.x', created_by: papa.id }).select('id').single();
    const started = Date.now();
    const stale = await papa.client.rpc('complete_join', { p_invite_id: invite!.id, p_key_box: 'x', p_key_version: 1 });
    // 409 at once. A serialization failure (40001) here made PostgREST retry the call without end.
    expect(stale.error).toMatchObject({ code: 'PT409', message: expect.stringMatching(/key just changed/) });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('a change from an old version, once the family is due again, is a quick 409', async () => {
    const papa = await newUser('rot4-papa');
    const mummy = await newUser('rot4-mummy');
    const riya = await newUser('rot4-riya');
    const { familyId, familyKey } = await createFamily(papa);
    await addToFamily(papa, familyId, familyKey, mummy, 'm-mummy');
    await addToFamily(papa, familyId, familyKey, riya, 'm-riya');
    expect((await riya.client.rpc('leave_family', { p_family_id: familyId })).error).toBeNull();
    const first = await mummy.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: await boxesFor(mummy, familyId, randomKey()) });
    expect(first.data).toBe(2);
    // Mummy leaves too: due again. A device that still thinks the key is version 1 is told it changed.
    expect((await mummy.client.rpc('leave_family', { p_family_id: familyId })).error).toBeNull();
    expect(await due(familyId)).toEqual({ key_version: 2, key_rotation_due: true });
    const started = Date.now();
    const late = await papa.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 1, p_boxes: await boxesFor(papa, familyId, randomKey()) });
    expect(late.error).toMatchObject({ code: 'PT409', message: expect.stringMatching(/already changed/) });
    expect(Date.now() - started).toBeLessThan(5000);
    // The current version still works.
    const right = await papa.client.rpc('rotate_family_key', { p_family_id: familyId, p_from_version: 2, p_boxes: await boxesFor(papa, familyId, randomKey()) });
    expect(right.data).toBe(3);
  });

  it('deleting an account also makes the family due a new key', async () => {
    const papa = await newUser('rot3-papa');
    const mummy = await newUser('rot3-mummy');
    const { familyId, familyKey } = await createFamily(papa);
    await addToFamily(papa, familyId, familyKey, mummy, 'm-mummy');
    expect((await mummy.client.rpc('delete_my_account')).error).toBeNull();
    expect((await due(familyId))?.key_rotation_due).toBe(true);
  });
});
