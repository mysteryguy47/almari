/** Device set-up and recovery against the local server. */
import { encryptJson, entropyFromKitQr, fromB64, keyPairFromMaster, newKitWords, openSealed, randomKey, seal, toB64 } from '@/lib/crypto';
import { CloudApi } from '@/sync/api';
import { aloneForGood, eraseFilesIfAlone } from '@/sync/erase';
import { lacksOlderKey } from '@/sync/kit';
import {
  approveRequest, checkApproval, checkDevice, keepKit, keyringContext, makeKit, requestApproval, setUpNewAccount, startFresh, symbolsFor, openWithKit,
} from '@/sync/vault';

import { addToFamily, cleanUp, createFamily, newFamilyId, newUser } from './harness';

afterAll(cleanUp);

const device = () => crypto.randomUUID();

describe('erasing the files of a family', () => {
  it('happens only when the server says nobody else is in it, though the server lets any member remove files', async () => {
    const mummy = await newUser('erase-mummy');
    const riya = await newUser('erase-riya');
    const theirs = new CloudApi(mummy.client);
    const mine = new CloudApi(riya.client);
    const { familyId, familyKey } = await createFamily(mummy, 'm-mummy');
    await theirs.uploadFile(familyId, 'f-1', new Uint8Array([1, 2, 3]));
    await theirs.uploadFile(familyId, 'f-2', new Uint8Array([4, 5, 6]));
    expect(await eraseFilesIfAlone(mine, riya.id, familyId)).toBe(false); // not in it at all
    await addToFamily(mummy, familyId, familyKey, riya, 'm-riya');
    expect(await eraseFilesIfAlone(mine, riya.id, familyId)).toBe(false);
    expect(await theirs.listFiles(familyId)).toEqual(['f-1', 'f-2']);
    await mine.removeFiles(familyId, ['f-1']); // the server itself does not stop her
    expect(await theirs.listFiles(familyId)).toEqual(['f-2']);
    await theirs.leaveFamily(familyId);
    expect(await eraseFilesIfAlone(mine, riya.id, familyId)).toBe(true);
    expect(await mine.listFiles(familyId)).toEqual([]);
  });

  it('22 Dec 2026: cancels the open invites first, so nobody comes into a family without its files', async () => {
    const riya = await newUser('erase-door');
    const papa = await newUser('erase-door-papa');
    const [mine, his] = [new CloudApi(riya.client), new CloudApi(papa.client)];
    const { familyId, familyKey } = await createFamily(riya, 'm-riya');
    await mine.uploadFile(familyId, 'f-1', new Uint8Array([1]));
    const invite = await mine.createInvite({ family_id: familyId, email: papa.email, member_id: 'm-papa', box: 'x', created_by: riya.id });
    const cancelled: string[] = [];
    expect(await aloneForGood(mine, riya.id, familyId, (id) => void cancelled.push(id))).toBe(true);
    expect(cancelled).toEqual([invite]);
    await expect(his.acceptInvite(invite, seal(familyKey, papa.pair.publicKey))).rejects.toThrow('This invite was cancelled. Ask for a new one.');
    expect(await eraseFilesIfAlone(mine, riya.id, familyId)).toBe(true);
    expect(await mine.listFiles(familyId)).toEqual([]);
  });
});

