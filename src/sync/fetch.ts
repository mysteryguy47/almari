/**
 * Fetch for the server calls, with two things a phone's own leaves out.
 *
 * A time limit. A connection can go silent without closing: the phone slept, or changed networks.
 * Android waits for it for ever, and one such call held up every later sync until Almari was started
 * again.
 *
 * The whole answer, or an error. When the connection drops between an answer's start and its end,
 * Android's fetch hands over what had come as if that were all of it (expo 58.0.23, NativeResponse.kt),
 * and supabase-js takes an empty answer for "nothing". "Which families is this account in?" cut off
 * there would have taken every family off the phone, with whatever was not sent yet (22 Dec 2026).
 *
 * Both now end as a failed request, as if the connection had closed, and in the same words on every
 * device. The sync never depends on hearing how a request ended (docs/BACKEND.md), so giving up on
 * one loses nothing.
 */

type Fetch = typeof fetch;

/** How long the server may stay silent, and how long the rest of a small answer may take. Shorter in the tests. */
export const patience = { silence: 60_000, rest: 300_000 };
/** The slowest connection worth waiting for, for what is big: 4 KB a second. */
const BYTES_PER_MS = 4;

function noAnswer(why: string, name = 'TypeError'): TypeError {
  const e = new TypeError(`Network request failed: ${why}`);
  e.name = name;
  return e;
}

function within<T>(ms: number, work: Promise<T>, giveUp: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      giveUp();
      // Under this name supabase-js does not ask again by itself: that would be this long three times more.
      reject(noAnswer('no answer', 'AbortError'));
    }, ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function sizeOf(body: unknown): number {
  if (typeof body === 'string') return body.length;
  if (body instanceof ArrayBuffer) return body.byteLength;
  let size = 0;
  // A file on its way from a browser.
  if (typeof FormData !== 'undefined' && body instanceof FormData) body.forEach?.((part: unknown) => void (size += part instanceof Blob ? part.size : String(part).length));
  return size;
}

function isWhole(json: string): boolean {
  try {
    JSON.parse(json);
    return true;
  } catch {
    return false;
  }
}

/** Sends one request and reads its answer to the end. */
async function ask(send: Fetch, input: Parameters<Fetch>[0], init: Parameters<Fetch>[1]): Promise<{ response: Response; body: string | ArrayBuffer | null }> {
  const line = new AbortController();
  const hangUp = () => line.abort();
  const sending = send(input, { ...init, signal: init?.signal ?? line.signal }).catch((e: unknown) => {
    throw noAnswer(e instanceof Error ? e.message : String(e), e instanceof Error ? e.name : undefined);
  });
  const response = await within(patience.silence + sizeOf(init?.body) / BYTES_PER_MS, sending, hangUp);
  if (response.status === 204) return { response, body: null };
  const json = /json/.test(response.headers.get('content-type') ?? '');
  const length = Number(response.headers.get('content-length')) || 0;
  const reading = (json ? response.text() : response.arrayBuffer()).catch(() => {
    throw noAnswer('the answer was cut off');
  });
  const body = await within<string | ArrayBuffer>(Math.max(patience.rest, length / BYTES_PER_MS), reading, hangUp);
  if (typeof body === 'string' && !isWhole(body)) throw noAnswer('the answer was cut off');
  return { response, body };
}

/** For supabase-js. `send` is the device's own fetch; the tests put a bad line in its place. */
export function carefulFetch(send: Fetch): Fetch {
  return async (input, init) => {
    const { response, body } = await ask(send, input, init);
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

export const serverFetch: Fetch = carefulFetch((input, init) => fetch(input, init));

/** Android: a file from its signed link, straight into bytes. */
export async function fetchFile(url: string, send: Fetch = (input, init) => fetch(input, init)): Promise<{ status: number; bytes: Uint8Array }> {
  const { response, body } = await ask(send, url, undefined);
  const bytes = body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array();
  // Not given for an answer that came compressed: Android's fetch takes it off then.
  const length = Number(response.headers.get('content-length'));
  if (response.ok && length && length !== bytes.length) throw noAnswer('the file was cut off');
  return { status: response.status, bytes };
}
