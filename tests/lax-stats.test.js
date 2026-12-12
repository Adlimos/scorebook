// Run with: node tests/lax-stats.test.js
var assert = require('assert');
var X = require('../js/lax-core.js');
var S = require('../js/lax-stats.js');

var seq = 0;
function ev(q, tm, p, t, v, extra) { var e = { s: ++seq, q: q, tm: tm, p: p, t: t, v: v }; for (var k in extra || {}) e[k] = extra[k]; return e; }
var R = [{ id: 'A1' }, { id: 'A2' }, { id: 'G1' }];
function games() {
  seq = 0;
  // Home win 3-1 (A1's second goal is the game-winner), then an away loss 1-2 to the same school, typed differently.
  var g1 = { id: 'g1', rules: X.copyRules(), quarter: 4, goalie: 'G1', opponent: 'Riverdale', date: '2027-03-20', homeAway: 'home', roster: R, events: [
    ev(1, 'us', 'A1', 'goal', undefined, { a: 'A2' }), ev(1, 'them', '23', 'goal'), ev(2, 'us', 'A1', 'goal', undefined, { a: 'A2' }),
    ev(2, 'us', 'G1', 'save'), ev(3, 'us', 'A2', 'goal'), ev(4, 'us', 'A1', 'shot', 'wide')] };
  var g2 = { id: 'g2', rules: X.copyRules(), quarter: 4, goalie: 'G1', opponent: 'riverdale ', date: '2027-03-27', homeAway: 'away', roster: R, events: [
    ev(1, 'them', '23', 'goal'), ev(2, 'us', 'A2', 'goal', undefined, { a: 'A1' }), ev(3, 'them', '9', 'goal'),
    ev(3, 'us', 'G1', 'save'), ev(3, 'us', 'G1', 'save')] };
  return [g2, g1]; // out of order on purpose: compute sorts by date
}

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('team record, splits, goals and streak', function () {
  var T = S.compute(games(), R).team;
  assert.deepStrictEqual(T.rec, { w: 1, l: 1, t: 0 });
  assert.deepStrictEqual(T.home, { w: 1, l: 0, t: 0 });
  assert.deepStrictEqual(T.away, { w: 0, l: 1, t: 0 });
  assert.strictEqual(T.gf, 4); assert.strictEqual(T.ga, 3);
  assert.strictEqual(T.streak, 'L1');
  assert.deepStrictEqual(T.first, { w: 1, l: 0, t: 0 }, 'scored first and won');
  assert.deepStrictEqual(T.oppFirst, { w: 0, l: 1, t: 0 });
});

test('game details: game-winning goal, first goal, goalie of record', function () {
  var D = S.compute(games(), R).details;
  assert.deepStrictEqual(D.map(function (d) { return d.g.id; }), ['g1', 'g2']);
  assert.strictEqual(D[0].gwg, 'A1'); assert.strictEqual(D[0].first, 'us'); assert.strictEqual(D[0].dec, 'G1');
  assert.strictEqual(D[0].unast, 1);
  assert.strictEqual(D[1].gwg, ''); assert.strictEqual(D[1].first, 'them');
});

test('players: totals, multi-goal games, assist connections', function () {
  var r = S.compute(games(), R);
  assert.strictEqual(r.players.A1.gp, 2);
  assert.strictEqual(r.players.A1.line.g, 2); assert.strictEqual(r.players.A1.line.a, 1);
  assert.strictEqual(r.players.A1.gwg, 1); assert.strictEqual(r.players.A1.multi, 1);
  assert.deepStrictEqual(r.conn, [{ a: 'A2', p: 'A1', n: 2 }, { a: 'A1', p: 'A2', n: 1 }]);
});

test('goalie: record, saves, goals against', function () {
  var gk = S.compute(games(), R).players.G1.gk;
  assert.strictEqual(gk.gp, 2);
  assert.deepStrictEqual(gk.rec, { w: 1, l: 1, t: 0 });
  assert.strictEqual(gk.sv, 3); assert.strictEqual(gk.ga, 3);
});

test('opponents are grouped by name, ignoring case and spaces', function () {
  var O = S.compute(games(), R).opponents;
  assert.strictEqual(O.length, 1);
  assert.strictEqual(O[0].name, 'Riverdale');
  assert.strictEqual(O[0].games.length, 2);
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + e.message); }
});
console.log(tests.length - failed + '/' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
