// Run with: node tests/core.test.js
var assert = require('assert');
var SB = require('../js/core.js');

var seq = 0;
function ev(q, tm, p, t, v) { return { s: ++seq, q: q, tm: tm, p: p, t: t, v: v }; }
function game(events, quarter, rules) { return { events: events, quarter: quarter || 1, rules: rules }; }

var tests = [];
function test(name, fn) { tests.push([name, fn]); }

test('scores and shooting lines', function () {
  var c = SB.computeGame(game([
    ev(1, 'us', 'a', 'make', 2), ev(1, 'us', 'a', 'make', 3), ev(1, 'us', 'a', 'miss', 3),
    ev(1, 'us', 'a', 'make', 1), ev(1, 'us', 'a', 'miss', 1), ev(2, 'them', '12', 'make', 2)
  ], 2));
  assert.strictEqual(c.score.us, 6);
  assert.strictEqual(c.score.them, 2);
  var a = c.players.a;
  assert.deepStrictEqual([a.fgm, a.fga, a.tpm, a.tpa, a.ftm, a.fta], [2, 3, 1, 2, 1, 2]);
  assert.deepStrictEqual(c.byPeriod.us, [6, 0, 0, 0]);
  assert.deepStrictEqual(c.byPeriod.them, [0, 2, 0, 0]);
  assert.strictEqual(c.opp['12'].pts, 2);
});

test('technical fouls: warning at 1, ejection at 2', function () {
  var c = SB.computeGame(game([ev(1, 'us', 'a', 'foul', 't')]));
  assert.strictEqual(SB.foulState(c.players.a.pf, c.rules, c.players.a.tf), 'warn');
  assert.strictEqual(SB.outReason(c.players.a, c.rules), '');
  c = SB.computeGame(game([ev(1, 'us', 'a', 'foul', 't'), ev(2, 'us', 'a', 'foul', 't')]));
  assert.strictEqual(SB.foulState(c.players.a.pf, c.rules, c.players.a.tf), 'out');
  assert.strictEqual(SB.outReason(c.players.a, c.rules), 'ejected');
  // Personal fouls alone still foul out at 5; techs count toward that total.
  assert.strictEqual(SB.outReason({ pf: 5, tf: 1 }, c.rules), 'fouled');
  // Rules from before techOut existed get the default; 0 turns the limit off.
  assert.strictEqual(SB.copyRules({ foulOut: 5 }).techOut, 2);
  assert.strictEqual(SB.outReason({ pf: 3, tf: 3 }, SB.copyRules({ techOut: 0 })), '');
});

test('coach and bench technicals', function () {
  function tech(q, tm, p, w) { var e = ev(q, tm, p, 'foul', 't'); e.w = w; return e; }
  var evs = [tech(1, 'us', '', 'hc')];
  var c = SB.computeGame(game(evs));
  assert.strictEqual(c.players[''], undefined, 'no player line for the coach');
  assert.strictEqual(c.currentFouls.us, 1, 'counts as a team foul');
  assert.deepStrictEqual(SB.coachStatus(c.staff.us, c.rules), { direct: 1, indirect: 0, total: 1, out: '', next: 'direct' });
  // An assistant's and a bench player's technicals count against the head coach too.
  evs.push(tech(1, 'us', '', 'ac'));
  c = SB.computeGame(game(evs));
  assert.strictEqual(SB.coachStatus(c.staff.us, c.rules).next, 'any');
  evs.push(tech(2, 'us', 'b', 'bench'));
  c = SB.computeGame(game(evs));
  assert.strictEqual(SB.coachStatus(c.staff.us, c.rules).out, 'total');
  assert.deepStrictEqual([c.players.b.pf, c.players.b.tf], [1, 1], 'the bench player gets the technical too');
  // Two direct technicals eject on their own; a team technical never counts against the coach.
  c = SB.computeGame(game([tech(1, 'them', '', 'hc'), tech(1, 'them', '', 'team'), tech(2, 'them', '', 'hc')]));
  assert.strictEqual(SB.coachStatus(c.staff.them, c.rules).out, 'direct');
  assert.strictEqual(c.staff.them.team, 1);
  assert.strictEqual(c.opp[''], undefined);
  // Optional: not team fouls. Scrimmages: no ejections.
  c = SB.computeGame(game([tech(1, 'us', '', 'hc')], 1, SB.copyRules({ benchTechTeamFoul: false })));
  assert.strictEqual(c.currentFouls.us, 0);
  var s = SB.scrimmageRules(SB.copyRules());
  assert.strictEqual(SB.coachStatus({ hc: 5, ac: 0, bench: 0, team: 0 }, s).out, '');
});

