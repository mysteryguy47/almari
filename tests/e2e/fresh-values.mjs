// Fresh values for a whole e2e run, on the LOCAL Supabase only. Run it before the scenarios:
// an email can sign up only once, and sign-in links work only once, so values left from an
// earlier run make sign-up scenarios fail ("User already registered").
// usage: node tests/e2e/fresh-values.mjs
//   → new sign-up emails (papaEmail, riyaEmail, nehaEmail, q2AEmail), new one-time links
//     (q2BToken1, q2BToken2) and a new confirmed account for the h5 chain (h5Email), in .out/vars.json
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const varsPath = join(here, '.out', 'vars.json');
const vars = existsSync(varsPath) ? JSON.parse(readFileSync(varsPath, 'utf8')) : {};
if (!vars.pass) throw new Error('vars.json has no {{pass}}: set a test password there first');
const stamp = Date.now().toString(36);
for (const name of ['papa', 'riya', 'neha', 'q2A']) vars[`${name}Email`] = `${name.toLowerCase()}.${stamp}@example.test`;
writeFileSync(varsPath, JSON.stringify(vars, null, 1));
console.log(`sign-up emails: …${stamp}@example.test`);

// These refuse to run against anything but the local Supabase.
const run = (script, ...args) => execFileSync('node', [join(here, script), ...args], { stdio: 'inherit' });
run('make-link.mjs', 'q2BEmail1', 'q2BToken1');
run('make-link.mjs', 'q2BEmail2', 'q2BToken2');
run('make-user.mjs', 'h5Email');
