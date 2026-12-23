// Drives the web app in headless Chrome at phone size, step by step.
// usage: node tests/e2e/run.mjs <scenario.json>
// Output (screenshots, downloads, browser profiles, shared values) goes to tests/e2e/.out (git-ignored).
//
// Steps: tab, closeTab, go, reload, goUrl, wait, dialogs ("cancel" or "accept"), expectDialog, grant, push, offline, installable, setVar, mailLink, tap, text, type, eval, save,
// slide, file, expect, expectNot, waitFor, expectFile, shot, mailCode (a 6 to 10 digit code from an email), key ("Tab", "ArrowDown"… pressed for real, times), ua ("iphone" or ""),
// confirmWords (taps "I have written them down" and types back the two recovery words asked for).
// "{{name}}" in a step is replaced by a
// saved value (vars.json), so scenarios can hand invite links and kit words to each other.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.E2E_OUT ?? join(here, '.out');
const scenarioPath = resolve(process.argv[2]);
const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'));
const base = scenario.base ?? process.env.E2E_BASE ?? 'http://localhost:8081';
try {
  await fetch(base);
} catch {
  console.log(`SERVER DOWN: ${base} is not answering. Start it first.`);
  process.exit(2);
}
const profile = join(out, 'profiles', scenario.profile ?? 'default');
if (scenario.fresh) rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
mkdirSync(join(out, 'shots'), { recursive: true });
const assetPath = (p) => {
  const full = isAbsolute(p) ? p : existsSync(join(here, p)) ? join(here, p) : join(out, p);
  if (!full.includes('*')) return full;
  // "downloads/x/almari-backup-*.almari": the newest file that matches.
  const dir = dirname(full);
  const re = new RegExp('^' + full.slice(dir.length + 1).split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  const hits = existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).map((f) => join(dir, f)) : [];
  return hits.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? full;
};

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
// Chrome picks a free port itself and writes it in the profile. A port picked at random here was once
// taken by another run's browser, and the two runs drove the same page (23 Dec 2026).
const portFile = join(profile, 'DevToolsActivePort');
rmSync(portFile, { force: true });
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
// Cut off by a time limit or stopped: the browser goes too.
for (const signal of ['SIGALRM', 'SIGTERM', 'SIGINT']) process.on(signal, () => { chrome.kill(); process.exit(signal === 'SIGALRM' ? 142 : 143); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let port;
let target;
for (let i = 0; i < 75 && !target; i++) {
  await sleep(200);
  try {
    port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
  } catch {}
}
let id = 0;
const pending = new Map();
const errors = [];
const choosers = [];
// Dialogs the page opened (and the runner answered), oldest first: "expectDialog" checks for one.
const dialogs = [];
let acceptDialogs = true; // ["dialogs", "cancel"]: the person presses Cancel from now on
// Every tab of the browser has its own connection; steps act on the current one ("tab" switches).
const tabs = new Map();
const tabIds = new Map();
let ws;
async function connect(name, t) {
  const socket = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));
  socket.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    // "Leave site?" from a form with unsaved changes (re-test N27): a step that goes elsewhere means
    // it. Any other dialog would hold the page too: accepted, and noted in the log.
    if (msg.method === 'Page.javascriptDialogOpening') {
      console.log(`   (dialog ${acceptDialogs ? 'accepted' : 'cancelled'}: ${msg.params.type}${msg.params.message ? ` "${msg.params.message}"` : ''})`);
      dialogs.push(msg.params.type);
      socket.send(JSON.stringify({ id: ++id, method: 'Page.handleJavaScriptDialog', params: { accept: acceptDialogs } }));
    }
    if (socket !== ws) return;
    if (msg.method === 'Page.fileChooserOpened') choosers.shift()?.(msg.params);
    if (msg.method === 'ServiceWorker.workerRegistrationUpdated') for (const r of msg.params.registrations) if (!r.isDeleted) swRegistrations.set(r.scopeURL, r.registrationId);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description?.split('\n')[0] ?? 'exception');
    if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'warning')) errors.push('console.' + msg.params.type + ': ' + JSON.stringify(msg.params.args.map((a) => a.value ?? a.description)).slice(0, 300));
  });
  tabs.set(name, socket);
  ws = socket;
}
await connect('A', target);
const swRegistrations = new Map();
const send = (method, params = {}) => new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.result?.exceptionDetails) return 'EVAL ERROR ' + JSON.stringify(r.result.exceptionDetails).slice(0, 200);
  return r.result?.result?.value;
};