test('charges taken', function () {
  var c = SB.computeGame(game([ev(1, 'us', 'a', 'chg'), ev(2, 'us', 'a', 'chg'), ev(2, 'us', 'b', 'chg')]));
  assert.strictEqual(c.players.a.chg, 2);
  assert.strictEqual(c.team.us.chg, 3);
  assert.strictEqual(c.players.a.pf, 0);
});

test('plus/minus follows substitutions', function () {
  var g = game([
    ev(1, 'us', 'a', 'make', 2),          // a, b on: +2
    ev(1, 'them', '4', 'make', 3),        // a, b on: -3
    ev(1, 'us', 'b', 'sub', 'out'), ev(1, 'us', 'c', 'sub', 'in'),
    ev(2, 'us', 'c', 'make', 3),          // a, c on: +3
    ev(2, 'us', 'a', 'make', 1)           // a, c on: +1
  ], 2);
  g.starters = ['a', 'b'];
  assert.strictEqual(SB.plusMinus(g), null, 'no subLog, no plus/minus');
  g.subLog = true;
  assert.deepStrictEqual(SB.plusMinus(g), { a: 3, b: -1, c: 4 });
  assert.deepStrictEqual(SB.lineupAfter(g), ['a', 'c']);
  // Subs don't create box-score lines or change the score.
  var c = SB.computeGame(g);
  assert.strictEqual(c.score.us, 6);
  assert.deepStrictEqual(c.pm, { a: 3, b: -1, c: 4 });
  assert.strictEqual(SB.fmtPm(3) + SB.fmtPm(-1) + SB.fmtPm(0) + SB.fmtPm(undefined), '+3-10—');
});

test('season game logs and plus/minus totals', function () {
  var g1 = game([ev(1, 'us', 'a', 'make', 2), ev(1, 'them', '4', 'make', 2), ev(1, 'us', 'a', 'make', 3)], 4);
  g1.id = 'g1'; g1.starters = ['a']; g1.subLog = true; g1.appeared = ['a']; g1.opponent = 'X';
  var g2 = game([ev(1, 'us', 'a', 'make', 2)], 4);
  g2.id = 'g2'; g2.appeared = ['a'];    // older game, no sub log
  var s = SB.computeSeason([g1, g2], [{ id: 'a' }]).players.a;
  assert.strictEqual(s.gp, 2);
  assert.strictEqual(s.line.pts, 7);
  assert.strictEqual(s.pm, 3);
  assert.strictEqual(s.pmGp, 1);
  assert.deepStrictEqual(s.games.map(function (x) { return [x.id, x.line.pts, x.pm]; }), [['g1', 5, 3], ['g2', 2, undefined]]);
});

