/*
 * Lacrosse scorebook core: rules, event model and derived stats. Pure functions (no DOM, no storage),
 * so it runs in the browser and in Node tests. ES5, like the rest of the app.
 *
 * A game: { id, seasonId, date, opponent, homeAway, type ('game'|'scrimmage'), rules, quarter, status
 *           ('live'|'final'), events, seq, goalie (our goalie at the start, a player id), roster, ... }
 *
 * Event shape: { s: seq, q: period (1-based; past rules.periods = overtime), tm: 'us'|'them',
 *                p: player id (us), or jersey string (them; '' = unknown), t: type, v: value }
 * Our types:
 *   'goal'    a goal. a: the assisting player's id (or absent); fp: 1 = from a free position (girls);
 *             emo: 'up' (we were a player up) | 'down' (we were a player down)
 *   'shot'    a shot that didn't score. v: 'saved' (on goal) | 'wide' | 'post' | 'blocked'; fp: 1 = free position
 *   'gb'      ground ball            'ct'  caused turnover         'to'  turnover
 *   'fo'      faceoff (boys). v: 'w' | 'l'. p: who took it ('' = not recorded)
 *   'draw'    draw (girls). v: 'w' (p = who got it, or '') | 'l'
 *   'save'    a save by our goalie (p = the goalie; one of their shots on goal)
 *   'pen'     penalty (boys): v = minutes (0.5, 1, 2, 3), w = what it was for, k: 'p' personal | 't' technical,
 *             nr: 1 = non-releasable. Cards (girls): v = 'g' green | 'y' yellow | 'r' red, w = what for
 *   'clear'   a clear: v 'y' (made) | 'n' (failed). Team play, p ''
 *   'timeout' a timeout (us or them)
 *   'goalie'  our goalie changes to p (from here on, their goals count against p)
 * Their types: 'goal' (p = jersey or '', emo: 'up' | 'down' from their side) and 'timeout'. That's all we keep
 * for the opponent: their shots on goal are our goalie's saves plus their goals.
 */
