/**
 * Report H5: web reminders as empty pushes. The server keeps only a browser's push address
 * and the times of its next reminders, and hands out what is due to the sender alone.
 * Runs against the local Supabase.
 */
import { createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto';

import { fromB64url, sendEmptyPush, vapidAuthorization, vapidKey, type VapidKeys } from '../../supabase/functions/send-reminders/push';

import { admin, cleanUp, newUser, type TestUser } from './harness';

afterAll(cleanUp);

async function deviceOf(user: TestUser): Promise<string> {
  const id = randomUUID();
  const { error } = await user.client.rpc('touch_device', { p_device_id: id, p_name: 'Test browser' });
  if (error) throw error;
  return id;
}
const sub = (n: string) => ({ p_endpoint: `https://push.example.test/send/${n}`, p_p256dh: 'BPk' + n, p_auth: 'au' + n });
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

describe('web push on the server', () => {
  it('keeps addresses and times out of reach of the apps, and only for your own device', async () => {
    const riya = await newUser('push-riya');
    const papa = await newUser('push-papa');
    const device = await deviceOf(riya);

    // Nobody reads the tables directly, not even the owner.
    expect((await riya.client.from('push_devices').select('*')).error).not.toBeNull();
    expect((await riya.client.from('push_times').select('*')).error).not.toBeNull();

    // Someone else's device: refused.
    const stolen = await papa.client.rpc('save_push_device', { p_device_id: device, ...sub('x') });
    expect(stolen.error?.message).toMatch(/not signed in to your account/);
    // Times before an address: refused.
    expect((await riya.client.rpc('set_push_times', { p_device_id: device, p_times: [inMinutes(30)] })).error?.message).toMatch(/Turn on reminders/);

    expect((await riya.client.rpc('save_push_device', { p_device_id: device, ...sub('a') })).error).toBeNull();
    // Only times: past ones and ones beyond 60 days are dropped, at most 60.
    const times = [inMinutes(-5), inMinutes(30), inMinutes(30), inMinutes(90), inMinutes(61 * 24 * 60)];
    expect((await riya.client.rpc('set_push_times', { p_device_id: device, p_times: times })).error).toBeNull();
    const kept = (await admin().from('push_times').select('at').eq('device_id', device)).data ?? [];
    expect(kept).toHaveLength(2);
    const tooMany = Array.from({ length: 61 }, (_, i) => inMinutes(10 + i));
    expect((await riya.client.rpc('set_push_times', { p_device_id: device, p_times: tooMany })).error?.message).toMatch(/At most 60/);
    // Papa cannot overwrite riya's times.
    expect((await papa.client.rpc('set_push_times', { p_device_id: device, p_times: [] })).error?.message).toMatch(/Turn on reminders/);

    // The sending functions are not for the apps.
    expect((await riya.client.rpc('take_due_pushes')).error).not.toBeNull();
    expect((await riya.client.rpc('drop_push_device', { p_device_id: device })).error).not.toBeNull();
    expect((await riya.client.rpc('retry_push', { p_device_id: device })).error).not.toBeNull();
  });

  it('hands out each due browser once, drops stale times, retries, and stops when the device is removed', async () => {
    const riya = await newUser('push-due');
    const laptop = await deviceOf(riya);
    const phone = await deviceOf(riya);
    await riya.client.rpc('save_push_device', { p_device_id: laptop, ...sub('laptop') });
    await riya.client.rpc('save_push_device', { p_device_id: phone, ...sub('phone') });
    await riya.client.rpc('set_push_times', { p_device_id: laptop, p_times: [inMinutes(60)] });
    // Make some due: two together on the laptop, one seven hours late on the phone.
    await admin().from('push_times').insert([
      { device_id: laptop, at: inMinutes(-1) }, { device_id: laptop, at: inMinutes(-2) }, { device_id: phone, at: inMinutes(-7 * 60) },
    ]);

    const { data, error } = await admin().rpc('take_due_pushes');
    expect(error).toBeNull();
    const mine = (data as { device_id: string; endpoint: string }[]).filter((d) => d.device_id === laptop || d.device_id === phone);
    expect(mine).toEqual([{ device_id: laptop, endpoint: 'https://push.example.test/send/laptop' }]);
    // Taken means gone: the next run sends nothing more; the later time stays.
    const again = ((await admin().rpc('take_due_pushes')).data as { device_id: string }[]).filter((d) => d.device_id === laptop);
    expect(again).toEqual([]);
    expect((await admin().from('push_times').select('at').eq('device_id', laptop)).data).toHaveLength(1);

    // A failed send comes back in ten minutes.
    await admin().rpc('retry_push', { p_device_id: laptop });
    expect((await admin().from('push_times').select('at').eq('device_id', laptop)).data).toHaveLength(2);

    // Removing a device forgets its address and times at once.
    expect((await riya.client.rpc('revoke_device', { p_device_id: laptop })).error).toBeNull();
    expect((await admin().from('push_devices').select('device_id').eq('device_id', laptop)).data).toEqual([]);
    expect((await admin().from('push_times').select('at').eq('device_id', laptop)).data).toEqual([]);
    // And a removed device cannot sign up again.
    expect((await riya.client.rpc('save_push_device', { p_device_id: laptop, ...sub('laptop') })).error?.message).toMatch(/not signed in/);

    // Turning reminders off on the phone.
    expect((await riya.client.rpc('forget_push_device', { p_device_id: phone })).error).toBeNull();
    expect((await admin().from('push_devices').select('device_id').eq('device_id', phone)).data).toEqual([]);
  });
});

describe('the empty push', () => {
  const pair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = pair.privateKey.export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]);
  const keys: VapidKeys = { publicKey: raw.toString('base64url'), privateKey: jwk.d!, subject: 'https://almari.blackmonkey.in' };
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';

  it('carries a VAPID token the push service can check: signed by our key, for its origin only, expiring', async () => {
    const now = Date.UTC(2026, 11, 15, 9, 0);
    const header = await vapidAuthorization(endpoint, keys, await vapidKey(keys), now);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    expect(m).not.toBeNull();
    const [, h, c, s, k] = m!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: keys.subject });
    const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, fromB64url(s))).toBe(true);
    // Tampered claims fail.
    expect(verify('sha256', Buffer.from(`${h}.${c}x`), { key: pub, dsaEncoding: 'ieee-p1363' }, fromB64url(s))).toBe(false);
  });

  it('sends no content, and tells apart sent, gone and failed', async () => {
    const key = await vapidKey(keys);
    const calls: { url: string; init: RequestInit }[] = [];
    const reply = (status: number) => (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status });
    }) as unknown as typeof fetch;
    expect(await sendEmptyPush(endpoint, keys, key, reply(201))).toBe('sent');
    expect(await sendEmptyPush(endpoint, keys, key, reply(410))).toBe('gone');
    expect(await sendEmptyPush(endpoint, keys, key, reply(404))).toBe('gone');
    expect(await sendEmptyPush(endpoint, keys, key, reply(429))).toBe('failed');
    expect(calls[0].url).toBe(endpoint);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.body).toBeUndefined();
    expect(calls[0].init.headers).toMatchObject({ TTL: '86400', Urgency: 'high' });
  });

  it('refuses a public key that is not a P-256 point', async () => {
    await expect(vapidKey({ ...keys, publicKey: 'AAAA' })).rejects.toThrow(/uncompressed P-256/);
  });
});
