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
  // Who has played in goal / taken faceoffs or draws in this season's games (most first). The roster has no
  // position field: the games already show who does what, so the goalie and faceoff lists put those players first.
  function roleCounts(t) {
    var n = {};
    seasonGames().forEach(function (g) {
      var seen = {};
      if (t === 'goalie' && g.goalie) seen[g.goalie] = 1;
      (g.events || []).forEach(function (e) { if (e.t === t && e.tm === 'us' && e.p) seen[e.p] = 1; });
      Object.keys(seen).forEach(function (id) { n[id] = (n[id] || 0) + 1; });
    });
    return n;
  }
  function byRole(list, t) {
    var n = roleCounts(t);
    return list.filter(function (p) { return n[p.id]; }).sort(function (a, b) { return n[b.id] - n[a.id]; })
      .concat(list.filter(function (p) { return !n[p.id]; }));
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
    var sw = / switch|^switch/.test(s.className);   // arriving from a sport switch: a short panel, not the launch animation
    setTimeout(function () { s.className += ' done'; setTimeout(function () { if (s.parentNode) s.parentNode.removeChild(s); }, 550); }, reduce ? 0 : Math.max(0, (sw ? 650 : 2500) - since));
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
  var appOpen = false;
  function openApp() {
    if (appOpen) { onRoute(); return; }
    appOpen = true;
    applyTheme();
    setTimeout(homeScreenTip, 2500);   // after the launch animation
    window.addEventListener('hashchange', onRoute);
    window.addEventListener('resize', function () { if (route.name === 'game') render(); else fitScale(); });
    hideSplash();
    onRoute();
  }

  // ---------- sign-in, access and sync (the same as basketball: js/cloud.js) ----------
  var syncing = false, gate = null, syncState = 'synced', viewer = false, playerAcct = false, myTeams = {}, myRole = '';
  function multiTeam() { return Teams.keys(myTeams).length > 1; }
  function otherTeams() { return Teams.keys(myTeams).filter(function (k) { return k !== Teams.here; }); }
  function applyRole(role) {
    myRole = role || ''; viewer = role === 'view' || role === 'player'; playerAcct = role === 'player';
    Cloud.setReadOnly(playerAcct ? 'player' : viewer);
    document.documentElement.classList.toggle('viewer', viewer);
    document.documentElement.classList.toggle('player', playerAcct);
  }
  // View as (Settings): a full or manager account sees the app the way a coach or a player does, in this tab until
  // switched back, with the limits real while it's on. Its own key, so basketball's View as isn't touched.
  var realRole = '', VIEW_AS_KEY = 'sb-view-as-' + Teams.here, viewAs = null;
  try { viewAs = JSON.parse(sessionStorage.getItem(VIEW_AS_KEY) || 'null'); } catch (e) { viewAs = null; }
  function canViewAs(role) { return role === '' || role === 'manager'; }
  function viewingAs() { return canViewAs(realRole) && viewAs ? viewAs : null; }
  function setViewer(role) { realRole = role || ''; applyRole(viewingAs() ? viewAs.role : realRole); }
  if (viewAs) applyRole(viewAs.role);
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
          setViewer(role);
          if (ok === null) { syncing = false; showGate('error', 'Couldn’t check access for ' + user.email + '. Connect to the internet the first time you sign in.'); return; }
          if (!ok) { syncing = false; showGate('denied', user.email); return; }
          Teams.setLastTeam(Teams.here);
          gate = null;
          startSync(openApp);
        }, function (role, teams) {
          myTeams = teams || {};
          if (role === 'removed') { syncing = false; showGate('denied', user.email, 'removed'); return; }
          setViewer(role); if (!gate) onRoute();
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
    ui.sheet = null; ui.prompt = null; ui.queue = []; ui.armed = null; ui.ask = null; ui.confirmArm = null; ui.teamSheet = false; ui.schedEdit = null;
    document.documentElement.classList.remove('print-stats');
    if (route.name === 'new' && readOnlyNow()) { toast(VIEWER_TOAST, 4000); return go('#home'); }
    if (route.name === 'game') {
      var g = gameById(route.id);
      if (!g) return go('#home');
      if (g.status === 'final' || playerAcct) return go('#report/' + g.id);
      ui.sel = null; ui.emo = g.emo || 'even';
      claimGame(g);
    }
    if (route.name !== 'stats' && route.name !== 'player') { ui.sqOpen = false; ui.statQ = ''; }
    render();
    if (!applyStatFocus()) window.scrollTo(0, 0);
  }
  // Text scales with the screen like basketball's pages: 14px on a phone up to 18px on a tablet (1 rem = width / 60).
  // The live scoring screen keeps the 16px its layout is drawn for.
  function fitScale() {
    var fs = route.name === 'game' ? 16 : Math.min(18, Math.max(14, window.innerWidth / 60));
    document.documentElement.style.fontSize = fs.toFixed(2) + 'px';
  }
  function render() {
    fitScale();
    if (gate) { showGate(gate.kind, gate.detail, gate.msg); return; }
    var fn = screens[route.name] || screens.home;
    app.innerHTML = route.name === 'game' ? fn() : '<div class="pg lx">' + fn() + '</div>';
    if (ui.sheet) app.insertAdjacentHTML('beforeend', sheetHtml());
    if (ui.ask) app.insertAdjacentHTML('beforeend', askSheet());
    if (ui.teamSheet) app.insertAdjacentHTML('beforeend', teamSheet());
    if (testMode && !ui.tour) app.insertAdjacentHTML('afterbegin', '<div id="testbar" class="no-print">TEST MODE · nothing is saved <button data-a="testExit">Exit</button></div>');
    var va = viewingAs();
    if (va) app.insertAdjacentHTML('beforeend', '<div class="viewas-bar no-print"><span>Viewing as <b>' + (va.role === 'player' ? 'a player' : 'a coach') + '</b>' +
      (va.role === 'player' && player(va.id) ? ' · ' + esc(pTag(player(va.id))) : '') + '</span><button data-a="viewAsOff">Back to my view</button></div>');
    if (ui.tour) tourCheck();
    syncWake();
    document.documentElement.classList.toggle('testing', testMode);
    document.body.classList.toggle('test-mode', testMode);   // the amber frame round the screen, as in basketball
    document.documentElement.classList.toggle('readonly', readOnlyNow());
    document.documentElement.classList.toggle('lx-live', route.name === 'game');
    if (readOnlyNow() && route.name === 'settings') lockFields();
  }
  // Every header shows the sport tag ("Blax"); Home's title is the tag with the season ("Blax · Spring 2027").
  function pageHead(title, left, right, cls) {
    var home = cls === 'home-hd';
    return '<header class="pg-hd' + (cls ? ' ' + cls : '') + (home ? ' has-tag' : '') + '">' + (left || '') + (home ? '' : sportTag()) +
      '<h1' + (home ? ' class="tag-h1">' + sportTag(season().name) : '>' + title) + '</h1>' + (right || '') + '</header>';
  }
  function backBtn(hash, label) { return '<button class="back" data-a="go" data-x="' + hash + '">‹ ' + esc(label || 'Back') + '</button>'; }
  function myPlayer() {
    var va = viewingAs();
    if (va && va.role === 'player') return va.id ? player(va.id) : null;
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
    if (ui.ask) actions.askNo(); else if (ui.teamSheet) actions.closeTeams(); else if (ui.sheet || ui.schedEdit) actions.closeSheet();
  });

  // ---------- Switch sport ----------
  function teamSheet() {
    return '<div class="scrim" data-a="closeTeams" data-self="1"><div class="sheet sm" role="dialog" aria-labelledby="ts-t"><div class="sheet-hd"><h3 id="ts-t">Switch sport</h3>' +
      '<button class="btn sm" data-a="closeTeams">Close</button></div><div class="sheet-bd">' + Teams.switchCards(myTeams, Teams.here) +
      '<p class="note">The app opens on the sport you used last.</p></div></div></div>';
  }
  actions.switchSport = function () { ui.teamSheet = true; render(); };
  actions.closeTeams = function () { ui.teamSheet = false; render(); };
  // Every data-a="go" button (header buttons, ‹ Home / ‹ Back, game rows, stat rows): open that screen.
  actions.go = function (x) {
    if (!x) return;
    if (x === '#new') draft = null;
    if (x.indexOf('#game/') === 0 && autoFullscreen()) enterFullscreen();
    go(x);
  };
  // Full screen, as in basketball: from a tap only (browsers require it), for full-access accounts, and not where
  // unsupported (iPhone) or already running from the home screen. Settings can turn off going full screen with a game.
  function fsActive() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function fsAvailable() {
    var d = document.documentElement;
    if (viewer || !(d.requestFullscreen || d.webkitRequestFullscreen) || window.navigator.standalone) return false;
    return !(window.matchMedia && window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches);
  }
  function quiet(pr) { if (pr && pr['catch']) pr['catch'](function () {}); }
  function enterFullscreen() {
    var d = document.documentElement;
    if (fsActive() || !fsAvailable()) return;
    try { quiet(d.requestFullscreen ? d.requestFullscreen() : d.webkitRequestFullscreen()); } catch (e) {}
  }
  function exitFullscreen() { try { quiet(document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen()); } catch (e) {} }
  function autoFullscreen() { return meta.settings.autoFull !== '0'; }
  actions.fullscreen = function () { if (fsActive()) exitFullscreen(); else enterFullscreen(); };
  document.addEventListener('fullscreenchange', function () { if (appOpen && !gate) render(); });
  document.addEventListener('webkitfullscreenchange', function () { if (appOpen && !gate) render(); });

  // "Add to Home Screen" tip, as in basketball: on a phone from the second open on, unless the app already runs from
  // the home screen. Lacrosse counts its own opens (basketball's count and "Later" are left alone); "Got it" or
  // installing marks it done for both, since it's the same app on the home screen.
  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; });
  function homeScreenTip() {
    if (Teams.arrivedBySwitch) return;   // switching sport isn't opening the app
    var standalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    var opens = (parseInt(lsGet('sb-lax-opens'), 10) || 0) + 1;
    lsSet('sb-lax-opens', String(opens));
    if (standalone || testMode || gate || !phoneNow() || lsGet('sb-a2hs') === 'done' || opens < 2 || opens < (parseInt(lsGet('sb-lax-a2hs-after'), 10) || 0)) return;
    var ua = navigator.userAgent || '', ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
    var share = '<svg class="a2hs-ic" viewBox="0 0 24 24" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M7 10H5.5A1.5 1.5 0 0 0 4 11.5v8A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-8A1.5 1.5 0 0 0 18.5 10H17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    var plus = '<svg class="a2hs-ic" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    var dots = '<b>⋮</b>', inApp = /FBAN|FBAV|Instagram|GSA\/|Line\/|Snapchat|Twitter|LinkedInApp|; wv\)/.test(ua);
    var li = function (a) { return '<ol class="a2hs-steps">' + a.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ol>'; };
    var steps;
    if (inApp) steps = li(['This page is open inside another app. Open it in <b>' + (ios ? 'Safari' : 'Chrome') + '</b> first (the app’s menu → <b>Open in browser</b>).', 'Then come back to this tip there.']);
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
      '<p>It opens like an app: full screen, one tap away, and quicker to load. Basketball and lacrosse are both in it.</p>' + steps +
      '<div class="a2hs-ft">' + (installEvt ? '<button class="btn pri" data-k="install">Install now</button>' : '') +
      '<button class="btn" data-k="later">Later</button><button class="btn' + (installEvt ? '' : ' pri') + '" data-k="done">Got it</button></div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (ev) {
      var k = ev.target.closest && ev.target.closest('[data-k]') && ev.target.closest('[data-k]').getAttribute('data-k');
      if (!k && ev.target !== el) return;
      if (k === 'install' && installEvt) { installEvt.prompt(); installEvt = null; lsSet('sb-a2hs', 'done'); }
      else if (k === 'done') lsSet('sb-a2hs', 'done');
      else lsSet('sb-lax-a2hs-after', String(opens + 3));   // Later, or a tap outside
      el.remove();
    });
  }
  actions.goTeam = function (k) {
    if (k === Teams.here) { ui.teamSheet = false; Teams.setLastTeam(k); if (gate) location.reload(); else render(); return; }
    if (route.name === 'game') releaseGame(route.id);
    leavingOnPurpose = true;
    Teams.go(k, true);
  };
  // With more than one sport the tag opens Switch sport.
  function sportTag(seasonName) {
    var t = {};
    t[Teams.here] = '';
    return Teams.sportTag(multiTeam() ? myTeams : t, Teams.here, seasonName);
  }

  // ---------- roles ----------
  var VIEWER_WHAT = 'You can see games, stats and reports, and edit the roster and schedule. You can’t start or score games or change settings.';
  var VIEWER_TOAST = 'View only: this account can edit the roster and schedule, but can’t start or score games or change settings.';
  var PLAYER_WHAT = 'This is a player account: you can follow live games and see released games, stats and the schedule, but nothing can be changed from it.';
  function readOnlyNow() { return viewer && !testMode; }
  var LOOK = { go: 1, signIn: 1, signInOther: 1, gateSignOut: 1, signOut: 1, reload: 1, askNo: 1, switchSport: 1, closeTeams: 1, goTeam: 1, closeSheet: 1,
    lockedGame: 1, goBack: 1, viewAsOff: 1, fullscreen: 1, tourSkip: 1, tourEnd: 1, repNames: 1, printReportPick: 1, printReport: 1, shareReport: 1, sqGo: 1, sqOpen: 1, sqClose: 1, sqClear: 1, boxTab: 1, sortBy: 1, statSort: 1, statView: 1, printPage: 1, saveFile: 1, emailReport: 1, logTeam: 1, statTab: 1, showLog: 1, showBox: 1, checkUpdate: 1, testStart: 1, testExit: 1 };
  var VIEWER_OK = { rosterAdd: 1, rmPlayer: 1, rosterToggle: 1, copyRoster: 1, practiceTour: 1, battStart: 1, schedToggle: 1, schedEdit: 1, schedSave: 1, closeSheet: 1, schedRead: 1, schedAdd: 1, schedCancel: 1, rmSched: 1, backupNow: 1 };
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
      '<small>' + esc(x.location || (x.homeAway === 'away' ? 'Away' : 'Home')) + '</small></span>' +
      (!(g && g.status === 'final') && hasPlayed(x.opponent) ? scoutLink(x.opponent) : '') + right +
      (full && !g && !playerAcct ? '<button class="btn sm" data-a="schedEdit" data-x="' + x.id + '">Edit</button>' : '') +
      (full && !g && !playerAcct ? '<button class="btn sm danger' + (ui.tt === 'rs' + x.id ? ' armed' : '') + '" data-a="rmSched" data-x="' + x.id + '">' + (ui.tt === 'rs' + x.id ? 'Confirm' : 'Remove') + '</button>' : '') + '</li>';
  }
  function weekday(iso) { var p = String(iso || '').split('-'); if (p.length < 3) return ''; return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(+p[0], +p[1] - 1, +p[2]).getDay()]; }

  // ----- Scouting: an opponent already played this season opens their page in Stats › Opponents -----
  function oppKey(n) { return String(n || '').trim().toLowerCase(); }
  function hasPlayed(name) {
    var k = oppKey(name);
    return !!k && k !== 'tbd' && releasedOnly(seasonFinals()).some(function (g) { return oppKey(g.opponent) === k; });
  }
  function scoutLink(name) { return '<button class="btn sm ghost" data-a="go" data-x="#stats/opponents/' + encodeURIComponent(name) + '">Scout</button>'; }

  // ----- Practice schedule (meta.practice): practices, days off and game-day notes, one entry per day -----
  // The same as basketball's: kept apart from the game schedule (it never adds games), shown on Home as Today /
  // Tomorrow to every account, and on a game day the game comes from the game schedule and the entry adds its note.
  // Full-access accounts edit it at #practice; everyone else can read it.
  var PRACTICE_KINDS = [['practice', 'Practice'], ['lift', 'Lift'], ['film', 'Film'], ['off', 'Off'], ['game', 'Game day'], ['other', 'Other']];
  function kindLabel(k) { for (var i = 0; i < PRACTICE_KINDS.length; i++) if (PRACTICE_KINDS[i][0] === k) return PRACTICE_KINDS[i][1]; return 'Practice'; }
  function practiceOn(date) { return (meta.practice || []).filter(function (x) { return x.date === date; })[0] || null; }
  function gamesOn(date) { return (meta.schedule || []).filter(function (x) { return x.date === date && x.seasonId === meta.currentSeasonId; }); }
  function addDays(iso, n) { var p = iso.split('-'), d = new Date(+p[0], +p[1] - 1, +p[2] + n); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  // Jersey for a game day: white at home, black away, unless the day's entry says otherwise (pr.jersey).
  var JERSEYS = [['white', 'White'], ['black', 'Black'], ['blue', 'Blue']];
  function jerseyName(c) { for (var i = 0; i < JERSEYS.length; i++) if (JERSEYS[i][0] === c) return JERSEYS[i][1]; return c; }
  function jerseyFor(date) {
    var gs = gamesOn(date)[0], pr = practiceOn(date);
    if (!gs && !(pr && pr.kind === 'game')) return null;
    var ha = gs ? (gs.homeAway === 'away' ? 'away' : 'home') : pr.ha || (/\baway\b|@/i.test((pr.game || '') + ' ' + (pr.details || '')) ? 'away' : 'home');
    var def = ha === 'away' ? 'black' : 'white';
    return { color: (pr && pr.jersey) || def, def: def, ha: ha, changed: !!(pr && pr.jersey && pr.jersey !== def) };
  }
  // The game-day jersey (a reversible pinnie: a tank top) in that color, with the team name and a player's own number.
  var gdJerseyN = 0;
  function gameJerseySvg(c, num, mini) {
    var id = 'gdj' + (++gdJerseyN), team = (meta.team.name || '').toUpperCase().slice(0, 10), blue = meta.team.color || '#2340C8';
    var pal = {
      white: { top: '#FFFFFF', mid: '#F3F5F7', bot: '#D9DFE4', trim: blue, text: blue, edge: '#8A979C' },
      black: { top: '#3A444B', mid: '#1A2126', bot: '#080B0D', trim: blue, text: '#FFFFFF', edge: '#7D8B93' },
      blue: { top: '#5068D8', mid: blue, bot: '#14266F', trim: '#FFFFFF', text: '#FFFFFF', edge: '#0B1A55' }
    }[c] || { top: '#fff', mid: '#eee', bot: '#ccc', trim: blue, text: blue, edge: '#888' };
    var body = 'M30 6 L46 6 C48 27 72 27 74 6 L90 6 C91 26 98 42 108 50 L110 133 Q60 138 10 133 L12 50 C22 42 29 26 30 6 Z';
    var n = num ? String(num) : '', size = n.length >= 3 ? 34 : n.length === 2 ? 48 : 56;
    if (mini) { team = ''; n = ''; }
    return '<svg class="gd-shirt' + (mini ? ' mini' : '') + '" viewBox="0 0 120 140" aria-hidden="true"><defs><linearGradient id="' + id + 'g" x1="0" y1="0" x2="0.35" y2="1">' +
      '<stop offset="0" stop-color="' + pal.top + '"/><stop offset="0.55" stop-color="' + pal.mid + '"/><stop offset="1" stop-color="' + pal.bot + '"/></linearGradient></defs>' +
      '<path d="' + body + '" fill="url(#' + id + 'g)"/>' +
      '<path d="M46 6 C48 27 72 27 74 6" fill="none" stroke="' + pal.trim + '" stroke-width="5"/>' +
      '<path d="M90 6 C91 26 98 42 108 50" fill="none" stroke="' + pal.trim + '" stroke-width="5"/><path d="M30 6 C29 26 22 42 12 50" fill="none" stroke="' + pal.trim + '" stroke-width="5"/>' +
      '<path d="' + body + '" fill="none" stroke="' + pal.edge + '" stroke-width="2.5" stroke-linejoin="round"/>' +
      (team ? '<text x="60" y="' + (n ? 46 : 76) + '" text-anchor="middle" class="gd-shirt-team" fill="' + pal.text + '" font-size="' + (n ? 9.5 : 12) + '">' + esc(team) + '</text>' : '') +
      (n ? '<text x="60" y="' + (98 + (56 - size) / 6).toFixed(0) + '" text-anchor="middle" class="gd-shirt-num" font-size="' + size + '" fill="' + pal.text + '"' +
        (c === 'white' ? '' : ' stroke="' + pal.edge + '" stroke-width="2" paint-order="stroke"') + '>' + esc(n) + '</text>' : '') + '</svg>';
  }
  function jerseyChip(j) { return '<span class="jchip">' + gameJerseySvg(j.color, '', true) + esc(jerseyName(j.color)) + ' jerseys</span>'; }
  function shortDate(iso) { return fmtDate(iso).replace(/, \d{4}$/, ''); }
  // One day's line: the scheduled game(s) first on a game day, then the practice entry.
  function dayText(date) {
    var gs = gamesOn(date), pr = practiceOn(date), out = [];
    gs.forEach(function (x) { out.push('<b>Game:</b> ' + (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(x.opponent) + (x.time ? ' · ' + esc(x.time) : '')); });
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
  // Game day on Home: a big box when there's a game today that hasn't started (in place of Today / Tomorrow).
  function gameDayBox() {
    var t = today(), pr = practiceOn(t), gs = gamesOn(t).filter(function (x) { return !(x.gameId && gameById(x.gameId)); });
    var started = seasonGames().some(function (g) { return g.date === t; });
    if (started || (!gs.length && !(pr && pr.kind === 'game'))) return '';
    var x = gs[0] || null, opp = x ? x.opponent : '', where = x ? (x.homeAway === 'away' ? 'Away' : 'Home') : '';
    var title = x ? (x.homeAway === 'away' ? '@ ' : 'vs ') + esc(opp) : esc((pr && pr.game) || 'Game today');
    var bits = [];
    if (x && x.time) bits.push(esc(x.time));
    if (where) bits.push(where);
    if (x && x.location) bits.push(esc(x.location));
    var logoFor = opp || (pr && pr.game && L.oppLogo(pr.game) ? pr.game : ''), j = jerseyFor(t), me = myPlayer();
    return '<div class="gameday">' + (logoFor ? oppBadge(logoFor, 'gd') : '<span class="ob ob-init gd">GD</span>') +
      '<div class="gd-txt"><span class="gd-eye">Game day · today</span><b class="gd-title">' + title + '</b>' +
      (bits.length ? '<span class="gd-when">' + bits.join(' · ') + '</span>' : '') +
      (pr && pr.details ? '<span class="gd-note">' + esc(pr.details) + '</span>' : '') + '</div>' +
      (j ? '<div class="gd-jersey">' + gameJerseySvg(j.color, me && me.num) + '<span>' + esc(jerseyName(j.color)) + '<small>jerseys</small></span></div>' : '') +
      (x && canScore() && !phoneNow() ? '<button class="btn pri" data-a="startFromSched" data-x="' + x.id + '">Start' + (x.type === 'scrimmage' ? ' scrimmage' : ' game') + '</button>' : '') +
      '<button class="gd-sched" data-a="go" data-x="#practice">Practice schedule ›</button></div>';
  }
  screens.practice = function () {
    var t = today(), edit = !viewer && !playerAcct, h = [pageHead('Practice schedule', backBtn('#home', 'Home'), '')];
    h.push('<div class="pg-bd"><p class="note">Practices, lifts, film, days off and game-day notes. Games themselves stay on the game schedule; on a game day this only adds its note (e.g. when to meet).</p>');
    var list = (meta.practice || []).filter(function (x) { return x.date >= t; });
    // Scheduled games in the next three weeks without an entry get a row too, for their jersey.
    var horizon = addDays(t, 21);
    (meta.schedule || []).forEach(function (x) {
      if (x.seasonId === meta.currentSeasonId && x.date >= t && x.date <= horizon && !practiceOn(x.date) && !list.some(function (y) { return y.date === x.date; }))
        list.push({ id: '', date: x.date, kind: 'game', details: '', virtual: true });
    });
    list.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    function gameLine(gs) { return '<small class="prac-game">Game: ' + gs.map(function (g) { return (g.homeAway === 'away' ? '@ ' : 'vs ') + esc(g.opponent) + (g.time ? ' ' + esc(g.time) : ''); }).join(', ') + '</small>'; }
    if (!list.length) h.push('<p class="note">Nothing coming up.</p>');
    else h.push('<ul class="games prac">' + list.map(function (x) {
      var gs = gamesOn(x.date), armed = ui.tt === 'pr' + x.id, j = jerseyFor(x.date), key = x.virtual ? 'data-pracnew="' + x.date + '"' : 'data-x="' + x.id + '"';
      var jsel = j && edit ? '<span class="prac-j"><label>Jersey</label><select data-prac="jersey" ' + key + '><option value="">' + jerseyName(j.def) + ' (' + j.ha + ' default)</option>' +
        JERSEYS.map(function (c) { return '<option value="' + c[0] + '"' + (x.jersey === c[0] ? ' selected' : '') + '>' + c[1] + '</option>'; }).join('') + '</select>' +
        (!gs.length && !x.virtual ? '<select data-prac="ha" ' + key + '><option value="">' + (j.ha === 'away' ? 'Away' : 'Home') + ' (from the note)</option><option value="home"' + (x.ha === 'home' ? ' selected' : '') +
          '>Home</option><option value="away"' + (x.ha === 'away' ? ' selected' : '') + '>Away</option></select>' : '') + '</span>' : j ? jerseyChip(j) : '';
      var when = '<span class="sch-when"><b>' + esc(weekday(x.date) + ' ' + shortDate(x.date)) + '</b><small>';
      if (x.virtual) return '<li class="sch-row' + (x.date === t ? ' is-today' : '') + '">' + when + (x.date === t ? 'Today' : 'Game day') + '</small></span><span class="op">Game day</span>' + jsel + gameLine(gs) + '</li>';
      return '<li class="sch-row' + (x.date === t ? ' is-today' : '') + '">' + when + (x.date === t ? 'Today' : esc(kindLabel(x.kind))) + '</small></span>' +
        (edit ? '<span class="prac-ed"><select data-prac="kind" data-x="' + x.id + '">' + PRACTICE_KINDS.map(function (k) { return '<option value="' + k[0] + '"' + (x.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') +
          '</select><input data-prac="details" data-x="' + x.id + '" value="' + esc(x.details || '') + '" placeholder="(no details)" autocomplete="off"></span>' +
          '<button class="btn sm' + (armed ? ' danger armed' : ' ghost') + '" data-a="practiceRm" data-x="' + x.id + '">' + (armed ? 'Confirm' : 'Remove') + '</button>'
          : '<span class="op">' + esc(kindLabel(x.kind)) + (x.details ? ' · ' + esc(x.details) : '') + '</span>') + jsel +
        (!gs.length && x.game ? '<small class="prac-game">Game: ' + esc(x.game) + '</small>' : '') + (gs.length ? gameLine(gs) : '') + '</li>';
    }).join('') + '</ul>');
    if (edit) h.push('<h2>Add a day</h2><div class="form prac-add"><div class="fld xs" style="flex-basis:10rem"><label for="pr-date">Date</label><input id="pr-date" type="date" value="' + esc(ui.prDate || t) + '"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="pr-kind">What</label><select id="pr-kind">' + PRACTICE_KINDS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld"><label for="pr-det">Time, place, notes</label><input id="pr-det" placeholder="3:45 PM · Randall’s Island" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><span class="lab">&nbsp;</span><button class="btn pri" data-a="practiceAdd">Add</button></div></div>' +
      '<p class="note">A day that already has an entry is replaced. Changes save as you type and go to every device.</p>');
    h.push('</div>');
    return h.join('');
  };
  actions.practiceAdd = function () {
    var d = document.getElementById('pr-date'), k = document.getElementById('pr-kind'), det = document.getElementById('pr-det');
    if (!d || !d.value) { toast('Pick a date first.'); return; }
    meta.practice = (meta.practice || []).filter(function (x) { if (x.date === d.value) { markGone(x.id); return false; } return true; });
    meta.practice.push({ id: uid(), date: d.value, kind: k.value, details: det.value.trim() });
    ui.prDate = addDays(d.value, 1);   // the next day is usually next
    saveMeta();
    toast('Added ' + weekday(d.value) + ' ' + shortDate(d.value) + '.');
    render();
  };
  actions.practiceRm = function (x) {
    if (ui.tt !== 'pr' + x) { ui.tt = 'pr' + x; return render(); }
    meta.practice = (meta.practice || []).filter(function (p) { return p.id !== x; });
    markGone(x); ui.tt = null; saveMeta(); render();
  };

  screens.home = function () {
    var gs = seasonGames(), live = gs.filter(function (g) { return g.status !== 'final'; }), finals = seasonFinals();
    var S = X.computeSeason(finals, seasonPlayers()), t = S.team, me = myPlayer(), h = [];
    h.push(pageHead(esc(meta.team.name) + ' · ' + esc(season().name), '<span class="hd-logo"><img src="' + LOGO + '" alt=""></span>',
      (me ? '<button class="btn sm mine" data-a="go" data-x="#player/' + me.id + '">My stats</button>' : '') +
      (fsAvailable() ? '<button class="btn sm" data-a="fullscreen">' + (fsActive() ? 'Exit full screen' : 'Full screen') + '</button>' : '') +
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
    // Record first, then the game-day box (or Today / Tomorrow / Practice schedule), as in basketball.
    h.push(gameDayBox() || todayStrip());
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
'</span><span class="rv-go">Stats ›</span></button></li>';
      }).join('') + '</ul>');
      return h.join('') + '</div>';
    }
    if (!ps.length) h.push('<p class="note">No players yet. Add each player once below: jersey and name (and their school email, so they can sign in).</p>');
    if (canManage()) { loadMembers(); h.push(accessNote()); }
    h.push('<ul class="roster lx-roster' + (canManage() ? ' managed' : '') + '">');
    ps.forEach(function (p) {
      h.push('<li><input class="rn" value="' + esc(p.num) + '" placeholder="–" maxlength="2" inputmode="numeric" data-edit="num" data-x="' + p.id + '" aria-label="Jersey">' +
        '<input class="rf" value="' + esc(p.first) + '" data-edit="first" data-x="' + p.id + '" aria-label="First name">' +
        '<input class="rl" value="' + esc(p.last) + '" data-edit="last" data-x="' + p.id + '" aria-label="Last name">' +
        '<input class="re" type="email" value="' + esc(p.email || '') + '" data-edit="email" data-x="' + p.id + '" placeholder="' + (canManage() ? 'School email (lets them sign in)' : 'School email (for My stats)') + '" autocomplete="off" aria-label="School email">' +
        (canManage() ? accessChip(p) : '') +
        '<button class="btn sm danger' + (ui.tt === 'rm' + p.id ? ' armed' : '') + '" data-a="rmPlayer" data-x="' + p.id + '">' + (ui.tt === 'rm' + p.id ? 'Confirm' : 'Remove') + '</button></li>');
    });
    h.push('</ul>');
    var open = ui.rosterOpen === undefined ? !ps.length : ui.rosterOpen;
    h.push('<div class="add-area' + (open ? ' open' : '') + '"><button class="add-toggle" data-a="rosterToggle"><span class="pm">' + (open ? '−' : '+') + '</span><b>Add players</b><small>One at a time</small></button>');
    if (open) h.push('<form class="form add-body" data-form="addPlayer" onsubmit="return false">' +
      '<div class="fld xs"><label for="np-num">Jersey</label><input id="np-num" maxlength="2" inputmode="numeric"></div>' +
      '<div class="fld"><label for="np-first">First name</label><input id="np-first" autocomplete="off"></div>' +
      '<div class="fld"><label for="np-last">Last name</label><input id="np-last" autocomplete="off"></div>' +
      '<div class="fld"><label for="np-email">School email</label><input id="np-email" type="email" autocomplete="off"></div>' +
      '<div class="fld xs"><span class="lab">&nbsp;</span><button class="btn pri" data-a="rosterAdd">Add</button></div></form>');
    var prev = prevRosterSeason();
    if (open && !ps.length && prev) h.push('<div class="form add-body"><button class="btn" data-a="copyRoster">Copy roster from ' + esc(prev.name) + '</button></div>');
    h.push('</div></div>');
    return h.join('');
  };
  // The latest other season that has players: a new season can start from its roster.
  function prevRosterSeason() {
    var prev = meta.seasons.filter(function (x) { return x.id !== meta.currentSeasonId && meta.players.some(function (p) { return p.seasonId === x.id; }); });
    return prev[prev.length - 1] || null;
  }
  actions.copyRoster = function () {
    var prev = prevRosterSeason(); if (!prev) return;
    var from = meta.players.filter(function (p) { return p.seasonId === prev.id; }), n = from.length;
    if (!confirmed) return ask({ title: 'Copy ' + plural(n, 'player') + ' from ' + prev.name + '?', ok: 'Copy roster', body: '<p class="note">They’re added to this season’s roster with the same numbers and emails. You can change or remove them after.</p>' }, 'copyRoster');
    from.forEach(function (p) {
      meta.players.push({ id: uid(), seasonId: meta.currentSeasonId, num: p.num, first: p.first, last: p.last, email: p.email || '' });
    });
    saveMeta(); toast('Copied ' + plural(n, 'player') + '.'); render();
  };
  actions.rosterToggle = function () { var ps = seasonPlayers(); ui.rosterOpen = !(ui.rosterOpen === undefined ? !ps.length : ui.rosterOpen); render(); };
  actions.rosterAdd = function () {
    function v(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
    var p = { id: uid(), seasonId: meta.currentSeasonId, num: v('np-num').replace(/\D/g, ''), first: v('np-first'), last: v('np-last'), email: v('np-email').toLowerCase() };
    if (!p.first && !p.last && !p.num) { toast('Enter a name or a jersey number.'); return; }
    if (p.num && seasonPlayers().some(function (x) { return x.num === p.num; })) { toast('#' + p.num + ' is already on the roster.'); return; }
    meta.players.push(p);
    saveMeta();
    if (p.email) approve(p.email, fullName(p));
    ui.rosterOpen = true;
    render();
    var f = document.getElementById('np-num'); if (f) f.focus();
  };
  actions.rmPlayer = function (x) {
    if (ui.tt !== 'rm' + x) { ui.tt = 'rm' + x; return render(); }
    var gone = player(x), mail = gone && gone.email;
    meta.players = meta.players.filter(function (p) { return p.id !== x; });
    markGone(x); ui.tt = null; saveMeta(); render();
    if (mail) revokeIfUnused(mail);
  };

  // ---------- Team access: managers approve players by their roster emails ----------
  // A manager (or a full account) of this team approves a player by typing their email on the roster: the app
  // adds them to the team's member list (Cloud.setMember; firestore.rules), which lets that email sign in to this
  // team as a player. Removing the player, or changing the email, takes the old one off. View-only and player
  // accounts see none of this. In test mode and the sandbox (no cloud) nothing is sent; the chips say so.
  function canManage() { return !viewer && !playerAcct && (myRole === '' || myRole === 'manager'); }
  function cloudOn() { return Cloud.configured() && !!Cloud.currentUser() && !testMode; }
  function emailOk(e) { return /^[^@\s\/]+@[^@\s\/]+\.[^@\s\/]+$/.test(e || ''); }
  var members = { loaded: false, loading: false, list: {}, busy: {}, err: {}, failed: '' };
  function loadMembers(force) {
    if (!cloudOn() || !canManage() || members.loading || (members.loaded && !force)) return;
    members.loading = true;
    Cloud.listMembers(function (err, list) {
      members.loading = false;
      if (err) { members.failed = err.message || String(err); members.loaded = true; return refreshAccess(); }
      members.failed = ''; members.loaded = true; members.list = {};
      list.forEach(function (m) { members.list[m.email] = m; });
      // Anyone on the roster with an email who isn't approved yet (typed on another tablet, or before this
      // existed) is approved now. Removing never happens on its own: only when a player or email is taken off.
      meta.players.forEach(function (p) { if (p.email && emailOk(p.email) && !members.list[p.email]) approve(p.email, fullName(p)); });
      refreshAccess();
    });
  }
  function refreshAccess() { if (!gate && (route.name === 'roster' || route.name === 'settings')) refresh(); }
  function approve(email, name) {
    email = String(email || '').trim().toLowerCase();
    if (!canManage() || !emailOk(email) || !cloudOn() || members.busy[email]) return;
    members.busy[email] = true; delete members.err[email];
    Cloud.setMember(email, name, function (err) {
      delete members.busy[email];
      if (err) members.err[email] = err.code === 'permission-denied' ? 'The database refused: is this account a manager of the team?' : (err.message || String(err));
      else members.list[email] = { email: email, name: name, by: ((Cloud.currentUser() || {}).email || '').toLowerCase(), at: Date.now() };
      refreshAccess();
    });
    refreshAccess();
  }
  function revokeIfUnused(email) {
    email = String(email || '').trim().toLowerCase();
    if (!email || !canManage() || !cloudOn()) return;
    if (meta.players.some(function (p) { return (p.email || '') === email; })) return;   // still someone's email
    Cloud.removeMember(email, function (err) { if (!err) delete members.list[email]; refreshAccess(); });
  }
  function accessNote() {
    return '<p class="note acc-note"><b>Sign-in:</b> typing a player’s school email approves it for ' + esc(TEAM.label.toLowerCase()) +
      ': they can sign in and see the team’s games and stats (and their own My stats), and can’t change anything. Removing the player or the email takes it away.' +
      (!Cloud.configured() ? ' <i>Sandbox: nothing is sent, so the chips only show what would happen.</i>' : testMode ? ' <i>Test mode: nothing is sent.</i>' : '') + '</p>';
  }
  function accessChip(p) {
    var e = (p.email || '').trim().toLowerCase(), c, t, a = '';
    if (!e) { c = 'none'; t = 'No email: can’t sign in'; }
    else if (!emailOk(e)) { c = 'bad'; t = 'Check the email'; }
    else if (!cloudOn()) { c = 'ok'; t = Cloud.configured() ? 'Test mode: not sent' : 'Would be approved'; }
    else if (members.busy[e]) { c = 'wait'; t = 'Approving…'; }
    else if (members.list[e]) { c = 'ok'; t = 'Can sign in'; }
    else if (members.err[e]) { c = 'bad'; t = 'Not approved: tap to retry'; a = ' data-a="approveRetry" data-x="' + esc(p.id) + '" title="' + esc(members.err[e]) + '"'; }
    else if (members.failed) { c = 'bad'; t = 'Couldn’t check'; }
    else { c = 'wait'; t = members.loaded ? 'Not approved yet' : 'Checking…'; }
    return '<span class="acc ' + c + '"' + a + '>' + (c === 'ok' ? '✓ ' : c === 'bad' ? '⚠ ' : '') + t + '</span>';
  }
  actions.approveRetry = function (x) { var p = player(x); if (p) approve(p.email, fullName(p)); };
  actions.rmMember = function (x) {
    if (ui.tt !== 'rmm' + x) { ui.tt = 'rmm' + x; return render(); }
    ui.tt = null;
    Cloud.removeMember(x, function (err) { if (err) toast('Couldn’t remove: ' + (err.message || err)); else delete members.list[x]; refreshAccess(); });
  };
  actions.reloadMembers = function () { loadMembers(true); refreshAccess(); };
  // Settings → Team access: who's approved, and how managers are added.
  function accessSection() {
    if (!canManage()) return '';
    loadMembers();
    var h = ['<h2>Team access</h2>'];
    h.push('<p class="note">' + (myRole === 'manager' ? 'You’re a <b>manager</b> of ' + esc(TEAM.label.toLowerCase()) + '.' : 'You have full access to ' + esc(TEAM.label.toLowerCase()) + '.') +
      ' Players are approved from the <b>Roster</b>: typing a player’s school email lets them sign in as a player. Managers and coaches are added by the scorebook’s owner.</p>');
    if (!Cloud.configured()) return h.join('') + '<p class="note"><i>Sandbox: there’s no sign-in here, so there’s no list to show.</i></p>';
    if (testMode) return h.join('') + '<p class="note"><i>Not shown in test mode.</i></p>';
    if (!members.loaded) return h.join('') + '<p class="note">Loading…</p>';
    if (members.failed) return h.join('') + '<p class="note">Couldn’t load the list (' + esc(members.failed) + ').</p><div class="form"><button class="btn" data-a="reloadMembers">Try again</button></div>';
    var onRoster = {};
    meta.players.forEach(function (p) { if (p.email) onRoster[p.email] = p; });
    var list = Object.keys(members.list).sort();
    if (!list.length) h.push('<p class="note">No players approved yet.</p>');
    else h.push('<ul class="acc-list">' + list.map(function (e) {
      var m = members.list[e], p = onRoster[e];
      return '<li><span class="who"><b>' + esc(p ? pTag(p) : m.name || e) + '</b><small>' + esc(e) + (p ? '' : ' · not on the roster any more') + '</small></span>' +
        '<button class="btn sm danger' + (ui.tt === 'rmm' + e ? ' armed' : '') + '" data-a="rmMember" data-x="' + esc(e) + '">' + (ui.tt === 'rmm' + e ? 'Confirm' : 'Remove') + '</button></li>';
    }).join('') + '</ul>');
    h.push('<div class="form"><button class="btn" data-a="reloadMembers">Refresh</button></div>');
    return h.join('');
  }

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
    // Edit one game (like basketball's): date, time, opponent, side, type and place.
    var se = ui.schedEdit && (meta.schedule || []).filter(function (x) { return x.id === ui.schedEdit; })[0];
    if (se) h.push(sheet('Edit game', '<form class="form" data-form="editSched" onsubmit="return false">' +
      '<div class="fld xs" style="flex-basis:11rem"><label for="se-date">Date</label><input id="se-date" type="date" value="' + esc(se.date) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="se-time">Time</label><input id="se-time" placeholder="4:15 PM" autocomplete="off" value="' + esc(se.time || '') + '"></div>' +
      '<div class="fld"><label for="se-opp">Opponent</label><input id="se-opp" list="opp-list" autocomplete="off" value="' + esc(se.opponent) + '"></div>' +
      '<div class="fld xs" style="flex-basis:9rem"><label for="se-ha">Side</label><select id="se-ha"><option value="home"' + (se.homeAway === 'away' ? '' : ' selected') + '>Home</option><option value="away"' + (se.homeAway === 'away' ? ' selected' : '') + '>Away</option></select></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="se-type">Type</label><select id="se-type"><option value="game"' + (se.type === 'scrimmage' ? '' : ' selected') + '>Game</option><option value="scrimmage"' + (se.type === 'scrimmage' ? ' selected' : '') + '>Scrimmage</option></select></div>' +
      '<div class="fld"><label for="se-loc">Place</label><input id="se-loc" autocomplete="off" value="' + esc(se.location || '') + '"></div></form>' + oppList(),
      '<button class="btn ghost" data-a="closeSheet">Cancel</button><button class="btn pri" data-a="schedSave">Save changes</button>'));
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
  actions.schedEdit = function (x) { if (playerAcct || !(meta.schedule || []).some(function (s) { return s.id === x; })) return; ui.schedEdit = x; ui.tt = null; render(); };
  actions.schedSave = function () {
    function v(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }
    var es = (meta.schedule || []).filter(function (x) { return x.id === ui.schedEdit; })[0];
    if (!es) return;
    if (!v('se-date') || !v('se-opp')) { toast('Enter the date and the opponent.'); return; }
    es.date = v('se-date'); es.time = v('se-time'); es.opponent = v('se-opp'); es.homeAway = v('se-ha') === 'away' ? 'away' : 'home'; es.location = v('se-loc');
    es.type = v('se-type') === 'scrimmage' ? 'scrimmage' : 'game';
    ui.schedEdit = null; saveMeta();
    toast('Saved: ' + (es.homeAway === 'away' ? '@ ' : 'vs ') + es.opponent + ', ' + fmtDate(es.date) + '.');
    render();
  };
  actions.rmSched = function (x) {
    if (ui.tt !== 'rs' + x) { ui.tt = 'rs' + x; return render(); }
    meta.schedule = meta.schedule.filter(function (s) { return s.id !== x; });
    markGone(x); ui.tt = null; saveMeta(); render();
  };

  // ---------- New game ----------
  function goaliesFirst() {
    return byRole(seasonPlayers(), 'goalie');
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
    var d = draft, ps = goaliesFirst(), gkN = roleCounts('goalie'), r = d.rules, h = [pageHead('New game', backBtn('#home', 'Cancel'), '')];
    h.push('<div class="pg-bd"><div class="form">' +
      '<div class="fld"><label for="ng-opp">Opponent</label><input id="ng-opp" data-draft="opponent" list="opp-list" value="' + esc(d.opponent) + '" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="ng-date">Date</label><input id="ng-date" type="date" data-draft="date" value="' + esc(d.date) + '"></div>' +
      '<div class="fld xs" style="flex-basis:9rem"><label for="ng-ha">Home / away</label><select id="ng-ha" data-draft="homeAway"><option value="home"' + (d.homeAway !== 'away' ? ' selected' : '') + '>Home</option><option value="away"' + (d.homeAway === 'away' ? ' selected' : '') + '>Away</option></select></div>' +
      '<div class="fld"><label for="ng-loc">Place</label><input id="ng-loc" data-draft="location" value="' + esc(d.location) + '" autocomplete="off"></div>' +
      '<div class="fld xs" style="flex-basis:10rem"><label for="ng-type">Type</label><select id="ng-type" data-draft="type"><option value="game">Game</option><option value="scrimmage"' + (d.type === 'scrimmage' ? ' selected' : '') + '>Scrimmage</option></select></div>' +
      '</div>' + oppList());
    h.push('<h2>Starting goalie</h2>' + (ps.length ? '<div class="form"><div class="fld"><label for="ng-g">In goal at the start (change it any time in the game)</label><select id="ng-g" data-draft="goalie"><option value="">Not set</option>' +
      ps.map(function (p) { return '<option value="' + p.id + '"' + (d.goalie === p.id ? ' selected' : '') + '>' + esc(pTag(p)) + (gkN[p.id] ? ' · in goal ' + plural(gkN[p.id], 'game') : '') + '</option>'; }).join('') + '</select></div></div>'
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
      roster: seasonPlayers().map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; })
    };
    games.push(g);
    if (autoFullscreen()) enterFullscreen();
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
    var g = gameById(route.id), c = X.computeGame(g), vo = viewOnly(g), ph = phoneNow(), h = [];
    var goalie = X.currentGoalie(g), ps = gameRoster(g);
    var wantsPlayer = !vo && (ui.armed || (ui.prompt && (ui.prompt.k === 'ast' || ui.prompt.k === 'fo' || ui.prompt.k === 'draw')));
    h.push('<div class="lx-game' + (ph ? ' phone' : '') + (vo ? ' vo' : '') + ' emo-' + ui.emo + (wantsPlayer ? ' picking' : '') + '">');
    h.push(scoreboard(g, c, vo));
    if (vo) {
      var sc = scorerOf(g);
      h.push('<div class="lx-vo">' + (viewer ? 'View only: this account can’t score games.' : 'View only: <b>' + esc((sc && sc.name) || 'another device') + '</b> is scoring this game.') +
        (viewer ? '' : ' <button class="btn sm" data-a="takeOver">' + (ui.confirmArm === 'take' ? 'Tap again to take over' : 'Take over scoring') + '</button>') + '</div>');
    }
    h.push('<div class="lx-body">' + playersCol(g, c, ps, goalie) +
      '<section class="lx-pad" data-pad>' + padHead(g, c) + (padPanel(g, c) || padKeys(g, c)) + '</section></div>');
    h.push(liveFooter(g, c, vo));
    h.push('</div>');
    return h.join('');
  };

  // The scoreboard: Games, our side (logo, name, timeouts left, score), the period, theirs, Undo.
  function toBoxes(g, tm) {
    var r = X.copyRules(g.rules), left = X.timeoutsLeft(g, tm);
    if (r.openEnded) return '<span class="tos"><small>TO</small> ∞</span>';
    var tot = g.quarter > r.periods ? r.otTimeouts : r.timeouts, s = '';
    for (var i = 0; i < tot; i++) s += '<i' + (i < left ? ' class="on"' : '') + '></i>';
    return '<span class="tos"><small>TO</small>' + s + '</span>';
  }
  function scoreboard(g, c, vo) {
    var r = c.rules, emoLab = { up: 'Man-up', down: 'Man-down' }[ui.emo];
    return '<header class="lx-sb">' +
      '<button class="lx-sb-btn" data-a="go" data-x="#home"><b>≡</b><small>Games</small></button>' +
      '<div class="lx-sb-tm us"><span class="lg"><img src="' + LOGO + '" alt=""></span><button class="nm" data-a="sheet" data-x="timeout"><b>' + esc(meta.team.name) + '</b>' + toBoxes(g, 'us') + '</button>' +
      '<b class="sc num">' + c.score.us + '</b></div>' +
      '<button class="lx-sb-per" data-a="sheet" data-x="period"><b class="num">' + X.periodLabel(g.quarter, r) + '</b><small>' + (emoLab ? '<em class="' + ui.emo + '">' + emoLab + '</em>' : (r.periods === 2 ? 'Half' : 'Period') + ' ▾') + '</small></button>' +
      '<div class="lx-sb-tm them"><b class="sc num">' + c.score.them + '</b><button class="nm" data-a="sheet" data-x="timeout"><b>' + esc(g.opponent) + '</b>' + toBoxes(g, 'them') + '</button>' +
      oppBadge(g.opponent, 'lg') + '</div>' +
      (vo ? '<span class="lx-sb-btn"></span>' : '<button class="lx-sb-btn" data-a="undo"' + (g.events.length ? '' : ' disabled') + '><b>↶</b><small>Undo</small></button>') +
      '</header>';
  }

  // Our side: the goalie in net (with their saves and goals against), then every player.
  function statBits(l) {
    if (!l) return '';
    return [l.g ? l.g + 'G' : '', l.a ? l.a + 'A' : '', l.gb ? l.gb + 'GB' : '', l.ct ? l.ct + 'CT' : '', l.fow + l.fol ? l.fow + '/' + (l.fow + l.fol) + ' FO' : '',
      l.dc ? l.dc + 'DC' : '', l.to ? l.to + 'TO' : '', l.pen ? l.pen + 'PEN' : ''].filter(Boolean).join(' ');
  }
  function playersCol(g, c, ps, goalie) {
    var gk = gp(g, goalie), gs = goalie && c.goalies[goalie], h = [];
    h.push('<section class="lx-players" aria-label="' + esc(meta.team.name) + ' players">');
    if (gk) h.push('<button class="lx-gkc" data-a="sheet" data-x="goalie"><span class="eye">In goal</span><b class="n num">' + esc(jerseyOf(gk)) + '</b><span class="nm">' + esc(shortName(gk)) +
      '</span><span class="st num">' + (gs ? gs.sv + ' SV · ' + gs.ga + ' GA · ' + X.fmtSv(gs.sv, gs.ga) : '0 SV · 0 GA') + '</span><span class="chg">Change</span></button>');
    else h.push('<button class="lx-gkc none" data-a="sheet" data-x="goalie"><span class="eye">In goal</span><span class="nm">Who’s in goal? Tap to set</span><span class="chg">Set</span></button>');
    h.push('<div class="lx-grid">');
    var foMan = ui.prompt && (ui.prompt.k === 'fo' || ui.prompt.k === 'draw') ? (ui.foMan || '') : '';
    ps.forEach(function (p) {
      var l = c.lines[p.id], cls = (ui.sel === p.id ? ' sel' : '') + (p.id === goalie ? ' gk' : '') + (foMan === p.id ? ' fo' : '') +
        (ui.prompt && ui.prompt.k === 'ast' && ui.prompt.by === p.id ? ' dim' : '');
      h.push('<button class="lx-p' + cls + '" data-a="pick" data-x="' + p.id + '"><b class="n num">' + esc(jerseyOf(p)) + '</b><span class="nm">' + esc(shortName(p)) + '</span>' +
        '<small class="st num">' + esc(statBits(l)) + '</small>' + (p.id === goalie ? '<i class="pos g">G</i>' : '') + '</button>');
    });
    if (!ps.length) h.push('<p class="note">No players on this game’s roster.</p>');
    h.push('</div></section>');
    return h.join('');
  }

  // Above the keys: what's going on (who's selected and their game so far, which key is waiting for a player).
  function padHead(g, c) {
    var p = ui.prompt;
    if (p) return '';
    if (ui.armed) return '<div class="lx-ctx armed"><span class="t"><b>' + esc(KEY_NAME[ui.armed] || ui.armed) + '</b> · tap the player</span>' +
      '<button class="btn sm" data-a="teamPlay">Team</button><button class="btn sm ghost" data-a="cancelArm">Cancel</button></div>';
    if (ui.sel) {
      var sp = gp(g, ui.sel), l = c.lines[ui.sel];
      return '<div class="lx-ctx sel"><span class="jr num">' + esc(jerseyOf(sp)) + '</span><span class="t"><b>' + esc(shortName(sp)) + '</b><small class="num">' + esc(statBits(l) || 'No plays yet') + '</small></span>' +
        '<span class="hint">Now tap what happened</span><button class="btn sm ghost" data-a="pick" data-x="' + ui.sel + '">Clear</button></div>';
    }
    if (ui.msg) return '<div class="lx-ctx msg"><span class="t">' + esc(ui.msg) + '</span></div>';
    return '<div class="lx-ctx"><span class="t note">Tap a player, then what happened. Or tap the key first, then the player.</span></div>';
  }

  // After a goal (ours: Assist?, theirs: their scorer's number) and at every faceoff, the keys give way to one question.
  function padPanel(g, c) {
    var p = ui.prompt;
    if (!p) return '';
    var skip = '<button class="pn-skip" data-a="skipPrompt">Skip</button>';
    if (p.k === 'ast') {
      return '<div class="lx-panel ast"><div class="pn-eye">Goal · ' + X.periodLabel(g.quarter, c.rules) + ' · ' + c.score.us + '–' + c.score.them + '</div>' +
        '<h3><span class="jr num">' + esc(jerseyOf(gp(g, p.by))) + '</span>' + esc(shortName(gp(g, p.by))) + ' scored</h3>' +
        '<p class="pn-q">Assist? <b>Tap the passer</b> on the left.</p>' +
        '<div class="pn-btns"><button class="pn-big neutral" data-a="noAssist">No assist</button></div></div>';
    }
    if (p.k === 'fo' || p.k === 'draw') {
      var fo = p.k === 'fo', fm = ui.foMan && gp(g, ui.foMan), tally = {};
      (g.events || []).forEach(function (e) { if (e.t === p.k && e.tm === 'us' && e.p) { var t = tally[e.p] = tally[e.p] || { w: 0, l: 0 }; t[e.v === 'w' ? 'w' : 'l']++; } });
      // This game's takers first, then whoever took them in earlier games.
      var past = roleCounts(p.k), men = byRole(gameRoster(g), p.k).filter(function (x) { return tally[x.id] || past[x.id]; })
        .sort(function (a, b) { return (tally[b.id] ? 1 : 0) - (tally[a.id] ? 1 : 0); }).slice(0, 6);
      var rec = fo ? c.fo : c.draws;
      return '<div class="lx-panel fo"><div class="pn-eye">' + (fo ? 'Faceoff' : 'Draw') + ' · ' + X.periodLabel(g.quarter, c.rules) + ' · ' + rec.w + '–' + rec.l + ' this game</div>' +
        '<h3>' + (fm ? '<span class="jr num">' + esc(jerseyOf(fm)) + '</span>' + esc(shortName(fm)) : (fo ? 'Who took it?' : 'Who got it?') + ' <small>(optional: tap a player)</small>') + '</h3>' +
        (men.length ? '<div class="pn-chips">' + men.map(function (x) {
          var t = tally[x.id] || { w: 0, l: 0 };
          return '<button class="' + (ui.foMan === x.id ? 'on' : '') + '" data-a="pick" data-x="' + x.id + '"><b class="num">' + esc(jerseyOf(x)) + '</b> ' + esc(shortName(x)) + (t.w + t.l ? ' <small class="num">' + t.w + '–' + t.l + '</small>' : '') + '</button>';
        }).join('') + '</div>' : '') +
        '<div class="pn-btns two"><button class="pn-big win" data-a="' + p.k + '" data-x="w"><b>' + (fo ? 'WON' : 'OURS') + '</b><small>' + (fo ? 'we got it' : 'draw control') + '</small></button>' +
        '<button class="pn-big lose" data-a="' + p.k + '" data-x="l"><b>' + (fo ? 'LOST' : 'THEIRS') + '</b><small>they got it</small></button></div>' + skip + '</div>';
    }
    if (p.k === 'num') {
      var nums = {}; Object.keys(c.opp).forEach(function (n) { if (n) nums[n] = c.opp[n].g; }); (g.oppNums || []).forEach(function (n) { if (!(n in nums)) nums[n] = 0; });
      var list = Object.keys(nums).sort(function (a, b) { return +a - +b; }).slice(0, 10), kp = '';
      for (var i = 1; i <= 9; i++) kp += '<button data-a="kp" data-x="' + i + '">' + i + '</button>';
      kp += '<button data-a="kp" data-x="back" aria-label="Delete">⌫</button><button data-a="kp" data-x="0">0</button><button class="ok" data-a="kp" data-x="ok"' + (ui.kp ? '' : ' disabled') + '>OK</button>';
      return '<div class="lx-panel them"><div class="pn-eye">' + esc(g.opponent) + ' goal · ' + c.score.us + '–' + c.score.them + '</div>' +
        '<h3>Who scored? <b class="num pn-num">' + (ui.kp ? '#' + esc(ui.kp) : '#__') + '</b></h3>' +
        (list.length ? '<div class="pn-chips">' + list.map(function (n) { return '<button data-a="oppNum" data-x="' + esc(n) + '"><b class="num">#' + esc(n) + '</b>' + (nums[n] ? ' <small>' + nums[n] + 'G</small>' : '') + '</button>'; }).join('') + '</div>' : '') +
        '<div class="pn-kp num">' + kp + '</div><button class="pn-skip" data-a="skipPrompt">Don’t know · skip</button></div>';
    }
    return '';
  }

  // Everyone on the game's roster, plus anyone added to the team roster since the game started.
  function gameRoster(g) {
    var seen = {}, out = [];
    (g.roster || []).forEach(function (p) { seen[p.id] = true; out.push(player(p.id) || p); });
    seasonPlayers().forEach(function (p) { if (!seen[p.id]) out.push(p); });
    return out.sort(R.byJersey);
  }
  // A key: action, argument, label, what it means, the game count so far (n), classes.
  function key(a, x, big, small, n, cls) {
    var on = ui.armed && ui.armed === x && a === 'act';
    return '<button class="lk' + (cls ? ' ' + cls : '') + (on ? ' armed' : '') + '" data-a="' + a + '" data-x="' + x + '">' +
      (n !== undefined && n !== null && n !== '' ? '<em class="ct num">' + n + '</em>' : '') + '<b>' + big + '</b>' + (small ? '<small>' + small + '</small>' : '') + '</button>';
  }
  function padKeys(g, c) {
    var gl = girls(g), T = c.team, gk = gp(g, X.currentGoalie(g)), gs = gk && c.goalies[gk.id], k = [];
    k.push('<div class="lx-keys">');
    // Shots: GOAL, big, then the four ways a shot doesn't score.
    k.push('<div class="kg shots"><span class="kg-l">Shots · ' + T.sh + ' · ' + T.sog + ' on goal</span><div class="kg-k">' +
      key('act', 'goal', 'GOAL', T.a + ' assisted', c.score.us, 'goal') +
      key('act', 'saved', 'SAVED', 'shot on goal', T.sog - T.g, 'miss') + key('act', 'wide', 'WIDE', 'missed the cage', T.wide, 'miss') +
      key('act', 'post', 'POST', 'hit the pipe', T.post, 'miss') + key('act', 'blocked', 'BLOCKED', 'by a defender', T.blk, 'miss') + '</div></div>');
    // The ball: ground balls, caused turnovers, turnovers, penalties (girls: cards).
    k.push('<div class="kg ball"><span class="kg-l">Ball</span><div class="kg-k">' +
      key('act', 'gb', 'GB', 'ground ball', T.gb, 'pos') + key('act', 'ct', 'CT', 'caused turnover', T.ct, 'pos') +
      key('act', 'to', 'TO', 'turnover', T.to, 'bad') + key('act', 'pen', gl ? 'CARD' : 'PEN', gl ? 'green · yellow · red' : 'penalty', T.pen, 'bad') + '</div></div>');
    // Possession: faceoffs (girls: draws) and clears.
    var rec = gl ? c.draws : c.fo, clr = c.clears;
    k.push('<div class="kg poss"><span class="kg-l">' + (gl ? 'Draws ' : 'Faceoffs ') + rec.w + '–' + rec.l + (rec.w + rec.l ? ' (' + Math.round(rec.w / (rec.w + rec.l) * 100) + '%)' : '') +
      ' · Clears ' + clr.y + '/' + (clr.y + clr.n) + '</span><div class="kg-k">' +
      (gl ? key('draw', 'w', 'DRAW ✓', 'we got it', rec.w, 'fo') + key('draw', 'l', 'DRAW ✗', 'they got it', rec.l, 'fo lost')
        : key('fo', 'w', 'FO WON', 'faceoff', rec.w, 'fo') + key('fo', 'l', 'FO LOST', 'faceoff', rec.l, 'fo lost')) +
      key('clear', 'y', 'CLEAR ✓', 'cleared it', clr.y, 'tm') + key('clear', 'n', 'CLEAR ✗', 'failed clear', clr.n, 'tm lost') + '</div></div>');
    // Defense: the goalie's save, the man-up switch, their goal and (boys) a timeout / (girls) free position.
    k.push('<div class="kg def"><span class="kg-l">Defense · ' + esc(g.opponent) + '</span><div class="kg-k">' +
      key('save', '', 'SAVE', gk ? esc(pTag(gk)) + (gs ? ' · ' + X.fmtSv(gs.sv, gs.ga) : '') : 'set the goalie', T.sv, 'gk') +
      '<div class="lx-emo" role="group" aria-label="Man-up or man-down">' + [['down', 'Man-down'], ['even', 'Even'], ['up', 'Man-up']].map(function (o) {
        return '<button class="' + o[0] + (ui.emo === o[0] ? ' on' : '') + '" data-a="emo" data-x="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>' +
      key('theirGoal', '', 'THEIR GOAL', esc(g.opponent), c.score.them, 'them') +
      (gl ? key('fpToggle', '', 'FREE POS', ui.fp ? 'next shot: free position' : 'next shot', '', 'tm' + (ui.fp ? ' on' : ''))
        : key('sheet', 'timeout', 'TIMEOUT', c.timeouts.us.length + ' used', '', 'tm')) + '</div></div>');
    k.push('</div>');
    return k.join('');
  }
  // Under everything: Play log, Box score, and the last two plays.
  function liveFooter(g, c, vo) {
    var ev = g.events || [], le = ev[ev.length - 1], fresh = le && Date.now() - (ui.lastAt || 0) < 6000, feed = '';
    if (le) {
      var rep = 1; for (var i = ev.length - 2; i >= 0 && sameEvent(ev[i], le); i--) rep++;
      var prev = ev[ev.length - 1 - rep];
      feed = '<span class="now"><i class="q num">' + X.periodLabel(le.q, c.rules) + '</i>' + esc(describe(le, g)) + (rep > 1 ? ' (' + rep + ')' : '') + '</span>' +
        (prev ? '<span class="prev">' + esc(describe(prev, g)) + '</span>' : '');
    } else feed = '<span class="prev">No plays yet.</span>';
    return '<footer class="lx-ft' + (ui.tour ? ' touring' : '') + '"><button class="btn" data-a="sheet" data-x="log">Play log</button>' + (ui.tour ? tourBox(g) : '<button class="btn" data-a="sheet" data-x="box">Box score</button>') +
      '<div class="lx-feed' + (fresh ? ' fresh' : '') + '">' + feed + '</div>' +
      (fresh && !vo ? '<button class="btn" data-a="undo">Undo</button>' : '') + '</footer>';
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
  actions.closeSheet = function () { ui.sheet = null; ui.schedEdit = null; render(); };
  function sheet(title, body, foot, cls) {
    return '<div class="scrim" data-a="closeSheet" data-self="1"><div class="sheet' + (cls ? ' ' + cls : '') + '" role="dialog" aria-labelledby="sh-t"><div class="sheet-hd"><h3 id="sh-t">' + title + '</h3>' +
      '<button class="btn sm" data-a="closeSheet">Close</button></div><div class="sheet-bd">' + body + '</div>' + (foot ? '<div class="sheet-ft">' + foot + '</div>' : '') + '</div></div>';
  }
  var PEN_TECH = ['Push', 'Holding', 'Interference', 'Offsides', 'Illegal procedure', 'Warding', 'Crease', 'Stalling', 'Delay of game', 'Illegal screen'];
  var PEN_PERS = ['Slashing', 'Tripping', 'Cross-check', 'Illegal body check', 'Unnecessary roughness', 'Unsportsmanlike', 'Illegal stick', 'Illegal gloves'];
  var CARD_FOULS = ['Dangerous check', 'Dangerous shot', 'Obstruction', 'Charge', 'Misconduct', 'Delay of game'];
  function sheetHtml() {
    var g = route.name === 'game' && gameById(route.id), s = ui.sheet, b = [];
    if (route.name === 'report' && (s.k === 'log' || s.k === 'print')) g = gameById(route.id);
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
      var gkN = roleCounts('goalie'); list = byRole(list, 'goalie');
      return sheet('Who’s in goal?', '<div class="lx-pick">' + list.map(function (p) {
        return '<button class="lx-p' + (p.id === gk ? ' sel' : '') + '" data-a="setGoalie" data-x="' + p.id + '"><b class="num">' + esc(jerseyOf(p)) + '</b><span>' + esc(shortName(p)) + '</span><small>' + (gkN[p.id] ? 'G' : '') + '</small></button>';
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
    if (s.k === 'print') return sheet('Print this game', '<div class="stack">' +
      '<button class="btn pri" data-a="printReport" data-x="full">Whole report<small>Charts, box score and every section</small></button>' +
      '<button class="btn" data-a="printReport" data-x="box">Box score only<small>The score, box score, goalies and scoring order, without the charts</small></button></div>', '', 'sm');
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
    // The full report (not the live Box sheet) adds the graphics from js/lax-report.js.
    var full = !opts.live, RP = window.SBLaxReport, S = X.gameStory(g, c), rctx = { us: us, them: them, usPlain: meta.team.name, themPlain: g.opponent, girls: gl, rules: r,
      name: function (id) { return nameFor(gp(g, id), opts.names); }, link: !opts.file };
    if (full) h.push(RP.performers(g, c, rctx) + RP.keyNumbers(g, c, S, rctx));
    // Line score
    h.push('<div class="lr-sec"><h3>Score by ' + (r.periods === 2 && !r.openEnded ? 'half' : 'quarter') + '</h3><table class="st lr-line"><thead><tr><th class="l"></th>');
    for (var q = 1; q <= nq; q++) h.push(th(X.periodLabel(q, r)));
    h.push(th('T') + '</tr></thead><tbody>');
    [['us', us], ['them', them]].forEach(function (x) {
      h.push('<tr><td class="l nm b">' + x[1] + '</td>' + c.byQ[x[0]].map(function (n) { return td(n); }).join('') + td(c.score[x[0]], 'b') + '</tr>');
    });
    h.push('</tbody></table></div>');
    if (full) h.push(RP.flowChart(g, c, S, rctx) + RP.periodSection(g, c, S, rctx) + RP.shotsSection(g, c, S, rctx) + RP.battle(g, c, S, rctx) + RP.contributions(g, c, S, rctx));
    // Team numbers (the live Box sheet; the full report has them as key numbers and charts)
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
    if (!full) h.push('<div class="lr-sec"><h3>' + us + ' team</h3><div class="lr-kv">' + rows.map(function (x) { return '<div><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('') + '</div></div>');
    // Box score: everyone with a play, most points first.
    var ids = Object.keys(c.lines).filter(function (id) { var l = c.lines[id]; return l.g || l.a || l.sh || l.gb || l.ct || l.to || l.fow || l.fol || l.dc || l.pen || l.sv || l.ga; });
    ids.sort(function (a, b) { var la = c.lines[a], lb = c.lines[b]; return X.pts(lb) - X.pts(la) || lb.g - la.g || R.byJersey(gp(g, a) || {}, gp(g, b) || {}); });
    h.push('<div class="lr-sec"><h3>' + us + ' box score</h3>');
    if (!ids.length) h.push('<p class="note">No player stats yet.</p>');
    else {
      h.push('<div class="tw"><table class="st lr-box"><thead><tr>' + th('Player', '', 'l') + th('G', 'Goals') + th('A', 'Assists') + th('PTS', 'Points: goals + assists') + th('SH', 'Shots (goals included)') +
        th('SOG', 'Shots on goal: goals + saved') + th('GB', 'Ground balls') + th('CT', 'Caused turnovers') + th('TO', 'Turnovers') +
        (gl ? th('DC', 'Draw controls') + th('FP', 'Free positions: scored / taken') : th('FO', 'Faceoffs won–lost')) + (gl ? th('Cards') : th('PIM', 'Penalty minutes')) + th('GS', 'Game Score, 0–100: tap to see how it was worked out') + '</tr></thead><tbody>');
      var tot = X.emptyLine();
      ids.forEach(function (id) {
        var l = c.lines[id], p = gp(g, id); tot = X.addLines(tot, l);
        h.push('<tr' + (opts.file ? '' : ' class="tap" data-a="go" data-x="#player/' + id + '"') + '><td class="l nm">' + esc(nameFor(p, opts.names)) + '</td>' + td(z(l.g), l.g ? 'b' : '') + td(z(l.a)) + td(z(X.pts(l)), 'b') + td(z(l.sh)) + td(z(l.sog)) +
          td(z(l.gb)) + td(z(l.ct)) + td(z(l.to)) + (gl ? td(z(l.dc)) + td(l.fpa ? l.fpg + '/' + l.fpa : '<span class="z">–</span>') : td(l.fow + l.fol ? l.fow + '–' + l.fol : '<span class="z">–</span>')) +
          (gl ? td(cardsOf(l) || '<span class="z">–</span>') : td(l.pim ? X.fmtMin(l.pim) : '<span class="z">–</span>')) + '<td class="l">' + ST.impChip(X.gameScore(l)) + '</td></tr>');
      });
      h.push('<tr class="tot"><td class="l">Team</td>' + td(t.g) + td(t.a) + td(t.g + t.a) + td(t.sh) + td(t.sog) + td(t.gb) + td(t.ct) + td(t.to) +
        (gl ? td(t.dc) + td(t.fpa ? t.fpg + '/' + t.fpa : '–') : td(t.fow + '–' + t.fol)) + (gl ? td(cardsOf(t) || '–') : td(X.fmtMin(t.pim))) + td('') + '</tr></tbody></table></div>');
      if (!opts.file) h.push('<p class="no-print gsx-link"><button class="btn sm" data-a="go" data-x="#gamescore/' + g.id + '">How Game Score is worked out ›</button></p>');
    }
    h.push('</div>');
    if (full) h.push(RP.assists(g, c, S, rctx));
    // Goalies
    var gks = Object.keys(c.goalies);
    if (gks.length) {
      h.push('<div class="lr-sec"><h3>Goalies</h3><table class="st"><thead><tr>' + th('Goalie', '', 'l') + th(r.periods === 2 ? 'HALVES' : 'QTRS', 'Periods in goal') + th('SV', 'Saves') + th('GA', 'Goals against') + th('SOG', 'Their shots on goal faced: saves + goals against') + th('SV%', 'Save percentage: saves ÷ shots on goal') + '</tr></thead><tbody>' +
        gks.map(function (id) { var x = c.goalies[id]; return '<tr><td class="l nm">' + esc(nameFor(gp(g, id), opts.names)) + '</td>' + td(x.gq) + td(x.sv) + td(x.ga) + td(x.sv + x.ga) + td(X.fmtSv(x.sv, x.ga), 'b') + '</tr>'; }).join('') + '</tbody></table>' +
        (full ? RP.goalieBars(g, c, S, rctx) : '') + '</div>');
    }
    // Their goals by number
    var nums = Object.keys(c.opp).sort(function (a, b) { return (a === '') - (b === '') || c.opp[b].g - c.opp[a].g || +a - +b; });
    if (full) h.push('<div class="lr-sec"><h3>' + them + ' goals <small>by number</small></h3>' + (nums.length ? RP.theirScorers(g, c, S, rctx) : '<p class="note">No goals.</p>') + '</div>');
    else h.push('<div class="lr-sec"><h3>' + them + ' goals</h3>' + (nums.length ? '<table class="st"><thead><tr>' + th('Player', '', 'l') + th('G') + th('When', '', 'l') + '</tr></thead><tbody>' +
      nums.map(function (n) { return '<tr><td class="l nm">' + (n ? '#' + esc(n) : 'Number not recorded') + '</td>' + td(c.opp[n].g, 'b') + '<td class="l">' + c.opp[n].q.map(function (q) { return X.periodLabel(q, r); }).join(', ') + '</td></tr>'; }).join('') +
      '</tbody></table>' : '<p class="note">No goals.</p>') + '</div>');
    h.push(RP.penalties(g, c, S, rctx));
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

  // The report's heading, laid out like basketball's: our logo, "Final · Home", the score with the winner in blue,
  // their logo, and the date and place on the right.
  function reportHead(g, c, forFile) {
    var r = c.rules, live = g.status !== 'final', us = c.score.us, them = c.score.them;
    var logo = forFile ? L.logoData(LOGO) : LOGO, ol = L.oppLogo(g.opponent), olog = ol ? (forFile ? L.logoData(ol) : ol) : '';
    var ot = !r.openEnded && g.quarter > r.periods ? g.quarter - r.periods : 0;
    var status = (g.type === 'scrimmage' ? 'Scrimmage · ' : '') + (live ? 'In progress · ' + X.periodLabel(g.quarter, r) : 'Final' + (ot ? (ot === 1 ? ' / OT' : ' / ' + ot + 'OT') : ''));
    return '<header class="lr-hd"><img class="lr-logo" src="' + (logo || LOGO) + '" alt=""><div class="lr-title"><div class="lr-eyebrow">' + esc(status) + ' · ' +
      (g.homeAway === 'away' ? 'Away' : 'Home') + ' · ' + esc(TEAM.label) + '</div><h1><span class="' + (us > them ? 'win' : '') + '">' + esc(meta.team.name) + ' ' + us +
      '</span><span class="vs">–</span><span class="' + (them > us ? 'win' : '') + '">' + them + ' ' + esc(g.opponent) + '</span></h1></div>' +
      (olog ? '<img class="lr-ologo" src="' + olog + '" alt="">' : '<span class="lr-ologo ini">' + esc(L.oppInitials(g.opponent)) + '</span>') +
      '<div class="lr-when"><b>' + esc(fmtDate(g.date)) + '</b>' + esc(g.location || '') + '</div></header>';
  }
  // The report's page works like basketball's: the score in the title, a bar with the names switch and the game's
  // buttons, the lock note and the release bar, then the report itself.
  function reportTitle(g) {
    var sc = scoreOf(g);
    return (g.type === 'scrimmage' ? 'Scrimmage: ' : '') + meta.team.name + ' ' + sc.us + ', ' + g.opponent + ' ' + sc.them + ' — ' + fmtDate(g.date);
  }
  function phoneNow() { return Math.min(window.innerWidth, window.innerHeight) < 520; }
  function relWhen(t) {
    var d = new Date(t), hr = d.getHours();
    return R.fmtDate(d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2)).replace(/, \d{4}$/, '') + ', ' + ((hr % 12) || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + (hr < 12 ? ' AM' : ' PM');
  }
  function releaseBar(g) {
    var r = meta.released && meta.released[g.id], canEdit = !viewer;
    if (r) return '<div class="rel-bar on no-print"><span class="dot"></span><span><b>Released to players</b> · ' + esc(relWhen(r.at || r)) + '</span>' +
      (canEdit ? '<button class="btn sm ghost" data-a="release" data-x="off">Revoke</button>' : '') + '</div>';
    return '<div class="rel-bar no-print"><span class="dot"></span><span><b>Hidden from players.</b> Player accounts can’t see this game or its stats' +
      (g.status === 'final' ? '' : ' (including live)') + ' until it’s released.</span>' +
      (canEdit ? '<button class="btn sm pri" data-a="release" data-x="on">Release to players</button>' : '') + '</div>';
  }
  screens.report = function () {
    var g = gameById(route.id);
    if (!g) { setTimeout(function () { go('#home'); }, 0); return ''; }
    if (locked(g)) return pageHead('Not released yet', backBtn('#home', 'Home'), '') +
      '<div class="pg-bd"><div class="empty-state">The stats for this game haven’t been released yet.<br>They’ll show up here once your coach releases them.</div></div>';
    var c = X.computeGame(g), live = g.status !== 'final', h = [];
    var names = ui.reportNames || meta.settings.names || 'first', watch = live && (playerAcct || phoneNow() || !canScore() || viewOnly(g));
    h.push(pageHead(esc(reportTitle(g)), backBtn(live && !watch ? '#game/' + g.id : '#home', live && !watch ? 'Game' : 'Home'), ''));
    if (watch) h.push('<p class="live-note no-print"><i></i>Live · updates by itself as the game is scored</p>');
    h.push('<div class="rpt-bar no-print">');
    h.push('<div class="seg" style="height:2.6rem;flex:0 0 18rem"><button data-a="repNames" data-x="jersey" class="' + (names === 'jersey' ? 'on' : '') + '">Jersey only</button>' +
      '<button data-a="repNames" data-x="first" class="' + (names === 'first' ? 'on' : '') + '">First name</button>' +
      '<button data-a="repNames" data-x="full" class="' + (names === 'full' ? 'on' : '') + '">Full name</button></div>');
    h.push('<span class="sp"></span>');
    var lockedNow = gameLocked(g) && !testMode;
    if (playerAcct) {}
    else if (lockedNow) h.push('<span class="lock-tag" title="Finished games can only be changed or deleted in the database">Locked</span>');
    else if (canScore()) h.push('<button class="btn sm danger' + (ui.tt === 'del' + g.id ? ' armed' : '') + '" data-a="deleteGame" data-x="' + g.id + '">' + (ui.tt === 'del' + g.id ? 'Confirm delete' : 'Delete game') + '</button>');
    if (playerAcct || watch) {}
    else if (live) h.push('<button class="btn sm pri" data-a="go" data-x="#game/' + g.id + '">Back to game</button>');
    else if (!lockedNow && canScore()) h.push('<button class="btn sm ghost" data-a="reopen">Reopen game</button>');
    h.push('<button class="btn sm" data-a="showLog">Play log</button>');
    h.push('<button class="btn sm" data-a="printReportPick">Print</button>');
    h.push('<button class="btn sm" data-a="saveFile">Save file</button>');
    if (SHARE_FILES) h.push('<button class="btn sm" data-a="shareReport">Share file</button>');
    if (!playerAcct) {
      h.push('<button class="btn sm" data-a="publish">' + (g.publishedUrl ? 'Update link' : 'Publish link') + '</button>');
      h.push('<button class="btn sm pri" data-a="emailReport">Email</button>');
    }
    h.push('</div>');
    if (!live && !playerAcct) {
      var lt = new Date((g.ended || 0) + LOCK_AFTER), lh = lt.getHours();
      h.push('<p class="pub no-print">' + (lockedNow ? 'This game is locked: finished games can’t be reopened, changed or deleted from any tablet, so nothing can wipe them by accident. A correction has to be made in the database.'
        : testMode ? 'Test mode: nothing here is kept.' : 'You can still reopen or delete this game until ' + ((lh % 12) || 12) + ':' + ('0' + lt.getMinutes()).slice(-2) + (lh < 12 ? ' AM' : ' PM') + '. After that it locks for good.') + '</p>');
    }
    if (g.publishedUrl) h.push('<p class="pub no-print">Published: <b>' + esc(g.publishedUrl) + '</b></p>');
    if (!playerAcct) h.push(releaseBar(g));
    h.push('<div class="pg-bd lr-wrap"><div class="lr-card">' + reportHead(g, c) + gameStatsHtml(g, c, { names: names }) + '</div></div>');
    return h.join('');
  };
  actions.repNames = function (x) { ui.reportNames = x; render(); };
  actions.goBack = function () { if (history.length > 1) history.back(); else go('#home'); };

  // ----- How Game Score works (#gamescore, or #gamescore/<gameId>~<playerId> to open on one player's game) -----
  // Like basketball's page: the formula in short, one player's game worked out step by step, the scale and every part.
  function gsxGames() { return releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final' || (g.events || []).length; }); }
  // Everyone in a game (the game's roster and anyone with a play), best Game Score first.
  function gsxPlayers(g) {
    var c = X.computeGame(g), seen = {}, out = [];
    (g.roster || []).map(function (p) { return p.id; }).concat(Object.keys(c.lines)).forEach(function (id) {
      if (!id || seen[id]) return;
      seen[id] = true;
      var l = c.lines[id] || X.emptyLine(), raw = X.gsRaw(l);
      out.push({ id: id, p: player(id) || findInGames(id), l: l, raw: raw, gs: X.gsOf(raw) });
    });
    return out.sort(function (a, b) { return b.raw - a.raw; });
  }
  function gsxGameLabel(g) {
    return (g.homeAway === 'away' ? '@ ' : 'vs ') + (g.opponent || 'Opponent') + (g.date ? ' · ' + g.date : '') +
      (g.status !== 'final' ? ' · live' : g.type === 'scrimmage' ? ' · scrimmage' : '');
  }
  // The game and player in the address, else the signed-in player's latest game, else the latest game's best Game Score.
  function gsxState() {
    var list = gsxGames(), bits = (route.id || '').split('~'), g = bits[0] ? gameById(bits[0]) : null, pid = bits[1] || null, me = myPlayer();
    if (g && locked(g)) g = null;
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
  function gsxPick(which, v) {
    var cur = gsxState(), gid = which === 'g' ? v : cur.g && cur.g.id, pid = which === 'p' ? v : null;
    route.id = gid ? gid + (pid ? '~' + pid : '') : null;
    try { history.replaceState(null, '', '#gamescore' + (route.id ? '/' + route.id : '')); } catch (e) {}
    render();
  }
  function n2(v) { return (Math.round(v * 100) / 100).toFixed(2); }
  function gsxSigned(v) { return (v < 0 ? '−' : '+') + n2(Math.abs(v)); }
  // "2 × 1.00 + 2 × 0.95 + 0.90": each play's value, runs of the same value grouped.
  function gsxSteps(steps) {
    var out = [], i = 0;
    while (i < steps.length) { var j = i; while (j < steps.length && steps[j] === steps[i]) j++; out.push((j - i > 1 ? (j - i) + ' × ' : '') + n2(steps[i])); i = j; }
    return out.join(' + ');
  }
  function gsxFmt(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  screens.gamescore = function () {
    var gl = girls(), h = [pageHead('How Game Score works', '<button class="back" data-a="goBack">‹ Back</button>', '')];
    h.push('<div class="pg-bd gsx">');
    h.push('<h2>In short</h2><p>Game Score sums up <b>one game</b> in a number from 0 to 100, like basketball’s.</p><ul class="gsx-list">' +
      '<li>Good plays add to a <b>raw score</b>; missed shots, turnovers, ' + (gl ? 'goals against and cards' : 'lost faceoffs, goals against and penalties') + ' take away.</li>' +
      '<li>Good plays are worth a little less the more a player piles up in one game, and mistakes cost a little more each time, so an all-around game scores higher than one stat run up.</li>' +
      '<li><b>Game Score = 7 × raw + ' + X.GS_BASE + '</b>, kept between 0 and 100. A game with nothing on either side is 40 (“Average”); a raw score of about 8.6 or more is 100, and −5.7 or less is 0.</li>' +
      '<li>A season Game Score is the <b>average of each game’s score</b>, never the formula run on season totals.</li></ul>');

    var st = gsxState(), g = st.g;
    h.push('<h2>Work it out for a game</h2>');
    if (!g) h.push('<p class="note">No games this season yet. Once a game has been scored, pick it here to see each player’s Game Score step by step.</p>');
    else {
      var row = null;
      st.rows.forEach(function (r) { if (r.id === st.pid) row = r; });
      h.push('<div class="form gsx-pick"><div class="fld"><label for="gsx-g">Game</label><select id="gsx-g" data-gsx="g">' + st.list.map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x === g ? ' selected' : '') + '>' + esc(gsxGameLabel(x)) + '</option>';
      }).join('') + '</select></div><div class="fld"><label for="gsx-p">Player</label><select id="gsx-p" data-gsx="p">' + st.rows.map(function (r) {
        return '<option value="' + esc(r.id) + '"' + (r.id === st.pid ? ' selected' : '') + '>' + esc(pTag(r.p) || 'Player') + ' · ' + gsxFmt(r.gs) + '</option>';
      }).join('') + '</select></div></div>');
      if (!row) h.push('<p class="note">Nobody has played in this game yet.</p>');
      else {
        var parts = X.gsParts(row.l), lv = X.gsLevel(row.gs), sc0 = X.GS_MULT * row.raw + X.GS_BASE;
        h.push('<div class="gsx-scroll"><table class="st gsx-t"><thead><tr><th class="l">Part</th><th>Count</th><th class="l">Working</th><th>Adds</th></tr></thead><tbody>' +
          (parts.length ? parts.map(function (r) {
            var how = r.steps ? (r.v < 0 ? '−(' + gsxSteps(r.steps) + ')' : gsxSteps(r.steps)) : r.n + ' × −' + n2(r.each);
            if (r.k === 'miss') how += ' · ' + (row.l.sh || 0) + ' shots − ' + (row.l.g || 0) + ' goals';
            return '<tr><td class="l nm">' + esc(r.label) + '</td><td>' + (r.k === 'pim' ? X.fmtMin(r.n) : r.n) + '</td><td class="l wk">' + esc(how) + '</td><td class="b ' + (r.v < 0 ? 'neg' : 'pos') + '">' + gsxSigned(r.v) + '</td></tr>';
          }).join('') : '<tr><td class="l nm" colspan="4">No stats in this game.</td></tr>') +
          '</tbody><tfoot><tr><td class="l nm" colspan="3">Raw score</td><td class="b">' + n2(row.raw).replace('-', '−') + '</td></tr></tfoot></table></div>');
        h.push('<p class="gsx-res">7 × ' + n2(row.raw).replace('-', '−') + ' + ' + X.GS_BASE + ' = ' + gsxFmt(sc0).replace('-', '−') +
          (sc0 > 100 ? ', kept at 100' : sc0 < 0 ? ', kept at 0' : '') + '</p>');
        h.push('<div class="gsx-final"><span>Game Score</span><span class="gsv gs-' + lv.cls + '">' + gsxFmt(row.gs) + '</span><b>' + lv.label + '</b></div>');
        h.push('<p><button class="btn sm" data-a="go" data-x="#report/' + g.id + '">Open this game’s report ›</button></p>');
      }
    }

    var sc = X.GS_SCALE;
    h.push('<h2>The scale</h2><table class="st gsx-scale"><tbody>' + sc.map(function (b, i) {
      return '<tr><td class="l"><span class="gsv gs-' + b[2] + '">' + b[1] + '</span></td><td class="l nm">' + (i === 0 ? b[0] + ' to 100' : b[0] + ' to ' + (sc[i - 1][0] - 1)) + '</td></tr>';
    }).join('') + '</tbody></table>');

    // Every part of the formula, from the tables in js/lax-core.js.
    function plus(r) { return n2(r[2]) + ' each for the first ' + r[4] + ', then ' + n2(r[3]) + ' less for each ' + r[4] + ' after that, down to ' + n2(r[5]); }
    function minus(r) { return '−' + n2(r[2]) + ' for the first, each one after costs ' + n2(r[3]) + ' more, up to −' + n2(r[4]) + ' each'; }
    var skip = gl ? { fow: 1, pim: 1 } : { dc: 1, gc: 1, yc: 1, rc: 1 };
    var F = [];
    X.GS_PLUS.forEach(function (r) { if (!skip[r[0]]) F.push([r[1], 0, plus(r)]); });
    X.GS_MINUS.forEach(function (r) {
      if (gl && r[0] === 'fol') return;
      F.push([r[1], 1, minus(r) + (r[0] === 'miss' ? ' (every shot that didn’t score: saved, wide, off the post or blocked)' : r[0] === 'ga' ? ' (the goalie in net only)' : '')]);
    });
    X.GS_FLAT.forEach(function (r) { if (!skip[r[0]]) F.push([r[1], 1, '−' + n2(r[2]) + ' each' + (r[0] === 'pim' ? ' (a 30-second technical is −0.20)' : '')]); });
    h.push('<h2>Every part of the formula</h2><div class="gsx-scroll"><table class="st gsx-f"><thead><tr><th class="l">Stat</th><th class="l">What each one is worth in a game</th></tr></thead><tbody>' + F.map(function (r) {
      return '<tr><td class="l nm"><b>' + r[0] + '</b></td><td class="l nm wk ' + (r[1] ? 'neg' : 'pos') + '">' + r[2] + '</td></tr>';
    }).join('') + '</tbody></table></div>');
    h.push('<p class="note">The count restarts every game. Every goal counts the same, man-up, man-down or ' + (gl ? 'on a free position' : 'even') + ', and every assist counts. ' +
      'Saves and goals against go to the goalie in net. Clears, timeouts' + (gl ? ', lost draws' : '') + ' and the man-up switch don’t count for anyone.</p>');
    h.push('</div>');
    return h.join('');
  };
  // Web Share with files (Chrome on Android, Safari on iPad; needs https), as in basketball.
  var SHARE_FILES = (function () { try { return !!window.File && !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'report.html', { type: 'text/html' })] })); } catch (e) { return false; } })();
  actions.shareReport = function () {
    var g = gameById(route.id); if (!g) return;
    var f = new File([standalone(g)], reportFileName(g), { type: 'text/html' });
    navigator.share({ files: [f], title: reportTitle(g) })['catch'](function () {});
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
  actions.printPage = function () { document.documentElement.classList.remove('print-stats'); window.print(); };
  // Print: the whole report, or just the box score on one sheet (like basketball's Print picker).
  actions.printReportPick = function () { ui.sheet = { k: 'print' }; render(); };
  actions.printReport = function (x) {
    var g = gameById(route.id); if (!g) return;
    ui.sheet = null; render();
    if (x !== 'box') return setTimeout(actions.printPage, 60);
    var c = X.computeGame(g), root = document.getElementById('print-root');
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root); }
    root.innerHTML = '<div class="lr-card">' + reportHead(g, c, true) + gameStatsHtml(g, c, { live: true, names: ui.reportNames }) + '</div>';
    document.documentElement.classList.add('print-stats');
    setTimeout(function () { window.print(); }, 60);
  };
  function randomId(n) {
    var chars = 'abcdefghijkmnpqrstuvwxyz23456789', out = '', bytes = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    for (var i = 0; i < n; i++) out += chars.charAt(bytes[i] % chars.length);
    return out;
  }
  // Publish link: the saved report file goes to the reports worker (the one basketball uses) under a long random id.
  actions.publish = function () {
    var g = gameById(route.id), s = meta.settings; if (!g) return;
    var base = String(s.publishUrl || '').replace(/\/+$/, '');
    if (testMode) { toast('Test mode: nothing is published.'); return; }
    if (!base) { toast('Add a publish address in Settings first.'); return; }
    if (!navigator.onLine) { toast('No connection. Publish when you’re back on Wi-Fi.'); return; }
    if (!confirmed) return ask({ title: g.publishedUrl ? 'Update the published report?' : 'Publish this report?', ok: g.publishedUrl ? 'Update' : 'Publish', body: '<p class="note">Anyone with the link can open it. The link is long and random and isn’t listed or searchable.</p>' }, 'publish');
    if (!g.publishId) g.publishId = randomId(22);
    var xhr = new XMLHttpRequest();
    xhr.open('PUT', base + '/r/' + g.publishId);
    xhr.setRequestHeader('Content-Type', 'text/html; charset=utf-8');
    if (s.publishKey) xhr.setRequestHeader('Authorization', 'Bearer ' + s.publishKey);
    xhr.timeout = 20000;
    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        g.publishedUrl = base + '/r/' + g.publishId;
        saveGame(g); toast('Published. Tap Email to send the link.'); render();
      } else toast('Publish failed (' + xhr.status + '). Check the address and key in Settings.');
    };
    xhr.onerror = xhr.ontimeout = function () { toast('Publish failed: no response from the server.'); };
    toast('Publishing…');
    xhr.send(standalone(g));
  };
  function standalone(g) {
    var c = X.computeGame(g);
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(meta.team.name + ' vs ' + g.opponent + ' · ' + fmtDate(g.date)) + '</title>' +
      '<style>' + FILE_CSS + '</style></head><body class="lr-file"><div class="lr-card">' + reportHead(g, c, true) + gameStatsHtml(g, c, { file: true, names: ui.reportNames }) + '</div>' +
      '<p class="lr-foot">' + esc(meta.team.name + ' ' + TEAM.label) + ' scorebook</p></body></html>';
  }
  actions.saveFile = function () {
    var g = gameById(route.id); if (!g) return;
    download(reportFileName(g), standalone(g));
  };
  function reportFileName(g) { return slug(meta.team.short || meta.team.name) + '-lax-vs-' + slug(g.opponent) + '-' + g.date + '.html'; }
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
    if (g.publishedUrl) lines.push('', 'Full report: ' + g.publishedUrl);
    location.href = 'mailto:?subject=' + encodeURIComponent(meta.team.name + ' ' + TEAM.short + ' vs ' + g.opponent + ' ' + c.score.us + '-' + c.score.them) + '&body=' + encodeURIComponent(lines.join('\n'));
  };

  // ---------- Season stats ----------
  var CATS = {
    g: ['Goals', function (l) { return l.g; }], a: ['Assists', function (l) { return l.a; }], pts: ['Points', function (l) { return X.pts(l); }],
    gb: ['Ground balls', function (l) { return l.gb; }], ct: ['Caused turnovers', function (l) { return l.ct; }], sv: ['Saves', function (l) { return l.sv; }],
    sh: ['Shots', function (l) { return l.sh; }], fow: ['Faceoffs won', function (l) { return l.fow; }], dc: ['Draw controls', function (l) { return l.dc; }],
    imp: ['Game Score a game', null]
  };
  function leaderCards(S, keys, n) {
    var ps = seasonPlayers();
    return '<div class="lx-leaders">' + keys.map(function (k) {
      var f = CATS[k][1], list = ps.map(function (p) {
        var s = S.players[p.id]; if (!s || !s.gp) return null;
        var v = k === 'imp' ? Math.round(s.games.reduce(function (a, x) { return a + X.gameScore(x.line); }, 0) / s.gp * 10) / 10 : f(s.line);
        return v > 0 ? { p: p, v: v } : null;
      }).filter(Boolean).sort(function (a, b) { return b.v - a.v; }).slice(0, n || 5);
      return '<div class="lx-ld"><h4>' + CATS[k][0] + '</h4>' + (list.length ? '<ol>' + list.map(function (x) {
        return '<li><button data-a="go" data-x="#player/' + x.p.id + '"><span>' + esc(pTag(x.p)) + '</span><b class="num">' + x.v + '</b></button></li>';
      }).join('') + '</ol>' : '<p class="note">—</p>') + '</div>';
    }).join('') + '</div>';
  }
  // Which finished games the stats cover. Scrimmages only count under their own filter.
  var ST = window.SBLaxStats;
  var STAT_FILTERS = [['all', 'All games'], ['home', 'Home'], ['away', 'Away'], ['wins', 'Wins'], ['losses', 'Losses'],
    ['last5', 'Last 5 games'], ['last10', 'Last 10 games'], ['scrim', 'Scrimmages']];
  function statFilter() { return ui.statFilter || 'all'; }
  function statFilterLabel() { var f = statFilter(), l = 'All games'; STAT_FILTERS.forEach(function (x) { if (x[0] === f) l = x[1]; }); return l; }
  function statGames() {
    var f = statFilter(), done = releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final'; });
    if (f === 'scrim') return done.filter(function (g) { return g.type === 'scrimmage'; });
    var list = done.filter(function (g) { return g.type !== 'scrimmage'; });
    function margin(g) { var s = scoreOf(g); return s.us - s.them; }
    if (f === 'home') return list.filter(function (g) { return g.homeAway !== 'away'; });
    if (f === 'away') return list.filter(function (g) { return g.homeAway === 'away'; });
    if (f === 'wins') return list.filter(function (g) { return margin(g) > 0; });
    if (f === 'losses') return list.filter(function (g) { return margin(g) < 0; });
    if (f === 'last5' || f === 'last10') return list.slice(0, f === 'last5' ? 5 : 10);   // seasonGames is newest first
    return list;
  }
  // A player no longer on the roster, from a game's roster snapshot.
  function findInGames(id) {
    for (var i = 0; i < games.length; i++) { var p = find(games[i].roster || [], id); if (p) return p; }
    return null;
  }
  function statsCtx() {
    return {
      teamName: meta.team.name, season: season().name || '', filter: statFilterLabel(), players: seasonPlayers(),
      find: function (id) { return player(id) || findInGames(id); }, name: shortName, jersey: jerseyOf, full: fullName,
      pos: function (p) { return roleCounts('goalie')[p.id] ? 'Goalie' : 'Player'; }, link: true, girls: girls(), rules: meta.settings.rules,
      logo: LOGO, oppLogo: L.oppLogo, sort: ui.statSort
    };
  }
  // ---------- Stats search ----------
  // A magnifier in the Stats and player-page headers grows into a search field. It finds players (name or number),
  // games (opponent or date), opponents' scouting pages, and stats: the index is read from the sheets themselves
  // (every column of every Players view, and every heading, list label and number label on the other tabs), so a
  // stat added to a sheet can be found without listing it here. On a sheet, typing a name also narrows its lists.
  var SQ_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M13 13l5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  var sqResults = [], sqIndex = null;
  function searchBox() {
    if (!ui.sqOpen) return '<button class="btn sm sq-btn" data-a="sqOpen" aria-label="Search players, stats and games" title="Search">' + SQ_ICON + '</button>';
    return '<div class="hd-search' + (ui.sqAnim ? ' grow' : '') + '"><span class="sq-ico">' + SQ_ICON + '</span>' +
      '<input id="stat-q" type="search" data-statq="1" placeholder="Players, stats, games…" autocomplete="off" value="' + esc(ui.statQ || '') + '" aria-label="Search stats">' +
      '<button class="sq-x" data-a="sqClose" aria-label="Close search">×</button><div class="sq-res" id="sq-res" hidden></div></div>';
  }
  function sqWords(q) { return String(q || '').toLowerCase().replace(/[’']/g, '').split(/\s+/).filter(Boolean); }
  // Other words people use for the same thing (each also finds the labels on the right).
  var SQ_SYN = { close: ['one-goal'], quarter: ['period'], quarters: ['period'], period: ['quarter'], half: ['period'], halves: ['period'],
    emo: ['man-up', 'man-down'], extra: ['man-up'], powerplay: ['man-up'], 'man': ['man-up', 'man-down'], gb: ['ground'], groundballs: ['ground'],
    ct: ['caused'], takeaways: ['caused'], to: ['turnover'], fo: ['faceoff', 'draw'], fos: ['faceoff', 'draw'], faceoff: ['draw'], faceoffs: ['draw'], draw: ['faceoff'], sv: ['save'], ga: ['goals against'], gaa: ['goals against'],
    pim: ['penalty minutes'], pen: ['penalt'], fouls: ['penalt'], dc: ['draw'], draws: ['draw', 'faceoff'], fp: ['free-position', 'free position'], pts: ['points'],
    g: ['goals'], a: ['assist'], sog: ['on goal'], wins: ['won', 'record'], losses: ['lost', 'record'], streak: ['run'], scoring: ['goals'], points: ['pts'], impact: ['game score'], gs: ['game score'], rating: ['game score'], ratings: ['game score'] };
  function sqHas(text, words) {
    text = String(text).toLowerCase().replace(/[’']/g, '');
    return words.every(function (w) { return text.indexOf(w) >= 0 || (SQ_SYN[w] || []).some(function (x) { return text.indexOf(x) >= 0; }); });
  }
  function labelText(el) {
    var c = el.cloneNode(true), sm = c.querySelectorAll('small, em, svg');
    for (var i = 0; i < sm.length; i++) sm[i].parentNode.removeChild(sm[i]);
    return c.textContent.replace(/\s+/g, ' ').trim();
  }
  function statIndex() {
    if (sqIndex) return sqIndex;
    var S = ST.compute(statGames(), seasonPlayers()), ctx = statsCtx(), out = [], seen = {};
    ctx.link = false;
    Object.keys(ST.VIEWS).forEach(function (v) {
      ST.playerCols(v, ctx).forEach(function (c) {
        if (c.k === 'gp' || seen[c.title]) return;
        seen[c.title] = 1;
        out.push({ kind: 'Stat', label: c.title + ' (' + c.lab + ')', words: c.title + ' ' + c.lab + ' ' + ST.viewLabel(v, ctx.girls), view: v, col: c.k });
      });
    });
    var box = document.createElement('div');
    statTabs().forEach(function (t) {
      if (t[0] === 'players') return;
      box.innerHTML = t[0] === 'opponents' ? ST.opponents(S, ctx, '') : ST[t[0]](S, ctx);
      var els = box.querySelectorAll('h2, h3, dt, .sx-kpis span, .lxs-pr .lab');
      for (var i = 0; i < els.length; i++) {
        var txt = labelText(els[i]);
        if (!txt || txt.length > 48 || /^\d/.test(txt) || seen[t[0] + '|' + txt.toLowerCase()]) continue;
        seen[t[0] + '|' + txt.toLowerCase()] = 1;
        out.push({ kind: t[1], label: txt, words: txt + ' ' + t[1], tab: t[0], focus: txt });
      }
      // Each line of the By period table ("Shots by quarter"), and each penalty type ("Slashing").
      var rows = box.querySelectorAll('.lrg-pt tbody td.l'), pword = (ctx.rules && ctx.rules.periods === 2) ? 'half' : 'quarter';
      for (var r = 0; r < rows.length; r++) {
        var lab = labelText(rows[r]) + ' by ' + pword;
        if (seen[t[0] + '|' + lab.toLowerCase()]) continue;
        seen[t[0] + '|' + lab.toLowerCase()] = 1;
        out.push({ kind: t[1], label: lab, words: lab + ' period', tab: t[0], focus: 'By period' });
      }
      var hs = box.querySelectorAll('h2');
      for (var k = 0; k < hs.length; k++) {
        var ht = labelText(hs[k]);
        if (!/by type$/.test(ht)) continue;
        var list = hs[k].nextElementSibling, whos = list ? list.querySelectorAll('.who') : [];
        for (var w = 0; w < whos.length; w++) out.push({ kind: t[1], label: labelText(whos[w]) + ' (' + ht.toLowerCase().replace(' by type', '') + ')', words: labelText(whos[w]) + ' penalty card', tab: t[0], focus: ht });
      }
    });
    box.innerHTML = '';
    sqIndex = out;
    return out;
  }
  function statSearchResults(q) {
    var words = sqWords(q), out = [], opps = {};
    if (!words.length) return out;
    seasonPlayers().forEach(function (p) {
      if (sqHas((p.num ? '#' + p.num + ' ' + p.num + ' ' : '') + (p.first || '') + ' ' + (p.last || ''), words)) out.push({ kind: 'Player', label: pTag(p) || 'Player', go: '#player/' + p.id });
    });
    // A number alone is a jersey number.
    if (/^#?\d+$/.test(String(q).trim())) return out.filter(function (r) { return r.label.indexOf('#' + String(q).trim().replace('#', '') + ' ') === 0; });
    // Stats whose name matches come before ones found only by their sheet's name.
    var named = [], other = [];
    statIndex().forEach(function (s) { if (sqHas(s.label, words)) named.push(s); else if (sqHas(s.words, words)) other.push(s); });
    out = out.concat(named, other);
    releasedOnly(seasonGames()).filter(function (g) { return g.status === 'final'; }).forEach(function (g) {
      var sc = scoreOf(g), d = fmtDate(g.date);
      if (!sqHas(g.opponent + ' ' + d + ' ' + (g.homeAway === 'away' ? 'away @' : 'home vs') + (g.type === 'scrimmage' ? ' scrimmage' : ''), words)) return;
      out.push({ kind: 'Game', label: (g.homeAway === 'away' ? '@ ' : 'vs ') + g.opponent + ' · ' + d.replace(/, \d{4}$/, '') + ' · ' +
        (sc.us > sc.them ? 'W ' : sc.us < sc.them ? 'L ' : 'T ') + sc.us + '–' + sc.them, go: '#report/' + g.id });
      if (g.type !== 'scrimmage' && !opps[g.opponent.toLowerCase()]) {
        opps[g.opponent.toLowerCase()] = 1;
        out.push({ kind: 'Scout', label: g.opponent + ': scouting', go: '#stats/opponents/' + encodeURIComponent(g.opponent) });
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
          return '<button data-a="sqGo" data-x="' + i + '"><small>' + esc(r.kind) + '</small><span>' + esc(r.label) + '</span></button>';
        }).join('') + (sqResults.length > 9 ? '<p>' + (sqResults.length - 9) + ' more: keep typing to narrow it down</p>' : '')
          : '<p>Nothing matches “' + esc(q) + '”.</p>';
      }
    }
    var sheet = document.querySelector('.sx-wrap');
    if (!sheet) return;
    var rows = sheet.querySelectorAll('.sx-t tbody tr:not(.tot), .sx-ldr li'), shown = 0, any = false;
    var narrowing = words.length && sqResults.some(function (r) { return r.kind === 'Player' || r.kind === 'Game' || r.kind === 'Scout'; });
    for (var i = 0; i < rows.length; i++) {
      var hit = !narrowing || sqHas(rows[i].textContent, words);
      rows[i].style.display = hit ? '' : 'none';
      any = true; if (hit) shown++;
    }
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
    var labels = sheet.querySelectorAll('.sx-t th, .sx-dl dt, .sx h2, .sx-ldr h3, .sx-kpis span');
    for (var j = 0; j < labels.length; j++) {
      var on = words.length && !narrowing && sqHas(labels[j].textContent, words);
      if (on) labels[j].classList.add('sq-hit'); else labels[j].classList.remove('sq-hit');
    }
  }
  // After jumping from the search: the stat's label (or players column) scrolled to and flashed.
  function focusStatLabel(text) {
    var all = document.querySelectorAll('.sx-wrap h2, .sx-wrap dt, .sx-wrap h3, .sx-wrap .sx-kpis span, .sx-wrap .lxs-pr .lab');
    for (var i = 0; i < all.length; i++) {
      if (labelText(all[i]).toLowerCase() === text.toLowerCase()) {
        var el = all[i].closest('.sx-dl > div') || all[i].closest('.sx-kpis > div') || all[i].closest('.sx-ldr') || all[i].closest('.lxs-pr') || all[i];
        el.scrollIntoView({ block: 'center' });
        el.classList.add('sq-flash');
        setTimeout(function () { el.classList.remove('sq-flash'); }, 2800);
        return true;
      }
    }
    return false;
  }
  function focusStatCol(k) {
    var btn = document.querySelector('.sx-players th button[data-x="' + k + '"]');
    if (!btn) return false;
    var th = btn.parentNode, idx = th.cellIndex, table = th.closest('table'), box = table && table.closest('.tw');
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
  actions.sqGo = function (x) {
    var r = sqResults[+x];
    if (!r) return;
    ui.statQ = ''; ui.sqOpen = false;
    if (r.go) return go(r.go);
    if (r.col) { ui.statView = r.view; ui.statSort = { k: r.col, dir: -1 }; ui.statFocus = { col: r.col }; return go('#stats/players'); }
    ui.statFocus = { label: r.focus };
    go('#stats/' + r.tab);
  };
  actions.sqOpen = function () {
    ui.sqOpen = true; ui.sqAnim = true; sqIndex = null;
    render();
    ui.sqAnim = false;
    var i = document.getElementById('stat-q'); if (i) i.focus();
    setTimeout(function () { var el = document.querySelector('.hd-search.grow'); if (el) el.classList.remove('grow'); }, 300);
  };
  actions.sqClose = function () {
    var el = document.querySelector('.hd-search');
    function done() { ui.sqOpen = false; ui.statQ = ''; render(); }
    if (el && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.classList.add('shrink'); setTimeout(done, 170); } else done();
  };
  actions.sqClear = function () { ui.statQ = ''; var i = document.getElementById('stat-q'); if (i) i.value = ''; applyStatSearch(false); };
  app.addEventListener('input', function (ev) {
    if (ev.target.getAttribute && ev.target.getAttribute('data-statq')) { ui.statQ = ev.target.value; applyStatSearch(true); }
  });
  app.addEventListener('keydown', function (ev) {
    if (!ev.target.getAttribute || !ev.target.getAttribute('data-statq')) return;
    if (ev.key === 'Enter') { ev.preventDefault(); if (sqResults.length) actions.sqGo('0'); }
    else if (ev.key === 'Escape') { ev.stopPropagation(); actions.sqClose(); }
  });
  app.addEventListener('focusin', function (ev) { if (ev.target.getAttribute && ev.target.getAttribute('data-statq') && ui.statQ) applyStatSearch(true); });
  app.addEventListener('focusout', function (ev) {
    if (!ev.target.getAttribute || !ev.target.getAttribute('data-statq')) return;
    setTimeout(function () { var b = document.getElementById('sq-res'); if (b && document.activeElement !== ev.target) b.hidden = true; }, 200);
  });

  function statTabs() {
    return [['overview', 'Overview'], ['team', 'Team'], ['players', 'Players'], ['goalies', 'Goalies'], ['possession', girls() ? 'Draws' : 'Faceoffs'],
      ['leaders', 'Leaders'], ['games', 'Game log'], ['opponents', 'Opponents']];
  }
  function filterSelect() {
    return '<label class="stat-filter"><span>Games</span><select data-statfilter="1">' + STAT_FILTERS.map(function (f) {
      return '<option value="' + f[0] + '"' + (statFilter() === f[0] ? ' selected' : '') + '>' + f[1] + '</option>';
    }).join('') + '</select></label>';
  }
  screens.stats = function () {
    var hp = (location.hash || '').slice(1).split('/'), tab = hp[1] || ui.statTab || 'overview', arg = hp[2] ? decodeURIComponent(hp.slice(2).join('/')) : '';
    if (!statTabs().some(function (t) { return t[0] === tab; })) tab = 'overview';
    ui.statTab = tab;
    var h = [pageHead(ui.sqOpen ? '' : 'Stats · ' + esc(season().name), backBtn('#home', 'Home'), searchBox() + '<button class="btn sm" data-a="printPage">Print</button>')];
    h.push('<div class="stat-bar no-print"><div class="seg stat-tabs lx-stat-tabs">' + statTabs().map(function (t) {
      return '<button class="' + (t[0] === tab ? 'on' : '') + '" data-a="go" data-x="#stats/' + t[0] + '">' + t[1] + '</button>';
    }).join('') + '</div>' + filterSelect() + '</div>');
    var view = ui.statView || 'pergame';
    if (tab === 'players') h.push('<div class="stat-bar sub no-print"><div class="seg stat-views lx-stat-tabs">' + Object.keys(ST.VIEWS).map(function (k) {
      return '<button data-a="statView" data-x="' + k + '" class="' + (view === k ? 'on' : '') + '">' + ST.viewLabel(k, girls()) + '</button>';
    }).join('') + '</div><span class="stat-hint">Tap a column to sort · tap a player for their page</span></div>');
    var S = ST.compute(statGames(), seasonPlayers()), ctx = statsCtx(), body;
    if (tab === 'players') body = ST.players(S, ctx, view);
    else if (tab === 'opponents') body = ST.opponents(S, ctx, arg);
    else body = ST[tab](S, ctx);
    h.push('<div class="sx-wrap">' + body + '</div>');
    return h.join('');
  };
  actions.statSort = function (k) { var s = ui.statSort || {}; ui.statSort = { k: k, dir: s.k === k ? -(s.dir || -1) : -1 }; render(); };
  actions.statView = function (v) { ui.statView = v; ui.statSort = null; render(); };
  actions.sortBy = function (k) { ui.sort = k; render(); };

  // ---------- Player page ----------
  screens.player = function () {
    var p = player(route.id) || findInGames(route.id);
    if (!p) { setTimeout(function () { go('#roster'); }, 0); return ''; }
    var ps = seasonPlayers(), i = -1;
    ps.forEach(function (x, k) { if (x.id === p.id) i = k; });
    var prev = i > 0 ? ps[i - 1] : null, next = i >= 0 && i < ps.length - 1 ? ps[i + 1] : null;
    var nav = (prev ? '<button class="btn sm" data-a="go" data-x="#player/' + prev.id + '">‹ ' + esc(jerseyOf(prev)) + '</button>' : '') +
      (next ? '<button class="btn sm" data-a="go" data-x="#player/' + next.id + '">' + esc(jerseyOf(next)) + ' ›</button>' : '') + searchBox() + '<button class="btn sm" data-a="printPage">Print</button>';
    var h = [pageHead(ui.sqOpen ? '' : esc(pTag(p)), backBtn('#stats/' + (ui.statTab || 'players'), 'Stats'), nav)];
    if (ps.length > 1) h.push('<nav class="pl-rail no-print" aria-label="Players"><div class="pl-strip">' + ps.map(function (x) {
      return '<button data-a="go" data-x="#player/' + x.id + '" class="' + (x.id === p.id ? 'on' : '') + '"><b>' + esc(jerseyOf(x)) + '</b><small>' + esc(shortName(x)) + '</small></button>';
    }).join('') + '</div></nav>');
    h.push('<div class="stat-bar no-print"><span class="stat-hint">Tap a game to open its report</span>' + filterSelect() + '</div>');
    h.push('<div class="sx-wrap">' + ST.player(ST.compute(statGames(), seasonPlayers()), statsCtx(), p.id) + '</div>');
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
  // ---------- View as ----------
  actions.viewAs = function (x) {
    if (!canViewAs(realRole) || viewingAs()) return;
    var sel = document.getElementById('va-player');
    viewAs = x === 'player' ? { role: 'player', id: (sel && sel.value) || '' } : { role: 'view' };
    try { sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(viewAs)); } catch (e) {}
    setViewer(realRole);
    toast('Now viewing as ' + (x === 'player' ? 'a player' : 'a coach') + '. Tap Back to my view to switch back.', 4000);
    go('#home');
  };
  actions.viewAsOff = function () {
    viewAs = null;
    try { sessionStorage.removeItem(VIEW_AS_KEY); } catch (e) {}
    setViewer(realRole);
    toast('Back to your own view.');
    go('#settings');
  };

  // ---------- Keep the screen on (Screen Wake Lock), as in basketball ----------
  // By default the whole time the app is open; Settings can limit it to games. The browser drops the lock when the
  // app is hidden, so it's asked for again on return and on any tap (some browsers only grant it right after a tap).
  var wakeLock = null, wakeRefused = false;
  function wantWake() {
    if (meta && meta.settings && meta.settings.keepAwake !== 'games') return true;
    if (route.name === 'game' || batt) return true;
    var g = route.name === 'report' && gameById(route.id);
    return !!(g && g.status !== 'final');
  }
  function wakeStatus() {
    if (!navigator.wakeLock) return 'This browser can’t keep the screen on' + (location.protocol === 'https:' ? '' : ' at this address — use the https one') +
      '. On iPad it needs iPadOS 16.4 or later (18.4 or later for the home-screen app).';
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
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') syncWake(); });
  document.addEventListener('click', function () { if (!wakeLock) syncWake(); }, true);

  // ---------- Practice scoring: a guided practice game (test mode) ----------
  // Each step is done when the game (or the screen) shows it happened; Skip moves on anyway. End leaves test mode.
  function practiceGame(name) {
    var ps = seasonPlayers().filter(function (p) { return p.num; });
    if (ps.length < 6) {
      ps = ['Avery', 'Blake', 'Casey', 'Drew', 'Emery', 'Finley', 'Gray', 'Hayden', 'Jordan', 'Kai'].map(function (n, i) { return { id: uid(), seasonId: meta.currentSeasonId, num: String(i * 3 + 1), first: n, last: name }; });
      ps.forEach(function (p) { meta.players.push(p); });
    }
    var gk = byRole(ps, 'goalie')[0] || ps[0];
    var g = { id: uid(), seasonId: meta.currentSeasonId, opponent: name, date: today(), location: '', homeAway: 'home', type: 'game', rules: X.copyRules(meta.settings.rules),
      quarter: 1, status: 'live', events: [], seq: 0, goalie: gk.id, emo: 'even', created: Date.now(), sport: 'lacrosse',
      roster: ps.map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; }), oppNums: ['2', '5', '7', '11', '14', '22', '23', '31'] };
    games.push(g);
    return g;
  }
  function tourSteps() {
    var gl = girls();
    function has(n, f) { return n.some(f); }
    return [
      { say: 'Tap a player card, then <b>GOAL</b>.', hi: '[data-a="act"][data-x="goal"]',
        done: function (g, n) { return has(n, function (e) { return e.tm === 'us' && e.t === 'goal'; }); } },
      { say: 'It asks <b>Assist?</b> Tap who passed it on the left, or <b>No assist</b>.', hi: '.lx-panel.ast .pn-big',
        done: function () { return !ui.prompt || ui.prompt.k !== 'ast'; } },
      { say: (gl ? 'Then the <b>draw</b>: <b>OURS</b> or <b>THEIRS</b>' : 'Then the <b>faceoff</b>: <b>WON</b> or <b>LOST</b>') + ' (who took it is optional), or Skip.', hi: '.lx-panel.fo .pn-big',
        done: function () { return !ui.prompt; } },
      { say: 'Now the other way round: tap <b>SAVED</b> first, then the player who shot.', hi: '[data-a="act"][data-x="saved"]',
        done: function (g, n) { return has(n, function (e) { return e.t === 'shot' && e.v === 'saved'; }); } },
      { say: 'Your goalie stopped one: tap <b>SAVE</b>. It goes to whoever is in goal.', hi: '[data-a="save"]',
        done: function (g, n) { return has(n, function (e) { return e.t === 'save'; }); } },
      { say: 'Their goal: tap <b>THEIR GOAL</b>, then their number (or skip), then the ' + (gl ? 'draw' : 'faceoff') + '.', hi: '[data-a="theirGoal"]',
        done: function (g, n) { return !ui.prompt && has(n, function (e) { return e.tm === 'them' && e.t === 'goal'; }); } },
      { say: 'Tap a player, then <b>GB</b> twice. After a ground ball the player stays picked (they have the ball), so the line at the bottom shows <b>(2)</b>.', hi: '[data-a="act"][data-x="gb"]',
        done: function (g, n) { return n.filter(function (e) { return e.t === 'gb'; }).length >= 2; } },
      { say: 'Tapped the wrong thing? Tap <b>Undo</b> (top right, or next to the last play).', hi: '[data-a="undo"]',
        done: function (g, n, t) { return g.events.length < t.base; } },
      { say: 'Open the <b>Play log</b> (bottom), look, then <b>Close</b> it. Any play can be removed there.', hi: '[data-a="sheet"][data-x="log"]',
        done: function (g, n, t) { if (ui.sheet && ui.sheet.k === 'log') t.seen = true; return t.seen && !ui.sheet; } }
    ];
  }
  actions.practiceTour = function () {
    if (!testMode) actions.testStart();
    var g = practiceGame('Practice');
    ui.tour = { gid: g.id, i: 0, base: 0, seen: false, steps: tourSteps() };
    go('#game/' + g.id);
  };
  // After each redraw: is the current step done? Then on to the next (one step per redraw).
  function tourCheck() {
    var t = ui.tour, g = gameById(t.gid);
    if (!g || route.name !== 'game' || route.id !== t.gid) return;
    var step = t.steps[t.i];
    if (step && step.done(g, g.events.slice(t.base), t)) {
      t.i++; t.base = g.events.length; t.seen = false;
      var f = app.querySelector('.tour');
      if (f) f.outerHTML = tourBox(g);
    }
    var hi = t.steps[t.i] && t.steps[t.i].hi;
    if (hi) Array.prototype.forEach.call(app.querySelectorAll(hi), function (el) { el.classList.add('tour-hi'); });
  }
  function tourBox() {
    var t = ui.tour, step = t.steps[t.i];
    if (!step) return '<div class="tour done"><span class="txt"><b>That’s it!</b> Player then stat, or stat then player; Undo and the Play log fix mistakes. Keep trying things, or end practice.</span>' +
      '<button class="btn sm pri" data-a="tourEnd">End practice</button></div>';
    return '<div class="tour"><span class="step">' + (t.i + 1) + ' / ' + t.steps.length + '</span><span class="txt">' + step.say + '</span>' +
      '<button class="btn sm ghost" data-a="tourSkip">Skip</button><button class="btn sm ghost" data-a="tourEnd">End</button></div>';
  }
  actions.tourSkip = function () { var g = gameById(ui.tour.gid); ui.tour.i++; ui.tour.base = g ? g.events.length : 0; ui.tour.seen = false; render(); };
  actions.tourEnd = function () { ui.tour = null; location.hash = '#settings'; reloadNow(); };

  // ---------- Battery test (as in basketball) ----------
  // Plays a pretend game in test mode for as long as a real one with an overtime takes: each period at about 1.5 ×
  // its clock minutes (stoppages), short breaks, a 10-minute halftime and an overtime, a play every 8 seconds while
  // the ball is live and the screen kept on. Where the browser reports the battery it's read by itself; on an iPad
  // you type the % at the start and the end. Results stay on this device (their own list, apart from basketball's).
  var BATT_LOG = 'sb-lax-battery-log', batt = null, BATT_CLOCK = 1.5, BATT_EVERY = 8;
  function battLog() { try { return JSON.parse(localStorage.getItem(BATT_LOG) || '[]') || []; } catch (e) { return []; } }
  function battKeep(r) { var l = battLog(); l.push(r); try { localStorage.setItem(BATT_LOG, JSON.stringify(l.slice(-20))); } catch (e) {} }
  function battRead(cb) {
    if (!navigator.getBattery) return cb(null);
    navigator.getBattery().then(function (b) { cb({ level: Math.round(b.level * 100), charging: !!b.charging }); }, function () { cb(null); });
  }
  function battClock(ms) {
    var sec = Math.floor(ms / 1000), hh = Math.floor(sec / 3600), mm = Math.floor(sec / 60) % 60;
    sec = sec % 60;
    return (hh ? hh + ':' + (mm < 10 ? '0' : '') : '') + mm + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function battDur(ms) { var m = Math.round(ms / 60000), hh = Math.floor(m / 60), r = m % 60; return hh ? hh + ' h' + (r ? ' ' + r + ' min' : '') : r + ' min'; }
  function battActive() { return batt ? Date.now() - batt.start - batt.hidden - (batt.hiddenAt ? Date.now() - batt.hiddenAt : 0) : 0; }
  function battPlan(r) {
    r = X.copyRules(r);
    var per = r.periods || 4, pm = r.periodMinutes || 12, ot = r.otMinutes || 4, segs = [], t = 0;
    function add(q, mins, live, label) { t += Math.round(mins * 60000); segs.push({ q: q, end: t, live: live, label: label }); }
    for (var q = 1; q <= per; q++) {
      add(q, pm * BATT_CLOCK, true, X.periodLabel(q, r));
      if (q < per) add(q, q * 2 === per ? 10 : 2, false, q * 2 === per ? 'Halftime' : 'Break');
    }
    add(per, 2, false, 'Break');
    add(per + 1, ot * BATT_CLOCK, true, 'OT');
    return { segs: segs, total: t, per: per, pm: pm, ot: ot };
  }
  function battPlanText(p) { return battDur(p.total) + ' (' + p.per + ' × ' + p.pm + '-minute ' + (p.per === 2 ? 'halves' : 'quarters') + ' with breaks and halftime, then a ' + p.ot + '-minute overtime)'; }
  function battSummary(r) {
    var used = r.startPct - r.endPct, hrs = r.ms / 3600000, rate = hrs > 0 ? used / hrs : 0;
    return { used: used, rate: rate, full: rate > 0 ? 100 / rate : 0, game: rate * (r.planMs || 5400000) / 3600000 };
  }
  function battLine(r) {
    var x = battSummary(r);
    if (x.rate <= 0) return battDur(r.ms) + ' · ' + r.startPct + '% → ' + r.endPct + '% · no drop measured';
    return (r.complete ? 'Full game + OT · ' : 'Stopped after ' + battDur(r.ms) + ' · ') + r.startPct + '% → ' + r.endPct + '% · ' +
      (r.complete ? '<b>' + x.used + '% used</b> · ' + x.rate.toFixed(1) + '% an hour' : '<b>' + x.rate.toFixed(1) + '% an hour</b> · about ' + Math.round(x.game) + '% for a full game + OT') +
      ' · ' + x.full.toFixed(1) + ' h on a full charge';
  }
  function battSettings() {
    var auto = !!navigator.getBattery, log = battLog(), p = battPlan(meta.settings.rules);
    return '<h2>Battery test</h2><p class="note">Plays a pretend game (in test mode, so nothing is saved) as long as a real one with an overtime: ' +
      esc(battPlanText(p)) + ', with a play every ' + BATT_EVERY + ' seconds while the ball is live and the screen kept on. It stops by itself at the end ' +
      'and shows how much battery the game took. Run it unplugged, at the brightness you use at games.</p>' +
      (auto ? '<p class="note">This device reports its battery, so the test reads it by itself.</p><div class="form">'
        : '<p class="note">This browser doesn’t report the battery (iPads don’t), so type the % shown at the top of the screen now, and again at the end.</p>' +
          '<div class="form"><div class="fld xs"><label for="bt-start">Battery now (%)</label><input id="bt-start" type="number" min="1" max="100" inputmode="numeric"></div>' +
          '<div class="fld xs"><span class="lab">&nbsp;</span>') +
      '<button class="btn" data-a="battStart">Start battery test</button>' + (auto ? '' : '</div>') + '</div>' +
      (log.length ? '<ul class="games batt-log">' + log.slice().reverse().map(function (r) {
        return '<li class="sch-row"><span class="sch-when"><b>' + esc(shortDate(r.date)) + '</b><small>' + esc(r.device || 'This device') + '</small></span>' +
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
    if (!testMode) actions.testStart();
    var g = practiceGame('Battery test');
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
  function battRender(g) { if (route.name === 'game' && route.id === g.id && !ui.sheet && !ui.ask && !ui.prompt) render(); }
  // One play, roughly as often as each kind happens in a lacrosse game.
  function battPlay() {
    var g = gameById(batt.game);
    if (!g) return;
    function one(a) { return a[Math.floor(Math.random() * a.length)]; }
    var ids = (g.roster || []).map(function (p) { return p.id; }).filter(function (id) { return id !== g.goalie; }), r = Math.random(), gl = girls(g);
    if (r < 0.12) { addEvent(g, 'us', one(ids), 'goal'); addEvent(g, 'us', one(ids.slice(0, 3)), gl ? 'draw' : 'fo', Math.random() < 0.55 ? 'w' : 'l'); }
    else if (r < 0.2) { addEvent(g, 'them', one(g.oppNums), 'goal'); addEvent(g, 'us', one(ids.slice(0, 3)), gl ? 'draw' : 'fo', Math.random() < 0.55 ? 'w' : 'l'); }
    else if (r < 0.42) addEvent(g, 'us', one(ids), 'shot', one(['saved', 'saved', 'wide', 'wide', 'post', 'blocked']));
    else if (r < 0.52) addEvent(g, 'us', g.goalie, 'save');
    else if (r < 0.88) addEvent(g, 'us', one(ids), one(['gb', 'gb', 'gb', 'ct', 'to']));
    else addEvent(g, 'us', '', 'clear', Math.random() < 0.8 ? 'y' : 'n');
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
    box.id = 'battres'; box.className = 'scrim ask';
    document.body.appendChild(box);
    function show(endPct) {
      var r = endPct === undefined ? null : { date: today(), device: deviceName(), ms: batt.ms, planMs: batt.plan.total, complete: batt.complete,
        startPct: batt.startPct, endPct: endPct, hidden: batt.hidden, auto: batt.auto, plays: batt.plays };
      var x = r && battSummary(r), tooShort = batt.ms < 10 * 60000, rough = !batt.complete && batt.ms < 30 * 60000;
      var head = batt.complete ? 'Battery test · full game + OT' : 'Battery test · stopped after ' + battDur(batt.ms), body;
      if (!r) {
        body = (batt.complete ? '<p>The game is over (' + esc(battDur(batt.ms)) + ').</p>' : '') + '<p>Started at <b>' + batt.startPct + '%</b>. What does the battery show now?</p>' +
          '<div class="form"><div class="fld xs"><label for="bt-end">Battery now (%)</label><input id="bt-end" type="number" min="0" max="100" inputmode="numeric"></div></div>';
      } else if (tooShort) body = '<p>That was too short to measure. Let it run the whole game, or at least 30 minutes.</p>';
      else if (x.used <= 0) body = '<p>No drop measured in ' + esc(battDur(batt.ms)) + '. Let it run the whole game for a number you can trust.</p>';
      else if (batt.complete) body = '<p class="bt-big"><b>' + x.used + '%</b> for a full game with one overtime</p><p>' + r.startPct + '% → ' + endPct + '% in ' + esc(battDur(batt.ms)) + ', about ' +
        batt.plays + ' plays. That’s ' + x.rate.toFixed(1) + '% an hour, so a full charge lasts about <b>' + x.full.toFixed(1) + ' hours</b> of scoring.</p>';
      else body = '<p class="bt-big"><b>' + x.rate.toFixed(1) + '%</b> an hour</p><p>Used ' + x.used + '% (' + r.startPct + '% → ' + endPct + '%) in ' + esc(battDur(batt.ms)) + '. ' +
        'A full game with one overtime (' + esc(battDur(batt.plan.total)) + ') would take about <b>' + Math.round(x.game) + '%</b>, and a full charge lasts about <b>' + x.full.toFixed(1) + ' hours</b> of scoring.</p>' +
        (rough || x.used < 3 ? '<p class="note">A short run or a small drop is rough: let it run the whole game for a steadier number.</p>' : '');
      if (r && batt.hidden > 60000) body += '<p class="note">The app was in the background for ' + Math.round(batt.hidden / 60000) + ' minutes; that time isn’t counted.</p>';
      var keep = r && !tooShort && x.used > 0;
      box.innerHTML = '<div class="sheet sm ask-sheet"><div class="sheet-bd"><h3>' + head + '</h3>' + body + '</div><div class="sheet-ft">' +
        (r ? '<button class="btn pri" type="button" data-bt="done">Done</button>' : '<button class="btn" type="button" data-bt="skip">Skip</button><button class="btn pri" type="button" data-bt="ok">See result</button>') + '</div></div>';
      box.onclick = function (ev) {
        var b = ev.target.getAttribute && ev.target.getAttribute('data-bt');
        if (b === 'ok') { var v = parseInt((document.getElementById('bt-end') || {}).value, 10); if (v >= 0 && v <= 100) show(v); else toast('Type the battery % shown now.'); }
        else if (b === 'skip' || b === 'done') { if (keep) battKeep(r); batt = null; location.hash = '#settings'; reloadNow(); }
      };
    }
    if (batt.auto) battRead(function (b) { show(b ? b.level : batt.level); }); else show();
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
    if (canViewAs(realRole) && !viewingAs()) {
      var vme = myPlayer();
      h.push('<h2>View as</h2><p class="note">See the app the way a coach or a player sees it, in this tab until you switch back. The limits are real while it’s on: a player view can’t change anything, and a coach view can only edit the roster and schedule.</p>' +
        '<div class="form"><div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="viewAs" data-x="view">Coach view</button></div>' +
        '<div class="fld"><label for="va-player">Player (for their My stats button)</label><select id="va-player"><option value="">No player (My stats hidden)</option>' +
        seasonPlayers().map(function (p) { return '<option value="' + p.id + '"' + (vme && vme.id === p.id ? ' selected' : '') + '>' + esc(pTag(p)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="viewAs" data-x="player">Player view</button></div></div>');
    }
    h.push('<h2>Team</h2><div class="form"><div class="fld"><label for="t-name">Team name</label><input id="t-name" data-team="name" value="' + esc(meta.team.name) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-short">Short</label><input id="t-short" data-team="short" maxlength="4" value="' + esc(meta.team.short) + '"></div>' +
      '<div class="fld xs" style="flex-basis:8rem"><label for="t-color">Color</label><input id="t-color" type="color" data-team="color" value="' + esc(meta.team.color) + '"></div></div>');
    h.push('<h2>Season</h2><div class="form"><div class="fld"><label for="s-cur">Current season</label><select id="s-cur" data-season="1">' +
      meta.seasons.map(function (x) { return '<option value="' + x.id + '"' + (x.id === meta.currentSeasonId ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld xs" style="flex-basis:12rem"><span class="lab">&nbsp;</span><button class="btn" data-a="newSeason">Start Spring ' + (Math.max.apply(null, meta.seasons.map(function (x) { return x.year || 0; })) + 1) + '</button></div></div>');
    h.push('<h2>Rules for new games</h2><p class="note">' + esc(rulesSummary(s.rules)) + '. Each game keeps the rules it started with (change them for one game on New game).</p>' + rulesForm(s.rules, 'data-rule'));
    h.push('<h2>Sharing</h2><div class="form"><div class="fld"><label for="s-names">Names on reports</label><select id="s-names" data-setting="names">' +
      [['jersey', 'Jersey numbers only'], ['first', 'First name + last initial'], ['full', 'Full names']].map(function (o) { return '<option value="' + o[0] + '"' + (s.names === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="fld"><label for="s-pub">Publish address</label><input id="s-pub" data-setting="publishUrl" placeholder="https://scorebook-reports.example.workers.dev" value="' + esc(s.publishUrl || '') + '" autocomplete="off"></div>' +
      '<div class="fld"><label for="s-key">Publish key</label><input id="s-key" type="password" data-setting="publishKey" value="' + esc(s.publishKey || '') + '" autocomplete="off"></div>' +
      '</div><p class="note">The same address and key as basketball’s Settings. Published reports get a long random link that isn’t listed or searchable. Leave the address blank to share by email text and saved files only.</p>');
    h.push('<h2>Screen</h2><div class="form">' + (viewer ? '' : '<div class="fld"><label for="s-full">Full screen</label><select id="s-full" data-setting="autoFull">' +
      '<option value="1"' + (autoFullscreen() ? ' selected' : '') + '>Go full screen when a game opens</option>' +
      '<option value="0"' + (autoFullscreen() ? '' : ' selected') + '>Only with the Full screen button</option></select></div>') +
      '<div class="fld"><label for="s-awake">Keep screen on</label><select id="s-awake" data-setting="keepAwake">' +
      '<option value="always"' + (s.keepAwake !== 'games' ? ' selected' : '') + '>Whenever the app is open</option>' +
      '<option value="games"' + (s.keepAwake === 'games' ? ' selected' : '') + '>Only during games</option></select></div></div><p class="note">' + (fsAvailable() ? 'Swipe down from the top or tap Exit to leave full screen. '
        : 'This browser is already full screen or doesn’t support it. On iPad, use Share → Add to Home Screen for a full-screen app. ') + '<b>' + wakeStatus() + '</b></p>');
    h.push('<h2>Notifications</h2><p class="note">Basketball can notify players when a game’s stats are released. Lacrosse doesn’t send notifications yet: the notification server sends to every signed-up phone, basketball’s included, so it waits for the shared update after the basketball season.</p>');
    h.push(accountSection() + accessSection());
    if (syncing && !playerAcct) {
      var hs = ui.history;
      h.push('<h2>Automatic backups</h2><p class="note">The cloud keeps a copy of the roster, schedule, seasons and settings every hour there are changes, plus one from the start of each day. ' +
        'Restoring one puts it back on every device; games aren’t affected.</p><div class="form"><button class="btn pri" data-a="backupNow">Back up now</button>' +
        (!hs ? '<button class="btn" data-a="loadHistory">Show automatic backups</button>' : '') + '</div>');
      if (hs === 'loading') h.push('<p class="note">Loading…</p>');
      else if (hs && hs.error) h.push('<p class="note">Couldn’t load them: ' + esc(hs.error) + ' Is this device online?</p>');
      else if (hs && !hs.length) h.push('<p class="note">None yet. The first one is made the next time something changes.</p>');
      else if (hs) h.push('<ul class="games hist">' + hs.map(function (x, i) {
        var m = x.meta || {}, sid = m.currentSeasonId, armed = ui.tt === 'hist' + i;
        var np = (m.players || []).filter(function (p) { return p.seasonId === sid; }).length, ns = (m.schedule || []).filter(function (q) { return q.seasonId === sid; }).length;
        return '<li class="sch-row"><span class="sch-when"><b>' + esc(histWhen(x)) + '</b><small>' + (x.id.indexOf('day-') === 0 ? 'Start of day' : 'Hourly') + '</small></span>' +
          '<span class="op">' + plural(np, 'player') + ' · ' + plural(ns, 'scheduled game') + '</span>' +
          '<button class="btn sm' + (armed ? ' danger armed' : '') + '" data-a="restoreHistory" data-x="' + i + '">' + (armed ? 'Confirm restore' : 'Restore') + '</button></li>';
      }).join('') + '</ul>');
    }
    h.push('<h2>Backup file</h2><p class="note">Everything (games included) as one file, to keep or move to another address.</p><div class="form"><button class="btn" data-a="exportAll">Save backup file</button>' +
      '<label class="btn">Restore from backup<input type="file" accept=".json,application/json" data-restore="1" hidden></label></div>');
    h.push('<h2>Practice scoring</h2><p class="note">A practice game with a guide that walks through the basics one step at a time: goals and assists, faceoffs, shots, saves, their goals, Undo and the Play log. It runs in test mode, so nothing is saved.</p>' +
      '<div class="form"><button class="btn pri" data-a="practiceTour">Practice scoring (about 2 min)</button></div>');
    h.push(battSettings());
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
  actions.backupNow = function () {
    if (!syncing || !navigator.onLine) { toast('Connect to the internet to save a backup to the cloud.'); return; }
    toast('Saving a backup…');
    Cloud.backupNow(meta, function (err) {
      if (err) { toast('Couldn’t save the backup: ' + (err.message || err), 5000); return; }
      toast('Backup saved.');
      actions.loadHistory();
    });
  };
  // Automatic backups (cloud snapshots of the record), as in basketball.
  function histWhen(x) {
    var d = new Date(x.at || 0), hr = d.getHours(), mn = d.getMinutes();
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + shortDate(d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2)) + ', ' +
      ((hr % 12) || 12) + ':' + ('0' + mn).slice(-2) + (hr < 12 ? ' AM' : ' PM');
  }
  actions.loadHistory = function () {
    ui.history = 'loading'; render();
    Cloud.listHistory(function (err, list) { ui.history = err ? { error: err.message || String(err) } : list; render(); });
  };
  actions.restoreHistory = function (x) {
    var snap = ui.history && ui.history[+x];
    if (!snap || !snap.meta || viewer) return;
    if (ui.tt !== 'hist' + x) { ui.tt = 'hist' + x; return render(); }
    ui.tt = null;
    if (!navigator.onLine || !pulledNow) { toast('Connect to the internet first, then try again.'); return render(); }
    meta = JSON.parse(JSON.stringify(snap.meta));
    meta.schedule = meta.schedule || [];
    meta.gen = Date.now();   // replaces (not merges) on every device
    saveMeta();
    applyTheme();
    ui.history = null;
    toast('Restored the roster, schedule and settings from ' + histWhen(snap) + '.', 5000);
    render();
  };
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
    var nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 17, 19, 21, 30, 22, 23, 24, 25];
    var y = seasonYear(), gl = girls();
    meta.seasons.push({ id: sid, name: 'Spring ' + y + ' (sample)', year: y }); meta.currentSeasonId = sid;
    meta.players = meta.players.concat(first.map(function (f, i) { return { id: 'sp' + i, seasonId: sid, num: String(nums[i]), first: f, last: last[i] }; }));
    var ps = meta.players.filter(function (p) { return p.seasonId === sid; });
    function rnd(n) { return Math.floor(Math.random() * n); }
    function pick(list) { return list[rnd(list.length)]; }
    function wpick(list) { var t = 0, i; for (i = 0; i < list.length; i++) t += list[i][1]; var r = Math.random() * t; for (i = 0; i < list.length; i++) { r -= list[i][1]; if (r < 0) return list[i][0]; } return list[0][0]; }
    // Who shoots and scores, who gets ground balls and causes turnovers: some players far more than others.
    var shooters = [['sp3', 7], ['sp1', 6], ['sp2', 5], ['sp14', 4], ['sp4', 3], ['sp5', 3], ['sp6', 2], ['sp19', 2], ['sp8', 1], ['sp9', 1], ['sp20', 1], ['sp15', 1]];
    var feeders = [['sp1', 6], ['sp2', 5], ['sp4', 3], ['sp3', 3], ['sp5', 2], ['sp14', 2], ['sp6', 1], ['sp10', 1]];
    var ballers = [['sp7', 5], ['sp10', 5], ['sp11', 4], ['sp4', 3], ['sp5', 3], ['sp12', 3], ['sp13', 3], ['sp6', 2], ['sp16', 2], ['sp3', 1], ['sp1', 1], ['sp21', 2], ['sp18', 2]];
    var takers = [['sp10', 5], ['sp11', 4], ['sp12', 4], ['sp13', 3], ['sp16', 2], ['sp21', 2], ['sp5', 1]];
    var oppNums = [['4', 5], ['11', 4], ['23', 3], ['7', 2], ['15', 2], ['2', 1], ['27', 1], ['', 2]];
    var foMen = [['sp7', 7], ['sp4', 2]];
    // [opponent, home/away, our strength, theirs]
    var list = [['Riverdale', 'home', 1.1, 0.8], ['Trinity', 'away', 0.9, 1.1], ['Poly Prep', 'home', 1.2, 0.7], ['Fieldston', 'away', 1, 1], ['Collegiate', 'home', 1.3, 0.8],
      ['Hackley', 'away', 0.8, 1.2], ['Riverdale', 'away', 1, 0.95], ['Berkeley Carroll', 'home', 1.4, 0.6], ['Packer', 'away', 1, 1.05], ['Dwight', 'home', 1.2, 0.7], ['Horace Mann', 'away', 1, 1]];
    list.forEach(function (o, gi) {
      var live = gi === list.length - 1, id = live ? 'sg3' : 'sf' + gi, d = new Date(y, 2, 18 + gi * 3);
      var g = { id: id, seasonId: sid, opponent: o[0], homeAway: o[1], date: d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2), location: '', type: 'game',
        rules: X.copyRules(meta.settings.rules), quarter: 1, status: 'live', events: [], seq: 0, goalie: gi === 5 ? 'sp17' : 'sp0', created: Date.now() + gi,
        roster: ps.map(function (p) { return { id: p.id, num: p.num, first: p.first, last: p.last }; }) };
      var n = g.rules.periods, periods = live ? Math.min(3, n) : n, emo = 'even', toUs = rnd(2), toThem = rnd(2);
      function faceoff() { if (gl) addEvent(g, 'us', rnd(3) ? wpick(ballers) : '', 'draw', Math.random() < 0.55 * o[2] ? 'w' : 'l'); else addEvent(g, 'us', wpick(foMen), 'fo', Math.random() < 0.6 * o[2] / (o[2] + o[3]) * 2 ? 'w' : 'l'); }
      function period(q, ot) {
        g.quarter = q;
        if (q === 3 && gi === 2) addEvent(g, 'us', 'sp17', 'goalie');
        if (q === 2 && toUs) addEvent(g, 'us', '', 'timeout');
        if (q === 3 && toThem) addEvent(g, 'them', '', 'timeout');
        faceoff();
        for (var k = 0; k < (ot ? 30 : 15); k++) {
          var r = Math.random() * 100, sc = scoreOf(g);
          if (r < 9 * o[2]) {
            var sh = wpick(shooters), a = wpick(feeders), ex = {};
            if (a !== sh && Math.random() < 0.55) ex.a = a;
            if (emo === 'up') { ex.emo = 'up'; emo = 'even'; }
            if (gl && Math.random() < 0.12) ex.fp = 1;
            addEvent(g, 'us', sh, 'goal', undefined, ex); faceoff();
            if (ot) return;
          } else if (r < 9 * o[2] + 7 * o[3]) {
            var ex2 = {}; if (emo === 'down') { ex2.emo = 'up'; emo = 'even'; }
            addEvent(g, 'them', wpick(oppNums), 'goal', undefined, ex2); faceoff();
            if (ot) return;
          } else if (r < 30) addEvent(g, 'us', wpick(shooters), 'shot', pick(['saved', 'saved', 'wide', 'wide', 'wide', 'post', 'blocked']));
          else if (r < 44) addEvent(g, 'us', wpick(ballers), 'gb');
          else if (r < 50) addEvent(g, 'us', wpick(takers), 'ct');
          else if (r < 56) addEvent(g, 'us', rnd(4) ? wpick(ballers) : wpick(shooters), 'to');
          else if (r < 56 + 10 * o[3]) addEvent(g, 'us', X.currentGoalie(g), 'save');
          else if (r < 74) addEvent(g, 'us', '', 'clear', Math.random() < 0.82 ? 'y' : 'n');
          else if (r < 77) {
            if (gl) addEvent(g, 'us', pick(ps).id, 'pen', pick(['g', 'g', 'y']), { w: pick(['Obstruction', 'Dangerous check', 'Charge']) });
            else addEvent(g, 'us', wpick(takers), 'pen', pick([0.5, 0.5, 1, 1, 2]), { w: pick(['Slashing', 'Push', 'Offsides', 'Holding', 'Cross-check']) });
            emo = 'down';
          } else if (r < 79) emo = 'up';   // their penalty: we're a player up
        }
      }
      for (var q = 1; q <= periods; q++) period(q);
      if (!live) {
        var ot = n;
        while (scoreOf(g).us === scoreOf(g).them && ot < n + 3) period(++ot, true);
        g.status = 'final'; g.ended = Date.now() - 864e5;
      }
      games.push(g);
    });
    meta.schedule = (meta.schedule || []).concat([{ id: 'ss1', seasonId: sid, date: y + '-05-02', time: '4:15 PM', opponent: 'Trinity', homeAway: 'home', location: '', type: 'game' },
      { id: 'ss2', seasonId: sid, date: y + '-05-06', time: '11:00 AM', opponent: 'Collegiate', homeAway: 'away', location: 'Randall’s Island', type: 'game' }]);
    meta.released = {};
    games.forEach(function (g) { if (g.status === 'final' && g.id !== 'sf9') meta.released[g.id] = { at: Date.now() }; });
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
  var TWO_TAP = { restoreHistory: 1, rmPlayer: 1, rmSched: 1, rmEvent: 1, deleteGame: 1, signOut: 1, takeOver: 1 };
  // A view-only device on a live game can still look.
  var VIEW_OK = { go: 1, sheet: 1, closeSheet: 1, takeOver: 1, askNo: 1, tourSkip: 1, tourEnd: 1 };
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
    if (el.getAttribute('data-statfilter')) { ui.statFilter = el.value; render(); return; }
    if (el.getAttribute('data-gsx')) { gsxPick(el.getAttribute('data-gsx'), el.value); return; }
    if (playerAcct) { render(); return; }
    if (readOnlyNow() && !el.getAttribute('data-edit')) { toast(VIEWER_TOAST, 4000); render(); return; }
    if ((k = el.getAttribute('data-edit'))) {
      var p = player(el.getAttribute('data-x')), before = p && p.email;
      if (p) { p[k] = k === 'email' ? el.value.trim().toLowerCase() : k === 'num' ? el.value.replace(/\D/g, '') : el.value.trim(); saveMeta(); }
      if (p && k === 'email' && before !== p.email) { if (before) revokeIfUnused(before); if (p.email) approve(p.email, fullName(p)); if (route.name === 'roster') render(); }
    } else if ((k = el.getAttribute('data-team'))) { meta.team[k] = el.value.trim() || meta.team[k]; saveMeta(); applyTheme(); }
    else if ((k = el.getAttribute('data-rule'))) {
      var nr = X.copyRules(meta.settings.rules);
      if (k === 'variant') { nr = X.defaultRules(el.value); }   // girls' and boys' rules come with their own periods and minutes
      else nr[k] = ruleValue(k, el.value);
      meta.settings.rules = nr; saveMeta(); render();
    } else if ((k = el.getAttribute('data-setting'))) { meta.settings[k] = el.value; saveMeta(); if (k === 'keepAwake') { syncWake(); render(); } }
    else if ((k = el.getAttribute('data-prac'))) {
      if (viewer || playerAcct) return;
      var pd = el.getAttribute('data-pracnew'), pe = pd ? null : (meta.practice || []).filter(function (x) { return x.id === el.getAttribute('data-x'); })[0];
      if (pd) { meta.practice = meta.practice || []; pe = { id: uid(), date: pd, kind: 'game', details: '' }; meta.practice.push(pe); }
      if (pe) { pe[k] = el.value.trim(); if (!pe[k] && (k === 'jersey' || k === 'ha')) delete pe[k]; saveMeta(); if (k !== 'details') render(); }
    }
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
