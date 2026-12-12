/*
 * Lacrosse scorebook (lax.html): routing, screens and input handling. Same platform as basketball
 * (sign-in, access list, sync, backups: js/cloud.js and js/db.js with this team's book and database),
 * its own stats (js/lax-core.js). Plain innerHTML per screen with one delegated click handler;
 * elements opt in with data-a="action" and data-x="argument". ES5.
 */
(function () {
  'use strict';
  var X = window.SBLax, C = window.SBCore, DB = window.SBDB, R = window.SBReport, esc = R.esc, L = window.SBLogos;
  var Teams = window.SBTeams, TEAM = Teams.team, Cloud = window.SBCloud;
  var LOGO = 'icons/tiger.png';
  var app = document.getElementById('app');

  var meta = null, games = [], route = { name: 'home', id: null };
  // Live-screen state (not saved): selected player, armed stat key (stat first), the question strip
  // (prompt) and what comes after it (queue), an open sheet, the man-up state and the last faceoff man.
  var ui = { sel: null, armed: null, prompt: null, queue: [], sheet: null, emo: 'even', foMan: null, msg: null };
  var draft = null, testMode = false, screens = {}, actions = {}, toastTimer = null, msgTimer = null, confirmed = false;

  // ---------- helpers ----------
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function today() {
    var d = new Date(), m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  // Lacrosse is a spring sport: from July on, the next season is next spring's.
  function seasonYear(d) { d = d || new Date(); return d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(); }
  function find(list, id) { for (var i = 0; i < (list || []).length; i++) if (list[i].id === id) return list[i]; return null; }
  function gameById(id) { return find(games, id); }
  function player(id) { return find(meta.players, id); }
  function season() { return find(meta.seasons, meta.currentSeasonId) || meta.seasons[0]; }
  function seasonPlayers() { return meta.players.filter(function (p) { return p.seasonId === meta.currentSeasonId; }).sort(R.byJersey); }
  function seasonGames() {
    return games.filter(function (g) { return g.seasonId === meta.currentSeasonId; })
      .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.created || 0) - (a.created || 0); });
  }
  function seasonFinals() { return seasonGames().filter(function (g) { return g.status === 'final' && g.type !== 'scrimmage'; }); }
  function isReleased(g) { return !!(g && meta.released && meta.released[g.id]); }
  function releasedOnly(list) { return playerAcct ? list.filter(isReleased) : list; }
  function locked(g) { return playerAcct && !isReleased(g); }
  function shortName(p) { if (!p) return ''; var f = (p.first || '').trim(), l = (p.last || '').trim(); return f && l ? f + ' ' + l.charAt(0) + '.' : f || l || 'Player'; }
  function fullName(p) { return p ? ((p.first || '') + ' ' + (p.last || '')).trim() || 'Player' : ''; }
  function initialsOf(p) { return p ? ((p.first || '').charAt(0) + (p.last || '').charAt(0)).toUpperCase() || '?' : '?'; }
  function jerseyOf(p) { return p && p.num ? String(p.num) : initialsOf(p); }
  function pTag(p) { return p ? (p.num ? '#' + p.num + ' ' : '') + shortName(p) : ''; }
  // A player in a game: today's roster first, then the game's own copy (a player since removed).
  function gp(g, id) { return player(id) || find(g && g.roster, id) || null; }
  function gTag(g, id) { var p = gp(g, id); return p ? pTag(p) : 'Player'; }
  var POS = [['A', 'Attack'], ['M', 'Midfield'], ['FO', 'Faceoff'], ['LSM', 'Long-stick midfield'], ['D', 'Defense'], ['G', 'Goalie']];
  var oppBadge = L.oppBadge;
  function girls(g) { return X.isGirls(g ? g.rules : meta.settings.rules); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function phoneNow() { return Math.min(window.innerWidth, window.innerHeight) < 520; }
  function fmtDate(d) { return R.fmtDate(d); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function defaultMeta() {
    var sid = uid(), y = seasonYear();
    return {
      version: 1, sport: 'lacrosse',
      team: { name: 'Dalton', short: 'DAL', color: '#2340C8' },
      seasons: [{ id: sid, name: 'Spring ' + y, year: y }],
      currentSeasonId: sid,
      players: [], opponents: [], schedule: [],
      settings: { rules: X.defaultRules(TEAM.variant), names: 'first' }
    };
  }

  // ---------- one scorer per live game (as in basketball) ----------
  var DEVICE_ID = (function () {
    try { var d = localStorage.getItem('sb-device-id'); if (!d) { d = uid(); localStorage.setItem('sb-device-id', d); } return d; }
    catch (e) { return 'dev-' + uid(); }
  })();
  var SCORER_STALE = 3 * 60 * 1000;
  function deviceName() { return lsGet('sb-device-name') || (phoneNow() ? 'Phone' : 'Tablet'); }
  function scorerOf(g) { var s = g && g.scorer; return s && s.device && Date.now() - (s.at || 0) < SCORER_STALE ? s : null; }
  function viewOnly(g) {
    if (!g || g.status !== 'live' || testMode) return false;
    if (viewer) return true;
    var s = scorerOf(g);
    return !!(s && s.device !== DEVICE_ID);
  }
  function claimGame(g) {
    if (!g || g.status !== 'live' || viewer || testMode) return;
    var s = scorerOf(g);
    if (s && s.device !== DEVICE_ID) return;
    g.scorer = { device: DEVICE_ID, name: deviceName(), at: Date.now() };
    saveGame(g);
  }
  function releaseGame(id) {
    var g = gameById(id);
    if (g && g.status === 'live' && g.scorer && g.scorer.device === DEVICE_ID && !viewer) { g.scorer = null; saveGame(g); }
  }
  setInterval(function () {
    if (route.name !== 'game' || document.visibilityState === 'hidden') return;
    var g = gameById(route.id);
    if (g && g.status === 'live' && g.scorer && g.scorer.device === DEVICE_ID) { g.scorer.at = Date.now(); saveGame(g); }
  }, 60000);

  // ---------- saving: the device first, then the cloud ----------
  var pulledNow = false;
  function saveMeta() {
    if (testMode) return;
    delete meta.fresh;
    meta.updated = Date.now();
    DB.saveMeta(meta, function (err) { if (err) toast('Could not save. Storage may be full.'); });
    if (syncing && pulledNow && navigator.onLine) Cloud.pushMeta(meta);
  }
  function markGone(id) { if (id) { meta.gone = meta.gone || {}; meta.gone[id] = Date.now(); } }
  function saveGame(g) {
    if (testMode || viewer || viewOnly(g)) return;
    g.updated = Date.now();
    if (syncing) g.synced = true;
    DB.saveGame(g, function (err) { if (err) toast('Could not save game. Storage may be full.'); });
    if (syncing) Cloud.pushGame(g);
  }
  var LOCK_AFTER = 60 * 60 * 1000;
  function gameLocked(g) { return !!g && g.status === 'final' && Date.now() >= (g.ended || 0) + LOCK_AFTER; }
  function removeGame(id) { if (testMode) return; DB.deleteGame(id); if (syncing) Cloud.removeGame(id); }

  function toast(text, ms) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 2600);
  }
  function padMsg(text) {
    ui.msg = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { ui.msg = null; if (route.name === 'game' && !ui.sheet) render(); }, 2400);
  }
  function applyTheme() {
    var hex = (meta.team.color || '#2340C8').replace('#', '');
    var r = parseInt(hex.substr(0, 2), 16), g = parseInt(hex.substr(2, 2), 16), b = parseInt(hex.substr(4, 2), 16);
    function mix(c) { return Math.round(c * 0.13 + 255 * 0.87); }
    var s = document.documentElement.style;
    s.setProperty('--accent', '#' + hex);
    s.setProperty('--accent-soft', 'rgb(' + mix(r) + ',' + mix(g) + ',' + mix(b) + ')');
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/html' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

  // ---------- start-up ----------
  function hideSplash() {
    var s = document.getElementById('splash');
    if (!s) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var since = window.performance && performance.now ? performance.now() : 0;
    setTimeout(function () { s.className = 'done'; setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 550); }, reduce ? 0 : Math.max(0, 2500 - since));
  }
  var leavingOnPurpose = false;
  function reloadNow() { leavingOnPurpose = true; location.reload(); }
  window.addEventListener('beforeunload', function (e) {
    if (leavingOnPurpose || route.name !== 'game') return;
    var g = gameById(route.id);
    if (!g || g.status !== 'live' || viewOnly(g)) return;
    e.preventDefault();
    e.returnValue = 'Leave the game? Everything scored so far is saved.';
    return e.returnValue;
  });

  function boot() {
    DB.open(function () {
      DB.loadMeta(function (err, m) {
        meta = m || defaultMeta();
        if (!m) { meta.updated = 0; meta.fresh = true; DB.saveMeta(meta, function () {}); }
        meta.schedule = meta.schedule || [];
        meta.settings.rules = X.copyRules(meta.settings.rules);
        DB.loadGames(function (err2, gs) {
          games = gs || [];
          if (Cloud.configured()) startCloud(); else openApp();
        });
      });
    });
  }
  var appOpen = false;
  function openApp() {
    if (appOpen) { onRoute(); return; }
    appOpen = true;
    applyTheme();
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('resize', function () { if (route.name === 'game') render(); });
    hideSplash();
    onRoute();
  }

  // ---------- sign-in, access and sync (the same as basketball: js/cloud.js) ----------
  var syncing = false, gate = null, syncState = 'synced', viewer = false, playerAcct = false, myTeams = {};
  function multiTeam() { return Teams.keys(myTeams).length > 1; }
  function otherTeams() { return Teams.keys(myTeams).filter(function (k) { return k !== Teams.here; }); }
  function applyRole(role) {
    viewer = role === 'view' || role === 'player'; playerAcct = role === 'player';
    Cloud.setReadOnly(playerAcct ? 'player' : viewer);
    document.documentElement.classList.toggle('viewer', viewer);
    document.documentElement.classList.toggle('player', playerAcct);
  }
  function startCloud() {
    Cloud.load(function (err) {
      if (err) { showGate('error', err.message + ' Check the internet connection.'); return; }
      Cloud.onAuth(function (user) {
        if (!user) {
          syncing = false;
          if (Cloud.redirectPending()) { showGate('loading', 'Finishing sign-in…'); Cloud.afterRedirect(function () { if (!Cloud.currentUser()) showGate('signin'); }); return; }
          showGate('signin'); return;
        }
        if (gate && gate.kind === 'signin') showGate('loading', 'Signing in as ' + user.email + '…');
        Cloud.checkAccess(user, function (ok, role, teams) {
          myTeams = teams || {};
          var dest = ok === null ? '' : Teams.destination(myTeams, Teams.here, Teams.lastTeam());
          if (dest) { showGate('loading', 'Opening ' + Teams.TEAMS[dest].label.toLowerCase() + '…'); Teams.go(dest); return; }
          applyRole(role);
          if (ok === null) { syncing = false; showGate('error', 'Couldn’t check access for ' + user.email + '. Connect to the internet the first time you sign in.'); return; }
          if (!ok) { syncing = false; showGate('denied', user.email); return; }
          Teams.setLastTeam(Teams.here);
          gate = null;
          startSync(openApp);
        }, function (role, teams) {
          myTeams = teams || {};
          if (role === 'removed') { syncing = false; showGate('denied', user.email, 'removed'); return; }
          applyRole(role); if (!gate) onRoute();
        });
      });
    });
    Cloud.onStatus(function (s) { syncState = s; if (route.name === 'settings' && !gate) render(); });
  }
  function showGate(kind, detail, msg) {
    if (kind === 'signin' && !msg) { var re = Cloud.takeRedirectError(); if (re) msg = 'Sign-in didn’t work (' + (re.code || re.message) + ').'; }
    gate = { kind: kind, detail: detail || '', msg: msg || '' };
    hideSplash();
    var body;
    if (kind === 'denied') {
      body = '<div class="gate-denied"><h2>' + (msg === 'removed' ? 'Access removed' : 'This account isn’t on the lacrosse list') + '</h2>' +
        '<p><b>' + esc(detail) + '</b> ' + (msg === 'removed' ? 'was taken off the ' + esc(TEAM.label.toLowerCase()) + ' access list.' : 'can’t open the ' + esc(TEAM.label.toLowerCase()) + ' scorebook.') + '</p>' +
        (otherTeams().length ? '<p>It can open:</p>' + Teams.switchCards(myTeams, '') : '<p class="note">Only accounts a coach has added can sign in. Sign in with the Google account your coach added (usually your school one), or ask your coach to add this email.</p>') +
        '<div class="gate-btns"><button class="btn pri" data-a="signInOther">Use a different account</button><button class="btn" data-a="gateSignOut">Sign out</button></div></div>';
    } else if (kind === 'loading') {
      body = '<p class="gate-wait"><span class="gate-spin" aria-hidden="true"></span>' + esc(detail || 'Opening the scorebook…') + '</p>';
    } else if (kind === 'error') {
      body = '<p>' + esc(detail || 'Couldn’t start sign-in. Check the internet connection.') + '</p><button class="btn pri" data-a="reload">Try again</button>';
    } else {
      body = '<p>Sign in with Google to open the scorebook.</p><button class="btn pri gate-google" data-a="signIn">Sign in with Google</button>' +
        (gate.msg ? '<p class="gate-msg">' + esc(gate.msg) + '</p>' : '');
    }
    app.innerHTML = '<div class="gate"><span class="gate-logo"><img src="' + LOGO + '" alt=""></span><h1>' + esc(meta.team.name) + ' ' + esc(TEAM.label) + '</h1>' + body + '</div>';
  }
  function startSync(cb) {
    syncing = true;
    listenCloud();
    window.addEventListener('offline', function () { pulledNow = false; catchUpLater(); });
    var opened = false;
    function open() { if (!opened) { opened = true; cb(); } }
    if (!navigator.onLine) { catchUpLater(); open(); return; }
    setTimeout(open, 4000);
    mergeWithCloud(function (ok) { if (!ok) catchUpLater(); if (opened) refresh(); else open(); });
  }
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
          if (g.synced && g.status !== 'final') { DB.deleteGame(g.id); return false; }
          if (g.synced) return true;
          g.synced = true; DB.saveGame(g, function () {}); Cloud.pushGame(g);
          return true;
        }
        if ((g.updated || 0) > (rg.updated || 0)) Cloud.pushGame(g);
        return true;
      });
      remote.games.forEach(function (rg) { var lg = gameById(rg.id); if (!lg || (rg.updated || 0) > (lg.updated || 0)) takeRemoteGame(rg); });
      if (!playerAcct) Cloud.ensureBackup(meta);
      done(true);
    });
  }
  function listenCloud() {
    Cloud.listen(function (rm) {
      if (testMode || !rm) return;
      if (takeMerged(C.mergeMeta(meta, rm))) { applyTheme(); refresh(); }
    }, function (rg) {
      if (testMode) return;
      var lg = gameById(rg.id);
      if (!lg || (rg.updated || 0) > (lg.updated || 0)) {
        var wasMine = lg && lg.scorer && lg.scorer.device === DEVICE_ID;
        takeRemoteGame(rg);
        if (wasMine && route.name === 'game' && route.id === rg.id && viewOnly(rg)) { ui.sheet = null; toast('Scoring moved to ' + (rg.scorer.name || 'another device') + '. This device is view-only now.', 5000); }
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
  function takeMerged(mm) {
    if (mm.local) {
      var old = meta, nu = mm.meta;
      if ((old.players || []).length > (nu.players || []).length || (old.schedule || []).length > (nu.schedule || []).length) {
        lsSet(TEAM.db + '-meta-before-sync', JSON.stringify({ at: Date.now(), meta: old }));
      }
      meta = nu; meta.schedule = meta.schedule || []; meta.settings.rules = X.copyRules(meta.settings.rules);
      if (!mm.remote) DB.saveMeta(meta, function () {});
    }
    if (mm.remote) saveMeta();
    return mm.local;
  }
  function refresh() {
    if (!appOpen || gate || ui.sheet) return;
    var a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    render();
  }

  // ---------- routing ----------
  function go(hash) { if (location.hash === hash) onRoute(); else location.hash = hash; }
  function onRoute() {
    var parts = (location.hash || '#home').slice(1).split('/'), prevGame = route.name === 'game' ? route.id : null;
    route = { name: parts[0] || 'home', id: parts[1] || null };
    if (prevGame && !(route.name === 'game' && route.id === prevGame)) releaseGame(prevGame);
    ui.sheet = null; ui.prompt = null; ui.queue = []; ui.armed = null; ui.ask = null; ui.confirmArm = null; ui.teamSheet = false;
    if (route.name === 'new' && readOnlyNow()) { toast(VIEWER_TOAST, 4000); return go('#home'); }
    if (route.name === 'game') {
      var g = gameById(route.id);
      if (!g) return go('#home');
      if (g.status === 'final' || playerAcct) return go('#report/' + g.id);
      ui.sel = null; ui.emo = g.emo || 'even';
      claimGame(g);
    }
    render();
    window.scrollTo(0, 0);
  }
  function render() {
    if (gate) { showGate(gate.kind, gate.detail, gate.msg); return; }
    var fn = screens[route.name] || screens.home;
    app.innerHTML = route.name === 'game' ? fn() : '<div class="pg lx">' + fn() + '</div>';
    if (ui.sheet) app.insertAdjacentHTML('beforeend', sheetHtml());
    if (ui.ask) app.insertAdjacentHTML('beforeend', askSheet());
    if (ui.teamSheet) app.insertAdjacentHTML('beforeend', teamSheet());
    if (testMode) app.insertAdjacentHTML('afterbegin', '<div id="testbar" class="no-print">TEST MODE · nothing is saved <button data-a="testExit">Exit</button></div>');
    document.documentElement.classList.toggle('testing', testMode);
    document.documentElement.classList.toggle('readonly', readOnlyNow());
    document.documentElement.classList.toggle('lx-live', route.name === 'game');
    if (readOnlyNow() && route.name === 'settings') lockFields();
  }
  function pageHead(title, left, right, cls) {
    return '<header class="pg-hd' + (cls ? ' ' + cls : '') + '">' + (left || '') + '<h1>' + title + '</h1>' + (right || '') + '</header>';
  }
  function backBtn(hash, label) { return '<button class="back" data-a="go" data-x="' + hash + '">‹ ' + esc(label || 'Back') + '</button>'; }
  function myPlayer() {
    var u = syncing && Cloud.currentUser(), email = u && (u.email || '').toLowerCase();
    if (!email) return null;
    return seasonPlayers().filter(function (p) { return (p.email || '').toLowerCase() === email; })[0] || null;
  }

  // ---------- confirmations ----------
  // ask() shows a sheet with Cancel and the step's own button; that button runs the action again with `confirmed` set.
  function ask(o, a, x) { ui.ask = { title: o.title, body: o.body || '', ok: o.ok, danger: !!o.danger, a: a, x: x }; render(); }
  function askSheet() {
    var q = ui.ask;
    return '<div class="scrim ask" data-a="askNo" data-self="1"><div class="sheet sm ask-sheet" role="alertdialog" aria-labelledby="ask-t">' +
      '<div class="sheet-bd"><h3 id="ask-t">' + esc(q.title) + '</h3>' + q.body + '</div>' +
      '<div class="sheet-ft"><button class="btn" data-a="askNo">Cancel</button><button class="btn ' + (q.danger ? 'danger' : 'pri') + '" data-a="askYes">' + esc(q.ok) + '</button></div></div></div>';
  }
  actions.askYes = function () {
    var q = ui.ask; ui.ask = null;
    if (!q) return render();
    confirmed = true;
    var before = location.hash;
    try { if (typeof q.a === 'function') q.a(); else actions[q.a](q.x); } finally { confirmed = false; }
    if (!ui.ask && location.hash === before) render();
  };
  actions.askNo = function () { ui.ask = null; render(); };
  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'Escape') return;
    if (ui.ask) actions.askNo(); else if (ui.teamSheet) actions.closeTeams(); else if (ui.sheet) actions.closeSheet();
  });

  // ---------- Switch sport ----------
  function teamSheet() {
    return '<div class="scrim" data-a="closeTeams" data-self="1"><div class="sheet sm" role="dialog" aria-labelledby="ts-t"><div class="sheet-hd"><h3 id="ts-t">Switch sport</h3>' +
      '<button class="btn sm" data-a="closeTeams">Close</button></div><div class="sheet-bd">' + Teams.switchCards(myTeams, Teams.here) +
      '<p class="note">The app opens on the sport you used last.</p></div></div></div>';
  }
  actions.switchSport = function () { ui.teamSheet = true; render(); };
  actions.closeTeams = function () { ui.teamSheet = false; render(); };
  actions.goTeam = function (k) {
    if (k === Teams.here) { ui.teamSheet = false; Teams.setLastTeam(k); if (gate) location.reload(); else render(); return; }
    if (route.name === 'game') releaseGame(route.id);
    leavingOnPurpose = true;
    Teams.go(k);
  };
  function switchBtn() {
    if (!multiTeam()) return '';
    var o = otherTeams();
    return '<button class="btn sm sport-sw" data-a="switchSport" title="Switch sport">⇄ ' + esc(o.length === 1 ? Teams.TEAMS[o[0]].short : 'Sport') + '</button>';
  }

  // ---------- roles ----------
  var VIEWER_WHAT = 'You can see games, stats and reports, and edit the roster and schedule. You can’t start or score games or change settings.';
  var VIEWER_TOAST = 'View only: this account can edit the roster and schedule, but can’t start or score games or change settings.';
  var PLAYER_WHAT = 'This is a player account: you can follow live games and see released games, stats and the schedule, but nothing can be changed from it.';
  function readOnlyNow() { return viewer && !testMode; }
  var LOOK = { go: 1, signIn: 1, signInOther: 1, gateSignOut: 1, signOut: 1, reload: 1, askNo: 1, switchSport: 1, closeTeams: 1, goTeam: 1, closeSheet: 1,
    lockedGame: 1, boxTab: 1, sortBy: 1, printPage: 1, saveFile: 1, emailReport: 1, logTeam: 1, statTab: 1, showLog: 1, showBox: 1, checkUpdate: 1, testStart: 1, testExit: 1 };
  var VIEWER_OK = { rosterAdd: 1, rmPlayer: 1, rosterToggle: 1, schedToggle: 1, schedRead: 1, schedAdd: 1, schedCancel: 1, rmSched: 1, backupNow: 1 };
  function lockFields() {
    var els = app.querySelectorAll('input, select, textarea');
    for (var i = 0; i < els.length; i++) if (!els[i].getAttribute('data-devname')) els[i].disabled = true;
  }

  // ---------- Home ----------
  function scoreOf(g) { return X.computeGame(g).score; }
  function resultOf(g) {
    var s = scoreOf(g);
    if (g.status !== 'final') return { wl: '●', cls: 'live' };
    if (g.type === 'scrimmage') return { wl: 'S', cls: 'scr' };
    return s.us > s.them ? { wl: 'W', cls: 'w' } : s.us < s.them ? { wl: 'L', cls: 'l' } : { wl: 'T', cls: 'l' };
  }
  function canScore() { return !readOnlyNow() && !playerAcct; }
  function gameRow(g) {
    var s = scoreOf(g), r = resultOf(g);
    return '<li><button' + (locked(g) ? ' class="locked" data-a="lockedGame"' : ' data-a="go"') + ' data-x="' + (g.status === 'final' || playerAcct ? '#report/' : '#game/') + g.id + '">' +
      '<span class="wl ' + r.cls + '">' + r.wl + '</span>' + oppBadge(g.opponent, 'gl') + '<span class="op">' + (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) +
      (g.type === 'scrimmage' ? ' <span class="tag-scrim">Scrimmage</span>' : '') +
      (!playerAcct && g.status === 'final' && !isReleased(g) ? ' <span class="tag-hidden" title="Player accounts can’t see this game’s stats yet">Not released</span>' : '') +
      '<small>' + esc(fmtDate(g.date)) + (g.location ? ' · ' + esc(g.location) : '') + '</small></span>' +
      '<span class="sc">' + s.us + '–' + s.them + (locked(g) ? '<small class="lk">Stats soon</small>' : '') + '</span></button></li>';
  }
  function upcoming() {
    var t = today();
    return (meta.schedule || []).filter(function (x) { return x.seasonId === meta.currentSeasonId && !x.gameId && x.date >= t; })
      .sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.time || '') < String(b.time || '') ? -1 : 1; });
  }
  function schedRow(x, full) {
    var g = x.gameId && gameById(x.gameId), right;
    if (g) { var s = scoreOf(g), r = resultOf(g); right = '<button class="btn sm" data-a="go" data-x="#' + (g.status === 'final' || playerAcct ? 'report/' : 'game/') + g.id + '">' + (g.status === 'final' ? r.wl + ' ' + s.us + '–' + s.them : 'Live ' + s.us + '–' + s.them) + '</button>'; }
    else right = canScore() && !phoneNow() || canScore() && full ? '<button class="btn sm pri" data-a="startFromSched" data-x="' + x.id + '">Start' + (x.type === 'scrimmage' ? ' scrimmage' : '') + '</button>' : '';
    return '<li class="sch-row lx-sch">' + '<span class="sd"><b>' + esc(weekday(x.date)) + '</b>' + esc(fmtDate(x.date).replace(/, \d{4}$/, '')) + (x.time ? '<small>' + esc(x.time) + '</small>' : '') + '</span>' +
      oppBadge(x.opponent, 'gl') + '<span class="op"><b>' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent || 'TBD') + '</b>' + (x.type === 'scrimmage' ? ' <span class="tag-scrim">Scrimmage</span>' : '') +
      '<small>' + esc(x.location || (x.homeAway === 'away' ? 'Away' : 'Home')) + '</small></span>' + right +
      (full && !g && !playerAcct ? '<button class="btn sm danger' + (ui.tt === 'rs' + x.id ? ' armed' : '') + '" data-a="rmSched" data-x="' + x.id + '">' + (ui.tt === 'rs' + x.id ? 'Confirm' : 'Remove') + '</button>' : '') + '</li>';
  }
  function weekday(iso) { var p = String(iso || '').split('-'); if (p.length < 3) return ''; return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(+p[0], +p[1] - 1, +p[2]).getDay()]; }

  screens.home = function () {
    var gs = seasonGames(), live = gs.filter(function (g) { return g.status !== 'final'; }), finals = seasonFinals();
    var S = X.computeSeason(finals, seasonPlayers()), t = S.team, me = myPlayer(), h = [];
    h.push(pageHead(esc(meta.team.name + ' ' + TEAM.short) + ' · ' + esc(season().name), '<span class="hd-logo"><img src="' + LOGO + '" alt=""></span>',
      (me ? '<button class="btn sm mine" data-a="go" data-x="#player/' + me.id + '">My stats</button>' : '') + switchBtn() +
      '<button class="btn sm" data-a="go" data-x="#stats">Stats</button>' +
      '<button class="btn sm" data-a="go" data-x="#schedule">Schedule</button>' +
      '<button class="btn sm" data-a="go" data-x="#roster">Roster</button>' +
      '<button class="btn sm" data-a="go" data-x="#settings">' + (playerAcct ? 'Account' : 'Settings') + '</button>' +
      (canScore() ? '<button class="btn sm pri" data-a="newGame">New game</button>' : ''), 'home-hd'));
    h.push('<div class="pg-bd">');
    if (readOnlyNow() && !playerAcct) h.push('<p class="viewer-note"><b>View only</b><span>' + VIEWER_WHAT + '</span></p>');
    h.push('<div class="home-top">');
    live.forEach(function (g) {
      var s = scoreOf(g), vo = viewOnly(g) || playerAcct || !canScore();
      h.push('<button class="live-card' + (locked(g) ? ' locked' : '') + '" data-a="go" data-x="' + (vo ? '#report/' : '#game/') + g.id + '"><span class="sc">' + s.us + '–' + s.them + '</span><div><b>' +
        (vo ? 'Live ' : 'Resume ') + (g.type === 'scrimmage' ? 'scrimmage ' : '') + 'vs ' + esc(g.opponent) + '</b><small>' + X.periodLabel(g.quarter, g.rules) + ' · ' + esc(fmtDate(g.date)) +
        (viewOnly(g) && scorerOf(g) ? ' · scoring on ' + esc(scorerOf(g).name) : '') + '</small></div><span class="btn sm">' + (vo ? 'Watch' : 'Resume') + '</span></button>');
    });
    h.push('<div class="record"><div><b class="num">' + t.w + '–' + t.l + (t.t ? '–' + t.t : '') + '</b><span>Record</span></div>' +
      '<div><b class="num">' + (t.gp ? (t.gf / t.gp).toFixed(1) : '—') + '</b><span>Goals / game</span></div>' +
      '<div><b class="num">' + (t.gp ? (t.ga / t.gp).toFixed(1) : '—') + '</b><span>Allowed</span></div></div></div>');
    var next = upcoming().slice(0, 3);
    if (next.length) h.push('<h2>Up next</h2><ul class="games sched">' + next.map(function (x) { return schedRow(x, false); }).join('') + '</ul>');
    h.push('<h2>Games</h2>');
    if (!gs.length) {
      h.push('<div class="empty-state">No games yet this season.<br>' + (!canScore() ? '' : seasonPlayers().length ? '<button class="btn pri" data-a="newGame">Start a game</button>'
        : 'Add your roster first, then start a game.<br><button class="btn pri" data-a="go" data-x="#roster">Add players</button>') + '</div>');
    } else h.push('<ul class="games">' + gs.map(gameRow).join('') + '</ul>');
    var rel = releasedOnly(finals);
    if (rel.length) h.push('<h2>Season leaders</h2>' + leaderCards(X.computeSeason(rel, seasonPlayers()), ['g', 'a', 'pts', 'gb', 'ct', 'sv'], 3));
    h.push('</div>');
    return h.join('');
  };
  actions.lockedGame = function () { toast('This game’s stats aren’t out yet.'); };

  // ---------- Roster ----------
  screens.roster = function () {
    var ps = seasonPlayers(), h = [pageHead('Roster · ' + esc(season().name), backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd"><h2>' + plural(ps.length, 'player') + '</h2>');
    if (playerAcct) {
      if (!ps.length) h.push('<p class="note">No players on the roster yet.</p>');
      else h.push('<ul class="games roster-view">' + ps.map(function (p) {
        return '<li><button data-a="go" data-x="#player/' + p.id + '"><span class="rv-num">' + esc(jerseyOf(p)) + '</span><span class="op">' + esc(fullName(p)) +
          (p.pos ? '<small>' + esc(posName(p.pos)) + '</small>' : '') + '</span><span class="rv-go">Stats ›</span></button></li>';
      }).join('') + '</ul>');
      return h.join('') + '</div>';
    }
    if (!ps.length) h.push('<p class="note">No players yet. Add each player once below: jersey, name, position (G for goalies: the goalie list on New game comes from it).</p>');
    h.push('<ul class="roster lx-roster">');
    ps.forEach(function (p) {
      h.push('<li><input class="rn" value="' + esc(p.num) + '" placeholder="–" maxlength="2" inputmode="numeric" data-edit="num" data-x="' + p.id + '" aria-label="Jersey">' +
        '<input class="rf" value="' + esc(p.first) + '" data-edit="first" data-x="' + p.id + '" aria-label="First name">' +
        '<input class="rl" value="' + esc(p.last) + '" data-edit="last" data-x="' + p.id + '" aria-label="Last name">' +
        posSelect(p.pos, 'data-edit="pos" data-x="' + p.id + '"') +
        '<input class="re" type="email" value="' + esc(p.email || '') + '" data-edit="email" data-x="' + p.id + '" placeholder="School email (for My stats)" autocomplete="off" aria-label="School email">' +
        '<button class="btn sm danger' + (ui.tt === 'rm' + p.id ? ' armed' : '') + '" data-a="rmPlayer" data-x="' + p.id + '">' + (ui.tt === 'rm' + p.id ? 'Confirm' : 'Remove') + '</button></li>');
    });
    h.push('</ul>');
    var open = ui.rosterOpen === undefined ? !ps.length : ui.rosterOpen;
    h.push('<div class="add-area' + (open ? ' open' : '') + '"><button class="add-toggle" data-a="rosterToggle"><span class="pm">' + (open ? '−' : '+') + '</span><b>Add players</b><small>One at a time</small></button>');
    if (open) h.push('<form class="form add-body" data-form="addPlayer" onsubmit="return false">' +
      '<div class="fld xs"><label for="np-num">Jersey</label><input id="np-num" maxlength="2" inputmode="numeric"></div>' +
      '<div class="fld"><label for="np-first">First name</label><input id="np-first" autocomplete="off"></div>' +
      '<div class="fld"><label for="np-last">Last name</label><input id="np-last" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:9rem"><label for="np-pos">Position</label>' + posSelect('', 'id="np-pos"') + '</div>' +
      '<div class="fld"><label for="np-email">School email</label><input id="np-email" type="email" autocomplete="off"></div>' +
      '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn pri" data-a="rosterAdd">Add</button></div></form>');
    h.push('</div></div>');
    return h.join('');
  };
  function posName(k) { for (var i = 0; i < POS.length; i++) if (POS[i][0] === k) return POS[i][1]; return k || ''; }
  function posSelect(v, attrs) {
    return '<select class="rp" ' + attrs + ' aria-label="Position"><option value="">Pos.</option>' + POS.map(function (x) {
      return '<option value="' + x[0] + '"' + (v === x[0] ? ' selected' : '') + '>' + x[0] + ' · ' + x[1] + '</option>';
    }).join('') + '</select>';
  }
  actions.rosterToggle = function () { var ps = seasonPlayers(); ui.rosterOpen = !(ui.rosterOpen === undefined ? !ps.length : ui.rosterOpen); render(); };
  actions.rosterAdd = function () {
    function v(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
    var p = { id: uid(), seasonId: meta.currentSeasonId, num: v('np-num').replace(/\D/g, ''), first: v('np-first'), last: v('np-last'), pos: v('np-pos'), email: v('np-email').toLowerCase() };
    if (!p.first && !p.last && !p.num) { toast('Enter a name or a jersey number.'); return; }
    if (p.num && seasonPlayers().some(function (x) { return x.num === p.num; })) { toast('#' + p.num + ' is already on the roster.'); return; }
    meta.players.push(p);
    saveMeta();
    ui.rosterOpen = true;
    render();
    var f = document.getElementById('np-num'); if (f) f.focus();
  };
  actions.rmPlayer = function (x) {
    if (ui.tt !== 'rm' + x) { ui.tt = 'rm' + x; return render(); }
    meta.players = meta.players.filter(function (p) { return p.id !== x; });
    markGone(x); ui.tt = null; saveMeta(); render();
  };

  // ---------- Schedule ----------
  screens.schedule = function () {
    var list = (meta.schedule || []).filter(function (x) { return x.seasonId === meta.currentSeasonId; }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    var h = [pageHead('Schedule · ' + esc(season().name), backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd">');
    var pv = ui.schedPreview;
    if (pv) {
      h.push('<h2>Check and add</h2><p class="note">' + plural(pv.rows.length, 'new game') + (pv.dupes ? ' · ' + pv.dupes + ' already on the schedule' : '') +
        (pv.bad.length ? ' · ' + plural(pv.bad.length, 'line') + ' not understood: ' + esc(pv.bad.slice(0, 3).join(' | ')) : '') + '</p>' +
        '<ul class="games sched">' + pv.rows.map(function (x) { return '<li class="sch-row"><span class="sd"><b>' + esc(weekday(x.date)) + '</b>' + esc(fmtDate(x.date)) + '</span><span class="op"><b>' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent) + '</b><small>' + esc([x.time, x.location].filter(Boolean).join(' · ')) + '</small></span></li>'; }).join('') + '</ul>' +
        '<div class="form"><button class="btn pri" data-a="schedAdd"' + (pv.rows.length ? '' : ' disabled') + '>Add ' + plural(pv.rows.length, 'game') + '</button><button class="btn" data-a="schedCancel">Cancel</button></div>');
    }
    h.push('<h2>' + plural(list.length, 'game') + '</h2>');
    if (!list.length) h.push('<p class="note">Nothing on the schedule yet.</p>');
    else h.push('<ul class="games sched">' + list.map(function (x) { return schedRow(x, true); }).join('') + '</ul>');
    if (!playerAcct) {
      var open = ui.schedOpen === undefined ? !list.length : ui.schedOpen;
      h.push('<div class="add-area' + (open ? ' open' : '') + '"><button class="add-toggle" data-a="schedToggle"><span class="pm">' + (open ? '−' : '+') + '</span><b>Add games</b><small>Paste the schedule, or one game at a time</small></button>');
      if (open) {
        h.push('<div class="add-body"><div class="fld"><label for="sc-paste">Paste the schedule (one game per line: date, opponent, home/away, place, time; a CSV works too)</label>' +
          '<textarea id="sc-paste" rows="5" placeholder="Sat Mar 20 vs Riverdale 11:00 AM&#10;3/24 @ Trinity 4:15"></textarea></div><div class="form"><button class="btn" data-a="schedRead">Read the schedule</button></div>' +
          '<p class="rules-hd"><b>One game</b></p><form class="form" data-form="addSched" onsubmit="return false">' +
          '<div class="fld xs" style="flex-basis:10rem"><label for="sa-date">Date</label><input id="sa-date" type="date"></div>' +
          '<div class="fld xs" style="flex-basis:8rem"><label for="sa-time">Time</label><input id="sa-time" placeholder="4:15 PM"></div>' +
          '<div class="fld"><label for="sa-opp">Opponent</label><input id="sa-opp" list="opp-list" autocomplete="off"></div>' +
          '<div class="fld xs" style="flex-basis:8rem"><label for="sa-ha">Home / away</label><select id="sa-ha"><option value="home">Home</option><option value="away">Away</option></select></div>' +
          '<div class="fld"><label for="sa-loc">Place</label><input id="sa-loc" autocomplete="off"></div>' +
          '<div class="fld xs" style="flex-basis:9rem"><label for="sa-type">Type</label><select id="sa-type"><option value="game">Game</option><option value="scrimmage">Scrimmage</option></select></div>' +
          '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn pri" data-a="schedOne">Add</button></div></form>' + oppList() + '</div>');
      }
      h.push('</div>');
    }
    h.push('</div>');
    return h.join('');
  };
  function oppList() { return '<datalist id="opp-list">' + (meta.opponents || []).map(function (o) { return '<option value="' + esc(o.name) + '">'; }).join('') + '</datalist>'; }
  function seasonStartYear() { var s = season(); return (s.year || seasonYear()) - 1; }
  actions.schedToggle = function () { ui.schedOpen = !(ui.schedOpen === undefined ? !(meta.schedule || []).length : ui.schedOpen); render(); };
  actions.schedRead = function () {
    var el = document.getElementById('sc-paste'), text = el ? el.value : '';
    if (!text.trim()) { toast('Paste the schedule first.'); return; }
    var res = window.SBSchedule.parse(text, seasonStartYear()), have = {};
    (meta.schedule || []).forEach(function (x) { if (x.seasonId === meta.currentSeasonId) have[x.date + '|' + String(x.opponent).toLowerCase()] = true; });
    var fresh = res.rows.filter(function (x) { return !have[x.date + '|' + x.opponent.toLowerCase()]; });
    ui.schedPreview = { rows: fresh, bad: res.bad || [], dupes: res.rows.length - fresh.length };
    render();
  };
  actions.schedCancel = function () { ui.schedPreview = null; render(); };
  actions.schedAdd = function () {
    var pv = ui.schedPreview; if (!pv) return;
    pv.rows.forEach(function (x) { meta.schedule.push({ id: uid(), seasonId: meta.currentSeasonId, date: x.date, time: x.time || '', opponent: x.opponent, homeAway: x.homeAway || 'home', location: x.location || '', type: x.type || 'game' }); });
    toast('Added ' + plural(pv.rows.length, 'game') + '.');
    ui.schedPreview = null; ui.schedOpen = false; saveMeta(); render();
  };
  actions.schedOne = function () {
    function v(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
    if (!v('sa-date') || !v('sa-opp')) { toast('Enter the date and the opponent.'); return; }
    meta.schedule.push({ id: uid(), seasonId: meta.currentSeasonId, date: v('sa-date'), time: v('sa-time'), opponent: v('sa-opp'), homeAway: v('sa-ha') || 'home', location: v('sa-loc'), type: v('sa-type') || 'game' });
    saveMeta(); toast('Added.'); render();
  };
  actions.rmSched = function (x) {
    if (ui.tt !== 'rs' + x) { ui.tt = 'rs' + x; return render(); }
    meta.schedule = meta.schedule.filter(function (s) { return s.id !== x; });
    markGone(x); ui.tt = null; saveMeta(); render();
  };

  // ---------- New game ----------
  function goaliesFirst() {
    var ps = seasonPlayers();
    return ps.filter(function (p) { return p.pos === 'G'; }).concat(ps.filter(function (p) { return p.pos !== 'G'; }));
  }
  actions.newGame = function () {
    draft = { opponent: '', date: today(), homeAway: 'home', location: '', type: 'game', goalie: (goaliesFirst()[0] || {}).id || '', rules: X.copyRules(meta.settings.rules), schedId: null };
    var n = upcoming()[0];
    if (n && n.date === today()) { draft.opponent = /^tbd$/i.test(n.opponent) ? '' : n.opponent; draft.homeAway = n.homeAway; draft.location = n.location; draft.type = n.type || 'game'; draft.schedId = n.id; }
    go('#new');
  };
  actions.startFromSched = function (id) {
    var x = find(meta.schedule, id); if (!x) return;
    draft = { opponent: /^tbd$/i.test(x.opponent) ? '' : x.opponent, date: today() < x.date ? x.date : today(), homeAway: x.homeAway, location: x.location || '', type: x.type || 'game',
      goalie: (goaliesFirst()[0] || {}).id || '', rules: X.copyRules(meta.settings.rules), schedId: x.id };
    if (draft.type === 'scrimmage') draft.rules = X.scrimmageRules(meta.settings.rules);
    go('#new');
  };
  screens['new'] = function () {
    if (!draft) actions.newGame();
    var d = draft, ps = goaliesFirst(), r = d.rules, h = [pageHead('New game', backBtn('#home', 'Cancel'), '')];
    h.push('<div class="pg-bd"><div class="form">' +
      '<div class="fld"><label for="ng-opp">Opponent</label><input id="ng-opp" data-draft="opponent" list="opp-list" value="' + esc(d.opponent) + '" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="ng-date">Date</label><input id="ng-date" type="date" data-draft="date" value="' + esc(d.date) + '"></div>' +
      '<div class="fld xs" style="flex-basis:9rem"><label for="ng-ha">Home / away</label><select id="ng-ha" data-draft="homeAway"><option value="home"' + (d.homeAway !== 'away' ? ' selected' : '') + '>Home</option><option value="away"' + (d.homeAway === 'away' ? ' selected' : '') + '>Away</option></select></div>' +
      '<div class="fld"><label for="ng-loc">Place</label><input id="ng-loc" data-draft="location" value="' + esc(d.location) + '" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="ng-type">Type</label><select id="ng-type" data-draft="type"><option value="game">Game</option><option value="scrimmage"' + (d.type === 'scrimmage' ? ' selected' : '') + '>Scrimmage</option></select></div>' +
      '</div>' + oppList());
    h.push('<h2>Starting goalie</h2>' + (ps.length ? '<div class="form"><div class="fld"><label for="ng-g">In goal at the start (change it any time in the game)</label><select id="ng-g" data-draft="goalie"><option value="">Not set</option>' +
      ps.map(function (p) { return '<option value="' + p.id + '"' + (d.goalie === p.id ? ' selected' : '') + '>' + esc(pTag(p)) + (p.pos === 'G' ? ' · G' : '') + '</option>'; }).join('') + '</select></div></div>'
      : '<p class="note">No players on the roster yet. <button class="btn sm" data-a="go" data-x="#roster">Add players</button></p>'));
    h.push('<h2>Rules for this game</h2><p class="note">' + esc(rulesSummary(r)) + '</p>' + rulesForm(r, 'data-drule'));
    h.push('<div class="form" style="margin-top:1.4rem"><button class="btn pri big" data-a="startGame">Start ' + (d.type === 'scrimmage' ? 'scrimmage' : 'game') + '</button></div></div>');
    return h.join('');
  };
  function rulesSummary(r) {
    r = X.copyRules(r);
    var per = r.periods === 2 ? '2 halves' : r.periods + ' quarters';
    return (r.variant === 'girls' ? 'Girls’' : 'Boys’') + ' rules · ' + per + ' × ' + r.periodMinutes + ' min · ' + (r.openEnded ? 'add periods any time' : 'OT ' + r.otMinutes + ' min') +
      ' · ' + r.timeouts + ' timeouts a half';
  }
  function rulesForm(r, attr) {
    function sel(k, label, opts) {
      return '<div class="fld xs" style="flex-basis:9rem"><label>' + label + '</label><select ' + attr + '="' + k + '">' + opts.map(function (o) {
        return '<option value="' + o[0] + '"' + (String(r[k]) === String(o[0]) ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>';
    }
    return '<div class="form rules">' +
      sel('variant', 'Rules', [['boys', 'Boys’'], ['girls', 'Girls’']]) +
      sel('periods', 'Periods', [[4, '4 quarters'], [2, '2 halves']]) +
      sel('periodMinutes', 'Minutes each', [[8, '8'], [10, '10'], [12, '12'], [15, '15'], [20, '20'], [25, '25']]) +
      sel('otMinutes', 'Overtime', [[3, '3 min'], [4, '4 min'], [5, '5 min']]) +
      sel('timeouts', 'Timeouts a half', [[1, '1'], [2, '2'], [3, '3']]) + '</div>';
  }
  function ruleValue(k, v) { return k === 'variant' ? (v === 'girls' ? 'girls' : 'boys') : +v; }
  actions.startGame = function () {
    readDraft();
    var d = draft, name = (d.opponent || '').trim();
    if (!name) { toast('Enter the opponent’s name.'); var el = document.getElementById('ng-opp'); if (el) el.focus(); return; }
    if (!confirmed) {
      var gk = player(d.goalie);
      return ask({ title: 'Start ' + (d.type === 'scrimmage' ? 'scrimmage' : 'game') + (d.homeAway === 'away' ? ' at ' : ' vs ') + name + '?', ok: d.type === 'scrimmage' ? 'Start scrimmage' : 'Start game',
        body: '<p>' + esc(fmtDate(d.date)) + (d.location ? ' · ' + esc(d.location) : '') + '</p><p>' + (gk ? 'In goal: ' + esc(pTag(gk)) : 'No goalie set: their goals won’t count against anyone until you pick one.') + '</p>' +
          '<p class="note">' + esc(rulesSummary(d.rules)) + '. Scoring starts right away, and other devices see the game live.</p>' }, 'startGame');
    }
    if (!meta.opponents.some(function (o) { return o.name.toLowerCase() === name.toLowerCase(); })) meta.opponents.push({ id: uid(), name: name });
    var g = {
      id: uid(), seasonId: meta.currentSeasonId, opponent: name, date: d.date || today(), location: (d.location || '').trim(), homeAway: d.homeAway,
      type: d.type === 'scrimmage' ? 'scrimmage' : 'game', rules: d.type === 'scrimmage' ? X.scrimmageRules(d.rules) : X.copyRules(d.rules),
      quarter: 1, status: 'live', events: [], seq: 0, goalie: d.goalie || '', emo: 'even', created: Date.now(), sport: 'lacrosse',
      roster: seasonPlayers().map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last, pos: p.pos || '' }; })
    };
    games.push(g);
    var sch = d.schedId && find(meta.schedule, d.schedId);
    if (sch) { sch.gameId = g.id; if (/^tbd$/i.test(String(sch.opponent || ''))) sch.opponent = name; }
    saveMeta();
    saveGame(g);
    draft = null;
    ui.sel = null; ui.emo = 'even';
    ui.queue = []; ui.prompt = null;
    go('#game/' + g.id);
    // Every period starts with a faceoff (a draw for girls).
    queuePrompt(g, { k: girls(g) ? 'draw' : 'fo' });
    render();
  };
  function readDraft() {
    if (!draft) return;
    var els = app.querySelectorAll('[data-draft]');
    for (var i = 0; i < els.length; i++) draft[els[i].getAttribute('data-draft')] = els[i].value;
  }

  // ---------- Live scoring ----------
  // Pick a player, then what happened (or the key first, then the player). After a goal the strip asks
  // Assist? (tap the passer); after every goal and at the start of each period it asks about the faceoff
  // (girls: the draw). Their side is one key: THEIR GOAL, with the scorer's number if you know it.
  var NEEDS_PLAYER = { goal: 1, saved: 1, wide: 1, post: 1, blocked: 1, gb: 1, ct: 1, to: 1, pen: 1 };
  var KEY_NAME = { goal: 'Goal', saved: 'Shot saved', wide: 'Shot wide', post: 'Off the post', blocked: 'Shot blocked', gb: 'Ground ball', ct: 'Caused turnover', to: 'Turnover', pen: 'Penalty' };
  function lastEvent(g) { var ev = g.events || []; return ev[ev.length - 1] || null; }
  function addEvent(g, tm, p, t, v, extra) {
    g.seq = (g.seq || 0) + 1;
    var e = { s: g.seq, q: g.quarter, tm: tm, p: p || '', t: t };
    if (v !== undefined) e.v = v;
    for (var k in extra || {}) if (extra[k] !== undefined && extra[k] !== '') e[k] = extra[k];
    g.events.push(e);
    ui.lastAt = Date.now();
    return e;
  }
  function findEvent(g, s) { for (var i = g.events.length - 1; i >= 0; i--) if (g.events[i].s === s) return g.events[i]; return null; }
  function queuePrompt(g, p) { if (!ui.prompt) ui.prompt = p; else ui.queue.push(p); }
  function nextPrompt() { ui.prompt = ui.queue.shift() || null; }
  function setEmo(g, v) { ui.emo = v; g.emo = v; }

  function describe(e, g) {
    if (e.t === 'timeout') return (e.tm === 'them' ? g.opponent : meta.team.name) + ' timeout';
    if (e.tm === 'them') return g.opponent + ' goal' + (e.p ? ' · #' + e.p : '') + (e.emo === 'up' ? ' (man-up)' : e.emo === 'down' ? ' (man-down)' : '');
    var who = e.p ? gTag(g, e.p) : (e.t === 'clear' ? meta.team.name : e.t === 'fo' || e.t === 'draw' ? '' : 'Team'), d;
    switch (e.t) {
      case 'goal': d = (e.fp ? 'free-position goal' : 'goal') + (e.a ? ' (assist ' + gTag(g, e.a) + ')' : '') + (e.emo === 'up' ? ' · man-up' : e.emo === 'down' ? ' · man-down' : ''); break;
      case 'shot': d = (e.fp ? 'free-position shot ' : 'shot ') + ({ saved: 'saved', wide: 'wide', post: 'off the post', blocked: 'blocked' }[e.v] || 'missed'); break;
      case 'gb': d = 'ground ball'; break;
      case 'ct': d = 'caused turnover'; break;
      case 'to': d = 'turnover'; break;
      case 'fo': d = 'faceoff ' + (e.v === 'w' ? 'won' : 'lost'); break;
      case 'draw': d = e.v === 'w' ? 'draw control' : 'draw lost'; break;
      case 'save': d = 'save'; who = e.p ? gTag(g, e.p) : 'Goalie'; break;
      case 'pen': d = e.v === 'g' || e.v === 'y' || e.v === 'r' ? ({ g: 'green', y: 'yellow', r: 'red' }[e.v]) + ' card' + (e.w ? ': ' + e.w : '')
        : 'penalty' + (e.w ? ': ' + e.w : '') + ' (' + X.fmtMin(+e.v) + ')'; break;
      case 'clear': d = e.v === 'n' ? 'failed clear' : 'clear'; break;
      case 'goalie': d = 'in goal'; break;
      default: d = e.t;
    }
    return (who ? who + ' — ' : '') + d;
  }
  function sameEvent(a, b) { return a.tm === b.tm && a.p === b.p && a.t === b.t && a.v === b.v; }

  screens.game = function () {
    var g = gameById(route.id), c = X.computeGame(g), r = c.rules, vo = viewOnly(g), ph = phoneNow();
    var goalie = X.currentGoalie(g), gk = gp(g, goalie), ps = gameRoster(g), h = [];
    h.push('<div class="lx-game' + (ph ? ' phone' : '') + (vo ? ' vo' : '') + (ui.emo !== 'even' ? ' emo-' + ui.emo : '') + '">');
    // Top bar: score and period, timeouts, Log / Box / Undo.
    var tl = X.timeoutsLeft(g, 'us'), tt = X.timeoutsLeft(g, 'them');
    h.push('<header class="lx-top"><button class="lx-back" data-a="go" data-x="#home" aria-label="Home">‹</button>' +
      '<div class="lx-sc"><span class="tm us"><i>' + esc(meta.team.short || meta.team.name) + '</i><b class="num">' + c.score.us + '</b></span>' +
      '<button class="lx-per" data-a="sheet" data-x="period">' + X.periodLabel(g.quarter, r) + ' ▾</button>' +
      '<span class="tm them"><b class="num">' + c.score.them + '</b><i>' + esc(L.oppInitials(g.opponent)) + '</i>' + oppBadge(g.opponent, 'lx-ob') + '</span></div>' +
      '<button class="lx-tos" data-a="sheet" data-x="timeout" title="Timeouts left this half (' + esc(meta.team.short) + ' · ' + esc(L.oppInitials(g.opponent)) + '). Tap to record one."><small>TO</small> ' + (r.openEnded ? '∞' : tl + ' · ' + tt) + '</button>' +
      '<button class="btn sm" data-a="sheet" data-x="log">Log</button><button class="btn sm" data-a="sheet" data-x="box">Box</button>' +
      (vo ? '' : '<button class="btn sm" data-a="undo"' + (g.events.length ? '' : ' disabled') + '>Undo</button>') + '</header>');
    if (vo) {
      var sc = scorerOf(g);
      h.push('<div class="lx-vo">' + (viewer ? 'View only: this account can’t score games.' : 'View only: <b>' + esc((sc && sc.name) || 'another device') + '</b> is scoring this game.') +
        (viewer ? '' : ' <button class="btn sm" data-a="takeOver">' + (ui.confirmArm === 'take' ? 'Tap again to take over' : 'Take over scoring') + '</button>') + '</div>');
    }
    h.push('<div class="lx-body">');
    // Our players: every player on the roster, in jersey order.
    h.push('<section class="lx-players" aria-label="' + esc(meta.team.name) + ' players"><div class="lx-ph"><b>' + esc(meta.team.name) + '</b><span>' +
      (gk ? 'In goal: <button class="lx-gk" data-a="sheet" data-x="goalie">' + esc(pTag(gk)) + ' ▾</button>' : '<button class="lx-gk none" data-a="sheet" data-x="goalie">Set goalie ▾</button>') + '</span></div><div class="lx-grid">');
    var foMan = ui.prompt && ui.prompt.k === 'fo' ? (ui.foMan || '') : '';
    ps.forEach(function (p) {
      var l = c.lines[p.id], cls = (ui.sel === p.id ? ' sel' : '') + (p.id === goalie ? ' gk' : '') + (foMan === p.id ? ' fo' : '') +
        (ui.prompt && ui.prompt.k === 'ast' && ui.prompt.by === p.id ? ' dim' : '');
      var bits = l ? [l.g ? l.g + 'G' : '', l.a ? l.a + 'A' : '', l.gb ? l.gb + 'GB' : '', l.sv ? l.sv + 'SV' : ''].filter(Boolean).join(' ') : '';
      h.push('<button class="lx-p' + cls + '" data-a="pick" data-x="' + p.id + '"><b class="num">' + esc(jerseyOf(p)) + '</b><span>' + esc(shortName(p)) + '</span>' +
        '<small>' + (p.id === goalie ? '<em>G</em> ' : p.pos ? esc(p.pos) + ' ' : '') + esc(bits) + '</small></button>');
    });
    if (!ps.length) h.push('<p class="note">No players on this game’s roster.</p>');
    h.push('</div></section>');
    // The pad.
    h.push('<section class="lx-pad" data-pad>' + promptStrip(g, c) + padKeys(g, c) + '</section></div>');
    // Last play, with Undo for a few seconds.
    var le = lastEvent(g), fresh = le && Date.now() - (ui.lastAt || 0) < 6000;
    if (le) {
      var rep = 1; for (var i = g.events.length - 2; i >= 0 && sameEvent(g.events[i], le); i--) rep++;
      h.push('<footer class="lx-last' + (fresh ? ' fresh' : '') + '"><span class="q">' + X.periodLabel(le.q, r) + '</span><span class="d">' + esc(describe(le, g)) + (rep > 1 ? ' (' + rep + ')' : '') + '</span>' +
        (fresh && !vo ? '<button class="btn sm" data-a="undo">Undo</button>' : '') + '</footer>');
    } else h.push('<footer class="lx-last"><span class="d">Tap a player, then what happened. Their goals: THEIR GOAL.</span></footer>');
    h.push('</div>');
    return h.join('');
  };
  // Everyone on the game's roster, plus anyone added to the team roster since the game started.
  function gameRoster(g) {
    var seen = {}, out = [];
    (g.roster || []).forEach(function (p) { seen[p.id] = true; out.push(player(p.id) || p); });
    seasonPlayers().forEach(function (p) { if (!seen[p.id]) out.push(p); });
    return out.sort(R.byJersey);
  }
  function key(a, x, big, small, cls, extra) {
    var on = ui.armed && ui.armed === x && a === 'act';
    return '<button class="lk' + (cls ? ' ' + cls : '') + (on ? ' armed' : '') + '" data-a="' + a + '" data-x="' + x + '"' + (extra || '') + '><b>' + big + '</b>' + (small ? '<small>' + small + '</small>' : '') + '</button>';
  }
  function padKeys(g, c) {
    var gl = girls(g), k = [];
    k.push('<div class="lx-keys">');
    // Four keys a row: shots, loose balls, possession and penalties, then the goalie and team plays, then their goal and the man-up switch.
    k.push(key('act', 'goal', 'GOAL', '', 'goal w2') + key('act', 'saved', 'SAVED', 'shot on goal', 'shot') + key('act', 'wide', 'WIDE', 'shot missed', 'shot'));
    k.push(key('act', 'post', 'POST', 'pipe', 'shot') + key('act', 'blocked', 'BLOCKED', 'shot', 'shot') + key('act', 'gb', 'GB', 'ground ball') + key('act', 'ct', 'CT', 'caused TO'));
    if (gl) k.push(key('act', 'to', 'TO', 'turnover', 'bad') + key('draw', 'w', 'DRAW ✓', 'we got it', 'fo') + key('draw', 'l', 'DRAW ✗', 'they got it', 'fo bad') + key('act', 'pen', 'CARD', 'green · yellow · red', 'bad'));
    else k.push(key('act', 'to', 'TO', 'turnover', 'bad') + key('fo', 'w', 'FO WON', 'faceoff', 'fo') + key('fo', 'l', 'FO LOST', 'faceoff', 'fo bad') + key('act', 'pen', 'PEN', 'penalty', 'bad'));
    k.push(key('save', '', 'SAVE', 'our goalie', 'gk') + key('clear', 'y', 'CLEAR ✓', '', 'tm') + key('clear', 'n', 'CLEAR ✗', 'failed', 'tm bad') +
      (gl ? key('fpToggle', '', 'FREE POS', ui.fp ? 'next shot: on' : 'next shot', 'tm' + (ui.fp ? ' on' : '')) : key('sheet', 'timeout', 'TIMEOUT', '', 'tm')));
    k.push(key('theirGoal', '', 'THEIR GOAL', esc(g.opponent), 'them w2') +
      '<div class="lx-emo w2" role="group" aria-label="Man-up / man-down">' + [['down', 'Man-down'], ['even', 'Even'], ['up', 'Man-up']].map(function (o) {
        return '<button class="' + (ui.emo === o[0] ? 'on ' + o[0] : '') + '" data-a="emo" data-x="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>');
    k.push('</div>');
    return k.join('');
  }
  function promptStrip(g, c) {
    var p = ui.prompt, s = [];
    if (p && p.k === 'ast') {
      var ge = findEvent(g, p.e);
      s.push('<span class="lq-t">Assist on <b>' + esc(gTag(g, p.by)) + '</b>’s goal? Tap the passer.</span><button class="btn sm" data-a="noAssist">No assist</button>');
    } else if (p && (p.k === 'fo' || p.k === 'draw')) {
      var fm = ui.foMan && gp(g, ui.foMan);
      if (p.k === 'fo') s.push('<span class="lq-t">Faceoff' + (fm ? ': <b>' + esc(pTag(fm)) + '</b>' : ': tap who took it') + '</span>' +
        '<button class="btn sm pri" data-a="fo" data-x="w">Won</button><button class="btn sm" data-a="fo" data-x="l">Lost</button><button class="btn sm ghost" data-a="skipPrompt">Skip</button>');
      else s.push('<span class="lq-t">Draw' + (fm ? ': <b>' + esc(pTag(fm)) + '</b>' : ': tap who got it') + '</span>' +
        '<button class="btn sm pri" data-a="draw" data-x="w">Ours</button><button class="btn sm" data-a="draw" data-x="l">Theirs</button><button class="btn sm ghost" data-a="skipPrompt">Skip</button>');
    } else if (p && p.k === 'num') {
      var nums = {}; Object.keys(c.opp).forEach(function (n) { if (n) nums[n] = true; }); (g.oppNums || []).forEach(function (n) { nums[n] = true; });
      var list = Object.keys(nums).sort(function (a, b) { return +a - +b; }).slice(0, 8);
      s.push('<span class="lq-t">Their goal: number? <b class="num lq-kp">' + (ui.kp ? '#' + esc(ui.kp) : '') + '</b></span>' +
        list.map(function (n) { return '<button class="btn sm" data-a="oppNum" data-x="' + n + '">#' + esc(n) + '</button>'; }).join('') +
        '<button class="btn sm" data-a="sheet" data-x="kp">Type #</button><button class="btn sm ghost" data-a="skipPrompt">Skip</button>');
    } else if (ui.armed) {
      s.push('<span class="lq-t">Select a player for <b>' + esc(KEY_NAME[ui.armed] || ui.armed) + '</b></span><button class="btn sm" data-a="teamPlay">Team</button><button class="btn sm ghost" data-a="cancelArm">Cancel</button>');
    } else if (ui.msg) {
      s.push('<span class="lq-t">' + esc(ui.msg) + '</span>');
    } else if (ui.sel) {
      s.push('<span class="lq-t"><b>' + esc(gTag(g, ui.sel)) + '</b> selected</span><button class="btn sm ghost" data-a="pick" data-x="' + ui.sel + '">Clear</button>');
    } else s.push('<span class="lq-t note">Tap a player, then a key — or a key, then a player.</span>');
    return '<div class="lx-q' + (p ? ' ask' : ui.armed ? ' armed' : '') + '">' + s.join('') + '</div>';
  }

  actions.pick = function (id) {
    var g = gameById(route.id); if (!g || viewOnly(g)) return;
    var p = ui.prompt;
    if (p && p.k === 'ast') {
      if (id === p.by) { padMsg('That’s the scorer: tap the passer, or No assist.'); return render(); }
      var e = findEvent(g, p.e); if (e) e.a = id;
      saveGame(g); nextPrompt(); padMsg('Assist: ' + gTag(g, id)); return render();
    }
    if (p && (p.k === 'fo' || p.k === 'draw')) { ui.foMan = ui.foMan === id ? null : id; return render(); }
    if (ui.armed) { var k = ui.armed; ui.armed = null; record(g, k, id); return render(); }
    ui.sel = ui.sel === id ? null : id;
    render();
  };
  actions.act = function (k) {
    var g = gameById(route.id); if (!g) return;
    if (ui.prompt && ui.prompt.k !== 'num') nextPromptAll();
    if (!ui.sel) {
      if (ui.armed === k) { ui.armed = null; return render(); }
      ui.armed = k; return render();
    }
    record(g, k, ui.sel);
    render();
  };
  function nextPromptAll() { ui.prompt = null; ui.queue = []; }
  actions.cancelArm = function () { ui.armed = null; render(); };
  actions.teamPlay = function () {
    var g = gameById(route.id), k = ui.armed; ui.armed = null;
    if (k === 'pen') { padMsg('Pick the player who got the penalty.'); return render(); }
    record(g, k, ''); render();
  };
  // Records key k for player id ('' = the team).
  function record(g, k, id) {
    var keepSel = false;
    if (k === 'pen') { ui.sel = null; ui.sheet = { k: 'pen', p: id }; return; }
    if (k === 'goal') {
      var e = addEvent(g, 'us', id, 'goal', undefined, { emo: ui.emo !== 'even' ? ui.emo : '', fp: girls(g) && ui.fp ? 1 : '' });
      if (ui.emo === 'up') setEmo(g, 'even');   // the man-up goal ends a releasable penalty
      ui.fp = false;
      if (id) queuePrompt(g, { k: 'ast', e: e.s, by: id });
      queuePrompt(g, { k: girls(g) ? 'draw' : 'fo' });
    } else if (k === 'saved' || k === 'wide' || k === 'post' || k === 'blocked') {
      addEvent(g, 'us', id, 'shot', k, { fp: girls(g) && ui.fp ? 1 : '' }); ui.fp = false;
    } else {
      addEvent(g, 'us', id, k);
      keepSel = k === 'gb' || k === 'ct';   // they have the ball: often the next play is theirs too
    }
    if (!keepSel) ui.sel = null;
    saveGame(g);
  }
  actions.noAssist = function () { nextPrompt(); render(); };
  actions.skipPrompt = function () { ui.kp = ''; nextPrompt(); render(); };
  actions.fo = function (v) {
    var g = gameById(route.id), who = ui.foMan || (ui.prompt && ui.prompt.k === 'fo' ? '' : ui.sel) || '';
    if (ui.prompt && ui.prompt.k !== 'fo') nextPromptAll();
    addEvent(g, 'us', who, 'fo', v);
    if (who) ui.foMan = who;
    if (ui.prompt && ui.prompt.k === 'fo') nextPrompt();
    ui.sel = null;
    saveGame(g); render();
  };
  actions.draw = function (v) {
    var g = gameById(route.id), who = v === 'w' ? (ui.foMan || ui.sel || '') : '';
    if (ui.prompt && ui.prompt.k !== 'draw') nextPromptAll();
    addEvent(g, 'us', who, 'draw', v);
    if (ui.prompt && ui.prompt.k === 'draw') nextPrompt();
    ui.foMan = null; ui.sel = null;
    saveGame(g); render();
  };
  actions.save = function () {
    var g = gameById(route.id), gk = X.currentGoalie(g);
    nextPromptAll();
    var who = ui.sel || gk;
    if (!who) { ui.sheet = { k: 'goalie', then: 'save' }; padMsg('Who’s in goal?'); return render(); }
    addEvent(g, 'us', who, 'save'); ui.sel = null;
    saveGame(g); render();
  };
  actions.clear = function (v) { var g = gameById(route.id); nextPromptAll(); addEvent(g, 'us', '', 'clear', v); saveGame(g); render(); };
  actions.fpToggle = function () { ui.fp = !ui.fp; render(); };
  actions.emo = function (v) { var g = gameById(route.id); setEmo(g, v); saveGame(g); render(); };
  actions.theirGoal = function () {
    var g = gameById(route.id);
    nextPromptAll(); ui.armed = null; ui.sel = null;
    // Their man-up goal: we were a player down.
    var e = addEvent(g, 'them', '', 'goal', undefined, { emo: ui.emo === 'down' ? 'up' : ui.emo === 'up' ? 'down' : '' });
    if (ui.emo === 'down') setEmo(g, 'even');
    ui.kp = '';
    queuePrompt(g, { k: 'num', e: e.s });
    queuePrompt(g, { k: girls(g) ? 'draw' : 'fo' });
    saveGame(g); render();
  };
  actions.oppNum = function (n) {
    var g = gameById(route.id), p = ui.prompt;
    if (!p || p.k !== 'num') return;
    var e = findEvent(g, p.e); if (e) e.p = String(n);
    g.oppNums = g.oppNums || []; if (g.oppNums.indexOf(String(n)) < 0) g.oppNums.push(String(n));
    ui.kp = ''; ui.sheet = null;
    saveGame(g); nextPrompt(); render();
  };
  actions.undo = function () {
    var g = gameById(route.id); if (!g || !g.events.length) return;
    var e = g.events.pop();
    nextPromptAll(); ui.armed = null;
    if (e.t === 'goal' && e.tm === 'us' && e.emo === 'up' && ui.emo === 'even') setEmo(g, 'up');
    if (e.t === 'goal' && e.tm === 'them' && e.emo === 'up' && ui.emo === 'even') setEmo(g, 'down');
    ui.lastAt = 0;
    saveGame(g);
    padMsg('Undone: ' + describe(e, g));
    render();
  };
  actions.takeOver = function () {
    var g = gameById(route.id); if (!g || viewer) return;
    if (ui.confirmArm !== 'take') { ui.confirmArm = 'take'; return render(); }
    ui.confirmArm = null;
    g.scorer = { device: DEVICE_ID, name: deviceName(), at: Date.now() };
    g.updated = Date.now(); g.synced = true;
    DB.saveGame(g, function () {}); if (syncing) Cloud.pushGame(g);
    toast('This device is scoring now.'); render();
  };

  // ---------- Sheets on the live screen: period, timeout, goalie, penalty, their number, play log, box score ----------
  actions.sheet = function (k) {
    var g = gameById(route.id);
    if (g && viewOnly(g) && ['log', 'box'].indexOf(k) < 0) return;
    ui.sheet = { k: k }; if (k === 'kp') ui.kp = ''; render();
  };
  actions.closeSheet = function () { ui.sheet = null; render(); };
  function sheet(title, body, foot, cls) {
    return '<div class="scrim" data-a="closeSheet" data-self="1"><div class="sheet' + (cls ? ' ' + cls : '') + '" role="dialog" aria-labelledby="sh-t"><div class="sheet-hd"><h3 id="sh-t">' + title + '</h3>' +
      '<button class="btn sm" data-a="closeSheet">Close</button></div><div class="sheet-bd">' + body + '</div>' + (foot ? '<div class="sheet-ft">' + foot + '</div>' : '') + '</div></div>';
  }
  var PEN_TECH = ['Push', 'Holding', 'Interference', 'Offsides', 'Illegal procedure', 'Warding', 'Crease', 'Stalling', 'Delay of game', 'Illegal screen'];
  var PEN_PERS = ['Slashing', 'Tripping', 'Cross-check', 'Illegal body check', 'Unnecessary roughness', 'Unsportsmanlike', 'Illegal stick', 'Illegal gloves'];
  var CARD_FOULS = ['Dangerous check', 'Dangerous shot', 'Obstruction', 'Charge', 'Misconduct', 'Delay of game'];
  function sheetHtml() {
    var g = route.name === 'game' && gameById(route.id), s = ui.sheet, b = [];
    if (route.name === 'report' && s.k === 'log') g = gameById(route.id);
    if (!g) return '';
    var c = X.computeGame(g), r = c.rules;
    if (s.k === 'period') {
      var q = g.quarter, n = r.periods, last = q >= n, tied = c.score.us === c.score.them;
      if (r.openEnded) b.push('<button class="btn pri big" data-a="nextPeriod">End ' + X.periodLabel(q, r) + ' · start ' + X.periodLabel(q + 1, r) + '</button>');
      else if (!last) b.push('<button class="btn pri big" data-a="nextPeriod">' + (q === n / 2 ? 'Halftime · start ' : 'End ' + X.periodLabel(q, r) + ' · start ') + X.periodLabel(q + 1, r) + '</button>');
      else if (tied) b.push('<button class="btn pri big" data-a="nextPeriod">Tied: start ' + X.periodLabel(q + 1, r) + '</button>');
      b.push('<button class="btn big' + (last && !tied ? ' pri' : '') + '" data-a="endGame">End game</button>');
      if (q > 1) b.push('<button class="btn" data-a="prevPeriod">Back to ' + X.periodLabel(q - 1, r) + ' (to fix a mistake)</button>');
      return sheet(X.periodLabel(q, r) + ' · ' + c.score.us + '–' + c.score.them, '<div class="lx-sheet-btns">' + b.join('') + '</div><p class="note">' + esc(rulesSummary(r)) + '</p>', '', 'sm');
    }
    if (s.k === 'timeout') {
      var tu = X.timeoutsLeft(g, 'us'), tt = X.timeoutsLeft(g, 'them'), inf = r.openEnded;
      return sheet('Timeout', '<div class="lx-sheet-btns"><button class="btn pri big" data-a="timeout" data-x="us"' + (!inf && !tu ? ' disabled' : '') + '>' + esc(meta.team.name) + (inf ? '' : ' · ' + tu + ' left') + '</button>' +
        '<button class="btn big" data-a="timeout" data-x="them"' + (!inf && !tt ? ' disabled' : '') + '>' + esc(g.opponent) + (inf ? '' : ' · ' + tt + ' left') + '</button></div>', '', 'sm');
    }
    if (s.k === 'goalie') {
      var gk = X.currentGoalie(g), list = gameRoster(g);
      list = list.filter(function (p) { return p.pos === 'G'; }).concat(list.filter(function (p) { return p.pos !== 'G'; }));
      return sheet('Who’s in goal?', '<div class="lx-pick">' + list.map(function (p) {
        return '<button class="lx-p' + (p.id === gk ? ' sel' : '') + '" data-a="setGoalie" data-x="' + p.id + '"><b class="num">' + esc(jerseyOf(p)) + '</b><span>' + esc(shortName(p)) + '</span><small>' + (p.pos === 'G' ? 'G' : esc(p.pos || '')) + '</small></button>';
      }).join('') + '</div><p class="note">Their goals from here on count against this goalie.</p>');
    }
    if (s.k === 'pen') {
      var who = gTag(g, s.p);
      if (girls(g)) return sheet('Card · ' + esc(who), '<div class="lx-sheet-btns lx-cards">' +
        '<button class="btn big card-g" data-a="pen" data-x="g">Green card</button><button class="btn big card-y" data-a="pen" data-x="y">Yellow card</button><button class="btn big card-r" data-a="pen" data-x="r">Red card</button></div>' +
        '<p class="rules-hd">What for (optional, tap before the card)</p><div class="lx-chips">' + CARD_FOULS.map(function (w) { return '<button class="btn sm' + (ui.penWhat === w ? ' pri' : '') + '" data-a="penWhat" data-x="' + esc(w) + '">' + esc(w) + '</button>'; }).join('') + '</div>' +
        '<p class="note">A yellow or red card sets man-down.</p>', '', 'sm');
      var mins = [[1, '1:00'], [2, '2:00'], [3, '3:00']];
      return sheet('Penalty · ' + esc(who), '<p class="rules-hd"><b>Technical</b> · 30 seconds</p><div class="lx-chips">' +
        PEN_TECH.map(function (w) { return '<button class="btn sm" data-a="pen" data-x="t|' + esc(w) + '">' + esc(w) + '</button>'; }).join('') + '<button class="btn sm ghost" data-a="pen" data-x="t|">Other</button></div>' +
        '<p class="rules-hd"><b>Personal</b> · time: ' + mins.map(function (m) { return '<button class="btn sm' + ((ui.penMin || 1) === m[0] ? ' pri' : '') + '" data-a="penMin" data-x="' + m[0] + '">' + m[1] + '</button>'; }).join(' ') + '</p><div class="lx-chips">' +
        PEN_PERS.map(function (w) { return '<button class="btn sm" data-a="pen" data-x="p|' + esc(w) + '">' + esc(w) + '</button>'; }).join('') + '<button class="btn sm ghost" data-a="pen" data-x="p|">Other</button></div>' +
        '<p class="note">Recording a penalty sets man-down (change it with the Man-down / Even / Man-up switch).</p>');
    }
    if (s.k === 'kp') {
      var d = '';
      for (var i = 1; i <= 9; i++) d += '<button class="btn big" data-a="kp" data-x="' + i + '">' + i + '</button>';
      d += '<button class="btn big" data-a="kp" data-x="back">⌫</button><button class="btn big" data-a="kp" data-x="0">0</button><button class="btn big pri" data-a="kp" data-x="ok">OK</button>';
      return sheet('Their scorer: #' + esc(ui.kp || ''), '<div class="lx-kp">' + d + '</div>', '', 'sm');
    }
    if (s.k === 'log') return sheet('Play log · ' + c.score.us + '–' + c.score.them, logHtml(g, c));
    if (s.k === 'box') return sheet('Box score · ' + esc(meta.team.name) + ' ' + c.score.us + ', ' + esc(g.opponent) + ' ' + c.score.them, gameStatsHtml(g, c, { live: true }), '', 'wide');
    return '';
  }
  actions.timeout = function (tm) { var g = gameById(route.id); addEvent(g, tm, '', 'timeout'); ui.sheet = null; saveGame(g); render(); };
  actions.setGoalie = function (id) {
    var g = gameById(route.id), then = ui.sheet && ui.sheet.then;
    if (id !== X.currentGoalie(g)) { if (!g.events.length) g.goalie = id; else addEvent(g, 'us', id, 'goalie'); }
    ui.sheet = null;
    if (then === 'save') addEvent(g, 'us', id, 'save');
    saveGame(g); render();
  };
  actions.penMin = function (m) { ui.penMin = +m; render(); };
  actions.penWhat = function (w) { ui.penWhat = ui.penWhat === w ? null : w; render(); };
  actions.pen = function (x) {
    var g = gameById(route.id), s = ui.sheet; if (!g || !s) return;
    if (girls(g)) addEvent(g, 'us', s.p, 'pen', x, { w: ui.penWhat || '' });
    else { var kind = x.split('|')[0], what = x.slice(2); addEvent(g, 'us', s.p, 'pen', kind === 't' ? 0.5 : (ui.penMin || 1), { w: what, k: kind }); }
    if (!(girls(g) && x === 'g')) setEmo(g, 'down');
    ui.sheet = null; ui.penWhat = null; ui.penMin = null;
    saveGame(g); render();
  };
  actions.kp = function (k) {
    if (k === 'back') ui.kp = (ui.kp || '').slice(0, -1);
    else if (k === 'ok') { if (ui.kp) return actions.oppNum(ui.kp); ui.sheet = null; }
    else if ((ui.kp || '').length < 2) ui.kp = (ui.kp || '') + k;
    render();
  };
  actions.nextPeriod = function () {
    var g = gameById(route.id); g.quarter++;
    ui.sheet = null; nextPromptAll(); ui.armed = null;
    queuePrompt(g, { k: girls(g) ? 'draw' : 'fo' });
    saveGame(g); render();
  };
  actions.prevPeriod = function () { var g = gameById(route.id); if (g.quarter > 1) g.quarter--; ui.sheet = null; saveGame(g); render(); };
  actions.endGame = function () {
    var g = gameById(route.id), c = X.computeGame(g), r = c.rules;
    if (!confirmed) {
      ui.sheet = null;
      var early = !r.openEnded && g.quarter < r.periods, tied = c.score.us === c.score.them;
      return ask({ title: 'End the game?', ok: 'End game', body: '<p><b>' + esc(meta.team.name) + ' ' + c.score.us + ', ' + esc(g.opponent) + ' ' + c.score.them + '</b> · ' + X.periodLabel(g.quarter, r) + '</p>' +
        (early ? '<p>It’s only ' + X.periodLabel(g.quarter, r) + ' (' + r.periods + ' periods in a game).</p>' : '') + (tied && g.type !== 'scrimmage' ? '<p>The score is tied.</p>' : '') +
        '<p class="note">You can reopen it for an hour if something needs fixing.</p>' }, 'endGame');
    }
    g.status = 'final'; g.ended = Date.now(); g.scorer = null; delete g.emo;
    saveGame(g);
    go('#report/' + g.id);
  };

  // Play log: newest first, each with Remove (two taps) while the game can be changed.
  function logHtml(g, c) {
    var canEdit = g.status === 'live' && !viewOnly(g);
    var run = { us: 0, them: 0 }, rows = [];
    g.events.forEach(function (e) {
      if (e.t === 'goal') run[e.tm === 'them' ? 'them' : 'us']++;
      rows.push('<li class="' + (e.tm === 'them' ? 'them' : '') + (e.t === 'goal' ? ' gl' : '') + '"><span class="q">' + X.periodLabel(e.q, c.rules) + '</span><span class="d">' + esc(describe(e, g)) + '</span>' +
        '<span class="sc num">' + (e.t === 'goal' ? run.us + '–' + run.them : '') + '</span>' +
        (canEdit ? '<button class="btn sm danger' + (ui.tt === 'ev' + e.s ? ' armed' : '') + '" data-a="rmEvent" data-x="' + e.s + '">' + (ui.tt === 'ev' + e.s ? 'Confirm' : 'Remove') + '</button>' : '') + '</li>');
    });
    return rows.length ? '<ul class="lx-log">' + rows.reverse().join('') + '</ul>' : '<p class="note">No plays yet.</p>';
  }
  actions.rmEvent = function (s) {
    var g = gameById(route.id);
    if (ui.tt !== 'ev' + s) { ui.tt = 'ev' + s; return render(); }
    g.events = g.events.filter(function (e) { return String(e.s) !== String(s); });
    ui.tt = null; saveGame(g); render();
  };

  // ---------- Game report (also the live Box sheet, the saved file and print) ----------
  function nameFor(p, mode) {
    if (!p) return 'Player';
    mode = mode || meta.settings.names || 'first';
    if (mode === 'jersey') return p.num ? '#' + p.num : initialsOf(p);
    return (p.num ? '#' + p.num + ' ' : '') + (mode === 'full' ? fullName(p) : shortName(p));
  }
  function td(v, cls) { return '<td' + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</td>'; }
  function th(v, title, cls) { return '<th' + (title ? ' title="' + esc(title) + '"' : '') + (cls ? ' class="' + cls + '"' : '') + '>' + v + '</th>'; }
  function z(n) { return n ? n : '<span class="z">0</span>'; }
  function gameStatsHtml(g, c, opts) {
    opts = opts || {};
    var r = c.rules, gl = X.isGirls(r), h = [], us = esc(meta.team.name), them = esc(g.opponent), nq = c.byQ.us.length;
    // Line score
    h.push('<div class="lr-sec"><h3>Score by ' + (r.periods === 2 && !r.openEnded ? 'half' : 'quarter') + '</h3><table class="st lr-line"><thead><tr><th class="l"></th>');
    for (var q = 1; q <= nq; q++) h.push(th(X.periodLabel(q, r)));
    h.push(th('T') + '</tr></thead><tbody>');
    [['us', us], ['them', them]].forEach(function (x) {
      h.push('<tr><td class="l nm b">' + x[1] + '</td>' + c.byQ[x[0]].map(function (n) { return td(n); }).join('') + td(c.score[x[0]], 'b') + '</tr>');
    });
    h.push('</tbody></table></div>');
    // Team numbers
    var t = c.team, rows = [
      ['Shots', t.sh], ['Shots on goal', t.sog + (t.sh ? ' <small>(' + X.fmtPct(t.sog, t.sh) + ')</small>' : '')], ['Shooting', X.fmtPct(t.g, t.sh)],
      gl ? ['Draw controls', c.draws.w + '–' + c.draws.l + ((c.draws.w + c.draws.l) ? ' <small>(' + X.fmtPct(c.draws.w, c.draws.w + c.draws.l) + ')</small>' : '')]
        : ['Faceoffs', c.fo.w + '–' + c.fo.l + ((c.fo.w + c.fo.l) ? ' <small>(' + X.fmtPct(c.fo.w, c.fo.w + c.fo.l) + ')</small>' : '')],
      ['Ground balls', t.gb], ['Caused turnovers', t.ct], ['Turnovers', t.to],
      ['Clears', c.clears.y + '/' + (c.clears.y + c.clears.n) + ((c.clears.y + c.clears.n) ? ' <small>(' + X.fmtPct(c.clears.y, c.clears.y + c.clears.n) + ')</small>' : '')],
      ['Saves', t.sv + ' of ' + c.oppSog + ' <small>(' + X.fmtSv(t.sv, c.score.them) + ')</small>'],
      gl ? ['Cards', [t.gc ? t.gc + ' green' : '', t.yc ? t.yc + ' yellow' : '', t.rc ? t.rc + ' red' : ''].filter(Boolean).join(', ') || '0']
        : ['Penalties', t.pen + (t.pen ? ' · ' + X.fmtMin(t.pim) : '')],
      ['Man-up goals', c.emo.upG + ' <small>· allowed man-down: ' + c.emo.downG + '</small>']
    ];
    if (gl) rows.splice(3, 0, ['Free positions', t.fpg + '/' + t.fpa]);
    h.push('<div class="lr-sec"><h3>' + us + ' team</h3><div class="lr-kv">' + rows.map(function (x) { return '<div><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('') + '</div></div>');
    // Box score: everyone with a play, most points first.
    var ids = Object.keys(c.lines).filter(function (id) { var l = c.lines[id]; return l.g || l.a || l.sh || l.gb || l.ct || l.to || l.fow || l.fol || l.dc || l.pen || l.sv || l.ga; });
    ids.sort(function (a, b) { var la = c.lines[a], lb = c.lines[b]; return X.pts(lb) - X.pts(la) || lb.g - la.g || R.byJersey(gp(g, a) || {}, gp(g, b) || {}); });
    h.push('<div class="lr-sec"><h3>' + us + ' box score</h3>');
    if (!ids.length) h.push('<p class="note">No player stats yet.</p>');
    else {
      h.push('<div class="tw"><table class="st lr-box"><thead><tr>' + th('Player', '', 'l') + th('G', 'Goals') + th('A', 'Assists') + th('PTS', 'Points: goals + assists') + th('SH', 'Shots (goals included)') +
        th('SOG', 'Shots on goal: goals + saved') + th('GB', 'Ground balls') + th('CT', 'Caused turnovers') + th('TO', 'Turnovers') +
        (gl ? th('DC', 'Draw controls') + th('FP', 'Free positions: scored / taken') : th('FO', 'Faceoffs won–lost')) + (gl ? th('Cards') : th('PIM', 'Penalty minutes')) + th('IMP', 'Impact: a one-number summary (see Stats)') + '</tr></thead><tbody>');
      var tot = X.emptyLine();
      ids.forEach(function (id) {
        var l = c.lines[id], p = gp(g, id); tot = X.addLines(tot, l);
        h.push('<tr' + (opts.file ? '' : ' class="tap" data-a="go" data-x="#player/' + id + '"') + '><td class="l nm">' + esc(nameFor(p, opts.names)) + '</td>' + td(z(l.g), l.g ? 'b' : '') + td(z(l.a)) + td(z(X.pts(l)), 'b') + td(z(l.sh)) + td(z(l.sog)) +
          td(z(l.gb)) + td(z(l.ct)) + td(z(l.to)) + (gl ? td(z(l.dc)) + td(l.fpa ? l.fpg + '/' + l.fpa : '<span class="z">–</span>') : td(l.fow + l.fol ? l.fow + '–' + l.fol : '<span class="z">–</span>')) +
          (gl ? td(cardsOf(l) || '<span class="z">–</span>') : td(l.pim ? X.fmtMin(l.pim) : '<span class="z">–</span>')) + td(X.impact(l).toFixed(1)) + '</tr>');
      });
      h.push('<tr class="tot"><td class="l">Team</td>' + td(t.g) + td(t.a) + td(t.g + t.a) + td(t.sh) + td(t.sog) + td(t.gb) + td(t.ct) + td(t.to) +
        (gl ? td(t.dc) + td(t.fpa ? t.fpg + '/' + t.fpa : '–') : td(t.fow + '–' + t.fol)) + (gl ? td(cardsOf(t) || '–') : td(X.fmtMin(t.pim))) + td('') + '</tr></tbody></table></div>');
    }
    h.push('</div>');
    // Goalies
    var gks = Object.keys(c.goalies);
    if (gks.length) {
      h.push('<div class="lr-sec"><h3>Goalies</h3><table class="st"><thead><tr>' + th('Goalie', '', 'l') + th(r.periods === 2 ? 'HALVES' : 'QTRS', 'Periods in goal') + th('SV', 'Saves') + th('GA', 'Goals against') + th('SOG', 'Their shots on goal faced: saves + goals against') + th('SV%', 'Save percentage: saves ÷ shots on goal') + '</tr></thead><tbody>' +
        gks.map(function (id) { var x = c.goalies[id]; return '<tr><td class="l nm">' + esc(nameFor(gp(g, id), opts.names)) + '</td>' + td(x.gq) + td(x.sv) + td(x.ga) + td(x.sv + x.ga) + td(X.fmtSv(x.sv, x.ga), 'b') + '</tr>'; }).join('') + '</tbody></table></div>');
    }
    // Their goals by number
    var nums = Object.keys(c.opp).sort(function (a, b) { return (a === '') - (b === '') || c.opp[b].g - c.opp[a].g || +a - +b; });
    h.push('<div class="lr-sec"><h3>' + them + ' goals</h3>' + (nums.length ? '<table class="st"><thead><tr>' + th('Player', '', 'l') + th('G') + th('When', '', 'l') + '</tr></thead><tbody>' +
      nums.map(function (n) { return '<tr><td class="l nm">' + (n ? '#' + esc(n) : 'Number not recorded') + '</td>' + td(c.opp[n].g, 'b') + '<td class="l">' + c.opp[n].q.map(function (q) { return X.periodLabel(q, r); }).join(', ') + '</td></tr>'; }).join('') +
      '</tbody></table>' : '<p class="note">No goals.</p>') + '</div>');
    // Scoring order
    if (c.flow.length) {
      h.push('<div class="lr-sec"><h3>Scoring order</h3><ol class="lr-flow">' + c.flow.map(function (f) {
        var d = f.tm === 'us' ? '<b>' + us + '</b> · ' + esc(f.p ? nameFor(gp(g, f.p), opts.names) : 'Team') + (f.a ? ' <small>(' + esc(nameFor(gp(g, f.a), opts.names)) + ')</small>' : '')
          : them + (f.p ? ' · #' + esc(f.p) : '');
        return '<li class="' + f.tm + '"><span class="q">' + X.periodLabel(f.q, r) + '</span><span class="d">' + d + (f.emo === 'up' ? ' <em>EMO</em>' : '') + '</span><span class="sc num">' + f.us + '–' + f.them + '</span></li>';
      }).join('') + '</ol>' + (c.lead.changes || c.lead.ties ? '<p class="note">' + plural(c.lead.changes, 'lead change') + ' · tied ' + plural(c.lead.ties, 'time') +
        (c.lead.us ? ' · biggest ' + us + ' lead ' + c.lead.us : '') + (c.lead.them ? ' · biggest ' + them + ' lead ' + c.lead.them : '') + '</p>' : '') + '</div>');
    }
    return '<div class="lr">' + h.join('') + '</div>';
  }
  function cardsOf(l) { return [l.gc ? l.gc + 'G' : '', l.yc ? l.yc + 'Y' : '', l.rc ? l.rc + 'R' : ''].filter(Boolean).join(' '); }

  function reportHead(g, c, forFile) {
    var r = c.rules, res = resultOf(g), live = g.status !== 'final';
    var logo = forFile ? L.logoData(LOGO) : LOGO, ol = L.oppLogo(g.opponent), olog = ol ? (forFile ? L.logoData(ol) : ol) : '';
    return '<div class="lr-hero"><div class="side us"><span class="lg"><img src="' + (logo || LOGO) + '" alt=""></span><b>' + esc(meta.team.name) + '</b><span class="n num">' + c.score.us + '</span></div>' +
      '<div class="mid">' + (live ? '<span class="live">LIVE · ' + X.periodLabel(g.quarter, r) + '</span>' : '<span class="res ' + res.cls + '">' + (res.wl === 'S' ? 'Scrimmage' : { W: 'Win', L: 'Loss', T: 'Tie' }[res.wl]) + '</span>') +
      (!live && g.quarter > r.periods && !r.openEnded ? '<small>' + X.periodLabel(g.quarter, r) + '</small>' : '') + '</div>' +
      '<div class="side them"><span class="n num">' + c.score.them + '</span><b>' + esc(g.opponent) + '</b><span class="lg">' + (olog ? '<img src="' + olog + '" alt="">' : '<i>' + esc(L.oppInitials(g.opponent)) + '</i>') + '</span></div></div>' +
      '<p class="lr-meta">' + esc(fmtDate(g.date)) + ' · ' + (g.homeAway === 'away' ? 'Away' : 'Home') + (g.location ? ' · ' + esc(g.location) : '') + ' · ' + esc(TEAM.label) + '</p>';
  }
  screens.report = function () {
    var g = gameById(route.id);
    if (!g) { setTimeout(function () { go('#home'); }, 0); return ''; }
    if (locked(g)) { setTimeout(function () { toast('This game’s stats aren’t out yet.'); go('#home'); }, 0); return ''; }
    var c = X.computeGame(g), live = g.status !== 'final', h = [];
    h.push(pageHead((g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent), backBtn('#home', 'Home'),
      (live && canScore() && !viewOnly(g) ? '<button class="btn sm pri" data-a="go" data-x="#game/' + g.id + '">Score it</button>' : '') +
      '<button class="btn sm" data-a="showLog">Play log</button>' + (live ? '' : '<button class="btn sm" data-a="printPage">Print</button><button class="btn sm" data-a="saveFile">Save file</button><button class="btn sm" data-a="emailReport">Email</button>')));
    h.push('<div class="pg-bd lr-wrap">');
    if (!live && !playerAcct) {
      var rel = meta.released && meta.released[g.id];
      h.push('<div class="rel-bar no-print ' + (rel ? 'on' : '') + '"><span>' + (rel ? 'Released to players · ' + esc(new Date(rel.at || rel).toLocaleDateString()) : 'Hidden from players') + '</span>' +
        (viewer ? '' : rel ? '<button class="btn sm" data-a="release" data-x="off">Revoke</button>' : '<button class="btn sm pri" data-a="release" data-x="on">Release to players</button>') + '</div>');
    }
    h.push('<div class="lr-card">' + reportHead(g, c) + gameStatsHtml(g, c) + '</div>');
    if (!live && canScore()) {
      var lockIn = (g.ended || 0) + LOCK_AFTER - Date.now();
      h.push('<div class="form no-print lr-actions">' + (lockIn > 0 && !testMode ? '<button class="btn" data-a="reopen">Reopen game</button><span class="note">Locks in ' + Math.max(1, Math.round(lockIn / 60000)) + ' min</span>' : testMode ? '<button class="btn" data-a="reopen">Reopen game</button>' : '<span class="note">Locked: finished games can’t be changed after an hour.</span>') +
        (gameLocked(g) && !testMode ? '' : '<button class="btn danger' + (ui.tt === 'del' + g.id ? ' armed' : '') + '" data-a="deleteGame" data-x="' + g.id + '">' + (ui.tt === 'del' + g.id ? 'Confirm delete' : 'Delete game') + '</button>') + '</div>');
    }
    h.push('</div>');
    return h.join('');
  };
  actions.showLog = function () { ui.sheet = { k: 'log' }; render(); };
  actions.release = function (v) {
    var g = gameById(route.id); if (!g) return;
    if (!confirmed) return ask(v === 'on' ? { title: 'Release this game to players?', ok: 'Release', body: '<p>Player accounts will see its stats, and they count in their stats pages.</p>' }
      : { title: 'Hide this game from players again?', ok: 'Revoke', danger: true, body: '<p>Players will still see the score, but not the stats.</p>' }, 'release', v);
    meta.released = meta.released || {};
    if (v === 'on') meta.released[g.id] = { at: Date.now() }; else delete meta.released[g.id];
    saveMeta(); toast(v === 'on' ? 'Released to players.' : 'Hidden from players.');
  };
  actions.reopen = function () {
    var g = gameById(route.id); if (!g || (gameLocked(g) && !testMode)) return;
    if (!confirmed) return ask({ title: 'Reopen this game?', ok: 'Reopen', body: '<p>It goes back to live scoring in ' + X.periodLabel(g.quarter, g.rules) + '.</p>' }, 'reopen');
    g.status = 'live'; delete g.ended; saveGame(g); go('#game/' + g.id);
  };
  actions.deleteGame = function (id) {
    var g = gameById(id); if (!g || (gameLocked(g) && !testMode)) return;
    if (ui.tt !== 'del' + id) { ui.tt = 'del' + id; return render(); }
    games = games.filter(function (x) { return x.id !== id; });
    (meta.schedule || []).forEach(function (x) { if (x.gameId === id) { delete x.gameId; saveMeta(); } });
    removeGame(id); ui.tt = null; toast('Game deleted.'); go('#home');
  };
  actions.printPage = function () { window.print(); };
  function standalone(g) {
    var c = X.computeGame(g);
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(meta.team.name + ' vs ' + g.opponent + ' · ' + fmtDate(g.date)) + '</title>' +
      '<style>' + FILE_CSS + '</style></head><body class="lr-file"><div class="lr-card">' + reportHead(g, c, true) + gameStatsHtml(g, c, { file: true }) + '</div>' +
      '<p class="lr-foot">' + esc(meta.team.name + ' ' + TEAM.label) + ' scorebook</p></body></html>';
  }
  actions.saveFile = function () {
    var g = gameById(route.id); if (!g) return;
    download(slug(meta.team.short || meta.team.name) + '-lax-vs-' + slug(g.opponent) + '-' + g.date + '.html', standalone(g));
  };
  actions.emailReport = function () {
    var g = gameById(route.id), c = X.computeGame(g), t = c.team, lines = [];
    lines.push(meta.team.name + ' ' + c.score.us + ', ' + g.opponent + ' ' + c.score.them + ' (' + fmtDate(g.date) + ')');
    lines.push('By period: ' + c.byQ.us.map(function (n, i) { return X.periodLabel(i + 1, c.rules) + ' ' + n + '-' + c.byQ.them[i]; }).join(', '));
    lines.push('');
    var sc = Object.keys(c.lines).filter(function (id) { return c.lines[id].g || c.lines[id].a; }).sort(function (a, b) { return X.pts(c.lines[b]) - X.pts(c.lines[a]); });
    if (sc.length) lines.push('Scoring: ' + sc.map(function (id) { var l = c.lines[id]; return nameFor(gp(g, id)) + ' ' + l.g + 'G' + (l.a ? ' ' + l.a + 'A' : ''); }).join(', '));
    Object.keys(c.goalies).forEach(function (id) { var x = c.goalies[id]; lines.push('In goal: ' + nameFor(gp(g, id)) + ' ' + x.sv + ' saves, ' + x.ga + ' GA (' + X.fmtSv(x.sv, x.ga) + ')'); });
    lines.push('Shots ' + t.sh + ' (' + t.sog + ' on goal) · GB ' + t.gb + ' · CT ' + t.ct + ' · TO ' + t.to + (girls(g) ? ' · Draws ' + c.draws.w + '-' + c.draws.l : ' · Faceoffs ' + c.fo.w + '-' + c.fo.l) +
      ' · Clears ' + c.clears.y + '/' + (c.clears.y + c.clears.n));
    location.href = 'mailto:?subject=' + encodeURIComponent(meta.team.name + ' ' + TEAM.short + ' vs ' + g.opponent + ' ' + c.score.us + '-' + c.score.them) + '&body=' + encodeURIComponent(lines.join('\n'));
  };

  // ---------- Season stats ----------
  var CATS = {
    g: ['Goals', function (l) { return l.g; }], a: ['Assists', function (l) { return l.a; }], pts: ['Points', function (l) { return X.pts(l); }],
    gb: ['Ground balls', function (l) { return l.gb; }], ct: ['Caused turnovers', function (l) { return l.ct; }], sv: ['Saves', function (l) { return l.sv; }],
    sh: ['Shots', function (l) { return l.sh; }], fow: ['Faceoffs won', function (l) { return l.fow; }], dc: ['Draw controls', function (l) { return l.dc; }],
    imp: ['Impact a game', null]
  };
  function leaderCards(S, keys, n) {
    var ps = seasonPlayers();
    return '<div class="lx-leaders">' + keys.map(function (k) {
      var f = CATS[k][1], list = ps.map(function (p) {
        var s = S.players[p.id]; if (!s || !s.gp) return null;
        var v = k === 'imp' ? Math.round(s.games.reduce(function (a, x) { return a + X.impact(x.line); }, 0) / s.gp * 10) / 10 : f(s.line);
        return v > 0 ? { p: p, v: v } : null;
      }).filter(Boolean).sort(function (a, b) { return b.v - a.v; }).slice(0, n || 5);
      return '<div class="lx-ld"><h4>' + CATS[k][0] + '</h4>' + (list.length ? '<ol>' + list.map(function (x) {
        return '<li><button data-a="go" data-x="#player/' + x.p.id + '"><span>' + esc(pTag(x.p)) + '</span><b class="num">' + x.v + '</b></button></li>';
      }).join('') + '</ol>' : '<p class="note">—</p>') + '</div>';
    }).join('') + '</div>';
  }
  var STAT_TABS = [['team', 'Team'], ['players', 'Players'], ['goalies', 'Goalies'], ['leaders', 'Leaders'], ['games', 'Game log']];
  screens.stats = function () {
    var tab = route.id || ui.statTab || 'team', finals = releasedOnly(seasonFinals()), all = seasonFinals(), S = X.computeSeason(finals, seasonPlayers());
    ui.statTab = tab;
    var h = [pageHead('Stats · ' + esc(season().name), backBtn('#home', 'Home'), '<button class="btn sm" data-a="printPage">Print</button>')];
    h.push('<div class="stat-bar no-print"><div class="tabs stat-tabs">' + STAT_TABS.map(function (t) { return '<button class="' + (t[0] === tab ? 'on' : '') + '" data-a="go" data-x="#stats/' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div></div>');
    h.push('<div class="pg-bd">');
    if (!all.length) { h.push('<p class="note">Stats appear here once a game is finished (scrimmages aren’t counted).</p></div>'); return h.join(''); }
    var gl = girls();
    if (tab === 'team') {
      var T = X.computeSeason(all, seasonPlayers()).team, t = T.line, gpn = T.gp;
      function pg(n) { return gpn ? (n / gpn).toFixed(1) : '—'; }
      h.push('<div class="record"><div><b class="num">' + T.w + '–' + T.l + (T.t ? '–' + T.t : '') + '</b><span>Record</span></div><div><b class="num">' + pg(T.gf) + '</b><span>Goals / game</span></div>' +
        '<div><b class="num">' + pg(T.ga) + '</b><span>Allowed / game</span></div><div><b class="num">' + (T.gf - T.ga > 0 ? '+' : '') + (T.gf - T.ga) + '</b><span>Goal difference</span></div></div>');
      h.push('<h2>Goals by period (average)</h2><table class="st"><thead><tr><th class="l"></th>' + T.byQ.us.map(function (x, i) { return th(X.periodLabel(i + 1, meta.settings.rules)); }).join('') + '</tr></thead><tbody>' +
        '<tr><td class="l nm">' + esc(meta.team.name) + '</td>' + T.byQ.us.map(function (n) { return td(pg(n)); }).join('') + '</tr><tr><td class="l nm">Opponents</td>' + T.byQ.them.map(function (n) { return td(pg(n)); }).join('') + '</tr></tbody></table>');
      var kv = [['Shots a game', pg(t.sh)], ['Shooting', X.fmtPct(t.g, t.sh)], ['Shots on goal', X.fmtPct(t.sog, t.sh)], ['Assisted goals', X.fmtPct(t.a, t.g)],
        gl ? ['Draw controls', X.fmtPct(T.draws.w, T.draws.w + T.draws.l) + ' <small>' + T.draws.w + '–' + T.draws.l + '</small>'] : ['Faceoffs', X.fmtPct(T.fo.w, T.fo.w + T.fo.l) + ' <small>' + T.fo.w + '–' + T.fo.l + '</small>'],
        ['Ground balls a game', pg(t.gb)], ['Caused turnovers a game', pg(t.ct)], ['Turnovers a game', pg(t.to)],
        ['Clears', X.fmtPct(T.clears.y, T.clears.y + T.clears.n) + ' <small>' + T.clears.y + '/' + (T.clears.y + T.clears.n) + '</small>'],
        ['Save percentage', X.fmtSv(t.sv, T.ga) + ' <small>' + t.sv + ' saves</small>'], ['Man-up goals', T.emoUp + ' <small>allowed man-down: ' + T.emoDown + '</small>'],
        gl ? ['Cards', (t.gc + t.yc + t.rc) + ' <small>' + cardsOf(t) + '</small>'] : ['Penalty minutes a game', gpn ? X.fmtMin(t.pim / gpn) : '—']];
      h.push('<h2>Team numbers</h2><div class="lr-kv">' + kv.map(function (x) { return '<div><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('') + '</div>');
    } else if (tab === 'players') {
      var cols = [['gp', 'GP', 'Games played'], ['g', 'G', 'Goals'], ['a', 'A', 'Assists'], ['pts', 'PTS', 'Points'], ['sh', 'SH', 'Shots'], ['shp', 'SH%', 'Shooting: goals ÷ shots'],
        ['gb', 'GB', 'Ground balls'], ['ct', 'CT', 'Caused turnovers'], ['to', 'TO', 'Turnovers']].concat(gl ? [['dc', 'DC', 'Draw controls'], ['cards', 'CARDS', 'Cards']] : [['fo', 'FO%', 'Faceoffs won'], ['pim', 'PIM', 'Penalty minutes']]).concat([['imp', 'IMP', 'Impact a game']]);
      var rows = seasonPlayers().map(function (p) {
        var s = S.players[p.id] || { gp: 0, line: X.emptyLine(), games: [] }, l = s.line;
        return { p: p, gp: s.gp, l: l, v: { gp: s.gp, g: l.g, a: l.a, pts: X.pts(l), sh: l.sh, shp: l.sh ? l.g / l.sh : -1, gb: l.gb, ct: l.ct, to: l.to, dc: l.dc, cards: l.gc + l.yc + l.rc,
          fo: l.fow + l.fol ? l.fow / (l.fow + l.fol) : -1, pim: l.pim, imp: s.gp ? s.games.reduce(function (a, x) { return a + X.impact(x.line); }, 0) / s.gp : -99 } };
      });
      var sk = ui.sort || 'pts';
      rows.sort(function (a, b) { return b.v[sk] - a.v[sk] || b.v.pts - a.v.pts || R.byJersey(a.p, b.p); });
      h.push('<div class="tw"><table class="st lr-box"><thead><tr>' + th('Player', '', 'l') + cols.map(function (c) { return '<th title="' + esc(c[2]) + '" class="sortable' + (c[0] === sk ? ' on' : '') + '" data-a="sortBy" data-x="' + c[0] + '">' + c[1] + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (x) {
          var l = x.l, fo = l.fow + l.fol;
          return '<tr class="tap" data-a="go" data-x="#player/' + x.p.id + '"><td class="l nm">' + esc(pTag(x.p)) + '</td>' + td(x.gp) + td(z(l.g)) + td(z(l.a)) + td(z(X.pts(l)), 'b') + td(z(l.sh)) + td(l.sh ? X.fmtPct(l.g, l.sh) : '–') +
            td(z(l.gb)) + td(z(l.ct)) + td(z(l.to)) + (gl ? td(z(l.dc)) + td(cardsOf(l) || '–') : td(fo ? X.fmtPct(l.fow, fo) + ' <small>' + l.fow + '–' + l.fol + '</small>' : '–') + td(l.pim ? X.fmtMin(l.pim) : '–')) +
            td(x.gp ? x.v.imp.toFixed(1) : '–') + '</tr>';
        }).join('') + '</tbody></table></div><p class="note">Tap a column to sort. IMP (Impact) sums up a game: goals 1, assists 0.8, caused turnovers 0.8, saves 0.6, ground balls 0.35, faceoff wins 0.25 (losses −0.2), draw controls 0.4; minus 0.15 a missed shot, 0.6 a turnover, 0.3 a goal against, 0.4 a penalty minute, 1 a yellow card, 3 a red.</p>');
    } else if (tab === 'goalies') {
      var gs = seasonPlayers().map(function (p) {
        var s = S.players[p.id]; if (!s) return null;
        var gg = s.games.filter(function (x) { return x.goalie; }); if (!gg.length) return null;
        var sv = 0, ga = 0; gg.forEach(function (x) { sv += x.line.sv; ga += x.line.ga; });
        return { p: p, gp: gg.length, sv: sv, ga: ga };
      }).filter(Boolean);
      h.push(gs.length ? '<table class="st"><thead><tr>' + th('Goalie', '', 'l') + th('GP', 'Games in goal') + th('SV', 'Saves') + th('GA', 'Goals against') + th('SOG', 'Shots on goal faced') + th('SV%', 'Saves ÷ shots on goal') + th('GAA', 'Goals against a game') + '</tr></thead><tbody>' +
        gs.map(function (x) { return '<tr class="tap" data-a="go" data-x="#player/' + x.p.id + '"><td class="l nm">' + esc(pTag(x.p)) + '</td>' + td(x.gp) + td(x.sv) + td(x.ga) + td(x.sv + x.ga) + td(X.fmtSv(x.sv, x.ga), 'b') + td((x.ga / x.gp).toFixed(1)) + '</tr>'; }).join('') +
        '</tbody></table><p class="note">Save percentage is saves ÷ (saves + goals against): every shot of theirs that our goalie stopped (SAVE) or that went in.</p>' : '<p class="note">No goalie stats yet.</p>');
    } else if (tab === 'leaders') {
      h.push(leaderCards(S, ['pts', 'g', 'a', 'gb', 'ct', 'sv', gl ? 'dc' : 'fow', 'sh', 'imp'], 5));
    } else {
      h.push('<table class="st"><thead><tr>' + th('Date', '', 'l') + th('Opponent', '', 'l') + th('Result') + th('SH') + th('GB') + (gl ? th('DC') : th('FO')) + th('Top scorer', '', 'l') + '</tr></thead><tbody>' +
        all.map(function (g) {
          var c = X.computeGame(g), r = resultOf(g), best = Object.keys(c.lines).sort(function (a, b) { return X.pts(c.lines[b]) - X.pts(c.lines[a]); })[0], bl = best && c.lines[best];
          return '<tr class="tap" data-a="' + (locked(g) ? 'lockedGame' : 'go') + '" data-x="#report/' + g.id + '"><td class="l">' + esc(fmtDate(g.date).replace(/, \d{4}$/, '')) + '</td><td class="l nm">' + (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) + '</td>' +
            td(r.wl + ' ' + c.score.us + '–' + c.score.them, 'b') + td(c.team.sh) + td(c.team.gb) + td(gl ? c.draws.w + '–' + c.draws.l : c.fo.w + '–' + c.fo.l) +
            '<td class="l nm">' + (bl && X.pts(bl) && !locked(g) ? esc(nameFor(gp(g, best))) + ' ' + bl.g + 'G ' + bl.a + 'A' : '') + '</td></tr>';
        }).join('') + '</tbody></table>');
    }
    h.push('</div>');
    return h.join('');
  };
  actions.sortBy = function (k) { ui.sort = k; render(); };

  // ---------- Player page ----------
  screens.player = function () {
    var p = player(route.id);
    if (!p) { setTimeout(function () { go('#roster'); }, 0); return ''; }
    var S = X.computeSeason(releasedOnly(seasonFinals()), seasonPlayers()), s = S.players[p.id] || { gp: 0, line: X.emptyLine(), games: [] }, l = s.line, n = s.gp, gl = girls();
    function pg(x) { return n ? (x / n).toFixed(1) : '—'; }
    var h = [pageHead(esc(fullName(p)), backBtn('#stats/players', 'Stats'), '')];
    h.push('<div class="pg-bd"><div class="lx-hero"><span class="jr num">' + esc(jerseyOf(p)) + '</span><div><h1>' + esc(fullName(p)) + '</h1><p>' + esc(posName(p.pos) || 'Player') + ' · ' + esc(meta.team.name + ' ' + TEAM.label) + ' · ' + plural(n, 'game') + '</p></div></div>');
    h.push('<div class="lx-kpis">' + [['Goals', l.g, pg(l.g) + ' a game'], ['Assists', l.a, pg(l.a) + ' a game'], ['Points', X.pts(l), pg(X.pts(l)) + ' a game'],
      ['Ground balls', l.gb, pg(l.gb) + ' a game'], ['Caused TOs', l.ct, ''], ['Shooting', l.sh ? X.fmtPct(l.g, l.sh) : '—', l.g + ' of ' + l.sh]]
      .concat(gl ? [['Draw controls', l.dc, '']] : l.fow + l.fol ? [['Faceoffs', X.fmtPct(l.fow, l.fow + l.fol), l.fow + '–' + l.fol]] : [])
      .concat(l.sv || l.ga ? [['Save %', X.fmtSv(l.sv, l.ga), l.sv + ' saves · ' + l.ga + ' GA']] : [])
      .map(function (k) { return '<div><b class="num">' + k[1] + '</b><span>' + k[0] + '</span>' + (k[2] ? '<small>' + k[2] + '</small>' : '') + '</div>'; }).join('') + '</div>');
    h.push('<h2>Game log</h2>' + (s.games.length ? '<div class="tw"><table class="st"><thead><tr>' + th('Game', '', 'l') + th('G') + th('A') + th('SH') + th('GB') + th('CT') + th('TO') + (gl ? th('DC') : th('FO')) + (l.sv || l.ga ? th('SV') + th('GA') : '') + th('IMP') + '</tr></thead><tbody>' +
      s.games.slice().reverse().map(function (x) {
        var y = x.line, wl = x.us > x.them ? 'W' : x.us < x.them ? 'L' : 'T';
        return '<tr class="tap" data-a="go" data-x="#report/' + x.id + '"><td class="l nm">' + esc(fmtDate(x.date).replace(/, \d{4}$/, '')) + ' ' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent) + ' <small>' + wl + ' ' + x.us + '–' + x.them + '</small></td>' +
          td(z(y.g), y.g ? 'b' : '') + td(z(y.a)) + td(z(y.sh)) + td(z(y.gb)) + td(z(y.ct)) + td(z(y.to)) + td(gl ? z(y.dc) : y.fow + y.fol ? y.fow + '–' + y.fol : '–') + (l.sv || l.ga ? td(x.goalie ? y.sv : '–') + td(x.goalie ? y.ga : '–') : '') + td(X.impact(y).toFixed(1)) + '</tr>';
      }).join('') + '</tbody></table></div>' : '<p class="note">No games yet.</p>'));
    h.push('</div>');
    return h.join('');
  };

  // ---------- Settings ----------
  var swVersion = '';
  function accountSection() {
    if (!syncing) return '<h2>Account</h2><p class="note">Running on this device only (no cloud sync set up).</p>';
    var u = Cloud.currentUser(), word = { synced: 'Everything is synced.', syncing: 'Syncing…', offline: 'Offline. Changes are saved on this device and sync when it’s back online.' }[syncState];
    return '<h2>Account and sync</h2><p class="note">Signed in as <b>' + esc(u && u.email) + '</b>. ' + word + (playerAcct ? ' ' + PLAYER_WHAT : viewer ? ' <b>View only:</b> ' + VIEWER_WHAT : '') + '</p>' +
      (playerAcct ? '' : '<div class="form"><div class="fld"><label for="s-dev">This device’s name</label><input id="s-dev" data-devname="1" value="' + esc(deviceName()) + '" autocomplete="off"></div></div>') +
      '<div class="form"><button class="btn danger' + (ui.tt === 'signout' ? ' armed' : '') + '" data-a="signOut">' + (ui.tt === 'signout' ? 'Confirm sign out' : 'Sign out') + '</button></div>' +
      (multiTeam() ? '<h2>Sports</h2><p class="note">This account can open ' + Teams.keys(myTeams).map(function (k) { return '<b>' + esc(Teams.TEAMS[k].label) + '</b>'; }).join(' and ') + '. The app opens on the one used last.</p><div class="form"><button class="btn" data-a="switchSport">Switch sport</button></div>' : '');
  }
  screens.settings = function () {
    var h = [pageHead(playerAcct ? 'Account' : 'Settings', backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd">');
    if (playerAcct) {
      var me = myPlayer();
      h.push(accountSection() + '<h2>My stats</h2><p class="note">' + (me ? 'Linked to <b>' + esc(pTag(me)) + '</b> on the roster.' : 'Not linked yet: ask your coach to add your email to your name on the roster.') + '</p>' +
        (me ? '<div class="form"><button class="btn pri" data-a="go" data-x="#player/' + me.id + '">My stats</button></div>' : ''));
      return h.join('') + versionSection() + '</div>';
    }
    var s = meta.settings;
    h.push('<h2>Team</h2><div class="form"><div class="fld"><label for="t-name">Team name</label><input id="t-name" data-team="name" value="' + esc(meta.team.name) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-short">Short</label><input id="t-short" data-team="short" maxlength="4" value="' + esc(meta.team.short) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-color">Color</label><input id="t-color" type="color" data-team="color" value="' + esc(meta.team.color) + '"></div></div>');
    h.push('<h2>Season</h2><div class="form"><div class="fld"><label for="s-cur">Current season</label><select id="s-cur" data-season="1">' +
      meta.seasons.map(function (x) { return '<option value="' + x.id + '"' + (x.id === meta.currentSeasonId ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="newSeason">Start Spring ' + (Math.max.apply(null, meta.seasons.map(function (x) { return x.year || 0; })) + 1) + '</button></div></div>');
    h.push('<h2>Rules for new games</h2><p class="note">' + esc(rulesSummary(s.rules)) + '. Each game keeps the rules it started with (change them for one game on New game).</p>' + rulesForm(s.rules, 'data-rule'));
    h.push('<h2>Names on reports</h2><div class="form"><div class="fld"><label for="s-names">Players are shown as</label><select id="s-names" data-setting="names">' +
      [['jersey', 'Jersey numbers only'], ['first', 'First name + last initial'], ['full', 'Full names']].map(function (o) { return '<option value="' + o[0] + '"' + (s.names === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div></div>');
    h.push(accountSection());
    if (syncing && !playerAcct) h.push('<h2>Automatic backups</h2><p class="note">The cloud keeps an hourly copy of the roster, schedule and settings while they change, plus one each day.</p><div class="form"><button class="btn" data-a="backupNow">Back up now</button></div>');
    h.push('<h2>Backup file</h2><p class="note">Everything (games included) as one file, to keep or move to another address.</p><div class="form"><button class="btn" data-a="exportAll">Save backup file</button>' +
      '<label class="btn">Restore from backup<input type="file" accept=".json,application/json" data-restore="1" hidden></label></div>');
    h.push('<h2>Test mode</h2><p class="note">Practice scoring without keeping anything: nothing is saved or synced, and Exit (or a reload) puts everything back.</p><div class="form">' +
      (testMode ? '<button class="btn pri" data-a="testExit">Exit test mode</button>' : '<button class="btn" data-a="testStart">Start test mode</button><button class="btn" data-a="testStart" data-x="sample">Start with sample games</button>') + '</div>');
    h.push(versionSection() + '</div>');
    return h.join('');
  };
  function versionSection() {
    return '<h2>App version</h2><p class="note">Running <b>' + esc(swVersion || 'the local test copy') + '</b>. New versions install by themselves.</p><div class="form"><button class="btn" data-a="checkUpdate">Check for updates</button></div>';
  }
  actions.newSeason = function () {
    var y = Math.max.apply(null, meta.seasons.map(function (x) { return x.year || 0; }).concat([seasonYear() - 1])) + 1;
    if (!confirmed) return ask({ title: 'Start the Spring ' + y + ' season?', ok: 'Start season', body: '<p>Home, stats and the roster switch to the new season (empty roster). Earlier seasons stay under Settings → Season.</p>' }, 'newSeason');
    var sid = uid(); meta.seasons.push({ id: sid, name: 'Spring ' + y, year: y }); meta.currentSeasonId = sid; saveMeta(); go('#home');
  };
  actions.signOut = function () {
    if (ui.tt !== 'signout') { ui.tt = 'signout'; return render(); }
    ui.tt = null; leavingOnPurpose = true; Cloud.signOut().then(function () { location.hash = '#home'; location.reload(); });
  };
  actions.signIn = function () { Cloud.signIn()['catch'](function (e) { showGate('signin', '', 'Sign-in didn’t work (' + (e.code || e.message) + ').'); }); };
  actions.signInOther = function () { Cloud.signOut().then(function () { actions.signIn(); }); };
  actions.gateSignOut = function () { Cloud.signOut().then(function () { showGate('signin'); }); };
  actions.reload = function () { reloadNow(); };
  actions.backupNow = function () { Cloud.backupNow(meta, function (err) { toast(err ? 'Couldn’t back up: ' + (err.message || err) : 'Backed up.'); }); };
  actions.exportAll = function () {
    download(slug(meta.team.short || meta.team.name) + '-lacrosse-backup-' + today() + '.json', JSON.stringify({ app: 'scorebook-lacrosse', team: TEAM.key, at: Date.now(), meta: meta, games: games }), 'application/json');
  };
  function restoreFile(file) {
    var rd = new FileReader();
    rd.onload = function () {
      var data; try { data = JSON.parse(rd.result); } catch (e) { return toast('That isn’t a backup file.'); }
      if (!data || !data.meta || !data.games || data.app !== 'scorebook-lacrosse') return toast('That isn’t a lacrosse backup file.');
      ask({ title: 'Restore this backup?', ok: 'Restore', danger: true, body: '<p>It replaces everything here (and on every device) with the backup: ' + plural(data.games.length, 'game') + '.</p>' }, function () {
        DB.replaceAll(data.meta, data.games, function (err) {
          if (err) return toast('Restore failed: ' + err);
          meta = data.meta; games = data.games;
          if (syncing) { meta.updated = Date.now(); meta.gen = Date.now(); delete meta.fresh; games.forEach(function (g) { g.updated = Date.now(); g.synced = true; }); Cloud.replaceAll(meta, games); }
          applyTheme(); toast('Restored ' + plural(games.length, 'game') + '.'); go('#home');
        });
      });
    };
    rd.readAsText(file);
  }

  // ---------- Test mode (nothing saved) and sample games ----------
  actions.testStart = function (x) {
    testMode = true;
    meta = JSON.parse(JSON.stringify(meta)); games = JSON.parse(JSON.stringify(games));
    if (x === 'sample') sampleData();
    toast('Test mode: nothing is saved.'); go('#home');
  };
  actions.testExit = function () { location.hash = '#settings'; reloadNow(); };
  function sampleData() {
    var sid = uid(), first = ['Jack', 'Owen', 'Leo', 'Max', 'Eli', 'Sam', 'Ben', 'Noah', 'Theo', 'Luke', 'Finn', 'Nate', 'Cole', 'Gabe', 'Will', 'Henry', 'Jake', 'Alex', 'Ryan', 'Matt', 'Zach', 'Evan'];
    var last = ['Adler', 'Brooks', 'Chen', 'Diaz', 'Evans', 'Fox', 'Grant', 'Hayes', 'Ives', 'Jordan', 'Klein', 'Lowe', 'Mason', 'Nolan', 'Ortiz', 'Park', 'Quinn', 'Reed', 'Stone', 'Tate', 'Usher', 'Vance'];
    var pos = ['G', 'A', 'A', 'A', 'M', 'M', 'M', 'FO', 'M', 'M', 'LSM', 'D', 'D', 'D', 'A', 'M', 'D', 'G', 'M', 'A', 'M', 'D'], nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 17, 19, 21, 30, 22, 23, 24, 25];
    var y = seasonYear();
    meta.seasons.push({ id: sid, name: 'Spring ' + y + ' (sample)', year: y }); meta.currentSeasonId = sid;
    meta.players = meta.players.concat(first.map(function (f, i) { return { id: 'sp' + i, seasonId: sid, num: String(nums[i]), first: f, last: last[i], pos: pos[i] }; }));
    var ps = meta.players.filter(function (p) { return p.seasonId === sid; }), att = ps.filter(function (p) { return /A|M/.test(p.pos); });
    function rnd(n) { return Math.floor(Math.random() * n); }
    function pick(list) { return list[rnd(list.length)]; }
    [['Riverdale', 'home', 'final'], ['Trinity', 'away', 'final'], ['Poly Prep', 'home', 'final'], ['Horace Mann', 'away', 'live']].forEach(function (o, gi) {
      var g = { id: 'sg' + gi, seasonId: sid, opponent: o[0], homeAway: o[1], date: y + '-03-' + (20 + gi * 3), location: '', type: 'game', rules: X.copyRules(meta.settings.rules), quarter: 1, status: 'live', events: [], seq: 0,
        goalie: 'sp0', created: Date.now() + gi, roster: ps.map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last, pos: p.pos }; }) };
      var periods = o[2] === 'live' ? 3 : 4;
      for (var q = 1; q <= periods; q++) {
        g.quarter = q;
        if (q === 3 && gi === 1) addEvent(g, 'us', 'sp17', 'goalie');
        for (var k = 0; k < 14; k++) {
          var r = rnd(20), sh = pick(att);
          if (r < 3) { var a = pick(att); addEvent(g, 'us', sh.id, 'goal', undefined, a.id !== sh.id && rnd(3) ? { a: a.id } : {}); addEvent(g, 'us', 'sp7', 'fo', rnd(3) ? 'w' : 'l'); }
          else if (r < 5) { addEvent(g, 'them', String(pick([4, 11, 23, 7, 15])), 'goal'); addEvent(g, 'us', 'sp7', 'fo', rnd(2) ? 'w' : 'l'); }
          else if (r < 8) addEvent(g, 'us', sh.id, 'shot', pick(['saved', 'wide', 'wide', 'post', 'blocked']));
          else if (r < 11) addEvent(g, 'us', pick(ps).id, 'gb');
          else if (r < 12) addEvent(g, 'us', pick(ps).id, 'ct');
          else if (r < 13) addEvent(g, 'us', pick(ps).id, 'to');
          else if (r < 15) addEvent(g, 'us', X.currentGoalie(g), 'save');
          else if (r < 17) addEvent(g, 'us', '', 'clear', rnd(5) ? 'y' : 'n');
          else if (r < 18) addEvent(g, 'us', pick(ps).id, 'pen', pick([0.5, 1]), { w: pick(['Slashing', 'Push', 'Offsides']) });
        }
      }
      if (o[2] === 'final') { g.status = 'final'; g.ended = Date.now() - 864e5; }
      games.push(g);
    });
    meta.schedule = (meta.schedule || []).concat([{ id: 'ss1', seasonId: sid, date: y + '-04-02', time: '4:15 PM', opponent: 'Hackley', homeAway: 'away', location: 'Hackley School', type: 'game' },
      { id: 'ss2', seasonId: sid, date: y + '-04-06', time: '11:00 AM', opponent: 'Collegiate', homeAway: 'home', location: 'Randall’s Island', type: 'game' }]);
    meta.released = { sg0: { at: Date.now() } };
  }

  // Saved report files carry their own styles: a few base rules plus css/lax.css (read once at start-up).
  var FILE_BASE = ':root{--paper:#F4F7F6;--card:#fff;--ink:#101820;--ink2:#4A5A60;--ledger:#1D5C55;--rule:#C7D5D1;--accent:#2340C8;--f-num:"Roboto Condensed","Arial Narrow",sans-serif}' +
    'body{margin:0;padding:1rem;background:var(--paper);color:var(--ink);font-family:Roboto,-apple-system,"Segoe UI",Arial,sans-serif}.note{color:var(--ink2);font-size:.88rem}' +
    'table.st{border-collapse:collapse;width:100%;font-family:var(--f-num)}table.st th{font-size:.66rem;letter-spacing:.06em;text-transform:uppercase;color:var(--ledger);text-align:right;padding:.35rem .45rem;border-bottom:2px solid var(--ledger)}' +
    'table.st td{text-align:right;padding:.4rem .45rem;border-bottom:1px solid var(--rule);white-space:nowrap}table.st .l{text-align:left}table.st td.nm{font-family:inherit}table.st td.b{font-weight:700}table.st tr.tot td{font-weight:700;border-top:2px solid var(--ledger)}' +
    '.lr-file .lr-card{max-width:56rem;margin:0 auto}.lr-foot{text-align:center;color:var(--ink2);font-size:.8rem}';
  var FILE_CSS = FILE_BASE;
  try { fetch('css/lax.css').then(function (r) { return r.text(); }).then(function (t) { FILE_CSS = FILE_BASE + t; })['catch'](function () {}); } catch (e) {}
  L.logoData(LOGO);

  // ---------- event wiring ----------
  var TWO_TAP = { rmPlayer: 1, rmSched: 1, rmEvent: 1, deleteGame: 1, signOut: 1, takeOver: 1 };
  // A view-only device on a live game can still look.
  var VIEW_OK = { go: 1, sheet: 1, closeSheet: 1, takeOver: 1, askNo: 1 };
  function closest(el, attr) { while (el && el !== document) { if (el.getAttribute && el.getAttribute(attr) !== null) return el; el = el.parentNode; } return null; }
  app.addEventListener('click', function (ev) {
    var el = closest(ev.target, 'data-a');
    if (!el || el.disabled) return;
    if (el.getAttribute('data-self') && ev.target !== el) return;
    var a = el.getAttribute('data-a');
    if (!actions[a]) return;
    ev.preventDefault();
    if (route.name === 'game' && closest(el, 'data-pad')) { el.classList.add('pressed'); }
    if (playerAcct && !LOOK[a]) { toast('This is a player account: it can look, not change anything.', 3000); return; }
    if (readOnlyNow() && !LOOK[a] && !VIEWER_OK[a]) { toast(VIEWER_TOAST, 4000); return; }
    if (route.name === 'game' && !VIEW_OK[a] && !LOOK[a] && viewOnly(gameById(route.id))) {
      var sc = scorerOf(gameById(route.id));
      toast('View only: ' + ((sc && sc.name) || 'another device') + ' is scoring this game. Tap Take over scoring to score here.', 4000);
      return;
    }
    if (!TWO_TAP[a]) { ui.tt = null; ui.confirmArm = null; }
    actions[a](el.getAttribute('data-x'));
  });
  app.addEventListener('change', function (ev) {
    var el = ev.target, k;
    if (el.getAttribute('data-restore')) { if (el.files && el.files[0]) restoreFile(el.files[0]); el.value = ''; return; }
    if (el.getAttribute('data-devname')) { if (el.value.trim()) lsSet('sb-device-name', el.value.trim().slice(0, 30)); toast('Saved: this device is “' + deviceName() + '”.'); return; }
    if ((k = el.getAttribute('data-draft'))) { if (draft) { draft[k] = el.value; if (k === 'type') { draft.rules = el.value === 'scrimmage' ? X.scrimmageRules(meta.settings.rules) : X.copyRules(meta.settings.rules); render(); } } return; }
    if ((k = el.getAttribute('data-drule'))) { readDraft(); draft.rules[k] = ruleValue(k, el.value); render(); return; }
    if (playerAcct) { render(); return; }
    if (readOnlyNow() && !el.getAttribute('data-edit')) { toast(VIEWER_TOAST, 4000); render(); return; }
    if ((k = el.getAttribute('data-edit'))) {
      var p = player(el.getAttribute('data-x'));
      if (p) { p[k] = k === 'email' ? el.value.trim().toLowerCase() : k === 'num' ? el.value.replace(/\D/g, '') : el.value.trim(); saveMeta(); }
    } else if ((k = el.getAttribute('data-team'))) { meta.team[k] = el.value.trim() || meta.team[k]; saveMeta(); applyTheme(); }
    else if ((k = el.getAttribute('data-rule'))) {
      var nr = X.copyRules(meta.settings.rules);
      if (k === 'variant') { nr = X.defaultRules(el.value); }   // girls' and boys' rules come with their own periods and minutes
      else nr[k] = ruleValue(k, el.value);
      meta.settings.rules = nr; saveMeta(); render();
    } else if ((k = el.getAttribute('data-setting'))) { meta.settings[k] = el.value; saveMeta(); }
    else if (el.getAttribute('data-season')) { meta.currentSeasonId = el.value; saveMeta(); render(); }
  });

  // ---------- offline copy and updates (one service worker for both sports: sw.js) ----------
  var swReg = null;
  function askVersion() {
    var ctl = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!ctl || !window.MessageChannel) return;
    var ch = new MessageChannel();
    ch.port1.onmessage = function (e) { swVersion = e.data; if (route.name === 'settings') refresh(); };
    ctl.postMessage('version', [ch.port2]);
  }
  actions.checkUpdate = function () {
    if (!swReg) return toast('Updates only work at the https address.');
    swReg.update().then(function () { toast('Checked. A new version, if there is one, loads by itself.'); }, function () { toast('Couldn’t check: offline?'); });
  };
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').then(function (reg) { swReg = reg; reg.update()['catch'](function () {}); })['catch'](function () {});
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController && route.name !== 'game' && route.name !== 'new') { reloadNow(); return; }
      if (hadController) toast('A new version is ready. It loads the next time the app opens.', 6000);
      hadController = true; askVersion();
    });
    document.addEventListener('visibilitychange', function () { if (swReg && document.visibilityState === 'visible') swReg.update()['catch'](function () {}); });
    askVersion();
  }

  boot();
})();