test('custom rules: halves, fouls that never reset, double bonus', function () {
  var halves = SB.copyRules({ periods: 2, bonusReset: 'half', bonusAt: 7, doubleBonusAt: 10 });
  assert.strictEqual(SB.periodLabel(2, halves) + SB.periodLabel(3, halves), 'H2OT');
  assert.strictEqual(SB.periodLabel(3, SB.copyRules({ periods: 3 })), 'Q3');
  var evs = [];
  for (var i = 0; i < 7; i++) evs.push(ev(2, 'us', 'a', 'foul', 'p'));
  var c = SB.computeGame(game(evs, 2, halves));
  assert.strictEqual(c.inBonus.them, true);
  assert.strictEqual(c.inDoubleBonus.them, false);
  for (i = 0; i < 3; i++) evs.push(ev(2, 'us', 'a', 'foul', 'p'));
  assert.strictEqual(SB.computeGame(game(evs, 2, halves)).inDoubleBonus.them, true);
  // OT carries the second half's fouls when fouls reset by half.
  assert.strictEqual(SB.computeGame(game(evs, 3, halves)).currentFouls.us, 10);
  // Fouls that never reset add up across the game.
  var never = SB.copyRules({ bonusReset: 'game' });
  c = SB.computeGame(game([ev(1, 'us', 'a', 'foul', 'p'), ev(3, 'us', 'a', 'foul', 'p')], 4, never));
  assert.strictEqual(c.currentFouls.us, 2);
});

test('scrimmage rules', function () {
  var r = SB.scrimmageRules(SB.copyRules());
  // Shooting foul on a 2: 1 point awarded, then the free throw. On a 3: 2 awarded.
  var evs = [ev(1, 'us', 'a', 'award', 1), ev(1, 'us', 'a', 'make', 1), ev(1, 'them', '4', 'award', 2), ev(1, 'them', '4', 'miss', 1),
    ev(2, 'us', 'a', 'make', 2)];
  for (var i = 0; i < 7; i++) evs.push(ev(2, 'us', 'b', 'foul', 'p'));
  var c = SB.computeGame({ events: evs, quarter: 7, rules: r });
  assert.strictEqual(c.score.us, 4);
  assert.strictEqual(c.players.a.pts, 4);
  assert.deepStrictEqual([c.players.a.fgm, c.players.a.fga, c.players.a.ftm, c.players.a.fta], [1, 1, 1, 1], 'awards are not shots');
  assert.strictEqual(c.players.a.awd, 1);
  assert.strictEqual(c.team.them.awd, 2);
  assert.strictEqual(c.opp['4'].pts, 2);
  // No foul-outs, no bonus, unlimited timeouts, quarters past 6 are still quarters.
  assert.strictEqual(SB.outReason(c.players.b, r), '');
  assert.strictEqual(SB.foulState(7, r, 0), 'ok');
  assert.strictEqual(c.inBonus.them, false);
  assert.strictEqual(c.timeoutsLeft.us.full, Infinity);
  assert.strictEqual(SB.periodLabel(7, r), 'Q7');
  // Each quarter scored on its own: Q1 tied 2–2, Q2 won 2–0; Q3–Q6 had no scoring.
  assert.deepStrictEqual(c.periodsWon, { us: 1, them: 0, tied: 5 });
  assert.strictEqual(SB.gameFlow(evs).biggestLead.us, 2);
});

test('timeouts per half', function () {
  var r = SB.copyRules({ timeoutsReset: 'half', timeoutsFull: 2, timeoutsShort: 1, otTimeoutsFull: 1 });
  var evs = [ev(1, 'us', '', 'timeout', 'full'), ev(2, 'us', '', 'timeout', 'full'), ev(2, 'us', '', 'timeout', 'short')];
  var c = SB.computeGame(game(evs, 2, r));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 0, short: 0 });
  c = SB.computeGame(game(evs, 3, r));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 2, short: 1 }, 'a fresh allotment in the second half');
  evs.push(ev(4, 'us', '', 'timeout', 'full'));
  c = SB.computeGame(game(evs, 5, r));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 2, short: 1 }, 'OT adds to what is left of the second half');
  assert.deepStrictEqual(c.timeoutsAllot, { full: 3, short: 1 });
});

test('percentages can be switched off', function () {
  assert.deepStrictEqual(SB.pctShown({}), { fg: true, tp: true, ft: true });
  assert.deepStrictEqual(SB.pctShown({ pct: { two: false } }), { fg: false, tp: true, ft: true });
  assert.deepStrictEqual(SB.pctShown({ pct: { three: false, ft: false } }), { fg: false, tp: false, ft: false });
  assert.strictEqual(SB.showPct(false, 4, 4), 'N/A');
  assert.strictEqual(SB.showPct(true, 4, 4), '100');
  assert.strictEqual(SB.showPct(true, 0, 0), '—');
});

