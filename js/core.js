/*
 * Scorebook core: rules, event model and derived stats.
 * Pure functions only (no DOM, no storage) so it runs in the browser and in Node tests.
 * Written in ES5 for the Fire HD 8's Android 5.1 WebView.
 *
 * Event shape: { s: seq, q: period (1-based, 5+ = OT), tm: 'us'|'them',
 *                p: playerId (us) or jersey string (them, '' = unknown),
 *                t: type, v: value }
 * Types: 'make' (v 1|2|3), 'miss' (v 1|2|3), 'reb' (v 'o'|'d'), 'ast', 'stl',
 *        'blk', 'to', 'chg' (charge taken), 'foul' (v 'p'|'t'|'f' flagrant), 'timeout' (v 'full'|'short'),
 *        'xp' (extra pass), 'dstop' (defensive fast break stop).
 *        Shots can carry gr: 1 (a grenade: a made one is a normal field goal attempt and make; a missed one
 *        counts for nothing, only as a grenade try) and makes cl: 1 (a clutch shot: last 30 seconds, score
 *        within 8; a normal field goal attempt and make).
 *        Technicals off the court carry w: 'hc' head coach, 'ac' assistant, 'team' (p ''), or
 *        'bench' for a bench player (p = the player; counts against the head coach too).
 *        'sub' (v 'in'|'out'; only in games with subLog: true, which start from game.starters),
 *        'award' (v 1|2: points for being fouled on a shot under the scrimmage rule; counts as
 *        points, line.awd, but not as a shot or a free throw).
 */
