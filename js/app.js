/*
 * Scorebook app: routing, screens and input handling.
 * Rendering is plain innerHTML per screen with one delegated click handler;
 * elements opt in with data-a="action" and data-x="argument". ES5.
 */
(function () {
  'use strict';
  var C = window.SBCore, DB = window.SBDB, R = window.SBReport, esc = R.esc;
  // The logo as a data URL too, so saved and published reports carry it inside the file.
  var LOGO = 'icons/tiger.png', tigerData = '';
  (function () { var st = document.createElement('style'); st.textContent = R.CSS; document.head.appendChild(st); })();
  try {
    fetch(LOGO).then(function (r) { return r.blob(); }).then(function (b) {
      var fr = new FileReader(); fr.onload = function () { tigerData = String(fr.result); }; fr.readAsDataURL(b);
    })['catch'](function () {});
  } catch (e) {}
  var app = document.getElementById('app');

  var meta = null;     // team, seasons, players, opponents, settings
  var games = [];      // all games, events embedded
  var route = { name: 'home', id: null };
  // Transient live-screen state (not persisted).
  var ui = { side: 'us', sel: null, oppSel: null, prompt: null, drawer: null, msg: null, kp: '', armed: null, subIn: null };
  var toastTimer = null, msgTimer = null;

  // ---------- helpers ----------
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  function randomId(n) {
    var chars = 'abcdefghijkmnpqrstuvwxyz23456789', out = '', bytes = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    for (var i = 0; i < n; i++) out += chars.charAt(bytes[i] % chars.length);
    return out;
  }

  function today() {
    var d = new Date(), m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  function seasonName(d) {
    d = d || new Date();
    var y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
    return y + '–' + String(y + 1).slice(2);
  }

  function find(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function gameById(id) { return find(games, id); }
  function player(id) { return find(meta.players, id); }

  function seasonPlayers() {
    return meta.players.filter(function (p) { return p.seasonId === meta.currentSeasonId; }).sort(R.byJersey);
  }

  // A game's stats are released to player accounts by the full-access account (meta.released[gameId] = { at }).
  // Players still see every game's score, result and the team record; an unreleased game just can't be opened,
  // and its player stats stay out of everything a player sees (stats, player pages, leaders, scouting, search).
  function isReleased(g) { return !!(g && meta.released && meta.released[g.id]); }
  function releasedOnly(list) { return playerAcct ? list.filter(isReleased) : list; }
  // A player can't open this game yet.
  function locked(g) { return playerAcct && !isReleased(g); }
  function seasonGames() {
    return games.filter(function (g) { return g.seasonId === meta.currentSeasonId; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created || 0) - (a.created || 0); });
  }

  // Finished games that count for the season: scrimmages are left out of the record and stats.
  function seasonFinals() {
    return seasonGames().filter(function (g) { return g.status === 'final' && g.type !== 'scrimmage'; });
  }

  function shortName(p) {
    if (!p) return '';
    return ((p.first || '') + (p.last ? ' ' + p.last.charAt(0) + '.' : '')).trim();
  }

  // Jersey number, or the player's initials while they don't have one yet (jerseys not handed out).
  function jerseyOf(p) {
    if (!p) return '?';
    if (p.num) return p.num;
    return ((p.first || '').charAt(0) + (p.last || '').charAt(0)).toUpperCase() || '–';
  }
  // "#12 Sam K.", or just "Sam K." with no number yet.
  function pTag(p) { return p ? (p.num ? '#' + p.num + ' ' : '') + shortName(p) : ''; }
  // Stats can label players by jersey number (the default) or initials; remembered on this device.
  function statIds() { try { return localStorage.getItem('sb-stat-ids') === 'init' ? 'init' : 'num'; } catch (e) { return 'num'; } }
  function initialsOf(p) { return p ? ((p.first || '').charAt(0) + (p.last || '').charAt(0)).toUpperCase() || jerseyOf(p) : '?'; }
  function statJersey(p) { return statIds() === 'init' ? initialsOf(p) : jerseyOf(p); }

  // Test mode: try anything without keeping it. Changes live only in memory (nothing is saved on
  // the tablet or synced, and changes from other tablets are ignored), so a reload brings back the
  // real data. Deliberately not remembered across reloads.
  var testMode = false, voPreview = false;

  // Every save goes to the tablet first, then to the cloud when sync is on. The updated time
  // decides which copy wins when two tablets have changed the same thing.
  // ---------- Opponent logos (js/logos.js, shared with lacrosse) ----------
  var L = window.SBLogos, oppLogo = L.oppLogo, oppInitials = L.oppInitials, oppBadge = L.oppBadge, logoData = L.logoData;

  // ---------- One scorer per live game ----------
  // The tablet that opens a live game becomes its scorer (game.scorer). Other signed-in devices see it
  // live but view-only, with Take over scoring. Leaving the game frees it; a claim goes stale after
  // 3 minutes without activity (e.g. the tablet went to sleep), so another device can pick it up.
  var DEVICE_ID = (function () {
    try { var d = localStorage.getItem('sb-device-id'); if (!d) { d = uid() + randomId(4); localStorage.setItem('sb-device-id', d); } return d; }
    catch (e) { return 'dev-' + uid(); }
  })();
  function guessDeviceName() {
    var ua = navigator.userAgent || '';
    if (/Silk|KF[A-Z]{2,4}/.test(ua)) return 'Fire tablet';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/Android/.test(ua)) return 'Android tablet';
    return /Windows|Macintosh|Linux/.test(ua) ? 'Computer' : 'Another device';
  }
  function deviceName() { try { return localStorage.getItem('sb-device-name') || guessDeviceName(); } catch (e) { return guessDeviceName(); } }
  var SCORER_STALE = 3 * 60 * 1000;
  function scorerOf(g) { var s = g && g.scorer; return s && s.device && Date.now() - (s.at || 0) < SCORER_STALE ? s : null; }
  function viewOnly(g) {
    if (readOnlyNow() && g && g.status === 'live') return true;
    if (!syncing || testMode || !g || g.status !== 'live') return false;
    var s = scorerOf(g);
    return !!s && s.device !== DEVICE_ID;
  }
  function claimGame(g) {
    if (!syncing || testMode || !g || g.status !== 'live' || viewOnly(g)) return;
    var u = Cloud.currentUser();
    g.scorer = { device: DEVICE_ID, name: deviceName(), who: (u && u.email) || '', at: Date.now() };
    saveGame(g);
  }
  function releaseGame(id) {
    var g = gameById(id), s = g && g.scorer;
    if (!syncing || testMode || !g || g.status !== 'live' || !s || s.device !== DEVICE_ID) return;
    g.scorer = null;
    saveGame(g);
  }
  // Keeps the claim fresh while the game is on screen.
  setInterval(function () {
    if (route.name !== 'game' || document.visibilityState === 'hidden') return;
    var g = gameById(route.id);
    if (g && g.status === 'live' && g.scorer && g.scorer.device === DEVICE_ID) { g.scorer.at = Date.now(); saveGame(g); }
  }, 60000);
  function agoText(t) { var s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + ' s ago' : Math.round(s / 60) + ' min ago'; }

  function saveMeta() {
    if (testMode) return;
    delete meta.fresh;
    meta.updated = Date.now();
    DB.saveMeta(meta, function (err) { if (err) toast('Could not save. Storage may be full.'); });
    // Sent to the cloud only once this session has read the server's copy and while online; until then
    // the change waits here and is merged in (not sent blind) by the next catch-up.
    if (syncing && pulledNow && navigator.onLine) Cloud.pushMeta(meta);
  }
  var pulledNow = false;
  // Remembers a deleted roster or schedule entry (see SBCore.mergeMeta).
  function markGone(id) { if (id) { meta.gone = meta.gone || {}; meta.gone[id] = Date.now(); } }

  function saveGame(g) {
    if (testMode || viewer || viewOnly(g)) return;
    g.updated = Date.now();
    if (syncing) g.synced = true;
    DB.saveGame(g, function (err) { if (err) toast('Could not save game. Storage may be full.'); });
    if (syncing) Cloud.pushGame(g);
  }
  // Finished games lock an hour after they end (the database enforces the same rule): they can't be
  // reopened, changed or deleted from any tablet after that. Only the database owner can.
  var LOCK_AFTER = 60 * 60 * 1000;
  function lockAt(g) { return (g.ended || 0) + LOCK_AFTER; }
  function gameLocked(g) { return !!g && g.status === 'final' && Date.now() >= lockAt(g); }

  function removeGame(id) {
    if (testMode) return;
    DB.deleteGame(id);
    if (syncing) Cloud.removeGame(id);
  }

  function toast(text, ms) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 2600);
  }

  // Message shown in the live pad header (e.g. "Pick a player first").
  function padMsg(text) {
    ui.msg = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { ui.msg = null; if (route.name === 'game') render(); }, 2200);
  }

  function applyTheme() {
    var hex = (meta.team.color || '#2340C8').replace('#', '');
    var r = parseInt(hex.substr(0, 2), 16), g = parseInt(hex.substr(2, 2), 16), b = parseInt(hex.substr(4, 2), 16);
    function mix(c) { return Math.round(c * 0.13 + 255 * 0.87); }
    var s = document.documentElement.style;
    s.setProperty('--accent', '#' + hex);
    s.setProperty('--accent-soft', 'rgb(' + mix(r) + ',' + mix(g) + ',' + mix(b) + ')');
  }

  // The live screen is a fixed canvas scaled to fill the window by setting the root font size:
  // 80 x 50 rem with both teams shown on wide screens (Fire HD 10: 1280 x 800, iPads in
  // landscape), else the compact 60 x 37.5 rem layout (Fire HD 8: 960 x 600, portrait).
  var WIDE_MIN = 1024;   // every iPad in landscape; the Fire HD 8 (960) stays compact
  function fitScale() {
    var w = window.innerWidth, h = window.innerHeight, wide = w >= WIDE_MIN, fs;
    if (route.name === 'game') fs = wide ? Math.min(w / 80, h / 50) : Math.min(w / 60, h / 37.5);
    else fs = Math.min(18, Math.max(14, w / 60));
    document.documentElement.style.fontSize = Math.max(10, fs).toFixed(2) + 'px';
    if (ui.wide !== wide) {
      ui.wide = wide;
      if (route.name === 'game' && meta) render();
    }
  }

  // Keep the screen on (Screen Wake Lock API; needs https; iPadOS 16.4+, 18.4+ for a home-screen
  // app). By default the whole time the app is open; Settings can limit it to games. The browser
  // drops the lock when the app is hidden, so it's requested again on return and on any tap
  // (some browsers only grant it right after a tap).
  var wakeLock = null, wakeRefused = false;
  function wantWake() {
    if (meta && meta.settings.keepAwake !== 'games') return true;
    if (route.name === 'game') return true;
    var g = route.name === 'report' && gameById(route.id);
    return !!(g && g.status !== 'final');
  }
  function wakeStatus() {
    if (!navigator.wakeLock) {
      return 'This browser can’t keep the screen on' + (location.protocol === 'https:' ? '' : ' at this address — use the https one') +
        '. On iPad it needs iPadOS 16.4 or later (18.4 or later for the home-screen app).';
    }
    if (wakeLock && wakeLock !== 'pending') return 'Screen is being kept on now.';
    if (!wantWake()) return 'Screen will stay on during games.';
    return wakeRefused ? 'This browser refused to keep the screen on. Tap anywhere to try again; if it still won’t, check that Low Power Mode is off.'
      : 'Screen isn’t being kept on yet — tap anywhere to turn it on.';
  }

  function syncWake() {
    if (!navigator.wakeLock) return;
    if (wantWake() && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = 'pending';
      navigator.wakeLock.request('screen').then(function (l) {
        wakeLock = l; wakeRefused = false;
        l.addEventListener('release', function () { if (wakeLock === l) { wakeLock = null; if (route.name === 'settings') render(); } });
        if (!wantWake()) syncWake();
        if (route.name === 'settings') render();
      })['catch'](function () {
        wakeLock = null;
        if (!wakeRefused) { wakeRefused = true; if (route.name === 'settings') render(); }
      });
    } else if (!wantWake() && wakeLock && wakeLock !== 'pending') {
      var l = wakeLock; wakeLock = null; l.release()['catch'](function () {});
    }
  }

  // Full screen. Browsers only allow it from a tap, so it is entered from click handlers.
  // Not offered where unsupported (iPhone) or when already running from the home screen.
  function fsActive() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  // Only full-access accounts get full screen (the button and going full screen when a game opens).
  function fsAvailable() {
    var d = document.documentElement;
    if (viewer) return false;
    if (!(d.requestFullscreen || d.webkitRequestFullscreen)) return false;
    if (window.navigator.standalone) return false;
    return !(window.matchMedia && window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);
  }
  function quiet(p) { if (p && p['catch']) p['catch'](function () {}); }
  function enterFullscreen() {
    var d = document.documentElement;
    if (fsActive() || !fsAvailable()) return;
    try { quiet(d.requestFullscreen ? d.requestFullscreen() : d.webkitRequestFullscreen()); } catch (e) {}
  }
  function exitFullscreen() {
    try { quiet(document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()); } catch (e) {}
  }
  function autoFullscreen() { return meta.settings.autoFull !== '0'; }

  // App version: the offline copy's name, asked from the service worker (shown in Settings).
  var swReg = null, swVersion = '';
  function askVersion() {
    var ctl = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!ctl || !window.MessageChannel) return;
    var ch = new MessageChannel();
    ch.port1.onmessage = function (e) { swVersion = e.data; if (route.name === 'settings') render(); };
    ctl.postMessage('version', [ch.port2]);
  }

  // Web Share with files (Chrome on Android, Safari on iPad; needs https). Checked once for the button.
  function canShareFiles(files) {
    try { return !!(navigator.canShare && navigator.canShare({ files: files })); } catch (e) { return false; }
  }
  var SHARE_FILES = !!window.File && canShareFiles([new File(['x'], 'report.html', { type: 'text/html' })]);

  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
  }

  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

  // ---------- defaults & boot ----------
  function defaultMeta() {
    var sid = uid();
    return {
      version: 1,
      team: { name: 'Dalton', short: 'DAL', color: '#2340C8' },
      seasons: [{ id: sid, name: seasonName() }],
      currentSeasonId: sid,
      players: [],
      opponents: [],
      settings: { rules: C.copyRules(), names: 'first', publishUrl: '', publishKey: '' },
      schedule: []   // [{ id, seasonId, date, time, opponent, homeAway, location, gameId }]
    };
  }

  // The launch animation plays for about 4 seconds from page load (none if motion is reduced),
  // then fades; if loading takes longer, it stays until the app is ready.
  function hideSplash() {
    var s = document.getElementById('splash');
    if (!s) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var since = window.performance && performance.now ? performance.now() : 0;
    var sw = / switch|^switch/.test(s.className);   // arriving from a sport switch: a short panel, not the launch animation
    setTimeout(function () {
      s.className += ' done';
      setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 550);
    }, reduce ? 0 : Math.max(0, (sw ? 650 : 4000) - since));
  }

  // Reloading or closing mid-game asks first (an accidental pull-to-refresh or reload button tap).
  // Reloads the app does on purpose (Exit test mode, updates, sign-in) skip the question.
  var leavingOnPurpose = false;
  function reloadNow() { leavingOnPurpose = true; location.reload(); }
  // A new version loads by itself when nothing would be interrupted: not while scoring or setting up a
  // game, typing in the roster or schedule, during a battery test, or with a sheet or field open.
  function safeToReload() {
    var a = document.activeElement;
    return ['game', 'new', 'roster', 'schedule'].indexOf(route.name) < 0 && !batt && !ui.ask && !ui.drawer &&
      !(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
  }
  window.addEventListener('beforeunload', function (e) {
    if (leavingOnPurpose || route.name !== 'game') return;
    var g = gameById(route.id);
    if (!g || g.status !== 'live') return;
    e.preventDefault();
    e.returnValue = 'Leave the game? Everything scored so far is saved.';
    return e.returnValue;
  });

  function boot() {
    DB.open(function () {
      DB.loadMeta(function (err, m) {
        meta = m || defaultMeta();
        // Nothing saved on this tablet yet: a blank record that never counts as newer than the cloud's
        // (stamped 0 and marked fresh), so signing in on a new tablet can't wipe out the real one.
        if (!m) { meta.updated = 0; meta.fresh = true; DB.saveMeta(meta, function () {}); }
        meta.schedule = meta.schedule || [];   // added after the first version
        DB.loadGames(function (err2, gs) {
          games = gs || [];
          if (Cloud.configured()) startCloud();
          else {
            var sb = Teams.sandbox();
            if (sb === 'go') return;
            if (sb) myTeams = sb;
            openApp();
          }
        });
      });
    });
  }

  // "Add to Home Screen" tip: counted per open in this browser; shown on a phone from the second open on, unless the
  // app already runs from the home screen. "Got it" hides it for good; "Later" shows it again three opens on.
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; });
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function homeScreenTip() {
    if (Teams.arrivedBySwitch) return;   // switching sport isn't opening the app: no count, no prompts
    var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    var opens = (parseInt(lsGet('sb-opens'), 10) || 0) + 1;
    lsSet('sb-opens', String(opens));
    if (standalone || testMode || !phoneNow() || lsGet('sb-a2hs') === 'done' || opens < 2 || opens < (parseInt(lsGet('sb-a2hs-after'), 10) || 0)) return notifyPrompt(opens);
    var ua = navigator.userAgent || '', ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
    var share = '<svg class="a2hs-ic" viewBox="0 0 24 24" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M7 10H5.5A1.5 1.5 0 0 0 4 11.5v8A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18.5 10H17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    var plus = '<svg class="a2hs-ic" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    // Steps for the browser in use (each puts "Add to Home Screen" somewhere else).
    var dots = '<b>⋮</b>', inApp = /FBAN|FBAV|Instagram|GSA\/|Line\/|Snapchat|Twitter|LinkedInApp|; wv\)/.test(ua);
    var li = function (a) { return '<ol class="a2hs-steps">' + a.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>'; };
    var steps;
    if (inApp) steps = li(['This page is open inside another app. Open it in <b>' + (ios ? 'Safari' : 'Chrome') + '</b> first (the app’s menu → <b>Open in browser</b>).',
      'Then come back to this tip there.']);
    else if (ios && /CriOS/.test(ua)) steps = li(['Tap <b>Share</b> ' + share + ' in Chrome’s address bar (top right).', 'Tap <b>Add to Home Screen</b> ' + plus + ' (scroll down if you don’t see it).', 'Tap <b>Add</b>.']);
    else if (ios && /FxiOS/.test(ua)) steps = li(['Tap the <b>☰</b> menu (bottom right).', 'Tap <b>Share</b> ' + share + ', then <b>Add to Home Screen</b> ' + plus + '.', 'Tap <b>Add</b>.']);
    else if (ios && /EdgiOS/.test(ua)) steps = li(['Tap the <b>⋯</b> menu (bottom).', 'Tap <b>Share</b> ' + share + ', then <b>Add to Home Screen</b> ' + plus + '.', 'Tap <b>Add</b>.']);
    else if (ios) steps = li(['Tap <b>Share</b> ' + share + ' at the bottom of Safari (top right on iPad).', 'Scroll down and tap <b>Add to Home Screen</b> ' + plus + '.', 'Tap <b>Add</b>.']);
    else if (/SamsungBrowser/.test(ua)) steps = li(['Tap the <b>☰</b> menu (bottom right).', 'Tap <b>Add page to</b>, then <b>Home screen</b>.', 'Tap <b>Add</b>.']);
    else if (/Firefox/.test(ua)) steps = li(['Tap the ' + dots + ' menu.', 'Tap <b>Add to Home screen</b> (or <b>Install</b>).', 'Tap <b>Add</b>.']);
    else if (/EdgA/.test(ua)) steps = li(['Tap the <b>⋯</b> menu (bottom).', 'Tap <b>Add to phone</b>.', 'Tap <b>Install</b> / <b>Add</b>.']);
    else steps = li(['Tap the ' + dots + ' menu at the top right of Chrome.', 'Tap <b>Add to Home screen</b> (or <b>Install app</b>).', 'Tap <b>Add</b> / <b>Install</b>.']);
    var el = document.createElement('div');
    el.className = 'a2hs-wrap';
    el.innerHTML = '<div class="a2hs" role="dialog" aria-labelledby="a2hs-t"><img src="icons/icon-192.png" alt="" class="a2hs-logo"><h3 id="a2hs-t">Add Scorebook to your Home Screen</h3>' +
      '<p>It opens like an app: full screen, one tap away, and quicker to load.</p>' + steps +
      '<div class="a2hs-ft">' + (installEvt ? '<button class="btn pri" data-k="install">Install now</button>' : '') +
      '<button class="btn" data-k="later">Later</button><button class="btn' + (installEvt ? '' : ' pri') + '" data-k="done">Got it</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (ev) {
      var k = ev.target.closest && ev.target.closest('[data-k]') && ev.target.closest('[data-k]').getAttribute('data-k');
      if (!k && ev.target !== el) return;
      if (k === 'install' && installEvt) { installEvt.prompt(); installEvt = null; lsSet('sb-a2hs', 'done'); }
      else if (k === 'done') lsSet('sb-a2hs', 'done');
      else lsSet('sb-a2hs-after', String(opens + 3));   // Later, or a tap outside
      el.remove();
    });
  }

  // "Turn on notifications?" card for player and view-only accounts, when this browser can get them and hasn't
  // turned them on: Turn on (asks the browser right away), or Not now (asked again three opens later).
  function notifyPrompt(opens) {
    if (testMode || !(playerAcct || viewer) || pushState() !== 'ok' || Notification.permission === 'granted' && lsGet('sb-push') === 'on') return;
    if (lsGet('sb-push') === 'never' || opens < (parseInt(lsGet('sb-push-after'), 10) || 0)) return;
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (sub) { lsSet('sb-push', 'on'); return; }
      var bell = '<svg viewBox="0 0 24 24" class="np-bell" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.5L4.5 16h15L18 12.5V9a6 6 0 0 0-6-6z" fill="currentColor"/><path d="M10 19a2 2 0 0 0 4 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      var el = document.createElement('div');
      el.className = 'a2hs-wrap';
      el.innerHTML = '<div class="a2hs np" role="dialog" aria-labelledby="np-t">' + bell + '<h3 id="np-t">Get notified when stats are out?</h3>' +
        '<p>We’ll send ' + (phoneNow() ? 'this phone' : 'this browser') + ' a notification when a game’s stats are released. Nothing else.</p>' +
        '<div class="a2hs-ft"><button class="btn" data-k="later">Not now</button><button class="btn pri" data-k="on">Turn on</button></div>' +
        '<button class="np-never" data-k="never">Don’t ask again</button></div>';
      document.body.appendChild(el);
      el.addEventListener('click', function (ev) {
        var t = ev.target.closest && ev.target.closest('[data-k]'), k = t && t.getAttribute('data-k');
        if (!k && ev.target !== el) return;
        el.remove();
        if (k === 'on') { lsSet('sb-push-after', String(opens + 3)); actions.pushOn(); }   // marked on once it works
        else if (k === 'never') lsSet('sb-push', 'never');
        else lsSet('sb-push-after', String(opens + 3));
      });
    })['catch'](function () {});
  }

  // Shows the app (once): listeners, first screen, end of the launch animation.
  var appOpen = false;
  function openApp() {
    if (appOpen) { onRoute(); return; }
    appOpen = true;
    applyTheme();
    setTimeout(homeScreenTip, 2500);   // after the launch animation
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('resize', fitScale);
    hideSplash();
    document.addEventListener('visibilitychange', syncWake);
    window.addEventListener('focus', syncWake);
    window.addEventListener('pageshow', syncWake);
    document.addEventListener('fullscreenchange', onFullscreen);
    document.addEventListener('webkitfullscreenchange', onFullscreen);
    onRoute();
  }

  // ---------- cloud sign-in and sync ----------
  var Cloud = window.SBCloud, syncing = false, gate = null, syncState = 'synced', viewer = false, playerAcct = false;
  // Teams this account may open (js/teams.js): basketball here, lacrosse on lax.html. With more than one,
  // Home has a Switch sport button, and opening the app goes to the one used last.
  var Teams = window.SBTeams, myTeams = {};
  function multiTeam() { return Teams.keys(myTeams).length > 1; }
  function otherTeams() { return Teams.keys(myTeams).filter(function (k) { return k !== Teams.here; }); }
  // role from the access list: '' (full), 'view' (coaches: roster and schedule only) or 'player' (looks, changes nothing).
  // A full account can look at the app as a coach or a player sees it (View as, in Settings). This tab
  // only; the limits are real while it's on (a player view changes nothing).
  var realRole = '', viewAs = null;
  try { viewAs = JSON.parse(sessionStorage.getItem('sb-view-as') || 'null'); } catch (e) { viewAs = null; }
  function setViewer(role) { realRole = role || ''; applyRole(realRole === '' && viewAs ? viewAs.role : realRole); }
  function viewingAs() { return realRole === '' && viewAs ? viewAs : null; }
  function applyRole(role) {
    viewer = role === 'view' || role === 'player'; playerAcct = role === 'player';
    Cloud.setReadOnly(playerAcct ? 'player' : viewer);
    document.documentElement.classList.toggle('viewer', viewer);
    document.documentElement.classList.toggle('player', playerAcct);
  }
  if (viewAs) applyRole(viewAs.role);

  function startCloud() {
    Cloud.load(function (err) {
      if (err) { showGate('error', err.message + ' Check the internet connection.'); return; }
      Cloud.onAuth(function (user) {
        if (!user) {
          syncing = false;
          // Back from a redirect sign-in: wait for its result rather than flashing the sign-in screen.
          if (Cloud.redirectPending()) { showGate('loading', 'Finishing sign-in…'); Cloud.afterRedirect(function () { if (!Cloud.currentUser()) showGate('signin'); }); return; }
          showGate('signin'); return;
        }
        // Signed in: say so while access is checked and the scorebook loads (no sign-in button in the meantime).
        if (gate && gate.kind === 'signin') showGate('loading', 'Signing in as ' + user.email + '…');
        Cloud.checkAccess(user, function (ok, role, teams) {
          myTeams = teams || {};
          // Lacrosse only, or lacrosse was the sport used last: go there (same sign-in).
          var dest = ok === null ? '' : Teams.destination(myTeams, Teams.here, Teams.lastTeam());
          if (dest) { showGate('loading', 'Opening ' + Teams.TEAMS[dest].label.toLowerCase() + '…'); Teams.go(dest); return; }
          setViewer(role);
          if (ok === null) { syncing = false; showGate('error', 'Couldn’t check access for ' + user.email + '. Connect to the internet the first time you sign in.'); return; }
          if (!ok) { syncing = false; showGate('denied', user.email); return; }
          Teams.setLastTeam(Teams.here);
          gate = null;
          startSync(function () { openApp(); });
        }, function (role, teams) {
          myTeams = teams || {};
          if (role === 'removed') { syncing = false; showGate('denied', user.email, 'removed'); return; }
          setViewer(role); if (!gate) onRoute();
        });
      });
    });
    Cloud.onStatus(function (s) { syncState = s; if (route.name === 'settings' && !gate) render(); });
  }

  // Full-screen sign-in / no-access screen; nothing else is shown until an allowed account signs in.
  function showGate(kind, detail, msg) {
    if (kind === 'signin' && !msg) {
      var re = Cloud.takeRedirectError();
      if (re) msg = 'Sign-in didn’t work (' + (re.code || re.message) + ').';
    }
    gate = { kind: kind, detail: detail || '', msg: msg || '' };
    hideSplash();
    var body;
    if (kind === 'denied') {
      // Signed in with Google, but not on the scorebook's access list: say why, and what to do.
      body = '<div class="gate-denied"><h2>' + (msg === 'removed' ? 'Access removed' : 'This account isn’t allowed in') + '</h2>' +
        '<p><b>' + esc(detail) + '</b> ' + (msg === 'removed' ? 'was taken off the scorebook’s access list, so it can’t open the scorebook any more.'
          : 'isn’t on the scorebook’s access list, so it can’t open the scorebook. Nothing from the scorebook was shown to this account.') + '</p>' +
        '<p class="note">Only accounts a coach has added can sign in. If you’re on the team, sign in with the Google account your coach added (usually your school one), or ask your coach to add this email.</p>' +
        (otherTeams().length ? '<p>It can still open:</p>' + Teams.switchCards(myTeams, '') : '') +
        '<div class="gate-btns"><button class="btn pri" data-a="signInOther">Use a different account</button><button class="btn" data-a="gateSignOut">Sign out</button></div></div>';
    } else if (kind === 'loading') {
      body = '<p class="gate-wait"><span class="gate-spin" aria-hidden="true"></span>' + esc(detail || 'Opening the scorebook…') + '</p>';
    } else if (kind === 'error') {
      body = '<p>' + esc(detail || 'Couldn’t start sign-in. Check the internet connection.') + '</p>' +
        '<button class="btn pri" data-a="reload">Try again</button>';
    } else {
      body = '<p>Sign in with Google to open the scorebook.</p>' +
        '<button class="btn pri gate-google" data-a="signIn">Sign in with Google</button>' +
        (gate.msg ? '<p class="gate-msg">' + esc(gate.msg) + '</p>' : '');
    }
    app.innerHTML = '<div class="gate"><span class="gate-logo"><img src="' + LOGO + '" alt=""></span><h1>' + esc(meta.team.name) + ' Scorebook</h1>' + body + '</div>';
  }

  // After sign-in: follow live changes and merge the cloud copy with this tablet's. The app opens
  // at once from the tablet's own copy when offline (or if the server takes over 4 s); the merge
  // then runs in the background, and again whenever the connection comes back.
  function startSync(cb) {
    syncing = true;
    listenCloud();
    // Going offline means the next save waits for a fresh read of the server's copy.
    window.addEventListener('offline', function () { pulledNow = false; catchUpLater(); });
    var opened = false;
    function open() { if (!opened) { opened = true; cb(); } }
    if (!navigator.onLine) { catchUpLater(); open(); return; }
    setTimeout(open, 4000);
    mergeWithCloud(function (ok) {
      if (!ok) catchUpLater();
      if (opened) refresh(); else open();
    });
  }

  // Retry the merge when the tablet is back online (or in 30 s if it seems online but the server
  // couldn't be reached).
  var catchUpPending = false;
  function catchUpLater() {
    if (catchUpPending) return;
    catchUpPending = true;
    function retry() {
      window.removeEventListener('online', retry);
      catchUpPending = false;
      mergeWithCloud(function (ok) { if (ok) refresh(); else catchUpLater(); });
    }
    if (navigator.onLine) setTimeout(retry, 30000); else window.addEventListener('online', retry);
  }

  // Per game and for the rest (meta), the copy changed most recently wins. A game that was synced
  // before but is gone from the server copy was deleted on another tablet; one never synced is new here.
  function mergeWithCloud(done) {
    Cloud.pull(function (err, remote) {
      if (err || testMode) { done(!err); return; }
      pulledNow = true;
      takeMerged(C.mergeMeta(meta, remote.meta));
      var byId = {};
      remote.games.forEach(function (rg) { byId[rg.id] = rg; });
      games = games.filter(function (g) {
        var rg = byId[g.id];
        if (!rg) {
          // Missing from the server: deleted on another tablet, unless it's a finished game, which is
          // never removed by a sync (it stays on this tablet).
          if (g.synced && g.status !== 'final') { DB.deleteGame(g.id); return false; }
          if (g.synced) return true;
          g.synced = true; DB.saveGame(g, function () {}); Cloud.pushGame(g);
          return true;
        }
        if ((g.updated || 0) > (rg.updated || 0)) Cloud.pushGame(g);
        return true;
      });
      remote.games.forEach(function (rg) {
        var lg = gameById(rg.id);
        if (!lg || (rg.updated || 0) > (lg.updated || 0)) takeRemoteGame(rg);
      });
      if (!playerAcct) Cloud.ensureBackup(meta);   // a backup of the record as it is now, unless the newest matches
      done(true);
    });
  }

  // Changes made on other tablets, as they happen (works from the offline copy too).
  function listenCloud() {
    Cloud.listen(onRemoteMeta, function (rg) {
      if (testMode) return;
      var lg = gameById(rg.id);
      if (!lg || (rg.updated || 0) > (lg.updated || 0)) {
        var wasMine = lg && lg.scorer && lg.scorer.device === DEVICE_ID;
        takeRemoteGame(rg);
        if (wasMine && route.name === 'game' && route.id === rg.id && viewOnly(rg)) {
          ui.drawer = null;
          toast('Scoring moved to ' + (rg.scorer.name || 'another device') + '. This device is view-only now.', 5000);
        }
        refresh();
      }
    }, function (id) {
      var gone = gameById(id);
      if (testMode || !gone || gone.status === 'final') return;
      games = games.filter(function (g) { return g.id !== id; });
      DB.deleteGame(id);
      if (route.id === id) go('#home'); else refresh();
    });
  }

  function takeRemoteGame(rg) {
    rg.synced = true;
    games = games.filter(function (g) { return g.id !== rg.id; }).concat([rg]);
    DB.saveGame(rg, function () {});
  }
  function onRemoteMeta(rm) {
    if (testMode || !rm) return;
    if (takeMerged(C.mergeMeta(meta, rm))) { applyTheme(); refresh(); }
  }

  // Uses a merged record: saves it here if it changed anything, and sends it up if the cloud lacks
  // something. Before a sync shrinks the roster or schedule here, the old copy is kept on this tablet
  // (localStorage sb-meta-before-sync) in case it's ever needed. Returns true if this tablet changed.
  function takeMerged(mm) {
    if (mm.local) {
      var old = meta, nu = mm.meta;
      if ((old.players || []).length > (nu.players || []).length || (old.schedule || []).length > (nu.schedule || []).length) {
        try { localStorage.setItem('sb-meta-before-sync', JSON.stringify({ at: Date.now(), meta: old })); } catch (e) {}
      }
      meta = nu; meta.schedule = meta.schedule || [];
      if (!mm.remote) DB.saveMeta(meta, function () {});
    }
    if (mm.remote) saveMeta();
    return mm.local;
  }
  // Redraw after a change from another tablet, but not under an open sheet or mid-typing.
  function refresh() {
    if (!appOpen || gate || ui.drawer) return;
    var a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    render();
  }

  function onFullscreen() { fitScale(); render(); }

  function go(hash) { if (location.hash === hash) onRoute(); else location.hash = hash; }

  function onRoute() {
    var parts = (location.hash || '#home').slice(1).split('/'), prevGame = route.name === 'game' ? route.id : null;
    route = { name: parts[0] || 'home', id: parts[1] || null };
    if (prevGame && !(route.name === 'game' && route.id === prevGame)) releaseGame(prevGame);
    ui.drawer = null; ui.prompt = null; ui.armed = null; ui.ask = null; ui.pend = null; ui.teamSheet = false;
    hideTip();
    if (route.name !== 'report') ui.reportFor = null;   // a game report always opens on its overview
    if (route.name !== 'player') ui.playerFull = false; // and so does a player page (from anywhere but another player)
    if (ui.updatePending && safeToReload()) return reloadNow();
    document.documentElement.classList.remove('print-stats');
    if (route.name === 'new' && readOnlyNow()) { viewerToast(); return go('#home'); }
    // Phones and player accounts watch a live game (the live overview) instead of scoring it, except on the device that
    // is scoring it or just started it: that one always gets the scoring screen.
    if (route.name === 'game' && !testMode) {
      var lg = gameById(route.id), mine = lg && (ui.justStarted === lg.id || (lg.scorer && lg.scorer.device === DEVICE_ID));
      if (lg && (playerAcct || (phoneDevice() && !mine))) return go('#report/' + lg.id);
    }
    if (route.name === 'game') {
      var g = gameById(route.id);
      if (!g) return go('#home');
      if (g.status === 'final') return go('#report/' + g.id);
      claimGame(g);
    }
    fitScale();
    render();
    syncWake();
    // Opened from search: land on the stat (no scrolling from the top), highlighted for a moment.
    if (!applyStatFocus()) window.scrollTo(0, 0);
  }

  function render() {
    if (gate) { showGate(gate.kind, gate.detail, gate.msg); return; }
    var fn = screens[route.name] || screens.home;
    app.innerHTML = route.name === 'game' ? fn() : '<div class="pg">' + fn() + '</div>';
    if (ui.ask) app.insertAdjacentHTML('beforeend', askSheet());
    if (ui.teamSheet) app.insertAdjacentHTML('beforeend', teamSheet());
    var va = viewingAs();
    if (va) app.insertAdjacentHTML('beforeend', '<div class="viewas-bar no-print"><span>Viewing as <b>' + (va.role === 'player' ? 'a player' : 'a coach') + '</b>' +
      (va.role === 'player' && player(va.id) ? ' · ' + esc(pTag(player(va.id))) : '') + '</span><button data-a="viewAsOff">Back to my view</button></div>');
    if (ui.ask && ui.ask.code) { var ci = document.getElementById('ask-code'); if (ci && document.activeElement !== ci) try { ci.focus(); } catch (e) {} }
    document.documentElement.classList.toggle('readonly', readOnlyNow());
    if (readOnlyNow()) lockFields();
    // No pull-to-refresh on the live screen, where a downward swipe is easy to make by accident.
    document.documentElement.classList.toggle('in-game', route.name === 'game');
    if (route.name === 'stats' || route.name === 'player') applyStatSearch(false);
    if (route.name === 'player') {
      var rail = app.querySelector('.pl-strip'), on = rail && rail.querySelector('.on');
      if (on && rail.scrollWidth > rail.clientWidth) rail.scrollLeft = on.offsetLeft - (rail.clientWidth - on.offsetWidth) / 2;
    }
    if (route.name === 'report' && R.bindCharts) R.bindCharts(app);
    markTips();
    if (route.name === 'game' && ui.drawer === 'log') applyLogFilter();
    if (ui.tour) tourCheck();
    reapplyPressed();
    if (route.name === 'game' && ui.flash) {
      var el = app.querySelector('[data-flash="1"]');
      ui.flash = null;
      if (el) setTimeout(function () { el.classList.remove('hit'); }, 180);
    }
  }

  // ---------- event recording ----------
  function addEvent(g, tm, p, t, v, extra) {
    g.seq = (g.seq || 0) + 1;
    var e = { s: g.seq, q: g.quarter, tm: tm, p: p, t: t, v: v };
    if (extra) for (var k in extra) if (extra.hasOwnProperty(k)) e[k] = extra[k];
    // Clutch time: every play (not subs or timeouts) counts as a clutch play, good or bad, in Game Score.
    if (g.clutch && clutchOk(g) && t !== 'sub' && t !== 'timeout') e.ck = 1;
    g.events.push(e);
    if (g.clutch && C.points(e)) clutchCheck(g);
    g.updated = Date.now();
    saveGame(g);
    if (t !== 'sub') noteLast(e);
    return e;
  }

  // Game Score is raw × 100 ÷ 32 (SBCore.gameScoreOf); the "base" passed around is no longer used.
  function gsBase() { return C.GS_DEFAULT_BASE; }

  function describe(e, g) {
    var who, staff = { hc: 'head coach', ac: 'assistant coach', team: 'team' };
    if (e.t === 'foul' && staff[e.w]) return (e.tm === 'us' ? meta.team.name : (g.opponent || 'Opponent')) + ' — technical on the ' + staff[e.w];
    if (e.t === 'timeout') who = e.tm === 'us' ? meta.team.name : (g.opponent || 'Opponent');
    else if (e.tm === 'us') { var p = player(e.p) || R.findPlayer(g, meta, e.p); who = p ? pTag(p) : 'Player'; }
    else who = e.p ? (g.opponent || 'Opp') + ' #' + e.p : (g.opponent || 'Opponent');
    var what = {
      make: { 1: 'made free throw', 2: 'made 2', 3: 'made 3' },
      miss: { 1: 'missed free throw', 2: 'missed 2', 3: 'missed 3' }
    };
    var d;
    if (e.t === 'make' || e.t === 'miss') d = what[e.t][e.v] + (e.gr ? ' (grenade)' : '') + (e.cl ? ' (clutch shot)' : '');
    else if (e.t === 'reb') d = e.v === 'o' ? 'offensive rebound' : 'defensive rebound';
    else if (e.t === 'foul') d = e.v === 't' ? (e.w === 'bench' ? 'technical (on the bench)' : 'technical foul') : e.v === 'f' ? 'flagrant foul' : e.of ? 'offensive foul' : 'foul';
    else if (e.t === 'timeout') d = e.v === 'short' ? '30-second timeout' : 'full timeout';
    else if (e.t === 'sub') d = e.v === 'in' ? 'subbed in' : 'subbed out';
    else if (e.t === 'award') d = (e.v === 1 ? 'point' : e.v + ' points') + ' for shooting foul';
    else d = { ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover', chg: 'took a charge', xp: 'extra pass', dstop: 'defensive fast break stop' }[e.t] || e.t;
    return who + ' — ' + d + (e.ck ? ' · clutch' : '');
  }

  // ---------- screens ----------
  var screens = {};

  // home: the season name, for Home's header (its title becomes the sport tag, "Basketball · 2026–27").
  function pageHead(title, left, right, home) {
    if (!multiTeam()) return '<header class="pg-hd">' + (left || '') + '<h1>' + esc(title) + '</h1>' + (right || '') + '</header>';
    if (home) return '<header class="pg-hd has-tag">' + (left || '') + '<h1 class="tag-h1">' + Teams.sportTag(myTeams, Teams.here, home) + '</h1>' + (right || '') + '</header>';
    return '<header class="pg-hd">' + (left || '') + Teams.sportTag(myTeams, Teams.here) + '<h1>' + esc(title) + '</h1>' + (right || '') + '</header>';
  }

  function backBtn(hash, label) {
    return '<button class="back" data-a="go" data-x="' + hash + '">‹ ' + esc(label || 'Back') + '</button>';
  }

  // The roster player whose school email is the signed-in account's (this season), or null.
  function myPlayer() {
    var va = viewingAs();
    if (va && va.role === 'player') return va.id ? player(va.id) : null;
    var u = syncing && Cloud.currentUser && Cloud.currentUser(), e = u && u.email ? u.email.toLowerCase() : '';
    if (!e) return null;
    var ps = seasonPlayers();
    for (var i = 0; i < ps.length; i++) if ((ps[i].email || '').toLowerCase() === e) return ps[i];
    return null;
  }

  // ----- Home -----
  screens.home = function () {
    var season = find(meta.seasons, meta.currentSeasonId) || meta.seasons[0];
    var gs = seasonGames(), live = gs.filter(function (g) { return g.status !== 'final'; });
    var finals = seasonFinals();
    var s = C.computeSeason(finals, seasonPlayers());
    var h = [];
    var me = myPlayer();
    h.push(pageHead(meta.team.name + ' · ' + season.name, '<span class="hd-logo"><img src="' + LOGO + '" alt="' + esc(meta.team.name) + '"></span>',
      (me ? '<button class="btn sm mine" data-a="go" data-x="#player/' + me.id + '">My stats</button>' : '') +
      (fsAvailable() ? '<button class="btn sm" data-a="fullscreen">' + (fsActive() ? 'Exit full screen' : 'Full screen') + '</button>' : '') +
      '<button class="btn sm" data-a="go" data-x="#stats/overview">Stats</button>' +
      '<button class="btn sm" data-a="go" data-x="#schedule">Schedule</button>' +
      '<button class="btn sm" data-a="go" data-x="#roster">Roster</button>' +
      '<button class="btn sm" data-a="go" data-x="#settings">' + (playerAcct ? 'Account' : 'Settings') + '</button>' +
      (phoneNow() ? '' : '<button class="btn sm pri" data-a="go" data-x="#new">New game</button>'), season.name).replace('class="pg-hd', 'class="pg-hd home-hd'));
    h.push('<div class="pg-bd">');
    if (readOnlyNow() && !playerAcct && !viewerNoteHidden()) h.push('<p class="viewer-note"><b>View only</b><span>' + VIEWER_WHAT + '</span><button class="vn-x" data-a="hideViewerNote" aria-label="Close">×</button></p>');
    if (!syncing || pulledNow) seedPractice();
    // On a game day the game-day box takes the place of the Today / Tomorrow / Practice schedule row.
    var gdBox = gameDayBox();
    h.push('<div class="home-top">');
    live.forEach(function (g) {
      var c = C.computeGame(g);
      h.push('<button class="live-card' + (locked(g) ? ' locked' : '') + '" data-a="' + (locked(g) ? 'lockedGame' : 'go') + '" data-x="' + (playerAcct || phoneNow() ? '#report/' : '#game/') + g.id + '"><span class="sc">' + c.score.us + '–' +
        c.score.them + '</span><div><b>' + (viewOnly(g) || phoneNow() || playerAcct ? 'Live ' : 'Resume ') + (g.type === 'scrimmage' ? 'scrimmage ' : '') + 'vs ' + esc(g.opponent) + '</b><small>' +
        C.periodLabel(g.quarter, c.rules) + ' · ' + esc(R.fmtDate(g.date)) + (viewOnly(g) && scorerOf(g) ? ' · scoring on ' + esc(scorerOf(g).name) : '') + '</small></div><span class="btn sm">' +
        (viewOnly(g) || phoneNow() || playerAcct ? 'Watch' : 'Resume') + '</span></button>');
    });
    h.push('<div class="record"><div><b class="num">' + s.team.w + '–' + s.team.l + '</b><span>Record</span></div>' +
      '<div><b class="num">' + (s.team.gp ? (s.team.pf / s.team.gp).toFixed(1) : '—') + '</b><span>Pts / game</span></div>' +
      '<div><b class="num">' + (s.team.gp ? (s.team.pa / s.team.gp).toFixed(1) : '—') + '</b><span>Allowed</span></div></div>');
    h.push('</div>');
    // Record first, then the game-day box (or Today / Tomorrow), then a player's news.
    h.push(gdBox ? gdBox : todayStrip());
    h.push(myNewsCard());

    var next = upcoming().slice(0, 3);
    if (next.length) {
      h.push('<h2>Up next</h2><ul class="games sched">' + next.map(function (x) { return schedRow(x, false); }).join('') + '</ul>');
    }

    h.push('<h2>Games</h2>');
    if (!gs.length) {
      h.push('<div class="empty-state">No games yet this season.<br>' +
        (seasonPlayers().length ? '<button class="btn pri" data-a="go" data-x="#new">Start a game</button>'
          : 'Add your roster first, then start a game.<br><button class="btn pri" data-a="go" data-x="#roster">Add players</button>') + '</div>');
    } else {
      h.push('<ul class="games">');
      gs.forEach(function (g) {
        var c = C.computeGame(g), wl, cls;
        if (g.status !== 'final') { wl = '●'; cls = 'live'; }
        else if (g.type === 'scrimmage') { wl = 'S'; cls = 'scr'; }
        else if (c.score.us > c.score.them) { wl = 'W'; cls = 'w'; }
        else if (c.score.us < c.score.them) { wl = 'L'; cls = 'l'; }
        else { wl = 'T'; cls = 'l'; }
        h.push('<li><button' + (locked(g) ? ' class="locked" data-a="lockedGame"' : ' data-a="go"') + ' data-x="' + (g.status === 'final' ? '#report/' : '#game/') + g.id + '">' +
          '<span class="wl ' + cls + '">' + wl + '</span>' + oppBadge(g.opponent, 'gl') + '<span class="op">' + (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) +
          (g.type === 'scrimmage' ? ' <span class="tag-scrim">Scrimmage</span>' : '') +
          (!playerAcct && !isReleased(g) ? ' <span class="tag-hidden" title="Player accounts can’t see this game yet">Not released</span>' : '') +
          '<small>' + esc(R.fmtDate(g.date)) + (g.location ? ' · ' + esc(g.location) : '') + '</small></span>' +
          '<span class="sc">' + c.score.us + '–' + c.score.them + (locked(g) ? '<small class="lk">Stats soon</small>' : '') + '</span></button></li>');
      });
      h.push('</ul>');
    }

    // Leaders are player stats: a player account counts released games only (the record above counts them all).
    var ls = playerAcct ? C.computeSeason(releasedOnly(finals), seasonPlayers()) : s;
    if (releasedOnly(finals).length) h.push('<h2>Season leaders</h2>' + leaders(ls));
    h.push('<h2>Stats</h2><div class="stat-links">' + [['overview', 'Overview', 'Record, leaders, recent games, players at a glance'], ['team', 'Team', 'Record, scoring by quarter, shooting, situations'],
      ['byplayer', 'By player', 'Each player’s page: every game, highs, trends'],
      ['players', 'Players', 'Per game, totals, shooting, advanced'], ['leaders', 'Leaders', 'Top 5 in every category, single-game highs'],
      ['lineups', 'Lineups', 'Five-player units and starting lineups'], ['games', 'Game log', 'Every game’s team numbers'],
      ['#gamescore', 'Game Score', 'How it’s worked out, step by step']].map(function (x) {
      return '<button data-a="go" data-x="' + (x[0].charAt(0) === '#' ? x[0] : '#stats/' + x[0]) + '"><b>' + x[1] + '</b><small>' + x[2] + '</small></button>';
    }).join('') + '</div>');
    h.push('</div>');
    return h.join('');
  };

  function avg(n, gp) { return gp ? (n / gp).toFixed(1) : '—'; }

  // Top 3 in each category. Per-game averages for counting stats; percentages need
  // at least 1 attempt per game played and 5 in all, so one lucky shot doesn't lead.
  function leaders(s) {
    var ps = seasonPlayers(), on = C.pctShown(meta.settings), A = gsBase(), cats = [
      { label: 'Game Score', unit: 'avg', gs: true, val: function (r) { return r.games.reduce(function (a, g) { return a + C.gameScore(g.line, A); }, 0) / r.gp; } },
      { label: 'Points', unit: 'PPG', val: function (r) { return r.line.pts / r.gp; } },
      { label: 'Rebounds', unit: 'RPG', val: function (r) { return (r.line.oreb + r.line.dreb) / r.gp; } },
      { label: 'Assists', unit: 'APG', val: function (r) { return r.line.ast / r.gp; } },
      { label: 'Steals', unit: 'SPG', val: function (r) { return r.line.stl / r.gp; } },
      { label: 'Blocks', unit: 'BPG', val: function (r) { return r.line.blk / r.gp; } },
      { label: 'Charges taken', unit: 'total', whole: true, val: function (r) { return r.line.chg || 0; } },
      { label: 'Plus/minus', unit: 'total', whole: true, pm: true, val: function (r) { return r.pmGp ? r.pm : null; } }
    ];
    function pctCat(label, show, m, a) {
      if (show) cats.push({ label: label, unit: '5+ attempts', pct: true, val: function (r) {
        var att = r.line[a]; return att >= Math.max(5, r.gp) ? r.line[m] / att * 100 : null;
      } });
    }
    pctCat('Field goal %', on.fg, 'fgm', 'fga');
    pctCat('3-point %', on.tp, 'tpm', 'tpa');
    pctCat('Free throw %', on.ft, 'ftm', 'fta');
    var h = ['<div class="leaders">'];
    cats.forEach(function (cat) {
      var rows = [];
      ps.forEach(function (p) {
        var r = s.players[p.id];
        if (!r || !r.gp) return;
        var v = cat.val(r);
        if (v !== null && (cat.pm || v > 0)) rows.push({ p: p, v: v });
      });
      rows.sort(function (a, b) { return b.v - a.v; });
      h.push('<div class="ldr"><h3>' + cat.label + ' <small>' + cat.unit + '</small></h3>');
      if (!rows.length) h.push('<p class="none">—</p>');
      else h.push('<ol>' + rows.slice(0, 3).map(function (x) {
        var v = cat.pm ? C.fmtPm(x.v) : cat.whole ? String(x.v) : cat.gs ? C.fmtGs(x.v) : x.v.toFixed(1);
        return '<li><button data-a="go" data-x="#player/' + x.p.id + '"><span class="jr">' + esc(statJersey(x.p)) + '</span>' +
          esc(shortName(x.p)) + '<b>' + v + '</b></button></li>';
      }).join('') + '</ol>');
      h.push('</div>');
    });
    h.push('</div>');
    return h.join('');
  }

  // ----- Stats -----
  // Which finished games the stats cover. Scrimmages only count under their own filter.
  var STAT_FILTERS = [['all', 'All games'], ['home', 'Home'], ['away', 'Away'], ['wins', 'Wins'], ['losses', 'Losses'],
    ['last5', 'Last 5 games'], ['last10', 'Last 10 games'], ['scrim', 'Scrimmages']];
  function statFilter() { return ui.statFilter || 'all'; }
  function statFilterLabel() { var f = statFilter(), l = 'All games'; STAT_FILTERS.forEach(function (x) { if (x[0] === f) l = x[1]; }); return l; }
  function statGames() {
    var f = statFilter(), done = releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final'; });
    if (f === 'scrim') return done.filter(function (g) { return g.type === 'scrimmage'; });
    var list = done.filter(function (g) { return g.type !== 'scrimmage'; });
    function margin(g) { var c = C.computeGame(g); return c.score.us - c.score.them; }
    if (f === 'home') return list.filter(function (g) { return g.homeAway !== 'away'; });
    if (f === 'away') return list.filter(function (g) { return g.homeAway === 'away'; });
    if (f === 'wins') return list.filter(function (g) { return margin(g) > 0; });
    if (f === 'losses') return list.filter(function (g) { return margin(g) < 0; });
    if (f === 'last5' || f === 'last10') return list.slice(0, f === 'last5' ? 5 : 10); // seasonGames is newest first
    return list;
  }
  function statsCtx(forPrint) {
    var season = find(meta.seasons, meta.currentSeasonId) || {}, rules = meta.settings.rules;
    return {
      teamName: meta.team.name, oppWord: 'Opponents', season: season.name || '', filter: statFilterLabel(),
      players: seasonPlayers(), on: C.pctShown(meta.settings), link: !forPrint, sort: ui.statSort,
      find: function (id) { return player(id) || findInGames(id); },
      name: shortName, jersey: statJersey,
      full: function (p) { return ((p.first || '') + ' ' + (p.last || '')).trim() || 'Player'; },
      periodLabel: function (q) { return C.periodLabel(q, rules); },
      teamColor: meta.team.color, teamShort: meta.team.name, logo: LOGO, oppLogo: oppLogo,
      ratings: ratingsShown(), fullGame: rules.periods || 4
    };
  }
  // Player ratings (OVR and the five ratings): full-access accounts only, never view-only (coach) or player
  // accounts (nor "View as" either), and only while Settings has them on.
  function ratingsShown() { return meta.settings.ratings !== false && !viewer; }
  // A player no longer on the roster, from a game's roster snapshot.
  function findInGames(id) {
    for (var i = 0; i < games.length; i++) { var p = find(games[i].roster || [], id); if (p) return p; }
    return null;
  }
  function statsData() { return window.SBStatsCalc.compute(statGames(), seasonPlayers(), gsBase()); }

  var STAT_TABS = [['team', 'Team'], ['byplayer', 'By player'], ['players', 'Players'], ['leaders', 'Leaders'], ['lineups', 'Lineups'], ['games', 'Game log']];
  function idsToggle() {
    var v = statIds();
    return '<div class="stat-ids"><span>Show</span><div class="seg"><button data-a="statIds" data-x="num" class="' + (v === 'num' ? 'on' : '') + '">Number</button>' +
      '<button data-a="statIds" data-x="init" class="' + (v === 'init' ? 'on' : '') + '">Initials</button></div></div>';
  }
  function filterSelect() {
    return '<label class="stat-filter"><span>Games</span><select data-statfilter="1">' + STAT_FILTERS.map(function (f) {
      return '<option value="' + f[0] + '"' + (statFilter() === f[0] ? ' selected' : '') + '>' + f[1] + '</option>';
    }).join('') + '</select></label>';
  }


  // ----- Stats search -----
  // One box on every stats screen. As you type: a jump list of matching players, stats and games
  // (tap one, or Enter for the first), and the lists on the current sheet narrow to matching rows.
  // Stat entries: words to match, then where to go (players table view + sort, or a sheet + a label to scroll to).
  var STAT_INDEX = [
    ['Points per game', 'points ppg pts scoring scorer', 'pergame', 'pts'], ['Rebounds per game', 'rebounds reb rpg boards', 'pergame', 'reb'],
    ['Offensive rebounds', 'offensive rebounds oreb or', 'pergame', 'oreb'], ['Defensive rebounds', 'defensive rebounds dreb dr', 'pergame', 'dreb'],
    ['Assists per game', 'assists ast apg passing', 'pergame', 'ast'], ['Steals per game', 'steals stl spg', 'pergame', 'stl'],
    ['Blocks per game', 'blocks blk bpg', 'pergame', 'blk'], ['Turnovers per game', 'turnovers to tov', 'pergame', 'to'],
    ['Fouls per game', 'fouls pf personal', 'pergame', 'pf'], ['Charges taken', 'charges chg', 'pergame', 'chg'],
    ['Plus/minus', 'plus minus +/- pm', 'pergame', 'pm'], ['Games played', 'games played gp', 'pergame', 'gp'], ['Games started', 'starts started gs starters', 'pergame', 'gs'],
    ['Field goal %', 'field goal percentage fg% fgp shooting', 'shooting', 'fgp'], ['2-point %', 'two 2-point 2p% twos', 'shooting', 'twop'],
    ['3-point %', 'three 3-point 3p% threes 3pt', 'shooting', 'tpp'], ['Free throw %', 'free throw ft% ftp foul shots', 'shooting', 'ftp'],
    ['Effective FG%', 'effective efg', 'shooting', 'efg'], ['True shooting %', 'true shooting ts', 'shooting', 'ts'],
    ['Points per shot', 'points per shot pps efficiency', 'shooting', 'pps'], ['3-point attempt rate', '3pa rate three attempt', 'shooting', 'tpr'],
    ['Free throw rate', 'free throw rate ftr', 'shooting', 'ftr'], ['Shot volume vs efficiency', 'scatter volume efficiency chart', 'shooting', 'efg'],
    ['3-pointers made', 'threes made 3pm', 'totals', 'tpm'], ['Free throws made', 'free throws made ftm', 'totals', 'ftm'],
    ['Technical fouls', 'technicals tf tech', 'totals', 'tf'], ['Season totals', 'totals season total', 'totals', 'pts'],
    ['Game Score', 'game score gs gmsc rating performance average', 'pergame', 'gsc'], ['Game Score scale', 'game score scale performance amazing outstanding excellent good poor', 'team', 'Game Score'],
    ['Raw score', 'raw score game score', 'advanced', 'gsr'], ['Best Game Score', 'best game score high', 'advanced', 'gsh'],
    ['Defensive fast break stops', 'defensive fast break stops stop dstp dfs defense fastbreak', 'pergame', 'dfs'],
    ['Grenades', 'grenade grenades grn', 'totals', 'gm'], ['Clutch shots', 'clutch shots clt', 'totals', 'cs'], ['Flagrant fouls', 'flagrant fouls ff', 'totals', 'ff'],
    ['Usage', 'usage usg possessions used', 'advanced', 'usg'],
    ['Share of team points', 'share team points %pts', 'advanced', 'share'], ['Assist-to-turnover', 'assist turnover ratio ast/to ato', 'advanced', 'ato'],
    ['Steals + blocks', 'stocks steals blocks defense', 'advanced', 'stocks'], ['Double-doubles', 'double doubles dd', 'advanced', 'dd'],
    ['Quarters played', 'quarters periods played qtrs minutes', 'advanced', 'qp'], ['On/off court', 'on off court net impact', 'advanced', 'diff'],
    ['Record', 'record wins losses w-l', 'team', 'Record'], ['Home and away', 'home away road', 'team', 'Home'], ['Streak', 'streak', 'team', 'Streak'],
    ['Scoring by quarter', 'quarter period halves scoring by', 'team', 'Scoring by'], ['Margin by game', 'margin game by game wins losses chart', 'team', 'Game by game'],
    ['Points by game', 'points by game trend', 'team', 'Points by game'], ['Shooting by game', 'shooting by game trend', 'team', 'Shooting by game'],
    ['Where the points come from', 'points mix 2s 3s free throws breakdown', 'team', 'Where the points'],
    ['Possessions and points per 100', 'possessions pace offense defense rating per 100 efficiency', 'team', 'Possessions'],
    ['Close games', 'close games clutch', 'team', 'Close games'], ['Leading or trailing at half', 'half halftime leading trailing', 'team', 'Leading at half'],
    ['Scored first', 'scored first start', 'team', 'Scored first'], ['Fouls and free throws', 'fouls drawn free throws bonus', 'team', 'Fouls and free throws'],
    ['Opponents', 'opponents head to head results by opponent', 'team', 'Opponents'], ['Team highs', 'team highs records best game', 'team', 'Team highs'],
    ['Leaders', 'leaders top best', 'leaders', ''], ['Single-game highs', 'single game highs career high records', 'leaders', 'Single-game highs'],
    ['Lineups', 'lineups five units groups combinations', 'lineups', ''], ['Starting lineups', 'starting lineups starters', 'lineups', 'Starting lineups'],
    ['Game log', 'game log games results schedule', 'games', ''],
    ['Overall rating', 'ovr overall rating ratings impact', 'ratings', 'ovr'],
    ['Efficiency (EFF)', 'efficiency eff rating', 'ratings', 'eff'], ['PER', 'per player efficiency rating', 'ratings', 'per'],
    ['Points created', 'points created assists', 'ratings', 'crt'], ['Clutch points', 'clutch close late', 'ratings', 'clu'],
    ['Hustle plays', 'hustle effort', 'ratings', 'hus'], ['Assist rate', 'assist rate ast%', 'ratings', 'astr'],
    ['Turnover rate', 'turnover rate tov%', 'ratings', 'tovr'], ['Per full game', 'per full game per 36 per 32', 'ratings', 'p4'],
    ['Triple-doubles', 'triple doubles td', 'ratings', 'td']
  ];
  var sqResults = [];

  // In the header: a magnifier icon; tapped, it grows into the search field (and shrinks back on close).
  var SQ_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M13 13l5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  function searchBox() {
    if (!ui.sqOpen) return '<button class="btn sm sq-btn" data-a="sqOpen" aria-label="Search players, stats and games" title="Search">' + SQ_ICON + '</button>';
    return '<div class="hd-search' + (ui.sqAnim ? ' grow' : '') + '"><span class="sq-ico">' + SQ_ICON + '</span>' +
      '<input id="stat-q" type="search" data-statq="1" placeholder="Players, stats, games…" autocomplete="off" value="' + esc(ui.statQ || '') + '" aria-label="Search stats">' +
      '<button class="sq-x" data-a="sqClose" aria-label="Close search">×</button><div class="sq-res" id="sq-res" hidden></div></div>';
  }
  function sqWords(q) { return String(q || '').toLowerCase().split(/\s+/).filter(Boolean); }
  function sqHas(text, words) { text = String(text).toLowerCase(); return words.every(function (w) { return text.indexOf(w) >= 0; }); }

  function statSearchResults(q) {
    var words = sqWords(q), out = [];
    if (!words.length) return out;
    var ps = seasonPlayers();
    ps.forEach(function (p) {
      if (sqHas((p.num ? '#' + p.num + ' ' + p.num + ' ' : '') + (p.first || '') + ' ' + (p.last || ''), words)) {
        out.push({ kind: 'Player', label: pTag(p) || 'Player', go: '#player/' + p.id });
      }
    });
    STAT_INDEX.forEach(function (s) {
      if (s[3] === 'ovr' && !ratingsShown()) return;
      if (sqHas(s[0] + ' ' + s[1], words)) out.push({ kind: 'Stat', label: s[0], stat: s });
    });
    releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final'; }).forEach(function (g) {
      var c = C.computeGame(g), d = R.fmtDate(g.date);
      if (sqHas(g.opponent + ' ' + d + ' ' + (g.homeAway === 'away' ? 'away @' : 'home vs') + (g.type === 'scrimmage' ? ' scrimmage' : ''), words)) {
        out.push({ kind: 'Game', label: (g.homeAway === 'away' ? '@ ' : 'vs ') + g.opponent + ' · ' + d.replace(/, \d{4}$/, '') + ' · ' +
          (c.score.us > c.score.them ? 'W ' : c.score.us < c.score.them ? 'L ' : 'T ') + c.score.us + '–' + c.score.them, go: '#report/' + g.id });
      }
    });
    return out;
  }

  // Applies the search to the screen: the jump list, and narrowing the lists on the current sheet.
  function applyStatSearch(showList) {
    var input = document.getElementById('stat-q'), box = document.getElementById('sq-res');
    if (!input) return;
    var q = ui.statQ || '', words = sqWords(q);
    sqResults = statSearchResults(q);
    if (box) {
      if (!words.length || !showList) box.hidden = true;
      else {
        box.hidden = false;
        box.innerHTML = sqResults.length ? sqResults.slice(0, 9).map(function (r, i) {
          return '<button data-a="sqGo" data-x="' + i + '"><small>' + r.kind + '</small><span>' + esc(r.label) + '</span></button>';
        }).join('') + (sqResults.length > 9 ? '<p>' + (sqResults.length - 9) + ' more: keep typing to narrow it down</p>' : '')
          : '<p>Nothing matches “' + esc(q) + '”.</p>';
      }
    }
    // Narrow the lists of people and games on the sheet (not the team numbers, which aren't a list).
    var sheet = document.querySelector('.sx-wrap');
    if (!sheet) return;
    var rows = sheet.querySelectorAll('.sx-t tbody tr:not(.tot), .sx-ldr li, .sx-mult .row, .sx-div .row'), shown = 0, any = false;
    var narrowing = words.length && sqResults.some(function (r) { return r.kind !== 'Stat'; });
    for (var i = 0; i < rows.length; i++) {
      var hit = !narrowing || sqHas(rows[i].textContent, words);
      rows[i].style.display = hit ? '' : 'none';
      // Count list rows, not the matching bars in the charts above them.
      if (rows[i].className.split(' ').indexOf('row') < 0) { any = true; if (hit) shown++; }
    }
    // Leader cards with nobody matching are hidden too.
    var cards = sheet.querySelectorAll('.sx-ldr');
    for (var c = 0; c < cards.length; c++) {
      var visible = false, lis = cards[c].querySelectorAll('li');
      for (var k = 0; k < lis.length; k++) if (lis[k].style.display !== 'none') visible = true;
      cards[c].style.display = narrowing && !visible ? 'none' : '';
    }
    var note = document.getElementById('sq-note');
    if (!note) { note = document.createElement('p'); note.id = 'sq-note'; note.className = 'sq-note'; sheet.insertBefore(note, sheet.firstChild); }
    note.hidden = !(narrowing && any);
    note.innerHTML = narrowing && any ? 'Showing ' + shown + ' row' + (shown === 1 ? '' : 's') + ' matching “' + esc(q) + '”. <button data-a="sqClear">Show all</button>' : '';
    // Point out matching stat labels (column headings and list labels).
    var labels = sheet.querySelectorAll('.sx-t th, .sx-dl dt, .sx h2, .sx-ldr h3');
    for (var j = 0; j < labels.length; j++) {
      var on = words.length && !narrowing && sqHas(labels[j].textContent, words);
      if (on) labels[j].classList.add('sq-hit'); else labels[j].classList.remove('sq-hit');
    }
  }

  // Scrolls to a label on the sheet after jumping to it (e.g. "Close games" on the Team sheet).
  function focusStatLabel(text) {
    var all = document.querySelectorAll('.sx-wrap h2, .sx-wrap dt, .sx-wrap h3, .sx-wrap .sx-kpis span');
    for (var i = 0; i < all.length; i++) {
      if (all[i].textContent.toLowerCase().indexOf(text.toLowerCase()) === 0) {
        var el = all[i].closest ? (all[i].closest('.sx-dl > div') || all[i].closest('.sx-kpis > div') || all[i].closest('.sx-ldr') || all[i]) : all[i];
        el.scrollIntoView({ block: 'center' });
        el.classList.add('sq-flash');
        setTimeout(function () { el.classList.remove('sq-flash'); }, 2800);
        return true;
      }
    }
    return false;
  }
  // A column of the players table: scrolled into view (sideways too) and highlighted top to bottom.
  function focusStatCol(k) {
    var btn = document.querySelector('.sx-players th button[data-x="' + k + '"]');
    if (!btn) return false;
    var th = btn.parentNode, idx = th.cellIndex, table = th.closest ? th.closest('table') : null, box = table && table.closest ? table.closest('.sx') : null;
    if (!table) return false;
    var cells = [th];
    for (var r = 0; r < table.rows.length; r++) if (table.rows[r].cells[idx]) cells.push(table.rows[r].cells[idx]);
    cells.forEach(function (c) { c.classList.add('sq-col'); });
    th.scrollIntoView({ block: 'center' });
    if (box && box.scrollWidth > box.clientWidth) box.scrollLeft = Math.max(0, th.offsetLeft - box.clientWidth / 2);
    setTimeout(function () { cells.forEach(function (c) { c.classList.add('sq-col-out'); }); }, 2200);
    setTimeout(function () { cells.forEach(function (c) { c.classList.remove('sq-col', 'sq-col-out'); }); }, 3000);
    return true;
  }
  function applyStatFocus() {
    var fo = ui.statFocus;
    if (!fo) return false;
    ui.statFocus = null;
    return fo.col ? focusStatCol(fo.col) : focusStatLabel(fo.label);
  }

  // ----- Scouting report (an opponent, from this season's games against them) -----
  function hasPlayed(name) {
    var k = oppKey(name);
    return !!k && releasedOnly(seasonGames()).some(function (g) { return g.status === 'final' && oppKey(g.opponent) === k; });
  }
  function scoutLink(name, cls) {
    return '<button class="btn sm ghost' + (cls ? ' ' + cls : '') + '" data-a="go" data-x="#scout/' + encodeURIComponent(name) + '">Scout</button>';
  }
  screens.scout = function () {
    var name = decodeURIComponent(route.id || ''), key = oppKey(name);
    var list = releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final' && oppKey(g.opponent) === key; });
    var shown = list.length ? list[0].opponent : name, ctx = statsCtx(false);
    ctx.filter = 'This season' + (list.some(function (g) { return g.type === 'scrimmage'; }) ? ' (games and scrimmages)' : '');
    var S = window.SBStatsCalc.compute(list, seasonPlayers(), gsBase());
    var h = [pageHead('Scouting · ' + shown, '<button class="back" data-a="goBack">‹ Back</button>', '<button class="btn sm" data-a="print">Print</button>')];
    h.push('<div class="sx-wrap">' + window.SBStats.scout(S, ctx, shown) + '</div>');
    return h.join('');
  };

  screens.stats = function () {
    // Stats opens on the overview; "Detailed stats" brings up the tabs (back on the last one used).
    var tab = route.id || 'overview', season = find(meta.seasons, meta.currentSeasonId) || {}, SS = window.SBStats;
    ui.lastStats = tab;
    if (tab !== 'overview') ui.lastDetail = tab;
    var h = [pageHead(ui.sqOpen ? '' : 'Stats · ' + (season.name || ''), backBtn('#home', 'Home'), searchBox() + '<button class="btn sm" data-a="printStats">Print</button>')];
    h.push('<div class="stat-bar no-print">' + (tab === 'overview'
      ? '<div class="seg stat-mode"><button class="on" data-a="go" data-x="#stats/overview">Overview</button><button data-a="go" data-x="#stats/' + (ui.lastDetail || 'team') + '">Detailed stats</button></div>'
      : '<div class="seg stat-tabs"><button data-a="go" data-x="#stats/overview" class="ov-back">‹ Overview</button>' + STAT_TABS.map(function (t) {
        return '<button data-a="go" data-x="#stats/' + t[0] + '" class="' + (tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
      }).join('') + '</div>') + idsToggle() + filterSelect() + '</div>');
    if (tab === 'players') {
      var v = ui.statView || 'pergame';
      h.push('<div class="stat-bar sub no-print"><div class="seg stat-views">' + Object.keys(SS.VIEWS).map(function (k) {
        return '<button data-a="statView" data-x="' + k + '" class="' + (v === k ? 'on' : '') + '">' + SS.VIEWS[k] + '</button>';
      }).join('') + '</div><span class="stat-hint">Tap a column to sort · tap a player for their page</span></div>');
    }
    var S = statsData(), ctx = statsCtx(false), body;
    if (tab === 'byplayer') body = playerGrid(S);
    else if (tab === 'players') body = SS.players(S, ctx, ui.statView || 'pergame');
    else body = (SS[tab] || SS.team)(S, ctx);
    if (tab === 'overview') body += '<div class="ov-more no-print"><button class="btn pri" data-a="go" data-x="#stats/' + (ui.lastDetail || 'team') + '">Detailed stats ›</button>' +
      '<span>Scoring by quarter, shooting, every player stat, leaders in each category, lineups and the game log.</span></div>';
    h.push('<div class="sx-wrap">' + body + '</div>');
    if (ui.drawer === 'print') h.push(printPicker(null));
    return h.join('');
  };

  // By player: a card for each player on the roster, each opening that player's full page.
  function playerGrid(S) {
    var ps = seasonPlayers();
    if (!ps.length) return '<p class="note">No players on the roster yet. Add them under Roster.</p>';
    return '<p class="stat-hint pl-hint">Tap a player for their full page: every game, shooting, highs and trends.</p><div class="pl-grid">' + ps.map(function (p) {
      var r = S.players[p.id], gp = r ? r.gp : 0, l = r && r.line, best = 0;
      function per(n) { return (n / gp).toFixed(1); }
      if (r) r.games.forEach(function (g) { if (g.line.pts > best) best = g.line.pts; });
      var name = ((p.first || '') + ' ' + (p.last || '')).trim() || 'Player';
      return '<button class="pl-card' + (gp ? '' : ' dim') + '" data-a="go" data-x="#player/' + p.id + '"><span class="pl-num">' + esc(statJersey(p)) + '</span>' +
        '<span class="pl-nm"><b>' + esc(name) + '</b><small>' + (gp ? gp + ' game' + (gp === 1 ? '' : 's') + ' · high ' + best + ' pts' : 'No games yet') + '</small></span>' +
        (gp ? '<span class="pl-st"><i><b>' + per(l.pts) + '</b>PPG</i><i><b>' + per(l.oreb + l.dreb) + '</b>RPG</i><i><b>' + per(l.ast) + '</b>APG</i></span>' : '') +
        '<span class="pl-go">›</span></button>';
    }).join('') + '</div>';
  }

  // ----- Player page -----
  screens.player = function () {
    var p = player(route.id) || findInGames(route.id);
    if (!p) return pageHead('Player not found', backBtn('#stats/players', 'Stats'), '');
    var ps = seasonPlayers(), i = -1;
    ps.forEach(function (x, k) { if (x.id === p.id) i = k; });
    var prev = i > 0 ? ps[i - 1] : null, next = i >= 0 && i < ps.length - 1 ? ps[i + 1] : null;
    var nav = (prev ? '<button class="btn sm" data-a="go" data-x="#player/' + prev.id + '">‹ ' + esc(statJersey(prev)) + '</button>' : '') +
      (next ? '<button class="btn sm" data-a="go" data-x="#player/' + next.id + '">' + esc(statJersey(next)) + ' ›</button>' : '') +
      searchBox() + '<button class="btn sm" data-a="printStats">Print</button>';
    var h = [pageHead(ui.sqOpen ? '' : statIds() === 'init' ? shortName(p) : pTag(p), backBtn('#stats/' + (ui.lastStats || 'players'), 'Stats'), nav)];
    // Every player's jersey, to jump straight to anyone.
    if (ps.length > 1) h.push('<nav class="pl-rail no-print" aria-label="Players"><div class="pl-strip">' + ps.map(function (x) {
      return '<button data-a="go" data-x="#player/' + x.id + '" class="' + (x.id === p.id ? 'on' : '') + '"' + (x.id === p.id ? ' aria-current="page"' : '') +
        '><b>' + esc(statJersey(x)) + '</b><small>' + esc(shortName(x)) + '</small></button>';
    }).join('') + '</div></nav>');
    // Opens on the overview; Detailed stays on while moving between players.
    var full = !!ui.playerFull, S = statsData();
    h.push('<div class="stat-bar no-print"><div class="seg stat-mode"><button data-a="playerFull" data-x="0" class="' + (full ? '' : 'on') + '">Overview</button>' +
      '<button data-a="playerFull" data-x="1" class="' + (full ? 'on' : '') + '">Detailed stats</button></div><span class="stat-hint">Tap a game to open its report</span>' + idsToggle() + filterSelect() + '</div>');
    h.push('<div class="sx-wrap">' + window.SBStats.player(S, statsCtx(false), p.id, !full) +
      (!full && S.players[p.id] && S.players[p.id].gp ? '<div class="ov-more no-print"><button class="btn pri" data-a="playerFull" data-x="1">Detailed stats ›</button>' +
      '<span>Every stat and team rank, shooting, trends by game, points by quarter, splits, best lineups and the full game log.</span></div>' : '') + '</div>');
    if (ui.drawer === 'print') h.push(printPicker(p.id));
    return h.join('');
  };

  // Print: pick any of the stat sheets; each prints on its own page (wide tables in landscape).
  function printPicker(pid) {
    var sel = ui.printSel || {}, opts = [['overview', 'Overview'], ['team', 'Team summary'], ['players:pergame', 'Players · per game'], ['players:totals', 'Players · totals'],
      ['players:shooting', 'Players · shooting'], ['players:advanced', 'Players · advanced'], ['players:ratings', 'Players · impact'], ['leaders', 'Leaders and highs'], ['lineups', 'Lineups'],
      ['games', 'Game log']];
    if (pid) opts.unshift(['playerov:' + pid, 'This player · one-page summary'], ['player:' + pid, 'This player · every stat']);
    opts.push(['allplayers', 'Every player’s page (one each)']);
    var h = '<p class="note" style="margin-top:0">Covering <b>' + esc(statFilterLabel()) + '</b>. Each sheet prints on its own page.</p><div class="print-pick">' +
      opts.map(function (o) {
        return '<button class="bp' + (sel[o[0]] ? ' on' : '') + '" data-a="printToggle" data-x="' + o[0] + '"><span class="num">' + (sel[o[0]] ? '✓' : '') + '</span><span>' + o[1] + '</span></button>';
      }).join('') + '</div>';
    var n = Object.keys(sel).filter(function (k) { return sel[k]; }).length;
    return sheet('Print stat sheets', h, '<button class="btn ghost" data-a="closeDrawer">Cancel</button><button class="btn pri" data-a="printGo"' + (n ? '' : ' disabled') + '>Print ' +
      (n ? n + ' sheet' + (n === 1 ? '' : 's') : '') + '</button>');
  }

  // ----- Schedule -----
  function seasonSchedule() {
    return meta.schedule.filter(function (x) { return x.seasonId === meta.currentSeasonId; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.time || '') < (b.time || '') ? -1 : 1; });
  }
  // Scheduled games not yet started (or whose game was deleted), from today on.
  function upcoming() {
    var t = today();
    return seasonSchedule().filter(function (x) { return x.date >= t && !(x.gameId && gameById(x.gameId)); });
  }

  // One schedule line. full = the Schedule screen (shows played results and a remove button).
  function schedRow(x, full) {
    var g = x.gameId && gameById(x.gameId), right;
    if (g) {
      var c = C.computeGame(g);
      right = g.status === 'final'
        ? '<button class="btn sm ghost" data-a="' + (locked(g) ? 'lockedGame' : 'go') + '" data-x="#report/' + g.id + '">' + (g.type === 'scrimmage' ? 'Scrimmage ' : c.score.us > c.score.them ? 'W ' : c.score.us < c.score.them ? 'L ' : 'T ') + c.score.us + '–' + c.score.them + '</button>'
        : '<button class="btn sm pri" data-a="go" data-x="#game/' + g.id + '">Resume ' + c.score.us + '–' + c.score.them + '</button>';
    } else {
      right = phoneNow() ? '' : '<button class="btn sm pri" data-a="startScheduled" data-x="' + x.id + '">' + (x.type === 'scrimmage' ? 'Start scrimmage' : 'Start game') + '</button>';
    }
    var armed = ui.armed === 'sch' + x.id;
    // Entered as TBD (a tournament game) and since played: the game knows who it was against.
    var opp = g && /^tbd$/i.test(String(x.opponent || '').trim()) && g.opponent ? g.opponent : x.opponent;
    return '<li class="sch-row"><span class="sch-when"><b>' + esc(R.fmtDate(x.date).replace(/, \d{4}$/, '')) + '</b><small>' + esc(weekday(x.date)) +
      (x.time ? ' · ' + esc(x.time) : '') + '</small></span>' + oppBadge(opp, 'sch') + '<span class="op">' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(opp) +
      (x.type === 'scrimmage' ? ' <span class="tag-scrim">Scrimmage</span>' : '') + (x.location ? '<small>' + esc(x.location) + '</small>' : '') + '</span>' +
      // Scout (upcoming games against a team already played) sits left of Start game, so those line up.
      (!(g && g.status === 'final') && hasPlayed(x.opponent) ? scoutLink(x.opponent) : '') + right +
      (full && !g && !playerAcct ? '<button class="btn sm" data-a="schedEdit" data-x="' + x.id + '">Edit</button>' : '') +
      (full ? '<button class="btn sm danger' + (armed ? ' armed' : '') + '" data-a="rmSched" data-x="' + x.id + '">' + (armed ? 'Confirm' : 'Remove') + '</button>' : '') + '</li>';
  }

  function weekday(isoDate) {
    var p = isoDate.split('-');
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(+p[0], +p[1] - 1, +p[2]).getDay()];
  }

  // First year of the current season ("2026–27" → 2026), for dates written without a year.
  function seasonStartYear() {
    var s = find(meta.seasons, meta.currentSeasonId), y = s && parseInt(s.name, 10);
    if (y > 1900) return y;
    var d = new Date();
    return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  }

  screens.schedule = function () {
    var season = find(meta.seasons, meta.currentSeasonId), list = seasonSchedule(), pv = ui.schedPreview;
    var h = [pageHead('Schedule · ' + season.name, backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd">');
    if (pv) {
      h.push('<h2>Check before adding · ' + pv.rows.length + ' game' + (pv.rows.length === 1 ? '' : 's') + ' found</h2>');
      if (pv.rows.length) {
        h.push('<div class="tw"><table class="st"><thead><tr><th class="l">Date</th><th class="l">Time</th><th class="l">Opponent</th><th class="l">Location</th></tr></thead><tbody>' +
          pv.rows.map(function (x) {
            return '<tr><td class="l">' + esc(weekday(x.date) + ' ' + R.fmtDate(x.date)) + '</td><td class="l">' + esc(x.time) + '</td><td class="l nm">' +
              (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent) + '</td><td class="l">' + esc(x.location) + '</td></tr>';
          }).join('') + '</tbody></table></div>');
      }
      if (pv.dupes) h.push('<p class="note">' + pv.dupes + ' already on the schedule and will be skipped.</p>');
      if (pv.bad.length) {
        h.push('<p class="note"><b>Couldn’t read ' + pv.bad.length + ' line' + (pv.bad.length === 1 ? '' : 's') + '</b> (no date or opponent found):</p><ul class="bad-lines">' +
          pv.bad.slice(0, 8).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + (pv.bad.length > 8 ? '<li>…</li>' : '') + '</ul>');
      }
      h.push('<div class="form">' + (pv.rows.length ? '<button class="btn pri" data-a="schedAdd">Add ' + pv.rows.length + ' game' + (pv.rows.length === 1 ? '' : 's') + '</button>' : '') +
        '<button class="btn ghost" data-a="schedCancel">Cancel</button></div>');
    }
    h.push('<h2>' + list.length + ' scheduled game' + (list.length === 1 ? '' : 's') + '</h2>');
    if (!list.length) h.push('<p class="note">Nothing scheduled yet. Upcoming games show on the home screen with a Start game button.</p>');
    else h.push('<ul class="games sched">' + list.map(function (x) { return schedRow(x, true); }).join('') + '</ul>');
    // Adding games lives in a section at the bottom that opens on demand (open when the schedule is empty).
    var open = !pv && (ui.schedOpen === undefined ? !list.length : ui.schedOpen);
    var se = ui.drawer === 'schedEdit' && find(meta.schedule, ui.schedEditId);
    if (se) {
      h.push(sheet('Edit game', '<form class="form" id="se-form" data-form="editSched">' +
        '<div class="fld xs" style="flex-basis:11rem"><label for="se-date">Date</label><input id="se-date" name="date" type="date" required value="' + esc(se.date) + '"></div>' +
        '<div class="fld xs" style="flex-basis:8rem"><label for="se-time">Time</label><input id="se-time" name="time" placeholder="4:30 PM" autocomplete="off" value="' + esc(se.time || '') + '"></div>' +
        '<div class="fld"><label for="se-opp">Opponent</label><input id="se-opp" name="opponent" required autocomplete="off" value="' + esc(se.opponent) + '"></div>' +
        '<div class="fld xs" style="flex-basis:9rem"><label for="se-side">Side</label><select id="se-side" name="homeAway"><option value="home"' + (se.homeAway === 'away' ? '' : ' selected') + '>Home</option><option value="away"' + (se.homeAway === 'away' ? ' selected' : '') + '>Away</option></select></div>' +
        '<div class="fld xs" style="flex-basis:10rem"><label for="se-type">Type</label><select id="se-type" name="type"><option value="game"' + (se.type === 'scrimmage' ? '' : ' selected') + '>Game</option><option value="scrimmage"' + (se.type === 'scrimmage' ? ' selected' : '') + '>Scrimmage</option></select></div>' +
        '<div class="fld"><label for="se-loc">Location</label><input id="se-loc" name="location" autocomplete="off" value="' + esc(se.location || '') + '"></div></form>',
        '<button class="btn ghost" data-a="closeDrawer">Cancel</button><button class="btn pri" type="submit" form="se-form">Save changes</button>'));
    }
    if (!pv && !playerAcct) {
      h.push('<div class="add-area' + (open ? ' open' : '') + '"><button class="add-toggle" data-a="schedToggle"><span class="pm">' + (open ? '−' : '+') + '</span>' +
        '<b>Add games</b><small>Upload a CSV, paste a schedule, or add one game</small></button>');
      if (open) {
        h.push('<div class="add-body">');
        h.push('<h3 class="add-hd">Upload or paste a schedule</h3><p class="note">Upload a spreadsheet saved as CSV (Google Sheets: File → Download → CSV; Excel: Save As → CSV), ' +
            'or paste the schedule below, one game per line. Columns can be in any order: date, opponent, home/away, location, time. ' +
            'Lines like “Tue Dec 2 @ Trinity 4:30 PM” or “12/5 vs Riverdale” work too.</p>' +
            '<div class="form"><label class="btn" for="sch-file">Upload a file…</label><input id="sch-file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" class="sr" data-schedfile="1"></div>' +
            '<div class="fld" style="margin-top:0.75rem"><label for="sch-text">Or paste it here</label><textarea id="sch-text" rows="6" data-schedtext="1" placeholder="Tue Dec 2 @ Trinity 4:30 PM&#10;Fri Dec 5 vs Riverdale 6:00 PM&#10;1/9/27, Collegiate, Away, Collegiate Gym">' +
            esc(ui.schedText || '') + '</textarea></div><div class="form"><button class="btn pri" data-a="schedRead">Read schedule</button></div>');
        h.push('<h3 class="add-hd">Add one game</h3><form class="form" data-form="addSched">' +
            '<div class="fld xs" style="flex-basis:11rem"><label for="sa-date">Date</label><input id="sa-date" name="date" type="date" required></div>' +
            '<div class="fld xs" style="flex-basis:8rem"><label for="sa-time">Time</label><input id="sa-time" name="time" placeholder="4:30 PM" autocomplete="off"></div>' +
            '<div class="fld"><label for="sa-opp">Opponent</label><input id="sa-opp" name="opponent" required autocomplete="off"></div>' +
            '<div class="fld xs" style="flex-basis:9rem"><label for="sa-side">Side</label><select id="sa-side" name="homeAway"><option value="home">Home</option><option value="away">Away</option></select></div>' +
            '<div class="fld"><label for="sa-loc">Location</label><input id="sa-loc" name="location" autocomplete="off"></div>' +
            '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn pri" type="submit">Add</button></div></form>');
        h.push('</div>');
      }
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  };


  function readSchedule(text) {
    var res = window.SBSchedule.parse(text, seasonStartYear()), have = {};
    seasonSchedule().forEach(function (x) { have[x.date + '|' + x.opponent.toLowerCase()] = true; });
    var fresh = res.rows.filter(function (x) { return !have[x.date + '|' + x.opponent.toLowerCase()]; });
    ui.schedPreview = { rows: fresh, bad: res.bad, dupes: res.rows.length - fresh.length };
    render();
    window.scrollTo(0, 0);
  }

  // ----- Roster -----
  screens.roster = function () {
    var ps = seasonPlayers(), season = find(meta.seasons, meta.currentSeasonId);
    var h = [pageHead('Roster · ' + season.name, backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd">');
    // Player accounts: the list only, each player opening their page.
    if (playerAcct) {
      h.push('<h2>' + ps.length + ' player' + (ps.length === 1 ? '' : 's') + '</h2>');
      if (!ps.length) h.push('<p class="note">No players on the roster yet.</p>');
      else h.push('<ul class="games roster-view">' + ps.map(function (p) {
        return '<li><button data-a="go" data-x="#player/' + p.id + '"><span class="rv-num">' + esc(p.num || initialsOf(p)) + '</span><span class="op">' +
          esc(((p.first || '') + ' ' + (p.last || '')).trim() || 'Player') + '</span><span class="rv-go">Stats ›</span></button></li>';
      }).join('') + '</ul>');
      return h.join('') + '</div>';
    }
    h.push('<h2>' + ps.length + ' player' + (ps.length === 1 ? '' : 's') + '</h2>');
    if (!ps.length) h.push('<p class="note">No players yet. Add each player once below. Names can be hidden on shared reports in Settings.</p>');
    h.push('<ul class="roster">');
    ps.forEach(function (p) {
      h.push('<li><input class="rn" value="' + esc(p.num) + '" placeholder="–" maxlength="2" inputmode="numeric" data-edit="num" data-x="' + p.id + '" aria-label="Jersey">' +
        '<input class="rf" value="' + esc(p.first) + '" data-edit="first" data-x="' + p.id + '" aria-label="First name">' +
        '<input class="rl" value="' + esc(p.last) + '" data-edit="last" data-x="' + p.id + '" aria-label="Last name">' +
        '<input class="re" type="email" value="' + esc(p.email || '') + '" data-edit="email" data-x="' + p.id + '" placeholder="School email (for My stats)" autocomplete="off" aria-label="School email">' +
        '<button class="btn sm danger' + (ui.armed === 'rm' + p.id ? ' armed' : '') + '" data-a="rmPlayer" data-x="' + p.id + '">' +
        (ui.armed === 'rm' + p.id ? 'Confirm remove' : 'Remove') + '</button></li>');
    });
    h.push('</ul>');
    // Adding players lives in a section at the bottom that opens on demand (open when the roster is empty).
    var open = ui.rosterOpen === undefined ? !ps.length : ui.rosterOpen;
    h.push('<div class="add-area' + (open ? ' open' : '') + '"><button class="add-toggle" data-a="rosterToggle"><span class="pm">' + (open ? '−' : '+') + '</span>' +
      '<b>Add players</b><small>One at a time' + (ps.length ? '' : ', or copy last season’s roster') + '</small></button>');
    if (open) {
      h.push('<div class="add-body"><h3 class="add-hd">Add a player</h3><form class="form" data-form="addPlayer">' +
        '<div class="fld xs"><label for="np-num">Jersey</label><input id="np-num" name="num" inputmode="numeric" maxlength="2" autocomplete="off" placeholder="later"></div>' +
        '<div class="fld"><label for="np-first">First name</label><input id="np-first" name="first" autocomplete="off" required></div>' +
        '<div class="fld"><label for="np-last">Last name</label><input id="np-last" name="last" autocomplete="off"></div>' +
        '<div class="fld"><label for="np-email">School email <small>optional</small></label><input id="np-email" name="email" type="email" autocomplete="off" placeholder="for My stats"></div>' +
        '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn pri" type="submit">Add</button></div></form>' +
        '<p class="note">School email: a player who signs in with it gets a <b>My stats</b> button that opens their own page. It isn’t shown anywhere else.</p>' +
        '<p class="note">No jerseys yet? Leave Jersey blank: the player shows with their initials until you type the number in above, and games already played pick it up too.</p>');
      var prev = meta.seasons.filter(function (x) { return x.id !== meta.currentSeasonId; });
      if (!ps.length && prev.length) h.push('<div class="form"><button class="btn" data-a="copyRoster">Copy roster from ' + esc(prev[prev.length - 1].name) + '</button></div>');
      h.push('</div>');
    }
    h.push('</div></div>');
    return h.join('');
  };

  // ----- New game -----
  var draft = null;

  // Jersey numbers this opponent used in earlier games this season (scrimmages too), so a rematch
  // starts with their column ready: { nums: '1 3 7', games: 2 }, or null if we haven't played them.
  function oppKey(name) { return (name || '').trim().toLowerCase(); }

  function pastOppNums(name) {
    var key = oppKey(name), seen = {}, nums = [], n = 0, shown = '';
    if (!key) return null;
    seasonGames().forEach(function (g) {
      if (oppKey(g.opponent) !== key) return;
      n++; shown = shown || g.opponent.trim();
      (g.oppNums || []).concat((g.events || []).filter(function (e) { return e.tm === 'them' && e.p; }).map(function (e) { return e.p; }))
        .forEach(function (x) { if (!seen[x]) { seen[x] = true; nums.push(x); } });
    });
    if (!nums.length) return null;
    nums.sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); });
    return { nums: nums.join(' '), games: n, name: shown };
  }

  // Fills in their numbers when the opponent is one we've played. Numbers you typed yourself are
  // kept; a filled-in list you edited is kept for that opponent but replaced if you change the opponent.
  // Returns the note to show under the field ('' when nothing was filled in).
  function autofillOpp() {
    var key = oppKey(draft.opponent), e = draft.oppEdited;
    if (e && (!e.fromAuto || e.key === key)) return e.fromAuto ? draft.oppNote || '' : '';
    draft.oppEdited = null;
    var past = pastOppNums(draft.opponent);
    draft.oppNumsText = past ? past.nums : '';
    draft.oppAuto = draft.oppNumsText;
    return draft.oppNote = past ? 'Filled in from ' + (past.games === 1 ? 'the earlier game' : past.games + ' earlier games') + ' vs ' + past.name +
      ' this season. Remove anyone who isn’t playing; new numbers can be added during the game.' : '';
  }
  // Their numbers on New game: a number pad (no keyboard needed), the numbers so far as chips (tap one
  // to remove it), and a count next to our roster size. Stored as text in draft.oppNumsText.
  function oppPadHtml(note) {
    var nums = parseNums(draft.oppNumsText).sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); }), kp = ui.oppKp || '', mine = seasonPlayers().length;
    var keys = '';
    for (var d = 1; d <= 9; d++) keys += '<button data-a="oppKey" data-x="' + d + '">' + d + '</button>';
    keys += '<button class="fn" data-a="oppKey" data-x="back" aria-label="Delete digit">⌫</button><button data-a="oppKey" data-x="0">0</button>' +
      '<button class="add" data-a="oppKey" data-x="add"' + (kp ? '' : ' disabled') + '>Add</button>';
    return '<div class="opp-pad"><div class="opp-disp' + (kp ? '' : ' empty') + '">#<b>' + (esc(kp) || '–') + '</b></div><div class="opp-keys">' + keys + '</div></div>' +
      '<div class="opp-list">' + (hasPlayed(draft.opponent) ? '<button class="btn sm ghost sc-link" data-a="go" data-x="#scout/' + encodeURIComponent(draft.opponent.trim()) +
        '">Scouting report: ' + esc(draft.opponent.trim()) + ' ›</button>' : '') + '<div class="opp-count"><b>' + nums.length + '</b><span>number' + (nums.length === 1 ? '' : 's') + ' entered</span>' +
      '<em>' + esc(meta.team.name) + ' roster: ' + mine + '</em></div>' +
      (nums.length ? '<div class="opp-chips">' + nums.map(function (n) {
        return '<button class="opp-chip' + (ui.oppFlash === n ? ' flash' : '') + '" data-a="oppRemove" data-x="' + esc(n) + '" aria-label="Remove number ' + esc(n) + '">#' + esc(n) + '<i>×</i></button>';
      }).join('') + '</div><button class="btn sm ghost" data-a="oppClear">Clear all</button>'
        : '<p class="note">Tap their number on the pad, then <b>Add</b> (or type it and press Enter on a keyboard). Tap a number here to remove it.</p>') +
      '<p class="note" id="ng-nums-note">' + esc(note || 'Entering their numbers now sets up their column before tip-off. You can still add numbers during the game.') + '</p></div>';
  }
  // Redraws just the pad and chips (keeps the page and anything being typed where they are).
  function refreshOppPad(note) {
    var el = document.getElementById('opp-entry');
    if (el) el.innerHTML = oppPadHtml(note === undefined ? autofillOpp() : note);
  }
  function oppNumsEdited() { draft.oppEdited = { key: oppKey(draft.opponent), fromAuto: !!draft.oppAuto }; }

  screens['new'] = function () {
    var ps = seasonPlayers();
    if (!draft) draft = { opponent: '', date: today(), location: '', homeAway: 'home', starters: [] };
    var oppNote = autofillOpp();
    var h = [pageHead('New game', backBtn('#home', 'Home'),
      '<button class="btn pri" data-a="startGame"' + (ps.length ? '' : ' disabled') + '>' + (draft.type === 'scrimmage' ? 'Start scrimmage' : 'Start game') + '</button>')];
    h.push('<div class="pg-bd">');
    if (!ps.length) {
      h.push('<div class="empty-state">Your roster is empty.<br><button class="btn pri" data-a="go" data-x="#roster">Add players</button></div></div>');
      return h.join('');
    }
    h.push('<h2>Game</h2><div class="form">');
    h.push('<div class="fld xs" style="flex-basis:16rem"><span class="lab">Type</span><div class="seg">' +
      '<button data-a="draftType" data-x="game" class="' + (draft.type !== 'scrimmage' ? 'on' : '') + '">Game</button>' +
      '<button data-a="draftType" data-x="scrimmage" class="' + (draft.type === 'scrimmage' ? 'on' : '') + '">Scrimmage</button></div></div>');
    h.push('<div class="fld"><label for="ng-opp">Opponent</label><input id="ng-opp" list="opps" data-draft="opponent" value="' + esc(draft.opponent) + '" autocomplete="off" placeholder="e.g. Riverdale">' +
      '<datalist id="opps">' + meta.opponents.map(function (o) { return '<option value="' + esc(o.name) + '">'; }).join('') + '</datalist></div>');
    h.push('<div class="fld xs" style="flex-basis:11rem"><label for="ng-date">Date</label><input id="ng-date" type="date" data-draft="date" value="' + esc(draft.date) + '"></div>');
    h.push('<div class="fld"><label for="ng-loc">Location</label><input id="ng-loc" data-draft="location" value="' + esc(draft.location) + '" placeholder="Gym"></div>');
    h.push('<div class="fld xs" style="flex-basis:12rem"><span class="lab">Side</span><div class="seg">' +
      '<button data-a="draftSide" data-x="home" class="' + (draft.homeAway === 'home' ? 'on' : '') + '">Home</button>' +
      '<button data-a="draftSide" data-x="away" class="' + (draft.homeAway === 'away' ? 'on' : '') + '">Away</button></div></div>');
    h.push('</div>');
    h.push('<h2>Their jersey numbers <small>optional</small></h2><div class="opp-entry" id="opp-entry">' + oppPadHtml(oppNote) + '</div>');
    h.push('<h2>Starters · ' + draft.starters.length + ' of 5</h2><div class="pick">');
    ps.forEach(function (p) {
      var on = draft.starters.indexOf(p.id) >= 0;
      h.push('<button class="bp' + (on ? ' on' : '') + '" data-a="draftStarter" data-x="' + p.id + '"><span class="num">' + esc(jerseyOf(p)) +
        '</span><span>' + esc(shortName(p)) + '</span></button>');
    });
    h.push('</div>');
    var noNum = ps.filter(function (p) { return !p.num; }).length;
    if (noNum) h.push('<p class="note">' + (noNum === 1 ? '1 player doesn’t' : noNum + ' players don’t') + ' have a jersey number yet, so they show with initials. Add numbers in Roster whenever you have them; this game updates too.</p>');
    if (draft.type === 'scrimmage') {
      // Quick setup: the usual choices up front, everything else under More options.
      var sr = draft.rules;
      h.push('<h2>Scrimmage setup</h2><div class="form rules"><div class="fld xs" style="flex-basis:20rem"><span class="lab">Quarters</span><div class="seg">' +
        [4, 5, 6, 8].map(function (n) { return '<button data-a="draftPeriods" data-x="' + n + '" class="' + (sr.periods === n ? 'on' : '') + '">' + n + '</button>'; }).join('') +
        '</div></div><div class="fld xs" style="flex-basis:9.5rem"><label for="sq-min">Minutes each</label><input id="sq-min" type="number" min="0" inputmode="numeric" data-drule="periodMinutes" value="' +
        sr.periodMinutes + '"></div></div>');
      h.push('<p class="note">' + rulesSummary(sr) + '. Doesn’t count toward the season record or stats. You can add quarters during the scrimmage.</p>');
      h.push(ui.moreRules ? rulesForm(sr, 'data-drule') : '<button class="btn sm ghost" data-a="moreRules">More options</button>');
      h.push('</div>');
      return h.join('');
    }
    h.push('<h2>Rules</h2>');
    if (draft.rules) {
      h.push(rulesForm(draft.rules, 'data-drule') + '<p class="note">These apply to this game only. ' +
        '<button class="btn sm ghost" data-a="draftRules" data-x="off">Use the usual rules</button></p>');
    } else {
      h.push('<p class="note">' + rulesSummary(C.copyRules(meta.settings.rules)) + '</p>' +
        '<button class="btn sm" data-a="draftRules" data-x="on">Change rules for this game</button>');
    }
    h.push('</div>');
    return h.join('');
  };

  // ----- Live game -----
  screens.game = function () {
    var g = gameById(route.id), c = C.computeGame(g), r = c.rules, wide = ui.wide, vo = viewOnly(g);
    var h = ['<div class="lv' + (wide ? ' wide' : '') + (vo ? ' view-only' : '') + '">'];
    h.push('<header class="lv-top">');
    h.push('<button class="lv-home" data-a="go" data-x="#home"><span class="ic">☰</span>Games</button>');
    if (fsAvailable()) h.push('<button class="lv-fs" data-a="fullscreen"><span class="fs-ic"></span>' + (fsActive() ? 'Exit' : 'Full') + '</button>');
    h.push(teamBlock('us', meta.team.name, c));
    // When each period is scored on its own, its score sits under the period; the big scores stay game totals.
    h.push('<button class="lv-q" data-a="drawer" data-x="quarter"><span class="num">' + C.periodLabel(g.quarter, r) + '</span><small>' +
      (g.clutch ? '<b class="ck-tag">CLUTCH</b>' : r.scoreResets ? (r.periods === 2 ? 'HALF ' : 'QTR ') + (c.byPeriod.us[g.quarter - 1] || 0) + '–' + (c.byPeriod.them[g.quarter - 1] || 0) : 'PERIOD') + '</small></button>');
    h.push(teamBlock('them', g.opponent, c));
    h.push('<button class="lv-undo" data-a="undo"' + (g.events.length ? '' : ' disabled') + '><span class="ic">↶</span>Undo</button>');
    h.push('</header>');

    h.push('<main class="lv-main"><section class="lv-left">');
    if (wide) {
      // Both teams at once: tapping a player on either side switches the pad to that team.
      // The header buttons switch it without picking anyone (e.g. a team foul with no number).
      h.push('<div class="col us' + (ui.side === 'us' ? ' on' : '') + '"><button class="col-hd" data-a="side" data-x="us">' + esc(meta.team.name) +
        '</button>' + ourCards(g, c) + '</div>');
      h.push('<div class="col them' + (ui.side === 'them' ? ' on' : '') + '"><button class="col-hd" data-a="side" data-x="them">' + esc(g.opponent) +
        '</button>' + oppRows(g, c) + '</div>');
    } else {
      h.push('<div class="tabs"><button data-a="side" data-x="us" class="' + (ui.side === 'us' ? 'on' : '') + '">' + esc(meta.team.name) +
        '</button><button data-a="side" data-x="them" class="' + (ui.side === 'them' ? 'on' : '') + '">' + esc(g.opponent) + '</button></div>');
      h.push(ui.side === 'us' ? ourCards(g, c) : oppChips(g, c));
    }
    h.push('</section><section class="lv-pad' + (g.clutch ? ' clutch-on' : '') + '" data-pad="1">');
    h.push(padHead(g, c));
    h.push(ui.side === 'us' ? ourPad(g) : oppPad());
    h.push('</section></main>');

    var touring = ui.tour && ui.tour.gid === g.id;
    // Practicing: the guide takes the place of Subs and Box score, beside the last play.
    // Roster for the other book: highlighted until the first play, when the other table usually copies it.
    var early = !g.events.some(function (e) { return e.t !== 'sub'; });
    if (touring) h.push('<footer class="lv-bot touring"><button class="btn" data-a="drawer" data-x="log">Play log</button>' + tourBox(g) + lastLine(g) + '</footer>');
    else h.push('<footer class="lv-bot"><button class="btn" data-a="drawer" data-x="bench">Subs</button>' +
      '<button class="btn' + (early ? ' pri' : '') + '" data-a="drawer" data-x="roster">Roster</button>' +
      '<button class="btn" data-a="drawer" data-x="log">Play log</button>' +
      (ui.timer && ui.timer.game === g.id ? timerChip(g) : lastLine(g)) +
      '<button class="btn" data-a="drawer" data-x="box">Box score</button></footer>');
    h.push('</div>');
    if (vo && readOnlyNow()) {
      var vsc = scorerOf(g);
      if (ui.voHidden !== g.id) h.push('<div class="vo-bar"><span class="vo-dot"></span><span><b>View only</b> · ' + (vsc ? esc(vsc.name || 'Another device') + ' is scoring this game · updated ' + agoText(vsc.at) : 'watching this game live') + '</span>' +
        '<button class="vn-x" data-a="hideVoBar" data-x="' + g.id + '" aria-label="Close">×</button></div>');
    } else if (vo) {
      var sc = scorerOf(g), armed = ui.armed === 'takeover';
      h.push('<div class="vo-bar"><span class="vo-dot"></span><span><b>View only</b> · ' + esc(sc.name || 'Another device') + (sc.who ? ' <small>(' + esc(sc.who) + ')</small>' : '') +
        ' is scoring this game · updated ' + agoText(sc.at) + '</span><button class="btn sm' + (armed ? ' danger armed' : ' pri') + '" data-a="takeOver">' +
        (armed ? 'Tap again to take over' : 'Take over scoring') + '</button></div>');
    }
    if (ui.drawer) h.push(drawer(g, c));
    return h.join('');
  };

  // Scrimmage rules (no bonus, unlimited timeouts) keep the same look as a real game, so a
  // scrimmage doubles as practice: 5 team-foul boxes and the usual pips, just never limiting.
  function teamBlock(tm, name, c) {
    var fouls = c.currentFouls[tm], r = c.rules, left = c.timeoutsLeft[tm], h = [], i;
    var nBox = r.bonusAt > 0 ? r.bonusAt : 5;
    var boxes = '<span class="boxes">';
    for (i = 0; i < nBox; i++) boxes += '<span class="box' + (i < fouls ? ' on' : '') + '"></span>';
    boxes += '</span>' + (fouls > nBox ? '<span>+' + (fouls - nBox) + '</span>' : '');
    var full = left.full, short = left.short;
    if (r.timeoutsUnlimited) {
      full = Math.max(0, c.timeoutsAllot.full - c.timeoutsUsed[tm].full);
      short = Math.max(0, c.timeoutsAllot.short - c.timeoutsUsed[tm].short);
    }
    var pips = '<span class="pips">';
    for (i = 0; i < c.timeoutsAllot.full; i++) pips += '<span class="pip' + (i < full ? ' on' : '') + '"></span>';
    for (i = 0; i < c.timeoutsAllot.short; i++) pips += '<span class="pip s' + (i < short ? ' on' : '') + '"></span>';
    var to = 'TO ' + pips + '</span><span>' + (r.timeoutsUnlimited ? '∞' : full + '+' + short) + '</span>';
    // Head coach's technicals at a glance: "HC 1T", "HC 1+1T" (direct + from the bench), "HC OUT".
    var cs = C.coachStatus(c.staff[tm], r), hc = '';
    if (cs.total) hc = ' <span class="tag-coach' + (cs.out ? ' out' : cs.next ? ' warn' : '') + '">' +
      (cs.out ? 'HC OUT' : 'HC ' + cs.direct + (cs.indirect ? '+' + cs.indirect : '') + 'T') + '</span>';
    h.push('<div class="tm ' + tm + '"><span class="tm-score">' + c.score[tm] + '</span><div class="tm-info">');
    h.push('<span class="tm-name">' + (tm === 'us' ? '<img class="ob tm-ob" src="' + LOGO + '" alt="">' : oppBadge(name, 'tm-ob')) + esc(name) + hc + '</span>');
    // Shown on the team that shoots: BONUS once the other side reaches the bonus foul,
    // "1 TO BONUS" when their next foul gets there.
    var bonus = c.inDoubleBonus[tm] ? '<span class="bonus">DOUBLE BONUS</span>' : c.inBonus[tm] ? '<span class="bonus">BONUS</span>' :
      c.shooting[tm] ? '<span class="bonus next">1 TO BONUS</span>' : '';
    h.push('<span class="tm-row"><span>FOULS ' + fouls + '</span>' + boxes + bonus + '</span>');
    h.push('<button class="tm-to" data-a="drawer" data-x="to-' + tm + '">' + to + '</button>');
    h.push('</div></div>');
    return h.join('');
  }

  // With no foul-out limit (scrimmages) the usual 5 boxes still show, with "+2" past five.
  function foulBoxes(pf, rules, tf, ff) {
    var n = rules.foulOut > 0 ? rules.foulOut : 5, s = '<span class="boxes">';
    for (var i = 0; i < n; i++) s += '<span class="box' + (i < pf ? ' on' : '') + '"></span>';
    return s + '</span>' + (pf > n ? '<span class="pf-over num">+' + (pf - n) + '</span>' : '') + (tf ? '<span class="tag-t">' + tf + 'T</span>' : '') +
      (ff ? '<span class="tag-t">' + ff + 'F</span>' : '');
  }

  // Footer: the last play. Right after a play it's highlighted for a moment with an Undo next to it, and the same
  // play recorded again in a row shows a count, "(2)", "(3)", so a repeat never looks like nothing happened.
  var LAST_FRESH = 1600, LAST_UNDO = 6000, lastTimer = null;
  function sameEvent(a, b) { return a.tm === b.tm && a.p === b.p && a.t === b.t && a.v === b.v && !a.gr === !b.gr && !a.cl === !b.cl && a.w === b.w; }
  function lastLine(g) {
    var ev = g.events, last = ev[ev.length - 1];
    if (!last) return '<div class="last">Tap a player, then what they did (or the stat first, then the player).</div>';
    var run = 1;
    for (var i = ev.length - 2; i >= 0 && sameEvent(ev[i], last); i--) run++;
    var age = ui.lastAt && ui.lastSeq === last.s ? Date.now() - ui.lastAt : Infinity;
    return '<div class="last' + (age < LAST_FRESH ? ' fresh' : '') + '"' + (age < LAST_FRESH ? ' style="animation-delay:-' + Math.round(age) + 'ms"' : '') + '>' +
      '<span class="txt">Last: <b>' + esc(describe(last, g)) + '</b>' + (run > 1 ? ' <b class="run">(' + run + ')</b>' : '') + '</span>' +
      (age < LAST_UNDO && last.t !== 'sub' ? '<button class="btn sm last-undo" data-a="undo">Undo</button>' : '') + '</div>';
  }
  // Called for every new play: highlight it, then redraw once the Undo next to it should go.
  function noteLast(e) {
    ui.lastAt = Date.now(); ui.lastSeq = e.s;
    clearTimeout(lastTimer);
    lastTimer = setTimeout(function () {
      var a = document.activeElement;
      if (route.name === 'game' && !(a && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) render();
    }, LAST_UNDO + 50);
  }

  function outTag(l, rules) {
    var why = C.outReason(l, rules);
    return why ? '<span class="tag-out">' + (why === 'ejected' ? 'EJECTED' : 'FOULED OUT') + '</span><br>' : '';
  }
  // One away from fouling out or being ejected: said in words, not just the amber color.
  function warnTag(l, rules) {
    if (C.outReason(l, rules)) return '';
    var w = [];
    if (rules.foulOut > 1 && l.pf === rules.foulOut - 1) w.push('1 MORE FOUL = OUT');
    else if (rules.techOut > 1 && l.tf === rules.techOut - 1) w.push('1 MORE TECH = OUT');
    else if (rules.flagrantOut > 1 && l.ff === rules.flagrantOut - 1) w.push('1 MORE FLAG = OUT');
    return w.length ? ' <span class="tag-warn">' + w[0] + '</span>' : '';
  }

  // One message for everything a foul changed, so warnings never replace each other.
  function foulNotice(name, l, rules, wasTech, ours, wasFlagrant) {
    var why = C.outReason(l, rules), sub = ours ? ' Make a sub.' : '';
    if (why === 'ejected') return name + ' is ejected (' + (rules.techOut > 0 && l.tf >= rules.techOut ? l.tf + ' technicals' : l.ff > 1 ? l.ff + ' flagrant fouls' : 'flagrant foul') + ').' + sub;
    if (wasFlagrant) return name + ': flagrant foul' + (l.ff > 1 ? ' (' + l.ff + ')' : '') + '. Two free throws.';
    if (why === 'fouled') return name + ' has fouled out.' + sub;
    var out = [];
    if (wasTech && rules.techOut > 1 && l.tf === rules.techOut - 1) out.push(name + ' has ' + l.tf + ' technical' + (l.tf > 1 ? 's' : '') + '. One more is an ejection.');
    if (l.pf === rules.foulOut - 1) out.push(name + ' has ' + l.pf + ' fouls.');
    return out.join(' ');
  }

  function ourCards(g, c) {
    var h = ['<div class="cards' + (ui.pend ? ' want' : '') + '">'], i;
    for (i = 0; i < 5; i++) {
      var id = g.onCourt[i];
      if (!id) { h.push('<button class="card empty" data-a="drawer" data-x="bench">+ Put a player in</button>'); continue; }
      var p = player(id) || R.findPlayer(g, meta, id) || { num: '?', first: '?' };
      var l = c.players[id] || C.emptyLine(), st = C.foulState(l.pf, c.rules, l.tf, l.ff);
      var cls = 'card' + (ui.sel === id ? ' sel' : '') + (st === 'warn' ? ' warn' : '') + (st === 'out' ? ' out' : '') +
        (ui.flash === id ? ' hit' : '');
      h.push('<button class="' + cls + '" data-a="pick" data-x="' + id + '"' + (ui.flash === id ? ' data-flash="1"' : '') + '>' +
        '<span class="jr">' + esc(jerseyOf(p)) + '</span><span class="nm"><b>' + esc(shortName(p)) + '</b>' + (warnTag(l, c.rules) ? '<small class="wline">' + warnTag(l, c.rules) + '</small><small style="display:none">' : '<small>') + 'FG ' + l.fgm + '/' + l.fga +
        ' · 3P ' + l.tpm + '/' + l.tpa + ' · FT ' + l.ftm + '/' + l.fta + ' · REB ' + (l.oreb + l.dreb) + '</small></span>' +
        '<span class="' + (st === 'warn' ? 'warn' : st === 'out' ? 'out' : '') + '">' + outTag(l, c.rules) +
        foulBoxes(l.pf, c.rules, l.tf, l.ff) + '</span><span class="pts">' + l.pts + '<small>PTS</small></span></button>');
    }
    h.push('</div>');
    return h.join('');
  }

  // Wide layout: the opponent as one row per number, shaped like our player cards
  // (jersey | fouls and made shots | points). We only record their makes, so no attempts.
  // Rows shrink to fit the column; past 8 numbers they switch to a slim single line so about
  // 12 fit without scrolling.
  function oppRows(g, c) {
    var nums = (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); });
    // Numbers stay in jersey order (they never move); past 10 they go in two columns so 15–20 fit without scrolling.
    var h = ['<div class="opp-rows' + (nums.length > 10 ? ' grid2' : nums.length > 8 ? ' dense' : '') + '">'], lastN = lastOppNum(g);
    nums.forEach(function (n) {
      var l = c.opp[n] || C.emptyLine(), st = C.foulState(l.pf, c.rules, l.tf, l.ff);
      var cls = 'card' + (ui.side === 'them' && ui.oppSel === n ? ' osel' : '') + (st === 'warn' ? ' warn' : '') + (st === 'out' ? ' out' : '') + (n === lastN ? ' recent' : '');
      h.push('<button class="' + cls + '" data-a="oppPick" data-x="' + esc(n) + '"><span class="jr">' + esc(n) + '</span>' +
        '<span class="nm"><span class="' + (st === 'warn' ? 'warn' : st === 'out' ? 'out' : '') + '">' + outTag(l, c.rules) +
        foulBoxes(l.pf, c.rules, l.tf, l.ff) + '</span><small>FG ' + l.fgm + ' · 3P ' + l.tpm + ' · FT ' + l.ftm + '</small></span>' +
        '<span class="pts">' + l.pts + '<small>PTS</small></span></button>');
    });
    var tl = c.opp[''] || C.emptyLine();
    h.push('<button class="card fixed' + (ui.side === 'them' && ui.oppSel === null ? ' osel' : '') + '" data-a="oppPick" data-x="">' +
      '<span class="jr">–</span><span class="nm"><b>Team</b><small>no number</small></span><span class="pts">' + tl.pts + '<small>PTS</small></span></button>');
    h.push('<button class="card empty fixed" data-a="drawer" data-x="keypad">+ Add a number</button>');
    h.push('</div>');
    return h.join('');
  }

  // The opponent number in their most recent play (marked so it's easy to find again).
  function lastOppNum(g) {
    for (var i = g.events.length - 1; i >= 0; i--) { var e = g.events[i]; if (e.tm === 'them' && e.p) return String(e.p); }
    return null;
  }
  function oppChips(g, c) {
    var nums = (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); });
    var h = ['<div class="opp' + (nums.length > 10 ? ' many' : '') + '">'], lastN = lastOppNum(g);
    nums.forEach(function (n) {
      var l = c.opp[n] || C.emptyLine(), st = C.foulState(l.pf, c.rules, l.tf, l.ff);
      h.push('<button class="chip' + (ui.oppSel === n ? ' sel' : '') + (st === 'warn' ? ' warn' : '') + (st === 'out' ? ' out' : '') + (n === lastN ? ' recent' : '') + '" data-a="oppPick" data-x="' + esc(n) + '">' +
        '<span class="num">' + esc(n) + '</span><small>' + l.pts + ' pts</small><span class="' + (st === 'warn' ? 'warn' : st === 'out' ? 'out' : '') + '">' +
        foulBoxes(l.pf, c.rules, l.tf, l.ff) + '</span></button>');
    });
    var tl = c.opp[''] || C.emptyLine();
    h.push('<button class="chip team' + (ui.oppSel === null && ui.side === 'them' ? ' sel' : '') + '" data-a="oppPick" data-x=""><span class="num">TEAM</span><small>' + tl.pts + ' pts</small><small>no number</small></button>');
    h.push('<button class="chip add" data-a="drawer" data-x="keypad">+ Number</button>');
    h.push('</div>');
    return h.join('');
  }

  // A player button in the prompt strip: the jersey number with initials under it (initials alone without a number).
  function pickLabel(p) {
    var ini = ((p.first || '').charAt(0) + (p.last || '').charAt(0)).toUpperCase();
    return p.num ? '<b>' + esc(p.num) + '</b>' + (ini ? '<small>' + esc(ini) + '</small>' : '') : '<b>' + esc(ini || '?') + '</b>';
  }
  function padHead(g, c) {
    // After a foul: who shoots the free throws (skippable; any other play clears it).
    // Before the bonus, most fouls aren't shot: ask first.
    if (ui.prompt && ui.prompt.k === 'ftWho' && ui.prompt.ask) {
      return '<div class="pad-head ask"><span class="lbl">' + (ui.prompt.tm === 'us' ? 'Fouled on a shot?' : 'Their shooting foul?') + '</span>' +
        '<button class="qk ft-y" data-a="ftYes">Yes</button><button class="qk no" data-a="promptSkip">No</button></div>';
    }
    if (ui.prompt && ui.prompt.k === 'ftWho') {
      var pw = ui.prompt, hw = ['<div class="pad-head ask"><span class="lbl">' + (pw.tm === 'us' ? '' : esc(g.opponent) + ' ') +
        (pw.flag ? 'flagrant, 2 shots · who shoots?' : pw.bonus ? 'Bonus · who shoots?' : 'Who shoots?') + '</span>'];
      if (pw.tm === 'us') g.onCourt.filter(Boolean).forEach(function (id) {
        hw.push('<button class="qk pk" data-a="ftWho" data-x="' + id + '">' + pickLabel(player(id) || {}) + '</button>');
      });
      else {
        // Their numbers are the chips in their column: tap the shooter there.
        hw[0] = hw[0].replace('who shoots?', 'tap their shooter').replace('Who shoots?', 'tap their shooter');
        hw.push('<button class="qk" data-a="ftWho" data-x="-" style="font-family:var(--f-body);font-size:.8rem">No #</button>');
      }
      hw.push('<button class="qk no" data-a="promptSkip">No shots</button></div>');
      return hw.join('');
    }
    // Each free throw in turn: made or missed. The “of 2” button changes the number of shots.
    if (ui.prompt && ui.prompt.k === 'fts') {
      var pf = ui.prompt, who = pf.tm === 'us' ? pTag(player(pf.p)) : g.opponent + (pf.p ? ' #' + pf.p : '');
      return '<div class="pad-head ask ft"><span class="lbl">' + esc(who) + ' <em>· free throw ' + pf.i + '</em></span>' +
        '<button class="qk ft-n" data-a="ftCount">of ' + (pf.oneAndOne ? '1+1' : pf.n) + '</button>' +
        '<button class="qk ft-y" data-a="ftShot" data-x="1">Made</button><button class="qk ft-x" data-a="ftShot" data-x="0">Missed</button>' +
        '<button class="qk no" data-a="promptSkip">Stop</button></div>';
    }
    // Scrimmage: was that +1 a real free throw, or the point(s) for being fouled on a shot?
    if (ui.prompt && ui.prompt.k === 'ft') {
      var s = ui.prompt.s, txt = 'style="font-family:var(--f-body);font-size:.85rem"';
      return '<div class="pad-head ask"><span class="lbl">Free throw?</span>' +
        '<button class="qk" data-a="promptSkip" ' + txt + '>Free throw</button>' +
        '<button class="qk" data-a="ftConvert" data-x="' + s + ':1" ' + txt + '>Point only</button>' +
        '<button class="qk" data-a="ftConvert" data-x="' + s + ':2" ' + txt + '>2 points</button></div>';
    }
    if (ui.prompt) {
      var pr = ui.prompt, others = g.onCourt.filter(function (id) { return id && id !== pr.p; });
      var label = pr.k === 'ast' ? 'Assist?' : pr.k === 'dreb' ? 'Our rebound?' : 'Rebound?';
      var list = pr.k === 'ast' ? others : g.onCourt.filter(function (id) { return id; });
      var h = ['<div class="pad-head ask"><span class="lbl">' + label + '</span>'];
      list.forEach(function (id) {
        var p = player(id) || {};
        h.push('<button class="qk pk" data-a="promptPick" data-x="' + id + '">' + pickLabel(p) + '</button>');
      });
      if (pr.k === 'reb' || pr.k === 'dreb') h.push('<button class="qk" data-a="promptPick" data-x="them" style="font-family:var(--f-body);font-size:.8rem">Theirs</button>');
      h.push('<button class="qk no" data-a="promptSkip">' + (pr.k === 'ast' ? 'No assist' : 'Skip') + '</button></div>');
      return h.join('');
    }
    if (ui.msg) return '<div class="pad-head msg"><span class="lbl">' + esc(ui.msg) + '</span></div>';
    if (ui.pend && ui.side === 'us') {
      return '<div class="pad-head pend"><span class="lbl">Select a player for <b>' + esc(KEY_LABEL[ui.pend.a + '|' + ui.pend.x] || 'that') + '</b></span>' +
        '<button class="qk no" data-a="pendCancel">Cancel</button></div>';
    }
    if (ui.side === 'us') {
      var p = ui.sel ? player(ui.sel) : null;
      return '<div class="pad-head"><span class="lbl">' + (p ? esc(pTag(p)) + ' <em>— what happened?</em>'
        : '<em>Tap a player, then what they did · TECH now = coach or bench technical</em>') + '</span></div>';
    }
    return '<div class="pad-head"><span class="lbl">' + esc(g.opponent) + ' ' + (ui.oppSel ? '#' + esc(ui.oppSel) + ' <em>— what happened?</em>'
      : '<em>team (no number) — what happened? · TECH = coach or bench technical</em>') + '</span></div>';
  }

  // Each key's label, so a key waiting for its player can be named ("Select a player for Made 2").
  var KEY_LABEL = {};
  function key(a, x, big, small, cls) {
    KEY_LABEL[a + '|' + x] = small.replace(/ · .*/, '');
    var wait = ui.pend && ui.pend.a === a && ui.pend.x === x;
    return '<button class="k ' + (cls || '') + (wait ? ' pend' : '') + '" data-a="' + a + '" data-x="' + x + '"><b>' + big + '</b><small>' + small + '</small></button>';
  }

  // Five rows: shots, misses, rebounds and the rest, the extra plays (defensive fast break stop, charge,
  // grenade, clutch shot), then fouls (FOUL double width). Grenade and clutch shot ask what the shot was.
  // A clutch shot can only happen in the last regulation period (Q4, or the 2nd half) or overtime.
  function clutchOk(g) { return !!g && g.quarter >= ((g.rules && g.rules.periods) || 4); }
  // Clutch time can be on only in the last period or overtime, with the game within CLUTCH_MARGIN (8).
  function clutchGap(g) { var c = C.computeGame(g); return Math.abs(c.score.us - c.score.them); }
  function clutchCan(g) { return clutchOk(g) && clutchGap(g) <= C.CLUTCH_MARGIN; }
  // After a basket: more than 8 apart ends clutch time by itself.
  function clutchCheck(g) {
    if (g.clutch && !clutchCan(g)) { g.clutch = false; toast('Clutch time is off: the game is more than ' + C.CLUTCH_MARGIN + ' apart.', 4000); }
  }
  function ourPad(g) {
    var cOk = clutchOk(g), last = g && g.rules && g.rules.periods === 2 ? '2nd half' : 'Q4';
    return '<div class="pad five">' +
      key('act', 'make:2', '+2', 'Made 2', 'make') + key('act', 'make:3', '+3', 'Made 3', 'make') +
      key('act', 'make:1', '+1', 'Made FT', 'make') + key('act', 'ast:', 'AST', 'Assist', 'stat') +
      key('act', 'miss:2', '×2', 'Missed 2', 'miss') + key('act', 'miss:3', '×3', 'Missed 3', 'miss') +
      key('act', 'miss:1', '×1', 'Missed FT', 'miss') + key('act', 'stl:', 'STL', 'Steal', 'stat') +
      key('act', 'reb:o', 'OREB', 'Off. rebound', 'stat') + key('act', 'reb:d', 'DREB', 'Def. rebound', 'stat') +
      key('act', 'blk:', 'BLK', 'Block', 'stat') + key('act', 'to:', 'TO', 'Turnover', 'stat') +
      key('act', 'dstop:', 'STOP', 'Fast break stop', 'stat') +
      key('act', 'chg:', 'CHG', 'Took a charge', 'stat') + key('shotAsk', 'grenade', 'GRENADE', 'Made 3 · 2 · or missed', 'stat long') +
      (g && g.clutch ? key('clutchToggle', '', 'CLUTCH', 'On · tap to end', 'clutch on long')
        : !cOk ? key('clutchToggle', '', 'CLUTCH', last + ' and OT only', 'stat long off')
        : clutchGap(g) > C.CLUTCH_MARGIN ? key('clutchToggle', '', 'CLUTCH', 'Within ' + C.CLUTCH_MARGIN + ' only', 'stat long off')
        : key('clutchToggle', '', 'CLUTCH', 'Turn on clutch time', 'clutch long')) +
      key('act', 'foul:p', 'FOUL', 'Personal foul', 'foul wide') + key('act', 'foul:t', 'TECH', 'Technical', 'foul') +
      key('act', 'foul:f', 'FLAG', 'Flagrant foul', 'foul') +
      '</div>';
  }

  function oppPad() {
    return '<div class="pad">' +
      key('oppAct', 'make:2', '+2', 'Made 2', 'make') + key('oppAct', 'make:3', '+3', 'Made 3', 'make') +
      key('oppAct', 'make:1', '+1', 'Made FT', 'make') + key('drawer', 'keypad', '#', 'New number', 'stat') +
      key('oppAct', 'foul:p', 'FOUL', 'Personal foul', 'foul') + key('oppAct', 'foul:f', 'FLAG', 'Flagrant foul', 'foul') + key('oppAct', 'foul:t', 'TECH', 'Technical', 'foul') +
      key('side', 'us', '‹', 'Back to ' + esc(meta.team.short || 'us'), 'stat') +
      '</div>';
  }

  // ----- Drawers -----
  function sheet(title, body, foot, small) {
    return '<div class="scrim" data-a="closeDrawer" data-self="1"><div class="sheet' + (small ? ' sm' : '') + '">' +
      '<div class="sheet-hd"><h3>' + esc(title) + '</h3><button class="btn sm ghost" data-a="closeDrawer">Close</button></div>' +
      '<div class="sheet-bd">' + body + '</div>' + (foot ? '<div class="sheet-ft">' + foot + '</div>' : '') + '</div></div>';
  }

  function drawer(g, c) {
    var d = ui.drawer, r = c.rules, h;
    if (d === 'to-us' || d === 'to-them') {
      var tm = d.slice(3), left = c.timeoutsLeft[tm], name = tm === 'us' ? meta.team.name : g.opponent, unl = r.timeoutsUnlimited;
      h = '<div class="stack">' +
        '<button class="btn pri" data-a="timeout" data-x="' + tm + ':full"' + (left.full ? '' : ' disabled') + '>Full timeout' + (unl ? '' : ' <small>' + left.full + ' left</small>') + '</button>' +
        '<button class="btn" data-a="timeout" data-x="' + tm + ':short"' + (left.short ? '' : ' disabled') + '>30-second timeout' + (unl ? '' : ' <small>' + left.short + ' left</small>') + '</button></div>';
      return sheet(name + ' timeout · ' + C.periodLabel(g.quarter, r), h, '', true);
    }
    if (d === 'quarter') {
      var q = g.quarter, inReg = q < r.periods;
      h = '<div class="stack">';
      if (r.openEnded) {
        // Scrimmage-style: keep adding periods, end whenever the coach is done.
        var w = c.periodsWon, wn = (r.periods === 2 ? 'halves' : 'quarters') + ' won ' + w.us + '–' + w.them + (w.tied ? ' (' + w.tied + ' tied)' : '');
        h += '<button class="btn' + (inReg ? ' pri' : '') + '" data-a="setQ" data-x="' + (q + 1) + '">End ' + C.periodLabel(q, r) + ' · start ' + C.periodLabel(q + 1, r) +
          (inReg ? '' : '<small>add another</small>') + '</button>';
        h += '<button class="btn' + (inReg ? ' ghost' : ' pri') + '" data-a="endGame">End ' + (g.type === 'scrimmage' ? 'scrimmage' : 'game') + ' — final<small>' +
          (r.scoreResets ? wn + ' · total ' : '') + c.score.us + '–' + c.score.them + '</small></button>';
        inReg = false;
      } else if (inReg) h += '<button class="btn pri" data-a="setQ" data-x="' + (q + 1) + '">End ' + C.periodLabel(q, r) + ' · start ' + C.periodLabel(q + 1, r) + '</button>';
      else {
        var tied = c.score.us === c.score.them;
        h += '<button class="btn' + (tied ? '' : ' pri') + '" data-a="endGame">End game — final<small>' + c.score.us + '–' + c.score.them + '</small></button>';
        h += '<button class="btn' + (tied ? ' pri' : '') + '" data-a="setQ" data-x="' + (q + 1) + '">Start ' + C.periodLabel(q + 1, r) + '<small>' + r.otMinutes + ' min · +' + r.otTimeoutsFull + ' timeout</small></button>';
      }
      if (q > 1) h += '<button class="btn ghost" data-a="setQ" data-x="' + (q - 1) + '">Go back to ' + C.periodLabel(q - 1, r) + '<small>fix a mistake</small></button>';
      if (inReg) h += '<button class="btn ghost" data-a="endGame">End game early<small>' + c.score.us + '–' + c.score.them + '</small></button>';
      h += '<button class="btn ghost" data-a="drawer" data-x="rules">Rules for this game<small>timeouts, fouls, periods</small></button>';
      h += '</div>';
      return sheet('Period · now ' + C.periodLabel(q, r), h, '', true);
    }
    if (d === 'roster') {
      // A clean list for the other scorebook to copy: jersey and full name, by number; starters marked.
      var rp = (g.roster && g.roster.length ? g.roster : seasonPlayers()).map(function (x) { return player(x.id) || x; })
        .filter(function (x) { return x && (x.num || x.first || x.last); }).sort(R.byJersey);
      var st = g.starters || [];
      h = '<p class="note" style="margin-top:0">' + esc(meta.team.name) + ' · ' + rp.length + ' players' + (st.length ? ' · <b>S</b> = starting five' : '') + '</p>' +
        '<ol class="book-roster' + (rp.length > 10 ? ' two' : '') + '">' + rp.map(function (x) {
          return '<li><b class="num">' + esc(x.num || '–') + '</b><span>' + esc(((x.first || '') + ' ' + (x.last || '')).trim() || 'Player') + '</span>' +
            (st.indexOf(x.id) >= 0 ? '<em>S</em>' : '') + '</li>';
        }).join('') + '</ol>' +
        ((g.oppNums || []).length ? '<p class="note">' + esc(g.opponent || 'Opponent') + ' numbers so far: ' + (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); }).map(esc).join(', ') + '</p>' : '');
      return sheet('Roster for the book', h, '<button class="btn pri" data-a="closeDrawer">Done</button>');
    }
    if (d === 'box') {
      var bt = ui.boxTab === 'them' ? 'them' : 'us';
      h = '<div class="seg box-tabs"><button data-a="boxTab" data-x="us" class="' + (bt === 'us' ? 'on' : '') + '">' + esc(meta.team.name) + '</button>' +
        '<button data-a="boxTab" data-x="them" class="' + (bt === 'them' ? 'on' : '') + '">' + esc(g.opponent || 'Opponent') + '</button></div>' +
        R.liveBox(g, meta, meta.settings.names || 'first', bt, gsBase());
      return sheet('Box score · ' + meta.team.name + ' ' + c.score.us + ', ' + (g.opponent || 'Opponent') + ' ' + c.score.them, h,
        (hasPlayed(g.opponent) ? '<button class="btn ghost" data-a="go" data-x="#scout/' + encodeURIComponent(g.opponent) + '">Scouting report</button>' : '') +
        '<button class="btn ghost" data-a="go" data-x="#report/' + g.id + '">Full report</button><button class="btn pri" data-a="closeDrawer">Done</button>');
    }
    if (d === 'grenade' || d === 'clutch') {
      var sp = player(ui.sel) || {}, who2 = pTag(sp) || 'Player';
      if (d === 'grenade') {
        h = '<p class="note" style="margin-top:0">A made grenade counts as a made shot (and a shot attempt). A miss counts for nothing.</p><div class="stack">' +
          '<button class="btn pri" data-a="act" data-x="make:3:gr">Made 3-pointer<small>+3</small></button>' +
          '<button class="btn pri" data-a="act" data-x="make:2:gr">Made 2-pointer<small>+2</small></button>' +
          '<button class="btn" data-a="act" data-x="miss:2:gr">Missed<small>not counted</small></button></div>';
        return sheet('Grenade · ' + who2, h, '<button class="btn ghost" data-a="closeDrawer">Cancel</button>', true);
      }
      var mg = c.score.us - c.score.them, close = Math.abs(mg) <= 8;
      h = '<p class="note" style="margin-top:0">A made shot with <b>30 seconds or less</b> left and the score <b>within 8</b>. Now: ' + esc(meta.team.short || meta.team.name) + ' ' +
        c.score.us + '–' + c.score.them + (mg ? ' (' + (mg > 0 ? 'up ' : 'down ') + Math.abs(mg) + ')' : ' (tied)') + '.' +
        (close ? '' : ' <b class="warn-t">That’s more than 8 apart.</b>') + '</p><div class="stack">' +
        '<button class="btn pri" data-a="act" data-x="make:2:cl">Made 2-pointer<small>+2</small></button>' +
        '<button class="btn pri" data-a="act" data-x="make:3:cl">Made 3-pointer<small>+3</small></button></div>';
      return sheet('Clutch shot · ' + who2, h, '<button class="btn ghost" data-a="closeDrawer">Cancel</button>', true);
    }
    if (d === 'bench') {
      var court = g.onCourt.filter(Boolean), bench = seasonPlayers().filter(function (p) { return court.indexOf(p.id) < 0; });
      var pend = ui.pendSub;
      var benchBtn = function (p, action) {
        var on = court.indexOf(p.id) >= 0, l = c.players[p.id] || C.emptyLine(), why = C.outReason(l, r);
        return '<button class="bp' + (on ? ' on' : '') + (why ? ' out' : '') + (pend && pend.id === p.id ? ' pend' : '') + '" data-a="' + action + '" data-x="' + p.id + '"' +
          (!on && why ? ' disabled' : '') + '><span class="num">' + esc(jerseyOf(p)) + '</span><span>' + esc(shortName(p)) + '<small>' + l.pts + ' pts · ' + l.pf + ' PF' +
          (l.tf ? ' · ' + l.tf + 'T' : '') + (why ? (why === 'ejected' ? ' · EJECTED' : ' · OUT') : '') + '</small></span></button>';
      };
      // A draft of the next lineup: tap anyone in or out, in any order; nothing changes until Save,
      // which needs a full five (or everyone still eligible, if fewer than five can play).
      var lu = ui.lineup || court.slice(), need = lineupNeed(g, court), n = lu.length;
      var mark = function (p) {
        var picked = lu.indexOf(p.id) >= 0, wasOn = court.indexOf(p.id) >= 0, l = c.players[p.id] || C.emptyLine(), why = C.outReason(l, r);
        var cls = picked ? ' on' : wasOn ? ' leaving' : '', note = picked && !wasOn ? 'Going in' : !picked && wasOn ? 'Coming off' : '';
        return '<button class="bp' + cls + (why ? ' out' : '') + '" data-a="lineupTap" data-x="' + p.id + '"' + (!wasOn && why ? ' disabled' : '') +
          '><span class="num">' + esc(jerseyOf(p)) + '</span><span>' + esc(shortName(p)) + '<small>' + (note ? '<b>' + note + '</b> · ' : '') +
          l.pts + ' pts · ' + l.pf + ' PF' + (l.tf ? ' · ' + l.tf + 'T' : '') + (why ? (why === 'ejected' ? ' · EJECTED' : ' · OUT') : '') + '</small></span></button>';
      };
      var ok = n === need, changed = n !== court.length || lu.some(function (id) { return court.indexOf(id) < 0; });
      var hint = ok ? (changed ? 'Lineup ready. Tap <b>Save lineup</b> to make the subs.' : 'Tap anyone to take them off or put them in, in any order. Nothing changes until you save.')
        : n < need ? 'Pick <b>' + (need - n) + ' more</b> to make ' + need + ' on court.' : 'Take <b>' + (n - need) + ' off</b>: only ' + need + ' can be on court.';
      h = '<p class="sub-hint' + (ok ? '' : ' on') + '">' + hint + '</p>' +
        '<h4 class="bench-hd">On court now</h4><div class="bench">' +
        court.map(function (id) { return mark(player(id) || R.findPlayer(g, meta, id) || { id: id, num: '?' }); }).join('') + '</div>' +
        '<h4 class="bench-hd">Bench</h4><div class="bench">' + bench.map(mark).join('') + '</div>' +
        '<p class="note">Subs entered any time before the next point count exactly for plus/minus, so it’s fine to catch up during free throws.</p>';
      return sheet('Substitutions · ' + n + ' of ' + need + ' picked', h, '<button class="btn ghost" data-a="closeDrawer">Cancel</button>' +
        '<button class="btn pri" data-a="lineupSave"' + (ok ? '' : ' disabled') + '>' + (changed || !ok ? 'Save lineup' : 'Done') + '</button>');
    }
    if (d === 'tech-us' || d === 'tech-them') {
      var ttm = d.slice(5), tname = ttm === 'us' ? meta.team.name : g.opponent, cs = C.coachStatus(c.staff[ttm], r);
      if (ui.techBench) {
        // Bench player: ours are everyone not on the court; theirs are the numbers entered so far.
        var who = ttm === 'us'
          ? seasonPlayers().filter(function (p) { return g.onCourt.indexOf(p.id) < 0; }).map(function (p) { return [p.id, jerseyOf(p), shortName(p)]; })
          : (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); }).map(function (n) { return [n, n, '']; });
        h = '<div class="bench">' + who.map(function (w) {
          return '<button class="bp" data-a="techTo" data-x="' + ttm + ':bench:' + esc(w[0]) + '"><span class="num">' + esc(w[1]) + '</span><span>' + esc(w[2]) + '</span></button>';
        }).join('') + '</div>' + (who.length ? '' : '<p class="note">No numbers entered for them yet. Add the number from their column first.</p>');
        return sheet('Technical on a ' + tname + ' bench player', h, '<button class="btn ghost" data-a="techBack" data-x="' + ttm + '">Back</button>', true);
      }
      var lim = (r.coachTechDirect ? 'out at ' + r.coachTechDirect + ' direct' : '') + (r.coachTechDirect && r.coachTechTotal ? ' or ' : '') +
        (r.coachTechTotal ? r.coachTechTotal + ' in all' : '');
      h = '<p class="note" style="margin-top:0">Head coach so far: <b>' + cs.direct + ' direct</b>, ' + cs.indirect + ' from assistants and bench players' +
        (lim ? ' (' + lim + ')' : '') + (cs.out ? '. <b>Ejected.</b>' : '.') + '</p><div class="stack">' +
        '<button class="btn" data-a="techTo" data-x="' + ttm + ':hc">Head coach<small>direct technical</small></button>' +
        '<button class="btn" data-a="techTo" data-x="' + ttm + ':ac">Assistant coach<small>counts against the head coach</small></button>' +
        '<button class="btn" data-a="techBenchPick">Bench player<small>pick who · counts against the head coach</small></button>' +
        '<button class="btn" data-a="techTo" data-x="' + ttm + ':team">Team<small>e.g. delay, too many players</small></button></div>';
      return sheet('Technical foul · ' + tname, h, '', true);
    }
    if (d === 'rules') {
      return sheet('Rules for this game', '<p class="note" style="margin-top:0">Changes apply right away: team fouls, bonus and timeouts left are worked out again ' +
        'from the plays. Your usual rules in Settings don’t change.</p>' + rulesForm(r, 'data-grule'), '<button class="btn pri" data-a="closeDrawer">Done</button>');
    }
    if (d === 'keypad') {
      var forChg = ui.kpFor === 'chg';
      h = '<div class="kp-show num">' + (ui.kp ? esc(ui.kp) : '<span style="color:var(--rule)">#</span>') + '</div><div class="keypad">';
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '00'].forEach(function (k) { h += '<button data-a="kp" data-x="' + k + '">' + k + '</button>'; });
      h += '<button data-a="kp" data-x="del">⌫</button></div>';
      // Their numbers so far: one entered by mistake can be removed (two taps), if it has no plays yet.
      if (!forChg && (g.oppNums || []).length) {
        var used = {};
        g.events.forEach(function (e) { if (e.tm === 'them' && e.p) used[String(e.p)] = (used[String(e.p)] || 0) + 1; });
        h += '<div class="opp-nums-ed"><span class="lab">Remove a number</span>' + (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); }).map(function (n) {
          var armed = ui.armed === 'onum' + n;
          return '<button class="onum' + (armed ? ' armed' : '') + (used[n] ? ' used' : '') + '" data-a="oppRm" data-x="' + esc(n) + '">' + esc(n) +
            (armed ? ' · remove?' : ' ×') + '</button>';
        }).join('') + '</div>';
      }
      return sheet(forChg ? 'Offensive foul on ' + g.opponent + ' #' : g.opponent + ' player number', h,
        '<button class="btn pri" data-a="kpAdd"' + (ui.kp ? '' : ' disabled') + '>' + (forChg ? 'Foul on #' : 'Add #') + esc(ui.kp) + '</button>', true);
    }
    if (d === 'chgFoul') {
      var nums = (g.oppNums || []).slice().sort(function (a, b) { return R.byJersey({ num: a }, { num: b }); });
      h = '<p class="note" style="margin-top:0">Who was called for the offensive foul?</p><div class="keypad chg-pick">';
      nums.forEach(function (n) {
        var l = c.opp[n] || C.emptyLine();
        h += '<button data-a="chgFoul" data-x="' + esc(n) + '">' + esc(n) + '<small>' + l.pf + ' PF</small></button>';
      });
      h += '<button class="ghost" data-a="chgFoul" data-x="">No #<small>team</small></button>' +
        '<button class="ghost" data-a="drawer" data-x="keypad-chg">+ #<small>new number</small></button></div>';
      return sheet('Charge taken · foul on ' + g.opponent, h, '<button class="btn ghost" data-a="closeDrawer">Skip — don’t record a foul</button>', true);
    }
    if (d === 'log') {
      var evs = g.events.slice().reverse(), tot = { us: 0, them: 0 }, running = {};
      g.events.forEach(function (e) { if (e.t === 'make') tot[e.tm] += e.v; running[e.s] = tot.us + '–' + tot.them; });
      var lt = ui.logTeam || 'all', lk = ui.logType || 'all';
      h = !evs.length ? '<p class="note">Nothing recorded yet.</p>' :
        '<div class="log-tools"><input id="log-q" type="search" data-logq="1" autocomplete="off" placeholder="Search: a number, name, play or period, e.g. 23 foul" value="' + esc(ui.logQ || '') + '">' +
        '<div class="seg log-team">' + [['all', 'Both teams'], ['us', meta.team.name], ['them', g.opponent || 'Opponent']].map(function (o) {
          return '<button data-a="logTeam" data-x="' + o[0] + '" class="' + (lt === o[0] ? 'on' : '') + '">' + esc(o[1]) + '</button>';
        }).join('') + '</div><div class="log-kinds">' + LOG_KINDS.map(function (o) {
          return '<button data-a="logType" data-x="' + o[0] + '" class="' + (lk === o[0] ? 'on' : '') + '">' + o[1] + '</button>';
        }).join('') + '</div><p class="log-sum" id="log-sum"></p></div><ul class="log">';
      evs.forEach(function (e) {
        var armed = ui.armed === 'ev' + e.s, txt = describe(e, g), num = logNum(e, g);
        h += '<li data-tm="' + e.tm + '" data-k="' + logKind(e) + '" data-n="' + esc(num) + '" data-q="' + e.q + '" data-v="' + esc(String(e.v || '')) + '" data-pts="' + (e.t === 'make' || e.t === 'award' ? e.v : 0) + '" data-txt="' + esc(txt.toLowerCase()) + '">' +
          '<span class="q">' + C.periodLabel(e.q, r) + '</span><span class="d ' + e.tm + '">' + esc(txt) + '</span>' +
          '<span class="sc">' + running[e.s] + '</span><button class="btn sm danger' + (armed ? ' armed' : '') + '" data-a="rmEvent" data-x="' + e.s + '">' +
          (armed ? 'Confirm' : 'Remove') + '</button></li>';
      });
      if (evs.length) h += '</ul>';
      return sheet('Play log · ' + g.events.length + ' entries', h, '');
    }
    return '';
  }

  // ----- Report -----
  screens.report = function () {
    var g = gameById(route.id);
    if (!g) return screens.home();
    if (playerAcct && !isReleased(g)) return pageHead('Not released yet', backBtn('#home', 'Home'), '') +
      '<div class="pg-bd"><div class="empty-state">The stats for this game haven’t been released yet.<br>They’ll show up here once your coach releases them.</div></div>';
    logoData(oppLogo(g.opponent));
    var names = ui.reportNames || meta.settings.names || 'first';
    var live = g.status !== 'final';
    var watch = live && (playerAcct || phoneNow());
    var h = [pageHead(R.title(g, meta), backBtn(live && !watch ? '#game/' + g.id : '#home', live && !watch ? 'Game' : 'Home'), '')];
    if (watch) h.push('<p class="live-note no-print"><i></i>Live · updates by itself as the game is scored</p>');
    // A different game opens on the overview (our page when Detailed is picked).
    // A game opens straight on its detailed stats (the Overview page is no longer shown here; it can still be printed).
    if (ui.reportFor !== g.id) { ui.reportFor = g.id; ui.reportSide = 'us'; }
    var side = ui.reportSide === 'them' ? 'them' : 'us', full = true;
    h.push('<div class="rpt-tabs no-print"><div class="seg"><button data-a="reportSide" data-x="us" class="' + (side === 'us' ? 'on' : '') + '">' + esc(meta.team.name) + '</button>' +
      '<button data-a="reportSide" data-x="them" class="' + (side === 'them' ? 'on' : '') + '">' + esc(g.opponent || 'Opponent') + '</button></div></div>');
    h.push('<div class="rpt-bar no-print">');
    h.push('<div class="seg" style="height:2.6rem;flex:0 0 18rem"><button data-a="repNames" data-x="jersey" class="' + (names === 'jersey' ? 'on' : '') + '">Jersey only</button>' +
      '<button data-a="repNames" data-x="first" class="' + (names === 'first' ? 'on' : '') + '">First name</button>' +
      '<button data-a="repNames" data-x="full" class="' + (names === 'full' ? 'on' : '') + '">Full name</button></div>');
    h.push('<span class="sp"></span>');
    var locked = gameLocked(g);
    if (playerAcct) {}
    else if (locked) h.push('<span class="lock-tag" title="Finished games can only be changed or deleted in the database">Locked</span>');
    else h.push('<button class="btn sm danger' + (ui.armed === 'del' + g.id ? ' armed' : '') + '" data-a="deleteGame">' +
      (ui.armed === 'del' + g.id ? 'Confirm delete' : 'Delete game') + '</button>');
    if (playerAcct || watch) {}
    else if (live) h.push('<button class="btn sm pri" data-a="go" data-x="#game/' + g.id + '">Back to game</button>');
    else if (!locked) h.push('<button class="btn sm ghost" data-a="reopen">Reopen game</button>');
    h.push('<button class="btn sm" data-a="printReportPick">Print</button>');
    h.push('<button class="btn sm" data-a="dlReport">Save file</button>');
    if (SHARE_FILES) h.push('<button class="btn sm" data-a="shareReport">Share file</button>');
    if (!playerAcct) {
      h.push('<button class="btn sm" data-a="publish">' + (g.publishedUrl ? 'Update link' : 'Publish link') + '</button>');
      h.push('<button class="btn sm pri" data-a="email">Email</button>');
    }
    h.push('</div>');
    if (!live && !playerAcct) {
      var lt = new Date(lockAt(g)), lh = lt.getHours();
      h.push('<p class="pub no-print">' + (locked ? 'This game is locked: finished games can’t be reopened, changed or deleted from any tablet, so nothing can wipe them by accident. A correction has to be made in the database.'
        : 'You can still reopen or delete this game until ' + ((lh % 12) || 12) + ':' + ('0' + lt.getMinutes()).slice(-2) + (lh < 12 ? ' AM' : ' PM') + '. After that it locks for good.') + '</p>');
    }
    if (g.publishedUrl) h.push('<p class="pub no-print">Published: <b>' + esc(g.publishedUrl) + '</b></p>');
    if (!playerAcct) h.push(releaseBar(g));
    if (ui.drawer === 'printReport') {
      h.push(sheet('Print this game', '<div class="stack">' +
        '<button class="btn pri" data-a="printReport" data-x="both">Both pages<small>' + esc(meta.team.name) + ' and ' + esc(g.opponent || 'Opponent') + ', one sheet each</small></button>' +
        '<button class="btn" data-a="printReport" data-x="us">' + esc(meta.team.name) + ' page</button>' +
        '<button class="btn" data-a="printReport" data-x="them">' + esc(g.opponent || 'Opponent') + ' page</button></div>', '<button class="btn ghost" data-a="closeDrawer">Cancel</button>', true));
    }
    var ro = { names: names, logo: LOGO, oppLogo: oppLogo(g.opponent), side: side, gsBase: gsBase() };
    h.push('<style>' + R.CSS + '</style><div class="rpt-wrap">' + R.render(g, meta, ro) + '</div>');
    h.push('<div class="ov-more no-print"><button class="btn" data-a="go" data-x="#gamescore/' + g.id + '">How Game Score is worked out ›</button>' +
      '<span>Each player’s score in this game, step by step.</span></div>');
    return h.join('');
  };

  // ----- How Game Score works (#gamescore, or #gamescore/<gameId>~<playerId> to open on one player's game) -----
  // Games to pick from: this season's finished and live games, newest first.
  function gsxGames() { return releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final' || (g.events || []).length; }); }
  // Everyone in a game with their stat line, best Game Score first.
  function gsxPlayers(g) {
    var c = C.computeGame(g), seen = {}, out = [];
    (g.appeared || []).concat(Object.keys(c.players)).forEach(function (id) {
      if (!id || seen[id]) return;
      seen[id] = true;
      var p = player(id) || R.findPlayer(g, meta, id), l = c.players[id] || C.emptyLine(), raw = C.rawScore(l);
      out.push({ id: id, p: p, l: l, raw: raw, gs: C.gameScoreOf(raw) });
    });
    return out.sort(function (a, b) { return b.raw - a.raw; });
  }
  function gsxGameLabel(g) {
    return (g.homeAway === 'away' ? '@ ' : 'vs ') + (g.opponent || 'Opponent') + (g.date ? ' · ' + g.date : '') +
      (g.status !== 'final' ? ' · live' : g.type === 'scrimmage' ? ' · scrimmage' : '');
  }
  // What the page shows: the game and player in the address, else the signed-in player's latest game,
  // else the latest game's best Game Score.
  function gsxState() {
    var list = gsxGames(), bits = (route.id || '').split('~'), g = bits[0] ? gameById(bits[0]) : null, pid = bits[1] || null, me = myPlayer();
    if (g && list.indexOf(g) < 0) list = [g].concat(list);
    function has(x, id) { return gsxPlayers(x).some(function (r) { return r.id === id; }); }
    if (!g && me) for (var i = 0; i < list.length && !g; i++) if (has(list[i], me.id)) { g = list[i]; pid = me.id; }
    if (!g) g = list[0] || null;
    var rows = g ? gsxPlayers(g) : [];
    if (pid && !rows.some(function (r) { return r.id === pid; })) pid = null;
    if (!pid && me && rows.some(function (r) { return r.id === me.id; })) pid = me.id;
    if (!pid && rows.length) pid = rows[0].id;
    return { list: list, g: g, rows: rows, pid: pid };
  }
  // A select on the page changed: show that game / player and keep the address in step (no new history entry).
  function gsxPick(which, v) {
    var cur = gsxState(), gid = which === 'g' ? v : cur.g && cur.g.id, pid = which === 'p' ? v : null;
    route.id = gid ? gid + (pid ? '~' + pid : '') : null;
    try { history.replaceState(null, '', '#gamescore' + (route.id ? '/' + route.id : '')); } catch (e) {}
    render();
  }
  function gsxSigned(v, dp) { return (v < 0 ? '−' : '+') + Math.abs(v).toFixed(dp); }
  // Two decimals, or three when needed (assists and turnovers can land on 0.005).
  function gsxDp(v) { return Math.abs(Math.round(v * 1000) - Math.round(v * 100) * 10) ? 3 : 2; }
  screens.gamescore = function () {
    var h = [pageHead('How Game Score works', '<button class="back" data-a="goBack">‹ Back</button>', '')];
    h.push('<div class="pg-bd gsx">');
    h.push('<h2>In short</h2><p>Game Score sums up <b>one game</b> in a number from 0 to 100.</p><ul class="gsx-list">' +
      '<li>Good plays add to a <b>raw score</b>; shot attempts, misses, free throw attempts, fouls and turnovers take away.</li>' +
      '<li>Most good plays are worth a little less the more a player piles up in one game, so an all-around game scores higher than one stat run up.</li>' +
      '<li><b>Game Score = raw × 100 ÷ 32</b>, kept between 0 and 100: a raw score of 32 or more is 100, and a raw score below 0 is 0 (“Poor”).</li>' +
      '<li>A season Game Score is the <b>average of each game’s score</b>, never the formula run on season totals.</li></ul>');

    // Worked out for one player's game.
    var st = gsxState(), g = st.g;
    h.push('<h2>Work it out for a game</h2>');
    if (!g) h.push('<p class="note">No games this season yet. Once a game has been scored, pick it here to see each player’s Game Score step by step.</p>');
    else {
      var row = null;
      st.rows.forEach(function (r) { if (r.id === st.pid) row = r; });
      h.push('<div class="form gsx-pick"><div class="fld"><label for="gsx-g">Game</label><select id="gsx-g" data-gsx="g">' + st.list.map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x === g ? ' selected' : '') + '>' + esc(gsxGameLabel(x)) + '</option>';
      }).join('') + '</select></div><div class="fld"><label for="gsx-p">Player</label><select id="gsx-p" data-gsx="p">' + st.rows.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === st.pid ? ' selected' : '') + '>' + esc(pTag(r.p) || 'Player') + ' · ' + C.fmtGs(r.gs) + '</option>';
      }).join('') + '</select></div></div>');
      if (!row) h.push('<p class="note">Nobody has played in this game yet.</p>');
      else {
        var parts = C.gsParts(row.l), dp = 2;
        parts.forEach(function (r) { dp = Math.max(dp, gsxDp(r.v)); });
        dp = Math.max(dp, gsxDp(row.raw));
        h.push('<div class="gsx-scroll"><table class="st gsx-t"><thead><tr><th class="l">Part</th><th>Count</th><th class="l">Working</th><th>Adds</th></tr></thead><tbody>' +
          (parts.length ? parts.map(function (r) {
            return '<tr><td class="l nm">' + esc(r.label) + '</td><td>' + r.n + '</td><td class="l wk">' + esc(r.how) + '</td><td class="b ' + (r.v < 0 ? 'neg' : 'pos') + '">' + gsxSigned(r.v, dp) + '</td></tr>';
          }).join('') : '<tr><td class="l nm" colspan="4">No stats in this game.</td></tr>') +
          '</tbody><tfoot><tr><td class="l nm" colspan="3">Raw score</td><td class="b">' + row.raw.toFixed(dp).replace('-', '−') + '</td></tr></tfoot></table></div>');
        var sc0 = row.raw * 100 / C.GS_FULL;
        h.push('<p class="gsx-res">' + row.raw.toFixed(dp).replace('-', '−') + ' × 100 ÷ ' + C.GS_FULL + ' = ' + (Math.round(sc0 * 100) / 100).toFixed(2).replace('-', '−') +
          (sc0 > 100 ? ', kept at 100' : sc0 < 0 ? ', kept at 0' : '') + '</p>');
        h.push('<div class="gsx-final"><span>Game Score</span>' + '<span class="gsv gs-' + C.gsLevel(row.gs, row.raw).cls + '">' + C.fmtGs(row.gs) + '</span><b>' +
          C.gsLevel(row.gs, row.raw).label + '</b></div>');
        h.push('<p><button class="btn sm" data-a="go" data-x="#report/' + g.id + '">Open this game’s report ›</button></p>');
      }
    }

    // The scale.
    var sc = C.GS_SCALE;
    h.push('<h2>The scale</h2><table class="st gsx-scale"><tbody>' + sc.map(function (b, i) {
      return '<tr><td class="l"><span class="gsv gs-' + b[2] + '">' + b[1] + '</span></td><td class="l nm">' + (i === 0 ? b[0] + ' to 100' : b[0] + ' to ' + (sc[i - 1][0] - 0.01).toFixed(2)) + '</td></tr>';
    }).join('') + '<tr><td class="l"><span class="gsv gs-poor">Poor</span></td><td class="l nm">a raw score below 0 (the score shows as 0)</td></tr></tbody></table>');

    // Every part of the formula (matches SBCore.rawScore).
    var F = [
      ['Points', 0, '1.00 each for the first 5, then 0.10 less for each 5 after that (0.90 for the 6th–10th, 0.80 for the 11th–15th …), down to 0.50 from the 26th'],
      ['Made shots (field goals)', 0, '0.40 for the first, 0.02 less for each one after, down to 0.10'],
      ['Made free throws', 0, '0.45 for the first, 0.02 less for each one after, down to 0.10'],
      ['Offensive rebounds', 0, '0.75 each for the first 3, then 0.05 less for each 3 after, down to 0.25'],
      ['Defensive rebounds', 0, '0.50 each for the first 3, then 0.05 less for each 3 after, down to 0.15'],
      ['Steals and blocks (each on its own)', 0, '1.00 each for the first 2, then 0.10 less for each 2 after, down to 0.20'],
      ['Assists', 0, '1.00 for the first, 0.075 less for each one after, down to 0.25'],
      ['Charges taken', 0, '1.25 for the first, 0.05 less for each one after, down to 0.50'],
      ['Defensive fast break stops', 0, '+1.25 each'],
      ['Clutch shots', 0, '+0.25 each, a bonus on top of the made shot and its points (every made shot in clutch time)'],
      ['Clutch time: good plays', 0, 'on top of their usual value: +0.20 per made free throw; +0.15 per rebound, assist, steal, block, charge or stop'],
      ['Clutch time: mistakes', 1, 'on top of their usual cost: −0.40 per missed free throw, −0.20 per missed shot, −0.50 per turnover, −0.25 per foul'],
      ['Shot attempts', 1, '−0.20 for every field goal attempt, made or missed (missed grenades too)'],
      ['Misses', 1, '−0.55 for each of the first 5; each miss after that costs 0.10 + 0.05 × min(19, floor((100 − FG%) ÷ 5)): −0.10 at 100%, −0.35 at 75%, −0.60 at 50%, up to −1.05 at 5% or below'],
      ['Free throw attempts', 1, '−0.40 for the first, each one after costs 0.02 less (−0.38, −0.36 …), down to −0.10 each'],
      ['Fouls', 1, '−0.75 each (technicals and flagrants are personal fouls too, so they pay this as well)'],
      ['Technicals', 1, '−3 more each (−3.75 in all)'],
      ['Flagrant fouls', 1, '−2 more each (−2.75 in all)'],
      ['Ejected', 1, '−10'],
      ['Turnovers', 1, '−1, −1.05, −1.15, −1.35, −1.75, −2.55, −4.15, −7.35: the extra over 1 doubles each time, capped at −10 (from the 9th)']
    ];
    h.push('<h2>Every part of the formula</h2><div class="gsx-scroll"><table class="st gsx-f"><thead><tr><th class="l">Stat</th><th class="l">What each one is worth in a game</th></tr></thead><tbody>' + F.map(function (r) {
      return '<tr><td class="l nm"><b>' + r[0] + '</b></td><td class="l nm wk ' + (r[1] ? 'neg' : 'pos') + '">' + r[2] + '</td></tr>';
    }).join('') + '</tbody></table></div>');
    h.push('<p class="note">The count restarts every game: “less for each one after” is counted within one game. ' +
      'FG% is made shots ÷ shot attempts in that game, and misses are attempts − makes; missed grenades aren’t in either, they only pay the −0.20.</p>');
    h.push('<p class="note"><b>Grenade:</b> a shot the scorer records with the GRENADE key. A made grenade is a normal made 2 or 3 (an attempt, a make and its points); ' +
      'a missed grenade isn’t a shot attempt or a miss in the box score, but it still costs the −0.20 for a shot attempt in Game Score. ' +
      '<b>Clutch time:</b> the scorer turns it on with the <b>CLUTCH</b> key, only in the 4th quarter (the 2nd half when games are played in halves) or overtime, ' +
      'and only with the game within ' + C.CLUTCH_MARGIN + '. While it’s on, every play counts as clutch: a made shot is a clutch shot (+0.25), other good plays add a little more and mistakes cost more, ' +
      'a missed free throw most. It turns itself off if the game gets more than ' + C.CLUTCH_MARGIN + ' apart, at the end of the period and at the end of the game.</p>');
    h.push('</div>');
    return h.join('');
  };

  // ----- Practice schedule (meta.practice): practices, days off and game-day notes, one entry per day -----
  // Kept apart from the game schedule: it never adds games there. Home shows today's (and tomorrow's) entry to
  // every account; on a game day the game itself comes from the game schedule and the entry only adds its note.
  // Full-access accounts edit it at #practice; everyone else can read it.
  var PRACTICE_KINDS = [['practice', 'Practice'], ['open', 'Open gym'], ['off', 'Off'], ['game', 'Game day'], ['other', 'Other']];
  function kindLabel(k) { for (var i = 0; i < PRACTICE_KINDS.length; i++) if (PRACTICE_KINDS[i][0] === k) return PRACTICE_KINDS[i][1]; return 'Practice'; }
  function practiceOn(date) { return (meta.practice || []).filter(function (x) { return x.date === date; })[0] || null; }
  function gamesOn(date) { return (meta.schedule || []).filter(function (x) { return x.date === date && x.seasonId === meta.currentSeasonId; }); }
  function addDays(iso, n) { var p = iso.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2] + n); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  // Jersey for a game day: white at home, black away, unless the practice entry for that day says otherwise
  // (pr.jersey). Home or away comes from the game schedule, else the entry (pr.ha, or "away"/"@" in its text).
  var JERSEYS = [['white', 'White'], ['black', 'Black'], ['blue', 'Blue']];
  function jerseyName(c) { for (var i = 0; i < JERSEYS.length; i++) if (JERSEYS[i][0] === c) return JERSEYS[i][1]; return c; }
  function jerseyFor(date) {
    var gs = gamesOn(date)[0], pr = practiceOn(date);
    if (!gs && !(pr && pr.kind === 'game')) return null;
    var ha = gs ? (gs.homeAway === 'away' ? 'away' : 'home') : pr.ha || (/\baway\b|@/i.test((pr.game || '') + ' ' + (pr.details || '')) ? 'away' : 'home');
    var def = ha === 'away' ? 'black' : 'white';
    return { color: (pr && pr.jersey) || def, def: def, ha: ha, changed: !!(pr && pr.jersey && pr.jersey !== def) };
  }
  // A small jersey (tank top) in that color.
  function jerseyIcon(c, big) {
    var fill = { white: '#fff', black: '#11181D', blue: '#2340C8' }[c] || '#fff';
    return '<svg class="jsw' + (big ? ' big' : '') + '" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 2h3a1.5 1.5 0 0 0 3 0h3l1.2 5.2-2.2 1V22h-11V8.2l-2.2-1z" fill="' + fill +
      '" stroke="' + (c === 'black' ? '#6B7880' : '#8A979C') + '" stroke-width="1.3" stroke-linejoin="round"/></svg>';
  }
  // The game-day jersey, drawn like the one on player pages: the tank top in that color with the tiger-stripe
  // sides, piped trim, the team name and, for a signed-in player, their own number.
  var gdJerseyN = 0;
  function gameJerseySvg(c, num, mini) {
    var id = 'gdj' + (++gdJerseyN), team = (meta.team.name || '').toUpperCase().slice(0, 10), blue = meta.team.color || '#2340C8';
    var pal = {
      white: { top: '#FFFFFF', mid: '#F3F5F7', bot: '#D9DFE4', stripe: blue, so: 0.22, trim: blue, text: blue, edge: '#8A979C' },
      black: { top: '#3A444B', mid: '#1A2126', bot: '#080B0D', stripe: blue, so: 0.55, trim: blue, text: '#FFFFFF', edge: '#7D8B93' },
      blue: { top: '#5068D8', mid: blue, bot: '#14266F', stripe: '#0B1A55', so: 0.55, trim: '#FFFFFF', text: '#FFFFFF', edge: '#0B1A55' }
    }[c] || null;
    if (!pal) pal = { top: '#fff', mid: '#eee', bot: '#ccc', stripe: blue, so: 0.2, trim: blue, text: blue, edge: '#888' };
    var body = 'M30 6 L46 6 C48 27 72 27 74 6 L90 6 C91 26 98 42 108 50 L110 133 Q60 138 10 133 L12 50 C22 42 29 26 30 6 Z';
    var stripes = ['M11 60 C18 60 24 63 29 68 C23 67 17 67 11 69 Z', 'M11 78 C19 77 26 80 31 86 C24 84 17 85 11 88 Z',
      'M11 97 C18 96 25 99 30 105 C23 103 17 104 11 107 Z', 'M11 116 C17 115 22 118 26 123 C20 121 15 122 11 125 Z', 'M16 52 C20 53 24 55 27 59 C23 58 19 58 15 59 Z'];
    var sp = stripes.map(function (d) { return '<path d="' + d + '"/>'; }).join('');
    var n = num ? String(num) : '', size = n.length >= 3 ? 34 : n.length === 2 ? 48 : 56;
    if (mini) { team = ''; n = ''; }
    return '<svg class="gd-shirt' + (mini ? ' mini' : '') + '" viewBox="0 0 120 140" aria-hidden="true"><defs><linearGradient id="' + id + 'g" x1="0" y1="0" x2="0.35" y2="1">' +
      '<stop offset="0" stop-color="' + pal.top + '"/><stop offset="0.55" stop-color="' + pal.mid + '"/><stop offset="1" stop-color="' + pal.bot + '"/></linearGradient>' +
      '<clipPath id="' + id + 'c"><path d="' + body + '"/></clipPath></defs>' +
      '<path d="' + body + '" fill="url(#' + id + 'g)"/>' +
      '<g clip-path="url(#' + id + 'c)" fill="' + pal.stripe + '" opacity="' + pal.so + '">' + sp + '<g transform="translate(120 0) scale(-1 1)">' + sp + '</g></g>' +
      '<path d="M36 10 C40 40 42 70 40 130" stroke="#fff" stroke-opacity="0.1" stroke-width="10" fill="none" clip-path="url(#' + id + 'c)"/>' +
      '<path d="M46 6 C48 27 72 27 74 6" fill="none" stroke="' + pal.trim + '" stroke-width="5"/>' +
      '<path d="M90 6 C91 26 98 42 108 50" fill="none" stroke="' + pal.trim + '" stroke-width="5"/><path d="M30 6 C29 26 22 42 12 50" fill="none" stroke="' + pal.trim + '" stroke-width="5"/>' +
      '<path d="' + body + '" fill="none" stroke="' + pal.edge + '" stroke-width="2.5" stroke-linejoin="round"/>' +
      (team ? '<text x="60" y="' + (n ? 46 : 76) + '" text-anchor="middle" class="gd-shirt-team" fill="' + pal.text + '" font-size="' + (n ? 9.5 : 12) + '">' + esc(team) + '</text>' : '') +
      (n ? '<text x="60" y="' + (98 + (56 - size) / 6).toFixed(0) + '" text-anchor="middle" class="gd-shirt-num" font-size="' + size + '" fill="' + pal.text + '"' +
        (c === 'white' ? '' : ' stroke="' + pal.edge + '" stroke-width="2" paint-order="stroke"') + '>' + esc(n) + '</text>' : '') + '</svg>';
  }
  function jerseyChip(j) { return '<span class="jchip">' + gameJerseySvg(j.color, '', true) + esc(jerseyName(j.color)) + ' jerseys</span>'; }
  // One day's line: the scheduled game(s) first on a game day, then the practice entry.
  function dayText(date) {
    var gs = gamesOn(date), pr = practiceOn(date), out = [];
    gs.forEach(function (x) { out.push('<b>Game:</b> ' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent) + (x.time ? ' · ' + esc(x.time) : '')); });
    // (pr.game: the game as the coach wrote it, shown only when it isn't on the game schedule.)
    if (pr && pr.kind === 'game' && !gs.length && pr.game) out.push('<b>Game:</b> ' + esc(pr.game));
    if (pr && (pr.details || !(pr.kind === 'game' && out.length))) out.push((pr.kind === 'game' && out.length ? '' : '<b>' + esc(kindLabel(pr.kind)) + (pr.details ? ':' : '') + '</b> ') + esc(pr.details || ''));
    var j = jerseyFor(date);
    if (j) out.push(jerseyChip(j));
    return out.join(' · ');
  }
  function todayStrip() {
    var t = today(), tm = addDays(t, 1), a = dayText(t), b = dayText(tm);
    if (!a && !b && !(meta.practice || []).length) return '';
    return '<div class="today-strip"><div class="day now"><span class="when">Today · ' + esc(weekday(t)) + '</span><span class="what">' + (a || 'Nothing scheduled') + '</span></div>' +
      '<div class="day"><span class="when">Tomorrow · ' + esc(weekday(tm)) + '</span><span class="what">' + (b || 'Nothing scheduled') + '</span></div>' +
      '<button class="day go" data-a="go" data-x="#practice"><span class="when">Practice schedule</span><span class="what">See every day ›</span></button></div>';
  }
  screens.practice = function () {
    var t = today(), edit = !viewer && !playerAcct, h = [pageHead('Practice schedule', backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd"><p class="note">Practices, days off and game-day notes. Games themselves stay on the game schedule; on a game day this only adds its note (e.g. when to meet).</p>');
    var list = (meta.practice || []).filter(function (x) { return x.date >= t; });
    // Scheduled games in the next three weeks without an entry get a row too, for their jersey.
    var horizon = addDays(t, 21);
    (meta.schedule || []).forEach(function (x) {
      if (x.seasonId === meta.currentSeasonId && x.date >= t && x.date <= horizon && !practiceOn(x.date) && !list.some(function (y) { return y.date === x.date; }))
        list.push({ id: '', date: x.date, kind: 'game', details: '', virtual: true });
    });
    list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    if (!list.length) h.push('<p class="note">Nothing coming up.</p>');
    else h.push('<ul class="games prac">' + list.map(function (x) {
      var gs = gamesOn(x.date), armed = ui.armed === 'pr' + x.id, j = jerseyFor(x.date), key = x.virtual ? 'data-pracnew="' + x.date + '"' : 'data-x="' + x.id + '"';
      var jsel = j && edit ? '<span class="prac-j"><label>Jersey</label><select data-prac="jersey" ' + key + '><option value="">' + jerseyName(j.def) + ' (' + j.ha + ' default)</option>' +
        JERSEYS.map(function (c) { return '<option value="' + c[0] + '"' + (x.jersey === c[0] ? ' selected' : '') + '>' + c[1] + '</option>'; }).join('') + '</select>' +
        (!gs.length && !x.virtual ? '<select data-prac="ha" ' + key + '><option value="">' + (j.ha === 'away' ? 'Away' : 'Home') + ' (from the note)</option><option value="home"' + (x.ha === 'home' ? ' selected' : '') +
          '>Home</option><option value="away"' + (x.ha === 'away' ? ' selected' : '') + '>Away</option></select>' : '') + '</span>' : j ? jerseyChip(j) : '';
      if (x.virtual) return '<li class="sch-row' + (x.date === t ? ' is-today' : '') + '"><span class="sch-when"><b>' + esc(weekday(x.date) + ' ' + R.fmtDate(x.date).replace(/, \d{4}$/, '')) + '</b><small>' +
        (x.date === t ? 'Today' : 'Game day') + '</small></span><span class="op">Game day</span>' + jsel +
        '<small class="prac-game">Game: ' + gs.map(function (g) { return (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) + (g.time ? ' ' + esc(g.time) : ''); }).join(', ') + '</small></li>';
      return '<li class="sch-row' + (x.date === t ? ' is-today' : '') + '"><span class="sch-when"><b>' + esc(weekday(x.date) + ' ' + R.fmtDate(x.date).replace(/, \d{4}$/, '')) + '</b><small>' +
        (x.date === t ? 'Today' : esc(kindLabel(x.kind))) + '</small></span>' +
        (edit ? '<span class="prac-ed"><select data-prac="kind" data-x="' + x.id + '">' + PRACTICE_KINDS.map(function (k) { return '<option value="' + k[0] + '"' + (x.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') +
          '</select><input data-prac="details" data-x="' + x.id + '" value="' + esc(x.details || '') + '" placeholder="(no details)" autocomplete="off"></span>' +
          '<button class="btn sm' + (armed ? ' danger armed' : ' ghost') + '" data-a="practiceRm" data-x="' + x.id + '">' + (armed ? 'Confirm' : 'Remove') + '</button>'
          : '<span class="op">' + esc(kindLabel(x.kind)) + (x.details ? ' · ' + esc(x.details) : '') + '</span>') + jsel +
        (!gs.length && x.game ? '<small class="prac-game">Game: ' + esc(x.game) + '</small>' : '') + (gs.length ? '<small class="prac-game">Game: ' + gs.map(function (g) { return (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) + (g.time ? ' ' + esc(g.time) : ''); }).join(', ') + '</small>' : '') + '</li>';
    }).join('') + '</ul>');
    if (edit) h.push('<h2>Add a day</h2><div class="form prac-add"><div class="fld xs" style="flex-basis:10rem"><label for="pr-date">Date</label><input id="pr-date" type="date" value="' + esc(ui.prDate || t) + '"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="pr-kind">What</label><select id="pr-kind">' + PRACTICE_KINDS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld"><label for="pr-det">Time, place, notes</label><input id="pr-det" placeholder="4:30 PM · 5th floor" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><span class="lab">&nbsp;</span><button class="btn pri" data-a="practiceAdd">Add</button></div></div>' +
      '<p class="note">A day that already has an entry is replaced. Changes save as you type and go to every device.</p>');
    h.push('</div>');
    return h.join('');
  };
  // Weeks of the practice schedule as the coach sent them, added once each on a full-access device (meta.practiceSeeds
  // records which; the first week used meta.practiceSeeded). Fixed ids, so two tablets adding a week at once end up
  // with one copy, and a removed day doesn't come back. A day that already has an entry is left alone.
  // Each day: [date, kind, details, extra] where extra may hold game (the game as written), ha (home/away), jersey.
  var PRACTICE_WEEKS = [
    ['2026-12-02', [
      ['2026-12-02', 'practice', '4:30 PM · 5th floor'],
      ['2026-12-03', 'practice', '3:45 PM · 5th floor'],
      ['2026-12-04', 'game', 'Meet at 4:30 in the locker room', { game: 'Home vs. Grace, 5 PM' }],
      ['2026-12-05', 'practice', 'TBA: 2 PM or 5:30 PM'],
      ['2026-12-06', 'off', '']]],
    ['2026-12-07', [
      ['2026-12-07', 'practice', '3:45 PM · 5th floor'],
      ['2026-12-08', 'practice', '4:30 PM · 5th floor · meet at 4 PM in the ping pong room to talk about Rye'],
      ['2026-12-09', 'game', 'Leaving at 3 PM from 89th (coach will explain) · bring both jerseys', { game: '@ Rye Country Day, 5:30 PM', ha: 'away', jersey: 'white' }],
      ['2026-12-10', 'practice', '5 PM · 3rd floor · meeting at 4:30 in the old weight room'],
      ['2026-12-11', 'game', 'Clinic at 3:30 PM', { game: 'vs. Dwight, 6 PM', ha: 'home' }],
      ['2026-12-12', 'off', ''],
      ['2026-12-13', 'practice', '7:30 AM · 3rd floor']]]
  ];
  // One-time corrections to the record, applied once on a full-access device (meta.fixes records which).
  function applyFixes() {
    if (testMode || viewer || playerAcct) return;
    var done = meta.fixes || {}, changed = false;
    if (!done['packer-2026-12-05']) {
      (meta.schedule || []).forEach(function (x) {
        var g = x.gameId && gameById(x.gameId);
        if (x.date === '2026-12-05' && g && /packer/i.test(g.opponent || '')) { x.opponent = g.opponent; x.time = '5:30 PM'; changed = true; }
      });
      if (changed) done['packer-2026-12-05'] = 1;
    }
    if (changed) { meta.fixes = done; saveMeta(); }
  }
  function seedPractice() {
    applyFixes();
    if (testMode || viewer || playerAcct) return;
    var done = meta.practiceSeeds || {}, changed = false;
    if (meta.practiceSeeded) done['2026-12-02'] = 1;
    PRACTICE_WEEKS.forEach(function (w) {
      if (done[w[0]]) return;
      meta.practice = meta.practice || [];
      w[1].forEach(function (r) {
        var id = 'pr-' + r[0];
        if ((meta.gone || {})[id] || meta.practice.some(function (x) { return x.id === id || x.date === r[0]; })) return;
        var e = { id: id, date: r[0], kind: r[1], details: r[2] }, x = r[3] || {};
        for (var k in x) if (x.hasOwnProperty(k)) e[k] = x[k];
        meta.practice.push(e);
      });
      done[w[0]] = 1; changed = true;
    });
    if (changed) { meta.practiceSeeds = done; saveMeta(); }
  }

  // ----- Game day on Home: a big box when there's a game today that hasn't started -----
  function gameDayBox() {
    var t = today(), pr = practiceOn(t), gs = gamesOn(t).filter(function (x) { var g = x.gameId && gameById(x.gameId); return !g; });
    var started = seasonGames().some(function (g) { return g.date === t; });
    if (started || (!gs.length && !(pr && pr.kind === 'game'))) return '';
    var x = gs[0] || null, opp = x ? x.opponent : '', where = x ? (x.homeAway === 'away' ? 'Away' : 'Home') : '';
    var title = x ? (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(opp) : esc((pr && pr.game) || 'Game today');
    var bits = [];
    if (x && x.time) bits.push(esc(x.time));
    if (where) bits.push(where);
    if (x && x.location) bits.push(esc(x.location));
    // The opponent's logo: from the game schedule, else from the game as written in the note ("@ Rye Country Day").
    var logoFor = opp || (pr && pr.game && oppLogo(pr.game) ? pr.game : '');
    return '<div class="gameday">' + (logoFor ? oppBadge(logoFor, 'gd') : '<span class="ob ob-init gd">GD</span>') +
      '<div class="gd-txt"><span class="gd-eye">Game day · today</span><b class="gd-title">' + title + '</b>' +
      (bits.length ? '<span class="gd-when">' + bits.join(' · ') + '</span>' : '') +
      (pr && pr.details ? '<span class="gd-note">' + esc(pr.details) + '</span>' : '') + '</div>' +
      (jerseyFor(t) ? '<div class="gd-jersey">' + gameJerseySvg(jerseyFor(t).color, myPlayer() && myPlayer().num) + '<span>' + esc(jerseyName(jerseyFor(t).color)) + '<small>jerseys</small></span></div>' : '') +
      '<button class="gd-sched" data-a="go" data-x="#practice">Practice schedule ›</button></div>';
  }
  // ----- Home, signed-in player: new season highs and milestones from their latest game (within 10 days) -----
  function myNewsCard() {
    var me = myPlayer();
    if (!me || !window.SBStats.news) return '';
    var nw = window.SBStats.news(window.SBStatsCalc.compute(releasedOnly(seasonFinals()), seasonPlayers(), gsBase()), me.id);
    if (!nw) return '';
    var g = nw.g.d.g, p = (g.date || '').split('-'), age = (Date.now() - new Date(+p[0], +p[1] - 1, +p[2]).getTime()) / 864e5;
    if (age > 10) return '';
    return '<button class="my-news" data-a="go" data-x="#player/' + me.id + '"><span class="tag">New</span><span class="mn-txt"><b>' + esc(nw.items[0]) + '</b>' +
      '<small>' + (nw.items.length > 1 ? '+' + (nw.items.length - 1) + ' more · ' : '') + (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) + ' · ' + esc(R.fmtDate(g.date).replace(/, \d{4}$/, '')) + '</small></span><span class="go">›</span></button>';
  }

  // ----- What a stat means: tap a column heading (stats, player pages, game reports) for a one-line explanation -----
  var GLOSS = {
    GP: 'Games played', PTS: 'Points', REB: 'Rebounds (offensive + defensive)', OR: 'Offensive rebounds', OREB: 'Offensive rebounds', DR: 'Defensive rebounds', DREB: 'Defensive rebounds',
    AST: 'Assists: passes that led straight to a basket', STL: 'Steals', BLK: 'Blocks', TO: 'Turnovers: losing the ball to the other team', PF: 'Personal fouls (technicals and flagrants count here too)',
    CHG: 'Charges taken: drawing an offensive foul', DSTP: 'Defensive fast break stops',
    TF: 'Technical fouls (also in PF)', FF: 'Flagrant fouls (also in PF)', GRN: 'Grenades: made–tried (made ones also count as field goals)', CLT: 'Clutch shots: made in the last 30 seconds of Q4 or OT, game within 8',
    FG: 'Field goals: 2s and 3s made–attempted (not free throws)', FGM: 'Field goals made', FGA: 'Field goals attempted', 'FG%': 'Field goal %: made ÷ attempted (2s and 3s)',
    '2P': '2-pointers made–attempted', '2P%': '2-point %', '3P': '3-pointers made–attempted', '3PM': '3-pointers made', '3PA': '3-pointers attempted', '3P%': '3-point %',
    FT: 'Free throws made–attempted', FTM: 'Free throws made', FTA: 'Free throws attempted', 'FT%': 'Free throw %',
    'EFG%': 'Effective FG%: like FG%, but a made 3 counts as 1.5 makes', 'TS%': 'True shooting %: scoring efficiency counting 2s, 3s and free throws',
    'PTS/FGA': 'Points per shot (field goal attempt; free throws left out)', '3PA%': 'Share of shots that are 3s', FTR: 'Free throw rate: free throw attempts per field goal attempt',
    'GAME SCORE': 'Game Score: one game summed up from 0 to 100 (season = average of games). Home → Game Score explains it step by step',
    RAW: 'Raw score per game, before Game Score’s 0–100 scale (× 100 ÷ 32)', 'GS HIGH': 'Best single-game Game Score',
    '%PTS': 'Share of the team’s points in games they played', 'USG%': 'Usage: share of team possessions they finished (shots, free throws, turnovers)',
    QTRS: 'Periods played per game', 'ON / OFF': 'Team points scored minus allowed per 100 possessions with them on / off the court', DIFF: 'On minus off: how much better the team does with them on the court',
    DD: 'Double-doubles: 10+ in two of points, rebounds, assists, steals, blocks', TD: 'Triple-doubles', '+/−': 'Plus/minus: team points minus opponent points while they were on the court',
    OVR: 'Overall rating, 40–99, against teammates', EFF: 'Efficiency: points + rebounds + assists + steals + blocks − misses − turnovers, per game',
    PER: 'Efficiency per period played; team average = 15', 'PTS+2A': 'Points created: points + 2 × assists', 'PTS/FULL': 'Points per full game played (scaled to every period)',
    'AST%': 'Share of teammates’ baskets they assisted', 'TOV%': 'Turnovers per 100 plays they used', HUSTLE: 'Offensive rebounds + steals + blocks + charges, per game',
    CLUTCH: 'Points in the last period or overtime with the game within 5', PPG: 'Points per game', RPG: 'Rebounds per game', APG: 'Assists per game',
    POSS: 'Possessions (estimated)', LC: 'Lead changes', 'A/TO': 'Assists per turnover', 'AST/TO': 'Assists per turnover', STOCKS: 'Steals + blocks'
  };
  // Marks the headings that have an explanation (after every render of a stats, player or report screen).
  function markTips() {
    if (!/^(stats|player|report|scout)$/.test(route.name)) return;
    Array.prototype.forEach.call(app.querySelectorAll('.sx-wrap th, .rpt-wrap th'), function (th) {
      var key = th.textContent.replace(/[▲▼]/g, '').replace(/\s+/g, ' ').trim().toUpperCase(), tip = GLOSS[key];
      if (key === 'GS') {
        // GS is Game Score where the column holds Game Score chips (reports, splits, recent games), else games started.
        var row = th.closest('table') && th.closest('table').querySelector('tbody tr'), cell = row && row.children[th.cellIndex];
        tip = route.name === 'report' || (cell && cell.querySelector('.gsv')) ? 'Game Score, 0–100' : 'Games started';
      }
      if (!tip && th.title) tip = th.title;
      if (tip) { th.setAttribute('data-tip', (key ? key + ': ' : '') + tip); th.classList.add('has-tip'); }
    });
  }
  var tipEl = null, tipTimer = null;
  function hideTip() { if (tipEl) { tipEl.remove(); tipEl = null; } clearTimeout(tipTimer); }
  function showTip(el) {
    hideTip();
    var txt = el.getAttribute('data-tip'), r = el.getBoundingClientRect(), i = txt.indexOf(': ');
    tipEl = document.createElement('div');
    tipEl.className = 'stat-tip';
    tipEl.innerHTML = i > 0 ? '<b>' + esc(txt.slice(0, i)) + '</b> ' + esc(txt.slice(i + 2)) : esc(txt);
    document.body.appendChild(tipEl);
    var w = tipEl.offsetWidth, x = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    var y = r.bottom + 8 + tipEl.offsetHeight > window.innerHeight ? r.top - tipEl.offsetHeight - 8 : r.bottom + 8;
    tipEl.style.left = (x + window.scrollX) + 'px'; tipEl.style.top = (y + window.scrollY) + 'px';
    tipTimer = setTimeout(hideTip, 6000);
  }
  // A tap on a heading shows its meaning (a sortable heading still sorts too); any other tap or a scroll hides it.
  document.addEventListener('click', function (ev) {
    var th = ev.target.closest && ev.target.closest('[data-tip]');
    if (th && app.contains(th)) { var same = tipEl && tipEl._for === th; hideTip(); if (!same) { showTip(th); tipEl._for = th; } }
    else hideTip();
  }, true);
  window.addEventListener('scroll', function () { if (tipEl) hideTip(); }, { passive: true });

  // ----- Releasing a game's stats to player accounts -----
  function releaseBar(g) {
    var r = meta.released && meta.released[g.id], canEdit = !viewer;
    if (r) return '<div class="rel-bar on no-print"><span class="dot"></span><span><b>Released to players</b> · ' + esc(relWhen(r.at)) + '</span>' +
      (canEdit ? '<button class="btn sm ghost" data-a="revokeGame" data-x="' + g.id + '">Revoke</button>' : '') + '</div>';
    return '<div class="rel-bar no-print"><span class="dot"></span><span><b>Hidden from players.</b> Player accounts can’t see this game or its stats' +
      (g.status === 'final' ? '' : ' (including live)') + ' until it’s released.</span>' +
      (canEdit ? '<button class="btn sm pri" data-a="releaseGame" data-x="' + g.id + '">Release to players</button>' : '') + '</div>';
  }
  function relWhen(t) {
    var d = new Date(t), h = d.getHours();
    return R.fmtDate(d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2)).replace(/, \d{4}$/, '') + ', ' + ((h % 12) || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + (h < 12 ? ' AM' : ' PM');
  }

  // ----- Settings -----
  function playerSettings() {
    var u = Cloud.currentUser(), h = [pageHead('Account', backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd"><h2>Account</h2><p class="note">Signed in as <b>' + esc(u && u.email) + '</b>. ' + PLAYER_WHAT + '</p>' +
      '<div class="form"><button class="btn danger' + (ui.armed === 'signout' ? ' armed' : '') + '" data-a="signOut">' + (ui.armed === 'signout' ? 'Confirm sign out' : 'Sign out') + '</button></div>' + sportsSection());
    var me = myPlayer();
    h.push('<h2>My stats</h2><p class="note">' + (me ? 'This account is linked to <b>' + esc(pTag(me)) + '</b> on the roster: <b>My stats</b> on Home opens your page.'
      : 'Not linked yet. Ask your coach to add <b>' + esc(u && u.email) + '</b> to your name on the roster; then <b>My stats</b> appears on Home.') + '</p>' +
      (me ? '<div class="form"><button class="btn pri" data-a="go" data-x="#player/' + me.id + '">My stats</button></div>' : ''));
    h.push('<h2>Stats</h2><p class="note">Show players by jersey number or initials.</p><div class="form">' + idsToggle() + '</div>');
    h.push('<h2>Game Score</h2><p class="note">Game Score sums up one game in a number from 0 to 100.</p>' +
      '<div class="form"><button class="btn" data-a="go" data-x="#gamescore">How Game Score is worked out ›</button></div>');
    h.push(notifySection());
    h.push('<h2>App version</h2><p class="note">Running <b>' + esc(swVersion || 'the local test copy') + '</b>. New versions install by themselves.</p>' +
      '<div class="form"><button class="btn" data-a="checkUpdate">Check for updates</button></div></div>');
    return h.join('');
  }
  // One-line description of a rule set, e.g. for the New game screen.
  function rulesSummary(r) {
    var per = r.periods === 2 ? 'halves' : 'quarters';
    var reset = { quarter: r.periods === 2 ? 'each half' : 'each quarter', half: 'each half', game: 'never' }[r.bonusReset];
    return esc(r.name) + ': ' + r.periods + ' ' + per + ' × ' + r.periodMinutes + ' min' +
      (r.openEnded ? ' (more can be added)' : '') + (r.scoreResets ? ' · score restarts each ' + (r.periods === 2 ? 'half' : 'quarter') : '') +
      ' · ' + (r.foulOut ? 'foul out at ' + r.foulOut : 'no foul-outs') + (r.techOut ? ', ejected at ' + r.techOut + ' techs' : '') + (r.flagrantOut ? (r.flagrantOut === 1 ? ' or a flagrant' : ' or ' + r.flagrantOut + ' flagrants') : '') +
      (r.bonusAt ? ' · bonus on team foul ' + r.bonusAt + (r.doubleBonusAt ? ' (double on ' + r.doubleBonusAt + ')' : '') + ', fouls reset ' + reset : ' · no bonus') +
      (r.shotFoulAward ? ' · shooting fouls: points + 1 free throw (after +1 it asks which)' : '') +
      (r.timeoutsUnlimited ? ' · unlimited timeouts'
        : ' · ' + r.timeoutsFull + ' full + ' + r.timeoutsShort + ' 30-sec timeouts per ' + (r.timeoutsReset === 'half' ? 'half' : 'game')) +
      (r.openEnded ? '' : ' · OT ' + r.otMinutes + ' min, +' + r.otTimeoutsFull + (r.otTimeoutsShort ? ' full +' + r.otTimeoutsShort + ' 30-sec' : '') + ' timeout');
  }

  // Rule fields. attr says where edits go: data-rule (Settings: defaults for new games),
  // data-drule (New game: this game only) or data-grule (the live game being scored).
  function rulesForm(r, attr) {
    function id(k) { return attr + '-' + k; }
    function num(k, label) {
      return '<div class="fld xs" style="flex-basis:9.5rem"><label for="' + id(k) + '">' + label + '</label><input id="' + id(k) +
        '" type="number" min="0" inputmode="numeric" ' + attr + '="' + k + '" value="' + r[k] + '"></div>';
    }
    function sel(k, label, opts) {
      var cur = typeof r[k] === 'boolean' ? (r[k] ? '1' : '0') : String(r[k]);
      return '<div class="fld xs" style="flex-basis:12rem"><label for="' + id(k) + '">' + label + '</label><select id="' + id(k) + '" ' + attr + '="' + k + '">' +
        opts.map(function (o) { return '<option value="' + o[0] + '"' + (cur === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>';
    }
    return '<div class="form"><div class="fld"><label for="' + id('name') + '">Rules name (shown on reports)</label><input id="' + id('name') + '" ' + attr +
      '="name" value="' + esc(r.name) + '"></div></div>' +
      '<h3 class="rules-hd">Game</h3><div class="form rules">' + num('periods', 'Periods (4 = quarters)') + num('periodMinutes', 'Minutes each') +
      sel('scoreResets', 'Score', [['0', 'Running total'], ['1', 'Restarts 0–0 each period']]) +
      sel('openEnded', 'After the last period', [['0', 'Overtime if tied'], ['1', 'Add periods any time']]) + num('otMinutes', 'OT minutes') + '</div>' +
      '<h3 class="rules-hd">Fouls</h3><div class="form rules">' + num('foulOut', 'Foul out at (0 = never)') + num('techOut', 'Ejected at techs (0 = never)') + num('flagrantOut', 'Ejected at flagrants (0 = never)') +
      num('bonusAt', 'Bonus on team foul (0 = none)') + num('doubleBonusAt', 'Double bonus on (0 = none)') +
      sel('bonusReset', 'Team fouls reset', [['quarter', 'Each period'], ['half', 'Each half'], ['game', 'Never']]) +
      sel('otFoulsCarry', 'Team fouls in OT', [['1', 'Carry over'], ['0', 'Start at 0']]) +
      num('coachTechDirect', 'Coach out at direct techs (0 = never)') + num('coachTechTotal', 'Coach out at total techs (0 = never)') +
      sel('benchTechTeamFoul', 'Coach / bench techs are team fouls', [['1', 'Yes'], ['0', 'No']]) +
      sel('shotFoulAward', 'After +1, ask "free throw?"', [['0', 'No (always a free throw)'], ['1', 'Yes (point or free throw)']]) + '</div>' +
      '<h3 class="rules-hd">Timeouts</h3><div class="form rules">' + sel('timeoutsUnlimited', 'Timeouts', [['0', 'Limited'], ['1', 'Unlimited']]) +
      num('timeoutsFull', 'Full') + num('timeoutsShort', '30-second') +
      sel('timeoutsReset', 'Allotment is per', [['game', 'Game'], ['half', 'Half (fresh each half)']]) +
      num('otTimeoutsFull', 'Full added per OT') + num('otTimeoutsShort', '30-sec added per OT') + '</div>';
  }

  var BOOL_RULES = { otFoulsCarry: 1, scoreResets: 1, openEnded: 1, shotFoulAward: 1, timeoutsUnlimited: 1, benchTechTeamFoul: 1 };
  function ruleValue(k, v) {
    if (BOOL_RULES[k]) return v === '1';
    if (k === 'bonusReset' || k === 'timeoutsReset') return v;
    if (k === 'name') return String(v).trim() || 'Custom';
    var n = Math.max(0, parseInt(v, 10) || 0);
    return k === 'periods' ? Math.max(1, n) : n;
  }

  screens.settings = function () {
    if (playerAcct) return playerSettings();
    var r = C.copyRules(meta.settings.rules), s = meta.settings;
    var h = [pageHead('Settings', backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd">');
    if (!viewer) {
      var vps = seasonPlayers(), vme = myPlayer();
      h.push('<h2>View as</h2><p class="note">See the app the way a coach or a player sees it, on this device until you switch back. The limits are real while it’s on: a player view can’t change anything, and a coach view can only edit the roster and schedule.</p>' +
        '<div class="form"><div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="viewAs" data-x="view">Coach view</button></div>' +
        '<div class="fld"><label for="va-player">Player (for their My stats button)</label><select id="va-player"><option value="">No player (My stats hidden)</option>' +
        vps.map(function (p) { return '<option value="' + p.id + '"' + (vme && vme.id === p.id ? ' selected' : '') + '>' + esc(pTag(p)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="viewAs" data-x="player">Player view</button></div></div>');
    }
    h.push('<h2>Team</h2><div class="form">' +
      '<div class="fld"><label for="t-name">Team name</label><input id="t-name" data-team="name" value="' + esc(meta.team.name) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-short">Short</label><input id="t-short" data-team="short" maxlength="4" value="' + esc(meta.team.short) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-color">Color</label><input id="t-color" type="color" data-team="color" value="' + esc(meta.team.color) + '"></div></div>');

    h.push('<h2>Season</h2><div class="form">' +
      '<div class="fld"><label for="s-cur">Current season</label><select id="s-cur" data-season="1">' +
      meta.seasons.map(function (x) { return '<option value="' + x.id + '"' + (x.id === meta.currentSeasonId ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') +
      '</select></div><div class="fld"><label for="s-new">New season name</label><input id="s-new" placeholder="' + esc(seasonName(new Date(new Date().getFullYear() + 1, 8, 1))) + '"></div>' +
      '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn" data-a="newSeason">Start season</button></div></div>');

    h.push('<h2>Rules for new games</h2>' + rulesForm(r, 'data-rule') +
      '<p class="note">Each game keeps the rules it started with. To use different rules for one game (a tournament, a scrimmage), ' +
      'change them on the New game screen, or from the period button during a game.</p>');

    var pctOpts = s.pct || {};
    function pctSel(k, label) {
      var on = pctOpts[k] !== false;
      return '<div class="fld xs" style="flex-basis:11rem"><label for="p-' + k + '">' + label + '</label><select id="p-' + k + '" data-pct="' + k + '">' +
        '<option value="1"' + (on ? ' selected' : '') + '>Show %</option><option value="0"' + (on ? '' : ' selected') + '>Show N/A</option></select></div>';
    }
    h.push('<h2>Screen</h2><div class="form">' +
      (viewer ? '' : '<div class="fld"><label for="s-full">Full screen</label><select id="s-full" data-setting="autoFull">' +
      '<option value="1"' + (autoFullscreen() ? ' selected' : '') + '>Go full screen when a game opens</option>' +
      '<option value="0"' + (autoFullscreen() ? '' : ' selected') + '>Only with the Full screen button</option></select></div>') +
      '<div class="fld"><label for="s-awake">Keep screen on</label><select id="s-awake" data-setting="keepAwake">' +
      '<option value="always"' + (s.keepAwake !== 'games' ? ' selected' : '') + '>Whenever the app is open</option>' +
      '<option value="games"' + (s.keepAwake === 'games' ? ' selected' : '') + '>Only during games</option></select></div>' +
      '</div><p class="note">' + (fsAvailable() ? 'Swipe down from the top or tap Exit to leave full screen. '
        : 'This browser is already full screen or doesn’t support it. On iPad, use Share → Add to Home Screen for a full-screen app. ') +
      '<b>' + wakeStatus() + '</b></p>');

    h.push('<h2>Shooting percentages</h2><div class="form">' +
      pctSel('two', '2-pointers') + pctSel('three', '3-pointers') + pctSel('ft', 'Free throws') +
      '</div><p class="note">Switch a shot type to N/A if you don’t record its misses, so it doesn’t show a false 100%. FG% counts 2s and 3s, so it shows N/A if either is off. Applies to all reports and season stats.</p>');

    h.push('<h2>Game Score</h2><p class="note">Game Score = raw score × 100 ÷ 32, from 0 to 100: a raw score of 32 or more is 100, and below 0 shows as 0 (Poor). ' +
      'The raw score gives diminishing returns for points, made shots and free throws, rebounds, steals, blocks, assists and charges; takes −0.20 for every shot attempt, ' +
      '−0.55 for each of the first five misses and more per miss after that the lower the FG%; −0.40 down to −0.10 per free throw attempt; −0.75 per foul (technicals −3 more, ' +
      'flagrants −2 more, an ejection −10) and a growing cost per turnover.</p>' + R.gsLegend() +
      '<div class="form"><button class="btn" data-a="go" data-x="#gamescore">How Game Score is worked out ›</button></div>');
    h.push(notifySection());
    h.push('<h2>Player ratings</h2><div class="form"><div class="fld"><label for="s-rt">Player ratings (OVR)</label><select id="s-rt" data-setting="ratings">' +
      '<option value="1"' + (s.ratings !== false ? ' selected' : '') + '>Show them (full-access accounts only)</option>' +
      '<option value="0"' + (s.ratings === false ? ' selected' : '') + '>Hide them (EFF, PER and the rest stay)</option></select></div></div>' +
      '<p class="note">Ratings (40–99) compare players with their teammates. Only full-access accounts see them; coach (view-only) and player accounts never do.</p>');
    h.push('<h2>Sharing</h2><div class="form">' +
      '<div class="fld"><label for="s-names">Names on reports</label><select id="s-names" data-setting="names">' +
      [['jersey', 'Jersey numbers only'], ['first', 'First name + last initial'], ['full', 'Full names']].map(function (o) {
        return '<option value="' + o[0] + '"' + (s.names === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>' +
      '<div class="fld"><label for="s-pub">Publish address</label><input id="s-pub" data-setting="publishUrl" placeholder="https://scorebook-reports.example.workers.dev" value="' + esc(s.publishUrl) + '" autocomplete="off"></div>' +
      '<div class="fld"><label for="s-key">Publish key</label><input id="s-key" type="password" data-setting="publishKey" value="' + esc(s.publishKey) + '" autocomplete="off"></div>' +
      '</div><p class="note">Published reports get a long random link that isn’t listed or searchable. Leave the address blank to share by email text and saved files only.</p>');

    if (syncing) {
      var u = Cloud.currentUser(), word = { synced: 'Everything is synced.', syncing: 'Syncing…', offline: 'Offline. Changes are saved on this tablet and will sync when it’s back online.' }[syncState];
      h.push('<h2>Account and sync</h2><p class="note">Signed in as <b>' + esc(u && u.email) + '</b>. ' + word +
        (viewer ? ' <b>This account is view only:</b> ' + VIEWER_WHAT : ' Every change is saved to the cloud, so signing in on another tablet shows the same games.') + '</p>' +
        '<div class="form"><div class="fld"><label for="s-dev">This device’s name</label><input id="s-dev" data-devname="1" value="' + esc(deviceName()) +
        '" placeholder="e.g. Fire tablet" autocomplete="off"></div></div><p class="note">Shown on other devices while this one is scoring a game (only one device can score a game at a time).</p>' +
        '<div class="form"><button class="btn danger' + (ui.armed === 'signout' ? ' armed' : '') + '" data-a="signOut">' +
        (ui.armed === 'signout' ? 'Confirm sign out' : 'Sign out') + '</button></div>' + sportsSection());
    }
    if (syncing) {
      h.push('<h2>Automatic backups</h2><p class="note">The cloud keeps a copy of the roster, schedule, seasons and settings every hour there are changes, plus one from the start of each day. A new copy is only saved when something has changed since the last one. ' +
        'Restoring one puts it back on every tablet; games aren’t affected.</p>');
      var hs = ui.history;
      h.push('<div class="form"><button class="btn pri" data-a="backupNow">Back up now</button>' +
        (!hs ? '<button class="btn" data-a="loadHistory">Show automatic backups</button>' : '') + '</div>');
      if (!hs) {}
      else if (hs === 'loading') h.push('<p class="note">Loading…</p>');
      else if (hs.error) h.push('<p class="note">Couldn’t load them: ' + esc(hs.error) + ' Is the tablet online?</p>');
      else if (!hs.length) h.push('<p class="note">None yet. The first one is made the next time something changes.</p>');
      else h.push('<ul class="games hist">' + hs.map(function (x, i) {
        var m = x.meta || {}, sid = m.currentSeasonId, armed = ui.armed === 'hist' + i;
        var np = (m.players || []).filter(function (p) { return p.seasonId === sid; }).length, ns = (m.schedule || []).filter(function (s) { return s.seasonId === sid; }).length;
        return '<li class="sch-row"><span class="sch-when"><b>' + esc(histWhen(x)) + '</b><small>' + (x.id.indexOf('day-') === 0 ? 'Start of day' : 'Hourly') + '</small></span>' +
          '<span class="op">' + np + ' player' + (np === 1 ? '' : 's') + ' · ' + ns + ' scheduled game' + (ns === 1 ? '' : 's') + '</span>' +
          '<button class="btn sm' + (armed ? ' danger armed' : '') + '" data-a="restoreHistory" data-x="' + i + '">' + (armed ? 'Confirm restore' : 'Restore') + '</button></li>';
      }).join('') + '</ul>');
    }
    h.push('<h2>Backup</h2><p class="note">' + (syncing ? 'The cloud copy is your main backup. A backup file is an extra copy you can keep yourself.'
      : 'Everything is stored on this tablet. Save a backup after each game in case the browser data is cleared.') + '</p>' +
      '<div class="form"><button class="btn" data-a="exportAll">Save backup file</button>' +
      '<label class="btn ghost" for="imp">Restore from backup…</label><input id="imp" type="file" accept=".json,application/json" class="sr" data-import="1"></div>' +
      (DB.usingFallback() ? '<p class="note">Note: this browser is using basic storage (localStorage). Keep backups.</p>' : ''));

    h.push('<h2>App version</h2><p class="note">This tablet is running <b>' +
      esc(swVersion || (location.protocol === 'https:' ? 'version not known yet' : 'the local test copy')) +
      '</b>. New versions install by themselves when the tablet is online; this checks right away.</p>' +
      '<div class="form"><button class="btn" data-a="checkUpdate">Check for updates</button></div>');

    var hasSample = games.some(function (g) { return g.sample; }) || meta.players.some(function (p) { return p.sample; });
    if (!batt) h.push(battSettings());
    if (testMode) {
      h.push('<h2>Test mode</h2><p class="note"><b>Test mode is on.</b> Nothing you do is saved or synced. Exit test mode (or reload the app) ' +
        'to go back to your real games exactly as they were.</p><div class="form"><button class="btn pri" data-a="testExit">Exit test mode</button>' +
        '<button class="btn" data-a="practice">Practice scoring</button>' +
        (hasSample ? '' : '<button class="btn" data-a="loadSample">Add sample games</button>') + '</div>');
    } else {
      h.push('<h2>Test mode</h2><p class="note">Practice or try things out without keeping anything: score a pretend game, change settings, ' +
        'delete games. Nothing is saved or synced, and reloading the app puts everything back. “With sample games” adds a demo roster ' +
        '(if yours is empty), a finished game and a game in progress to practice on.' +
        (viewer ? ' On this view-only account, “Start with sample games” shows the app the way this account sees it, with the sample game in progress being scored live by another tablet.' : '') + '</p>' +
        '<div class="form"><button class="btn pri" data-a="practice">Practice scoring (about 2 min)</button><button class="btn" data-a="testStart">Start test mode</button><button class="btn" data-a="testStart" data-x="sample">Start with sample games</button>' +
        (hasSample ? '<button class="btn danger' + (ui.armed === 'rmSample' ? ' armed' : '') + '" data-a="removeSample">' +
          (ui.armed === 'rmSample' ? 'Confirm: remove all sample data' : 'Remove saved sample data') + '</button>' : '') + '</div>');
    }
    h.push('</div>');
    return h.join('');
  };

  // ---------- actions ----------
  var actions = {};
  // Practice schedule (see screens.practice).
  actions.practiceAdd = function () {
    var d = document.getElementById('pr-date'), k = document.getElementById('pr-kind'), det = document.getElementById('pr-det');
    if (!d || !d.value) { toast('Pick a date first.'); return; }
    meta.practice = (meta.practice || []).filter(function (x) { if (x.date === d.value) { markGone(x.id); return false; } return true; });
    meta.practice.push({ id: uid(), date: d.value, kind: k.value, details: det.value.trim() });
    ui.prDate = addDays(d.value, 1);   // the next day is usually next
    saveMeta();
    toast('Added ' + weekday(d.value) + ' ' + R.fmtDate(d.value).replace(/, \d{4}$/, '') + '.');
    render();
  };
  actions.practiceRm = function (x) {
    if (ui.armed !== 'pr' + x) { ui.armed = 'pr' + x; return render(); }
    meta.practice = (meta.practice || []).filter(function (p) { return p.id !== x; });
    markGone(x); ui.armed = null; saveMeta(); render();
  };

  actions.go = function (x) {
    draft = x === '#new' ? null : draft;
    if (x.indexOf('#game/') === 0 && autoFullscreen()) enterFullscreen();
    go(x);
  };
  actions.fullscreen = function () { if (fsActive()) exitFullscreen(); else enterFullscreen(); };

  // Live: choosing who
  // Tapping a team's name (or tab) points the pad at that team with nobody picked, so TECH
  // then means a coach, bench or team technical.
  actions.side = function (x) {
    ui.side = x; ui.prompt = null;
    if (x === 'us') ui.sel = null; else ui.oppSel = null;
    render();
  };
  // Tapping a player always selects (never toggles off): after a free throw the shooter
  // stays selected, and a reflexive second tap must not clear it.
  // Picking a player also points the pad at their team (both teams show at once on wide screens).
  function ftWhoOpen(tm) { return ui.prompt && ui.prompt.k === 'ftWho' && !ui.prompt.ask && ui.prompt.tm === tm; }
  actions.pick = function (x) {
    if (ftWhoOpen('us')) return actions.ftWho(x);
    ui.sel = x; ui.msg = null; ui.side = 'us';
    // A stat key tapped before the player: record it for this player now (one tap, not two).
    if (ui.pend) { var pd = ui.pend; ui.pend = null; return actions[pd.a](pd.x); }
    render();
  };
  // Stat key with no player picked: it waits (lit up) and the pad asks for the player; tapping the same
  // key again, or Cancel, drops it.
  function pendKey(a, x) {
    ui.msg = null;
    ui.pend = ui.pend && ui.pend.a === a && ui.pend.x === x ? null : { a: a, x: x };
    render();
  }
  actions.pendCancel = function () { ui.pend = null; render(); };
  actions.oppPick = function (x) { if (ftWhoOpen('them')) return actions.ftWho(x === '' ? '-' : x); ui.oppSel = x === '' ? null : x; ui.side = 'them'; render(); };

  // Scrimmage shooting-foul rule: a +1 is recorded as a made free throw, then the pad asks whether
  // it was one. "Point only" / "2 points" turn it into points that aren't a shot ('award'), so
  // free-throw percentage isn't affected.
  // The free-throw prompts (who shoots / made-missed after a foul, and the scrimmage "Free throw? / Point only")
  // are turned off: free throws are entered with +1 / ×1 like any other play. Set FT_GUIDE to true to bring them back.
  var FT_GUIDE = false;
  function askFreeThrow(g, e) { if (FT_GUIDE && C.copyRules(g.rules).shotFoulAward) ui.prompt = { k: 'ft', s: e.s }; }
  actions.ftConvert = function (x) {
    var g = gameById(route.id), p = x.split(':'), s = parseInt(p[0], 10), v = parseInt(p[1], 10), e = null;
    for (var i = 0; i < g.events.length; i++) if (g.events[i].s === s) e = g.events[i];
    if (!e) return render();
    e.t = 'award'; e.v = v;
    saveGame(g);
    toast(v === 1 ? 'Counted as a point, not a free throw.' : 'Counted as 2 points, not a free throw.');
    render();
  };

  // Live: our team stat
  actions.act = function (x) {
    var g = gameById(route.id), parts = x.split(':'), t = parts[0], v = parts[1], tag = parts[2];
    clearFtPrompt();
    if (tag) ui.drawer = null;   // the grenade / clutch shot popup
    if (!ui.sel && t === 'foul' && v === 't') { ui.drawer = 'tech-us'; ui.techBench = false; return render(); }
    if (!ui.sel) { return pendKey('act', x); }
    if (t === 'make' || t === 'miss') v = parseInt(v, 10);
    var c = C.computeGame(g), pl = c.players[ui.sel];
    if (t === 'foul' && pl && C.outReason(pl, c.rules)) {
      padMsg(C.outReason(pl, c.rules) === 'ejected' ? 'That player has been ejected' : 'That player has already fouled out');
      return render();
    }
    var extra = null;
    if (tag === 'gr') extra = { gr: 1 };
    if (tag === 'cl' && clutchOk(g)) extra = { cl: 1 };
    var e = addEvent(g, 'us', ui.sel, t, v === '' ? undefined : v, extra);
    ui.flash = ui.sel;
    if (t === 'make' && v > 1) ui.prompt = { k: 'ast', p: ui.sel };
    else if (t === 'miss') ui.prompt = { k: 'reb', p: ui.sel };
    else if (t === 'chg') { ui.drawer = 'chgFoul'; ui.chgSeq = e.s; }
    else if (t === 'make' && v === 1) askFreeThrow(g, e);
    if (t === 'foul') {
      var after = C.computeGame(g), p = player(ui.sel);
      var notes = [foulNotice(pTag(p), after.players[ui.sel], after.rules, v === 't', true, v === 'f')];
      if (after.shooting.them && after.currentFouls.us === after.rules.bonusAt - 1) notes.push(g.opponent + ' shoot on the next foul (bonus).');
      notes = notes.filter(Boolean);
      if (notes.length) toast(notes.join(' '), notes.length > 1 || C.outReason(after.players[ui.sel], after.rules) ? 5000 : 0);
      if (v === 'p') startFtPrompt(g, 'them');
      if (v === 'f') startFtPrompt(g, 'them', true);
    }
    // Free throws usually come in pairs: keep the shooter selected. After a rebound or steal the same
    // player often scores next (a putback, a layup), so they stay selected too; tap another player to switch.
    if (!((t === 'make' || t === 'miss') && v === 1) && t !== 'reb' && t !== 'stl') ui.sel = null;
    render();
    return e;
  };

  actions.clutchToggle = function () {
    var g = gameById(route.id);
    if (!g) return;
    if (!g.clutch) {
      if (!clutchOk(g)) { padMsg('Clutch time is only in ' + (g.rules && g.rules.periods === 2 ? 'the 2nd half' : 'Q4') + ' and overtime'); return render(); }
      if (clutchGap(g) > C.CLUTCH_MARGIN) { padMsg('Clutch time needs the game within ' + C.CLUTCH_MARGIN + ' (it’s ' + clutchGap(g) + ' apart)'); return render(); }
    }
    g.clutch = !g.clutch; ui.msg = null;
    g.updated = Date.now();
    saveGame(g);
    toast(g.clutch ? 'Clutch time on: every play counts as clutch (good plays add more, mistakes cost more).' : 'Clutch time off.', 3500);
    render();
  };

  // GRENADE and CLUTCH keys: pick the player first, then the popup asks what the shot was.
  actions.shotAsk = function (x) {
    clearFtPrompt();
    var sg = gameById(route.id);
    if (x === 'clutch' && !clutchOk(sg)) { padMsg('Clutch shots only count in ' + (sg && sg.rules && sg.rules.periods === 2 ? 'the 2nd half' : 'Q4') + ' and overtime'); return render(); }
    if (!ui.sel) { return pendKey('shotAsk', x); }
    ui.drawer = x; ui.prompt = null;
    render();
  };

  actions.promptPick = function (x) {
    var g = gameById(route.id), pr = ui.prompt;
    ui.prompt = null;
    if (pr && x !== 'them') {
      // Our rebound after our own miss is always offensive; after their missed free throw, defensive.
      addEvent(g, 'us', x, pr.k === 'ast' ? 'ast' : 'reb', pr.k === 'ast' ? undefined : pr.k === 'dreb' ? 'd' : 'o');
      ui.flash = x;
      if (pr.k !== 'ast') { ui.sel = x; ui.side = 'us'; }   // the rebounder often scores next
    }
    render();
  };
  actions.promptSkip = function () {
    var pr = ui.prompt;
    ui.prompt = null;
    if (pr && (pr.k === 'fts' || pr.k === 'ftWho')) { ui.sel = null; ui.oppSel = null; ui.side = 'us'; }
    render();
  };

  // ----- Free throws after a foul -----
  // tm = the team shooting. Offered after every personal foul (it may be a shooting foul even before the
  // bonus); nothing is recorded until a shooter is picked. Scrimmage rules score fouled shots their own way.
  // flagrant: always two shots, no question first.
  function startFtPrompt(g, tm, flagrant) {
    if (!FT_GUIDE) return;
    var c = C.computeGame(g), r = c.rules;
    if (r.shotFoulAward) return;
    var bonus = c.inBonus[tm] || !!flagrant;
    ui.prompt = { k: 'ftWho', tm: tm, bonus: bonus, flag: !!flagrant, ask: !bonus, n: 2, oneAndOne: !flagrant && bonus && r.doubleBonusAt > 0 && !c.inDoubleBonus[tm] };
    if (bonus) ui.side = tm;   // show the shooting team's players / numbers
  }
  // Taps that answer the prompt strip (any other tap dismisses it).
  var PROMPT_KEYS = { promptPick: 1, promptSkip: 1, ftWho: 1, ftYes: 1, ftShot: 1, ftCount: 1 };
  function clearFtPrompt() { if (ui.prompt && (ui.prompt.k === 'ftWho' || ui.prompt.k === 'fts')) ui.prompt = null; }
  actions.ftYes = function () { var pr = ui.prompt; if (pr && pr.k === 'ftWho') { pr.ask = false; ui.side = pr.tm; } render(); };
  actions.ftWho = function (x) {
    var pr = ui.prompt;
    if (!pr || pr.k !== 'ftWho') return render();
    var p = x === '-' ? '' : x;
    ui.prompt = { k: 'fts', tm: pr.tm, p: p, n: pr.n, i: 1, oneAndOne: pr.oneAndOne };
    if (pr.tm === 'us') { ui.side = 'us'; ui.sel = p; } else { ui.side = 'them'; ui.oppSel = p || null; ui.sel = null; }
    render();
  };
  actions.ftCount = function () {
    var pr = ui.prompt;
    if (!pr || pr.k !== 'fts') return render();
    if (pr.oneAndOne) { pr.oneAndOne = false; pr.n = 1; }
    pr.n = pr.n >= 3 ? 1 : pr.n + 1;
    if (pr.n < pr.i) pr.n = pr.i;
    render();
  };
  actions.ftShot = function (x) {
    var g = gameById(route.id), pr = ui.prompt;
    if (!pr || pr.k !== 'fts') return render();
    var made = x === '1';
    // Their misses aren't recorded (the opponent's sheet keeps points and fouls only).
    if (pr.tm === 'us') { addEvent(g, 'us', pr.p, made ? 'make' : 'miss', 1); ui.flash = pr.p; }
    else if (made) addEvent(g, 'them', pr.p, 'make', 1);
    var last = pr.oneAndOne ? (!made || pr.i >= 2) : pr.i >= pr.n;
    if (!last) { pr.i++; return render(); }
    ui.sel = null; ui.oppSel = null; ui.side = 'us';
    // A missed last free throw is live: ask who got the rebound.
    ui.prompt = made ? null : pr.tm === 'us' ? { k: 'reb', p: pr.p } : { k: 'dreb' };
    render();
  };

  // Live: opponent
  // Records a foul on an opponent ('' = no number) and shows any warning it causes.
  // link: seq of the charge this offensive foul came from, so undo removes the pair together.
  function oppFoul(g, num, v, confirm, link) {
    var e = addEvent(g, 'them', num, 'foul', v);
    if (link) { e.of = link; saveGame(g); }
    var c = C.computeGame(g);
    var note = num ? foulNotice(g.opponent + ' #' + num, c.opp[num], c.rules, v === 't', false, v === 'f') : (v === 'f' ? 'Flagrant foul on ' + g.opponent + '. Two free throws.' : '');
    if (confirm) note = confirm + (note ? ' ' + note : '');
    if (note) toast(note, num && C.outReason(c.opp[num], c.rules) ? 5000 : 0);
  }

  function chgConfirm(g, num) { return 'Offensive foul on ' + g.opponent + (num ? ' #' + num : ' (no number)') + '.'; }

  actions.oppAct = function (x) {
    var g = gameById(route.id), parts = x.split(':'), t = parts[0], v = parts[1];
    clearFtPrompt();
    if (t === 'make') v = parseInt(v, 10);
    if (t === 'foul' && v === 't' && !ui.oppSel) { ui.drawer = 'tech-them'; ui.techBench = false; return render(); }
    if (t === 'foul') { oppFoul(g, ui.oppSel || '', v); if (v === 'p') startFtPrompt(g, 'us'); if (v === 'f') startFtPrompt(g, 'us', true); }
    else {
      var e = addEvent(g, 'them', ui.oppSel || '', t, v);
      if (t === 'make' && v === 1) askFreeThrow(g, e);
    }
    if (!(t === 'make' && v === 1)) ui.oppSel = null;
    render();
  };

  actions.kp = function (x) {
    if (x === 'del') ui.kp = ui.kp.slice(0, -1);
    else if (x === '00') ui.kp = '00';
    else if (ui.kp.length < 2 && ui.kp !== '00') ui.kp += x;
    render();
  };
  actions.oppRm = function (x) {
    var g = gameById(route.id), n = String(x);
    var plays = g.events.filter(function (e) { return e.tm === 'them' && String(e.p) === n; }).length;
    if (plays) { toast('#' + n + ' has ' + plays + ' play' + (plays === 1 ? '' : 's') + '. Remove ' + (plays === 1 ? 'it' : 'them') + ' in the Play log first (or Undo).', 4500); return; }
    if (ui.armed !== 'onum' + n) { ui.armed = 'onum' + n; return render(); }
    g.oppNums = (g.oppNums || []).filter(function (y) { return String(y) !== n; });
    if (ui.oppSel === n) ui.oppSel = null;
    ui.armed = null;
    saveGame(g);
    toast('Removed #' + n + '.');
    render();
  };
  // ----- Notifications when a game's stats are released (Web Push through the publishing worker) -----
  // Each browser turns them on for itself (Settings / Account); releasing a game sends one to every browser that has.
  // iPhone and iPad only allow it in the Home Screen app (iOS 16.4 or later).
  function pushBase() { return String((meta.settings && meta.settings.publishUrl) || '').replace(/\/+$/, ''); }
  function pushState() {
    var ua = navigator.userAgent || '', ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
    var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (!pushBase()) return 'noworker';
    if (ios && !standalone) return 'ios-browser';
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window) || location.protocol !== 'https:') return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    return 'ok';
  }
  // Whether this browser is subscribed: looked up once per visit to Settings (ui.pushOn: true / false / null = checking).
  function checkPush() {
    if (ui.pushChecking || pushState() !== 'ok') return;
    ui.pushChecking = true;
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); })
      .then(function (s) { ui.pushOn = !!s; ui.pushChecking = false; if (route.name === 'settings') render(); })['catch'](function () { ui.pushChecking = false; ui.pushOn = false; });
  }
  function notifySection() {
    var st = pushState(), h = '<h2>Notifications</h2>';
    if (st === 'noworker') return h + '<p class="note">Notifications aren’t set up yet' + (viewer ? '.' : ': they go through the publishing worker (Settings → Sharing → Publish address).') + '</p>';
    if (st === 'ios-browser') return h + '<p class="note">To get a notification when a game’s stats are released, add Scorebook to your Home Screen first (in Safari: <b>Share</b> → <b>Add to Home Screen</b>), open it from there, and turn notifications on here. iPhone only allows notifications for Home Screen apps.</p>';
    if (st === 'unsupported') return h + '<p class="note">This browser can’t show notifications from the app' + (location.protocol !== 'https:' ? ' at this address (it needs the https one)' : '') + '.</p>';
    if (st === 'denied') return h + '<p class="note">Notifications are blocked for this site. Allow them in the browser’s site settings (the icon next to the address, or iPhone Settings → Notifications → Scorebook), then come back here.</p>';
    if (ui.pushOn === undefined || ui.pushOn === null) checkPush();
    var on = ui.pushOn === true;
    return h + '<p class="note">' + (on ? '<b>On for this ' + (phoneNow() ? 'phone' : 'browser') + '.</b> You’ll get a notification when a game’s stats are released.'
      : 'Get a notification on this ' + (phoneNow() ? 'phone' : 'browser') + ' when a game’s stats are released.') + '</p>' +
      '<div class="form"><button class="btn' + (on ? '' : ' pri') + '" data-a="' + (on ? 'pushOff' : 'pushOn') + '">' + (on ? 'Turn off notifications' : 'Turn on notifications') + '</button></div>';
  }
  function urlKey(b64) {
    var s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4)), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function postJson(url, body, key) {
    return fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, key ? { Authorization: 'Bearer ' + key } : {}), body: JSON.stringify(body) })
      .then(function (r) { return r.json()['catch'](function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('error ' + r.status)); return j; }); });
  }
  actions.pushOn = function () {
    if (pushState() !== 'ok') return render();
    // Asked straight from the tap (browsers only show the question for a tap).
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') { toast('Notifications weren’t allowed.'); return render(); }
      return fetch(pushBase() + '/push/key').then(function (r) { return r.json(); }).then(function (k) {
        if (!k.key) throw new Error(k.error || 'no key');
        return navigator.serviceWorker.ready.then(function (reg) {
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(k.key) });
        });
      }).then(function (sub) { return postJson(pushBase() + '/push/sub', sub.toJSON()); })
        .then(function () { ui.pushOn = true; lsSet('sb-push', 'on'); toast('Notifications are on.'); render(); });
    })['catch'](function (e) {
      var m = String((e && e.message) || e);
      toast('Couldn’t turn notifications on: ' + (/fetch|network|load/i.test(m) ? 'the notification server couldn’t be reached. Try again with an internet connection.' : m), 6000);
      render();
    });
  };
  actions.pushOff = function () {
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      var ep = sub.endpoint;
      return sub.unsubscribe().then(function () { return postJson(pushBase() + '/push/unsub', { endpoint: ep })['catch'](function () {}); });
    }).then(function () { ui.pushOn = false; lsSet('sb-push', 'never'); toast('Notifications are off.'); render(); })['catch'](function (e) { toast('Couldn’t turn them off: ' + (e.message || e)); });
  };
  // After a release: tell every subscribed browser (the publish key proves it's the scorebook asking).
  function sendReleasePush(g) {
    var s = meta.settings || {};
    if (testMode || !pushBase() || !s.publishKey) return;
    var c = C.computeGame(g), wl = c.score.us > c.score.them ? 'W' : c.score.us < c.score.them ? 'L' : 'T';
    postJson(pushBase() + '/push/send', {
      title: 'Game stats are out', tag: 'rel-' + g.id,
      body: meta.team.name + ' ' + c.score.us + ', ' + (g.opponent || 'Opponent') + ' ' + c.score.them + (g.status === 'final' ? ' (' + wl + ')' : '') + ' · ' + R.fmtDate(g.date).replace(/, \d{4}$/, '') + '. Tap to see the stats.',
      url: location.origin + location.pathname + '#report/' + g.id
    }, s.publishKey).then(function (r) {
      toast('Released. Notified ' + r.sent + ' device' + (r.sent === 1 ? '' : 's') + '.');
    })['catch'](function (e) { toast('Released, but notifications didn’t go out: ' + (e.message || e), 5000); });
  }

  actions.lockedGame = function () { toast('Game stats aren’t available yet. They’ll show up once your coach releases them.', 3500); };
  actions.releaseGame = function (x) {
    var g = gameById(x);
    if (!g || viewer) return;
    if (!confirmed) return ask({ title: 'Release this game to players?', ok: 'Release to players',
      body: '<p><b>' + esc(R.title(g, meta)) + '</b></p><p>Every player account will be able to see this game: the score, the report, every player’s stats from it, and it will count in their season stats and player pages.</p>' +
        '<p class="note">You can revoke it later; it then disappears for players again.' + (pushBase() && (meta.settings || {}).publishKey ? ' Everyone who turned notifications on gets one.' : '') + '</p>' }, 'releaseGame', x);
    meta.released = meta.released || {};
    meta.released[g.id] = { at: Date.now() };
    saveMeta();
    toast('Released to players.');
    sendReleasePush(g);
    render();
  };
  actions.revokeGame = function (x) {
    var g = gameById(x);
    if (!g || viewer) return;
    if (!confirmed) return ask({ title: 'Revoke this game from players?', ok: 'Revoke', danger: true,
      body: '<p><b>' + esc(R.title(g, meta)) + '</b></p><p>Player accounts will no longer see this game, and it drops out of their season stats and player pages. Nothing is deleted; you can release it again any time.</p>' }, 'revokeGame', x);
    if (meta.released) delete meta.released[g.id];
    saveMeta();
    toast('Revoked: hidden from players again.');
    render();
  };
  actions.kpAdd = function () {
    var g = gameById(route.id);
    if (!ui.kp) return;
    g.oppNums = g.oppNums || [];
    if (g.oppNums.indexOf(ui.kp) < 0) g.oppNums.push(ui.kp);
    if (ui.kpFor === 'chg') {
      // From the charge sheet: record the foul and stay on our side.
      ui.kpFor = null; ui.drawer = null;
      oppFoul(g, ui.kp, 'p', chgConfirm(g, ui.kp), ui.chgSeq);
      ui.chgSeq = null;
      ui.kp = '';
      return render();
    }
    ui.oppSel = ui.kp; ui.kp = ''; ui.drawer = null; ui.side = 'them';
    saveGame(g);
    render();
  };

  // Timeout countdown, shown in the live footer in place of the last-play line.
  // It updates only its own text each tick, so the screen isn't redrawn every second.
  var TIMEOUT_SECS = { full: 60, short: 30 }, timerTick = null;
  function startTimer(g, tm, v, seq) {
    ui.timer = { game: g.id, tm: tm, v: v, seq: seq, end: Date.now() + TIMEOUT_SECS[v] * 1000 };
    clearInterval(timerTick);
    timerTick = setInterval(tickTimer, 250);
  }
  function stopTimer() { ui.timer = null; clearInterval(timerTick); timerTick = null; }
  function timerLeft() { return Math.max(0, Math.ceil((ui.timer.end - Date.now()) / 1000)); }
  function fmtClock(s) { return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }
  function tickTimer() {
    var t = ui.timer;
    if (!t) return stopTimer();
    var left = timerLeft(), el = document.getElementById('to-clock');
    if (el) el.textContent = left ? fmtClock(left) : '0:00';
    if (left || t.done) return;
    // Time's up: turn the chip red, buzz the tablet if it can, and clear it after a few seconds.
    t.done = true;
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    if (route.name === 'game') render();
    setTimeout(function () { if (ui.timer === t) { stopTimer(); if (route.name === 'game') render(); } }, 8000);
  }
  function timerChip(g) {
    var t = ui.timer, left = timerLeft();
    return '<button class="to-clock' + (t.done ? ' done' : '') + '" data-a="endTimer">' +
      '<span class="who">' + esc(t.tm === 'us' ? meta.team.name : g.opponent) + ' · ' + (t.v === 'short' ? '30-second' : 'full') + ' timeout</span>' +
      '<b id="to-clock" class="num">' + fmtClock(left) + '</b><small>' + (t.done ? 'Time’s up' : 'Tap to end') + '</small></button>';
  }
  actions.endTimer = function () { stopTimer(); render(); };

  actions.timeout = function (x) {
    var g = gameById(route.id), p = x.split(':');
    var e = addEvent(g, p[0], '', 'timeout', p[1]);
    startTimer(g, p[0], p[1], e.s);
    ui.drawer = null;
    var c = C.computeGame(g), left = c.timeoutsLeft[p[0]];
    toast((p[0] === 'us' ? meta.team.name : g.opponent) + ' timeout.' + (c.rules.timeoutsUnlimited ? '' : ' ' + left.full + ' full + ' + left.short + ' short left.'));
    render();
  };

  // A charge and the offensive foul it drew are one play: removing either removes both.
  function linkedSeqs(g, s) {
    var out = [s];
    g.events.forEach(function (e) {
      if (e.s === s && e.of) out.push(e.of);
      if (e.of === s) out.push(e.s);
    });
    return out;
  }

  // Undo removes the last play, skipping over subs (change those in the Subs sheet).
  actions.undo = function () {
    var g = gameById(route.id), i = g.events.length - 1;
    while (i >= 0 && g.events[i].t === 'sub') i--;
    if (i < 0) { toast('Nothing to undo. Use Subs to change who’s on court.'); return; }
    var e = g.events[i];
    var gone = linkedSeqs(g, e.s), removed = g.events.filter(function (x) { return gone.indexOf(x.s) >= 0; });
    g.events = g.events.filter(function (x) { return gone.indexOf(x.s) < 0; });
    if (ui.timer && gone.indexOf(ui.timer.seq) >= 0) stopTimer();
    saveGame(g);
    ui.prompt = null;
    toast('Undid: ' + removed.map(function (x) { return describe(x, g); }).join(' + '));
    render();
  };

  actions.rmEvent = function (x) {
    var g = gameById(route.id), s = parseInt(x, 10);
    if (ui.armed !== 'ev' + s) { ui.armed = 'ev' + s; return render(); }
    var gone = linkedSeqs(g, s);
    g.events = g.events.filter(function (e) { return gone.indexOf(e.s) < 0; });
    if (ui.timer && ui.timer.game === g.id && gone.indexOf(ui.timer.seq) >= 0) stopTimer();
    // Removing a logged sub changes who is on court now.
    if (g.subLog) g.onCourt = C.lineupAfter(g);
    ui.armed = null;
    saveGame(g);
    render();
  };

  actions.setQ = function (x) {
    var g = gameById(route.id), prev = g.quarter;
    g.quarter = parseInt(x, 10);
    if (g.clutch && !clutchOk(g)) g.clutch = false;   // went back to an earlier period
    ui.drawer = null; ui.prompt = null;
    saveGame(g);
    var c = C.computeGame(g), r = c.rules, msg;
    if (r.scoreResets && g.quarter > prev) {
      // Say how the period that just ended went, since the scoreboard goes back to 0–0.
      var a = c.byPeriod.us[prev - 1], b = c.byPeriod.them[prev - 1];
      msg = C.periodLabel(prev, r) + ' ' + (a > b ? 'to ' + meta.team.name : a < b ? 'to ' + g.opponent : 'tied') + ' ' + a + '–' + b + '. ' +
        C.periodLabel(g.quarter, r) + ' started.';
    } else {
      msg = C.periodLabel(g.quarter, r) + ' started' + (r.bonusAt ? ' · team fouls ' + c.currentFouls.us + '–' + c.currentFouls.them : '');
    }
    toast(msg, r.scoreResets ? 4500 : 0);
    render();
  };


  // ---------- Finish-game animation ----------
  // Plays over the report when a game ends (End game): light rays, the
  // tiger and the opponent's initials, both scores counting up, a WIN / LOSS / TIE stamp, confetti for a
  // win, the period-by-period results and the top performer. Tap to skip ahead; See the report closes it.
  function showFinale(g) {
    var old = document.getElementById('finale');
    if (old) old.parentNode.removeChild(old);
    var c = C.computeGame(g), r = c.rules, us = c.score.us, them = c.score.them, res = us > them ? 'win' : us < them ? 'loss' : 'tie';
    var scrim = g.type === 'scrimmage', ot = !r.openEnded && c.periods > r.periods;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Top performer by Game Score.
    var star = null, A = gsBase();
    Object.keys(c.players).forEach(function (id) {
      var l = c.players[id], v = C.rawScore(l);
      if (!star || v > star.v) star = { id: id, l: l, v: v };
    });
    var sp = star && (player(star.id) || R.findPlayer(g, meta, star.id));
    var starText = star && star.l.pts + star.l.oreb + star.l.dreb + star.l.ast > 0 ? esc(pTag(sp || {}) || 'Player') + ' · Game Score <b>' + C.fmtGs(C.gameScore(star.l, A)) + '</b> · <b>' + star.l.pts + '</b> pts · ' +
      (star.l.oreb + star.l.dreb) + ' reb · ' + star.l.ast + ' ast' + (star.l.stl ? ' · ' + star.l.stl + ' stl' : '') : '';
    // Period boxes, each marked with who won it.
    // Only periods actually played (a game ended early doesn't show empty ones).
    var played = g.quarter || 1;
    for (var pq = 0; pq < c.periods; pq++) if (c.byPeriod.us[pq] + c.byPeriod.them[pq] > 0) played = Math.max(played, pq + 1);
    var boxes = '';
    for (var q = 0; q < Math.min(played, c.periods); q++) {
      var a = c.byPeriod.us[q], b = c.byPeriod.them[q];
      boxes += '<div class="fin-q ' + (a > b ? 'u' : a < b ? 't' : 'e') + '" style="animation-delay:' + (2.6 + q * 0.09).toFixed(2) + 's"><span>' + C.periodLabel(q + 1, r) +
        '</span><b>' + a + '–' + b + '</b></div>';
    }
    var confetti = '';
    if (res === 'win' && !reduce) {
      var colors = ['#2340C8', '#9DB0FF', '#FFFFFF', '#F5C542', '#4E6AF7'];
      for (var k = 0; k < 46; k++) {
        confetti += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;background:' + colors[k % colors.length] + ';animation-delay:' + (2.15 + Math.random() * 0.6).toFixed(2) +
          's;animation-duration:' + (2.4 + Math.random() * 1.8).toFixed(2) + 's;--drift:' + Math.round(Math.random() * 160 - 80) + 'px;--spin:' + Math.round(360 + Math.random() * 720) +
          'deg;width:' + (6 + Math.round(Math.random() * 6)) + 'px;height:' + (10 + Math.round(Math.random() * 8)) + 'px"></i>';
      }
    }
    var stamp = res === 'win' ? 'WIN' : res === 'loss' ? 'LOSS' : 'TIE';
    var won = scrim && r.scoreResets ? '<div class="fin-sub">' + (r.periods === 2 ? 'Halves' : 'Quarters') + ' won ' + c.periodsWon.us + '–' + c.periodsWon.them +
      (c.periodsWon.tied ? ' (' + c.periodsWon.tied + ' tied)' : '') + '</div>' : '';
    var el = document.createElement('div');
    el.id = 'finale';
    el.className = 'fin ' + res + (reduce ? ' still' : '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Final: ' + meta.team.name + ' ' + us + ', ' + (g.opponent || 'Opponent') + ' ' + them);
    el.innerHTML = '<div class="fin-rays"></div><div class="fin-glow"></div><div class="fin-confetti">' + confetti + '</div>' +
      '<div class="fin-card"><div class="fin-eye">' + (scrim ? 'Scrimmage · ' : '') + 'Final' + (ot ? ' / OT' : '') + ' · ' + esc(R.fmtDate(g.date).replace(/, \d{4}$/, '')) +
      ' · ' + (g.homeAway === 'away' ? 'Away' : 'Home') + '</div>' +
      '<div class="fin-score"><div class="fin-team us"><div class="fin-badge us"><img src="icons/tiger-head-white.png" alt=""></div><b>' + esc(meta.team.name) + '</b></div>' +
      '<div class="fin-nums"><span class="n us' + (us > them ? ' top' : '') + '" data-to="' + us + '">' + (reduce ? us : 0) + '</span><span class="dash">–</span>' +
      '<span class="n them' + (them > us ? ' top' : '') + '" data-to="' + them + '">' + (reduce ? them : 0) + '</span></div>' +
      '<div class="fin-team them"><div class="fin-badge them' + (oppLogo(g.opponent) ? ' logo"><img src="' + oppLogo(g.opponent) + '" alt="">' : '"><span>' + esc(oppInitials(g.opponent)) + '</span>') + '</div><b>' + esc(g.opponent || 'Opponent') + '</b></div></div>' +
      '<div class="fin-stamp"><span>' + stamp + '</span></div>' + won +
      '<div class="fin-qs">' + boxes + '</div>' +
      (starText ? '<div class="fin-star"><small>Top performer</small>' + starText + '</div>' : '') +
      '<button class="fin-go" type="button">See the report</button></div>';
    document.body.appendChild(el);
    // Count the scores up (ease-out) after the badges arrive.
    var nums = el.querySelectorAll('.fin-nums .n'), t0 = null, start = 600, dur = 1300;
    function tick(t) {
      if (!el.parentNode) return;
      if (t0 === null) t0 = t;
      var p = Math.max(0, Math.min(1, (t - t0 - start) / dur)), e = 1 - Math.pow(1 - p, 3);
      for (var i = 0; i < nums.length; i++) nums[i].textContent = Math.round(+nums[i].getAttribute('data-to') * e);
      if (p < 1 && !el.classList.contains('skip')) requestAnimationFrame(tick);
      else for (var j = 0; j < nums.length; j++) nums[j].textContent = nums[j].getAttribute('data-to');
    }
    if (!reduce && window.requestAnimationFrame) requestAnimationFrame(tick);
    function close() {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 300);
      document.removeEventListener('keydown', onKey);
    }
    // First tap while it plays jumps to the end; after that (or on the button) it closes.
    var opened = Date.now();
    el.addEventListener('click', function (ev) {
      if (ev.target.classList.contains('fin-go')) return close();
      if (Date.now() - opened < 3500 && !el.classList.contains('skip')) { el.classList.add('skip'); return; }
      close();
    });
    function onKey(ev) { if (ev.key === 'Escape' || ev.key === 'Enter') close(); }
    document.addEventListener('keydown', onKey);
  }

  actions.endGame = function () {
    var eg = gameById(route.id);
    if (eg && eg.clutch && confirmed) eg.clutch = false;
    var g = gameById(route.id);
    if (!confirmed) {
      var c = C.computeGame(g), r = c.rules, scr = g.type === 'scrimmage', early = !r.openEnded && g.quarter < r.periods;
      return ask({ title: 'End the ' + (scr ? 'scrimmage' : 'game') + (early ? ' early' : '') + '?', ok: 'End ' + (scr ? 'scrimmage' : 'game') + ' — final',
        body: '<p class="ask-score">' + esc(meta.team.name) + ' ' + c.score.us + ' – ' + c.score.them + ' ' + esc(g.opponent || 'Opponent') + '</p>' +
          (early ? '<p>It’s only ' + esc(C.periodLabel(g.quarter, r)) + ' of ' + r.periods + '.</p>' : '') +
          (!r.openEnded && !early && c.score.us === c.score.them ? '<p>The score is tied.</p>' : '') +
          '<p class="note">It can be reopened for an hour after it ends; then it locks.</p>' }, 'endGame');
    }
    g.status = 'final';
    g.ended = Date.now();
    saveGame(g);
    go('#report/' + g.id);
    showFinale(g);
  };

  actions.reopen = function () {
    var g = gameById(route.id);
    if (gameLocked(g)) { toast('This game is locked. Finished games can only be changed in the database.'); return; }
    if (!confirmed) return ask({ title: 'Reopen this game?', ok: 'Reopen game', body: '<p class="note">It goes back to live scoring. It locks for good an hour after it ended (' + esc(new Date(lockAt(g)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })) + ').</p>' }, 'reopen');
    g.status = 'live';
    saveGame(g);
    go('#game/' + g.id);
  };

  // Subs are logged as events so plus/minus knows who was on court. Taking a player
  // off and straight back on (or the reverse) cancels out instead of logging both.
  function logSub(g, id, v) {
    if (!g.subLog) return;
    var last = g.events[g.events.length - 1];
    if (last && last.t === 'sub' && last.p === id && last.v !== v && last.q === g.quarter) g.events.pop();
    else addEvent(g, 'us', id, 'sub', v);
  }

  // Returns why a player can't come in ('' if they can), with a toast saying so.
  function blockedFromCourt(g, id) {
    var c = C.computeGame(g), l = c.players[id], why = l ? C.outReason(l, c.rules) : '';
    if (why) toast(why === 'ejected' ? 'That player has been ejected.' : 'That player has fouled out.');
    return why;
  }

  function cameIn(g, id) {
    if (g.appeared.indexOf(id) < 0) g.appeared.push(id);
    // Keep the game's roster snapshot complete for players added mid-season.
    var p = player(id);
    if (p && !find(g.roster, id)) g.roster.push({ id: p.id, num: p.num, first: p.first, last: p.last });
  }

  function putIn(g, id) { g.onCourt.push(id); logSub(g, id, 'in'); cameIn(g, id); saveGame(g); }

  function takeOff(g, id) {
    g.onCourt.splice(g.onCourt.indexOf(id), 1);
    logSub(g, id, 'out');
    if (ui.sel === id) ui.sel = null;
    saveGame(g);
  }

  // The player coming in takes the outgoing player's card position, so the others don't move.
  function swapPlayers(g, outId, inId) {
    g.onCourt[g.onCourt.indexOf(outId)] = inId;
    logSub(g, outId, 'out');
    logSub(g, inId, 'in');
    cameIn(g, inId);
    if (ui.sel === outId) ui.sel = null;
    saveGame(g);
  }

  function subName(id) { return pTag(player(id) || {}); }

  // How many the lineup must have to save: five, or fewer when not enough players can still play.
  function lineupNeed(g, court) {
    var c = C.computeGame(g), able = court.length;
    seasonPlayers().forEach(function (p) {
      if (court.indexOf(p.id) < 0 && !C.outReason(c.players[p.id] || C.emptyLine(), c.rules)) able++;
    });
    return Math.min(5, able);
  }

  // Subs sheet: a draft of the next lineup. Tap anyone to put them in or take them off, in any
  // order and with any count along the way; Save makes the subs once the lineup is full.
  actions.lineupTap = function (x) {
    var g = gameById(route.id), lu = ui.lineup || (ui.lineup = g.onCourt.filter(Boolean)), i = lu.indexOf(x);
    if (i >= 0) lu.splice(i, 1);
    else if (g.onCourt.indexOf(x) >= 0 || !blockedFromCourt(g, x)) lu.push(x);
    else return;
    render();
  };

  // '#12', or the name for a player with no number yet.
  function shortTag(id) { var p = player(id) || {}; return p.num ? '#' + p.num : shortName(p); }

  // Each player coming in takes the card spot of one going off (in the order they were tapped),
  // so the rest of the lineup stays where it is on screen.
  actions.lineupSave = function () {
    var g = gameById(route.id), court = g.onCourt.filter(Boolean), lu = ui.lineup || court;
    if (lu.length !== lineupNeed(g, court)) return;
    var outs = court.filter(function (id) { return lu.indexOf(id) < 0; }), ins = lu.filter(function (id) { return court.indexOf(id) < 0; });
    outs.forEach(function (id, k) { if (k < ins.length) swapPlayers(g, id, ins[k]); else takeOff(g, id); });
    ins.slice(outs.length).forEach(function (id) { putIn(g, id); });
    if (ins.length || outs.length) {
      toast(ins.length && outs.length && ins.length === outs.length
        ? ins.map(function (id, k) { return shortTag(id) + ' in for ' + shortTag(outs[k]); }).join(' · ')
        : (ins.length ? 'In: ' + ins.map(function (id) { return subName(id); }).join(', ') : '') +
          (ins.length && outs.length ? ' · ' : '') + (outs.length ? 'Off: ' + outs.map(function (id) { return subName(id); }).join(', ') : ''));
    }
    ui.drawer = null; ui.lineup = null;
    render();
  };


  actions.drawer = function (x) {
    // 'keypad-chg' is the number keypad opened from the charge sheet: the number gets the offensive foul.
    ui.kpFor = x === 'keypad-chg' ? 'chg' : null;
    if (x === 'keypad-chg') x = 'keypad';
    ui.drawer = x; ui.prompt = null; ui.armed = null; ui.pendSub = null; ui.techBench = false; ui.lineup = null;
    if (x === 'log') { ui.logQ = ''; ui.logTeam = 'all'; ui.logType = 'all'; }
    if (x === 'keypad') ui.kp = '';
    render();
  };
  actions.takeOver = function () {
    var g = gameById(route.id);
    if (!g) return;
    if (ui.armed !== 'takeover') { ui.armed = 'takeover'; return render(); }
    ui.armed = null;
    var u = Cloud.currentUser();
    g.scorer = { device: DEVICE_ID, name: deviceName(), who: (u && u.email) || '', at: Date.now() };
    saveGame(g);
    toast('You’re scoring this game now.');
    render();
  };
  actions.boxTab = function (x) { ui.boxTab = x; render(); };
  actions.goBack = function () { if (window.history.length > 1) window.history.back(); else go('#home'); };
  actions.viewAs = function (x) {
    if (realRole !== '' || viewer) return;
    var sel = document.getElementById('va-player');
    viewAs = x === 'player' ? { role: 'player', id: (sel && sel.value) || '' } : { role: 'view' };
    try { sessionStorage.setItem('sb-view-as', JSON.stringify(viewAs)); } catch (e) {}
    setViewer(realRole);
    toast('Now viewing as ' + (x === 'player' ? 'a player' : 'a coach') + '. Tap Back to my view to switch back.', 4000);
    go('#home');
  };
  actions.viewAsOff = function () {
    viewAs = null;
    try { sessionStorage.removeItem('sb-view-as'); } catch (e) {}
    setViewer(realRole);
    toast('Back to your own view.');
    go('#settings');
  };
  actions.reportSide = function (x) { ui.reportSide = x; render(); window.scrollTo(0, 0); };
  actions.playerFull = function (x) { ui.playerFull = x === '1'; render(); window.scrollTo(0, 0); };
  actions.reportFull = function (x) { ui.reportFull = x === '1'; render(); window.scrollTo(0, 0); };
  // Print a game: the Dalton page, the opponent's page, or both (each on its own sheet).
  actions.printReportPick = function () { ui.drawer = 'printReport'; render(); };
  actions.printReport = function (x) {
    var g = gameById(route.id);
    if (!g) return;
    var names = ui.reportNames || meta.settings.names || 'first', o = { names: names, logo: LOGO, oppLogo: oppLogo(g.opponent), gsBase: gsBase() };
    // Both: our page (with the game sections), then only their own numbers, so nothing prints twice.
    if (x === 'overview') return printHtml(R.overview(g, meta, o));
    var sides = x === 'both' ? ['us', 'them'] : [x];
    printHtml(sides.map(function (sd) { o.side = sd; o.shared = !(x === 'both' && sd === 'them'); return R.render(g, meta, o); }).join(''));
  };
  function printHtml(html) {
    var root = document.getElementById('print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = html;
    document.documentElement.classList.add('print-stats');
    ui.drawer = null;
    render();
    setTimeout(function () { window.print(); }, 60);
  }
  actions.closeDrawer = function () { ui.drawer = null; ui.armed = null; ui.kpFor = null; ui.pendSub = null; ui.subOut = null; ui.techBench = false; ui.lineup = null; render(); };

  // Technicals off the court (team name, then TECH): head coach, assistant, a bench player or the team.
  actions.techBenchPick = function () { ui.techBench = true; render(); };
  actions.techBack = function () { ui.techBench = false; render(); };
  actions.techTo = function (x) {
    var g = gameById(route.id), p = x.split(':'), tm = p[0], w = p[1], id = p.slice(2).join(':');
    var e = addEvent(g, tm, w === 'bench' ? id : '', 'foul', 't');
    e.w = w;
    saveGame(g);
    ui.drawer = null; ui.techBench = false;
    var c = C.computeGame(g), team = tm === 'us' ? meta.team.name : g.opponent, notes = [];
    if (w === 'bench') {
      var name = tm === 'us' ? subName(id) : g.opponent + ' #' + id;
      notes.push('Technical on ' + name + ' (bench).');
      notes.push(foulNotice(name, (tm === 'us' ? c.players : c.opp)[id], c.rules, true, false));
    } else {
      notes.push('Technical on the ' + team + ' ' + { hc: 'head coach', ac: 'assistant coach', team: 'team' }[w] + '.');
    }
    if (w !== 'team') notes.push(coachNotice(team, C.coachStatus(c.staff[tm], c.rules), w));
    notes = notes.filter(Boolean);
    toast(notes.join(' '), notes.length > 1 ? 6000 : 0);
    render();
  };

  function coachNotice(team, cs, w) {
    if (cs.out === 'direct') return team + '’s head coach is ejected (' + cs.direct + ' direct technicals).';
    if (cs.out === 'total') return team + '’s head coach is ejected (' + cs.total + ' technicals on the bench).';
    var out = [];
    if (w === 'hc' && cs.direct === 1) out.push('The head coach must stay seated.');
    if (cs.next === 'any') out.push('One more bench technical ejects the head coach.');
    else if (cs.next === 'direct') out.push('One more technical on the head coach ejects them.');
    return out.join(' ');
  }
  actions.chgFoul = function (x) {
    var g = gameById(route.id);
    ui.drawer = null;
    oppFoul(g, x, 'p', chgConfirm(g, x), ui.chgSeq);
    ui.chgSeq = null;
    render();
  };

  // New game
  actions.draftSide = function (x) { draft.homeAway = x; render(); };
  actions.draftStarter = function (x) {
    var i = draft.starters.indexOf(x);
    if (i >= 0) draft.starters.splice(i, 1);
    else if (draft.starters.length < 5) draft.starters.push(x);
    else toast('Five starters already picked. Tap one to remove it.');
    render();
  };
  // Schedule
  actions.rosterToggle = function () {
    ui.rosterOpen = !(ui.rosterOpen === undefined ? !seasonPlayers().length : ui.rosterOpen);
    render();
    if (ui.rosterOpen) { var el = document.querySelector('.add-area'); if (el) el.scrollIntoView(); var n = document.getElementById('np-num'); if (n) n.focus(); }
  };
  actions.schedToggle = function () {
    ui.schedOpen = !(ui.schedOpen === undefined ? !seasonSchedule().length : ui.schedOpen);
    render();
    if (ui.schedOpen) { var el = document.querySelector('.add-area'); if (el) el.scrollIntoView(); }
  };
  actions.schedRead = function () {
    var el = document.getElementById('sch-text'), text = el ? el.value : '';
    if (!text.trim()) { toast('Paste the schedule first, or upload a file.'); return; }
    ui.schedText = text;
    readSchedule(text);
  };
  actions.schedCancel = function () { ui.schedPreview = null; render(); };
  actions.schedAdd = function () {
    var rows = ui.schedPreview.rows;
    rows.forEach(function (x) {
      meta.schedule.push({ id: uid(), seasonId: meta.currentSeasonId, date: x.date, time: x.time, opponent: x.opponent,
        homeAway: x.homeAway, location: x.location, gameId: null });
    });
    saveMeta();
    ui.schedPreview = null; ui.schedText = '';
    toast('Added ' + rows.length + ' game' + (rows.length === 1 ? '' : 's') + ' to the schedule.');
    render();
  };
  actions.schedEdit = function (x) { if (playerAcct || !find(meta.schedule, x)) return; ui.drawer = 'schedEdit'; ui.schedEditId = x; ui.armed = null; render(); };
  actions.rmSched = function (x) {
    if (ui.armed !== 'sch' + x) { ui.armed = 'sch' + x; return render(); }
    ui.armed = null;
    meta.schedule = meta.schedule.filter(function (s) { return s.id !== x; });
    markGone(x);
    saveMeta();
    render();
  };
  // Opens New game filled in from the schedule; starting it marks the entry as played.
  actions.startScheduled = function (x) {
    var s = find(meta.schedule, x);
    // 'TBD' (a tournament game whose opponent isn't known yet) leaves the opponent for you to fill in.
    draft = { opponent: /^tbd$/i.test(s.opponent) ? '' : s.opponent, date: s.date < today() ? today() : s.date, location: s.location, homeAway: s.homeAway, starters: [], schedId: s.id };
    if (s.type === 'scrimmage') { draft.type = 'scrimmage'; draft.rules = C.copyRules(meta.settings.scrimRules || C.scrimmageRules(meta.settings.rules)); }
    go('#new');
  };

  // Scrimmage: starts from the last scrimmage's rules (or the defaults) so the setup is usually one tap.
  actions.draftType = function (x) {
    draft.type = x;
    draft.rules = x === 'scrimmage' ? C.copyRules(meta.settings.scrimRules || C.scrimmageRules(meta.settings.rules)) : null;
    ui.moreRules = false;
    render();
  };
  actions.draftPeriods = function (x) { draft.rules.periods = parseInt(x, 10); render(); };
  actions.moreRules = function () { ui.moreRules = true; render(); };

  actions.draftRules = function (x) { draft.rules = x === 'on' ? C.copyRules(meta.settings.rules) : null; render(); };

  // "1, 3 7/13" → ['1', '3', '7', '13']: jersey numbers, no repeats.
  function parseNums(text) {
    var out = [];
    String(text || '').split(/[^0-9]+/).forEach(function (n) { if (n && n.length <= 2 && out.indexOf(n) < 0) out.push(n); });
    return out;
  }

  actions.oppKey = function (x) {
    var kp = ui.oppKp || '';
    if (x === 'back') ui.oppKp = kp.slice(0, -1);
    else if (x === 'add') {
      if (!kp) return;
      var nums = parseNums(draft.oppNumsText);
      if (nums.indexOf(kp) >= 0) { ui.oppFlash = kp; toast('#' + kp + ' is already in.'); }
      else { nums.push(kp); draft.oppNumsText = nums.join(' '); oppNumsEdited(); ui.oppFlash = kp; }
      ui.oppKp = '';
    } else if (kp.length < 2) ui.oppKp = kp + x;
    refreshOppPad();
    ui.oppFlash = null;
  };
  actions.oppRemove = function (x) {
    draft.oppNumsText = parseNums(draft.oppNumsText).filter(function (n) { return n !== x; }).join(' ');
    oppNumsEdited();
    refreshOppPad();
  };
  actions.oppClear = function () { draft.oppNumsText = ''; oppNumsEdited(); ui.oppKp = ''; refreshOppPad(); };
  // A keyboard works too on New game: digits, Backspace, Enter (when not typing in a field).
  document.addEventListener('keydown', function (ev) {
    if (route.name !== 'new' || !document.getElementById('opp-entry')) return;
    var a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    if (/^[0-9]$/.test(ev.key)) { ev.preventDefault(); actions.oppKey(ev.key); }
    else if (ev.key === 'Backspace') { ev.preventDefault(); actions.oppKey('back'); }
    else if (ev.key === 'Enter') { ev.preventDefault(); actions.oppKey('add'); }
  });

  actions.startGame = function () {
    var name = (draft.opponent || '').trim();
    if (!name) { toast('Enter the opponent’s name.'); var el = document.getElementById('ng-opp'); if (el) el.focus(); return; }
    if (!confirmed) {
      var scr = draft.type === 'scrimmage', st = draft.starters.map(function (id) { return pTag(player(id)); }).filter(Boolean), on = parseNums(draft.oppNumsText).length;
      return ask({ title: 'Start ' + (scr ? 'scrimmage' : 'game') + (draft.homeAway === 'away' ? ' at ' : ' vs ') + name + '?', ok: scr ? 'Start scrimmage' : 'Start game', code: newCode(),
        body: '<p>' + esc(R.fmtDate(draft.date || today())) + (draft.location ? ' · ' + esc(draft.location) : '') + '</p>' +
          '<p>' + (st.length ? 'Starters: ' + esc(st.join(', ')) : 'No starters picked: you can put players on the court in the game.') + '</p>' +
          (on ? '<p>' + on + ' opponent number' + (on === 1 ? '' : 's') + ' entered.</p>' : '') +
          '<p class="note">Scoring starts right away, and other devices see the game live.</p>' }, 'startGame');
    }
    if (!meta.opponents.some(function (o) { return o.name.toLowerCase() === name.toLowerCase(); })) {
      meta.opponents.push({ id: uid(), name: name });
      saveMeta();
    }
    var roster = seasonPlayers().map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; });
    var g = {
      id: uid(), seasonId: meta.currentSeasonId, opponent: name, date: draft.date || today(), location: (draft.location || '').trim(),
      homeAway: draft.homeAway, rules: C.copyRules(draft.rules || meta.settings.rules), quarter: 1, status: 'live', events: [], seq: 0,
      onCourt: draft.starters.slice(), appeared: draft.starters.slice(), starters: draft.starters.slice(), roster: roster,
      oppNums: parseNums(draft.oppNumsText), created: Date.now(), publishedUrl: '', publishId: '', subLog: true, statsV: 2,
      type: draft.type === 'scrimmage' ? 'scrimmage' : 'game'
    };
    games.push(g);
    saveGame(g);
    if (g.type === 'scrimmage') { meta.settings.scrimRules = C.copyRules(g.rules); saveMeta(); }
    // Started from the schedule: mark that entry as played.
    var sch = draft.schedId && find(meta.schedule, draft.schedId);
    if (sch) { sch.gameId = g.id; if (/^tbd$/i.test(String(sch.opponent || '').trim())) sch.opponent = name; saveMeta(); }
    draft = null;
    ui.side = 'us'; ui.sel = null; ui.oppSel = null; ui.justStarted = g.id;
    if (autoFullscreen()) enterFullscreen();
    go('#game/' + g.id);
  };

  // Roster
  actions.rmPlayer = function (x) {
    if (ui.armed !== 'rm' + x) { ui.armed = 'rm' + x; return render(); }
    meta.players = meta.players.filter(function (p) { return p.id !== x; });
    markGone(x);
    ui.armed = null;
    saveMeta();
    render();
  };
  actions.copyRoster = function () {
    var prev = meta.seasons.filter(function (s) { return s.id !== meta.currentSeasonId; });
    var from = prev[prev.length - 1].id, n = meta.players.filter(function (p) { return p.seasonId === from; }).length;
    if (!confirmed) return ask({ title: 'Copy ' + n + ' player' + (n === 1 ? '' : 's') + ' from ' + prev[prev.length - 1].name + '?', ok: 'Copy roster', body: '<p class="note">They’re added to this season’s roster with the same numbers. You can change or remove them after.</p>' }, 'copyRoster');
    meta.players.filter(function (p) { return p.seasonId === from; }).forEach(function (p) {
      meta.players.push({ id: uid(), seasonId: meta.currentSeasonId, num: p.num, first: p.first, last: p.last });
    });
    saveMeta();
    render();
  };

  // Settings
  actions.newSeason = function (x) {
    var el = document.getElementById('s-new'), name = x || (el.value || el.placeholder).trim();
    if (!name) return;
    if (meta.seasons.some(function (s) { return s.name.toLowerCase() === name.toLowerCase(); })) { toast('There’s already a season called ' + name + '.'); return; }
    if (!confirmed) return ask({ title: 'Start season ' + name + '?', ok: 'Start season', body: '<p class="note">It becomes the current season on every device. Its roster starts empty (you can copy last season’s), and earlier seasons and their games stay as they are.</p>' }, 'newSeason', name);
    var s = { id: uid(), name: name };
    meta.seasons.push(s);
    meta.currentSeasonId = s.id;
    saveMeta();
    toast('Started season ' + name + '. Add or copy the roster next.');
    go('#roster');
  };
  actions.loadSample = function () {
    var s = window.SBSample.build(meta, uid);
    s.players.forEach(function (p) { meta.players.push(p); });
    s.games.forEach(function (g) { games.push(g); saveGame(g); });
    s.schedule.forEach(function (x) { meta.schedule.push(x); });
    saveMeta();
    toast(testMode ? 'Sample games added for this test.' : 'Sample games added.');
    go('#home');
    return s;
  };

  // Test mode on: from here on nothing is saved (see testMode). A bar along the bottom says so.
  actions.testStart = function (x) {
    testMode = true;
    document.body.className += ' test-mode';
    var bar = document.createElement('div');
    bar.id = 'testbar';
    if (x === 'sample' && viewer) voPreview = true;
    bar.innerHTML = '<span>TEST MODE · ' + (voPreview ? 'view-only preview with sample games · ' : '') + 'nothing is saved</span><button type="button">Exit</button>';
    bar.querySelector('button').onclick = function () { reloadNow(); };
    document.body.appendChild(bar);
    if (x === 'sample') { var s = actions.loadSample(); if (voPreview) startDemo(s.games); return; }
    toast('Test mode is on. Nothing you do now is saved.');
    go('#home');
  };
  actions.testExit = function () { reloadNow(); };
  // Practice scoring: test mode with a practice game and a guide in the footer that walks through the
  // basics one step at a time. Each step is done when the game (or the screen) shows it happened;
  // Skip moves on anyway. Nothing is saved (test mode); End practice leaves it.
  var TOUR = [
    { say: 'Tap a player card, then <b>+2</b>.', hi: '[data-a="act"][data-x="make:2"]',
      done: function (g, n) { return n.some(function (e) { return e.tm === 'us' && e.t === 'make' && e.v === 2; }); } },
    { say: 'It asks <b>Assist?</b> Tap who passed it, or <b>No assist</b>.', hi: '.pad-head .qk',
      done: function () { return !ui.prompt; } },
    { say: 'Now the other way round: tap <b>×3</b> first, then the player who missed.', hi: '[data-a="act"][data-x="miss:3"]',
      done: function (g, n) { return n.some(function (e) { return e.tm === 'us' && e.t === 'miss' && e.v === 3; }); } },
    { say: 'It asks <b>Rebound?</b> Tap who got it, or <b>Theirs</b>.', hi: '.pad-head .qk',
      done: function () { return !ui.prompt; } },
    { say: 'The same play twice: tap a player, <b>DREB</b>, then the same player and <b>DREB</b> again. The line at the bottom shows <b>(2)</b>.', hi: '[data-a="act"][data-x="reb:d"]',
      done: function (g, n) { return n.filter(function (e) { return e.t === 'reb' && e.v === 'd'; }).length >= 2; } },
    { say: 'A foul: tap a player, then <b>FOUL</b>. Free throws are just <b>+1</b> / <b>×1</b> on the shooter.', hi: '[data-a="act"][data-x="foul:p"]',
      done: function (g, n) { return !ui.prompt && n.some(function (e) { return e.tm === 'us' && e.t === 'foul'; }); } },
    { say: 'The other team: tap one of their numbers (their column or tab), then <b>+2</b>.', hi: '[data-a="oppPick"], .tabs [data-x="them"]',
      done: function (g, n) { return !ui.prompt && n.some(function (e) { return e.tm === 'them' && e.t === 'make'; }); } },
    { say: 'Tapped the wrong thing? Tap <b>Undo</b> (top right, or next to the last play).', hi: '[data-a="undo"]',
      done: function (g, n, t) { return g.events.length < t.base; } },
    { say: 'Open the <b>Play log</b> (bottom), look, then <b>Close</b> it. Any play can be removed there.', hi: '[data-a="drawer"][data-x="log"]',
      done: function (g, n, t) { if (ui.drawer === 'log') t.seen = true; return t.seen && ui.drawer !== 'log'; } }
  ];
  actions.practice = function () {
    if (!testMode) actions.testStart();
    var ps = seasonPlayers().filter(function (p) { return p.num; }).slice(0, 10);
    if (ps.length < 5) {
      ps = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Hayden'].map(function (n, i) { return { id: uid(), seasonId: meta.currentSeasonId, num: String(i * 3 + 2), first: n, last: 'Practice' }; });
      ps.forEach(function (p) { meta.players.push(p); });
    }
    var five = ps.slice(0, 5).map(function (p) { return p.id; });
    var g = { id: uid(), seasonId: meta.currentSeasonId, opponent: 'Practice', date: today(), location: '', homeAway: 'home', rules: C.copyRules(meta.settings.rules),
      quarter: 1, status: 'live', events: [], seq: 0, onCourt: five.slice(), appeared: five.slice(), starters: five.slice(),
      roster: ps.map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; }),
      oppNums: ['0', '2', '3', '5', '10', '11', '14', '15', '21', '22', '24', '31', '33'], created: Date.now(), publishedUrl: '', publishId: '', subLog: true, type: 'game' };
    g.rules.shotFoulAward = false;   // the regular free-throw flow
    games.push(g);
    ui.tour = { gid: g.id, i: 0, base: 0, seen: false };
    document.body.classList.add('touring');   // the guide has its own End, so the test-mode bar steps aside
    go('#game/' + g.id);
  };
  // After each redraw: is the current step done? Then on to the next (one step per redraw).
  function tourCheck() {
    var t = ui.tour, g = gameById(t.gid);
    if (!g || route.name !== 'game' || route.id !== t.gid) return;
    var step = TOUR[t.i];
    if (step && step.done(g, g.events.slice(t.base), t)) {
      t.i++; t.base = g.events.length; t.seen = false;
      var f = app.querySelector('.tour');
      if (f) f.outerHTML = tourBox(g);
    }
    var hi = TOUR[t.i] && TOUR[t.i].hi;
    if (hi) Array.prototype.forEach.call(app.querySelectorAll(hi), function (el) { el.classList.add('tour-hi'); });
  }
  function tourBox(g) {
    var t = ui.tour, step = TOUR[t.i];
    if (!step) return '<div class="tour done"><span class="txt"><b>That’s it!</b> Player then stat, or stat then player; Undo and the Play log fix mistakes. Keep trying things, or end practice.</span>' +
      '<button class="btn sm pri" data-a="tourEnd">End practice</button></div>';
    return '<div class="tour"><span class="step">' + (t.i + 1) + ' / ' + TOUR.length + '</span><span class="txt">' + step.say + '</span>' +
      '<button class="btn sm ghost" data-a="tourSkip">Skip</button><button class="btn sm ghost" data-a="tourEnd">End</button></div>';
  }
  actions.tourSkip = function () { var g = gameById(ui.tour.gid); ui.tour.i++; ui.tour.base = g ? g.events.length : 0; ui.tour.seen = false; render(); };
  actions.tourEnd = function () { ui.tour = null; reloadNow(); };

  // View-only preview: the sample game in progress is scored by a pretend scorer's tablet, one play every
  // few seconds, through to the final (about 5 minutes), the way a coach watches a real game.
  var DEMO_EVERY = 6000;
  function startDemo(added) {
    var g = added.filter(function (x) { return x.status === 'live'; })[0];
    if (!g) return;
    var r = window.SBSample.rng(Date.now() % 1e6), styles = {};
    window.SBSample.demoStart(g);
    g.scorer = { device: 'sample-scorer', name: 'Scorer’s iPad', who: '', at: Date.now() };
    toast('This is how this account sees the scorebook. The Trinity game is being scored live; open it to watch.', 6000);
    var timer = setInterval(function () {
      if (!window.SBSample.play(g, r, styles)) { clearInterval(timer); return; }
      g.updated = Date.now();
      if (g.status === 'final') {
        clearInterval(timer); g.scorer = null;
        var c = C.computeGame(g);
        toast('Final: ' + meta.team.name + ' ' + c.score.us + ', ' + g.opponent + ' ' + c.score.them + '. The scorer ended the game.', 6000);
        if (route.name === 'game' && route.id === g.id) { ui.drawer = null; ui.ask = null; go('#report/' + g.id); return; }
      } else g.scorer.at = Date.now();
      refresh();
    }, DEMO_EVERY);
  }
  actions.removeSample = function () {
    if (ui.armed !== 'rmSample') { ui.armed = 'rmSample'; return render(); }
    ui.armed = null;
    games.filter(function (g) { return g.sample; }).forEach(function (g) { removeGame(g.id); });
    games = games.filter(function (g) { return !g.sample; });
    meta.players.concat(meta.schedule).forEach(function (x) { if (x.sample) markGone(x.id); });
    meta.players = meta.players.filter(function (p) { return !p.sample; });
    meta.schedule = meta.schedule.filter(function (s) { return !s.sample; });
    saveMeta();
    toast('Sample data removed.');
    render();
  };
  // Cloud sign-in (see startCloud)
  actions.signIn = function () {
    Cloud.signIn()['catch'](function (e) {
      var code = (e && e.code) || '';
      if (/popup-closed|cancelled-popup/.test(code)) return;
      showGate('signin', '', /network/.test(code) ? 'No internet connection. Connect to Wi-Fi to sign in the first time.'
        : /unauthorized-domain/.test(code) ? 'This address isn’t set up for sign-in yet (Firebase → Authentication → Settings → Authorized domains).'
        : 'Sign-in didn’t work (' + code + ').');
    });
  };
  actions.signInOther = function () { Cloud.signOut().then(function () { actions.signIn(); }); };
  actions.gateSignOut = function () { Cloud.signOut().then(function () { showGate('signin'); }); };
  actions.reload = function () { reloadNow(); };

  // Automatic backups (cloud snapshots of the record).
  function histWhen(x) {
    var d = new Date(x.at || 0), day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    var hr = d.getHours(), mn = d.getMinutes();
    return day + ' ' + R.fmtDate(d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2)).replace(/, \d{4}$/, '') + ', ' +
      ((hr % 12) || 12) + ':' + ('0' + mn).slice(-2) + (hr < 12 ? ' AM' : ' PM');
  }
  actions.loadHistory = function () {
    ui.history = 'loading'; render();
    Cloud.listHistory(function (err, list) { ui.history = err ? { error: err.message || String(err) } : list; render(); });
  };
  actions.backupNow = function () {
    if (!syncing || !navigator.onLine) { toast('Connect to the internet to save a backup to the cloud.'); return; }
    toast('Saving a backup…');
    Cloud.backupNow(meta, function (err) {
      if (err) { toast('Couldn’t save the backup: ' + (err.message || err), 5000); return; }
      toast('Backup saved.');
      actions.loadHistory();
    });
  };
  actions.restoreHistory = function (x) {
    var snap = ui.history && ui.history[+x];
    if (!snap || !snap.meta) return;
    if (ui.armed !== 'hist' + x) { ui.armed = 'hist' + x; return render(); }
    ui.armed = null;
    if (!navigator.onLine || !pulledNow) { toast('Connect to the internet first, then try again.'); return render(); }
    meta = JSON.parse(JSON.stringify(snap.meta));
    meta.schedule = meta.schedule || [];
    meta.gen = Date.now();   // replaces (not merges) on every tablet
    saveMeta();
    applyTheme();
    ui.history = null;
    toast('Restored the roster, schedule and settings from ' + histWhen(snap) + '.', 5000);
    render();
  };
  actions.signOut = function () {
    if (ui.armed !== 'signout') { ui.armed = 'signout'; return render(); }
    ui.armed = null;
    Cloud.signOut();
  };

  actions.checkUpdate = function () {
    if (!swReg) { toast('Updates only apply to the https address, where they’re checked automatically.'); return; }
    ui.reloadOnUpdate = true;
    toast('Checking for updates…');
    swReg.update().then(function () {
      // If a new version was found, it's installing and the page reloads when it takes over.
      if (!swReg.installing && !swReg.waiting) { ui.reloadOnUpdate = false; toast('You have the latest version.'); }
    })['catch'](function () { ui.reloadOnUpdate = false; toast('Couldn’t check for updates. Is the tablet online?'); });
  };

  actions.exportAll = function () {
    var data = { app: 'scorebook', version: 1, exported: new Date().toISOString(), meta: meta, games: games };
    download('scorebook-backup-' + today() + '.json', JSON.stringify(data), 'application/json');
    toast('Backup saved to Downloads.');
  };

  // Report
  actions.repNames = function (x) { ui.reportNames = x; render(); };
  actions.print = function () { document.documentElement.classList.remove('print-stats'); window.print(); };

  // ----- Stats actions -----
  actions.statView = function (x) { ui.statView = x; render(); };
  // Tap a column: highest first; again: lowest first; a third time: back to the default (games played).
  actions.statSort = function (x) {
    var s = ui.statSort || { k: 'gp', dir: 'desc' };
    if (s.k !== x) ui.statSort = { k: x, dir: 'desc' };
    else if (s.dir === 'desc') ui.statSort = { k: x, dir: 'asc' };
    else ui.statSort = null;
    render();
  };
  // Search: a player or game opens it; a stat opens the right players view sorted by it, or the
  // sheet that has it, scrolled to the line.
  actions.sqGo = function (x) {
    var r = sqResults[+x];
    if (!r) return;
    ui.statQ = ''; ui.sqOpen = false;
    if (r.go) return go(r.go);
    var st = r.stat, views = window.SBStats.VIEWS;
    if (views[st[2]]) { ui.statView = st[2]; ui.statSort = { k: st[3], dir: 'desc' }; ui.statFocus = { col: st[3] }; go('#stats/players'); return; }
    ui.statFocus = st[3] ? { label: st[3] } : null;
    go('#stats/' + st[2]);
  };
  actions.sqOpen = function () {
    ui.sqOpen = true; ui.sqAnim = true;
    render();
    ui.sqAnim = false;
    var i = document.getElementById('stat-q'); if (i) i.focus();
    // The growing animation clips its contents; unclip once it's done so the results list shows.
    setTimeout(function () { var el = document.querySelector('.hd-search.grow'); if (el) el.classList.remove('grow'); }, 300);
  };
  // Shrinks the field back to the icon, then clears the search.
  actions.sqClose = function () {
    var el = document.querySelector('.hd-search');
    function done() { ui.sqOpen = false; ui.statQ = ''; render(); }
    if (el && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.classList.add('shrink'); setTimeout(done, 170); } else done();
  };
  actions.sqClear = function () { ui.statQ = ''; var i = document.getElementById('stat-q'); if (i) i.value = ''; applyStatSearch(false); };
  actions.printStats = function () {
    var sel = {};
    if (route.name === 'player') sel[(ui.playerFull ? 'player:' : 'playerov:') + route.id] = true;
    else { var t = route.id || 'overview'; sel[t === 'players' ? 'players:' + (ui.statView || 'pergame') : t === 'byplayer' ? 'allplayers' : t] = true; }
    ui.printSel = sel; ui.drawer = 'print';
    render();
  };
  // Stats: label players by number or initials (this device).
  actions.statIds = function (x) { try { localStorage.setItem('sb-stat-ids', x === 'init' ? 'init' : 'num'); } catch (e) {} render(); };
  actions.printToggle = function (x) { ui.printSel = ui.printSel || {}; ui.printSel[x] = !ui.printSel[x]; render(); };
  actions.printGo = function () {
    var sel = ui.printSel || {}, S = statsData(), ctx = statsCtx(true), SS = window.SBStats, out = [];
    var order = ['overview', 'team', 'players:pergame', 'players:totals', 'players:shooting', 'players:advanced', 'players:ratings', 'leaders', 'lineups', 'games'];
    Object.keys(sel).forEach(function (k) { if (sel[k] && /^player:/.test(k)) out.push(SS.player(S, ctx, k.slice(7))); if (sel[k] && /^playerov:/.test(k)) out.push(SS.player(S, ctx, k.slice(9), true)); });
    order.forEach(function (k) {
      if (!sel[k]) return;
      out.push(k.indexOf('players:') === 0 ? SS.players(S, ctx, k.slice(8)) : SS[k](S, ctx));
    });
    if (sel.allplayers) seasonPlayers().forEach(function (p) { if (S.players[p.id] && S.players[p.id].gp) out.push(SS.player(S, ctx, p.id)); });
    var root = document.getElementById('print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = out.join('');
    document.documentElement.classList.add('print-stats');
    ui.drawer = null;
    render();
    setTimeout(function () { window.print(); }, 60);
  };

  function reportFileName(g) { return slug(meta.team.short || meta.team.name) + '-vs-' + slug(g.opponent) + '-' + g.date + '.html'; }

  actions.dlReport = function () {
    var g = gameById(route.id), names = ui.reportNames || meta.settings.names;
    download(reportFileName(g), R.standalone(g, meta, { names: names, logo: tigerData, oppLogo: logoData(oppLogo(g.opponent)), gsBase: gsBase() }), 'text/html');
    toast('Report file saved to Downloads.');
  };

  // Sends the report file through the tablet's share menu (Bluetooth, Gmail, Drive, …), which
  // works without Wi-Fi for Bluetooth. The email-style summary goes along as the message text.
  actions.shareReport = function () {
    var g = gameById(route.id), names = ui.reportNames || meta.settings.names;
    var file = new File([R.standalone(g, meta, { names: names, logo: tigerData, oppLogo: logoData(oppLogo(g.opponent)), gsBase: gsBase() })], reportFileName(g), { type: 'text/html' });
    if (!canShareFiles([file])) { toast('This browser can’t share files. Use Save file instead.'); return; }
    navigator.share({ files: [file], title: R.title(g, meta), text: R.plainText(g, meta, { names: names, url: g.publishedUrl, gsBase: gsBase() }) })['catch'](function (err) {
      if (err && err.name !== 'AbortError') toast('Couldn’t share the file (' + err.name + '). Use Save file instead.');
    });
  };
  actions.email = function () {
    var g = gameById(route.id), names = ui.reportNames || meta.settings.names;
    var subject = R.title(g, meta), body = R.plainText(g, meta, { names: names, url: g.publishedUrl, gsBase: gsBase() });
    if (navigator.share && g.publishedUrl) {
      navigator.share({ title: subject, text: body, url: g.publishedUrl })['catch'](function () {});
      return;
    }
    location.href = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  };
  actions.publish = function () {
    var g = gameById(route.id), s = meta.settings, names = ui.reportNames || s.names;
    if (!s.publishUrl) { toast('Add a publish address in Settings first.'); return; }
    if (!navigator.onLine) { toast('No connection. Publish when you’re back on Wi-Fi.'); return; }
    if (!confirmed) return ask({ title: g.publishedUrl ? 'Update the published report?' : 'Publish this report?', ok: g.publishedUrl ? 'Update' : 'Publish', body: '<p class="note">Anyone with the link can open it. The link is long and random and isn’t listed or searchable.</p>' }, 'publish');
    if (!g.publishId) g.publishId = randomId(22);
    var xhr = new XMLHttpRequest();
    xhr.open('PUT', s.publishUrl.replace(/\/+$/, '') + '/r/' + g.publishId);
    xhr.setRequestHeader('Content-Type', 'text/html; charset=utf-8');
    if (s.publishKey) xhr.setRequestHeader('Authorization', 'Bearer ' + s.publishKey);
    xhr.timeout = 20000;
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        g.publishedUrl = s.publishUrl.replace(/\/+$/, '') + '/r/' + g.publishId;
        saveGame(g);
        toast('Published. Tap Email to send the link.');
        render();
      } else toast('Publish failed (' + xhr.status + '). Check the address and key in Settings.');
    };
    xhr.onerror = xhr.ontimeout = function () { toast('Publish failed: no response from the server.'); };
    toast('Publishing…');
    xhr.send(R.standalone(g, meta, { names: names, logo: tigerData, oppLogo: logoData(oppLogo(g.opponent)), gsBase: gsBase() }));
  };

  actions.deleteGame = function () {
    var g = gameById(route.id);
    if (gameLocked(g)) { toast('This game is locked. Finished games can only be deleted in the database.'); return; }
    if (ui.armed !== 'del' + g.id) { ui.armed = 'del' + g.id; return render(); }
    ui.armed = null;
    games = games.filter(function (x) { return x.id !== g.id; });
    removeGame(g.id);
    toast('Game deleted.');
    go('#home');
  };

  // ---------- Play log search ----------
  // Team and kind buttons, plus a search box that understands jersey numbers (23 or #23), names, plays
  // (foul, tech, 3, free throw, rebound, timeout, sub…), periods (q2, ot) and team words (us, them,
  // Dalton, the opponent's name). Every word must match. Filtering hides rows without redrawing, so the
  // keyboard stays up while typing.
  var LOG_KINDS = [['all', 'All'], ['foul', 'Fouls'], ['pts', 'Points'], ['miss', 'Misses'], ['reb', 'Rebounds'], ['to', 'Timeouts'], ['sub', 'Subs'], ['other', 'Other']];
  function logKind(e) {
    return { foul: 'foul', make: 'pts', award: 'pts', miss: 'miss', reb: 'reb', timeout: 'to', sub: 'sub' }[e.t] || 'other';
  }
  function logNum(e, g) {
    if (e.t === 'timeout' || e.w) return '';
    if (e.tm === 'them') return e.p ? String(e.p) : '';
    var p = player(e.p) || R.findPlayer(g, meta, e.p);
    return p && p.num ? String(p.num) : '';
  }
  var LOG_WORDS = { fouls: 'foul', techs: 'technical', tech: 'technical', ft: 'free throw', fts: 'free throw', freethrow: 'free throw', rebounds: 'rebound', reb: 'rebound', rebs: 'rebound',
    boards: 'rebound', board: 'rebound', ast: 'assist', assists: 'assist', stl: 'steal', steals: 'steal', blk: 'block', blocks: 'block', turnovers: 'turnover', tov: 'turnover',
    timeouts: 'timeout', subs: 'subbed', sub: 'subbed', charges: 'charge', makes: 'made', make: 'made', misses: 'missed', miss: 'missed', offensive: 'offensive', off: 'offensive', def: 'defensive' };
  function logWordMatch(w, li, g) {
    var d = li.getAttribute('data-txt'), tm = li.getAttribute('data-tm'), q = +li.getAttribute('data-q'), k = li.getAttribute('data-k');
    var m = /^#?(\d{1,2})$/.exec(w);
    if (m) return li.getAttribute('data-n') === String(+m[1]) || li.getAttribute('data-n') === m[1];
    if ((m = /^(?:q|p|h)(\d)$/.exec(w))) return q === +m[1];
    if (w === 'ot') return q > g.rules.periods;
    if (/^(threes?|3s|3pt|3pts|3-pointers?)$/.test(w)) return (k === 'pts' || k === 'miss') && li.getAttribute('data-v') === '3';
    if (/^(twos?|2s|2pt|2pts)$/.test(w)) return (k === 'pts' || k === 'miss') && li.getAttribute('data-v') === '2';
    if (/^(points?|pts|scored|scoring|baskets?)$/.test(w)) return k === 'pts';
    var opp = String(g.opponent || '').toLowerCase();
    if (w === 'us' || w === 'we' || w === 'ours' || w === String(meta.team.name).toLowerCase() || w === String(meta.team.short || '').toLowerCase()) return tm === 'us';
    if (w === 'them' || w === 'opp' || w === 'opponent' || w === 'theirs' || (w.length > 2 && opp.split(/\s+/).indexOf(w) >= 0)) return tm === 'them';
    if (w === 'foul' || w === 'fouls') return k === 'foul';
    var syn = LOG_WORDS[w];
    if (syn && d.indexOf(syn) >= 0) return true;
    if (d.indexOf(w) >= 0) return true;
    return w.length > 3 && /s$/.test(w) && d.indexOf(w.slice(0, -1)) >= 0;
  }
  function applyLogFilter() {
    var g = route.name === 'game' && gameById(route.id), list = app.querySelector('.log');
    if (!g || !list || ui.drawer !== 'log') return;
    var lt = ui.logTeam || 'all', lk = ui.logType || 'all', words = String(ui.logQ || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    var rows = list.children, shown = [];
    for (var i = 0; i < rows.length; i++) {
      var li = rows[i], ok = (lt === 'all' || li.getAttribute('data-tm') === lt) && (lk === 'all' || li.getAttribute('data-k') === lk);
      for (var j = 0; ok && j < words.length; j++) ok = logWordMatch(words[j], li, g);
      li.style.display = ok ? '' : 'none';
      if (ok) shown.push(li);
    }
    var sum = document.getElementById('log-sum');
    if (!sum) return;
    if (lt === 'all' && lk === 'all' && !words.length) { sum.innerHTML = ''; sum.hidden = true; return; }
    sum.hidden = false;
    if (!shown.length) { sum.innerHTML = 'No plays match.'; return; }
    // In game order (the list is newest first).
    var inOrder = shown.slice().reverse(), r = g.rules, who = '', tm0 = inOrder[0].getAttribute('data-tm'), n0 = inOrder[0].getAttribute('data-n');
    var onePlayer = n0 && inOrder.every(function (li) { return li.getAttribute('data-tm') === tm0 && li.getAttribute('data-n') === n0; });
    if (onePlayer) who = '#' + n0 + ' ' + (tm0 === 'us' ? meta.team.name : (g.opponent || 'Opponent')) + ' · ';
    var fouls = inOrder.filter(function (li) { return li.getAttribute('data-k') === 'foul'; });
    var pts = inOrder.reduce(function (a, li) { return a + (+li.getAttribute('data-pts') || 0); }, 0);
    var parts = [];
    if (fouls.length === inOrder.length) parts.push('<b>' + fouls.length + ' foul' + (fouls.length === 1 ? '' : 's') + '</b>: ' + fouls.map(function (li) { return C.periodLabel(+li.getAttribute('data-q'), r); }).join(', '));
    else {
      parts.push('<b>' + inOrder.length + '</b> play' + (inOrder.length === 1 ? '' : 's'));
      if (fouls.length) parts.push(fouls.length + ' foul' + (fouls.length === 1 ? '' : 's') + ' (' + fouls.map(function (li) { return C.periodLabel(+li.getAttribute('data-q'), r); }).join(', ') + ')');
      if (pts) parts.push(pts + ' point' + (pts === 1 ? '' : 's'));
    }
    sum.innerHTML = esc(who) + parts.join(' · ');
  }
  actions.logTeam = function (x) { ui.logTeam = x; render(); };
  actions.logType = function (x) { ui.logType = x; render(); };

  // ---------- Confirm before big steps (start or end a game, new season, …) ----------
  // ask() shows a sheet with Cancel and the step's own button; that button runs the action again with
  // `confirmed` set. a is an action name (with x), or a function.
  var confirmed = false;
  // o.code: a short code the person has to type before the step's button works (starting a game).
  function ask(o, a, x) { ui.ask = { title: o.title, body: o.body || '', ok: o.ok, danger: !!o.danger, a: a, x: x, code: o.code || '' }; render(); }
  var CODE_CHARS = 'ACDEFHJKLMNPRTUVWXY3479';
  function newCode() { var c = ''; for (var i = 0; i < 4; i++) c += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length)); return c; }
  function codeTyped() { var el = document.getElementById('ask-code'); return el ? el.value.replace(/\s+/g, '').toUpperCase() : ''; }
  function askSheet() {
    var q = ui.ask;
    return '<div class="scrim ask" data-a="askNo" data-self="1"><div class="sheet sm ask-sheet" role="alertdialog" aria-labelledby="ask-t">' +
      '<div class="sheet-bd"><h3 id="ask-t">' + esc(q.title) + '</h3>' + q.body +
      (q.code ? '<div class="ask-code"><label for="ask-code">To confirm, type <b class="code">' + q.code.split('').join(' ') + '</b></label>' +
        '<input id="ask-code" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" maxlength="8" aria-label="Confirmation code"></div>' : '') + '</div>' +
      '<div class="sheet-ft"><button class="btn" data-a="askNo">Cancel</button><button class="btn ' + (q.danger ? 'danger' : 'pri') + '" data-a="askYes"' + (q.code ? ' disabled' : '') + '>' + esc(q.ok) + '</button></div></div></div>';
  }
  actions.askYes = function () {
    var q = ui.ask;
    if (q && q.code && codeTyped() !== q.code) { toast('Type ' + q.code + ' to confirm.'); var ci = document.getElementById('ask-code'); if (ci) ci.focus(); return; }
    ui.ask = null;
    if (!q) return render();
    confirmed = true;
    var before = location.hash;
    try { if (typeof q.a === 'function') q.a(); else actions[q.a](q.x); } finally { confirmed = false; }
    // If the step moved to another screen (starting a game), that screen draws itself; don't redraw this one first.
    if (!ui.ask && location.hash === before) render();
  };
  actions.askNo = function () { ui.ask = null; render(); };
  document.addEventListener('keydown', function (ev) { if (ui.ask && ev.key === 'Escape') actions.askNo(); else if (ui.teamSheet && ev.key === 'Escape') actions.closeTeams(); });

  // ---------- Battery test ----------
  // Plays a pretend game in test mode (nothing is saved) for as long as a real one with one overtime takes:
  // each period at about 2.4 × its clock minutes (the clock stops a lot), short breaks between periods, a
  // 10-minute halftime and an overtime, with a play every 8 seconds while the ball is live and the screen
  // kept on throughout. Then it stops by itself and shows the result. Where the browser reports the battery
  // (Fire tablets, Chrome) it's read by itself; Safari on an iPad doesn't share it, so you type the % from
  // the status bar at the start and the end. Results stay on this device (Settings → Battery test).
  var BATT_LOG = 'sb-battery-log', batt = null, BATT_CLOCK = 2.4, BATT_EVERY = 8;
  function battLog() { try { return JSON.parse(localStorage.getItem(BATT_LOG) || '[]') || []; } catch (e) { return []; } }
  function battKeep(r) { var l = battLog(); l.push(r); try { localStorage.setItem(BATT_LOG, JSON.stringify(l.slice(-20))); } catch (e) {} }
  function battRead(cb) {
    if (!navigator.getBattery) return cb(null);
    navigator.getBattery().then(function (b) { cb({ level: Math.round(b.level * 100), charging: !!b.charging }); }, function () { cb(null); });
  }
  function battClock(ms) {
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    s = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function battDur(ms) { var m = Math.round(ms / 60000), h = Math.floor(m / 60), r = m % 60; return h ? h + ' h' + (r ? ' ' + r + ' min' : '') : r + ' min'; }
  function battActive() { return batt ? Date.now() - batt.start - batt.hidden - (batt.hiddenAt ? Date.now() - batt.hiddenAt : 0) : 0; }
  // The game's timeline from the rules for new games: [{ q, end (ms from the start), live, label }].
  function battPlan(r) {
    var per = r.periods || 4, pm = r.periodMinutes || 8, ot = r.otMinutes || 4, segs = [], t = 0;
    function add(q, mins, live, label) { t += Math.round(mins * 60000); segs.push({ q: q, end: t, live: live, label: label }); }
    for (var q = 1; q <= per; q++) {
      add(q, pm * BATT_CLOCK, true, C.periodLabel(q, r));
      if (q < per) add(q, q * 2 === per ? 10 : 1.5, false, q * 2 === per ? 'Halftime' : 'Break');
    }
    add(per, 1.5, false, 'Break');
    add(per + 1, ot * BATT_CLOCK, true, 'OT');
    return { segs: segs, total: t, per: per, pm: pm, ot: ot };
  }
  function battPlanText(p) {
    return battDur(p.total) + ' (' + p.per + ' × ' + p.pm + '-minute ' + (p.per === 2 ? 'halves' : 'periods') + ' with breaks and halftime, then a ' + p.ot + '-minute overtime)';
  }
  // What the numbers mean: % used, % an hour, hours on a full charge, % for the whole test game.
  function battSummary(r) {
    var used = r.startPct - r.endPct, hrs = r.ms / 3600000, rate = hrs > 0 ? used / hrs : 0;
    return { used: used, rate: rate, full: rate > 0 ? 100 / rate : 0, game: rate * (r.planMs || 5400000) / 3600000 };
  }
  function battLine(r) {
    var s = battSummary(r);
    if (s.rate <= 0) return battDur(r.ms) + ' · ' + r.startPct + '% → ' + r.endPct + '% · no drop measured';
    return (r.complete ? 'Full game + OT · ' : 'Stopped after ' + battDur(r.ms) + ' · ') + r.startPct + '% → ' + r.endPct + '% · ' +
      (r.complete ? '<b>' + s.used + '% used</b> · ' + s.rate.toFixed(1) + '% an hour'
        : '<b>' + s.rate.toFixed(1) + '% an hour</b> · about ' + Math.round(s.game) + '% for a full game + OT') +
      ' · ' + s.full.toFixed(1) + ' h on a full charge';
  }
  function battSettings() {
    var auto = !!navigator.getBattery, log = battLog(), p = battPlan(meta.settings.rules);
    return '<h2>Battery test</h2><p class="note">Plays a pretend game (in test mode, so nothing is saved) as long as a real one with an overtime: ' +
      esc(battPlanText(p)) + ', with a play every ' + BATT_EVERY + ' seconds while the ball is live and the screen kept on. It stops by itself at the end ' +
      'and shows how much battery the game took. Run it unplugged, at the brightness you use at games.</p>' +
      (auto ? '<p class="note">This device reports its battery, so the test reads it by itself.</p><div class="form">'
        : '<p class="note">This browser doesn’t report the battery (iPads don’t), so type the % shown at the top of the screen now, and again at the end.</p>' +
          '<div class="form"><div class="fld xs"><label for="bt-start">Battery now (%)</label><input id="bt-start" type="number" min="1" max="100" inputmode="numeric" data-batt="1"></div>' +
          '<div class="fld xs"><span class="lab">&nbsp;</span>') +
      '<button class="btn" data-a="battStart">Start battery test</button>' + (auto ? '' : '</div>') + '</div>' +
      (log.length ? '<ul class="games batt-log">' + log.slice().reverse().map(function (r) {
        return '<li class="sch-row"><span class="sch-when"><b>' + esc(R.fmtDate(r.date).replace(/, \d{4}$/, '')) + '</b><small>' + esc(r.device || 'This device') + '</small></span>' +
          '<span class="op">' + battLine(r) + (r.hidden > 60000 ? ' <small>(app was in the background ' + Math.round(r.hidden / 60000) + ' min, not counted)</small>' : '') + '</span></li>';
      }).join('') + '</ul>' : '');
  }
  actions.battStart = function (x) {
    var auto = !!navigator.getBattery, el = document.getElementById('bt-start'), typed = parseInt(x || (el && el.value), 10);
    if (!auto && !(typed >= 1 && typed <= 100)) { toast('Type the battery % shown at the top of the screen first.'); if (el) el.focus(); return; }
    var plan = battPlan(meta.settings.rules);
    if (!confirmed) {
      return ask({ title: 'Start the battery test?', ok: 'Start test', body: '<p>It runs for <b>' + esc(battDur(plan.total)) + '</b>, as long as a full game with one overtime, then stops by itself.</p>' +
        '<ol class="ask-steps"><li>Charge it first if you want the whole game on one battery, then unplug the charger.</li><li>Set the brightness to what you use at games.</li>' +
        '<li>Leave the app open on this screen. Switching apps or locking the screen pauses the test.</li>' +
        (auto ? '' : '<li>On an iPad, set Settings → Display &amp; Brightness → Auto-Lock to Never for the test.</li>') +
        '<li>You can tap <b>Stop</b> at the top early; it then works out the rest.</li></ol><p class="note">It runs in test mode: nothing is saved or synced, and your real games aren’t touched.</p>' }, 'battStart', auto ? '' : String(typed));
    }
    actions.testStart();
    var ps = seasonPlayers().filter(function (p) { return p.num; }).slice(0, 10);
    if (ps.length < 5) {
      ps = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Hayden'].map(function (n, i) { return { id: uid(), seasonId: meta.currentSeasonId, num: String(i * 3 + 2), first: n, last: 'Test' }; });
      ps.forEach(function (p) { meta.players.push(p); });
    }
    var five = ps.slice(0, 5).map(function (p) { return p.id; });
    var g = { id: uid(), seasonId: meta.currentSeasonId, opponent: 'Battery test', date: today(), location: '', homeAway: 'home', rules: C.copyRules(meta.settings.rules),
      quarter: 1, status: 'live', events: [], seq: 0, onCourt: five.slice(), appeared: five.slice(), starters: five.slice(),
      roster: ps.map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; }),
      oppNums: ['1', '3', '4', '5', '10', '12', '15', '21', '23', '24', '30', '33'], created: Date.now(), publishedUrl: '', publishId: '', subLog: true, type: 'game' };
    games.push(g);
    batt = { start: Date.now(), startPct: auto ? null : typed, plays: 0, hidden: 0, hiddenAt: null, game: g.id, auto: auto, level: null, charging: false, tick: 0, plan: plan, seg: plan.segs[0] };
    battBar();
    battRead(function (b) { if (b && batt) { batt.startPct = b.level; batt.level = b.level; batt.charging = b.charging; battDraw(); } });
    batt.timer = setInterval(battTick, 1000);
    go('#game/' + g.id);
  };
  document.addEventListener('visibilitychange', function () {
    if (!batt || batt.done) return;
    if (document.visibilityState === 'hidden') batt.hiddenAt = batt.hiddenAt || Date.now();
    else if (batt.hiddenAt) { batt.hidden += Date.now() - batt.hiddenAt; batt.hiddenAt = null; }
  });
  function battBar() {
    var bar = document.getElementById('battbar');
    if (!bar) { bar = document.createElement('div'); bar.id = 'battbar'; document.body.appendChild(bar); }
    bar.innerHTML = '<span class="bt-dot"></span><span class="bt-txt"></span><button type="button">Stop</button>';
    bar.querySelector('button').onclick = function () { battStop(false); };
    battDraw();
  }
  function battDraw() {
    var t = document.querySelector('#battbar .bt-txt');
    if (!t || !batt) return;
    t.textContent = 'BATTERY TEST · ' + batt.seg.label.toUpperCase() + ' · ' + battClock(battActive()) + ' of ' + battClock(batt.plan.total) +
      (batt.level !== null ? ' · ' + batt.level + '%' + (batt.charging ? ' · UNPLUG THE CHARGER' : '') : batt.startPct ? ' · started at ' + batt.startPct + '%' : '');
  }
  function battTick() {
    if (!batt || batt.done || document.visibilityState === 'hidden') return;
    var t = battActive();
    if (t >= batt.plan.total) return battStop(true);
    var segs = batt.plan.segs, i = 0;
    while (i < segs.length - 1 && t >= segs[i].end) i++;
    batt.seg = segs[i];
    batt.tick++;
    var g = gameById(batt.game);
    if (g && g.quarter !== batt.seg.q) { g.quarter = batt.seg.q; battRender(g); }
    if (batt.seg.live && batt.tick % BATT_EVERY === 0) battPlay();
    if (batt.auto && batt.tick % 30 === 0) battRead(function (b) { if (b && batt) { batt.level = b.level; batt.charging = b.charging; } });
    battDraw();
  }
  function battRender(g) { if (route.name === 'game' && route.id === g.id && !ui.drawer && !ui.ask) render(); }
  // One play, roughly as often as each kind happens in a game.
  function battPlay() {
    var g = gameById(batt.game);
    if (!g) return;
    function pickOne(a) { return a[Math.floor(Math.random() * a.length)]; }
    if (Math.random() < 0.62) {
      var k = pickOne([['make', 2], ['make', 2], ['miss', 2], ['miss', 2], ['make', 3], ['miss', 3], ['make', 1], ['miss', 1], ['reb', 'd'], ['reb', 'd'], ['reb', 'o'], ['ast'], ['stl'], ['to'], ['blk']]);
      addEvent(g, 'us', pickOne(g.onCourt), k[0], k[1]);
      ui.side = 'us'; ui.sel = null;
    } else {
      var o = pickOne([['make', 2], ['make', 2], ['make', 3], ['make', 1], ['foul']]);
      addEvent(g, 'them', pickOne(g.oppNums), o[0], o[1]);
    }
    batt.plays++;
    battRender(g);
  }
  // finished: true when the whole game ran (it stops by itself), false when Stop was tapped.
  function battStop(finished) {
    if (!batt || batt.done) return;
    clearInterval(batt.timer);
    if (batt.hiddenAt) { batt.hidden += Date.now() - batt.hiddenAt; batt.hiddenAt = null; }
    batt.done = true; batt.ms = Math.min(battActive(), batt.plan.total); batt.complete = !!finished;
    var bar = document.getElementById('battbar');
    if (bar) bar.parentNode.removeChild(bar);
    var box = document.createElement('div');
    box.id = 'battres';
    box.className = 'scrim ask';
    document.body.appendChild(box);
    function show(endPct) {
      var r = endPct === undefined ? null : { date: today(), device: deviceName(), ms: batt.ms, planMs: batt.plan.total, complete: batt.complete,
        startPct: batt.startPct, endPct: endPct, hidden: batt.hidden, auto: batt.auto, plays: batt.plays };
      var s = r && battSummary(r), tooShort = batt.ms < 10 * 60000, rough = !batt.complete && batt.ms < 30 * 60000;
      var head = batt.complete ? 'Battery test · full game + OT' : 'Battery test · stopped after ' + battDur(batt.ms);
      var body;
      if (!r) {
        body = (batt.complete ? '<p>The game is over (' + esc(battDur(batt.ms)) + ').</p>' : '') + '<p>Started at <b>' + batt.startPct + '%</b>. What does the battery show now?</p>' +
          '<div class="form"><div class="fld xs"><label for="bt-end">Battery now (%)</label><input id="bt-end" type="number" min="0" max="100" inputmode="numeric"></div></div>';
      } else if (tooShort) {
        body = '<p>That was too short to measure. Let it run the whole game, or at least 30 minutes.</p>';
      } else if (s.used <= 0) {
        body = '<p>No drop measured in ' + esc(battDur(batt.ms)) + '. Let it run the whole game for a number you can trust.</p>';
      } else if (batt.complete) {
        body = '<p class="bt-big"><b>' + s.used + '%</b> for a full game with one overtime</p><p>' + r.startPct + '% → ' + endPct + '% in ' + esc(battDur(batt.ms)) + ', about ' +
          batt.plays + ' plays. That’s ' + s.rate.toFixed(1) + '% an hour, so a full charge lasts about <b>' + s.full.toFixed(1) + ' hours</b> of scoring.</p>';
      } else {
        body = '<p class="bt-big"><b>' + s.rate.toFixed(1) + '%</b> an hour</p><p>Used ' + s.used + '% (' + r.startPct + '% → ' + endPct + '%) in ' + esc(battDur(batt.ms)) + '. ' +
          'A full game with one overtime (' + esc(battDur(batt.plan.total)) + ') would take about <b>' + Math.round(s.game) + '%</b>, and a full charge lasts about <b>' + s.full.toFixed(1) + ' hours</b> of scoring.</p>' +
          (rough || s.used < 3 ? '<p class="note">A short run or a small drop is rough: let it run the whole game for a steadier number.</p>' : '');
      }
      if (r && batt.hidden > 60000) body += '<p class="note">The app was in the background for ' + Math.round(batt.hidden / 60000) + ' minutes; that time isn’t counted.</p>';
      var keep = r && !tooShort && s.used > 0;
      box.innerHTML = '<div class="sheet sm ask-sheet"><div class="sheet-bd"><h3>' + head + '</h3>' + body + '</div><div class="sheet-ft">' +
        (r ? '<button class="btn pri" data-bt="done">' + (keep ? 'Save and exit test mode' : 'Exit test mode') + '</button>'
          : '<button class="btn" data-bt="done">Exit without a result</button><button class="btn pri" data-bt="calc">See result</button>') + '</div></div>';
      var b = box.querySelectorAll('[data-bt]');
      for (var i = 0; i < b.length; i++) b[i].onclick = function () {
        if (this.getAttribute('data-bt') === 'calc') {
          var v = parseInt(document.getElementById('bt-end').value, 10);
          if (!(v >= 0 && v <= 100)) { toast('Type the battery % shown at the top of the screen.'); return; }
          show(v);
        } else { if (keep) battKeep(r); try { location.hash = '#settings'; } catch (e) {} reloadNow(); }
      };
      var inp = document.getElementById('bt-end');
      if (inp && !batt.complete) inp.focus();
    }
    if (batt.auto) battRead(function (b) { show(b ? b.level : undefined); });
    else show();
  }

  // ---------- Switch sport (accounts with more than one team: js/teams.js) ----------
  function teamSheet() {
    return '<div class="scrim" data-a="closeTeams" data-self="1"><div class="sheet sm" role="dialog" aria-labelledby="ts-t"><div class="sheet-hd"><h3 id="ts-t">Switch sport</h3>' +
      '<button class="btn sm" data-a="closeTeams">Close</button></div><div class="sheet-bd">' + Teams.switchCards(myTeams, Teams.here) +
      '<p class="note">The app opens on the sport you used last.</p></div></div></div>';
  }
  function sportsSection() {
    if (!multiTeam()) return '';
    return '<h2>Sports</h2><p class="note">This account can open ' + Teams.keys(myTeams).map(function (k) { return '<b>' + esc(Teams.TEAMS[k].label) + '</b>'; }).join(' and ') +
      '. The app opens on the one used last.</p><div class="form"><button class="btn" data-a="switchSport">Switch sport</button></div>';
  }
  actions.switchSport = function () { ui.teamSheet = true; render(); };
  actions.closeTeams = function () { ui.teamSheet = false; render(); };
  actions.goTeam = function (k) {
    if (k === Teams.here) { ui.teamSheet = false; Teams.setLastTeam(k); if (gate) location.reload(); else render(); return; }
    if (route.name === 'game') { var g = gameById(route.id); if (g) releaseGame(g.id); }
    leavingOnPurpose = true;
    Teams.go(k, true);
  };

  // ---------- View-only accounts (role: 'view' in access/{email}) ----------
  // They can look at everything and print, and edit the roster and schedule, but not start or score games or
  // change seasons or settings. The database rules refuse those writes too; this keeps the buttons out of
  // the way. Test mode still works for them (nothing is saved there).
  var VIEWER_WHAT = 'You can see games, stats and reports, print them, and edit the roster and schedule. You can’t start or score games or change settings.';
  function viewerNoteHidden() { try { return localStorage.getItem('sb-viewer-note') === 'hidden'; } catch (e) { return false; } }
  actions.hideViewerNote = function () { try { localStorage.setItem('sb-viewer-note', 'hidden'); } catch (e) {} render(); };
  actions.hideVoBar = function (x) { ui.voHidden = x; render(); };
  var VIEWER_OK = { gateSignOut: 1, go: 1, goBack: 1, fullscreen: 1, drawer: 1, closeDrawer: 1, side: 1, pick: 1, oppPick: 1, boxTab: 1, reportSide: 1, reportFull: 1, playerFull: 1, printReportPick: 1,
    printReport: 1, repNames: 1, print: 1, statView: 1, statSort: 1, sqGo: 1, sqOpen: 1, sqClose: 1, sqClear: 1, printStats: 1, printToggle: 1, printGo: 1,
    dlReport: 1, shareReport: 1, email: 1, checkUpdate: 1, reload: 1, signIn: 1, signInOther: 1, signOut: 1, exportAll: 1, testStart: 1, testExit: 1,
    loadHistory: 1, backupNow: 1, pushOn: 1, pushOff: 1, practice: 1, tourSkip: 1, tourEnd: 1, askYes: 1, askNo: 1, battStart: 1, hideViewerNote: 1, hideVoBar: 1, logTeam: 1, logType: 1, statIds: 1,
    rosterToggle: 1, rmPlayer: 1, copyRoster: 1, schedToggle: 1, schedRead: 1, schedCancel: 1, schedAdd: 1, rmSched: 1, schedEdit: 1, viewAsOff: 1, switchSport: 1, closeTeams: 1, goTeam: 1 };
  // Test mode lifts the limits (nothing is saved), except the view-only preview: “Start with sample games”
  // on a view-only account shows the app as that account sees it, with a sample game scored live.
  function readOnlyNow() { return viewer && (!testMode || voPreview); }
  var PLAYER_WHAT = 'This is a player account: you can follow live games and see every game, stat and the schedule, but nothing can be changed from it.';
  var PLAYER_OK = { go: 1, goBack: 1, lockedGame: 1, gateSignOut: 1, pushOn: 1, pushOff: 1, fullscreen: 1, closeDrawer: 1, reportSide: 1, reportFull: 1, playerFull: 1, printReportPick: 1, printReport: 1,
    repNames: 1, print: 1, statView: 1, statSort: 1, sqGo: 1, sqOpen: 1, sqClose: 1, sqClear: 1, printStats: 1, printToggle: 1, printGo: 1,
    dlReport: 1, shareReport: 1, checkUpdate: 1, reload: 1, signIn: 1, signInOther: 1, signOut: 1, askNo: 1, statIds: 1, boxTab: 1, viewAsOff: 1, switchSport: 1, closeTeams: 1, goTeam: 1 };
  // A phone (either way up): the scoring screen doesn't fit, so live games open as the live overview.
  function phoneNow() { return Math.min(window.innerWidth, window.innerHeight) < 520; }
  // A phone by its screen, which doesn't change while the window resizes (going full screen, the keyboard, rotating).
  function phoneDevice() { var w = window.screen && screen.width, h = window.screen && screen.height; return w && h ? Math.min(w, h) < 520 : phoneNow(); }
  function viewerToast() { toast('View only: this account can edit the roster and schedule, but can’t start or score games or change settings.', 4000); }
  // Fields stay visible but can't be changed (search, stat filters, this device's name and the battery test still work).
  function lockFields() {
    if (route.name === 'roster' || route.name === 'schedule') return;
    var els = app.querySelectorAll('input, select, textarea');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (!(e.getAttribute('data-statq') || e.getAttribute('data-logq') || e.getAttribute('data-statfilter') || e.getAttribute('data-devname') || e.getAttribute('data-batt') || e.getAttribute('data-gsx'))) e.disabled = true;
    }
  }

  // ---------- event wiring ----------
  var TWO_TAP = { oppRm: 1, rmEvent: 1, rmPlayer: 1, removeSample: 1, deleteGame: 1, rmSched: 1, signOut: 1, restoreHistory: 1, takeOver: 1 };
  // What a view-only device may still do on the live screen (look, not change).
  var VIEW_OK = { go: 1, goBack: 1, fullscreen: 1, takeOver: 1, tourSkip: 1, tourEnd: 1, closeDrawer: 1, drawer: 1, side: 1, pick: 1, oppPick: 1, boxTab: 1, askNo: 1, hideVoBar: 1, logTeam: 1, logType: 1 };
  function closest(el, attr) {
    while (el && el !== document) { if (el.getAttribute && el.getAttribute(attr) !== null) return el; el = el.parentNode; }
    return null;
  }

  // Tap feedback: a tapped button stays highlighted for a moment, fading out (CSS .pressed). Most taps redraw
  // the screen, so the same button (same action and value, same place among them) is marked again after a render.
  var PRESS_MS = 1200, pressed = null, pressTimer = null;
  function sameButtons(a, x) {
    return Array.prototype.filter.call(app.querySelectorAll('[data-a]'), function (e) {
      return e.getAttribute('data-a') === a && e.getAttribute('data-x') === x;
    });
  }
  function markPressed(el, a) {
    var x = el.getAttribute('data-x');
    clearPressed();
    pressed = { a: a, x: x, i: Math.max(0, sameButtons(a, x).indexOf(el)), at: Date.now() };
    el.classList.add('pressed');
    pressTimer = setTimeout(clearPressed, PRESS_MS);
  }
  function clearPressed() {
    clearTimeout(pressTimer);
    pressed = null;
    Array.prototype.forEach.call(app.querySelectorAll('.pressed'), function (e) { e.classList.remove('pressed'); e.style.animationDelay = ''; });
  }
  function reapplyPressed() {
    if (!pressed) return;
    var left = Date.now() - pressed.at;
    if (left >= PRESS_MS) return clearPressed();
    var els = sameButtons(pressed.a, pressed.x), el = els[pressed.i] || els[0];
    if (!el || el.classList.contains('pressed')) return;
    el.style.animationDelay = -left + 'ms';   // carry on the fade where it was
    el.classList.add('pressed');
  }

  app.addEventListener('click', function (ev) {
    if (!wakeLock) syncWake();
    var el = closest(ev.target, 'data-a');
    if (!el || el.disabled) return;
    // Scrim closes only when the dark area itself is tapped.
    if (el.getAttribute('data-self') && ev.target !== el) return;
    var a = el.getAttribute('data-a');
    if (!actions[a]) return;
    ev.preventDefault();
    // Tap feedback only on the scoring pad of a live game (the stat keys and the question strip above them).
    if (route.name === 'game' && closest(el, 'data-pad')) markPressed(el, a);
    if (playerAcct && !PLAYER_OK[a]) { toast('This is a player account: it can look, not change anything.', 3000); return; }
    if (readOnlyNow() && !VIEWER_OK[a]) { viewerToast(); return; }
    if (route.name === 'game' && !VIEW_OK[a] && viewOnly(gameById(route.id))) {
      var sc = scorerOf(gameById(route.id));
      toast('View only: ' + ((sc && sc.name) || 'another device') + ' is scoring this game. Tap Take over scoring to score here.', 4000);
      return;
    }
    if (ui.pend && a !== 'pick' && a !== 'act' && a !== 'shotAsk') ui.pend = null;
    // Any action other than answering the prompt dismisses it.
    if (!PROMPT_KEYS[a] && !((a === 'pick' && ftWhoOpen('us')) || (a === 'oppPick' && ftWhoOpen('them')))) ui.prompt = null;
    // Two-tap confirm buttons keep their armed state; any other tap disarms them.
    if (!TWO_TAP[a]) ui.armed = null;    actions[a](el.getAttribute('data-x'));
  });

  // Form inputs: edits save immediately; no submit buttons for settings.
  app.addEventListener('change', function (ev) {
    var el = ev.target, k;
    if (el.id === 'ask-code' || el.id === 'va-player' || (el.form && /^(addSched|addPlayer|editSched)$/.test(el.form.getAttribute('data-form') || ''))) return;
    if (el.getAttribute('data-gsx')) { gsxPick(el.getAttribute('data-gsx'), el.value); return; }
    if (playerAcct && !el.getAttribute('data-statfilter') && !el.getAttribute('data-statq')) { render(); return; }
    if (readOnlyNow() && !(el.getAttribute('data-devname') || el.getAttribute('data-statfilter') || el.getAttribute('data-batt') || el.getAttribute('data-edit') || el.getAttribute('data-schedfile'))) { viewerToast(); render(); return; }
    if ((k = el.getAttribute('data-edit'))) {
      var p = player(el.getAttribute('data-x'));
      if (p) { p[k] = k === 'email' ? el.value.trim().toLowerCase() : el.value.trim(); saveMeta(); if (k === 'email') render(); }
    } else if (el.getAttribute('data-devname')) {
      try { if (el.value.trim()) localStorage.setItem('sb-device-name', el.value.trim().slice(0, 30)); else localStorage.removeItem('sb-device-name'); } catch (e) {}
      toast('Saved: this device is “' + deviceName() + '”.');
    } else if ((k = el.getAttribute('data-prac'))) {
      var pd = el.getAttribute('data-pracnew'), pe = pd ? null : (meta.practice || []).filter(function (x) { return x.id === el.getAttribute('data-x'); })[0];
      if (pd) { meta.practice = meta.practice || []; pe = { id: uid(), date: pd, kind: 'game', details: '' }; meta.practice.push(pe); }
      if (pe) { pe[k] = el.value.trim(); if (!pe[k] && (k === 'jersey' || k === 'ha')) delete pe[k]; saveMeta(); if (k !== 'details') render(); }
    } else if (el.getAttribute('data-statfilter')) {
      ui.statFilter = el.value; render();
    } else if ((k = el.getAttribute('data-draft'))) {
      draft[k] = el.value;
    } else if ((k = el.getAttribute('data-team'))) {
      meta.team[k] = el.value.trim() || meta.team[k];
      saveMeta(); applyTheme();
    } else if ((k = el.getAttribute('data-rule'))) {
      meta.settings.rules = C.copyRules(meta.settings.rules);
      meta.settings.rules[k] = ruleValue(k, el.value);
      saveMeta();
    } else if ((k = el.getAttribute('data-drule'))) {
      draft.rules[k] = ruleValue(k, el.value);
    } else if ((k = el.getAttribute('data-grule'))) {
      // Rules of the game being scored: fouls, bonus and timeouts are recomputed from the plays.
      var lg = gameById(route.id);
      lg.rules = C.copyRules(lg.rules);
      lg.rules[k] = ruleValue(k, el.value);
      saveGame(lg);
      render();
    } else if ((k = el.getAttribute('data-pct'))) {
      meta.settings.pct = meta.settings.pct || {};
      meta.settings.pct[k] = el.value === '1';
      saveMeta();
    } else if ((k = el.getAttribute('data-setting'))) {
      meta.settings[k] = k === 'ratings' ? el.value === '1' : el.value.trim();
      saveMeta();
      if (k === 'publishUrl') render();   // the Notifications section depends on it
      if (k === 'keepAwake') { syncWake(); render(); }
    } else if (el.getAttribute('data-season')) {
      var sid = el.value, sn = find(meta.seasons, sid);
      ask({ title: 'Switch to ' + (sn ? sn.name : 'that season') + '?', ok: 'Switch season', body: '<p class="note">It becomes the current season on every device: the roster, schedule and stats shown are that season’s. Nothing is deleted.</p>' },
        function () { meta.currentSeasonId = sid; saveMeta(); toast('Switched season.'); });
    } else if (el.getAttribute('data-import')) {
      importBackup(el.files && el.files[0]);
    } else if (el.getAttribute('data-schedfile')) {
      var f = el.files && el.files[0];
      if (!f) return;
      if (/\.xlsx?$/i.test(f.name)) { toast('Save the spreadsheet as CSV first (File → Download → CSV), then upload that.'); el.value = ''; return; }
      var rd = new FileReader();
      rd.onload = function () { readSchedule(String(rd.result)); };
      rd.readAsText(f);
      el.value = '';
    }
  });

  app.addEventListener('input', function (ev) {
    if (ev.target.id === 'ask-code' && ui.ask) {
      var ok = codeTyped() === ui.ask.code, yb = document.querySelector('.ask-sheet [data-a="askYes"]');
      if (yb) yb.disabled = !ok;
      ev.target.classList.toggle('good', ok);
      return;
    }
    var k = ev.target.getAttribute('data-draft');
    if (k) draft[k] = ev.target.value;
    if (k === 'oppNumsText') draft.oppEdited = { key: oppKey(draft.opponent), fromAuto: !!draft.oppAuto };
    // Typing the opponent's name fills in the numbers from games against them (without a re-render,
    // which would drop the keyboard).
    if (k === 'opponent') {
      refreshOppPad(autofillOpp());
    }
    if (ev.target.getAttribute('data-schedtext')) ui.schedText = ev.target.value;
    if (ev.target.getAttribute('data-statq')) { ui.statQ = ev.target.value; applyStatSearch(true); }
    if (ev.target.getAttribute('data-logq')) { ui.logQ = ev.target.value; applyLogFilter(); }
  });

  app.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var f = ev.target;
    if (playerAcct || (readOnlyNow() && !/^(addSched|addPlayer|editSched)$/.test(f.getAttribute('data-form') || ''))) { viewerToast(); return; }
    if (f.getAttribute('data-form') === 'editSched') {
      var es = find(meta.schedule, ui.schedEditId), eOpp = f.opponent.value.trim();
      if (!es || !f.date.value || !eOpp) return;
      es.date = f.date.value; es.time = f.time.value.trim(); es.opponent = eOpp; es.homeAway = f.homeAway.value;
      es.location = f.location.value.trim(); if (f.type.value === 'scrimmage') es.type = 'scrimmage'; else delete es.type;
      saveMeta();
      ui.drawer = null; ui.schedEditId = null;
      toast('Saved: ' + (es.homeAway === 'away' ? '@ ' : 'vs ') + eOpp + ', ' + R.fmtDate(es.date) + '.');
      render();
      return;
    }
    if (f.getAttribute('data-form') === 'addSched') {
      var sOpp = f.opponent.value.trim();
      if (!f.date.value || !sOpp) return;
      meta.schedule.push({ id: uid(), seasonId: meta.currentSeasonId, date: f.date.value, time: f.time.value.trim(), opponent: sOpp,
        homeAway: f.homeAway.value, location: f.location.value.trim(), gameId: null });
      saveMeta();
      toast('Added ' + (f.homeAway.value === 'away' ? '@ ' : 'vs ') + sOpp + '.');
      render();
      return;
    }
    if (f.getAttribute('data-form') === 'addPlayer') {
      var num = f.num.value.trim(), first = f.first.value.trim(), last = f.last.value.trim(), email = f.email ? f.email.value.trim().toLowerCase() : '';
      if (!first) return;
      if (num && seasonPlayers().some(function (p) { return p.num === num; })) { toast('Jersey #' + num + ' is already on the roster.'); return; }
      meta.players.push({ id: uid(), seasonId: meta.currentSeasonId, num: num, first: first, last: last, email: email || undefined });
      saveMeta();
      ui.rosterOpen = true;
      render();
      var n = document.getElementById('np-num'); if (n) { n.focus(); n.scrollIntoView({ block: 'center' }); }
    }
  });

  app.addEventListener('keydown', function (ev) {
    if (!ev.target.getAttribute || !ev.target.getAttribute('data-statq')) return;
    if (ev.key === 'Enter') { ev.preventDefault(); if (sqResults.length) actions.sqGo('0'); }
    else if (ev.key === 'Escape') actions.sqClose();
  });
  app.addEventListener('focusin', function (ev) { if (ev.target.getAttribute && ev.target.getAttribute('data-statq') && ui.statQ) applyStatSearch(true); });
  app.addEventListener('focusout', function (ev) {
    if (!ev.target.getAttribute || !ev.target.getAttribute('data-statq')) return;
    setTimeout(function () { var b = document.getElementById('sq-res'); if (b && document.activeElement !== ev.target) b.hidden = true; }, 200);
  });

  function importBackup(file) {
    if (!file) return;
    if (testMode) { toast('Exit test mode before restoring a backup.'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      var data;
      try { data = JSON.parse(rd.result); } catch (e) { return toast('That file isn’t a scorebook backup.'); }
      if (!data || data.app !== 'scorebook' || !data.meta || !data.games) return toast('That file isn’t a scorebook backup.');
      DB.replaceAll(data.meta, data.games, function (err) {
        if (err) return toast('Restore failed: ' + err);
        meta = data.meta; games = data.games;
        meta.schedule = meta.schedule || [];
        // The restored copy becomes the cloud copy too.
        if (syncing) {
          meta.updated = Date.now();
          meta.gen = Date.now();   // newer generation: replaces, not merges, on other tablets
          delete meta.fresh;
          games.forEach(function (g) { g.updated = Date.now(); g.synced = true; });
          Cloud.replaceAll(meta, games);
        }
        applyTheme();
        toast('Restored ' + games.length + ' games.');
        go('#home');
      });
    };
    rd.readAsText(file);
  }

  // Offline support. Skipped on localhost so edits show up immediately while developing.
  // Checks for a new version on launch and whenever the app comes back to the screen (home-screen
  // apps on iPad resume without reloading). A new version takes over at once (skipWaiting in sw.js).
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      swReg = reg;
      reg.update()['catch'](function () {});
    })['catch'](function () {});
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (ui.reloadOnUpdate || (hadController && safeToReload())) { reloadNow(); return; }
      if (hadController) { ui.updatePending = true; toast('A new version is ready. It loads when you leave this screen.', 6000); }
      hadController = true;
      askVersion();
    });
    document.addEventListener('visibilitychange', function () {
      if (swReg && document.visibilityState === 'visible') swReg.update()['catch'](function () {});
    });
    askVersion();
  }

  boot();
})();
