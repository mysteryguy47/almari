/*
 * Almari's service worker: lets the installed web app (the iPhone version)
 * open without internet.
 *
 * - Pages: network first, so an update is picked up whenever there is a
 *   connection. Offline, or when the network has not answered within
 *   NETWORK_WAIT_MS (a weak signal in a hospital basement), the saved copy of
 *   the app opens instead, and the network answer, when it comes, is saved
 *   for next time: only once every script and style it names is saved too,
 *   so the saved copy can always open offline (re-test N31). Only the app's
 *   own page is saved as the app, never another file opened in the address
 *   bar, like /robots.txt.
 * - /boot.js (not a hashed name): the saved copy at once, and a fresh copy
 *   saved in the background for next time. It is small and changes rarely,
 *   and waiting for the network here kept the whole page blank on a stalled
 *   connection (re-test N1).
 * - Built files (hashed names under /_expo/static), fonts, icons and images:
 *   cache first. Their names change with every release, so a cached copy is
 *   never stale. Only the file itself is ever kept, never a page sent in its
 *   place.
 * - The parts loaded on first use (the PDF builders and others) are fetched
 *   ahead once the app is open, so that the first PDF works without internet
 *   too, and in a page that stayed open while a new release came out (23 Dec
 *   2026).
 * - Family data never passes through here: it lives in IndexedDB on the phone.
 *
 * Bump VERSION to drop every old cache on the next visit.
 */
const VERSION = 'almari-v2';
const NETWORK_WAIT_MS = 3000;
const SHELL_FILES = ['/boot.js', '/manifest.json', '/icons/pwa-192.png', '/icons/pwa-512.png', '/icons/apple-touch-icon.png'];
const ENTRY = '/_expo/static/js/web/entry-';

