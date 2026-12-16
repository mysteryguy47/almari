/**
 * Report H1: the secret that lets an account, signed in again, open a web device's saved data
 * after a forgotten PIN. Only that account, only for its own device, and never once removed.
 */
import { randomUUID } from 'node:crypto';

import { admin, cleanUp, newUser, type TestUser } from './harness';

afterAll(cleanUp);

async function deviceOf(user: TestUser): Promise<string> {
  const id = randomUUID();
  const { error } = await user.client.rpc('touch_device', { p_device_id: id, p_name: 'Test browser' });
  if (error) throw error;
  return id;
}
const SECRET = 'Q'.repeat(43);

describe('the unlock secret for a forgotten PIN', () => {
  it('is kept for your own device only, and given back only to you', async () => {
    const riya = await newUser('unlock-riya');
    const papa = await newUser('unlock-papa');
    const device = await deviceOf(riya);

    expect((await riya.client.from('device_unlock').select('*')).error).not.toBeNull();
    expect((await papa.client.rpc('set_device_unlock', { p_device_id: device, p_secret: SECRET })).error?.message).toMatch(/not signed in to your account/);
    expect((await riya.client.rpc('set_device_unlock', { p_device_id: device, p_secret: 'short' })).error).not.toBeNull();
    expect((await riya.client.rpc('set_device_unlock', { p_device_id: device, p_secret: SECRET })).error).toBeNull();

    expect((await riya.client.rpc('get_device_unlock', { p_device_id: device })).data).toBe(SECRET);
    const theirs = await papa.client.rpc('get_device_unlock', { p_device_id: device });
    expect(theirs.data).toBeNull();
    expect(theirs.error?.message).toMatch(/removed, or it never saved/);
    // Not signed in: nothing.
    const { anonClient } = require('./harness');
    expect((await anonClient().rpc('get_device_unlock', { p_device_id: device })).error).not.toBeNull();
  });

  it('is gone once the device is removed, however it is removed', async () => {
    const riya = await newUser('unlock-removed');
    const laptop = await deviceOf(riya);
    const phone = await deviceOf(riya);
    for (const d of [laptop, phone]) await riya.client.rpc('set_device_unlock', { p_device_id: d, p_secret: SECRET });

    // By its owner.
    expect((await riya.client.rpc('revoke_device', { p_device_id: laptop })).error).toBeNull();
    expect((await riya.client.rpc('get_device_unlock', { p_device_id: laptop })).error?.message).toMatch(/removed/);
    expect((await admin().from('device_unlock').select('device_id').eq('device_id', laptop)).data).toEqual([]);

    // Any other way (a family approval signing out other devices, starting fresh): the trigger.
    await admin().from('push_devices').insert({ device_id: phone, user_id: riya.id, endpoint: 'https://push.example.test/x', p256dh: 'p', auth: 'a' });
    await admin().from('devices').update({ revoked_at: new Date().toISOString() }).eq('id', phone);
    expect((await admin().from('device_unlock').select('device_id').eq('device_id', phone)).data).toEqual([]);
    expect((await admin().from('push_devices').select('device_id').eq('device_id', phone)).data).toEqual([]);
    // And a removed device cannot be given a new one.
    expect((await riya.client.rpc('set_device_unlock', { p_device_id: phone, p_secret: SECRET })).error?.message).toMatch(/not signed in/);
  });
});
