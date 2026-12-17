// After `expo export -p web`: names the first screen's fonts in the page, so the browser fetches
// them alongside the app's script instead of only once the script has run (re-test N30).
// Fails the build if a font is missing or is not the very file the app asks for.
// The service worker is unaffected: it saves only the /_expo/ files a page names, and fonts
// when they are first used.
// usage: node scripts/web-preload.mjs [dist=dist]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const dist = process.argv[2] ?? 'dist';
// The faces src/lib/app-fonts.web.ts waits for before the first screen is drawn.
const FIRST_SCREEN = ['AnekLatin_400Regular', 'AnekLatin_500Medium', 'AnekLatin_600SemiBold', 'AnekLatin_700Bold', 'Eczar_600SemiBold.latin', 'Eczar_700Bold.latin'];
const MARK = '<!-- first screen fonts -->';

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const pagePath = join(dist, 'index.html');
const page = readFileSync(pagePath, 'utf8');
if (page.includes(MARK)) {
  console.log('web-preload: fonts already named in the page');
  process.exit(0);
}
const entryUrl = page.match(/<script src="(\/_expo\/static\/js\/web\/entry-[0-9a-f]+\.js)" defer><\/script>/)?.[1];
if (!entryUrl) throw new Error('web-preload: no entry script in index.html');
const entry = readFileSync(join(dist, entryUrl), 'utf8');
const files = walk(join(dist, 'assets'));

const links = FIRST_SCREEN.map((name) => {
  const pattern = new RegExp(`${escape(sep)}${escape(name)}\\.[0-9a-f]{32}\\.woff2$`);
  const found = files.filter((file) => pattern.test(file));
  if (found.length !== 1) throw new Error(`web-preload: expected one ${name} font, found ${found.length}`);
  const url = '/' + relative(dist, found[0]).split(sep).join('/');
  // The app's script asks for exactly this address; anything else would be downloaded twice.
  if (!entry.includes(JSON.stringify(url))) throw new Error(`web-preload: the app does not ask for ${url}`);
  return `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin />`;
});

const script = `<script src="${entryUrl}" defer></script>`;
writeFileSync(pagePath, page.replace(script, `${MARK}\n${links.join('\n')}\n${script}`));
console.log(`web-preload: ${links.length} fonts named in ${pagePath}`);
