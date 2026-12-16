// Run with: node tests/lax-core.test.js
var assert = require('assert');
var X = require('../js/lax-core.js');

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

// A small scripted game: A1 scores (assisted by A2) with a faceoff win, B scores on G1, the goalie changes,
// a save by G2, a man-up goal, penalties and clears.
var seq = 0;
function ev(q, tm, p, t, v, extra) { var e = { s: ++seq, q: q, tm: tm, p: p, t: t, v: v }; for (var k in extra || {}) e[k] = extra[k]; return e; }
function game() {
  seq = 0;
  return {
    id: 'g1', rules: X.copyRules(), quarter: 4, goalie: 'G1', opponent: 'Riverdale', date: '2027-03-20', homeAway: 'home',
    roster: [{ id: 'A1' }, { id: 'A2' }, { id: 'M1' }, { id: 'G1' }, { id: 'G2' }],
    events: [
      ev(1, 'us', 'M1', 'fo', 'w'),
      ev(1, 'us', 'M1', 'gb'),
      ev(1, 'us', 'A1', 'goal', undefined, { a: 'A2' }),
      ev(1, 'us', 'M1', 'fo', 'l'),
      ev(1, 'us', 'G1', 'save'),
      ev(1, 'them', '23', 'goal'),
      ev(2, 'us', 'A1', 'shot', 'saved'),
      ev(2, 'us', 'A2', 'shot', 'wide'),
      ev(2, 'us', 'A2', 'shot', 'post'),
      ev(2, 'us', 'M1', 'ct'),
      ev(2, 'us', 'M1', 'to'),
      ev(2, 'us', 'M1', 'pen', 1, { w: 'Slashing', k: 'p' }),
      ev(2, 'them', '', 'goal', undefined, { emo: 'up' }),
      ev(3, 'us', 'G2', 'goalie'),
      ev(3, 'us', '', 'save'),
      ev(3, 'us', 'G2', 'save'),
      ev(3, 'them', '23', 'goal'),
      ev(3, 'us', 'A2', 'pen', 0.5, { w: 'Push', k: 't' }),
      ev(4, 'us', 'A2', 'goal', undefined, { emo: 'up' }),
      ev(4, 'us', '', 'clear', 'y'),
      ev(4, 'us', '', 'clear', 'n'),
      ev(4, 'us', '', 'clear', 'y'),
      ev(4, 'us', '', 'timeout'),
      ev(4, 'them', '', 'timeout')
    ]
  };
}

test('game story: periods, runs, period ends, penalty kill, assists', function () {
  var S = X.gameStory(game());
  assert.strictEqual(S.periods.length, 4);
  assert.deepStrictEqual([S.periods[0].g, S.periods[0].ga, S.periods[0].fow, S.periods[0].fol, S.periods[0].sv], [1, 1, 1, 1, 1]);
  assert.deepStrictEqual([S.periods[1].sh, S.periods[1].sog, S.periods[1].wide, S.periods[1].post, S.periods[1].pim, S.periods[1].emoga], [3, 1, 1, 1, 1, 1]);
  assert.deepStrictEqual([S.periods[2].sv, S.periods[2].pim], [2, 0.5]);
  assert.deepStrictEqual([S.periods[3].emog, S.periods[3].cly, S.periods[3].cln, S.periods[3].toUs, S.periods[3].toThem], [1, 2, 1, 1, 1]);
  assert.deepStrictEqual(S.ends, [{ us: 1, them: 1 }, { us: 1, them: 2 }, { us: 1, them: 3 }, { us: 2, them: 3 }]);
  assert.strictEqual(S.runThem.n, 3); assert.deepStrictEqual(S.runThem.from, { us: 1, them: 0 }); assert.deepStrictEqual(S.runThem.to, { us: 1, them: 3 });
  assert.strictEqual(S.runUs.n, 1);
  assert.deepStrictEqual(S.state, { ahead: 0, level: 1, behind: 1 });
  assert.deepStrictEqual(S.pk, { pens: 2, ga: 1, killed: 1 });
  assert.deepStrictEqual(S.pairs, [{ a: 'A2', p: 'A1', n: 1 }]);
  assert.deepStrictEqual(S.shots, { g: 2, saved: 1, wide: 1, post: 1, blk: 0 });
  assert.deepStrictEqual(S.theirShots, { g: 3, saved: 3 });
  assert.strictEqual(S.pens.length, 2); assert.strictEqual(S.pens[0].w, 'Slashing');
  assert.strictEqual(S.firstGoal.tm, 'us');
});

