// Makes a confirmed account on the LOCAL Supabase only, for scenarios that sign in on the
// production build (port 8090), where an email link would lead back to the dev server.
// usage: node tests/e2e/make-user.mjs <varName>   → saves the email in .out/vars.json as <varName>
//        (the password is the scenario's {{pass}})
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const name = process.argv[2];
if (!name) throw new Error('usage: node tests/e2e/make-user.mjs <varName>');
const status = JSON.parse(execSync('npx supabase status -o json', { cwd: join(here, '..', '..'), stdio: ['ignore', 'pipe', 'ignore'] }).toString());
if (!/^http:\/\/(127\.0\.0\.1|localhost)/.test(status.API_URL)) throw new Error('Only for the local Supabase');
const varsPath = join(here, '.out', 'vars.json');
const vars = existsSync(varsPath) ? JSON.parse(readFileSync(varsPath, 'utf8')) : {};
const email = `${name.toLowerCase()}.${Date.now().toString(36)}@example.test`;
const key = status.SECRET_KEY ?? status.SERVICE_ROLE_KEY;
const res = await fetch(`${status.API_URL}/auth/v1/admin/users`, {
  method: 'POST',
  headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password: vars.pass, email_confirm: true }),
});
if (!res.ok) throw new Error(`Could not make the account: ${res.status} ${await res.text()}`);
vars[name] = email;
writeFileSync(varsPath, JSON.stringify(vars, null, 2));
console.log(`${name} = ${email}`);
