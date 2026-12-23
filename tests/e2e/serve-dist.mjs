// Serves a production web build (npx expo export -p web --output-dir tests/e2e/.out/dist) for e2e
// scenarios that need the service worker, which the dev server does not register.
// usage: node tests/e2e/serve-dist.mjs [port=8090]
//
// Test switches, so a scenario can make the network misbehave for pages (not scripts or images):
//   GET /__test/pages?mode=stall&ms=25000   page requests hang for ms (a weak signal)
//   GET /__test/pages?mode=error            page requests answer 500
//   GET /__test/pages?mode=normal           back to normal
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.env.E2E_DIST ?? join(here, '.out', 'dist');
const port = Number(process.argv[2] ?? 8090);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.traineddata': 'application/octet-stream', '.gz': 'application/gzip' };
let pages = { mode: 'normal', ms: 0 };

// The same headers as production (vercel.json), with the local backend in place of the real one.
const LOCAL_API = process.env.E2E_API ?? 'http://127.0.0.1:54321';
const vercel = JSON.parse(readFileSync(join(here, '..', '..', 'vercel.json'), 'utf8'));
const rules = vercel.headers.map((rule) => ({
  re: new RegExp('^' + rule.source.replace(/\(\.\*\)/g, '.*') + '$'),
  headers: rule.headers.map(({ key, value }) => [
    key.toLowerCase(),
    key === 'Content-Security-Policy'
      ? value.replace(/https:\/\/[a-z0-9]+\.supabase\.co/g, LOCAL_API).replace(/wss:\/\/[a-z0-9]+\.supabase\.co/g, LOCAL_API.replace(/^http/, 'ws')).replace(/;\s*upgrade-insecure-requests/, '')
      : key === 'Access-Control-Allow-Origin' ? `http://localhost:${port}` : value,
  ]),
}));
// Which paths open the app's page: every one but the folders of built files, where a missing file is "not found".
const appPages = vercel.rewrites.map((r) => new RegExp('^' + r.source + '$'));
const productionHeaders = (path) => Object.fromEntries(rules.filter((r) => r.re.test(path)).flatMap((r) => r.headers));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__test/pages') {
    pages = { mode: url.searchParams.get('mode') ?? 'normal', ms: Number(url.searchParams.get('ms') ?? 0) };
    res.end(JSON.stringify(pages));
    return;
  }
  const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, path);
  const isFile = existsSync(file) && statSync(file).isFile();
  if (!isFile && !appPages.some((re) => re.test(path))) {
    res.writeHead(404, { ...productionHeaders(path), 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  const isPage = !isFile || path === '/' || path.endsWith('.html');
  if (isPage) {
    file = join(root, 'index.html');
    if (pages.mode === 'stall') await sleep(pages.ms);
    if (pages.mode === 'error') {
      res.writeHead(500, { 'content-type': 'text/html' });
      res.end('<h1>Server error</h1>');
      return;
    }
  }
  const headers = { ...productionHeaders(path), 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': isPage || path === '/sw.js' ? 'no-cache' : 'public, max-age=31536000, immutable' };
  if (path === '/sw.js') headers['service-worker-allowed'] = '/';
  res.writeHead(200, headers);
  res.end(readFileSync(file));
}).listen(port, () => console.log(`serving ${root} on http://localhost:${port}`));