test('score and goals by quarter', function () {
  var c = X.computeGame(game());
  assert.deepStrictEqual(c.score, { us: 2, them: 3 });
  assert.deepStrictEqual(c.byQ.us, [1, 0, 0, 1]);
  assert.deepStrictEqual(c.byQ.them, [1, 1, 1, 0]);
});

test('player lines: goals, assists, shots, shots on goal', function () {
  var c = X.computeGame(game());
  assert.strictEqual(c.lines.A1.g, 1); assert.strictEqual(c.lines.A1.sh, 2); assert.strictEqual(c.lines.A1.sog, 2);
  assert.strictEqual(c.lines.A2.a, 1); assert.strictEqual(c.lines.A2.g, 1);
  assert.strictEqual(c.lines.A2.sh, 3, 'goal + wide + post');
  assert.strictEqual(c.lines.A2.sog, 1, 'wide and post are not on goal');
  assert.strictEqual(c.lines.A2.post, 1); assert.strictEqual(c.lines.A2.wide, 1);
  assert.strictEqual(X.pts(c.lines.A2), 2);
  assert.strictEqual(c.team.sh, 5); assert.strictEqual(c.team.sog, 3);
});

test('faceoffs, ground balls, caused turnovers, turnovers', function () {
  var c = X.computeGame(game());
  assert.strictEqual(c.lines.M1.fow, 1); assert.strictEqual(c.lines.M1.fol, 1);
  assert.deepStrictEqual(c.fo, { w: 1, l: 1 });
  assert.strictEqual(c.lines.M1.gb, 1); assert.strictEqual(c.lines.M1.ct, 1); assert.strictEqual(c.lines.M1.to, 1);
});

test('goals against go to the goalie in net; a save with no player goes to him too', function () {
  var c = X.computeGame(game());
  assert.strictEqual(c.goalies.G1.ga, 2); assert.strictEqual(c.goalies.G1.sv, 1);
  assert.strictEqual(c.goalies.G2.ga, 1); assert.strictEqual(c.goalies.G2.sv, 2);
  assert.strictEqual(c.lines.G2.sv, 2);
  assert.strictEqual(c.goalie, 'G2');
  assert.strictEqual(X.currentGoalie(game()), 'G2');
  assert.strictEqual(c.oppSog, 6, 'their shots on goal = our saves + their goals');
  assert.strictEqual(X.fmtSv(2, 1), '.667');
  assert.strictEqual(X.fmtSv(0, 0), '—');
  assert.strictEqual(c.goalies.G1.gq, 2, 'G1 was in goal in Q1 and Q2');
  assert.strictEqual(c.goalies.G2.gq, 2, 'G2 in Q3 and Q4');
});

test('man-up goals, penalties, clears, timeouts', function () {
  var c = X.computeGame(game());
  assert.strictEqual(c.emo.upG, 1); assert.strictEqual(c.emo.downG, 1);
  assert.strictEqual(c.lines.M1.pim, 1); assert.strictEqual(c.lines.A2.pim, 0.5);
  assert.strictEqual(c.team.pen, 2); assert.strictEqual(c.team.pim, 1.5);
  assert.strictEqual(X.fmtMin(1.5), '1:30');
  assert.deepStrictEqual(c.clears, { y: 2, n: 1 });
  assert.deepStrictEqual(c.timeouts, { us: [4], them: [4] });
});

