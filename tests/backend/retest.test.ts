/**
 * Re-test of 16 December, the server side: due reminders survive a re-send (N35), another
 * account's device is refused plainly (N39), a PIN reset by signing in again is limited and
 * told to the account's other devices (N15), and starting fresh waits seven days while another
 * device of the account can stop it (N37). Runs against the local Supabase.
 */
import { randomUUID } from 'node:crypto';

import { toB64 } from '@/lib/crypto';

import { addToFamily, admin, anonClient, cleanUp, createFamily, newUser, type TestUser } from './harness';

afterAll(cleanUp);

async function deviceOf(user: TestUser, name = 'Test browser'): Promise<string> {
  const id = randomUUID();
  const { error } = await user.client.rpc('touch_device', { p_device_id: id, p_name: name });
  if (error) throw error;
  return id;
}
const sub = (n: string) => ({ p_endpoint: `https://push.example.test/send/${n}`, p_p256dh: 'BPk' + n, p_auth: 'au' + n });
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const timesOf = async (device: string) =>
  ((await admin().from('push_times').select('at').eq('device_id', device).order('at')).data ?? []).map((r) => new Date(r.at).getTime());

describe('N35: a reminder already due is not lost to a re-send', () => {
  it('replaces only the times more than two minutes ahead', async () => {
    const riya = await newUser('n35-riya');
    const laptop = await deviceOf(riya);
    expect((await riya.client.rpc('save_push_device', { p_device_id: laptop, ...sub('n35') })).error).toBeNull();
    // Due a minute ago (the sender has not run yet), due in a minute, and two later ones.
    const due = inMinutes(-1);
    const near = inMinutes(1);
    const dropped = inMinutes(30);
    const kept90 = inMinutes(90);
    await admin().from('push_times').insert([
      { device_id: laptop, at: due }, { device_id: laptop, at: near }, { device_id: laptop, at: dropped }, { device_id: laptop, at: kept90 },
    ]);
    // The browser sends its list again, now without the 30-minute one (that paper was deleted)
    // and with a new time. The 15:29 re-send of the report sent none of the near ones.
    const fresh = inMinutes(45);
    expect((await riya.client.rpc('set_push_times', { p_device_id: laptop, p_times: [kept90, fresh] })).error).toBeNull();
    const kept = await timesOf(laptop);
    expect(kept.sort()).toEqual([due, near, fresh, kept90].map((t) => new Date(t).getTime()).sort());
    expect(kept).not.toContain(new Date(dropped).getTime());

    // Sending a near time again does not duplicate it.
    expect((await riya.client.rpc('set_push_times', { p_device_id: laptop, p_times: [near, kept90, fresh] })).error).toBeNull();
    expect(await timesOf(laptop)).toHaveLength(4);

    // The sender then takes the due one: one push for this browser.
    const taken = ((await admin().rpc('take_due_pushes')).data as { device_id: string }[]).filter((d) => d.device_id === laptop);
    expect(taken).toHaveLength(1);
    expect(await timesOf(laptop)).toHaveLength(3);
  });
});

describe('N39: turning off reminders on someone else’s device', () => {
  it('is refused, and their reminders stay on', async () => {
    const riya = await newUser('n39-riya');
    const papa = await newUser('n39-papa');
    const phone = await deviceOf(riya);
    await riya.client.rpc('save_push_device', { p_device_id: phone, ...sub('n39') });

    const theirs = await papa.client.rpc('forget_push_device', { p_device_id: phone });
    expect(theirs.error?.code).toBe('42501');
    expect(theirs.error?.message).toMatch(/Only the person who uses this device/);
    expect((await admin().from('push_devices').select('device_id').eq('device_id', phone)).data).toHaveLength(1);
    // Not signed in: refused.
    expect((await anonClient().rpc('forget_push_device', { p_device_id: phone })).error).not.toBeNull();
    // A device id nobody has: nothing to do.
    expect((await papa.client.rpc('forget_push_device', { p_device_id: randomUUID() })).error).toBeNull();
    // The owner still can.
    expect((await riya.client.rpc('forget_push_device', { p_device_id: phone })).error).toBeNull();
    expect((await admin().from('push_devices').select('device_id').eq('device_id', phone)).data).toEqual([]);
  });
});

