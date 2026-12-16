// Makes throwaway accounts and one-time sign-in links on the LOCAL Supabase for e2e scenarios,
// and saves them as scenario values (vars.json). usage: node tests/e2e/make-accounts.mjs <prefix>
// Refuses to run against anything but 127.0.0.1 / localhost.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.E2E_OUT ?? join(here, '.out');
const prefix = process.argv[2] ?? 'q';
const raw = execSync('npx supabase status -o json', { cwd: join(here, '../..'), stdio: ['ignore', 'pipe', 'ignore'] }).toString();
const status = JSON.parse(raw.slice(raw.indexOf('{')));
const url = status.API_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error(`Not a local Supabase: ${url}`);
const secret = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
const headers = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
const stamp = Date.now().toString(36);
const pass = `Test-${stamp}-pass!`;

async function admin(path, body) {
  const r = await fetch(`${url}/auth/v1/admin/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const json = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(json)}`);
  return json;
}

const vars = (() => { try { return JSON.parse(readFileSync(join(out, 'vars.json'), 'utf8')); } catch { return {}; } })();
vars[`${prefix}Pass`] = pass;
vars[`${prefix}AEmail`] = `${prefix}-a-${stamp}@example.com`; // signs up through the app
// Someone else's accounts, one per link: Supabase keeps only the newest link of an account.
// The links are opened as /auth/confirm?token_hash=…&type=email.
for (const n of [1, 2]) {
  const other = `${prefix}-b${n}-${stamp}@example.com`;
  await admin('users', { email: other, password: pass, email_confirm: true, user_metadata: { full_name: 'Someone Else' } });
  const link = await admin('generate_link', { type: 'magiclink', email: other });
  vars[`${prefix}BEmail${n}`] = other;
  vars[`${prefix}BToken${n}`] = link.hashed_token ?? link.properties?.hashed_token;
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'vars.json'), JSON.stringify(vars, null, 1));
console.log(`saved ${prefix}Pass, ${prefix}AEmail, ${prefix}BEmail1/2, ${prefix}BToken1/2`);
