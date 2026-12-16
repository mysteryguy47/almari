// Makes a one-time sign-up link for a new account on the LOCAL Supabase only, without opening it:
// for scenarios that test what a link for someone else does (report H10).
// usage: node tests/e2e/make-link.mjs <emailVar> <tokenVar>
//   → a fresh email in .out/vars.json as <emailVar>, the link's token_hash as <tokenVar>
//     (open it as /auth/confirm?token_hash={{tokenVar}}&type=email)
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [emailVar, tokenVar] = process.argv.slice(2);
if (!emailVar || !tokenVar) throw new Error('usage: node tests/e2e/make-link.mjs <emailVar> <tokenVar>');
const status = JSON.parse(execSync('npx supabase status -o json', { cwd: join(here, '..', '..'), stdio: ['ignore', 'pipe', 'ignore'] }).toString());
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(status.API_URL)) throw new Error('Only for the local Supabase');
const varsPath = join(here, '.out', 'vars.json');
const vars = existsSync(varsPath) ? JSON.parse(readFileSync(varsPath, 'utf8')) : {};
const email = `${emailVar.toLowerCase()}.${Date.now().toString(36)}@example.test`;
const key = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
const res = await fetch(`${status.API_URL}/auth/v1/admin/generate_link`, {
  method: 'POST',
  headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ type: 'signup', email, password: vars.pass }),
});
if (!res.ok) throw new Error(`Could not make the link: ${res.status} ${await res.text()}`);
const body = await res.json();
const token = body.hashed_token ?? body.properties?.hashed_token;
if (!token) throw new Error('The answer had no token');
vars[emailVar] = email;
vars[tokenVar] = token;
writeFileSync(varsPath, JSON.stringify(vars, null, 2));
console.log(`${emailVar} = ${email}, ${tokenVar} saved`);