(function (root) {
  'use strict';

  var DEFAULT_RULES = {
    name: 'NFHS',
    variant: 'boys',       // 'boys' (faceoffs, timed penalties) | 'girls' (draws, free positions, cards)
    periods: 4,
    periodMinutes: 12,
    otMinutes: 4,
    timeouts: 2,           // per team, per half
    otTimeouts: 1,         // per team, each overtime
    openEnded: false       // scrimmages: add periods any time, no overtime
  };
  var GIRLS = { name: 'NFHS girls', variant: 'girls', periods: 2, periodMinutes: 25, otMinutes: 3, timeouts: 2, otTimeouts: 1 };

  function copyRules(r) {
    var out = {}, k;
    for (k in DEFAULT_RULES) out[k] = DEFAULT_RULES[k];
    for (k in r || {}) if (r[k] !== undefined) out[k] = r[k];
    return out;
  }
  function defaultRules(variant) {
    if (variant !== 'girls') return copyRules();
    var r = copyRules(), k;
    for (k in GIRLS) r[k] = GIRLS[k];
    return r;
  }
  function scrimmageRules(base) {
    var r = copyRules(base);
    r.name = 'Scrimmage'; r.openEnded = true;
    return r;
  }
  function isGirls(rules) { return !!rules && rules.variant === 'girls'; }

  // Q1–Q4 (or H1–H2 when the game is played in halves), then OT, 2OT, …
  function periodLabel(q, rules) {
    var n = (rules && rules.periods) || 4;
    if (q <= n || (rules && rules.openEnded)) return (n === 2 && !(rules && rules.openEnded) ? 'H' : 'Q') + q;
    var ot = q - n;
    return ot === 1 ? 'OT' : ot + 'OT';
  }
  function periodName(q, rules) {
    var n = (rules && rules.periods) || 4;
    if (q <= n || (rules && rules.openEnded)) return (n === 2 && !(rules && rules.openEnded) ? 'half ' : 'quarter ') + q;
    var ot = q - n;
    return ot === 1 ? 'overtime' : 'overtime ' + ot;
  }

  function emptyLine() {
    return {
      g: 0, a: 0, sh: 0, sog: 0, wide: 0, post: 0, blk: 0, fpg: 0, fpa: 0, emog: 0,
      gb: 0, ct: 0, to: 0, fow: 0, fol: 0, dc: 0,
      sv: 0, ga: 0, gq: 0,          // goalie: saves, goals against, periods in goal
      pen: 0, pim: 0, gc: 0, yc: 0, rc: 0
    };
  }
  function pts(l) { return l.g + l.a; }
  function addLines(a, b) { var o = emptyLine(), k; for (k in o) o[k] = (a[k] || 0) + (b[k] || 0); return o; }

  function pct(m, a) { return a ? Math.round((m / a) * 1000) / 10 : null; }
  function fmtPct(m, a) { var p = pct(m, a); return p === null ? '—' : (p === 100 ? '100' : p.toFixed(1)) + '%'; }
  // Save percentage as a goalie stat is usually shown as .750.
  function fmtSv(sv, ga) { var t = sv + ga; if (!t) return '—'; var x = sv / t; return x >= 1 ? '1.000' : x.toFixed(3).replace(/^0/, ''); }
  function fmtMin(m) {
    if (!m) return '0:00';
    var s = Math.round(m * 60);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  // Everything about one game, from its events.
  function computeGame(game) {
    var rules = copyRules(game.rules), periods = Math.max(game.quarter || 1, rules.periods || 4);
    var lines = {}, team = emptyLine(), score = { us: 0, them: 0 };
    var byQ = { us: [], them: [] }, i;
    for (i = 0; i < periods; i++) { byQ.us.push(0); byQ.them.push(0); }
    var opp = {}, oppTeam = { g: 0, emog: 0 }, goalies = {}, clears = { y: 0, n: 0 }, fo = { w: 0, l: 0 }, draws = { w: 0, l: 0 };
    var timeouts = { us: [], them: [] }, flow = [], goalie = game.goalie || '', goalieQs = {}, lead = { changes: 0, ties: 0, us: 0, them: 0 };
    var emo = { up: 0, upG: 0, down: 0, downG: 0 };   // our man-up goals / their man-up goals
    function L(id) { if (!lines[id]) lines[id] = emptyLine(); return lines[id]; }
    function G(id) { if (!goalies[id]) goalies[id] = { sv: 0, ga: 0, qs: {} }; return goalies[id]; }
    function inGoal(q) { if (goalie) { G(goalie).qs[q] = true; goalieQs[goalie + '|' + q] = true; } }
    inGoal(1);
    var leader = '';
    (game.events || []).forEach(function (e) {
      var q = e.q || 1;
      while (byQ.us.length < q) { byQ.us.push(0); byQ.them.push(0); }
      if (e.t === 'goalie') { if (e.tm === 'us' && e.p) { goalie = e.p; inGoal(q); } return; }
      inGoal(q);
      if (e.t === 'timeout') { timeouts[e.tm === 'them' ? 'them' : 'us'].push(q); return; }
      if (e.tm === 'them') {
        if (e.t !== 'goal') return;
        score.them++; byQ.them[q - 1]++; oppTeam.g++;
        if (e.emo === 'up') oppTeam.emog++;
        var k = String(e.p || '');
        if (!opp[k]) opp[k] = { g: 0, q: [] };
        opp[k].g++; opp[k].q.push(q);
        if (goalie) { G(goalie).ga++; L(goalie).ga++; team.ga++; }
        flow.push({ s: e.s, q: q, tm: 'them', p: k, us: score.us, them: score.them, goalie: goalie, emo: e.emo || '' });
      } else {
        var l = e.p ? L(e.p) : null;
        switch (e.t) {
          case 'goal':
            score.us++; byQ.us[q - 1]++;
            team.g++; team.sh++; team.sog++;
            if (l) { l.g++; l.sh++; l.sog++; }
            if (e.fp) { team.fpg++; team.fpa++; if (l) { l.fpg++; l.fpa++; } }
            if (e.emo === 'up') { team.emog++; if (l) l.emog++; }
            if (e.a) { L(e.a).a++; team.a++; }
            flow.push({ s: e.s, q: q, tm: 'us', p: e.p || '', a: e.a || '', us: score.us, them: score.them, emo: e.emo || '' });
            break;
          case 'shot':
            team.sh++; if (l) l.sh++;
            if (e.fp) { team.fpa++; if (l) l.fpa++; }
            if (e.v === 'saved') { team.sog++; if (l) l.sog++; }
            else if (e.v === 'post') { team.post++; if (l) l.post++; }
            else if (e.v === 'blocked') { team.blk++; if (l) l.blk++; }
            else { team.wide++; if (l) l.wide++; }
            break;
          case 'gb': team.gb++; if (l) l.gb++; break;
          case 'ct': team.ct++; if (l) l.ct++; break;
          case 'to': team.to++; if (l) l.to++; break;
          case 'fo':
            if (e.v === 'w') { fo.w++; team.fow++; if (l) l.fow++; } else { fo.l++; team.fol++; if (l) l.fol++; }
            break;
          case 'draw':
            if (e.v === 'w') { draws.w++; team.dc++; if (l) l.dc++; } else draws.l++;
            break;
          case 'save': {
            var gid = e.p || goalie;
            team.sv++;
            if (gid) { G(gid).sv++; L(gid).sv++; G(gid).qs[q] = true; }
            break;
          }
          case 'pen':
            team.pen++; if (l) l.pen++;
            if (e.v === 'g' || e.v === 'y' || e.v === 'r') {
              var ck = e.v === 'g' ? 'gc' : e.v === 'y' ? 'yc' : 'rc';
              team[ck]++; if (l) l[ck]++;
            } else {
              var m = +e.v || 0;
              team.pim += m; if (l) l.pim += m;
            }
            break;
          case 'clear': if (e.v === 'n') clears.n++; else clears.y++; break;
        }
      }
      if (e.t === 'goal') {
        var now = score.us > score.them ? 'us' : score.them > score.us ? 'them' : '';
        if (now && leader && now !== leader) lead.changes++;
        if (!now) lead.ties++;
        if (now) leader = now;
        lead.us = Math.max(lead.us, score.us - score.them);
        lead.them = Math.max(lead.them, score.them - score.us);
      }
    });
    // EMO: our goals scored a player up, and their goals scored while we were a player down.
    emo.upG = team.emog; emo.downG = oppTeam.emog;
    // Goalie periods: every period a goalie was in net for any part of.
    Object.keys(goalies).forEach(function (id) { var n = Object.keys(goalies[id].qs).length; goalies[id].gq = n; L(id).gq = n; });
    return {
      rules: rules, score: score, byQ: byQ, lines: lines, team: team, opp: opp, oppTeam: oppTeam, goalies: goalies, goalie: goalie,
      clears: clears, fo: fo, draws: draws, timeouts: timeouts, flow: flow, lead: lead, emo: emo,
      // Their shots on goal: our saves plus their goals.
      oppSog: team.sv + score.them
    };
  }

  // Our goalie in net right now (after the last 'goalie' event).
  function currentGoalie(game) {
    var g = game.goalie || '';
    (game.events || []).forEach(function (e) { if (e.t === 'goalie' && e.tm === 'us' && e.p) g = e.p; });
    return g;
  }

  // Timeouts left for a team in the current period: per half in regulation, otTimeouts each overtime.
  function timeoutsLeft(game, tm) {
    var r = copyRules(game.rules), q = game.quarter || 1, n = r.periods || 4;
    if (r.openEnded) return Infinity;
    var used = (game.events || []).filter(function (e) { return e.t === 'timeout' && (e.tm || 'us') === tm; }).map(function (e) { return e.q || 1; });
    if (q > n) return Math.max(0, (r.otTimeouts || 0) - used.filter(function (x) { return x === q; }).length);
    var half = n === 2 ? q : (q <= n / 2 ? 1 : 2), inHalf = used.filter(function (x) { return x <= n && (n === 2 ? x : (x <= n / 2 ? 1 : 2)) === half; }).length;
    return Math.max(0, (r.timeouts || 0) - inHalf);
  }

  /*
   * Season numbers across finished games. games: [{ events, rules, goalie, opponent, date, homeAway, id }],
   * players: [{ id }]. Per player: gp (games with any play, or in the roster of the game), line (totals),
   * games: [{ id, date, opponent, homeAway, us, them, line }]. team: record, goals for/against, and totals.
   */
  function computeSeason(games, players) {
    var out = {}, team = { gp: 0, w: 0, l: 0, t: 0, gf: 0, ga: 0, line: emptyLine(), clears: { y: 0, n: 0 }, fo: { w: 0, l: 0 }, draws: { w: 0, l: 0 }, oppSog: 0, emoUp: 0, emoDown: 0, byQ: { us: [], them: [] } };
    players.forEach(function (p) { out[p.id] = { gp: 0, line: emptyLine(), games: [] }; });
    games.forEach(function (g) {
      var c = computeGame(g);
      team.gp++;
      team.gf += c.score.us; team.ga += c.score.them;
      if (c.score.us > c.score.them) team.w++; else if (c.score.us < c.score.them) team.l++; else team.t++;
      team.line = addLines(team.line, c.team);
      team.clears.y += c.clears.y; team.clears.n += c.clears.n;
      team.fo.w += c.fo.w; team.fo.l += c.fo.l; team.draws.w += c.draws.w; team.draws.l += c.draws.l;
      team.oppSog += c.oppSog; team.emoUp += c.emo.upG; team.emoDown += c.emo.downG;
      c.byQ.us.forEach(function (n, i) { team.byQ.us[i] = (team.byQ.us[i] || 0) + n; team.byQ.them[i] = (team.byQ.them[i] || 0) + c.byQ.them[i]; });
      var played = {};
      (g.roster || []).forEach(function (p) { played[p.id] = true; });
      Object.keys(c.lines).forEach(function (id) { played[id] = true; });
      Object.keys(played).forEach(function (id) {
        if (!out[id]) return;
        var l = c.lines[id] || emptyLine();
        out[id].gp++;
        out[id].line = addLines(out[id].line, l);
        out[id].games.push({ id: g.id, date: g.date, opponent: g.opponent, homeAway: g.homeAway, us: c.score.us, them: c.score.them, line: l, goalie: !!c.goalies[id] });
      });
    });
    return { players: out, team: team };
  }

  /*
   * Game Score (0–100), lacrosse's version of basketball's: one number for a player's game.
   * Good plays earn less the more of them there are (diminishing returns); mistakes cost more the more there are.
   * Both reset every game.
   *
   *   A good play, the i-th of n:  max(min, start − drop × floor((i − 1) / every))
   *   A mistake, the i-th of n:    min(max, start + rise × (i − 1))
   *   Penalty minutes and cards cost the same each time.
   *
   *   Raw R = goals + assists + caused turnovers + saves + ground balls + faceoff wins + draw controls
   *         − missed shots − turnovers − faceoff losses − goals against − penalty minutes − cards
   *   Game Score = 7R + 40, kept between 0 and 100.
   *
   * Missed shots are every shot that didn't score (saved, wide, post, blocked), counted once. A goal counts the
   * same man-up, man-down, even or on a free position. Saves and goals against go to the goalie in net. Clears,
   * timeouts, lost draws and the man-up switch don't count for anyone.
   */
  //                  start  drop  every  min
  var GS_PLUS = [['g', 'Goals', 1.00, 0.05, 2, 0.25], ['a', 'Assists', 0.85, 0.05, 2, 0.20], ['ct', 'Caused turnovers', 0.85, 0.05, 2, 0.20],
    ['sv', 'Saves', 0.65, 0.05, 5, 0.20], ['gb', 'Ground balls', 0.40, 0.05, 3, 0.10], ['fow', 'Faceoff wins', 0.35, 0.05, 3, 0.10],
    ['dc', 'Draw controls', 0.45, 0.05, 3, 0.10]];
  //                    start  rise  max
  var GS_MINUS = [['miss', 'Missed shots', 0.25, 0.05, 0.70], ['to', 'Turnovers', 0.50, 0.10, 1.40], ['fol', 'Faceoff losses', 0.20, 0.05, 0.60],
    ['ga', 'Goals against', 0.30, 0.05, 0.80]];
  //                     each
  var GS_FLAT = [['pim', 'Penalty minutes', 0.40], ['gc', 'Green cards', 0.25], ['yc', 'Yellow cards', 1.00], ['rc', 'Red cards', 3.00]];
  var GS_MULT = 7, GS_BASE = 40;
  // Ratings on the 0–100 score (the class picks the color, shared with basketball's chips).
  var GS_SCALE = [[85, 'Outstanding', 'out'], [70, 'Excellent', 'exc'], [55, 'Good', 'good'], [40, 'Average', 'avg'], [20, 'Below Average', 'blw'], [0, 'Poor', 'poor']];
  function r2(x) { return Math.round(x * 1e6) / 1e6; }
  function gsCount(l, k) { return k === 'miss' ? Math.max(0, (l.sh || 0) - (l.g || 0)) : (l[k] || 0); }
  // Each play's value, in order: [1, 1, 0.95, 0.95, …] for goals.
  function gsPlusSteps(n, r) { var out = []; for (var i = 1; i <= n; i++) out.push(r2(Math.max(r[5], r[2] - r[3] * Math.floor((i - 1) / r[4])))); return out; }
  function gsMinusSteps(n, r) { var out = []; for (var i = 1; i <= n; i++) out.push(r2(Math.min(r[4], r[2] + r[3] * (i - 1)))); return out; }
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return r2(s); }
  // The parts of one stat line: [{ k, label, n, steps, v }] with v + for good plays and − for mistakes; they add up to raw.
  function gsParts(l) {
    var out = [];
    GS_PLUS.forEach(function (r) { var n = gsCount(l, r[0]); if (n) { var st = gsPlusSteps(n, r); out.push({ k: r[0], label: r[1], n: n, steps: st, v: sum(st) }); } });
    GS_MINUS.forEach(function (r) { var n = gsCount(l, r[0]); if (n) { var st = gsMinusSteps(n, r); out.push({ k: r[0], label: r[1], n: n, steps: st, v: -sum(st) }); } });
    GS_FLAT.forEach(function (r) { var n = gsCount(l, r[0]); if (n) out.push({ k: r[0], label: r[1], n: n, each: r[2], v: -r2(n * r[2]) }); });
    return out;
  }
  function gsRaw(l) { return r2(gsParts(l).reduce(function (a, p) { return a + p.v; }, 0)); }
  function gsOf(raw) { return Math.round(Math.min(100, Math.max(0, GS_MULT * raw + GS_BASE)) * 10) / 10; }
  function gameScore(l) { return gsOf(gsRaw(l)); }
  function gsLevel(v) {
    for (var i = 0; i < GS_SCALE.length; i++) if (v >= GS_SCALE[i][0]) return { label: GS_SCALE[i][1], cls: GS_SCALE[i][2], min: GS_SCALE[i][0] };
    return { label: 'Poor', cls: 'poor', min: 0 };
  }

  /*
   * The story of one game, for the report's charts: everything per period, how our shots ended, runs and
   * droughts, the score at the end of each period, penalties and cards, who assisted whom, timeouts, and
   * penalty kill (their man-up goals against our penalties). c is computeGame(game) (worked out if not given).
   */
  function gameStory(game, c) {
    c = c || computeGame(game);
    var n = c.byQ.us.length, P = [], i;
    function blank() { return { g: 0, ga: 0, sh: 0, sog: 0, wide: 0, post: 0, blk: 0, gb: 0, ct: 0, to: 0, fow: 0, fol: 0, dcw: 0, dcl: 0, sv: 0, cly: 0, cln: 0, pen: 0, pim: 0, cards: 0, emog: 0, emoga: 0, toUs: 0, toThem: 0, a: 0 }; }
    for (i = 0; i < n; i++) P.push(blank());
    var pens = [], pairs = {}, scorers = {};
    (game.events || []).forEach(function (e) {
      var q = e.q || 1;
      while (P.length < q) P.push(blank());
      var x = P[q - 1];
      if (e.t === 'timeout') { if (e.tm === 'them') x.toThem++; else x.toUs++; return; }
      if (e.tm === 'them') { if (e.t === 'goal') { x.ga++; if (e.emo === 'up') x.emoga++; } return; }
      switch (e.t) {
        case 'goal':
          x.g++; x.sh++; x.sog++; if (e.emo === 'up') x.emog++;
          if (e.p) scorers[e.p] = 1;
          if (e.a) { x.a++; var k = e.a + '>' + (e.p || ''); pairs[k] = (pairs[k] || 0) + 1; }
          break;
        case 'shot':
          x.sh++;
          if (e.v === 'saved') x.sog++; else if (e.v === 'post') x.post++; else if (e.v === 'blocked') x.blk++; else x.wide++;
          break;
        case 'gb': x.gb++; break;
        case 'ct': x.ct++; break;
        case 'to': x.to++; break;
        case 'fo': if (e.v === 'w') x.fow++; else x.fol++; break;
        case 'draw': if (e.v === 'w') x.dcw++; else x.dcl++; break;
        case 'save': x.sv++; break;
        case 'clear': if (e.v === 'n') x.cln++; else x.cly++; break;
        case 'pen':
          x.pen++;
          if (e.v === 'g' || e.v === 'y' || e.v === 'r') x.cards++; else x.pim += +e.v || 0;
          pens.push({ q: q, p: e.p || '', v: e.v, w: e.w || '', k: e.k || '', nr: !!e.nr });
          break;
      }
    });
    // Runs: unanswered goals in a row. Droughts: the most goals they scored between two of ours (and the reverse).
    var runs = [], cur = null;
    c.flow.forEach(function (f) {
      if (cur && cur.tm === f.tm) { cur.n++; cur.to = { us: f.us, them: f.them }; cur.q2 = f.q; }
      else { cur = { tm: f.tm, n: 1, from: { us: f.us - (f.tm === 'us' ? 1 : 0), them: f.them - (f.tm === 'them' ? 1 : 0) }, to: { us: f.us, them: f.them }, q: f.q, q2: f.q }; runs.push(cur); }
    });
    function best(tm) { var b = null; runs.forEach(function (r) { if (r.tm === tm && (!b || r.n > b.n)) b = r; }); return b; }
    // Score at the end of each period, and who led.
    var ends = [], su = 0, st = 0;
    for (i = 0; i < P.length; i++) { su += c.byQ.us[i] || 0; st += c.byQ.them[i] || 0; ends.push({ us: su, them: st }); }
    // Goals scored while ahead, level and behind (how the goals came, by the state of the game).
    var state = { ahead: 0, level: 0, behind: 0 };
    c.flow.forEach(function (f) {
      if (f.tm !== 'us') return;
      var m = (f.us - 1) - f.them;
      state[m > 0 ? 'ahead' : m < 0 ? 'behind' : 'level']++;
    });
    var t = c.team, ourPens = pens.filter(function (p) { return !(p.v === 'g'); }).length;   // a green card doesn't put them a player up
    return {
      periods: P, ends: ends, runs: runs, runUs: best('us'), runThem: best('them'), pens: pens, scorers: Object.keys(scorers).length,
      pairs: Object.keys(pairs).map(function (k) { var ab = k.split('>'); return { a: ab[0], p: ab[1], n: pairs[k] }; }).sort(function (x, y) { return y.n - x.n; }),
      shots: { g: t.g, saved: t.sog - t.g, wide: t.wide, post: t.post, blk: t.blk },
      theirShots: { g: c.score.them, saved: t.sv },
      state: state, assisted: t.a, unassisted: t.g - t.a,
      pk: { pens: ourPens, ga: c.emo.downG, killed: Math.max(0, ourPens - c.emo.downG) },
      firstGoal: c.flow.length ? c.flow[0] : null
    };
  }

  var SB = {
    DEFAULT_RULES: DEFAULT_RULES, copyRules: copyRules, defaultRules: defaultRules, scrimmageRules: scrimmageRules, isGirls: isGirls,
    periodLabel: periodLabel, periodName: periodName, emptyLine: emptyLine, addLines: addLines, pts: pts,
    pct: pct, fmtPct: fmtPct, fmtSv: fmtSv, fmtMin: fmtMin,
    computeGame: computeGame, currentGoalie: currentGoalie, timeoutsLeft: timeoutsLeft, computeSeason: computeSeason,
    gameScore: gameScore, impact: gameScore, gsRaw: gsRaw, gsOf: gsOf, gsParts: gsParts, gsLevel: gsLevel,
    GS_PLUS: GS_PLUS, GS_MINUS: GS_MINUS, GS_FLAT: GS_FLAT, GS_SCALE: GS_SCALE, GS_MULT: GS_MULT, GS_BASE: GS_BASE, gameStory: gameStory
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = SB;
  else root.SBLax = SB;
})(this);