describe('N15: a PIN reset by signing in again', () => {
  it('is told to the account’s other devices, never to anyone else, at most five a day', async () => {
    const asha = await newUser('n15-asha');
    const bina = await newUser('n15-bina');
    const phone = await deviceOf(asha, 'Google Pixel 8 (Android)');
    await deviceOf(asha, 'Chrome on Mac');

    // Someone else's device, or no such device: refused, and nothing recorded.
    expect((await bina.client.rpc('note_pin_reset', { p_device_id: phone })).error?.code).toBe('42501');
    expect((await asha.client.rpc('note_pin_reset', { p_device_id: randomUUID() })).error?.code).toBe('42501');
    expect((await anonClient().rpc('note_pin_reset', { p_device_id: phone })).error).not.toBeNull();

    expect((await asha.client.rpc('note_pin_reset', { p_device_id: phone })).error).toBeNull();
    const notices = (await asha.client.rpc('my_account_notices', { p_since: null })).data as { kind: string; device_id: string; device_name: string }[];
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'pin-reset', device_id: phone, device_name: 'Google Pixel 8 (Android)' });
    // Bina sees none of Asha's.
    expect((await bina.client.rpc('my_account_notices', { p_since: null })).data).toEqual([]);
    // Nobody reads the table directly.
    expect((await asha.client.from('account_notices').select('*')).error).not.toBeNull();
    // Only newer ones, when asked for those.
    const later = (await asha.client.rpc('my_account_notices', { p_since: new Date(Date.now() + 60_000).toISOString() })).data;
    expect(later).toEqual([]);

    // Four more today are fine; the sixth is refused.
    for (let i = 0; i < 4; i++) expect((await asha.client.rpc('note_pin_reset', { p_device_id: phone })).error).toBeNull();
    const sixth = await asha.client.rpc('note_pin_reset', { p_device_id: phone });
    expect(sixth.error?.code).toBe('54000');
    expect(sixth.error?.message).toMatch(/Too many PIN resets today/);
  });

  it('counts the web unlock secret as a reset, with the same limit', async () => {
    const riya = await newUser('n15-web');
    const laptop = await deviceOf(riya);
    await riya.client.rpc('set_device_unlock', { p_device_id: laptop, p_secret: 'Q'.repeat(43) });
    for (let i = 0; i < 5; i++) expect((await riya.client.rpc('get_device_unlock', { p_device_id: laptop })).data).toBe('Q'.repeat(43));
    const notices = (await riya.client.rpc('my_account_notices', { p_since: null })).data as { kind: string }[];
    expect(notices.map((n) => n.kind)).toEqual(['pin-reset', 'pin-reset', 'pin-reset', 'pin-reset', 'pin-reset']);
    const sixth = await riya.client.rpc('get_device_unlock', { p_device_id: laptop });
    expect(sixth.data).toBeNull();
    expect(sixth.error?.message).toMatch(/Too many PIN resets today/);
  });
});

