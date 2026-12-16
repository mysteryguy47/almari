/**
 * An empty Web Push (report H5): no payload, so nothing to encrypt and nothing about the
 * reminder leaves the database. The push service checks who sends it with VAPID (RFC 8292):
 * a short JWT signed with the app's P-256 key. WebCrypto and fetch only, so it runs in the
 * edge function (Deno) and in the tests (Node) alike.
 */
export interface VapidKeys {
  /** The public key as the browser takes it: the uncompressed point (65 bytes), base64url. */
  publicKey: string;
  /** The private scalar d, base64url (as in a JWK). */
  privateKey: string;
  /** Who to contact about these pushes: an https: or mailto: address. */
  subject: string;
}

export type PushOutcome = 'sent' | 'gone' | 'failed';

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  const plain = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(plain + '==='.slice((plain.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function vapidKey(keys: VapidKeys): Promise<CryptoKey> {
  const pub = fromB64url(keys.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY is not an uncompressed P-256 point');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), d: keys.privateKey, ext: true };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

/** The Authorization header for one push service: valid 12 hours, for that service's origin only. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, key: CryptoKey, now = Date.now()): Promise<string> {
  const text = new TextEncoder();
  const header = b64url(text.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(text.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  // WebCrypto gives ECDSA signatures as r || s (64 bytes), which is what a JWT wants.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64url(signature)}, k=${keys.publicKey}`;
}

export async function sendEmptyPush(endpoint: string, keys: VapidKeys, key: CryptoKey, send: typeof fetch = fetch): Promise<PushOutcome> {
  const res = await send(endpoint, {
    method: 'POST',
    // TTL: a phone that is off gets it within a day. Urgency high: wakes a sleeping phone.
    headers: { Authorization: await vapidAuthorization(endpoint, keys, key), TTL: '86400', Urgency: 'high' },
  });
  // 404 / 410: the browser dropped this address (notifications turned off, or the site's data cleared).
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'sent' : 'failed';
}