test('opponent goals by jersey number, and the scoring order', function () {
  var c = X.computeGame(game());
  assert.strictEqual(c.opp['23'].g, 2); assert.deepStrictEqual(c.opp['23'].q, [1, 3]);
  assert.strictEqual(c.opp[''].g, 1);
  assert.strictEqual(c.flow.length, 5);
  assert.deepStrictEqual(c.flow.map(function (f) { return f.us + '-' + f.them; }), ['1-0', '1-1', '1-2', '1-3', '2-3']);
  assert.strictEqual(c.flow[1].goalie, 'G1'); assert.strictEqual(c.flow[3].goalie, 'G2');
  assert.strictEqual(c.lead.ties, 1);
});

test('timeouts left: per half, and per overtime', function () {
  var g = game();
  assert.strictEqual(X.timeoutsLeft(g, 'us'), 1, 'used one in the second half');
  g.quarter = 2;
  assert.strictEqual(X.timeoutsLeft(g, 'us'), 2, 'none used in the first half');
  g.quarter = 5;
  assert.strictEqual(X.timeoutsLeft(g, 'us'), 1, 'one in overtime');
});

test('girls: draws, free positions and cards', function () {
  var g = { rules: X.defaultRules('girls'), quarter: 2, goalie: 'G', events: [
    { s: 1, q: 1, tm: 'us', p: 'C', t: 'draw', v: 'w' },
    { s: 2, q: 1, tm: 'us', p: '', t: 'draw', v: 'l' },
    { s: 3, q: 1, tm: 'us', p: 'A', t: 'goal', fp: 1 },
    { s: 4, q: 1, tm: 'us', p: 'A', t: 'shot', v: 'saved', fp: 1 },
    { s: 5, q: 2, tm: 'us', p: 'C', t: 'pen', v: 'y', w: 'Dangerous check' }
  ] };
  var c = X.computeGame(g);
  assert.strictEqual(X.isGirls(c.rules), true);
  assert.strictEqual(c.rules.periods, 2);
  assert.strictEqual(X.periodLabel(2, c.rules), 'H2');
  assert.deepStrictEqual(c.draws, { w: 1, l: 1 });
  assert.strictEqual(c.lines.C.dc, 1);
  assert.strictEqual(c.lines.A.fpg, 1); assert.strictEqual(c.lines.A.fpa, 2);
  assert.strictEqual(c.lines.C.yc, 1); assert.strictEqual(c.lines.C.pim, 0);
});

test('period labels', function () {
  var r = X.copyRules();
  assert.strictEqual(X.periodLabel(1, r), 'Q1'); assert.strictEqual(X.periodLabel(5, r), 'OT'); assert.strictEqual(X.periodLabel(6, r), '2OT');
  assert.strictEqual(X.periodLabel(6, X.scrimmageRules(r)), 'Q6');
});

test('season: record, totals and game logs', function () {
  var g1 = game(), g2 = game();
  g2.id = 'g2';
  g2.events = g2.events.concat([{ s: 99, q: 4, tm: 'us', p: 'A1', t: 'goal' }, { s: 100, q: 4, tm: 'us', p: 'A1', t: 'goal' }]);
  var s = X.computeSeason([g1, g2], [{ id: 'A1' }, { id: 'A2' }, { id: 'M1' }, { id: 'G1' }, { id: 'G2' }]);
  assert.strictEqual(s.team.gp, 2); assert.strictEqual(s.team.w, 1); assert.strictEqual(s.team.l, 1); assert.strictEqual(s.team.t, 0);
  assert.strictEqual(s.team.gf, 6); assert.strictEqual(s.team.ga, 6);
  assert.strictEqual(s.players.A1.gp, 2); assert.strictEqual(s.players.A1.line.g, 4);
  assert.strictEqual(s.players.A1.games.length, 2);
  assert.strictEqual(s.players.G1.games[0].goalie, true);
  assert.deepStrictEqual(s.team.clears, { y: 4, n: 2 });
});

test('game score: an empty game is 40 (Average)', function () {
  var l = X.emptyLine();
  assert.strictEqual(X.gsRaw(l), 0);
  assert.strictEqual(X.gameScore(l), 40);
  assert.strictEqual(X.gsLevel(40).label, 'Average');
});

