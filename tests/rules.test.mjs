// Firestore rules test: per-team access (old {role} entries, new {teams} entries). Needs the Firestore emulator:
//   npm install --no-save firebase-tools @firebase/rules-unit-testing firebase
//   npx firebase emulators:exec --only firestore --project demo-sb "node tests/rules.test.mjs"
// (emulators:exec sets FIRESTORE_EMULATOR_HOST; stop tools/serve.js first, the emulator also wants port 8080.) Nothing here touches the real project.
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';

const [HOST, PORT] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':').map((v, i) => i ? +v : v);
const env = await initializeTestEnvironment({ projectId: 'demo-sb', firestore: { rules: readFileSync(process.argv[2] || new URL('../firestore.rules', import.meta.url), 'utf8'), host: HOST, port: PORT } });
const meta = { players: [{ id: 'a' }], schedule: [{ id: 's' }], seasons: [], gone: {}, updated: 1 };
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  const acc = {
    'old-full@x.org': {}, 'old-view@x.org': { role: 'view' }, 'old-player@x.org': { role: 'player' },
    'lax-player@x.org': { teams: { blax: 'player' } }, 'both@x.org': { teams: { bball: 'full', blax: 'view' } },
    'lax-full@x.org': { teams: { blax: 'full' } }, 'empty-teams@x.org': { teams: {} }
  };
  for (const [k, v] of Object.entries(acc)) await setDoc(doc(db, 'access', k), v);
  for (const b of ['dalton', 'dalton-blax']) {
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
await env.cleanup();
console.log(fails ? fails + ' failed' : 'all passed');
process.exit(fails ? 1 : 0);