describe('N37: starting fresh', () => {
  const reset = (u: TestUser) => u.client.rpc('reset_vault', { p_public_key: toB64(u.pair.publicKey), p_keyring_box: '1.k' });

  it('waits seven days while another device of the account is signed in, and that device can stop it', async () => {
    const solo = await newUser('n37-solo');
    const oldPhone = await deviceOf(solo, 'Old phone');
    const { familyId } = await createFamily(solo);
    const newPhone = randomUUID(); // not let in yet, so not among the account's devices

    // Straight away: refused, and nothing was changed.
    const blocked = await reset(solo);
    expect(blocked.error?.code).toBe('42501');
    expect(blocked.error?.message).toMatch(/waits seven days/);
    expect((await admin().from('families').select('id').eq('id', familyId)).data).toHaveLength(1);

    const asked = await solo.client.rpc('ask_fresh_start', { p_device_id: newPhone, p_device_name: 'New phone' });
    expect(asked.error).toBeNull();
    const readyAt = new Date((asked.data as { ready_at: string }).ready_at).getTime();
    expect((asked.data as { ready: boolean }).ready).toBe(false);
    expect(readyAt - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(readyAt - Date.now()).toBeLessThan(7.1 * 86_400_000);
    // Asking again keeps the first clock.
    const again = await solo.client.rpc('ask_fresh_start', { p_device_id: newPhone, p_device_name: 'New phone' });
    expect(new Date((again.data as { ready_at: string }).ready_at).getTime()).toBe(readyAt);
    // The old phone is told.
    const notices = (await solo.client.rpc('my_account_notices', { p_since: null })).data as { kind: string; device_name: string }[];
    expect(notices).toEqual([expect.objectContaining({ kind: 'fresh-start', device_name: 'New phone' })]);
    expect((await solo.client.rpc('fresh_start_status')).data).toMatchObject({ device_name: 'New phone' });
    // Still refused during the wait.
    expect((await reset(solo)).error?.message).toMatch(/waits seven days/);

    // The old phone stops it.
    expect((await solo.client.rpc('stop_fresh_start')).data).toBe(true);
    expect((await solo.client.rpc('fresh_start_status')).data).toBeNull();
    expect((await reset(solo)).error?.message).toMatch(/waits seven days/);

    // Asked again, and the seven days pass: it goes ahead, and the old phone is signed out.
    await solo.client.rpc('ask_fresh_start', { p_device_id: newPhone, p_device_name: 'New phone' });
    await admin().from('fresh_starts').update({ ready_at: inMinutes(-1) }).eq('user_id', solo.id);
    const fresh = await reset(solo);
    expect(fresh.error).toBeNull();
    expect(fresh.data).toBe(2);
    expect((await admin().from('devices').select('revoked_at').eq('id', oldPhone)).data?.[0].revoked_at).not.toBeNull();
    expect((await admin().from('families').select('id').eq('id', familyId)).data).toEqual([]);
    expect((await admin().from('fresh_starts').select('user_id').eq('user_id', solo.id)).data).toEqual([]);
  });

  it('must be used within seven days of being ready, or asked for again', async () => {
    const solo = await newUser('n37-stale');
    await deviceOf(solo, 'Old phone');
    const newPhone = randomUUID();
    await solo.client.rpc('ask_fresh_start', { p_device_id: newPhone, p_device_name: 'New phone' });
    await admin().from('fresh_starts').update({ ready_at: inMinutes(-8 * 24 * 60) }).eq('user_id', solo.id);
    expect((await solo.client.rpc('fresh_start_status')).data).toBeNull();
    expect((await reset(solo)).error?.message).toMatch(/waits seven days/);
    // Asking again starts a new wait.
    const asked = await solo.client.rpc('ask_fresh_start', { p_device_id: newPhone, p_device_name: 'New phone' });
    expect(new Date((asked.data as { ready_at: string }).ready_at).getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
  });

  it('goes ahead at once when no other device is signed in, and never when the family can help', async () => {
    const alone = await newUser('n37-alone');
    const asked = await alone.client.rpc('ask_fresh_start', { p_device_id: randomUUID(), p_device_name: 'Only phone' });
    expect(new Date((asked.data as { ready_at: string }).ready_at).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect((asked.data as { ready: boolean }).ready).toBe(true);
    expect((await alone.client.rpc('my_account_notices', { p_since: null })).data).toEqual([]);
    expect((await reset(alone)).data).toBe(2);

    const papa = await newUser('n37-papa');
    const riya = await newUser('n37-riya');
    const { familyId, familyKey } = await createFamily(papa);
    await addToFamily(papa, familyId, familyKey, riya, 'm-riya');
    const refused = await riya.client.rpc('ask_fresh_start', { p_device_id: randomUUID(), p_device_name: 'New phone' });
    expect(refused.error?.message).toMatch(/approve this device/);
  });

  it('is not for anyone signed out, and the table is out of reach', async () => {
    const anon = anonClient();
    expect((await anon.rpc('ask_fresh_start', { p_device_id: randomUUID(), p_device_name: 'x' })).error).not.toBeNull();
    expect((await anon.rpc('fresh_start_status')).error).not.toBeNull();
    expect((await anon.rpc('stop_fresh_start')).error).not.toBeNull();
    expect((await anon.rpc('my_account_notices', { p_since: null })).error).not.toBeNull();
    const riya = await newUser('n37-table');
    expect((await riya.client.from('fresh_starts').select('*')).error).not.toBeNull();
    expect((await riya.client.rpc('family_can_help', { p_user: riya.id })).error).not.toBeNull();
  });
});