describe('setting up and letting devices in', () => {
  it('makes keys for a new account, and knows a device that has them', async () => {
    const riya = await newUser('riya', { vault: false });
    const api = new CloudApi(riya.client);
    expect((await checkDevice(api, riya.id, device(), [])).status).toBe('new-account');
    const { keyring } = await setUpNewAccount(api, riya.id);
    expect(await checkDevice(api, riya.id, device(), keyring)).toMatchObject({ status: 'ready', currentVersion: 1 });
    const fresh = await checkDevice(api, riya.id, device(), []);
    expect(fresh).toMatchObject({ status: 'needs-approval', hasKit: false, familyCanHelp: false });
  });

  it('lets your own other device approve, showing the same symbols on both', async () => {
    const riya = await newUser('riya2', { vault: false });
    const api = new CloudApi(riya.client);
    const { keyring } = await setUpNewAccount(api, riya.id);
    const phone = device();
    await api.touchDevice(phone, 'Old phone');
    const laptop = device();
    const state = await checkDevice(api, riya.id, laptop, []);
    expect(state).toMatchObject({ status: 'needs-approval', ownDevices: [expect.objectContaining({ name: 'Old phone' })] });

    const pending = await requestApproval(api, laptop, 'Chrome on Mac', 1);
    const [request] = await api.openDeviceRequests();
    expect(symbolsFor(request.public_key)).toEqual(symbolsFor(toB64(keyPairFromMaster(fromB64(pending.nextAmk)).publicKey)));
    expect((await checkApproval(api, riya.id, pending)).status).toBe('waiting');

    await approveRequest(api, { userId: riya.id, keyring }, request, []);
    const done = await checkApproval(api, riya.id, pending);
    expect(done).toEqual({ status: 'ready', keyring, currentVersion: 1, byFamily: false, hasKit: false, kitCreatedAt: null });
  });

  it('18 Dec 2026: a device let in by your own other device, or opened with the kit, learns that the kit exists', async () => {
    const riya = await newUser('riya2k', { vault: false });
    const api = new CloudApi(riya.client);
    const { keyring } = await setUpNewAccount(api, riya.id);
    const kit = await makeKit(api, riya.id, keyring);
    const made = await keepKit(api, riya.id);
    const phone = device();
    await api.touchDevice(phone, 'Old phone');

    const laptop = device();
    const pending = await requestApproval(api, laptop, 'Chrome on Mac', 1);
    const [request] = await api.openDeviceRequests();
    await approveRequest(api, { userId: riya.id, keyring }, request, []);
    const done = await checkApproval(api, riya.id, pending);
    expect(done).toMatchObject({ status: 'ready', byFamily: false });
    if (done.status !== 'ready' || !done.kitCreatedAt) throw new Error('the approved device was not told about the kit');
    expect(new Date(done.kitCreatedAt).getTime()).toBe(new Date(made).getTime());

    const opened = await openWithKit(api, riya.id, entropyFromKitQr(kit.qr) as Uint8Array, []);
    if (opened.status !== 'ready' || !opened.kitCreatedAt) throw new Error('opening with the kit did not say the kit exists');
    expect(new Date(opened.kitCreatedAt).getTime()).toBe(new Date(made).getTime());
  });

  it('23 Dec 2026: a kit counts as made only once the person has it, though its words work at once', async () => {
    const riya = await newUser('riya2p', { vault: false });
    const api = new CloudApi(riya.client);
    const { keyring } = await setUpNewAccount(api, riya.id);
    const first = await makeKit(api, riya.id, keyring);
    await keepKit(api, riya.id);

    // A second one, and its words never reached the person: every device says "Not made yet", not "Made".
    const second = await makeKit(api, riya.id, keyring);
    expect((await api.vault(riya.id))?.kit_created_at).toBeNull();
    expect(await checkDevice(api, riya.id, device(), keyring)).toMatchObject({ status: 'ready', hasKit: true, kitCreatedAt: null });
    await expect(openWithKit(api, riya.id, entropyFromKitQr(first.qr) as Uint8Array, [])).rejects.toThrow(/not this account’s Recovery Kit/);

    // Written down after all, and used: then it is on paper, and counts.
    const opened = await openWithKit(api, riya.id, entropyFromKitQr(second.qr) as Uint8Array, []);
    expect(opened).toMatchObject({ status: 'ready', kitCreatedAt: expect.any(String) });
    expect((await api.vault(riya.id))?.kit_created_at).not.toBeNull();
  });

  it('lets a family member approve; the kit then opens the older Only me items', async () => {
    const papaUser = await newUser('papa3', { vault: false });
    const riyaUser = await newUser('riya3', { vault: false });
    const papa = new CloudApi(papaUser.client);
    const riya = new CloudApi(riyaUser.client);
    const papaKeys = await setUpNewAccount(papa, papaUser.id);
    const riyaKeys = await setUpNewAccount(riya, riyaUser.id);
    const kit = await makeKit(riya, riyaUser.id, riyaKeys.keyring);
    const made = await keepKit(riya, riyaUser.id);
    expect(kit.words).toHaveLength(24);

    // A family with both of them.
    const familyId = newFamilyId();
    const familyKey = randomKey();
    const papaPair = keyPairFromMaster(fromB64(papaKeys.keyring[0].amk));
    await papa.createFamily(familyId, 'm-papa', seal(familyKey, papaPair.publicKey));
    const inviteId = await papa.createInvite({ family_id: familyId, email: riyaUser.email, member_id: 'm-riya', box: '1.x', created_by: papaUser.id });
    const riyaPair = keyPairFromMaster(fromB64(riyaKeys.keyring[0].amk));
    await riya.acceptInvite(inviteId, seal(familyKey, riyaPair.publicKey));

    // Riya loses her phone. A new one asks; Papa approves.
    const newPhone = device();
    const state = await checkDevice(riya, riyaUser.id, newPhone, []);
    expect(state).toMatchObject({ status: 'needs-approval', familyCanHelp: true, hasKit: true });
    const pending = await requestApproval(riya, newPhone, 'New phone', 1);
    const [request] = (await papa.openDeviceRequests()).filter((r) => r.user_id === riyaUser.id);
    await approveRequest(papa, { userId: papaUser.id, keyring: papaKeys.keyring }, request, [{ familyId, keyVersion: 1, key: familyKey }]);
    const done = await checkApproval(riya, riyaUser.id, pending);
    expect(done).toMatchObject({ status: 'ready', currentVersion: 2, byFamily: true });
    if (done.status !== 'ready') throw new Error('not ready');
    // The kit stays the account's kit, so the device can offer to use it for the older Only me items.
    expect(done.kitCreatedAt && new Date(done.kitCreatedAt).getTime()).toBe(new Date(made).getTime());

    // The new version opens the family key Papa sealed for it.
    const keys = await riya.myFamilyKeys(riyaUser.id);
    const v2 = keys.find((k) => k.user_key_version === 2);
    expect(openSealed(v2?.box as string, keyPairFromMaster(fromB64(done.keyring[0].amk)))).toEqual(familyKey);

    // The kit made before still opens version 1, and now covers both.
    const entropy = entropyFromKitQr(kit.qr) as Uint8Array;
    // Until it is used here, a new kit would hold version 2 alone, and version 1 would be in none (23 Dec 2026).
    expect(lacksOlderKey(done)).toBe(true);
    const restored = await openWithKit(riya, riyaUser.id, entropy, done.keyring);
    expect(restored.status).toBe('ready');
    expect(restored.keyring.map((k) => k.version)).toEqual([1, 2]);
    expect(lacksOlderKey(restored)).toBe(false);
    const again = await openWithKit(riya, riyaUser.id, entropy, []);
    expect(again).toMatchObject({ status: 'ready', currentVersion: 2 });
    expect(again.keyring.map((k) => k.version)).toEqual([1, 2]);

    // A new kit made now holds both.
    const next = await makeKit(riya, riyaUser.id, restored.keyring);
    const withNext = await openWithKit(riya, riyaUser.id, entropyFromKitQr(next.qr) as Uint8Array, []);
    expect(withNext.keyring.map((k) => k.version)).toEqual([1, 2]);
  });

  it('18 Dec 2026: a family approval finished on the server, whose answer never came back, still lets the device in', async () => {
    const papaUser = await newUser('papa4', { vault: false });
    const riyaUser = await newUser('riya4', { vault: false });
    const papa = new CloudApi(papaUser.client);
    const riya = new CloudApi(riyaUser.client);
    const papaKeys = await setUpNewAccount(papa, papaUser.id);
    const riyaKeys = await setUpNewAccount(riya, riyaUser.id);
    const familyId = newFamilyId();
    const familyKey = randomKey();
    await papa.createFamily(familyId, 'm-papa', seal(familyKey, keyPairFromMaster(fromB64(papaKeys.keyring[0].amk)).publicKey));
    const inviteId = await papa.createInvite({ family_id: familyId, email: riyaUser.email, member_id: 'm-riya', box: '1.x', created_by: papaUser.id });
    await riya.acceptInvite(inviteId, seal(familyKey, keyPairFromMaster(fromB64(riyaKeys.keyring[0].amk)).publicKey));

    const pending = await requestApproval(riya, device(), 'New phone', 1);
    const [request] = (await papa.openDeviceRequests()).filter((r) => r.user_id === riyaUser.id);
    await approveRequest(papa, { userId: papaUser.id, keyring: papaKeys.keyring }, request, [{ familyId, keyVersion: 1, key: familyKey }]);
    // The device finishes it, and the connection drops before the answer arrives: the server says "done".
    const sent = [{ version: request.next_version, amk: pending.nextAmk }];
    await riya.finishFamilyRecovery(request.id, encryptJson(sent, fromB64(pending.nextAmk), keyringContext(riyaUser.id)));

    // A device that did not make the new key is not let in by that request.
    const stranger = { ...pending, nextAmk: toB64(randomKey()) };
    expect((await checkApproval(riya, riyaUser.id, stranger)).status).toBe('expired');

    // The device that asked holds the new key, so the next check finishes here instead of calling it expired.
    const done = await checkApproval(riya, riyaUser.id, pending);
    expect(done).toMatchObject({ status: 'ready', currentVersion: 2, byFamily: true, kitCreatedAt: null });
    if (done.status !== 'ready') throw new Error('not ready');
    expect(done.keyring).toEqual(sent);
    const v2 = (await riya.myFamilyKeys(riyaUser.id)).find((k) => k.user_key_version === 2);
    expect(openSealed(v2?.box as string, keyPairFromMaster(fromB64(done.keyring[0].amk)))).toEqual(familyKey);
  });

  it('says plainly when the words are not this account’s kit', async () => {
    const riya = await newUser('riya4', { vault: false });
    const api = new CloudApi(riya.client);
    const { keyring } = await setUpNewAccount(api, riya.id);
    await makeKit(api, riya.id, keyring);
    await expect(openWithKit(api, riya.id, newKitWords().entropy, [])).rejects.toThrow(/not this account’s Recovery Kit/);
  });

  it('starts fresh only when nobody in the family could help', async () => {
    const alone = await newUser('alone5', { vault: false });
    const api = new CloudApi(alone.client);
    await setUpNewAccount(api, alone.id);
    const fresh = await startFresh(api, alone.id, { id: device(), name: 'New phone' });
    if (fresh.status !== 'done') throw new Error('expected done, got ' + JSON.stringify(fresh));
    expect(fresh.currentVersion).toBe(2);
    expect(await checkDevice(api, alone.id, device(), fresh.keyring)).toMatchObject({ status: 'ready', currentVersion: 2 });
  });

  it('re-test N37: waits seven days while another device is signed in, and removes nothing meanwhile', async () => {
    const asha = await newUser('fresh-wait', { vault: false });
    const api = new CloudApi(asha.client);
    await setUpNewAccount(api, asha.id);
    await api.touchDevice(device(), 'Old phone');
    const { familyId } = await createFamily(asha);
    await api.uploadFile(familyId, 'f-1', new Uint8Array([1, 2, 3]));
    const fresh = await startFresh(api, asha.id, { id: device(), name: 'New phone' });
    expect(fresh.status).toBe('waiting');
    if (fresh.status !== 'waiting') return;
    expect(fresh.request.ready).toBe(false);
    expect(Date.parse(fresh.request.ready_at) - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    // Nothing was touched: the file, the family and the keys are all still there.
    expect(await api.listFiles(familyId)).toEqual(['f-1']);
    expect((await api.myFamilies(asha.id)).map((f) => f.family_id)).toEqual([familyId]);
    expect((await api.vault(asha.id))?.current_version).toBe(1);
  });

  it('checks every family before removing any file (a shared family found later stops it with nothing gone)', async () => {
    const asha = await newUser('fresh-order', { vault: false });
    const bina = await newUser('fresh-order-b');
    const api = new CloudApi(asha.client);
    await setUpNewAccount(api, asha.id);
    const solo = await createFamily(asha, 'm-solo');
    await api.uploadFile(solo.familyId, 'f-solo', new Uint8Array([4, 5, 6]));
    const shared = await createFamily(asha, 'm-shared');
    await addToFamily(asha, shared.familyId, shared.familyKey, bina, 'm-bina');
    await expect(startFresh(api, asha.id, { id: device(), name: 'New phone' })).rejects.toThrow(/can let you back in/);
    expect(await api.listFiles(solo.familyId)).toEqual(['f-solo']);
  });
});
