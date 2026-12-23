/*
 * Runs before the app (loaded from index.html): offline support and updates for the installed web app.
 * A file of its own, not inline, so the Content-Security-Policy can refuse every inline script.
 */
// Offline support for the installed web app. Skipped on the development
// server (port 8081) so stale development code is never cached.
if ('serviceWorker' in navigator && location.port !== '8081') {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function (error) {
      console.warn('Offline support is unavailable', error);
    });
    // The parts used later (making a PDF), fetched ahead when the app has settled. Not on a metered "data saver" connection.
    if (navigator.connection && navigator.connection.saveData) return;
    navigator.serviceWorker.ready.then(function (registration) {
      setTimeout(function () {
        if (registration.active) registration.active.postMessage({ type: 'almari-parts' });
      }, 5000);
    });
  });
}

// Updates for the installed app. A phone keeps it open in the background
// for days, so reopening it only resumes the old release. When it comes
// back after a minute or more (the vault locks then anyway), it looks for
// a newer release and reloads into it, unless a box on screen has text in
// it that could be lost; then it tries again the next time.
(function () {
  if (location.port === '8081') return;
  var ENTRY = /\/_expo\/static\/js\/web\/entry-[^"']+\.js/;
  var AWAY_MS = 60 * 1000;
  var hiddenAt = 0;

  function current() {
    var script = document.querySelector('script[src*="/_expo/static/js/web/entry-"]');
    var match = script && script.getAttribute('src').match(ENTRY);
    return match && match[0];
  }

  function typing() {
    var boxes = document.querySelectorAll('input, textarea');
    for (var i = 0; i < boxes.length; i++) if (boxes[i].value) return true;
    return false;
  }

  function check() {
    var now = current();
    if (!now) return;
    fetch('/', { cache: 'no-store' })
      .then(function (response) { return response.ok ? response.text() : ''; })
      .then(function (html) {
        var match = html.match(ENTRY);
        var latest = match && match[0];
        if (!latest || latest === now || typing()) return;
        // Never loop on one release if the page somehow comes back old.
        try {
          if (sessionStorage.getItem('almari-reloaded-for') === latest) return;
          sessionStorage.setItem('almari-reloaded-for', latest);
        } catch (e) {}
        location.reload();
      })
      .catch(function () {});
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) check();
  });

  // The app's main script, when it does not come: the connection dropped, or the page came from a new
  // release a moment before its script did. The opening picture then stayed for ever, without a word
  // (found 23 Dec 2026). It is asked for again, past the browser's own copy, where that moment's "not
  // found" may be kept for a year. If that fails too, the release already saved in this browser opens
  // (sw.js keeps it until the new one is all here), and otherwise the page says so and goes on trying.
  var boot = document.getElementById('boot');
  var script = document.querySelector('script[src*="/_expo/static/js/web/entry-"]');
  if (!boot || !script) return;
  var wanted = script.getAttribute('src');
  var WAIT_SECONDS = [1, 3, 6, 10, 15]; // after each failure; the last one from then on
  var SLOW_MS = 20 * 1000;
  var failures = 0;
  var waiting = 0;

  var note = document.createElement('p');
  note.setAttribute('role', 'status');
  // Styled here, as the saved page of an earlier release may be the one that is open.
  note.style.cssText = 'position:absolute;left:24px;right:24px;top:calc(50% + 84px);margin:0;text-align:center;color:#d8cfbd;font:400 14px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif';
  boot.appendChild(note);
  function say(words) { note.textContent = words; }

  function run(path) {
    say('');
    if (script.parentNode) script.parentNode.removeChild(script);
    script = document.createElement('script');
    script.onerror = failed;
    script.src = path;
    document.body.appendChild(script);
  }

  function again() {
    waiting = 0;
    fetch(wanted, { cache: 'reload' })
      .then(function (response) {
        if (!response.ok || !/javascript/.test(response.headers.get('content-type') || '')) throw new Error('Not there');
        return response.blob(); // to its end: a download cut halfway fails here
      })
      .then(function () { run(wanted); }, failed);
  }

  /** The main script of the release saved in this browser, if it is another one and really there. */
  function savedRelease() {
    if (!window.caches) return Promise.resolve(null);
    return caches.match('/')
      .then(function (page) { return page ? page.text() : ''; })
      .then(function (html) {
        var match = html.match(ENTRY);
        if (!match || match[0] === wanted) return null;
        return caches.match(match[0]).then(function (hit) { return hit ? match[0] : null; });
      })
      .catch(function () { return null; });
  }

  function later() {
    check(); // Another release may be out by now, with another script: then the page reloads into it.
    if (navigator.onLine === false) say('No internet. Almari opens when it is back.');
    else if (failures > 1) say('Almari is not loading. Check the internet. It keeps trying by itself.');
    waiting = setTimeout(again, 1000 * WAIT_SECONDS[Math.min(failures, WAIT_SECONDS.length) - 1]);
  }

  function failed() {
    failures += 1;
    if (failures !== 2) return later();
    savedRelease().then(function (path) {
      if (path) run(path);
      else later();
    });
  }

  script.addEventListener('error', failed);
  window.addEventListener('online', function () {
    if (!waiting) return;
    clearTimeout(waiting);
    again();
  });
  window.addEventListener('error', function (event) {
    if (/SyntaxError/.test(event.message || '') && ENTRY.test(event.filename || '')) say('This browser is too old for Almari. Update it, or open this page in another one.');
  });
  setTimeout(function () {
    if (!failures && !note.textContent) say('This takes longer than usual. If it goes on, reload the page.');
  }, SLOW_MS);
})();
