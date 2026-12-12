#!/usr/bin/env node
/*
 * Give every player on a team's roster a player account on that team. Run it on your own computer with the
 * project's admin key. Basketball (the default): adds access/{email} with role: "player" for each roster email
 * that has no access entry yet. Another team (--team blax for boys' lacrosse, glax for girls'; see js/teams.js):
 * adds that team to the entry's teams map as "player", creating the entry if there's none; an old-format entry
 * ({ role }, basketball only) becomes { teams: { bball: <its role>, blax: 'player' } }, so it keeps basketball as it was.
 *
 *   npm install --no-save firebase-admin
 *   node tools/grant-player-access.js path/to/service-account.json            # preview: changes nothing
 *   node tools/grant-player-access.js path/to/service-account.json --apply    # adds the missing entries
 *
 * Options: --team <key>   bball (default), blax or glax: whose roster, and which team to grant
 *          --all-seasons  every season's roster, not just the current one
 *          --book <name>  the book in the database (default: the team's, e.g. dalton, dalton-blax)
 *
 * The key: Firebase console → Project settings → Service accounts → Generate new private key.
 * It gives full control of the database: keep it out of this folder's commits (.gitignore skips the
 * default *-firebase-adminsdk-*.json name) and never paste it anywhere.
 *
 * A role an account already has on the team is never changed or removed (a coach on the roster keeps their
 * access); the report lists them with their role so you can check them.
 */
'use strict';
var path = require('path');

var args = process.argv.slice(2);
var keyFile = args.filter(function (a, i) { return a.charAt(0) !== '-' && args[i - 1] !== '--book' && args[i - 1] !== '--team'; })[0];
var apply = args.indexOf('--apply') >= 0, allSeasons = args.indexOf('--all-seasons') >= 0;
var BOOKS = { bball: 'dalton', blax: 'dalton-blax', glax: 'dalton-glax' };
var team = args.indexOf('--team') >= 0 ? args[args.indexOf('--team') + 1] : 'bball';
if (!BOOKS[team]) { console.log('--team must be one of: ' + Object.keys(BOOKS).join(', ')); process.exit(1); }
var bookName = args.indexOf('--book') >= 0 ? args[args.indexOf('--book') + 1] : BOOKS[team];
if (!keyFile) {
  console.log('Usage: node tools/grant-player-access.js path/to/service-account.json [--apply] [--team bball|blax|glax] [--all-seasons] [--book dalton]');
  process.exit(1);
}

var admin;
try { admin = require('firebase-admin'); } catch (e) {
  console.log('firebase-admin is not installed. Run:  npm install --no-save firebase-admin');
  process.exit(1);
}
var key = require(path.resolve(keyFile));
admin.initializeApp({ credential: admin.credential.cert(key) });
var db = admin.firestore();

function roleName(r) { return r === 'player' ? 'player' : r === 'view' ? 'view only' : 'full access'; }
// The account's role on this team, or null if it can't open it (the same reading as js/teams.js and firestore.rules).
function roleOn(data) {
  if (data.teams && typeof data.teams === 'object') return data.teams.hasOwnProperty(team) && data.teams[team] !== null ? data.teams[team] : null;
  return team === 'bball' ? (data.role || '') : null;
}
var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

(async function () {
  var book = await db.collection('books').doc(bookName).get();
  if (!book.exists || !book.data().meta) { console.log('No scorebook found at books/' + bookName + '.'); process.exit(1); }
  var meta = book.data().meta, seasons = {};
  (meta.seasons || []).forEach(function (s) { seasons[s.id] = s.name; });
  var players = (meta.players || []).filter(function (p) { return allSeasons || p.seasonId === meta.currentSeasonId; });
  console.log('Project ' + key.project_id + ', books/' + bookName + ', ' + (allSeasons ? 'all seasons' : 'season ' + (seasons[meta.currentSeasonId] || '?')) +
    ': ' + players.length + ' players on the roster.\n');

  var seen = {}, add = [], have = [], noEmail = [], bad = [];
  players.forEach(function (p) {
    var who = ((p.num ? '#' + p.num + ' ' : '') + (p.first || '') + ' ' + (p.last || '')).trim();
    var e = String(p.email || '').trim().toLowerCase();
    if (!e) return noEmail.push(who);
    if (!EMAIL.test(e) || e.indexOf('/') >= 0) return bad.push(who + ' <' + p.email + '>');
    if (seen[e]) return;
    seen[e] = who;
  });
  var emails = Object.keys(seen);
  var docs = emails.length ? await db.getAll.apply(db, emails.map(function (e) { return db.collection('access').doc(e); })) : [];
  var existing = {};
  docs.forEach(function (d, i) {
    var e = emails[i], r = d.exists ? roleOn(d.data() || {}) : null;
    if (r !== null) have.push(seen[e] + ' <' + e + '>: already has access (' + roleName(r) + ')');
    else { add.push(e); if (d.exists) existing[e] = d.data() || {}; }
  });

  if (have.length) console.log('Already on the access list (left as they are):\n  ' + have.join('\n  ') + '\n');
  if (noEmail.length) console.log('No email on the roster (can\'t be added; type it on the Roster screen first):\n  ' + noEmail.join('\n  ') + '\n');
  if (bad.length) console.log('Email doesn\'t look right (skipped; fix it on the Roster screen):\n  ' + bad.join('\n  ') + '\n');
  if (!add.length) { console.log('Nothing to add: every roster email already has access.'); process.exit(0); }

  console.log((apply ? 'Adding' : 'Would add') + ' ' + add.length + ' player account' + (add.length === 1 ? '' : 's') + ' (' + team + ': player):\n  ' +
    add.map(function (e) { return seen[e] + ' <' + e + '>' + (existing[e] ? ' (has another team already: kept)' : ''); }).join('\n  ') + '\n');
  if (!apply) { console.log('Preview only: nothing was changed. Run again with --apply to add them.'); process.exit(0); }

  var batch = db.batch();
  add.forEach(function (e) {
    var ref = db.collection('access').doc(e), old = existing[e], stamp = admin.firestore.FieldValue.serverTimestamp();
    if (!old) {
      if (team === 'bball') batch.create(ref, { role: 'player', name: seen[e], added: stamp, by: 'grant-player-access' });
      else { var t = {}; t[team] = 'player'; batch.create(ref, { teams: t, name: seen[e], added: stamp, by: 'grant-player-access' }); }
      return;
    }
    // Already on the list for another team: add this one and keep what's there.
    var teams = old.teams && typeof old.teams === 'object' ? Object.assign({}, old.teams) : { bball: old.role === 'view' || old.role === 'player' ? old.role : 'full' };
    teams[team] = 'player';
    batch.update(ref, { teams: teams, updated: stamp, by: 'grant-player-access' });
  });
  await batch.commit();
  console.log('Done: ' + add.length + ' added. They can sign in with that Google account now.');
  process.exit(0);
})().catch(function (err) { console.error('Failed: ' + (err && err.message || err)); process.exit(1); });