test('player foul states', function () {
  assert.strictEqual(SB.foulState(2), 'ok');
  assert.strictEqual(SB.foulState(3), 'caution');
  assert.strictEqual(SB.foulState(4), 'warn');
  assert.strictEqual(SB.foulState(5), 'out');
});

test('bonus: 5th team foul in a quarter sends opponent to the line', function () {
  var evs = [];
  for (var i = 0; i < 3; i++) evs.push(ev(1, 'us', 'a', 'foul', 'p'));
  var c = SB.computeGame(game(evs, 1));
  assert.strictEqual(c.currentFouls.us, 3);
  assert.strictEqual(c.shooting.them, false);
  evs.push(ev(1, 'us', 'b', 'foul', 'p'));
  c = SB.computeGame(game(evs, 1));
  assert.strictEqual(c.shooting.them, true, 'after 4 fouls the next one is the 5th = shooting');
  assert.strictEqual(c.inBonus.them, false, '4 fouls is one away from the bonus, not in it');
  evs.push(ev(1, 'us', 'c', 'foul', 'p'));
  c = SB.computeGame(game(evs, 1));
  assert.strictEqual(c.inBonus.them, true, 'the 5th foul puts them in the bonus');
});

test('team fouls reset each quarter', function () {
  var evs = [];
  for (var i = 0; i < 6; i++) evs.push(ev(1, 'them', '3', 'foul', 'p'));
  var c = SB.computeGame(game(evs, 2));
  assert.strictEqual(c.currentFouls.them, 0);
  assert.strictEqual(c.shooting.us, false);
  assert.strictEqual(c.opp['3'].pf, 6);
});

test('4th quarter fouls carry into OT', function () {
  var evs = [];
  for (var i = 0; i < 4; i++) evs.push(ev(4, 'us', 'a', 'foul', 'p'));
  evs.push(ev(5, 'us', 'b', 'foul', 'p'));
  var c = SB.computeGame(game(evs, 5));
  assert.strictEqual(c.currentFouls.us, 5);
  assert.strictEqual(c.shooting.them, true);
  var c2 = SB.computeGame(game(evs, 5, { otFoulsCarry: false }));
  assert.strictEqual(c2.currentFouls.us, 1);
});

test('timeouts remaining with OT allotment', function () {
  var evs = [ev(1, 'us', '', 'timeout', 'full'), ev(2, 'us', '', 'timeout', 'short'),
             ev(3, 'them', '', 'timeout', 'full')];
  var c = SB.computeGame(game(evs, 3));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 2, short: 1 });
  assert.deepStrictEqual(c.timeoutsLeft.them, { full: 2, short: 2 });
  c = SB.computeGame(game(evs, 5));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 3, short: 1 }, 'OT adds one full');
  c = SB.computeGame(game(evs, 6));
  assert.deepStrictEqual(c.timeoutsLeft.us, { full: 4, short: 1 }, 'second OT adds another');
});

test('timeouts never go negative', function () {
  var evs = [];
  for (var i = 0; i < 5; i++) evs.push(ev(1, 'us', '', 'timeout', 'full'));
  assert.strictEqual(SB.computeGame(game(evs, 1)).timeoutsLeft.us.full, 0);
});

test('period labels', function () {
  assert.strictEqual(SB.periodLabel(1), 'Q1');
  assert.strictEqual(SB.periodLabel(5), 'OT');
  assert.strictEqual(SB.periodLabel(6), 'OT2');
});