(function (root) {
  'use strict';

  var DEFAULT_RULES = {
    name: 'NFHS (Ivy Prep)',
    periods: 4,
    periodMinutes: 8,
    foulOut: 5,            // 0 = players never foul out
    techOut: 2,            // technical fouls that eject a player (NFHS); 0 = no limit
    flagrantOut: 1,        // flagrant fouls that eject a player (NFHS: the first); 0 = no limit
    coachTechDirect: 2,    // head coach ejected at this many direct technicals; 0 = never
    coachTechTotal: 3,     // …or this many in all (direct + assistant + bench players); 0 = never
    benchTechTeamFoul: true, // coach, assistant and team technicals count as team fouls
    bonusAt: 5,            // team foul number that starts free throws; 0 = no bonus
    doubleBonusAt: 0,      // team foul number for the double bonus (2 shots); 0 = none
    bonusReset: 'quarter', // team fouls reset: 'quarter' (each period) | 'half' | 'game' (never)
    otFoulsCarry: true,    // last period's team fouls carry into OT (NFHS)
    timeoutsFull: 3,
    timeoutsShort: 2,
    timeoutsReset: 'game', // timeout allotment is per 'game' or per 'half'
    otMinutes: 4,
    otTimeoutsFull: 1,
    otTimeoutsShort: 0,
    // Mostly for scrimmages:
    timeoutsUnlimited: false,
    scoreResets: false,    // each period is scored on its own (the total is still kept)
    openEnded: false,      // more periods can be added at any time; no overtime
    shotFoulAward: false   // shooting foul = points + 1 free throw: after a +1, ask if it was a free throw
  };

  function copyRules(r) {
    var out = {}, k;
    for (k in DEFAULT_RULES) out[k] = DEFAULT_RULES[k];
    if (r) for (k in r) if (r.hasOwnProperty(k)) out[k] = r[k];
    return out;
  }

  // Starting point for a scrimmage: keeps the period length, drops the limits.
  function scrimmageRules(base) {
    var r = copyRules(base);
    r.name = 'Scrimmage';
    r.periods = 6; r.foulOut = 0; r.techOut = 0; r.flagrantOut = 0; r.bonusAt = 0; r.doubleBonusAt = 0;
    r.coachTechDirect = 0; r.coachTechTotal = 0;
    r.timeoutsUnlimited = true; r.scoreResets = true; r.openEnded = true; r.shotFoulAward = true;
    return r;
  }

  // Q1–Q4… for quarters (and scrimmages that keep adding them), H1–H2 for halves;
  // OT, OT2… after regulation.
  function periodLabel(q, rules) {
    rules = rules || DEFAULT_RULES;
    var n = rules.periods;
    if (q <= n || rules.openEnded) return (n === 2 && q <= 2 ? 'H' : 'Q') + q;
    return q - n === 1 ? 'OT' : 'OT' + (q - n);
  }

  // Points events: shots made and shooting-foul awards.
  function points(e) { return e.t === 'make' || e.t === 'award' ? e.v : 0; }

  // Which foul "bucket" a period belongs to for bonus counting.
  function foulBucket(q, rules) {
    if (q > rules.periods && !rules.openEnded) return rules.otFoulsCarry ? foulBucket(rules.periods, rules) : 'p' + q;
    if (rules.bonusReset === 'game') return 'g';
    if (rules.bonusReset === 'half') return q <= rules.periods / 2 ? 'h1' : 'h2';
    return 'p' + q;
  }

  function emptyLine() {
    return { pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
             oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, to: 0, pf: 0, tf: 0, chg: 0, awd: 0,
             // ff flagrant fouls (in pf), ep extra passes, dfs defensive fast break stops, ga/gm grenades tried/made
             // (made ones are in fga/fgm; missed ones aren't shots), cs clutch shots made (in fga/fgm),
             // ej ejected (games, set by computeGame).
             // Clutch time (plays recorded while the game's clutch toggle was on, e.ck): ckFtm made free throws, ckGood
             // rebounds / assists / steals / blocks / charges / stops, ckFtx missed free throws, ckMiss missed shots,
             // ckTo turnovers, ckPf fouls. Made shots in clutch time are clutch shots (cs).
             ff: 0, ep: 0, dfs: 0, ga: 0, gm: 0, cs: 0, ej: 0,
             ckFtm: 0, ckGood: 0, ckFtx: 0, ckMiss: 0, ckTo: 0, ckPf: 0 };
  }

  function addShot(line, made, v) {
    if (v === 1) { line.fta++; if (made) { line.ftm++; line.pts += 1; } }
    else {
      line.fga++;
      if (v === 3) line.tpa++;
      if (made) { line.fgm++; line.pts += v; if (v === 3) line.tpm++; }
    }
  }

  function applyToLine(line, e) {
    if (e.ck) clutchPlay(line, e);
    if ((e.t === 'make' || e.t === 'miss') && e.v !== 1) {
      if (e.gr) {
        line.ga++;
        if (e.t === 'make') line.gm++;
        else return;   // a missed grenade isn't worth anything: not a shot, not a miss
      }
      if ((e.cl || e.ck) && e.t === 'make') line.cs++;
    }
    switch (e.t) {
      case 'make': addShot(line, true, e.v); break;
      case 'miss': addShot(line, false, e.v); break;
      case 'xp': line.ep++; break;
      case 'dstop': line.dfs++; break;
      case 'reb': if (e.v === 'o') line.oreb++; else line.dreb++; break;
      case 'ast': line.ast++; break;
      case 'stl': line.stl++; break;
      case 'blk': line.blk++; break;
      case 'to': line.to++; break;
      case 'chg': line.chg++; break;
      case 'award': line.pts += e.v; line.awd += e.v; break;
      case 'foul': line.pf++; if (e.v === 't') line.tf++; if (e.v === 'f') line.ff++; break;
    }
  }

  // A play made in clutch time (the made shots are counted as clutch shots in applyToLine).
  function clutchPlay(line, e) {
    if (e.t === 'make' && e.v === 1) line.ckFtm++;
    else if (e.t === 'miss') { if (e.v === 1) line.ckFtx++; else line.ckMiss++; }
    else if (e.t === 'reb' || e.t === 'ast' || e.t === 'stl' || e.t === 'blk' || e.t === 'chg' || e.t === 'dstop') line.ckGood++;
    else if (e.t === 'to') line.ckTo++;
    else if (e.t === 'foul') line.ckPf++;
  }

  function addLines(a, b) {
    for (var k in b) if (b.hasOwnProperty(k)) a[k] = (a[k] || 0) + b[k];
    return a;
  }

  /*
   * Everything the live screen and the report need, derived from the event list.
   * game: { rules, quarter, events }
   */
  function computeGame(game) {
    var rules = copyRules(game.rules);
    var events = game.events || [];
    var cur = game.quarter || 1;
    var nPeriods = Math.max(cur, rules.periods);
    var r = {
      rules: rules,
      quarter: cur,
      periods: nPeriods,
      score: { us: 0, them: 0 },
      byPeriod: { us: [], them: [] },
      players: {},          // playerId -> line
      opp: {},              // jersey -> line
      team: { us: emptyLine(), them: emptyLine() },
      fouls: { us: {}, them: {} },   // bucket -> count
      timeoutsUsed: { us: { full: 0, short: 0 }, them: { full: 0, short: 0 } },
      timeoutLog: [],
      // Technicals off the court: head coach (direct), assistants, bench players, team.
      staff: { us: { hc: 0, ac: 0, bench: 0, team: 0 }, them: { hc: 0, ac: 0, bench: 0, team: 0 } },
      runs: null
    };
    var i, e, line;
    for (i = 0; i < nPeriods; i++) { r.byPeriod.us.push(0); r.byPeriod.them.push(0); }

    for (i = 0; i < events.length; i++) {
      e = events[i];
      while (r.byPeriod.us.length < e.q) { r.byPeriod.us.push(0); r.byPeriod.them.push(0); }
      if (e.t === 'timeout') {
        r.timeoutsUsed[e.tm][e.v === 'short' ? 'short' : 'full']++;
        r.timeoutLog.push({ tm: e.tm, q: e.q, v: e.v });
        continue;
      }
      if (e.t === 'sub') continue;
      if (e.t === 'foul' && e.w && e.w !== 'bench') {
        // Coach, assistant or team technical: no player gets it.
        r.staff[e.tm][e.w]++;
        if (rules.benchTechTeamFoul) {
          var sb = foulBucket(e.q, rules);
          r.fouls[e.tm][sb] = (r.fouls[e.tm][sb] || 0) + 1;
        }
        continue;
      }
      if (e.t === 'foul' && e.w === 'bench') r.staff[e.tm].bench++;
      if (e.tm === 'us') {
        line = r.players[e.p] || (r.players[e.p] = emptyLine());
      } else {
        var key = e.p || '';
        line = r.opp[key] || (r.opp[key] = emptyLine());
      }
      applyToLine(line, e);
      applyToLine(r.team[e.tm], e);
      if (points(e)) {
        r.score[e.tm] += e.v;
        r.byPeriod[e.tm][e.q - 1] += e.v;
      }
      if (e.t === 'foul') {
        var b = foulBucket(e.q, rules);
        r.fouls[e.tm][b] = (r.fouls[e.tm][b] || 0) + 1;
      }
    }
    r.periods = r.byPeriod.us.length;
    // Ejected (technicals or flagrants): one per game, for Game Score.
    [r.players, r.opp].forEach(function (lines) {
      for (var id in lines) if (lines.hasOwnProperty(id)) lines[id].ej = outReason(lines[id], rules) === 'ejected' ? 1 : 0;
    });
    r.team.us.ej = 0; for (var pid in r.players) if (r.players.hasOwnProperty(pid)) r.team.us.ej += r.players[pid].ej;

    // Timeouts available = regulation + per-OT allotment for OT periods reached.
    // With timeouts per half, only the current half's timeouts count, and OT adds to the second half's.
    var ots = rules.openEnded ? 0 : Math.max(0, r.periods - rules.periods, cur - rules.periods);
    var byHalf = rules.timeoutsReset === 'half' && rules.periods >= 2, mid = Math.floor(rules.periods / 2);
    var from = byHalf && cur > mid ? mid + 1 : 1, to = byHalf && cur <= mid ? mid : Infinity;
    r.timeoutsAllot = {
      full: rules.timeoutsFull + (to === Infinity ? ots * rules.otTimeoutsFull : 0),
      short: rules.timeoutsShort + (to === Infinity ? ots * rules.otTimeoutsShort : 0)
    };
    r.timeoutsLeft = {};
    ['us', 'them'].forEach(function (tm) {
      var used = { full: 0, short: 0 };
      r.timeoutLog.forEach(function (t) { if (t.tm === tm && t.q >= from && t.q <= to) used[t.v === 'short' ? 'short' : 'full']++; });
      r.timeoutsLeft[tm] = rules.timeoutsUnlimited ? { full: Infinity, short: Infinity } : {
        full: Math.max(0, r.timeoutsAllot.full - used.full),
        short: Math.max(0, r.timeoutsAllot.short - used.short)
      };
    });

    // Current team fouls and bonus state for the current period.
    var bucket = foulBucket(cur, rules);
    r.currentFouls = { us: r.fouls.us[bucket] || 0, them: r.fouls.them[bucket] || 0 };
    // shooting.us = we shoot free throws on the next common foul by them.
    var bon = rules.bonusAt > 0;
    r.shooting = {
      us: bon && r.currentFouls.them + 1 >= rules.bonusAt,
      them: bon && r.currentFouls.us + 1 >= rules.bonusAt
    };
    // inBonus.us = the opponent has reached the bonus foul, so every further foul by them is shot.
    r.inBonus = {
      us: bon && r.currentFouls.them >= rules.bonusAt,
      them: bon && r.currentFouls.us >= rules.bonusAt
    };
    var dbl = rules.doubleBonusAt;
    r.inDoubleBonus = {
      us: dbl > 0 && r.currentFouls.them >= dbl,
      them: dbl > 0 && r.currentFouls.us >= dbl
    };
    // Periods won, for games where each period is scored on its own. A period counts once it's
    // over: every one before the current period, and the current one too when the game is final.
    var done = game.status === 'final' ? r.periods : cur - 1;
    r.periodsWon = { us: 0, them: 0, tied: 0 };
    for (i = 0; i < done; i++) {
      var a = r.byPeriod.us[i], b2 = r.byPeriod.them[i];
      r.periodsWon[a > b2 ? 'us' : a < b2 ? 'them' : 'tied']++;
    }
    r.pm = plusMinus(game);
    return r;
  }

  // Replays substitutions from the starters, calling each(event, onCourt) after every event.
  function replayLineup(game, each) {
    var on = (game.starters || []).slice();
    (game.events || []).forEach(function (e) {
      if (e.t === 'sub') {
        var i = on.indexOf(e.p);
        if (e.v === 'out' && i >= 0) on.splice(i, 1);
        else if (e.v === 'in' && i < 0) on.push(e.p);
      }
      if (each) each(e, on);
    });
    return on;
  }

  function lineupAfter(game) { return replayLineup(game); }

  // The periods each player was on the court: { id: { 1: true, 2: true, … } }. A player counts for a period when
  // they're on court for any play in it, or come in during it. Needs a game that logged its subs (null otherwise).
  function periodsPlayed(game) {
    if (!game.subLog) return null;
    var out = {};
    function mark(id, q) { if (!id) return; (out[id] = out[id] || {})[q] = true; }
    (game.starters || []).forEach(function (id) { mark(id, 1); });
    replayLineup(game, function (e, on) {
      if (e.t === 'sub') { if (e.v === 'in') mark(e.p, e.q); return; }
      on.forEach(function (id) { mark(id, e.q); });
    });
    // The current period of a live game counts for whoever is on court now, plays or not.
    if (game.status !== 'final' && game.quarter) (game.onCourt || []).forEach(function (id) { mark(id, game.quarter); });
    return out;
  }

  // Plus/minus: our points minus theirs while each player was on court.
  // Needs a game that logged its subs (subLog); null otherwise. Players who never played are absent.
  function plusMinus(game) {
    if (!game.subLog) return null;
    var pm = {};
    (game.starters || []).forEach(function (id) { pm[id] = 0; });
    replayLineup(game, function (e, on) {
      if (e.t === 'sub' && e.v === 'in' && pm[e.p] === undefined) pm[e.p] = 0;
      if (points(e)) on.forEach(function (id) { pm[id] = (pm[id] || 0) + (e.tm === 'us' ? e.v : -e.v); });
    });
    return pm;
  }

  function fmtPm(n) { return n === undefined || n === null ? '—' : (n > 0 ? '+' + n : String(n)); }

  // tf = technical fouls, ff = flagrant fouls (both already included in pf).
  // 'warn' = one foul, one technical or one flagrant from leaving.
  function foulState(pf, rules, tf, ff) {
    rules = rules || DEFAULT_RULES;
    var why = outReason({ pf: pf, tf: tf || 0, ff: ff || 0 }, rules);
    if (why) return 'out';
    var lim = rules.foulOut > 0;
    if ((lim && pf === rules.foulOut - 1) || (rules.techOut > 1 && tf === rules.techOut - 1) ||
      (rules.flagrantOut > 1 && ff === rules.flagrantOut - 1)) return 'warn';
    return lim && pf >= rules.foulOut - 2 ? 'caution' : 'ok';
  }

  // Why a player can no longer play: 'ejected' (technicals or flagrants), 'fouled' (foul total) or ''.
  function outReason(line, rules) {
    rules = rules || DEFAULT_RULES;
    if (rules.techOut > 0 && (line.tf || 0) >= rules.techOut) return 'ejected';
    var fo = rules.flagrantOut === undefined ? DEFAULT_RULES.flagrantOut : rules.flagrantOut;
    if (fo > 0 && (line.ff || 0) >= fo) return 'ejected';
    return rules.foulOut > 0 && line.pf >= rules.foulOut ? 'fouled' : '';
  }

  // Head coach's technicals: direct (their own) and in all (plus assistants' and bench players').
  // out: 'direct' | 'total' | '' (ejected or not); next: one more technical would eject them
  // ('any' = any bench technical, 'direct' = only another of their own).
  function coachStatus(staff, rules) {
    rules = rules || DEFAULT_RULES;
    var direct = staff.hc, total = staff.hc + staff.ac + staff.bench, dOut = rules.coachTechDirect, tOut = rules.coachTechTotal;
    var out = dOut > 0 && direct >= dOut ? 'direct' : tOut > 0 && total >= tOut ? 'total' : '';
    var next = out ? '' : tOut > 0 && total === tOut - 1 ? 'any' : dOut > 0 && direct === dOut - 1 ? 'direct' : '';
    return { direct: direct, indirect: total - direct, total: total, out: out, next: next };
  }

  function pct(m, a) { return a ? Math.round((m / a) * 1000) / 10 : null; }

  function fmtPct(m, a) {
    var p = pct(m, a);
    return p === null ? '—' : (p === 100 ? '100' : p.toFixed(1));
  }

  // Which shooting percentages to show, from settings.pct { two, three, ft } (all on by default).
  // FG% counts 2s and 3s together, so it needs both switched on.
  function pctShown(settings) {
    var s = (settings && settings.pct) || {};
    var three = s.three !== false;
    return { fg: s.two !== false && three, tp: three, ft: s.ft !== false };
  }

  function showPct(on, m, a) { return on ? fmtPct(m, a) : 'N/A'; }

  // Longest unanswered scoring run for each team, plus lead changes and ties.
  // A lead change is counted whenever the leader differs from the last team that led,
  // even if the game was tied in between.
  function gameFlow(events) {
    var us = 0, them = 0, lastLeader = 0, wasTied = false, changes = 0, ties = 0;
    var runTm = null, runPts = 0, best = { us: 0, them: 0 }, biggest = { us: 0, them: 0 };
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (!points(e)) continue;
      if (e.tm === 'us') us += e.v; else them += e.v;
      if (runTm === e.tm) runPts += e.v; else { runTm = e.tm; runPts = e.v; }
      if (runPts > best[e.tm]) best[e.tm] = runPts;
      var d = us - them;
      if (d > biggest.us) biggest.us = d;
      if (-d > biggest.them) biggest.them = -d;
      var leader = d > 0 ? 1 : (d < 0 ? -1 : 0);
      if (leader === 0) {
        if (!wasTied) ties++;
        wasTied = true;
      } else {
        if (lastLeader !== 0 && leader !== lastLeader) changes++;
        lastLeader = leader;
        wasTied = false;
      }
    }
    return { bestRun: best, biggestLead: biggest, leadChanges: changes, ties: ties };
  }

  /*
   * Game Score, from ONE game's stat line (the diminishing returns are per game, so never add games
   * together first: average the games' Game Scores instead).
   *
   * Raw score RS = P + FGM + FTM + OREB + DREB + STL + BLK + AST + CHG          (each with diminishing returns)
   *              + 1.25 DFS + 0.25 CS + Shooting + FT attempts
   *              − 0.75 PF − 3 TECH − 2 FF − 10 EJ + TO
   *   The n-th point is worth max(0.50, 1.00 − 0.10·floor((n−1)/5)): 1–5 1.00, 6–10 0.90 … 26+ 0.50.
   *   FGM max(0.10, 0.40 − 0.02(n−1)); FTM max(0.10, 0.45 − 0.02(n−1));
   *   OREB max(0.25, 0.75 − 0.05·floor((n−1)/3)); DREB max(0.15, 0.50 − 0.05·floor((n−1)/3));
   *   STL and BLK max(0.20, 1.00 − 0.10·floor((n−1)/2)); AST max(0.25, 1.00 − 0.075(n−1));
   *   CHG max(0.50, 1.25 − 0.05(n−1)).
   *   Shooting = −0.20 × every field goal attempt (missed grenades too) − 0.55 × each of the first 5 misses
   *     + M × each miss after the 5th, M = −0.10 − 0.05·min(19, floor((100 − FG%) / 5)).
   *     FG% and misses count regular shots and made grenades; a missed grenade only pays the −0.20.
   *   FT attempts: the n-th costs min(−0.10, −0.40 + 0.02(n−1)) (−0.40, −0.38 … −0.10, never positive).
   *   TO: the n-th costs min(10, 1 + 0.05(2^(n−1) − 1)): −1, −1.05, −1.15, −1.35, −1.75 … −10 from the 9th.
   *   PF is the box score's PF, so technicals and flagrants are also personal fouls (a technical is
   *   −3.75 in all, a flagrant −2.75, plus −10 when it ejects).
   * Game Score = min(100, max(0, RS × 100 / 32)): a raw score of 32 or more is 100, below 0 is 0 (Poor).
   */
  var GS_FULL = 32, GS_DEFAULT_BASE = GS_FULL;   // kept for callers that still pass a "base" (ignored)
  function sumEach(n, fn) { var s = 0; for (var i = 1; i <= n; i++) s += fn(i); return s; }
  // Clutch time, on top of each play's usual value: good plays worth more, mistakes cost more (a missed free throw most).
  var CK = { ftm: 0.20, good: 0.15, ftx: -0.40, miss: -0.20, to: -0.50, pf: -0.25 };
  function rawScore(l) {
    var pts = Math.max(0, l.pts || 0), fga = l.fga || 0, fgm = l.fgm || 0, miss = Math.max(0, fga - fgm);
    var allFga = fga + Math.max(0, (l.ga || 0) - (l.gm || 0));   // missed grenades aren't in fga
    var fgp = fga ? Math.round(fgm / fga * 100 * 1e6) / 1e6 : 0;
    var M = -0.10 - 0.05 * Math.min(19, Math.floor((100 - fgp) / 5));
    var s = sumEach(pts, function (n) { return Math.max(0.50, 1.00 - 0.10 * Math.floor((n - 1) / 5)); }) +
      sumEach(fgm, function (n) { return Math.max(0.10, 0.40 - 0.02 * (n - 1)); }) +
      sumEach(l.ftm || 0, function (n) { return Math.max(0.10, 0.45 - 0.02 * (n - 1)); }) +
      sumEach(l.oreb || 0, function (n) { return Math.max(0.25, 0.75 - 0.05 * Math.floor((n - 1) / 3)); }) +
      sumEach(l.dreb || 0, function (n) { return Math.max(0.15, 0.50 - 0.05 * Math.floor((n - 1) / 3)); }) +
      sumEach(l.stl || 0, function (n) { return Math.max(0.20, 1.00 - 0.10 * Math.floor((n - 1) / 2)); }) +
      sumEach(l.blk || 0, function (n) { return Math.max(0.20, 1.00 - 0.10 * Math.floor((n - 1) / 2)); }) +
      sumEach(l.ast || 0, function (n) { return Math.max(0.25, 1.00 - 0.075 * (n - 1)); }) +
      sumEach(l.chg || 0, function (n) { return Math.max(0.50, 1.25 - 0.05 * (n - 1)); }) +
      1.25 * (l.dfs || 0) + 0.25 * (l.cs || 0) +   // (extra passes no longer count)
      CK.ftm * (l.ckFtm || 0) + CK.good * (l.ckGood || 0) + CK.ftx * (l.ckFtx || 0) + CK.miss * (l.ckMiss || 0) + CK.to * (l.ckTo || 0) + CK.pf * (l.ckPf || 0) +
      -0.20 * allFga - 0.55 * Math.min(miss, 5) + M * Math.max(miss - 5, 0) +
      sumEach(l.fta || 0, function (n) { return Math.min(-0.10, -0.40 + 0.02 * (n - 1)); }) +
      -0.75 * (l.pf || 0) - 3 * (l.tf || 0) - 2 * (l.ff || 0) - 10 * (l.ej || 0) -
      sumEach(l.to || 0, function (n) { return Math.min(10, 1 + 0.05 * (Math.pow(2, n - 1) - 1)); });
    return Math.round(s * 1e6) / 1e6;
  }
  function gameScoreOf(raw) { return Math.min(100, Math.max(0, raw * 100 / GS_FULL)); }
  // Game Score of one game's stat line.
  function gameScore(l) { return gameScoreOf(rawScore(l)); }
  // The performance scale (on the 0–100 score). A raw score below 0 is Poor (the score shows 0).
  var GS_SCALE = [[80, 'Amazing', 'amz'], [60, 'Outstanding', 'out'], [45, 'Excellent', 'exc'], [30, 'Good', 'good'],
    [15, 'Average', 'avg'], [0, 'Below Average', 'blw']];
  function gsLevel(gs, raw) {
    if (raw !== undefined && raw !== null && raw < 0) return { label: 'Poor', cls: 'poor' };
    var r = Math.round(gs * 100) / 100;
    for (var i = 0; i < GS_SCALE.length; i++) if (r >= GS_SCALE[i][0]) return { label: GS_SCALE[i][1], cls: GS_SCALE[i][2] };
    return { label: 'Poor', cls: 'poor' };
  }
  // Two decimals, as the formula says (only the final score is rounded).
  function fmtGs(gs) { return gs === null || gs === undefined || isNaN(gs) ? '—' : (Math.round(gs * 100) / 100).toFixed(2); }
  // One game's Game Score, part by part, for the "How Game Score works" page. Each row's v adds up to rawScore(l).
  function fv(x) { var s = (Math.round(Math.abs(x) * 1000) / 1000).toFixed(3); return s.charAt(s.length - 1) === '0' ? s.slice(0, -1) : s; }
  function working(n, fn) {
    var out = [], cur = null, cnt = 0;
    for (var i = 1; i <= n; i++) { var v = fv(fn(i)); if (v === cur) cnt++; else { if (cur !== null) out.push(cnt + ' × ' + cur); cur = v; cnt = 1; } }
    if (cur !== null) out.push(cnt + ' × ' + cur);
    return out.join(' + ');
  }
  function gsParts(l) {
    var rows = [], fga = l.fga || 0, fgm = l.fgm || 0, miss = Math.max(0, fga - fgm), gMiss = Math.max(0, (l.ga || 0) - (l.gm || 0));
    var fgp = fga ? Math.round(fgm / fga * 100 * 1e6) / 1e6 : 0, steps = Math.min(19, Math.floor((100 - fgp) / 5)), M = -0.10 - 0.05 * steps;
    function dim(k, label, n, fn) { if (n > 0) rows.push({ k: k, label: label, n: n, v: sumEach(n, fn), how: working(n, fn) }); }
    function flat(k, label, n, each) { if (n > 0) rows.push({ k: k, label: label, n: n, v: each * n, how: n + ' × ' + (each < 0 ? '−' : '') + fv(each) }); }
    dim('pts', 'Points', Math.max(0, l.pts || 0), function (n) { return Math.max(0.50, 1.00 - 0.10 * Math.floor((n - 1) / 5)); });
    dim('fgm', 'Made shots (field goals)', fgm, function (n) { return Math.max(0.10, 0.40 - 0.02 * (n - 1)); });
    dim('ftm', 'Made free throws', l.ftm || 0, function (n) { return Math.max(0.10, 0.45 - 0.02 * (n - 1)); });
    dim('oreb', 'Offensive rebounds', l.oreb || 0, function (n) { return Math.max(0.25, 0.75 - 0.05 * Math.floor((n - 1) / 3)); });
    dim('dreb', 'Defensive rebounds', l.dreb || 0, function (n) { return Math.max(0.15, 0.50 - 0.05 * Math.floor((n - 1) / 3)); });
    dim('ast', 'Assists', l.ast || 0, function (n) { return Math.max(0.25, 1.00 - 0.075 * (n - 1)); });
    dim('stl', 'Steals', l.stl || 0, function (n) { return Math.max(0.20, 1.00 - 0.10 * Math.floor((n - 1) / 2)); });
    dim('blk', 'Blocks', l.blk || 0, function (n) { return Math.max(0.20, 1.00 - 0.10 * Math.floor((n - 1) / 2)); });
    dim('chg', 'Charges taken', l.chg || 0, function (n) { return Math.max(0.50, 1.25 - 0.05 * (n - 1)); });
    flat('dfs', 'Defensive fast break stops', l.dfs || 0, 1.25);
    flat('cs', 'Clutch shots (bonus)', l.cs || 0, 0.25);
    flat('ckFtm', 'Clutch-time made free throws (bonus)', l.ckFtm || 0, CK.ftm);
    flat('ckGood', 'Clutch-time rebounds, assists, steals, blocks, charges, stops (bonus)', l.ckGood || 0, CK.good);
    flat('ckFtx', 'Clutch-time missed free throws (extra)', l.ckFtx || 0, CK.ftx);
    flat('ckMiss', 'Clutch-time missed shots (extra)', l.ckMiss || 0, CK.miss);
    flat('ckTo', 'Clutch-time turnovers (extra)', l.ckTo || 0, CK.to);
    flat('ckPf', 'Clutch-time fouls (extra)', l.ckPf || 0, CK.pf);
    flat('fga', 'Shot attempts' + (gMiss ? ' (missed grenades too)' : ''), fga + gMiss, -0.20);
    flat('miss5', 'Misses, first 5', Math.min(miss, 5), -0.55);
    if (miss > 5) rows.push({ k: 'missm', label: 'Misses after the 5th', n: miss - 5, v: M * (miss - 5),
      how: (miss - 5) + ' × −' + fv(M) + ' (FG% ' + (Math.round(fgp * 10) / 10) + ': −0.10 − 0.05 × ' + steps + ')' });
    dim('fta', 'Free throw attempts', l.fta || 0, function (n) { return Math.min(-0.10, -0.40 + 0.02 * (n - 1)); });
    if (rows.length && rows[rows.length - 1].k === 'fta') rows[rows.length - 1].how = rows[rows.length - 1].how.replace(/× /g, '× −');
    flat('pf', 'Fouls (technicals and flagrants included)', l.pf || 0, -0.75);
    flat('tf', 'Technicals (extra)', l.tf || 0, -3);
    flat('ff', 'Flagrant fouls (extra)', l.ff || 0, -2);
    flat('ej', 'Ejected', l.ej || 0, -10);
    var toFn = function (n) { return Math.min(10, 1 + 0.05 * (Math.pow(2, n - 1) - 1)); };
    if ((l.to || 0) > 0) rows.push({ k: 'to', label: 'Turnovers', n: l.to, v: -sumEach(l.to, toFn), how: working(l.to, toFn).replace(/× /g, '× −') });
    rows.forEach(function (r) { r.v = Math.round(r.v * 1e6) / 1e6; });
    return rows;
  }
  /*
   * A: the average raw score per player per game, from finished games (every player who appeared).
   * Games recorded with the full pad (statsV 2: extra passes, defensive fast break stops, grenades, clutch shots)
   * are used once there are 3 of them, so older games without those plays don't drag A down.
   * Returns { a, n (player-games), games, fallback (no data yet: the default is used) }.
   */
  function gsBaseline(games) {
    var done = (games || []).filter(function (g) { return g.status === 'final' && g.type !== 'scrimmage' && (g.events || []).length; });
    var newer = done.filter(function (g) { return (g.statsV || 0) >= 2; });
    var use = newer.length >= 3 ? newer : done, sum = 0, n = 0;
    use.forEach(function (g) {
      var c = computeGame(g), seen = {};
      (g.appeared || []).concat(Object.keys(c.players)).forEach(function (id) {
        if (!id || seen[id]) return;
        seen[id] = true;
        sum += rawScore(c.players[id] || emptyLine()); n++;
      });
    });
    var a = n ? sum / n : 0;
    if (!n || a < 0.5) return { a: GS_DEFAULT_BASE, n: n, games: use.length, fallback: true, raw: n ? a : null };
    return { a: a, n: n, games: use.length, fallback: false, newOnly: use === newer && newer.length > 0 };
  }

  /*
   * Merging two tablets' copies of the scorebook record (roster, schedule, seasons, opponents, settings).
   * Lists are merged item by item, so a tablet with an older copy can't wipe out what another added;
   * deletions travel as tombstones (meta.gone: { id: time }). Single values (team, settings, current
   * season) come from the newer copy. A restored backup (higher meta.gen) replaces everything, and a
   * brand-new tablet's blank record (meta.fresh) always gives way to the cloud's.
   * Returns { meta, local: differs from local, remote: differs from remote }.
   */
  var META_LISTS = ['seasons', 'players', 'opponents', 'schedule', 'practice'];
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function itemKey(list, x) { return list === 'opponents' ? 'n:' + String(x.name || '').toLowerCase() : 'i:' + x.id; }
  // JSON with sorted keys and no undefined values, so equal records compare equal whatever the key order.
  function stable(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
      .map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
  }
  function canonMeta(m) {
    var c = {};
    Object.keys(m || {}).forEach(function (k) {
      if (k === 'updated' || k === 'fresh' || m[k] === undefined) return;
      if (k === 'gone' && !Object.keys(m.gone || {}).length) return;
      c[k] = META_LISTS.indexOf(k) >= 0 ? (m[k] || []).map(stable).sort() : m[k];
    });
    return stable(c);
  }
  function mergeMeta(local, remote) {
    if (!remote) return { meta: local, local: false, remote: true };
    if (!local || local.fresh) return { meta: remote, local: true, remote: false };
    var lg = local.gen || 0, rg = remote.gen || 0;
    if (lg !== rg) { var w = lg > rg ? local : remote; return { meta: w, local: w !== local, remote: w !== remote }; }
    var newer = (remote.updated || 0) > (local.updated || 0) ? remote : local, older = newer === local ? remote : local;
    var out = clone(newer), gone = {}, k, top = Math.max(local.updated || 0, remote.updated || 0);
    [older.gone, newer.gone].forEach(function (g) { for (k in g || {}) if (!gone[k] || g[k] > gone[k]) gone[k] = g[k]; });
    for (k in gone) if (gone[k] < top - 180 * 864e5) delete gone[k];   // forget deletions after six months
    out.gone = gone;
    META_LISTS.forEach(function (name) {
      if (!out[name] && !older[name]) return;   // a list neither copy has yet (e.g. practice) isn't added
      var list = (out[name] || []).slice(), seen = {};
      list.forEach(function (x) { seen[itemKey(name, x)] = true; });
      (older[name] || []).forEach(function (x) {
        var key = itemKey(name, x);
        if (!seen[key]) { seen[key] = true; list.push(clone(x)); }
      });
      list = list.filter(function (x) { return !(x && x.id && gone[x.id]); });
      if (name === 'schedule') {
        // The same game added on two tablets: keep one (the one that's been played, if either).
        var byGame = {};
        list.forEach(function (x) {
          var gk = x.seasonId + '|' + x.date + '|' + String(x.opponent || '').toLowerCase(), have = byGame[gk];
          if (!have || (!have.gameId && x.gameId)) byGame[gk] = x;
        });
        list = list.filter(function (x) { return byGame[x.seasonId + '|' + x.date + '|' + String(x.opponent || '').toLowerCase()] === x; });
      }
      out[name] = list;
    });
    if (!out.seasons.some(function (s) { return s.id === out.currentSeasonId; }) && out.seasons.length) out.currentSeasonId = out.seasons[0].id;
    out.updated = top;
    var c = canonMeta(out);
    return { meta: out, local: c !== canonMeta(local), remote: c !== canonMeta(remote) };
  }

  /*
   * Season totals per player across finished games, plus each player's game-by-game lines.
   * games: [{ events, rules, quarter, roster? }]; players: [{id}]
   * Per player: gp, line (totals), pm (plus/minus total), pmGp (games where it was tracked),
   * games: [{ id, date, opponent, homeAway, us, them, line, pm }] in the order given.
   */
  function computeSeason(games, players) {
    var out = {}, team = { gp: 0, w: 0, l: 0, pf: 0, pa: 0 };
    function blank() { return { gp: 0, line: emptyLine(), pm: 0, pmGp: 0, games: [] }; }
    players.forEach(function (p) { out[p.id] = blank(); });
    games.forEach(function (g) {
      var c = computeGame(g);
      team.gp++;
      team.pf += c.score.us; team.pa += c.score.them;
      if (c.score.us > c.score.them) team.w++; else if (c.score.us < c.score.them) team.l++;
      var played = {};
      (g.appeared || []).forEach(function (id) { played[id] = true; });
      for (var id in c.players) if (c.players.hasOwnProperty(id)) played[id] = true;
      for (id in played) {
        if (!out[id]) out[id] = blank();
        var o = out[id], line = c.players[id] || emptyLine(), pm = c.pm ? c.pm[id] : undefined;
        o.gp++;
        addLines(o.line, line);
        if (pm !== undefined) { o.pm += pm; o.pmGp++; }
        o.games.push({ id: g.id, date: g.date, opponent: g.opponent, homeAway: g.homeAway,
          us: c.score.us, them: c.score.them, line: line, pm: pm });
      }
    });
    return { players: out, team: team };
  }

  var SB = {
    DEFAULT_RULES: DEFAULT_RULES,
    copyRules: copyRules,
    scrimmageRules: scrimmageRules,
    points: points,
    periodLabel: periodLabel,
    foulBucket: foulBucket,
    emptyLine: emptyLine,
    computeGame: computeGame,
    computeSeason: computeSeason,
    mergeMeta: mergeMeta,
    gameFlow: gameFlow,
    foulState: foulState,
    outReason: outReason,
    coachStatus: coachStatus,
    lineupAfter: lineupAfter,
    plusMinus: plusMinus,
    periodsPlayed: periodsPlayed,
    replayLineup: replayLineup,
    applyToLine: applyToLine,
    addLines: addLines,
    fmtPm: fmtPm,
    rawScore: rawScore,
    gameScore: gameScore,
    gameScoreOf: gameScoreOf,
    gsLevel: gsLevel,
    fmtGs: fmtGs,
    gsParts: gsParts,
    GS_FULL: GS_FULL,
    CLUTCH_GS: CK,
    CLUTCH_MARGIN: 8,
    gsBaseline: gsBaseline,
    GS_SCALE: GS_SCALE,
    GS_DEFAULT_BASE: GS_DEFAULT_BASE,
    pct: pct,
    fmtPct: fmtPct,
    pctShown: pctShown,
    showPct: showPct
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SB;
  else root.SBCore = SB;
})(this);
