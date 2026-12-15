#!/usr/bin/env node
/*
 * Give one account a role on one team, e.g. make someone the boys' lacrosse manager. Run it on your own computer
 * with the project's admin key (the same one tools/grant-player-access.js uses).
 *
 *   npm install --no-save firebase-admin
 *   node tools/set-team-role.js path/to/service-account.json coach@dalton.org --team blax --role manager            # preview
 *   node tools/set-team-role.js path/to/service-account.json coach@dalton.org --team blax --role manager --apply    # do it
 *
 * --team  bball, blax or glax (js/teams.js)
 * --role  manager  full access, and approves the team's players: typing a player's email on the roster lets
 *                  that email sign in to the team as a player (books/{book}/members, see firestore.rules)
 *         full     full access (scores games, edits everything) without being named a manager; can also approve
 *         view     view only (coaches on a laptop): reads everything, edits the roster and schedule
 *         player   reads everything, changes nothing
 *         none     takes the team away from this account (other teams are kept)
 *
 * Other teams on the account are kept as they are. An old-format entry ({ role }, basketball only) becomes
 * { teams: { bball: <its role>, <team>: <role> } } and keeps its role field, so basketball works exactly as before.
 *
 * Without the tool: Firebase console → Firestore → access → the email's document → add a field "teams" (map)
 * with "blax": "manager". If the document had no "teams" before and the person also uses basketball, add
 * "bball" to the map too, with their basketball role ("full", "view" or "player"), or they lose basketball.
 */
'use strict';
var path = require('path');

var args = process.argv.slice(2);
function opt(k) { var i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; }
var plain = args.filter(function (a, i) { return a.charAt(0) !== '-' && ['--team', '--role'].indexOf(args[i - 1]) < 0; });
var keyFile = plain[0], email = String(plain[1] || '').trim().toLowerCase();
var team = opt('--team'), role = opt('--role'), apply = args.indexOf('--apply') >= 0;
var TEAMS = ['bball', 'blax', 'glax'], ROLES = { manager: 'manager', full: 'full', view: 'view', player: 'player', none: null };
if (!keyFile || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || TEAMS.indexOf(team) < 0 || !ROLES.hasOwnProperty(role)) {
  console.log('Usage: node tools/set-team-role.js path/to/service-account.json someone@dalton.org --team bball|blax|glax --role manager|full|view|player|none [--apply]');
  process.exit(1);
}

var admin;
try { admin = require('firebase-admin'); } catch (e) {
  console.log('firebase-admin is not installed. Run:  npm install --no-save firebase-admin');
  process.exit(1);
}
admin.initializeApp({ credential: admin.credential.cert(require(path.resolve(keyFile))) });
var db = admin.firestore();

// What the account can open now (the same reading as js/teams.js fromAccess and firestore.rules).
function teamsOf(data) {
  if (!data) return {};
  if (data.teams && typeof data.teams === 'object') {
    var t = {};
    Object.keys(data.teams).forEach(function (k) { if (data.teams[k] !== null && data.teams[k] !== false) t[k] = data.teams[k] || 'full'; });
    return t;
  }
  return { bball: data.role || 'full' };
}
function show(t) { var k = Object.keys(t); return k.length ? k.map(function (x) { return x + ': ' + t[x]; }).join(', ') : 'nothing'; }

(async function () {
  var ref = db.collection('access').doc(email), snap = await ref.get(), data = snap.exists ? snap.data() : null;
  var before = teamsOf(data), after = Object.assign({}, before);
  if (ROLES[role] === null) delete after[team]; else after[team] = ROLES[role];
  console.log(email);
  console.log('  now:   ' + show(before));
  console.log('  after: ' + show(after));
  if (JSON.stringify(before) === JSON.stringify(after)) { console.log('Nothing to change.'); process.exit(0); }
  if (!apply) { console.log('Preview only. Add --apply to save it.'); process.exit(0); }
  var out = Object.assign({}, data || {});
  out.teams = after;   // teams decides everything once it's there; an old role field is kept for older app versions
  await ref.set(out);
  console.log('Saved.');
  process.exit(0);
})().catch(function (e) { console.error(e.message || e); process.exit(1); });