test('game flow: runs, lead changes through ties', function () {
  var f = SB.gameFlow([
    ev(1, 'us', 'a', 'make', 2),   // 2-0 us lead
    ev(1, 'them', '', 'make', 2),  // 2-2 tie
    ev(1, 'them', '', 'make', 3),  // 2-5 them lead -> change
    ev(1, 'us', 'a', 'make', 3),   // 5-5 tie
    ev(1, 'us', 'a', 'make', 2)    // 7-5 us -> change
  ]);
  assert.strictEqual(f.leadChanges, 2);
  assert.strictEqual(f.ties, 2);
  assert.strictEqual(f.bestRun.them, 5);
  assert.strictEqual(f.bestRun.us, 5);
  assert.strictEqual(f.biggestLead.them, 3);
});

test('season totals and record', function () {
  var g1 = game([ev(1, 'us', 'a', 'make', 2), ev(1, 'them', '', 'make', 3)], 4);
  var g2 = game([ev(1, 'us', 'a', 'make', 3)], 4);
  g2.appeared = ['b'];
  var s = SB.computeSeason([g1, g2], [{ id: 'a' }, { id: 'b' }]);
  assert.strictEqual(s.players.a.gp, 2);
  assert.strictEqual(s.players.a.line.pts, 5);
  assert.strictEqual(s.players.b.gp, 1);
  assert.deepStrictEqual([s.team.w, s.team.l], [1, 1]);
});

// ---------- syncing the roster/schedule record between tablets ----------
function rec(updated, extra) {
  var m = { updated: updated, team: { name: 'Dalton' }, seasons: [{ id: 's1', name: '2026–27' }], currentSeasonId: 's1',
    players: [], opponents: [], schedule: [], settings: { names: 'first' } };
  for (var k in extra || {}) m[k] = extra[k];
  return m;
}
function pl(id, num) { return { id: id, seasonId: 's1', num: num, first: 'P' + id }; }
function sc(id, date, opp, gameId) { return { id: id, seasonId: 's1', date: date, opponent: opp, homeAway: 'home', gameId: gameId || null }; }

test('a new tablet\'s blank record never replaces the cloud\'s', function () {
  var blank = rec(0, { fresh: true, seasons: [{ id: 'new', name: '2026–27' }], currentSeasonId: 'new' });
  var cloud = rec(100, { players: [pl('a', '3'), pl('b', '5')], schedule: [sc('x', '2026-12-04', 'Grace Church')] });
  var r = SB.mergeMeta(blank, cloud);
  assert.strictEqual(r.remote, false);
  assert.strictEqual(r.local, true);
  assert.strictEqual(r.meta.players.length, 2);
  assert.strictEqual(r.meta.currentSeasonId, 's1');
});

test('an older copy can\'t wipe out players and games added elsewhere', function () {
  var stale = rec(500, { players: [pl('a', '3')], settings: { names: 'full' } });          // newer, but missing things
  var cloud = rec(100, { players: [pl('a', '3'), pl('b', '5')], schedule: [sc('x', '2026-12-04', 'Grace Church')] });
  var r = SB.mergeMeta(stale, cloud);
  assert.deepStrictEqual(r.meta.players.map(function (p) { return p.id; }).sort(), ['a', 'b']);
  assert.strictEqual(r.meta.schedule.length, 1);
  assert.strictEqual(r.meta.settings.names, 'full');     // single values come from the newer copy
  assert.strictEqual(r.local, true);
  assert.strictEqual(r.remote, true);
});

test('deletions stick; identical copies need no sync', function () {
  var here = rec(300, { players: [pl('a', '3')], gone: { b: 290 } });
  var cloud = rec(100, { players: [pl('a', '3'), pl('b', '5')] });
  var r = SB.mergeMeta(here, cloud);
  assert.deepStrictEqual(r.meta.players.map(function (p) { return p.id; }), ['a']);
  // Same content in a different key order: nothing to do either way.
  var a = rec(5, { players: [{ id: 'a', num: '3', seasonId: 's1' }] }), b = rec(9, { players: [{ seasonId: 's1', num: '3', id: 'a' }] });
  var r2 = SB.mergeMeta(a, b);
  assert.strictEqual(r2.local, false);
  assert.strictEqual(r2.remote, false);
});