const HELPERS = `
window.__q = (t) => document.querySelector('[data-testid="' + t + '"]');
window.__tap = (t) => { const el = __q(t); if (!el) return 'MISSING ' + t; el.click(); return 'ok'; };
window.__text = (text) => { const all = [...document.querySelectorAll('[role="button"],[role="tab"],[role="checkbox"],[role="radio"],[role="link"],a,[tabindex]')]; const el = all.reverse().find(e => e.textContent.trim() === text || e.getAttribute('aria-label') === text); if (!el) return 'MISSING text ' + text; el.click(); return 'ok'; };
window.__type = (t, v) => { let el = __q(t); if (!el) return 'MISSING ' + t; if (!/INPUT|TEXTAREA/.test(el.tagName)) el = el.querySelector('input,textarea'); if (!el) return 'MISSING input in ' + t; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; };
window.__has = (s) => document.body.innerText.toLowerCase().includes(s.toLowerCase());
`;

async function setUpTab() {
await send('Runtime.enable');
await send('Page.enable');
await send('DOM.enable');
await send('Page.setInterceptFileChooserDialog', { enabled: true });
await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
if (scenario.noWebShare) {
  // Like a browser without the Web Share API: the app must fall back to a download.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(Navigator.prototype,'share',{value:undefined,configurable:true});Object.defineProperty(Navigator.prototype,'canShare',{value:undefined,configurable:true});" });
}
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
await setDark(!!scenario.dark);
// Every Content-Security-Policy refusal is collected, so a step can check there were none.
await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.effectiveDirective + ' ' + (e.blockedURI || 'inline') + ' ' + (e.sourceFile || '') + ':' + e.lineNumber));" });
if (scenario.clipboard) {
  // Lets the page read the clipboard back, and keeps it "focused" as a person looking at it would.
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: new URL(base).origin });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
}
}
const W = scenario.width ?? 390;
const H = scenario.height ?? 844;
const setDark = (dark) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
const downloadDir = join(out, 'downloads', scenario.profile ?? 'default');
rmSync(downloadDir, { recursive: true, force: true });
mkdirSync(downloadDir, { recursive: true });
await setUpTab();

const varsFile = join(out, 'vars.json');
let vars = {};
try { vars = JSON.parse(readFileSync(varsFile, 'utf8')); } catch {}
const saveVars = () => writeFileSync(varsFile, JSON.stringify(vars, null, 1));
const fill = (v) => (typeof v === 'string' ? v.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? `{{${k}}}`)) : v);
const MAILPIT = process.env.MAILPIT ?? 'http://127.0.0.1:54324';

/** The newest unseen email to an address, as the link inside it (confirm or reset). */
async function mailLink(address, timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  vars.mailSeen ??= [];
  while (Date.now() < until) {
    const r = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json();
    const fresh = (r.messages ?? []).find((m) => !vars.mailSeen.includes(m.ID));
    if (fresh) {
      vars.mailSeen.push(fresh.ID);
      saveVars();
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json();
      const html = (msg.HTML || msg.Text || '').replace(/&amp;/g, '&');
      const link = html.match(/https?:\/\/[^"'\s<>]+\/auth\/v1\/verify[^"'\s<>]*/)?.[0] ?? html.match(/https?:\/\/localhost:8081[^"'\s<>]+/)?.[0];
      const code = (msg.Text || html.replace(/<[^>]+>/g, ' ')).match(/\b(\d{6,10})\b/)?.[1];
      return { subject: fresh.Subject, link, code };
    }
    await sleep(1000);
  }
  return null;
}

