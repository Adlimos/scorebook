#!/usr/bin/env node
/*
 * Give every player on the roster a player account: adds access/{email} with role: "player" for each
 * roster email that has no access entry yet. Run it on your own computer with the project's admin key.
 *
 *   npm install --no-save firebase-admin
 *   node tools/grant-player-access.js path/to/service-account.json            # preview: changes nothing
 *   node tools/grant-player-access.js path/to/service-account.json --apply    # adds the missing entries
 *
 * Options: --all-seasons  every season's roster, not just the current one
 *          --book <name>  the book in the database (default: dalton, as in js/firebase-config.js)
 *
 * The key: Firebase console → Project settings → Service accounts → Generate new private key.
 * It gives full control of the database: keep it out of this folder's commits (.gitignore skips the
 * default *-firebase-adminsdk-*.json name) and never paste it anywhere.
 *
 * Existing access entries are never changed or removed (a coach on the roster keeps their access);
 * the report lists them with their role so you can check them.
 */
'use strict';
var path = require('path');

var args = process.argv.slice(2);
var keyFile = args.filter(function (a, i) { return a.charAt(0) !== '-' && args[i - 1] !== '--book'; })[0];
var apply = args.indexOf('--apply') >= 0, allSeasons = args.indexOf('--all-seasons') >= 0;
var bookName = args.indexOf('--book') >= 0 ? args[args.indexOf('--book') + 1] : 'dalton';
if (!keyFile) {
  console.log('Usage: node tools/grant-player-access.js path/to/service-account.json [--apply] [--all-seasons] [--book dalton]');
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
  docs.forEach(function (d, i) {
    var e = emails[i];
    if (d.exists) have.push(seen[e] + ' <' + e + '>: already has access (' + roleName((d.data() || {}).role) + ')');
    else add.push(e);
  });

  if (have.length) console.log('Already on the access list (left as they are):\n  ' + have.join('\n  ') + '\n');
  if (noEmail.length) console.log('No email on the roster (can\'t be added; type it on the Roster screen first):\n  ' + noEmail.join('\n  ') + '\n');
  if (bad.length) console.log('Email doesn\'t look right (skipped; fix it on the Roster screen):\n  ' + bad.join('\n  ') + '\n');
  if (!add.length) { console.log('Nothing to add: every roster email already has access.'); process.exit(0); }

  console.log((apply ? 'Adding' : 'Would add') + ' ' + add.length + ' player account' + (add.length === 1 ? '' : 's') + ' (role: player):\n  ' +
    add.map(function (e) { return seen[e] + ' <' + e + '>'; }).join('\n  ') + '\n');
  if (!apply) { console.log('Preview only: nothing was changed. Run again with --apply to add them.'); process.exit(0); }

  var batch = db.batch();
  add.forEach(function (e) {
    batch.create(db.collection('access').doc(e), { role: 'player', name: seen[e], added: admin.firestore.FieldValue.serverTimestamp(), by: 'grant-player-access' });
  });
  await batch.commit();
  console.log('Done: ' + add.length + ' added. They can sign in with that Google account now.');
  process.exit(0);
})().catch(function (err) { console.error('Failed: ' + (err && err.message || err)); process.exit(1); });
