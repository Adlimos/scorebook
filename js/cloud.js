/*
 * Cloud sync with Firebase: Google sign-in and a Firestore copy of the scorebook.
 * The tablet's own database (db.js) stays the working copy, so scoring never waits on the
 * network; every save is also sent here. Firestore keeps unsent writes on the tablet and
 * delivers them when it's back online.
 *
 * Layout: books/{book}            { meta, updated }   roster, seasons, schedule, settings (one book per team, js/teams.js)
 *         books/{book}/games/{id} { game, updated }   one game with its plays
 *         access/{email}                              who may use it (managed by the project owner)
 *
 * Does nothing until js/firebase-config.js has a config; the SDK is only loaded then.
 */
(function (root) {
  'use strict';
  var CFG = root.SB_FIREBASE || {};
  var SDK = ['vendor/firebase/firebase-app-compat.js', 'vendor/firebase/firebase-auth-compat.js', 'vendor/firebase/firebase-firestore-compat.js'];
  var fb = null, auth = null, db = null, book = null;
  var pending = 0, statusFns = [], timers = {}, unsub = [], redirectError = null, redirectDone = null;

  function configured() { return !!(CFG.config && CFG.config.projectId); }

  // Is this account on the access list (access/{email} in the database) for this page's team?
  // cb(true | false | null, role, teams): teams is every team the account may open, each with its role
  // ({ bball: '', blax: 'player' }; see js/teams.js), role is the one for this page's team: 'view' for a
  // view-only account (coaches on a laptop), 'player' for a player account (looks only), otherwise ''.
  // false with some teams = allowed on another team's page, not this one. onLate(role, teams) is called if the
  // server's answer arrives after the remembered one was used and it has changed ('removed' when the account
  // is off the list, or no longer has this team).
  // null = couldn't check (offline before this account was ever checked). A yes is remembered on
  // the tablet so the app still opens offline; the server rules enforce access either way.
  // Offline, the remembered answer is used straight away rather than waiting on the network; online,
  // a remembered yes also opens the app after 2.5 s if the server is slow (the check still updates
  // the memo for next time, and the server rules apply regardless).
  function remembered(v) {
    // Before teams, the memo was '1' (full), 'view' or 'player', all meaning basketball.
    if (!v) return null;
    if (v.charAt(0) === '{') { try { return T().fromAccess(JSON.parse(v)); } catch (e) { return null; } }
    return { bball: T().normRole(v) };
  }
  function T() { return root.SBTeams; }
  // Two sources, combined: the access list (access/{email}, kept by the project owner) and the teams' member
  // lists (books/{book}/members/{email}, kept by each team's managers: a member opens that team as a player).
  // Listens rather than reading once, so a change while the app is open (or a stale copy kept on the tablet)
  // is corrected as soon as the server answers. A member list the database won't show (rules from before
  // member lists) counts as not a member.
  function checkAccess(user, cb, onLate) {
    var email = ((user && user.email) || '').toLowerCase(), memo = 'sb-access:' + email, known = null, done = false, given = '', gaveUp = false;
    var here = T().here, TEAMS = T().TEAMS, ORDER = T().ORDER;
    if (!email) return cb(false, '', {});
    try { known = remembered(localStorage.getItem(memo)); } catch (x) {}
    var knownOk = !!(known && known.hasOwnProperty(here)), knownRole = knownOk ? known[here] : '';
    function sig(teams) { return JSON.stringify(teams || {}); }
    function finish(v, role, teams) { if (!done) { done = true; given = sig(teams); cb(v, role || '', teams || {}); } }
    if (!navigator.onLine) return finish(known ? knownOk : null, knownRole, known);
    if (known) setTimeout(function () { finish(knownOk, knownRole, known); }, 2500);
    else setTimeout(function () { if (!done) gaveUp = true; finish(null, '', {}); }, 12000);
    var acc = { answered: false, data: null }, mem = {}, failed = false;
    ORDER.forEach(function (k) { mem[k] = { answered: false, yes: false }; });
    function merged() {
      var t = acc.data ? T().fromAccess(acc.data) : {};
      ORDER.forEach(function (k) { if (mem[k].yes && !t.hasOwnProperty(k)) t[k] = 'player'; });
      return t;
    }
    function update() {
      if (failed || !acc.answered) return;
      for (var i = 0; i < ORDER.length; i++) if (!mem[ORDER[i]].answered) return;
      var teams = merged(), ok = teams.hasOwnProperty(here), role = ok ? teams[here] : '';
      try { if (T().keys(teams).length) localStorage.setItem(memo, JSON.stringify({ teams: teams })); else localStorage.removeItem(memo); } catch (e) {}
      if (done && gaveUp) { done = false; gaveUp = false; }   // the check timed out, then the server answered
      if (done) {
        if (sig(teams) === given || !onLate) return;
        given = sig(teams);
        // Taken off the list (or off this team) while the app is open: the server says so, and the app locks.
        if (!ok) { onLate('removed', teams); return; }
        onLate(role, teams);
        return;
      }
      finish(ok, role, teams);
    }
    stopAccess();
    accessOffs.push(db.collection('access').doc(email).onSnapshot(function (d) {
      if (d.metadata && d.metadata.fromCache) return;   // wait for the server's answer
      acc.answered = true; acc.data = d.exists ? (d.data() || {}) : null;
      update();
    }, function (e) {
      if (e && e.code === 'permission-denied') { acc.answered = true; acc.data = null; return update(); }
      failed = true;
      finish(known ? knownOk : null, knownRole, known);
    }));
    ORDER.forEach(function (k) {
      accessOffs.push(db.collection('books').doc(TEAMS[k].book).collection('members').doc(email).onSnapshot(function (d) {
        if (d.metadata && d.metadata.fromCache) return;
        mem[k].answered = true; mem[k].yes = d.exists;
        update();
      }, function () { mem[k].answered = true; mem[k].yes = false; update(); }));
    });
  }
  var accessOffs = [];
  function stopAccess() { accessOffs.forEach(function (f) { try { f(); } catch (e) {} }); accessOffs = []; }
  // The team's member list (players its managers approved): books/{book}/members/{email}, see firestore.rules.
  // listMembers(cb(err, [{ email, name, by, at }])); setMember(email, name, cb); removeMember(email, cb).
  function members() { return book && book.collection('members'); }
  function listMembers(cb) {
    if (!members()) return cb(new Error('Not signed in'));
    members().get().then(function (q) { cb(null, q.docs.map(function (d) { var v = d.data() || {}; return { email: d.id, name: v.name || '', by: v.by || '', at: v.at || 0 }; })); }, cb);
  }
  function setMember(email, name, cb) {
    var u = currentUser(), e = String(email || '').trim().toLowerCase();
    if (!members() || !u || !e) return cb && cb(new Error('Not signed in'));
    members().doc(e).set({ role: 'player', name: String(name || '').slice(0, 80), by: (u.email || '').toLowerCase(), at: Date.now() })
      .then(function () { if (cb) cb(null); }, function (err) { if (cb) cb(err); });
  }
  function removeMember(email, cb) {
    var e = String(email || '').trim().toLowerCase();
    if (!members() || !e) return cb && cb(new Error('Not signed in'));
    members().doc(e)['delete']().then(function () { if (cb) cb(null); }, function (err) { if (cb) cb(err); });
  }
  // A view-only account writes only the roster and schedule (the database rules refuse anything else):
  // no games, and the record is updated field by field rather than replaced. A player account
  // (setReadOnly('player')) writes nothing at all.
  var readOnly = false;
  function setReadOnly(v) { readOnly = v === 'player' ? 'player' : !!v; }

  // Loads the three SDK files in order, then sets up auth and Firestore.
  function load(cb) {
    var i = 0;
    (function next() {
      if (i === SDK.length) return start(cb);
      var s = document.createElement('script');
      s.src = SDK[i++];
      s.onload = next;
      s.onerror = function () { cb(new Error('Couldn’t load the sign-in code.')); };
      document.head.appendChild(s);
    })();
  }

  function start(cb) {
    fb = root.firebase;
    fb.initializeApp(CFG.config);
    auth = fb.auth();
    db = fb.firestore();
    db.settings({ ignoreUndefinedProperties: true, merge: true });
    // Keep a copy on the tablet and queue writes made offline.
    db.enablePersistence({ synchronizeTabs: true })['catch'](function () {})
      .then(function () {
        book = db.collection('books').doc((root.SB_TEAM && root.SB_TEAM.book) || CFG.book || 'dalton');
        // A redirect sign-in (used when a popup isn't possible) finishes here. Its errors are only
        // worth showing on the sign-in screen; offline this check can fail and must not block the app.
        redirectDone = auth.getRedirectResult().then(function () {}, function (e) {
          if (e && e.code !== 'auth/network-request-failed') redirectError = e;
        }).then(function () { try { sessionStorage.removeItem('sb-redirecting'); } catch (e) {} });
        cb(null);
      });
  }

  function onAuth(fn) { auth.onAuthStateChanged(fn); }

  // Popup first; a full-page redirect where popups don't work (some home-screen apps).
  function signIn() {
    var p = new fb.auth.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    return auth.signInWithPopup(p)['catch'](function (e) {
      if (e && /popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) {
        // Coming back from the redirect, the app waits for its result instead of showing the sign-in screen.
        try { sessionStorage.setItem('sb-redirecting', '1'); } catch (er) {}
        return auth.signInWithRedirect(p);
      }
      throw e;
    });
  }

  function signOut() { stopListening(); stopAccess(); return auth.signOut(); }
  // Error from a redirect sign-in that came back to the app, to show on the sign-in screen (once).
  function takeRedirectError() { var e = redirectError; redirectError = null; return e; }
  function currentUser() { return auth && auth.currentUser; }
  // Just back from a redirect sign-in whose result isn't in yet: wait(cb) calls cb once it is.
  function redirectPending() { try { return sessionStorage.getItem('sb-redirecting') === '1'; } catch (e) { return false; } }
  function afterRedirect(cb) { (redirectDone || Promise.resolve()).then(cb, cb); }

  // ---------- sync status: 'offline' | 'syncing' | 'synced' ----------
  function status() { return !navigator.onLine ? 'offline' : pending ? 'syncing' : 'synced'; }
  function onStatus(fn) { statusFns.push(fn); }
  function tellStatus() { var s = status(); statusFns.forEach(function (fn) { fn(s); }); }
  root.addEventListener('online', tellStatus);
  root.addEventListener('offline', tellStatus);

  function track(p) {
    pending++; tellStatus();
    p.then(done, done);
    function done() { pending--; tellStatus(); }
    return p;
  }

  // Plain JSON copy: drops undefined values and anything Firestore can't store.
  function clean(o) { return JSON.parse(JSON.stringify(o)); }

  // Saves are debounced per document, so a burst of taps is one write.
  function later(key, fn) {
    clearTimeout(timers[key]);
    timers[key] = setTimeout(function () { delete timers[key]; fn(); }, 800);
  }

  // Each save also refreshes this hour's snapshot (books/{book}/history/meta-YYYY-MM-DDTHH), so an
  // earlier roster and schedule can always be recovered from the console. A snapshot is only written when
  // the record differs from the newest one (see backup()).
  function pushMeta(meta) {
    if (!book || readOnly === 'player') return;
    later('meta', function () {
      var doc = { meta: clean(meta), updated: meta.updated || Date.now() };
      if (readOnly) track(book.update({ 'meta.players': doc.meta.players || [], 'meta.schedule': doc.meta.schedule || [], 'meta.gone': doc.meta.gone || {}, 'meta.updated': doc.updated, updated: doc.updated }));
      else track(book.set(doc));
      backup(doc);
    });
  }

  // What a snapshot holds, without the save time: two records with the same fingerprint are the same backup.
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }
  function fingerprint(meta) {
    var m = {}, k;
    for (k in meta || {}) if (meta.hasOwnProperty(k) && k !== 'updated') m[k] = meta[k];
    var str = stable(m), h1 = 5381, h2 = 52711;
    for (var i = 0; i < str.length; i++) { var c = str.charCodeAt(i); h1 = (h1 * 33) ^ c; h2 = (h2 * 31) ^ c; }
    return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + str.length.toString(36);
  }
  // Save a snapshot of the record (doc = { meta, updated }) unless it matches the newest one. The newest is
  // read from the server once per session and remembered after that; if it can't be read, the snapshot is
  // saved anyway (an extra backup is better than a missing one).
  var lastFp = null;
  function backup(doc) {
    if (!book || readOnly === 'player') return;
    var meta = doc.meta || {};
    if (!(meta.players || []).length && !(meta.schedule || []).length) return;
    var fp = fingerprint(meta);
    if (fp === lastFp) return;
    var hist = book.collection('history');
    var known = lastFp !== null ? Promise.resolve(lastFp) : hist.orderBy('updated', 'desc').limit(1).get({ source: 'server' }).then(function (q) {
      if (q.empty) return '';
      var d = q.docs[0].data();
      return d.fp || fingerprint(d.meta);
    }, function () { return ''; });
    known.then(function (prev) {
      lastFp = prev;
      if (fp === prev) return;
      lastFp = fp;
      var snap = { meta: doc.meta, updated: doc.updated, fp: fp }, stamp = new Date().toISOString();
      hist.doc('meta-' + stamp.slice(0, 13)).set(snap)['catch'](function () {});
      // The day's first change also makes a daily snapshot, never overwritten that day.
      var day = hist.doc('day-' + stamp.slice(0, 10));
      day.get({ source: 'server' }).then(function (d) { if (!d.exists) return day.set(snap); })['catch'](function () {});
    });
  }
  // After signing in: make sure there's at least one backup of the record as it is now (nothing is
  // written when the newest backup already matches it).
  // "Back up now" in Settings: a snapshot of the record right now, even if the newest one matches.
  // cb(err) once the server has it.
  function backupNow(meta, cb) {
    if (!book || readOnly === 'player') return cb(new Error('This account can’t save backups.'));
    var m = clean(meta), fp = fingerprint(m), stamp = new Date().toISOString();
    book.collection('history').doc('meta-' + stamp.slice(0, 13)).set({ meta: m, updated: meta.updated || Date.now(), fp: fp })
      .then(function () { lastFp = fp; cb(null); }, function (e) { cb(e); });
  }
  function ensureBackup(meta) { if (book && meta) backup({ meta: clean(meta), updated: meta.updated || Date.now() }); }
  function pushGame(g) {
    if (!book || readOnly) return;
    later('g' + g.id, function () { track(book.collection('games').doc(g.id).set({ game: clean(g), updated: g.updated || Date.now() })); });
  }
  function removeGame(id) {
    if (!book || readOnly) return;
    clearTimeout(timers['g' + id]);
    track(book.collection('games').doc(id)['delete']());
  }

  // Everything in the cloud, from the server only (never the offline copy, which may be incomplete
  // and would make games look deleted): cb(err, { meta, games }). Fails when offline.
  function pull(cb) {
    var server = { source: 'server' };
    Promise.all([book.get(server), book.collection('games').get(server)]).then(function (r) {
      var meta = r[0].exists ? r[0].data().meta : null;
      cb(null, { meta: meta, games: r[1].docs.map(function (d) { return d.data().game; }) });
    }, function (e) { cb(e); });
  }

  // Snapshots of the record (hourly and daily), newest first: cb(err, [{ id, at, meta }]).
  function listHistory(cb) {
    book.collection('history').get({ source: 'server' }).then(function (q) {
      var out = q.docs.map(function (d) { var x = d.data(); return { id: d.id, at: x.updated || 0, meta: x.meta }; });
      out.sort(function (a, b) { return b.id.slice(5) < a.id.slice(5) ? -1 : b.id.slice(5) > a.id.slice(5) ? 1 : a.id < b.id ? -1 : 1; });
      cb(null, out.slice(0, 60));
    }, function (e) { cb(e); });
  }

  // Changes made on another tablet. Skips echoes of this tablet's own writes.
  function listen(onMeta, onGame, onGameGone) {
    stopListening();
    unsub.push(book.onSnapshot(function (s) {
      if (s.exists && !s.metadata.hasPendingWrites) onMeta(s.data().meta);
    }, function () {}));
    unsub.push(book.collection('games').onSnapshot(function (q) {
      q.docChanges().forEach(function (ch) {
        if (ch.doc.metadata.hasPendingWrites) return;
        if (ch.type === 'removed') onGameGone(ch.doc.id);
        else onGame(ch.doc.data().game);
      });
    }, function () {}));
  }
  function stopListening() { unsub.forEach(function (u) { u(); }); unsub = []; }

  // Restore from a backup: the cloud becomes exactly the backup.
  function replaceAll(meta, games) {
    if (!book || readOnly) return;
    pushMeta(meta);
    book.collection('games').get().then(function (q) {
      var keep = {};
      games.forEach(function (g) { keep[g.id] = true; pushGame(g); });
      q.docs.forEach(function (d) { if (!keep[d.id]) removeGame(d.id); });
    });
  }

  root.SBCloud = {
    configured: configured, checkAccess: checkAccess, redirectPending: redirectPending, afterRedirect: afterRedirect, setReadOnly: setReadOnly, load: load, onAuth: onAuth, signIn: signIn, signOut: signOut,
    takeRedirectError: takeRedirectError,
    currentUser: currentUser, status: status, onStatus: onStatus, pushMeta: pushMeta, pushGame: pushGame,
    removeGame: removeGame, listMembers: listMembers, setMember: setMember, removeMember: removeMember, ensureBackup: ensureBackup, backupNow: backupNow, pull: pull, listen: listen, replaceAll: replaceAll, listHistory: listHistory
  };
})(this);