test('the same scheduled game added twice is kept once (the played one)', function () {
  var here = rec(200, { schedule: [sc('x1', '2026-12-04', 'Grace Church')] });
  var cloud = rec(100, { schedule: [sc('x2', '2026-12-04', 'grace church', 'g9')] });
  var r = SB.mergeMeta(here, cloud);
  assert.strictEqual(r.meta.schedule.length, 1);
  assert.strictEqual(r.meta.schedule[0].gameId, 'g9');
});

test('a restored backup replaces everything instead of merging', function () {
  var restored = rec(50, { gen: 1000, players: [pl('r', '1')] });
  var other = rec(900, { players: [pl('a', '3'), pl('b', '5')] });
  var r = SB.mergeMeta(other, restored);
  assert.deepStrictEqual(r.meta.players.map(function (p) { return p.id; }), ['r']);
  assert.strictEqual(r.remote, false);
});


test('gsParts: the "How Game Score works" rows add up to rawScore', function () {
  function check(l, what) {
    var rows = SB.gsParts(l), sum = rows.reduce(function (a, r) { return a + r.v; }, 0);
    assert.strictEqual(Math.round(sum * 1e6) / 1e6, SB.rawScore(l), what + ': parts ' + sum + ' vs raw ' + SB.rawScore(l));
    rows.forEach(function (r) { assert.ok(r.n > 0 && r.how, what + ': row ' + r.k); });
    return rows;
  }
  // Every player line in the sample season (finished games and the one in progress).
  var vm = require('vm'), fs = require('fs'), path = require('path');
  var cx = { Math: Math, Date: Date, JSON: JSON, Object: Object, Array: Array, String: String, Number: Number, parseInt: parseInt, isNaN: isNaN };
  cx.window = cx;
  vm.createContext(cx);
  ['js/core.js', 'js/sample.js'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), cx, { filename: f }); });
  var n = 0, lines = 0, meta = { currentSeasonId: 's1', settings: { rules: SB.copyRules({}) }, players: [] };
  var out = cx.SBSample.build(meta, function () { return 'id' + (++n); });
  out.games.forEach(function (g) {
    var c = SB.computeGame(g);
    Object.keys(c.players).forEach(function (id) { check(c.players[id], 'sample ' + g.id + ' ' + id); lines++; });
  });
  assert.ok(lines > 30, 'sample lines checked: ' + lines);
  // Hand-made lines.
  var L = function (o) { var l = SB.emptyLine(); for (var k in o) l[k] = o[k]; return l; };
  var r = check(L({ pts: 4, fga: 6, fgm: 2, to: 12 }), 'many turnovers');
  assert.ok(/× −10/.test(r.filter(function (x) { return x.k === 'to'; })[0].how), 'turnovers cap at −10');
  r = check(L({ pts: 6, fga: 14, fgm: 3, tpa: 4, ftm: 0, fta: 3, dreb: 4 }), 'more than 5 misses at a low FG%');
  var mm = r.filter(function (x) { return x.k === 'missm'; })[0];
  assert.ok(mm && mm.n === 6, 'misses after the 5th');
  check(L({ pts: 3, fga: 3, fgm: 1, tpm: 1, tpa: 1, ga: 4, gm: 1 }), 'missed grenades');
  check(L({ pts: 10, fga: 8, fgm: 4, pf: 4, tf: 2, ff: 1, ej: 1, to: 3 }), 'technical + flagrant + ejection');
  check(L({ pts: 40, fga: 30, fgm: 16, ftm: 6, fta: 9, oreb: 7, dreb: 11, ast: 13, stl: 5, blk: 5, chg: 3, ep: 4, dfs: 3, cs: 2 }), 'a huge game');
  check(L({ fga: 1 }), 'one missed shot');
  assert.deepStrictEqual(SB.gsParts(SB.emptyLine()), []);
});