/** The app's own scripts and styles that a page names. */
function assetsOf(html) {
  return [...new Set([...html.matchAll(/(?:src|href)="(\/_expo\/[^"]+)"/g)].map((m) => m[1]))];
}

/** Is this answer the app's page (and not, say, robots.txt or an error page)? */
function isAppPage(response, html) {
  return response.ok && (response.headers.get('content-type') || '').includes('text/html') && html.includes(ENTRY);
}

/**
 * Saves a page as the app, but only after everything it names is saved: a page whose scripts
 * are missing would open blank offline. Returns false (and keeps the old copy) if any is missing.
 */
async function saveShell(cache, response) {
  const html = await response.clone().text();
  if (!isAppPage(response, html)) return false;
  for (const url of assetsOf(html)) {
    const kept = await cache.match(url);
    if (kept && !isPage(kept)) continue;
    const asset = await fetch(url, { cache: 'no-cache' }).catch(() => null);
    if (!asset || !asset.ok || isPage(asset)) return false;
    await cache.put(url, asset);
  }
  await cache.put('/', response);
  await dropOldBuilds(cache, html);
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      await cache.addAll(SHELL_FILES);
      // The page and everything it names, so the very first install works offline.
      const page = await fetch('/', { cache: 'no-store' });
      if (!(await saveShell(cache, page))) throw new Error('The app could not be saved for offline use yet');
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name !== VERSION).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

/**
 * Every release has new script names, so without this the cache keeps every
 * old release (several MB each) forever, eating into the space the phone
 * gives Almari, the same space the family data lives in. Built files the
 * latest release no longer uses are removed: those named by the page, plus
 * the lazily loaded ones (like the reader for scanned papers) that the page's
 * scripts name, are kept.
 */
const BUILT = /\/_expo\/static\/[^"'\s)]+/g;

/** A page, not the file that was asked for: how some servers answer for a file that is gone. */
function isPage(response) {
  return (response.headers.get('content-type') || '').includes('text/html');
}

/** Remembers for which release the parts were all fetched, so that is looked at once per release. */
const PARTS_OF = '/almari-parts-of';

/** The parts the app loads on first use, named in its scripts. Fetched one after the other; what fails is tried again at the next start. */
async function saveParts() {
  const cache = await caches.open(VERSION);
  const page = await cache.match('/');
  if (!page) return;
  const scripts = assetsOf(await page.text()).filter((path) => path.endsWith('.js'));
  const release = scripts.join(' ');
  if ((await (await cache.match(PARTS_OF))?.text()) === release) return;
  for (const path of scripts) {
    const script = await cache.match(path);
    if (!script) return;
    for (const part of new Set((await script.text()).match(BUILT) ?? [])) {
      if (await cache.match(part)) continue;
      const response = await fetch(part);
      if (!response.ok || isPage(response)) return;
      await cache.put(part, response);
    }
  }
  await cache.put(PARTS_OF, new Response(release));
}

self.addEventListener('message', (event) => {
  if (event.data?.type === 'almari-parts') event.waitUntil(saveParts().catch(() => undefined));
});

async function dropOldBuilds(cache, html) {
  const named = new Set(html.match(BUILT) ?? []);
  if (!named.size) return;
  const built = (await cache.keys()).filter((request) => new URL(request.url).pathname.startsWith('/_expo/static/'));
  const unnamed = built.filter((request) => !named.has(new URL(request.url).pathname));
  if (!unnamed.length) return; // Same release as before: nothing to read.
  for (const path of [...named].filter((p) => p.endsWith('.js'))) {
    // Not saved yet: tidy up on a later visit rather than download it twice.
    const script = await cache.match(path);
    if (!script?.ok) return;
    for (const ref of (await script.text()).match(BUILT) ?? []) named.add(ref);
  }
  await Promise.all(unnamed.filter((request) => !named.has(new URL(request.url).pathname)).map((request) => cache.delete(request)));
}

function isStatic(url) {
  return (
    url.pathname.startsWith('/_expo/static/') ||
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/ocr/') || // the number reader, in a folder per release
    /\.(?:ttf|otf|woff2?|png|jpg|jpeg|svg|webp|ico)$/.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // A file typed in the address bar (robots.txt, security.txt, assetlinks.json): straight to the network.
  if (request.mode === 'navigate' && (url.pathname.startsWith('/.well-known/') || /\.[a-z0-9]+$/i.test(url.pathname))) return;

  if (request.mode === 'navigate') {
    // Single-page app: every page is the same shell.
    let saving = Promise.resolve();
    const fromNetwork = fetch(request).then((response) => {
      // Only the app's own page becomes the saved app, never an error page, and only with its scripts.
      if (response.ok) {
        const copy = response.clone(); // now, before the page reads the answer
        saving = caches.open(VERSION).then((cache) => saveShell(cache, copy)).catch(() => undefined);
      }
      return response;
    });
    // Keeps the worker awake until the answer is saved, even when the saved copy was shown first.
    event.waitUntil(fromNetwork.then(() => saving).catch(() => undefined));
    event.respondWith(
      (async () => {
        const saved = await caches.match('/');
        if (!saved) return fromNetwork; // First visit: only the network has the app.
        const waited = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_WAIT_MS));
        try {
          const response = await Promise.race([fromNetwork, waited]);
          // A server error is no better than no answer: the saved app opens.
          return response && response.status < 500 ? response : saved;
        } catch {
          return saved; // offline
        }
      })(),
    );
    return;
  }

  if (url.pathname === '/boot.js') {
    // The saved copy at once; a fresh one saved for next time. The network only when nothing is saved.
    const fresh = fetch(request, { cache: 'no-cache' }).then(async (response) => {
      if (response.ok) {
        const copy = response.clone();
        await (await caches.open(VERSION)).put('/boot.js', copy);
      }
      return response;
    });
    event.waitUntil(fresh.catch(() => undefined));
    event.respondWith(
      (async () => {
        const saved = await caches.match('/boot.js');
        if (saved) return saved;
        return fresh.catch(() => Response.error());
      })(),
    );
    return;
  }

  if (isStatic(url)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached && !isPage(cached)) return cached;
        let response = await fetch(request);
        // Not there: asked once more past the browser's own copy, which may be of that same answer.
        if (!response.ok || isPage(response)) response = await fetch(request.url, { cache: 'reload' });
        if (response.ok && !isPage(response)) (await caches.open(VERSION)).put(request, response.clone());
        return response;
      })(),
    );
  }
});

/*
 * Reminders (report H5). The server sends an empty push at a reminder's time: it never knows
 * what the reminder is about, so neither does this note. Almari shows what, once unlocked.
 */
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Almari', {
      body: 'Something in Almari needs you. Open Almari to see what.',
      tag: 'almari-reminder', // one note however many fall due together
      renotify: true,
      icon: '/icons/pwa-192.png',
      badge: '/icons/pwa-192.png',
      data: { url: '/reminders' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/reminders', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const tab = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (tab) {
        // Almari is open: it moves to the Reminders screen itself, so nothing typed is lost.
        tab.postMessage({ type: 'almari-open', path: new URL(url).pathname });
        await tab.focus();
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
