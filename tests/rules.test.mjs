// Firestore rules test: per-team access (old {role} entries, new {teams} entries). Needs the Firestore emulator:
//   npm install --no-save firebase-tools @firebase/rules-unit-testing firebase
//   npx firebase emulators:exec --only firestore --project demo-sb "node tests/rules.test.mjs"
// (emulators:exec sets FIRESTORE_EMULATOR_HOST; stop tools/serve.js first, the emulator also wants port 8080.) Nothing here touches the real project.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';

const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':').map((v, i) => i ? +v : v);
const env = await initializeTestEnvironment({ projectId: 'demo-sb', firestore: { rules: readFileSync(process.argv[2] || new URL('../firestore.rules', import.meta.url), 'utf8'), host: HOST, port: PORT } });
const meta = { players: [{ id: 'a' }], schedule: [{ id: 's' }], seasons: [], gone: {}, updated: 1 };
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  const acc = {
    'old-full@x.org': {}, 'old-view@x.org': { role: 'view' }, 'old-player@x.org': { role: 'player' },
    'lax-player@x.org': { teams: { blax: 'player' } }, 'both@x.org': { teams: { bball: 'full', blax: 'view' } },
    'lax-full@x.org': { teams: { blax: 'full' } }, 'empty-teams@x.org': { teams: {} },
    'lax-mgr@x.org': { teams: { blax: 'manager' } }, 'girls-mgr@x.org': { teams: { glax: 'manager' } }
  };
  for (const [k, v] of Object.entries(acc)) await setDoc(doc(db, 'access', k), v);
  await setDoc(doc(db, 'books', 'dalton-blax', 'members', 'approved@x.org'), { role: 'player', name: 'A', by: 'lax-mgr@x.org', at: 1 });
  for (const b of ['dalton', 'dalton-blax', 'dalton-glax']) {
    await setDoc(doc(db, 'books', b), { meta, updated: 1 });
    await setDoc(doc(db, 'books', b, 'games', 'g1'), { game: { id: 'g1', status: 'live' }, updated: 1 });
  }
});
const as = (e) => env.authenticatedContext(e, { email: e, email_verified: true }).firestore();
let fails = 0;
async function t(name, p, ok) {
  try { await (ok ? assertSucceeds(p) : assertFails(p)); console.log('ok  ', name); }
  catch (e) { fails++; console.log('FAIL', name, e.message); }
}
const read = (e, b) => getDoc(doc(as(e), 'books', b));
const writeGame = (e, b) => setDoc(doc(as(e), 'books', b, 'games', 'g2'), { game: { id: 'g2', status: 'live' }, updated: 2 });
const editRoster = (e, b) => updateDoc(doc(as(e), 'books', b), { 'meta.players': [{ id: 'a' }, { id: 'b' }], 'meta.updated': 2, updated: 2 });
const nb = 'dalton-blax';
// old format (basketball only) still works exactly as before
await t('old full reads bball', read('old-full@x.org', 'dalton'), true);
await t('old full writes bball game', writeGame('old-full@x.org', 'dalton'), true);
await t('old full cannot read lax', read('old-full@x.org', nb), false);
await t('old view reads bball', read('old-view@x.org', 'dalton'), true);
await t('old view edits bball roster', editRoster('old-view@x.org', 'dalton'), true);
await t('old view cannot write bball game', writeGame('old-view@x.org', 'dalton'), false);
await t('old player reads bball', read('old-player@x.org', 'dalton'), true);
await t('old player cannot edit roster', editRoster('old-player@x.org', 'dalton'), false);
// lacrosse-only player
await t('lax player reads lax', read('lax-player@x.org', nb), true);
await t('lax player cannot read bball', read('lax-player@x.org', 'dalton'), false);
await t('lax player cannot write lax game', writeGame('lax-player@x.org', nb), false);
await t('lax player cannot edit lax roster', editRoster('lax-player@x.org', nb), false);
// both teams, different roles
await t('both: writes bball game', writeGame('both@x.org', 'dalton'), true);
await t('both: reads lax', read('both@x.org', nb), true);
await t('both: edits lax roster (view)', editRoster('both@x.org', nb), true);
await t('both: cannot write lax game (view)', writeGame('both@x.org', nb), false);
// full lacrosse
await t('lax full writes lax game', writeGame('lax-full@x.org', nb), true);
await t('lax full cannot read bball', read('lax-full@x.org', 'dalton'), false);
// edge cases
await t('empty teams reads nothing (bball)', read('empty-teams@x.org', 'dalton'), false);
await t('not on list reads nothing', read('stranger@x.org', 'dalton'), false);
await t('unknown book refused', read('old-full@x.org', 'other'), false);
// managers and the members they approve
const mem = (e, b, who, data) => setDoc(doc(as(e), 'books', b, 'members', who), data);
const okMember = (by) => ({ role: 'player', name: 'New Player', by, at: Date.now() });
await t('manager writes lax game', writeGame('lax-mgr@x.org', nb), true);
await t('manager cannot read bball', read('lax-mgr@x.org', 'dalton'), false);
await t('manager approves a player', mem('lax-mgr@x.org', nb, 'new@x.org', okMember('lax-mgr@x.org')), true);
await t('approved player reads lax', read('new@x.org', nb), true);
await t('approved player cannot read bball', read('new@x.org', 'dalton'), false);
await t('approved player cannot read girls', read('new@x.org', 'dalton-glax'), false);
await t('approved player cannot write lax game', writeGame('new@x.org', nb), false);
await t('approved player cannot edit roster', editRoster('new@x.org', nb), false);
await t('approved player reads own member entry', getDoc(doc(as('new@x.org'), 'books', nb, 'members', 'new@x.org')), true);
await t('approved player cannot read others\' entries', getDoc(doc(as('new@x.org'), 'books', nb, 'members', 'approved@x.org')), false);
await t('approved player cannot approve others', mem('new@x.org', nb, 'friend@x.org', okMember('new@x.org')), false);
await t('manager cannot approve as anything but player', mem('lax-mgr@x.org', nb, 'x2@x.org', { ...okMember('lax-mgr@x.org'), role: 'full' }), false);
await t('manager cannot add extra fields', mem('lax-mgr@x.org', nb, 'x3@x.org', { ...okMember('lax-mgr@x.org'), teams: { bball: 'full' } }), false);
await t('manager must sign as themselves', mem('lax-mgr@x.org', nb, 'x4@x.org', okMember('someone@x.org')), false);
await t('manager cannot approve on another team', mem('lax-mgr@x.org', 'dalton-glax', 'x5@x.org', okMember('lax-mgr@x.org')), false);
await t('manager cannot approve on basketball', mem('lax-mgr@x.org', 'dalton', 'x6@x.org', okMember('lax-mgr@x.org')), false);
await t('girls manager cannot approve on boys', mem('girls-mgr@x.org', nb, 'x7@x.org', okMember('girls-mgr@x.org')), false);
await t('manager cannot write the access list', setDoc(doc(as('lax-mgr@x.org'), 'access', 'x8@x.org'), { teams: { blax: 'player' } }), false);
await t('manager lists members', getDocs(collection(as('lax-mgr@x.org'), 'books', nb, 'members')), true);
await t('view coach cannot list members', getDocs(collection(as('both@x.org'), 'books', nb, 'members')), false);
await t('view coach cannot approve', mem('both@x.org', nb, 'x9@x.org', okMember('both@x.org')), false);
await t('lax full can approve', mem('lax-full@x.org', nb, 'x10@x.org', okMember('lax-full@x.org')), true);
await t('manager removes a member', deleteDoc(doc(as('lax-mgr@x.org'), 'books', nb, 'members', 'new@x.org')), true);
await t('removed player can no longer read lax', read('new@x.org', nb), false);
await t('stranger cannot remove members', deleteDoc(doc(as('stranger@x.org'), 'books', nb, 'members', 'approved@x.org')), false);
await t('old bball player unaffected by members', read('old-player@x.org', 'dalton'), true);
await env.cleanup();
console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