test('practice schedule: merged by id like the other lists, deletions stick', function () {
  var here = rec(300, { practice: [{ id: 'p1', date: '2026-12-02', kind: 'practice' }], gone: { p2: 290 } });
  var cloud = rec(100, { practice: [{ id: 'p2', date: '2026-12-03', kind: 'off' }, { id: 'p3', date: '2026-12-04', kind: 'game' }] });
  var r = SB.mergeMeta(here, cloud);
  assert.deepStrictEqual(r.meta.practice.map(function (p) { return p.id; }).sort(), ['p1', 'p3']);
});

test('periods played: on court for a play, or subbed in during the period', function () {
  var g = { subLog: true, status: 'final', starters: ['a', 'b', 'c', 'd', 'e'], events: [
    ev(1, 'us', 'a', 'make', 2), { s: 90, q: 1, tm: 'us', p: 'e', t: 'sub', v: 'out' }, { s: 91, q: 1, tm: 'us', p: 'f', t: 'sub', v: 'in' },
    ev(2, 'them', '4', 'make', 2), { s: 92, q: 3, tm: 'us', p: 'f', t: 'sub', v: 'out' }, { s: 93, q: 3, tm: 'us', p: 'e', t: 'sub', v: 'in' },
    ev(3, 'us', 'b', 'make', 3), ev(4, 'us', 'e', 'make', 2)
  ] };
  var pp = SB.periodsPlayed(g);
  assert.deepStrictEqual(Object.keys(pp.a).sort(), ['1', '2', '3', '4']);
  assert.deepStrictEqual(Object.keys(pp.e).sort(), ['1', '3', '4']);   // started, off in Q1, back in Q3
  assert.deepStrictEqual(Object.keys(pp.f).sort(), ['1', '2']);        // in during Q1, off at the start of Q3
  assert.strictEqual(SB.periodsPlayed({ subLog: false, events: [] }), null);
});

test('clutch time: every play is a clutch play; good plays add more, mistakes cost more', function () {
  function ck(e) { e.ck = 1; return e; }
  var plain = SB.computeGame(game([ev(4, 'us', 'a', 'make', 2), ev(4, 'us', 'a', 'make', 1), ev(4, 'us', 'a', 'miss', 1), ev(4, 'us', 'a', 'miss', 2),
    ev(4, 'us', 'a', 'reb', 'd'), ev(4, 'us', 'a', 'to'), ev(4, 'us', 'a', 'foul', 'p')], 4)).players.a;
  var clutch = SB.computeGame(game([ck(ev(4, 'us', 'a', 'make', 2)), ck(ev(4, 'us', 'a', 'make', 1)), ck(ev(4, 'us', 'a', 'miss', 1)), ck(ev(4, 'us', 'a', 'miss', 2)),
    ck(ev(4, 'us', 'a', 'reb', 'd')), ck(ev(4, 'us', 'a', 'to')), ck(ev(4, 'us', 'a', 'foul', 'p'))], 4)).players.a;
  assert.deepStrictEqual([clutch.cs, clutch.ckFtm, clutch.ckFtx, clutch.ckMiss, clutch.ckGood, clutch.ckTo, clutch.ckPf], [1, 1, 1, 1, 1, 1, 1]);
  assert.strictEqual(clutch.pts, plain.pts);   // the box score is the same
  var K = SB.CLUTCH_GS, diff = Math.round((SB.rawScore(clutch) - SB.rawScore(plain)) * 1e6) / 1e6;
  assert.strictEqual(diff, Math.round((0.25 + K.ftm + K.ftx + K.miss + K.good + K.to + K.pf) * 1e6) / 1e6);
  assert.ok(K.ftx < K.miss && K.ftx < 0, 'a missed free throw costs the most');
  var parts = SB.gsParts(clutch), sum = parts.reduce(function (a, r) { return a + r.v; }, 0);
  assert.strictEqual(Math.round(sum * 1e6) / 1e6, SB.rawScore(clutch));
});

var failed = 0;
tests.forEach(function (t) {
  try { t[1](); console.log('ok   ' + t[0]); }
  catch (err) { failed++; console.log('FAIL ' + t[0] + '\n     ' + err.message); }
});
console.log('\n' + (tests.length - failed) + '/' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
