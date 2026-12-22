/**
 * The two things a phone's own fetch leaves out: giving up on a connection that has gone silent, and
 * telling an answer that was cut off from a whole one (22 Dec 2026). With the real supabase-js on top,
 * since it is what takes an empty answer for "nothing".
 */
import { createClient } from '@supabase/supabase-js';

import { CloudApi, CloudError } from '../api';
import { carefulFetch, fetchFile, patience } from '../fetch';

type Fetch = typeof fetch;
const json = { 'content-type': 'application/json; charset=utf-8' };
const never = () => new Promise<never>(() => undefined);
/** What the device's own fetch does, one answer a call; the last one again after that. */
const device = (...answers: (() => Promise<Response>)[]) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const send = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answers[Math.min(calls.length, answers.length) - 1]();
  }) as unknown as Fetch;
  return { send, calls };
};
const apiOver = (send: Fetch) => new CloudApi(createClient('https://example.test', 'key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: carefulFetch(send) } }));

beforeEach(() => jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] }));
afterEach(() => jest.useRealTimers());

/** How it ended, after this much time. */
async function after<T>(ms: number, work: Promise<T>): Promise<T | 'still waiting' | { failed: string; name: string }> {
  let ended: T | 'still waiting' | { failed: string; name: string } = 'still waiting';
  work.then((v) => void (ended = v), (e: Error) => void (ended = { failed: e.message, name: e.name }));
  await jest.advanceTimersByTimeAsync(ms);
  return ended;
}

describe('an answer that was cut off (Android hands over what had come, as if whole)', () => {
  it('is never "you are in no family"', async () => {
    const { send } = device(async () => new Response('', { status: 200, headers: json }));
    const ended = await after(20_000, apiOver(send).myFamilies('user-riya'));
    expect(ended).toEqual({ failed: 'No internet. Connect to the internet, then try again.', name: 'CloudError' });
  });

  it('is never shown to anyone in place of a sentence', async () => {
    const { send } = device(async () => new Response('[{"family_id":"home","mem', { status: 200, headers: json }));
    await expect(after(20_000, apiOver(send).myFamilies('user-riya'))).resolves.toMatchObject({ failed: expect.stringContaining('No internet') });
    // Something is sent once only: nobody knows whether it arrived.
    const push = device(async () => new Response('[{"id":"d1","sta', { status: 200, headers: json }));
    await expect(after(20_000, apiOver(push.send).push('home', []))).resolves.toMatchObject({ failed: expect.stringContaining('No internet') });
    expect(push.calls).toHaveLength(1);
  });

  it('counts as no internet, also when the device does say so, in its own words', async () => {
    for (const words of ['network error', 'The network connection was lost.', 'Error in input stream', 'terminated']) {
      const cut = () => Object.assign(new Response('[]', { status: 200, headers: json }), { text: () => Promise.reject(new TypeError(words)) });
      const error = await apiOver(device(async () => cut()).send).push('home', []).catch((e) => e);
      expect(error).toBeInstanceOf(CloudError);
      expect(error).toMatchObject({ offline: true });
    }
  });

  it('is asked for again when it was only a question', async () => {
    const { send, calls } = device(async () => new Response('', { status: 200, headers: json }), async () => new Response('[]', { status: 200, headers: json }));
    expect(await after(5000, apiOver(send).myFamilies('user-riya'))).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe('whole answers', () => {
  it('come through as they are: lists, nothing at all, refusals, files', async () => {
    const answer = async (body: BodyInit | null, status: number, headers: Record<string, string> = {}) => {
      const r = await carefulFetch(device(async () => new Response(body, { status, headers })).send)('https://example.test');
      return { status: r.status, body: new TextDecoder().decode(await r.arrayBuffer()), type: r.headers.get('content-type') };
    };
    expect(await answer('[]', 200, json)).toEqual({ status: 200, body: '[]', type: json['content-type'] });
    expect(await answer('null', 200, json)).toMatchObject({ status: 200, body: 'null' });
    expect(await answer(null, 204)).toEqual({ status: 204, body: '', type: null });
    expect(await answer('{"code":"23505","message":"there already"}', 409, json)).toMatchObject({ status: 409, body: '{"code":"23505","message":"there already"}' });
    expect(await answer(new Uint8Array([1, 2, 3]), 200, { 'content-type': 'application/octet-stream', 'content-length': '3' })).toMatchObject({ status: 200, body: '\u0001\u0002\u0003' });
  });
});

describe('a connection that has gone silent', () => {
  it('is given up after a minute, told so, and not tried three times more', async () => {
    const { send, calls } = device(never);
    const asking = apiOver(send).myFamilies('user-riya');
    expect(await after(patience.silence - 1000, asking)).toBe('still waiting');
    expect(await after(1001, asking)).toMatchObject({ failed: expect.stringContaining('No internet') });
    expect(calls).toHaveLength(1);
    expect(calls[0].init?.signal?.aborted).toBe(true);
  });

  it('gets longer for something big, which may only be slow', async () => {
    const megabyte = new ArrayBuffer(1024 * 1024);
    const sending = carefulFetch(device(never).send)('https://example.test', { method: 'POST', body: megabyte });
    expect(await after(patience.silence + 200_000, sending)).toBe('still waiting');
    expect(await after(100_000, sending)).toMatchObject({ failed: 'Network request failed: no answer' });
  });

  it('is given up halfway an answer too', async () => {
    const half = Object.assign(new Response('[]', { status: 200, headers: json }), { text: never });
    const asking = carefulFetch(device(async () => half).send)('https://example.test');
    expect(await after(patience.rest - 1000, asking)).toBe('still waiting');
    expect(await after(1001, asking)).toMatchObject({ failed: 'Network request failed: no answer' });
  });
});

describe('a file from its signed link', () => {
  const file = (bytes: number[], status = 200, headers: Record<string, string> = {}) => device(async () => new Response(new Uint8Array(bytes), { status, headers })).send;

  it('is the whole file or an error: half of one was kept as the paper’s own page', async () => {
    expect(await fetchFile('https://example.test/f', file([1, 2, 3], 200, { 'content-length': '3' }))).toEqual({ status: 200, bytes: new Uint8Array([1, 2, 3]) });
    await expect(fetchFile('https://example.test/f', file([1, 2], 200, { 'content-length': '3' }))).rejects.toThrow('the file was cut off');
    expect(await fetchFile('https://example.test/f', file([1, 2, 3]))).toMatchObject({ bytes: new Uint8Array([1, 2, 3]) }); // no length given
  });

  it('says when there is none', async () => {
    expect((await fetchFile('https://example.test/f', device(async () => new Response('{"error":"not_found"}', { status: 400, headers: json })).send)).status).toBe(400);
  });
});
