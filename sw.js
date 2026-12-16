// Offline cache for the app shell. Bump VERSION whenever any cached file changes.
var VERSION = 'scorebook-v121';
var FILES = [
  './', './index.html', './css/app.css', './js/core.js', './js/db.js', './js/report.js', './js/stats.js', './js/sample.js', './js/schedule.js',
  './js/firebase-config.js', './js/cloud.js', './js/app.js', './js/teams.js', './js/logos.js',
  './lax.html', './css/lax.css', './js/lax-core.js', './js/lax-stats.js', './js/lax-report.js', './js/lax-app.js',
  './vendor/firebase/firebase-app-compat.js', './vendor/firebase/firebase-auth-compat.js', './vendor/firebase/firebase-firestore-compat.js',
  './manifest.webmanifest', './icons/tiger.png', './icons/tiger-head-white.png', './icons/favicon-64.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  // Opponent logos
  './icons/opp/berkeleycarroll.png', './icons/opp/collegiate.png', './icons/opp/dwight.png', './icons/opp/fieldston.png', './icons/opp/friendsseminary.png', './icons/opp/gracechurch.png', './icons/opp/hackley.png', './icons/opp/horacemann.png', './icons/opp/hunter.png', './icons/opp/packer.png', './icons/opp/polyprep.png', './icons/opp/riverdale.png', './icons/opp/ryecountryday.png', './icons/opp/trevorday.png', './icons/opp/trinity.png'
];

// A response that came through a redirect (Cloudflare Pages sends lax.html to /lax and index.html to /) can't be
// used for opening a page: Safari refuses it ("Response served by service worker has redirections"). Store and
// serve a plain copy instead.
function clean(res) {
  if (!res || !res.redirected) return Promise.resolve(res);
  return res.blob().then(function (body) { return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }); });
}

// cache: 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep files for 10 minutes),
// so a new version never stores the previous version's files.
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return Promise.all(FILES.map(function (f) {
      var req = new Request(f, { cache: 'reload' });
      return fetch(req).then(function (res) {
        if (!res.ok) throw new Error('Could not cache ' + f + ' (' + res.status + ')');
        return clean(res).then(function (r) { return c.put(f, r); });
      });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

// Lets the page show which version it's running.
self.addEventListener('message', function (e) {
  if (e.data === 'version' && e.ports && e.ports[0]) e.ports[0].postMessage(VERSION);
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches['delete'](k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Cache first for same-origin GETs; everything else (e.g. publishing) goes to the network.
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return clean(hit);
    return req.mode === 'navigate' ? fetch(req).then(clean) : fetch(req);
  }));
});

// Notifications (sent by the publishing worker when a game's stats are released): show it, and open the app there.
self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Scorebook', {
    body: d.body || 'New game stats are available.', icon: 'icons/icon-192.png', badge: 'icons/favicon-64.png',
    tag: d.tag || undefined, data: { url: d.url || './' }
  }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (new URL(list[i].url).origin === self.location.origin && 'focus' in list[i]) {
        return list[i].focus().then(function (c) { return c && 'navigate' in c ? c.navigate(url) : c; })['catch'](function () {});
      }
    }
    return self.clients.openWindow ? self.clients.openWindow(url) : null;
  }));
});