test('game score: good plays add, mistakes cost, 7R + 40', function () {
  var l = X.emptyLine();
  l.g = 2; l.sh = 4; l.a = 1; l.gb = 3; l.to = 1;
  // goals 1 + 1, assist 0.85, ground balls 3 × 0.40; two misses 0.25 + 0.30, turnover 0.50
  assert.strictEqual(X.gsRaw(l), 3);
  assert.strictEqual(X.gameScore(l), 61);
  assert.strictEqual(X.gsLevel(61).label, 'Good');
  assert.strictEqual(X.impact, X.gameScore);
});

test('game score: good plays lose value every k, down to the floor', function () {
  function only(k, n) { var l = X.emptyLine(); l[k] = n; return X.gsRaw(l); }
  // goals drop 0.05 every 2: 1, 1, 0.95, 0.95, 0.9
  assert.strictEqual(only('g', 5), 4.8);
  // saves drop every 5: 5 × 0.65 + 0.60
  assert.strictEqual(only('sv', 6), 3.85);
  // ground balls: 3 × 0.40, 3 × 0.35, 3 × 0.30
  assert.strictEqual(only('gb', 9), 3.15);
  // faceoff wins bottom out at 0.10: 3 each at 0.35, 0.30, 0.25, 0.20, 0.15 (3.75), then 5 × 0.10
  assert.strictEqual(only('fow', 20), 4.25);
  var steps = X.gsParts((function () { var l = X.emptyLine(); l.g = 60; return l; })())[0].steps;
  assert.strictEqual(steps[59], 0.25);
});

test('game score: mistakes cost more each time, up to the cap', function () {
  function only(k, n) { var l = X.emptyLine(); l[k] = n; return X.gsRaw(l); }
  // turnovers 0.5, 0.6, 0.7
  assert.strictEqual(only('to', 3), -1.8);
  // turnovers cap at 1.40 from the 10th
  var l = X.emptyLine(); l.to = 12;
  var st = X.gsParts(l)[0].steps;
  assert.strictEqual(st[9], 1.4); assert.strictEqual(st[11], 1.4);
  // missed shots are shots − goals: 3 misses = 0.25 + 0.30 + 0.35
  var m = X.emptyLine(); m.sh = 5; m.g = 2;
  assert.strictEqual(X.gsRaw(m), 2 - 0.9);
  // goals against: 0.30 rising 0.05 to 0.80
  assert.strictEqual(only('ga', 2), -0.65);
});

test('game score: penalties and cards are flat, the score stays 0–100', function () {
  var l = X.emptyLine(); l.pim = 1.5;
  assert.strictEqual(X.gsRaw(l), -0.6);
  var c = X.emptyLine(); c.gc = 1; c.yc = 1; c.rc = 1;
  assert.strictEqual(X.gsRaw(c), -4.25);
  var bad = X.emptyLine(); bad.to = 10; bad.rc = 2;
  assert.strictEqual(X.gameScore(bad), 0);
  assert.strictEqual(X.gsLevel(0).label, 'Poor');
  var big = X.emptyLine(); big.g = 8; big.a = 4; big.sh = 8;
  assert.strictEqual(X.gameScore(big), 100);
  assert.strictEqual(X.gsLevel(100).label, 'Outstanding');
  assert.strictEqual(X.gsLevel(84.9).label, 'Excellent');
  assert.strictEqual(X.gsLevel(19.9).label, 'Poor');
  // the parts add up to the raw score
  var mix = X.emptyLine(); mix.g = 3; mix.sh = 7; mix.a = 2; mix.ct = 3; mix.to = 2; mix.fow = 5; mix.fol = 4; mix.pim = 1;
  var sum = X.gsParts(mix).reduce(function (a, p) { return a + p.v; }, 0);
  assert.ok(Math.abs(sum - X.gsRaw(mix)) < 1e-9);
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); } catch (e) { failed++; console.log('FAIL ' + t[0] + '\n  ' + e.message); }
});
console.log((tests.length - failed) + '/' + tests.length + ' passed');
if (failed) process.exit(1);
