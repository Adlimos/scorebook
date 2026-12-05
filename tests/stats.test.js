// Run with: node tests/stats.test.js
// Season stats (js/stats.js), checked on a small hand-made game and on the sample season.
var assert = require('assert'), vm = require('vm'), fs = require('fs'), path = require('path');

// The browser files attach to a shared global, so load them into one context.
var ctx = { Math: Math, Date: Date, JSON: JSON, Object: Object, Array: Array, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN };
ctx.window = ctx;
vm.createContext(ctx);
['js/core.js', 'js/sample.js', 'js/stats.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
});
var C = ctx.SBCore, S = ctx.SBStatsCalc, Sheets = ctx.SBStats;

var seq = 0;
function ev(q, tm, p, t, v) { return { s: ++seq, q: q, tm: tm, p: p, t: t, v: v }; }
var five = ['a', 'b', 'c', 'd', 'e'];
function game(id, date, events, opts) {
  opts = opts || {};
  return { id: id, date: date, opponent: opts.opponent || 'Opp', homeAway: opts.homeAway || 'home', rules: C.copyRules({}), quarter: 4,
    status: 'final', events: events, starters: five.slice(), appeared: five.concat(opts.bench || []), subLog: true };
}

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('on-court points, possessions and lineup units follow the subs', function () {
  var g = game('g1', '2026-12-01', [
    ev(1, 'us', 'a', 'make', 2),            // a-e on: +2, 1 possession
    ev(1, 'them', '4', 'make', 3),          // -3
    ev(2, 'us', 'e', 'sub', 'out'), ev(2, 'us', 'f', 'sub', 'in'),
    ev(2, 'us', 'f', 'miss', 3), ev(2, 'us', 'b', 'reb', 'o'), ev(2, 'us', 'f', 'make', 3), // a-d + f: +3, 1 possession
    ev(4, 'us', 'a', 'to')                  // a-d + f: 1 possession
  ], { bench: ['f'] });
  var R = S.compute([g], [{ id: 'a' }, { id: 'e' }, { id: 'f' }]), a = R.players.a, e = R.players.e, f = R.players.f;
  assert.strictEqual(a.onFor, 5); assert.strictEqual(a.onAgainst, 3);
  assert.strictEqual(e.onFor, 2); assert.strictEqual(e.onAgainst, 3);
  assert.strictEqual(f.onFor, 3); assert.strictEqual(f.gs, 0); assert.strictEqual(a.gs, 1);
  assert.strictEqual(Math.round(a.onPoss * 100) / 100, 3);
  assert.strictEqual(Math.round(e.onPoss * 100) / 100, 1);
  assert.strictEqual(R.units.length, 2);
  var withF = R.units.filter(function (u) { return u.ids.indexOf('f') >= 0; })[0];
  assert.deepStrictEqual([withF.pf, withF.pa, Math.round(withF.poss)], [3, 0, 2]);
  assert.strictEqual(e.periods, 1);   // only on court in Q1
  assert.strictEqual(a.periods, 3);   // Q1, Q2 and Q4 had plays while on court
});

test('record, splits, halftime and streak', function () {
  var w1 = game('w1', '2026-12-01', [ev(1, 'us', 'a', 'make', 2), ev(3, 'them', '1', 'make', 1)]);
  var l1 = game('l1', '2026-12-05', [ev(1, 'them', '1', 'make', 2), ev(4, 'us', 'a', 'make', 1)], { homeAway: 'away' });
  var w2 = game('w2', '2026-12-09', [ev(2, 'them', '1', 'make', 2), ev(3, 'us', 'b', 'make', 3)], { homeAway: 'away' });
  var T = S.compute([w2, w1, l1], []).team;
  assert.deepStrictEqual([T.rec.w, T.rec.l], [2, 1]);
  assert.deepStrictEqual([T.home.w, T.home.l, T.away.w, T.away.l], [1, 0, 1, 1]);
  assert.deepStrictEqual([T.leadHalf.w, T.trailHalf.w, T.trailHalf.l], [1, 1, 1]);
  assert.deepStrictEqual([T.first.w, T.oppFirst.w, T.oppFirst.l], [1, 1, 1]);
  assert.strictEqual(T.close.w + T.close.l, 3);
  assert.strictEqual(T.streak, 'W1');
});