let failures = 0;
for (const rawStep of scenario.steps) {
  const [kind, rawArg, rawArg2] = Array.isArray(rawStep) ? rawStep : [rawStep];
  const arg = fill(rawArg);
  const arg2 = fill(rawArg2);
  let result = '';
  if (kind === 'go') { await send('Page.navigate', { url: `${base}${arg}` }); await sleep(arg2 ?? 2500); }
  else if (kind === 'reload') { await send('Page.reload', { ignoreCache: false }); await sleep(arg ?? 3000); }
  else if (kind === 'goUrl') { await send('Page.navigate', { url: arg }); await sleep(arg2 ?? 3500); result = String(arg).slice(0, 80); }
  else if (kind === 'offline') { await send('Network.enable'); await send('Network.emulateNetworkConditions', { offline: !!arg, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); result = arg ? 'now offline' : 'back online'; }
  // ['cpu', 6]: a phone six times slower than this computer; ['cpu', 1] ends it.
  else if (kind === 'cpu') { await send('Emulation.setCPUThrottlingRate', { rate: Number(arg) || 1 }); result = `${arg}x slower`; }
  else if (kind === 'installable') {
    const m = await send('Page.getAppManifest');
    const inst = await send('Page.getInstallabilityErrors');
    const errs = (inst.result?.installabilityErrors ?? []).map((e) => e.errorId);
    result = `manifest errors: ${JSON.stringify(m.result?.errors ?? [])}; installability errors: ${JSON.stringify(errs)}`;
    if ((m.result?.errors ?? []).length || errs.length) result = 'EXPECTED installable but ' + result;
  }
  else if (kind === 'push') {
    // Delivers a push to the page's service worker the way the browser's push service would (arg: the data, '' for none).
    await send('ServiceWorker.enable');
    await sleep(500);
    const id = swRegistrations.get(base + '/');
    if (!id) result = 'EXPECTED a service worker registration for ' + base + '/';
    else {
      const r = await send('ServiceWorker.deliverPushMessage', { origin: base, registrationId: id, data: arg ?? '' });
      result = r.error ? 'EXPECTED push delivered: ' + JSON.stringify(r.error) : 'push delivered';
    }
  }
  else if (kind === 'grant') {
    // Answers a browser permission prompt ahead of time, as a person tapping Allow would (e.g. "notifications").
    // "reset" puts every permission back to asking, as on a first visit.
    const r = arg === 'reset' ? await send('Browser.resetPermissions') : await send('Browser.grantPermissions', { origin: base, permissions: [arg] });
    result = r.error ? 'EXPECTED permission change: ' + JSON.stringify(r.error) : arg === 'reset' ? 'permissions reset' : `granted ${arg}`;
  }
  else if (kind === 'wait') await sleep(arg);
  else if (kind === 'dialogs') { acceptDialogs = arg !== 'cancel'; result = `dialogs: ${acceptDialogs ? 'accepted' : 'cancelled'} from now on`; }
  else if (kind === 'expectDialog') {
    // ["expectDialog", "beforeunload"]: the page asked before going (and the runner said yes).
    const i = dialogs.indexOf(arg);
    result = i >= 0 ? (dialogs.splice(i, 1), `ok: the browser asked first (${arg})`) : `EXPECTED a ${arg} dialog, had ${JSON.stringify(dialogs)}`;
  }
  else if (kind === 'key') {
    // A real key press through Chrome's input, so :focus-visible and the page's key handlers see a keyboard.
    const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, PageUp: 33, PageDown: 34, Home: 36, End: 35 };
    for (let n = 0; n < (arg2 ?? 1); n++) {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, key: arg, code: arg, windowsVirtualKeyCode: codes[arg], nativeVirtualKeyCode: codes[arg] });
      }
      await sleep(60);
    }
    result = `pressed ${arg}${arg2 ? ` ×${arg2}` : ''}`;
  }
  else if (kind === 'closeTab') {
    // ["closeTab", "B"] closes tab B, like the person closing it; steps go on in the newest tab left.
    await fetch(`http://127.0.0.1:${port}/json/close/${tabIds.get(arg)}`);
    tabs.get(arg)?.close();
    tabs.delete(arg);
    ws = [...tabs.values()].pop();
    result = `closed tab ${arg}`;
  }
  else if (kind === 'tab') {
    // ["tab", "B"] switches to tab B, opening it first (same browser profile) if it is new.
    if (tabs.has(arg)) { ws = tabs.get(arg); await send('Page.bringToFront'); result = `on tab ${arg}`; }
    else {
      const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
      tabIds.set(arg, t.id);
      await connect(arg, t);
      await setUpTab();
      result = `opened tab ${arg}`;
    }
  }
  else if (kind === 'dark') await setDark(arg);
  // An iPhone's user agent ("iphone") or the default again (""); takes effect from the next page load.
  else if (kind === 'ua') await send('Emulation.setUserAgentOverride', { userAgent: arg === 'iphone' ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' : '' });
  else if (kind === 'setVar') { vars[arg] = arg2; saveVars(); result = `${arg} = ${String(arg2).slice(0, 60)}`; }
  else if (kind === 'mailCode') {
    // The code (6 to 10 digits) in the newest unread email to arg, saved as {{arg2}}.
    const mail = await mailLink(arg);
    if (!mail?.code) result = `EXPECTED an email with a code to ${arg}`;
    else { vars[arg2] = mail.code; saveVars(); result = `${mail.subject}: code saved as ${arg2}`; }
  }
  else if (kind === 'mailLink') {
    const mail = await mailLink(arg);
    if (!mail?.link) result = `EXPECTED an email with a link to ${arg}`;
    else { await send('Page.navigate', { url: mail.link }); await sleep(arg2 ?? 5000); result = `${mail.subject}: opened`; }
  }
  else {
    await evaluate(HELPERS);
    if (kind === 'confirmWords') {
      // "I have written them down", then the two words asked back, as a person reads them off the paper (re-test N24).
      const words = await evaluate(`[...Array(12)].map((_, i) => __q('recovery-word-' + (i + 1))?.textContent ?? '')`);
      if (!Array.isArray(words) || words.some((w) => !w)) result = 'MISSING the 12 words';
      else {
        await evaluate(`__tap('recovery-saved')`);
        await sleep(500);
        const asked = await evaluate(`[...document.querySelectorAll('[data-testid^="recovery-check-"]')].map((el) => el.getAttribute('data-testid')).filter((id) => /^recovery-check-\\d+$/.test(id))`);
        if (!Array.isArray(asked) || asked.length !== 2) result = 'EXPECTED two words asked back, found ' + JSON.stringify(asked);
        else {
          for (const id of asked) await evaluate(`__type(${JSON.stringify(id)}, ${JSON.stringify(words[Number(id.split('-').pop()) - 1])})`);
          // A person takes seconds to type two words. "Check" takes the place of "I have written them
          // down", and a button ignores a second tap within 800 ms (REPEAT_TAP_MS), so a tap sooner
          // than any person could would be taken for a double tap and dropped.
          await sleep(1000);
          result = await evaluate(`__tap('recovery-check')`);
        }
      }
    }
    else if (kind === 'tap') result = await evaluate(`__tap(${JSON.stringify(arg)})`);
    else if (kind === 'text') result = await evaluate(`__text(${JSON.stringify(arg)})`);
    else if (kind === 'type') result = await evaluate(`__type(${JSON.stringify(arg)}, ${JSON.stringify(arg2)})`);
    else if (kind === 'eval') result = await evaluate(arg);
    else if (kind === 'save') {
      const value = await evaluate(arg2);
      if (value === undefined || value === null || value === '' || String(value).startsWith('EVAL ERROR')) result = `EXPECTED a value for ${arg}: ${value}`;
      else { vars[arg] = value; saveVars(); result = `${arg} = ${String(value).slice(0, 70)}`; }
    }
    else if (kind === 'slide') {
      // Drags a slide-to-confirm all the way, like a finger.
      const box = await evaluate(`(() => { const el = __q(${JSON.stringify(arg)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`);
      if (!box) result = 'MISSING ' + arg;
      else {
        const startX = box.x + 28;
        const endX = box.x + box.w - 6;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX, y: box.y });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: box.y, button: 'left', clickCount: 1 });
        for (let i = 1; i <= 20; i++) {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX + ((endX - startX) * i) / 20, y: box.y, button: 'left', buttons: 1 });
          await sleep(25);
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y: box.y, button: 'left', clickCount: 1 });
        result = 'ok';
      }
    }
    else if (kind === 'scroll') {
      // Scrolls an element (a wheel) by a number of pixels, like a finger or mouse wheel.
      const box = await evaluate(`(() => { const el = __q(${JSON.stringify(arg)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!box) result = 'MISSING ' + arg;
      else { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: Number(arg2) }); await sleep(900); result = 'ok'; }
    }
    else if (kind === 'file') {
      const opened = new Promise((r) => choosers.push(r));
      result = await evaluate(`__tap(${JSON.stringify(arg)})`);
      const ev = await Promise.race([opened, sleep(6000).then(() => null)]);
      if (!ev) result = 'MISSING file chooser';
      else {
        const files = String(arg2).split(',').map((f) => assetPath(f.trim()));
        const r = await send('DOM.setFileInputFiles', { files, backendNodeId: ev.backendNodeId });
        result = r.error ? 'EVAL ERROR ' + JSON.stringify(r.error) : 'ok';
      }
      await sleep(1200);
    }
    else if (kind === 'expect') result = (await evaluate(`__has(${JSON.stringify(arg)})`)) ? 'ok' : `EXPECTED TEXT NOT FOUND: ${arg}`;
    else if (kind === 'waitFor') {
      const until = Date.now() + (arg2 ?? 30000);
      result = `EXPECTED TEXT NOT FOUND (waited): ${arg}`;
      while (Date.now() < until) {
        await evaluate(HELPERS);
        if (await evaluate(`__has(${JSON.stringify(arg)})`)) { result = 'ok'; break; }
        await sleep(1000);
      }
    }
    else if (kind === 'expectFile') {
      await sleep(1500);
      const files = readdirSync(downloadDir).filter((f) => !f.endsWith('.crdownload'));
      const hit = files.find((f) => f.includes(arg));
      result = hit ? `ok ${hit} ${statSync(join(downloadDir, hit)).size} bytes` : `EXPECTED FILE NOT FOUND: ${arg} (have: ${files.join(', ')})`;
    }
    else if (kind === 'expectNot') result = (await evaluate(`__has(${JSON.stringify(arg)})`)) ? `UNEXPECTED TEXT FOUND: ${arg}` : 'ok';
    else if (kind === 'shot') {
      if (arg2 === 'full') {
        const h = await evaluate('Math.max(...[...document.querySelectorAll("div")].map(d => d.scrollHeight))');
        await send('Emulation.setDeviceMetricsOverride', { width: W, height: Math.min(5000, h || H), deviceScaleFactor: 2, mobile: true });
        await sleep(700);
      }
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, 'shots', `${arg}.png`), Buffer.from(shot.result.data, 'base64'));
      if (arg2 === 'full') await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
      result = `shots/${arg}.png`;
    }
    await sleep(kind === 'shot' || kind === 'expect' || kind === 'expectNot' ? 100 : 700);
  }
  const bad = typeof result === 'string' && /MISSING|EXPECTED|UNEXPECTED|EVAL ERROR/.test(result);
  if (bad) failures++;
  console.log(`${bad ? 'FAIL' : '    '} ${kind} ${arg ?? ''} ${arg2 && kind !== 'shot' ? JSON.stringify(arg2) : ''} -> ${typeof result === 'string' ? result : JSON.stringify(result)}`);
  if (bad && kind === 'expect') console.log('      page text: ' + JSON.stringify(String(await evaluate('document.body.innerText')).slice(0, 400)));
}
if (errors.length) console.log('PAGE ERRORS:\n  ' + [...new Set(errors)].join('\n  '));
console.log(failures ? `${failures} step(s) failed` : 'all steps passed');
tabs.forEach((t) => t.close());
chrome.kill();