test('advanced formulas', function () {
  var l = C.emptyLine();
  l.pts = 20; l.fgm = 7; l.fga = 14; l.tpm = 2; l.tpa = 5; l.ftm = 4; l.fta = 5; l.oreb = 2; l.dreb = 8; l.ast = 3; l.stl = 1; l.blk = 1; l.to = 2; l.pf = 2;
  assert.strictEqual(S.efg(l), 8 / 14);
  assert.strictEqual(Math.round(S.ts(l) * 1000), Math.round(20 / (2 * (14 + 2.2)) * 1000));
  assert.strictEqual(S.poss(l), 14 - 2 + 2 + 0.44 * 5);
  assert.strictEqual(S.doubles(l), 2);
});

function line(pts, fgm, fga, ftm, fta, o, d, s, b, a, t, pf) {
  var l = C.emptyLine();
  l.pts = pts; l.fgm = fgm; l.fga = fga; l.ftm = ftm; l.fta = fta; l.oreb = o; l.dreb = d; l.stl = s; l.blk = b; l.ast = a; l.to = t; l.pf = pf;
  return l;
}
test('Game Score: the formula on typical games, and 0–100', function () {
  function r2(x) { return Math.round(x * 100) / 100; }
  // Game Score = raw × 100 ÷ 32.
  var cases = [[line(2, 1, 2, 0, 0, 0, 1, 0, 0, 0, 0, 1), 1.20, 3.75, 'Below Average'], [line(6, 3, 6, 0, 0, 1, 2, 1, 0, 2, 1, 2), 6.37, 19.89, 'Average'],
    [line(12, 5, 10, 2, 2, 1, 4, 2, 0, 3, 2, 2), 12.18, 38.05, 'Good'], [line(22, 8, 15, 6, 8, 2, 6, 2, 1, 4, 3, 2), 19.95, 62.34, 'Outstanding'],
    [line(32, 12, 20, 8, 10, 4, 8, 3, 2, 6, 3, 2), 30.345, 94.83, 'Amazing'], [line(20, 9, 30, 2, 2, 0, 0, 0, 0, 0, 0, 0), -1.57, 0, 'Poor'],
    [line(40, 15, 24, 8, 9, 5, 10, 4, 2, 8, 3, 2), null, 100, 'Amazing']];
  cases.forEach(function (k) {
    var raw = C.rawScore(k[0]), gs = C.gameScore(k[0]);
    if (k[1] !== null) assert.ok(Math.abs(raw - k[1]) < 0.006, 'raw ' + raw + ' vs ' + k[1]);
    assert.strictEqual(r2(gs), k[2]);
    assert.strictEqual(C.gsLevel(gs, raw).label, k[3]);
  });
  assert.strictEqual(C.fmtGs(33.8166), '33.82');
  assert.strictEqual(C.gsLevel(14.999).label, 'Average');   // shown as 15.00
  assert.strictEqual(C.gsLevel(14.98).label, 'Below Average');
  // Turnovers: 1, 1.05, 1.15, 1.35, 1.75, 2.55, 4.15, 7.35, then 10 each.
  var costs = [], prev = 0;
  for (var t = 1; t <= 10; t++) { var v = C.rawScore(line(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, t, 0)); costs.push(r2(prev - v)); prev = v; }
  assert.deepStrictEqual(costs, [1, 1.05, 1.15, 1.35, 1.75, 2.55, 4.15, 7.35, 10, 10]);
  // Free throw attempts: −0.40 down to −0.10, never positive.
  prev = C.rawScore(line(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
  for (var n = 1; n <= 30; n++) { var x = C.rawScore(line(0, 0, 0, 0, n, 0, 0, 0, 0, 0, 0, 0)); assert.ok(x < prev, 'FT attempt ' + n); prev = x; }
  // A made shot or free throw never lowers the score, and a miss never raises it.
  for (var fga = 0; fga <= 35; fga++) for (var fgm = 0; fgm <= fga; fgm++) {
    var base = C.rawScore(line(fgm * 2, fgm, fga, 0, 0, 0, 0, 0, 0, 0, 0, 0));
    assert.ok(C.rawScore(line(fgm * 2 + 2, fgm + 1, fga + 1, 0, 0, 0, 0, 0, 0, 0, 0, 0)) > base, 'make at ' + fgm + '-' + fga);
    assert.ok(C.rawScore(line(fgm * 2, fgm, fga + 1, 0, 0, 0, 0, 0, 0, 0, 0, 0)) < base, 'miss at ' + fgm + '-' + fga);
  }
  for (var fta = 0; fta <= 40; fta++) for (var ftm = 0; ftm <= fta; ftm++) {
    var b2 = C.rawScore(line(10 + ftm, 4, 8, ftm, fta, 0, 0, 0, 0, 0, 0, 0));
    assert.ok(C.rawScore(line(11 + ftm, 4, 8, ftm + 1, fta + 1, 0, 0, 0, 0, 0, 0, 0)) > b2, 'made FT');
    assert.ok(C.rawScore(line(10 + ftm, 4, 8, ftm, fta + 1, 0, 0, 0, 0, 0, 0, 0)) < b2, 'missed FT');
  }
});

test('Game Score: grenades, clutch shots, stops (extra passes count for nothing), flagrants and the scale', function () {
  var c = C.computeGame({ quarter: 4, events: [
    { s: 1, q: 1, tm: 'us', p: 'a', t: 'miss', v: 3, gr: 1 },   // grenade miss: only the −0.20 attempt
    { s: 2, q: 1, tm: 'us', p: 'b', t: 'make', v: 3, gr: 1 },   // grenade make: a normal make, 3 + 0.4 − 0.2
    { s: 3, q: 4, tm: 'us', p: 'c', t: 'make', v: 2, cl: 1 },   // clutch: 2 + 0.4 − 0.2 + 0.25
    { s: 4, q: 2, tm: 'us', p: 'd', t: 'xp' }, { s: 5, q: 2, tm: 'us', p: 'd', t: 'dstop' },
    { s: 6, q: 3, tm: 'us', p: 'e', t: 'foul', v: 'f' }         // flagrant: ejected under NFHS
  ] });
  var P = c.players;
  assert.deepStrictEqual([P.a.fga, P.a.ga, P.a.gm, P.a.tpa, P.a.pts], [0, 1, 0, 0, 0]);
  assert.strictEqual(C.rawScore(P.a), -0.2);
  // A made grenade and a clutch shot are normal attempts and makes.
  assert.deepStrictEqual([P.b.fga, P.b.fgm, P.b.tpa, P.b.tpm, P.b.pts], [1, 1, 1, 1, 3]);
  assert.deepStrictEqual([P.c.fga, P.c.fgm, P.c.cs, P.c.pts], [1, 1, 1, 2]);
  assert.strictEqual(C.rawScore(P.b), 3.2);
  assert.strictEqual(C.rawScore(P.c), 2.45);
  assert.strictEqual(C.rawScore(P.d), 1.25);   // the stop only: an extra pass adds nothing
  assert.deepStrictEqual([P.e.pf, P.e.ff, P.e.ej], [1, 1, 1]);
  assert.strictEqual(C.outReason(P.e, c.rules), 'ejected');
  assert.strictEqual(C.rawScore(P.e), -0.75 - 2 - 10);
  assert.strictEqual(C.gameScore(P.e), 0);
  assert.strictEqual(C.gsLevel(0, -12.75).label, 'Poor');
  assert.strictEqual(C.gsLevel(15).label, 'Average');
  assert.strictEqual(C.gsLevel(44.99).label, 'Good');
  assert.strictEqual(C.gsLevel(80).label, 'Amazing');
  // A technical is also a personal foul: −0.75 − 3.
  c = C.computeGame({ events: [{ s: 1, q: 1, tm: 'us', p: 't', t: 'foul', v: 't' }] });
  assert.strictEqual(C.rawScore(c.players.t), -3.75);
  // Flagrants don't eject when the rules say so.
  c = C.computeGame({ rules: C.copyRules({ flagrantOut: 0 }), events: [{ s: 1, q: 1, tm: 'us', p: 'e', t: 'foul', v: 'f' }] });
  assert.strictEqual(c.players.e.ej, 0);
});

test('Game Score averages: every player who played counts', function () {
  var g1 = game('b1', '2026-12-01', [ev(1, 'us', 'a', 'make', 2), ev(1, 'us', 'b', 'make', 3)]);
  var R = S.compute([g1], []);
  // a: 2 + 0.4 − 0.2, b: 3 + 0.4 − 0.2; c, d and e appeared with nothing: two scores and three zeros over five.
  var want = (C.gameScoreOf(2.2) + C.gameScoreOf(3.2)) / 5;
  assert.strictEqual(Math.round(R.team.gsSum / R.team.gsN * 10) / 10, Math.round(want * 10) / 10);
});

test('sample season: player totals add up to the team, every sheet renders', function () {
  var n = 0, meta = { currentSeasonId: 's1', settings: { rules: C.copyRules({}) }, players: [] };
  var out = ctx.SBSample.build(meta, function () { return 'id' + (++n); });
  var finals = out.games.filter(function (g) { return g.status === 'final'; });
  assert.strictEqual(finals.length, 6);
  // Every sample game has a full opponent list (more than 10 numbers), so checks run with a big opponent column.
  out.games.forEach(function (g) { assert.ok((g.oppNums || []).length > 10, g.opponent + ': ' + (g.oppNums || []).length + ' opponent numbers'); });
  var R = S.compute(finals, out.players), pts = 0, ast = 0;
  Object.keys(R.players).forEach(function (id) { pts += R.players[id].line.pts; ast += R.players[id].line.ast; });
  assert.strictEqual(pts, R.team.us.pts);
  assert.strictEqual(ast, R.team.us.ast);
  assert.strictEqual(R.team.pf, R.team.us.pts);
  // Every unit's points add up to the game totals (all sample games log subs and always have five on).
  var upf = R.units.reduce(function (a, u) { return a + u.pf; }, 0);
  assert.strictEqual(upf, R.team.pf);
  var c2 = { teamName: 'Dalton', oppWord: 'Opponents', season: '2026–27', filter: 'All games', players: out.players, on: C.pctShown({}), link: true,
    find: function (id) { return out.players.filter(function (p) { return p.id === id; })[0] || null; },
    name: function (p) { return p.first || ''; }, jersey: function (p) { return p.num || '?'; }, full: function (p) { return p.first + ' ' + p.last; },
    periodLabel: function (q) { return 'Q' + q; } };
  ['overview', 'team', 'leaders', 'lineups', 'games'].forEach(function (k) { assert.ok(/class="sx/.test(Sheets[k](R, c2)), k); });
  Object.keys(Sheets.VIEWS).forEach(function (v) { assert.ok(/sx-players/.test(Sheets.players(R, c2, v)), v); });
  assert.ok(/sx-hero/.test(Sheets.player(R, c2, out.players[0].id)));
  assert.ok(/sx-gshero/.test(Sheets.player(R, c2, out.players[0].id, true)));
  // Every Game Score is on the 0–100 scale.
  var avg = R.team.gsSum / R.team.gsN;
  assert.ok(avg > 0 && avg < 100, 'average Game Score ' + avg);
  // No finished games: sheets say so instead of breaking.
  var E = S.compute([], out.players);
  assert.ok(/No finished games/.test(Sheets.team(E, c2)));
  assert.ok(/No finished games/.test(Sheets.player(E, c2, out.players[0].id)));
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); console.log('ok   ' + t[0]); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n     ' + e.message); }
});
console.log('\n' + (tests.length - failed) + '/' + tests.length + ' passed');
if (failed) process.exit(1);
