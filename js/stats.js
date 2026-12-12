/*
 * Season stats: everything that can be worked out from the plays, and the stat sheets that show it.
 * The same sheets are shown in the app and printed, so they're plain tables and CSS bars.
 *
 * There's no game clock, so nothing is per minute. "Possessions" are estimated from our own plays
 * (FGA − OREB + TO + 0.44 × FTA); the opponent's misses aren't recorded, so their possessions are
 * taken to be the same as ours (teams alternate possessions).
 *
 * compute(): pure (runs in Node tests). Renderers return HTML strings. ES5 for the Fire tablets.
 */
(function (root) {
  'use strict';
  var C = root.SBCore;

  // ---------- small helpers ----------
  function poss(l) { return Math.max(0, l.fga - l.oreb + l.to + 0.44 * l.fta); }
  function reb(l) { return l.oreb + l.dreb; }
  function ratio(n, d) { return d ? n / d : null; }
  function efg(l) { return ratio(l.fgm + 0.5 * l.tpm, l.fga); }
  function ts(l) { return ratio(l.pts - (l.awd || 0), 2 * (l.fga + 0.44 * l.fta)); }
  // Game Score (see SBCore.rawScore): 0–100, raw × 100 ÷ 32.
  function avgGs(s) { return s && s.gp ? s.gsSum / s.gp : null; }
  // Ten or more in two (or three) of points, rebounds, assists, steals, blocks.
  function doubles(l) {
    return [l.pts, reb(l), l.ast, l.stl, l.blk].filter(function (v) { return v >= 10; }).length;
  }
  function blank() { return C.emptyLine(); }
  function wl() { return { w: 0, l: 0, t: 0 }; }
  function addWL(o, m) { if (m > 0) o.w++; else if (m < 0) o.l++; else o.t++; }

  // Changes to our possession count from one of our plays (see the possessions estimate above).
  function possDelta(e) {
    if (e.tm !== 'us') return 0;
    if (e.t === 'miss' && e.gr) return 0;   // a missed grenade isn't a shot
    if (e.t === 'make' || e.t === 'miss') return e.v === 1 ? 0.44 : 1;
    if (e.t === 'reb' && e.v === 'o') return -1;
    if (e.t === 'to') return 1;
    return 0;
  }

  /*
   * One finished game, in more detail than computeGame: starters, periods each player was on court,
   * points for/against and possessions while on court, points by period, and 5-man units.
   */
  function gameDetail(g) {
    var c = C.computeGame(g), r = c.rules, events = g.events || [], starters = g.starters || [];
    var d = { g: g, c: c, players: {}, units: {}, tracked: !!g.subLog, flow: C.gameFlow(events),
      margin: c.score.us - c.score.them, poss: poss(c.team.us) };
    function P(id) {
      return d.players[id] || (d.players[id] = { started: starters.indexOf(id) >= 0, periods: {}, onFor: 0, onAgainst: 0, onPoss: 0, byQ: [], clutch: 0 });
    }
    (g.appeared || []).forEach(P);
    Object.keys(c.players).forEach(P);

    var us = 0, them = 0, after = [];
    function note(e, on) {
      if (e.t === 'sub' || e.t === 'timeout') return;
      if (on) on.forEach(function (id) { P(id).periods[e.q] = true; });
      if (e.tm === 'us' && e.p && d.players[e.p] !== undefined) P(e.p).periods[e.q] = true;
      var pts = C.points(e), dp = possDelta(e);
      if (pts) {
        if (e.tm === 'us') us += pts; else them += pts;
        if (d.first === undefined) d.first = e.tm;
        if (e.tm === 'us' && e.p) {
          var pl = P(e.p); pl.byQ[e.q - 1] = (pl.byQ[e.q - 1] || 0) + pts;
          // Clutch: points in the last period (or overtime) with the game within 5 before the basket.
          if (e.q >= r.periods && !r.openEnded && Math.abs(us - them + (e.tm === 'us' ? -pts : pts)) <= 5) pl.clutch += pts;
        }
      }
      after[e.q - 1] = { us: us, them: them };
      if (!on) return;
      on.forEach(function (id) {
        var x = P(id);
        if (pts) { if (e.tm === 'us') x.onFor += pts; else x.onAgainst += pts; }
        x.onPoss += dp;
      });
      if (on.length === 5) {
        var key = on.slice().sort().join('|'), u = d.units[key] || (d.units[key] = { ids: on.slice().sort(), pf: 0, pa: 0, poss: 0 });
        if (pts) { if (e.tm === 'us') u.pf += pts; else u.pa += pts; }
        u.poss += dp;
      }
    }
    if (d.tracked) C.replayLineup(g, function (e, on) { note(e, on); });
    else events.forEach(function (e) { note(e, null); });
    // Score at the end of each period (carried forward over periods with no scoring).
    var last = { us: 0, them: 0 };
    for (var q = 0; q < c.periods; q++) { if (after[q]) last = after[q]; after[q] = last; }
    d.after = after;
    var half = Math.floor(r.periods / 2);
    d.half = half && after[half - 1] ? after[half - 1].us - after[half - 1].them : null;
    d.ot = !r.openEnded && c.periods > r.periods;
    return d;
  }

  /*
   * Season numbers from a list of finished games (any filter the caller applied).
   * players: the season roster (so players with no games still get a row).
   */
  // gsBase: unused (Game Score is raw × 100 ÷ 32; see SBCore.gameScoreOf).
  function compute(games, players, gsBase) {
    var details = games.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created || 0) - (b.created || 0); })
      .map(gameDetail);
    var T = {
      n: details.length, us: blank(), them: blank(), rec: wl(), home: wl(), away: wl(), close: wl(), ot: wl(),
      leadHalf: wl(), trailHalf: wl(), tiedHalf: wl(), first: wl(), oppFirst: wl(), blowW: 0, blowL: 0,
      pf: 0, pa: 0, poss: 0, per: { us: [], them: [], n: [] }, otPts: { us: 0, them: 0, n: 0 },
      lc: 0, ties: 0, staff: { hc: 0, ac: 0, bench: 0, team: 0 }, toUsed: 0, oppTo: 0, results: [],
      gsSum: 0, gsN: 0, gsDist: {}, gsBest: [], gsByGame: []
    };
    var P = {}, units = {}, opps = {}, starts = {};
    function player(id) {
      return P[id] || (P[id] = { id: id, gp: 0, gs: 0, line: blank(), pm: 0, pmGp: 0, onFor: 0, onAgainst: 0, onPoss: 0,
        tFor: 0, tAgainst: 0, tPoss: 0, periods: 0, periodsAvail: 0, byQ: [], byQn: [], team: blank(), dd: 0, td: 0, gs2: 0, games: [],
        clutch: 0, rec: wl(), startRec: wl(), benchGp: 0, benchPts: 0, gsSum: 0, rawSum: 0, gsDist: {} });
    }
    (players || []).forEach(function (p) { player(p.id); });

    details.forEach(function (d) {
      var g = d.g, c = d.c, m = d.margin, r = c.rules;
      T.us = C.addLines(T.us, c.team.us); T.them = C.addLines(T.them, c.team.them);
      T.pf += c.score.us; T.pa += c.score.them; T.poss += d.poss;
      addWL(T.rec, m); addWL(g.homeAway === 'away' ? T.away : T.home, m);
      if (Math.abs(m) <= 5) addWL(T.close, m);
      if (m >= 15) T.blowW++; if (m <= -15) T.blowL++;
      if (d.ot) addWL(T.ot, m);
      if (d.half !== null) addWL(d.half > 0 ? T.leadHalf : d.half < 0 ? T.trailHalf : T.tiedHalf, m);
      if (d.first) addWL(d.first === 'us' ? T.first : T.oppFirst, m);
      T.lc += d.flow.leadChanges; T.ties += d.flow.ties;
      ['hc', 'ac', 'bench', 'team'].forEach(function (k) { T.staff[k] += c.staff.us[k]; });
      T.toUsed += c.timeoutsUsed.us.full + c.timeoutsUsed.us.short;
      T.results.push(m > 0 ? 'W' : m < 0 ? 'L' : 'T');
      // Scoring by period: regulation periods by number, overtime together.
      for (var q = 0; q < c.periods; q++) {
        if (q < r.periods || r.openEnded) {
          T.per.us[q] = (T.per.us[q] || 0) + c.byPeriod.us[q]; T.per.them[q] = (T.per.them[q] || 0) + c.byPeriod.them[q];
          T.per.n[q] = (T.per.n[q] || 0) + 1;
        } else { T.otPts.us += c.byPeriod.us[q]; T.otPts.them += c.byPeriod.them[q]; }
      }
      if (d.ot) T.otPts.n++;
      var ok = (g.opponent || 'Opponent').trim(), o = opps[ok.toLowerCase()] || (opps[ok.toLowerCase()] = { name: ok, rec: wl(), pf: 0, pa: 0, games: [] });
      addWL(o.rec, m); o.pf += c.score.us; o.pa += c.score.them; o.games.push(d);

      if (d.tracked && g.starters && g.starters.length === 5) {
        var sk = g.starters.slice().sort().join('|'), st = starts[sk] || (starts[sk] = { ids: g.starters.slice().sort(), rec: wl(), pf: 0, pa: 0 });
        addWL(st.rec, m); st.pf += c.score.us; st.pa += c.score.them;
      }
      Object.keys(d.units).forEach(function (k) {
        var u = d.units[k], U = units[k] || (units[k] = { ids: u.ids, gp: 0, pf: 0, pa: 0, poss: 0 });
        U.gp++; U.pf += u.pf; U.pa += u.pa; U.poss += u.poss;
      });

      var gGs = 0, gGsN = 0;
      Object.keys(d.players).forEach(function (id) {
        var x = d.players[id], s = player(id), line = c.players[id] || blank(), pm = c.pm ? c.pm[id] : undefined;
        var raw = C.rawScore(line), gsv = C.gameScoreOf(raw, gsBase), lev = C.gsLevel(gsv, raw).label;
        s.gsSum += gsv; s.rawSum += raw; s.gsDist[lev] = (s.gsDist[lev] || 0) + 1;
        T.gsSum += gsv; T.gsN++; T.gsDist[lev] = (T.gsDist[lev] || 0) + 1; gGs += gsv; gGsN++;
        T.gsBest.push({ id: id, d: d, gs: gsv, raw: raw, line: line });
        s.gp++; if (x.started) s.gs++;
        s.clutch += x.clutch || 0; addWL(s.rec, m); if (x.started) addWL(s.startRec, m);
        else { s.benchGp++; s.benchPts += (c.players[id] || blank()).pts; }
        s.line = C.addLines(s.line, line);
        s.team = C.addLines(s.team, c.team.us);
        if (pm !== undefined) { s.pm += pm; s.pmGp++; }
        if (d.tracked) {
          s.onFor += x.onFor; s.onAgainst += x.onAgainst; s.onPoss += x.onPoss;
          s.tFor += c.score.us; s.tAgainst += c.score.them; s.tPoss += d.poss;
        }
        var np = Object.keys(x.periods).length;
        s.periods += np; s.periodsAvail += c.periods;
        for (var q2 = 0; q2 < Math.min(c.periods, r.periods); q2++) {
          s.byQ[q2] = (s.byQ[q2] || 0) + (x.byQ[q2] || 0); s.byQn[q2] = (s.byQn[q2] || 0) + 1;
        }
        var dbl = doubles(line);
        if (dbl >= 2) s.dd++; if (dbl >= 3) s.td++;
        s.games.push({ d: d, line: line, pm: pm, started: x.started, periods: np, gs: gsv, raw: raw });
      });
      T.gsByGame.push(gGsN ? gGs / gGsN : null);
    });
    T.gsBest.sort(function (a, b) { return b.gs - a.gs; });

    // Streak: the run of identical results at the end.
    var res = T.results, k2 = res.length - 1, streak = '';
    if (k2 >= 0) { var n = 0; while (k2 - n >= 0 && res[k2 - n] === res[k2]) n++; streak = res[k2] + n; }
    T.streak = streak;
    T.last5 = wl(); res.slice(-5).forEach(function (x) { T.last5[x === 'W' ? 'w' : x === 'L' ? 'l' : 't']++; });

    return {
      details: details, team: T, players: P, gsBase: gsBase,
      units: Object.keys(units).map(function (k) { return units[k]; }),
      starts: Object.keys(starts).map(function (k) { return starts[k]; }),
      opponents: Object.keys(opps).map(function (k) { return opps[k]; }).sort(function (a, b) { return a.games[0].g.date < b.games[0].g.date ? -1 : 1; })
    };
  }

  root.SBStatsCalc = {
    compute: compute, gameDetail: gameDetail, poss: poss, efg: efg, ts: ts, avgGs: avgGs, doubles: doubles, reb: reb, ratio: ratio
  };

  // =====================================================================================
  // Stat sheets. ctx: { teamName, oppWord, season, filter (label), players (season roster),
  //   find(id) -> player, name(p), full(p), jersey(p), on (pctShown), link (rows open things),
  //   sort { k, dir } for the players table, view for the players table }
  // =====================================================================================
  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function f1(n) { return n === null || n === undefined || isNaN(n) ? '—' : (Math.round(n * 10) / 10).toFixed(1); }
  function per(n, gp) { return gp ? f1(n / gp) : '—'; }
  function pc(r) { return r === null || r === undefined ? '—' : (r * 100 >= 99.95 ? '100' : (r * 100).toFixed(1)); }
  function sgn(n) { return n === null || n === undefined || isNaN(n) ? '—' : n > 0 ? '+' + n : String(n); }
  function sgn1(n) { return n === null || n === undefined || isNaN(n) ? '—' : (n > 0 ? '+' : '') + f1(n); }
  function rec(o) { return o.w + '–' + o.l + (o.t ? '–' + o.t : ''); }
  function ma(m, a) { return m + '-' + a; }
  function shortDate(iso) {
    var p = (iso || '').split('-'), mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return p.length === 3 ? mo[+p[1] - 1] + ' ' + (+p[2]) : '';
  }
  function vs(g) { return (g.homeAway === 'away' ? '@ ' : 'vs ') + (g.opponent || 'Opponent'); }
  function result(d) { return (d.margin > 0 ? 'W' : d.margin < 0 ? 'L' : 'T') + ' ' + d.c.score.us + '–' + d.c.score.them; }

  // Shooting numbers respect Settings → shooting percentages (N/A when misses aren't recorded).
  function pcIf(on, m, a) { return on ? pc(ratio(m, a)) : 'N/A'; }
  function efgIf(ctx, l) { return ctx.on.fg ? pcs(efg(l)) : 'N/A'; }
  function tsIf(ctx, l) { return ctx.on.fg && ctx.on.ft ? pcs(ts(l)) : 'N/A'; }
  // Percentage with its sign, for the label/value lists.
  function pcs(r) { return r === null || r === undefined ? '—' : pc(r) + '%'; }

  function sheet(ctx, title, right, body, cls) {
    return '<section class="sx' + (cls ? ' ' + cls : '') + '"><header class="sx-hd">' + (ctx.logo ? '<img class="sx-logo" src="' + esc(ctx.logo) + '" alt="">' : '') +
      '<div class="sx-title"><div class="sx-eye">' + esc(ctx.teamName) + ' · ' +
      esc(ctx.season) + ' · ' + esc(ctx.filter) + '</div><h1>' + title + '</h1></div><div class="sx-meta">' + (right || '') + '</div></header>' + body + '</section>';
  }
  function h2(t, small) { return '<h2>' + t + (small ? ' <small>' + small + '</small>' : '') + '</h2>'; }
  function kpis(list) {
    return '<div class="sx-kpis">' + list.map(function (k) {
      return '<div' + (k[2] ? ' class="' + k[2] + '"' : '') + '><b>' + k[0] + '</b><span>' + k[1] + '</span>' + (k[3] ? '<em>' + k[3] + '</em>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function dl(rows, cls) {
    return '<dl class="sx-dl' + (cls ? ' ' + cls : '') + '">' + rows.map(function (r) {
      return '<div><dt>' + r[0] + (r[2] ? '<small>' + r[2] + '</small>' : '') + '</dt><dd>' + r[1] + '</dd></div>';
    }).join('') + '</dl>';
  }
  function bar(frac, cls) {
    var w = Math.max(0, Math.min(1, frac || 0)) * 100;
    return '<span class="sx-bar' + (cls ? ' ' + cls : '') + '"><i style="width:' + w.toFixed(1) + '%"></i></span>';
  }
  // Points mix: share from 2s, 3s, free throws (and shooting-foul points in scrimmages).
  function mix(l) {
    var p2 = 2 * (l.fgm - l.tpm), p3 = 3 * l.tpm, pf = l.ftm, pa = l.awd || 0, tot = p2 + p3 + pf + pa;
    if (!tot) return '<p class="sx-none">No points yet.</p>';
    function seg(v, cls, lab) { return v ? '<i class="' + cls + '" style="width:' + (v / tot * 100).toFixed(1) + '%" title="' + lab + '"></i>' : ''; }
    function key(v, cls, lab) { return v ? '<span><i class="' + cls + '"></i>' + lab + ' ' + Math.round(v / tot * 100) + '% <small>(' + v + ')</small></span>' : ''; }
    return '<div class="sx-mix">' + seg(p2, 'm2', '2s') + seg(p3, 'm3', '3s') + seg(pf, 'm1', 'FTs') + seg(pa, 'ma', 'SF') + '</div>' +
      '<div class="sx-key">' + key(p2, 'm2', '2-pointers') + key(p3, 'm3', '3-pointers') + key(pf, 'm1', 'Free throws') + key(pa, 'ma', 'Shooting fouls') + '</div>';
  }
  // Made/attempted bar rows for 2s, 3s and free throws.
  function shotBars(ctx, l) {
    function row(lab, m, a, on) {
      return '<div class="sx-shot"><span class="lab">' + lab + '</span>' + bar(on && a ? m / a : 0, 'shot') +
        '<span class="v"><b>' + (on ? pc(ratio(m, a)) + (a ? '%' : '') : 'N/A') + '</b><small>' + ma(m, a) + '</small></span></div>';
    }
    return row('2PT', l.fgm - l.tpm, l.fga - l.tpa, ctx.on.fg) + row('3PT', l.tpm, l.tpa, ctx.on.tp) + row('FT', l.ftm, l.fta, ctx.on.ft);
  }
  function pTag(ctx, p) { return '<span class="sx-jr">' + esc(ctx.jersey(p)) + '</span>' + esc(ctx.name(p)); }
  // Game Score as a colored chip (the color is its place on the performance scale); lab adds the word.
  function gsChip(gs, raw, lab) {
    if (gs === null || gs === undefined || isNaN(gs)) return '—';
    var lv = C.gsLevel(gs, raw);
    return '<span class="gsv gs-' + lv.cls + '" title="' + lv.label + '">' + C.fmtGs(gs) + '</span>' + (lab ? ' <small class="gsl">' + lv.label + '</small>' : '');
  }
  // The performance scale with how many games landed in each band.
  function gsScale(dist, total) {
    var bands = [['Amazing', 'amz', '80–100'], ['Outstanding', 'out', '60–79.99'], ['Excellent', 'exc', '45–59.99'], ['Good', 'good', '30–44.99'],
      ['Average', 'avg', '15–29.99'], ['Below Average', 'blw', '0–14.99'], ['Poor', 'poor', 'raw below 0']], max = 1;
    bands.forEach(function (b) { max = Math.max(max, dist[b[0]] || 0); });
    return '<div class="sx-gscale">' + bands.map(function (b) {
      var n = dist[b[0]] || 0;
      return '<div class="row"><span class="gsv gs-' + b[1] + '">' + b[2] + '</span><span class="lab">' + b[0] + '</span><span class="trk"><i class="gs-' + b[1] + '" style="width:' +
        (n / max * 100).toFixed(1) + '%"></i></span><b>' + n + '</b><small>' + (total ? Math.round(n / total * 100) + '%' : '') + '</small></div>';
    }).join('') + '</div>';
  }
  function gsNote(S, ctx) {
    return 'Game Score = raw score × 100 ÷ 32, from 0 to 100 (a raw score of 32 or more is 100). The raw score adds up points, made shots and free throws, rebounds, steals, blocks, assists and charges (each worth a little less the more a player has in a game), plus defensive fast break stops and clutch shots; it takes off for every shot attempt, misses (more for a low FG%), free throw attempts, fouls, technicals, flagrants, ejections and turnovers (each turnover costs more than the last). Poor = a raw score below 0.' +
      (ctx && ctx.link ? ' <a class="tap gs-how" data-a="go" data-x="#gamescore">How Game Score is worked out ›</a>' : '');
  }
  function link(ctx, hash) { return ctx.link ? ' class="tap" data-a="go" data-x="' + hash + '"' : ''; }
  function rosterRows(S, ctx) {
    var seen = {}, rows = [];
    (ctx.players || []).forEach(function (p) { seen[p.id] = true; rows.push({ p: p, s: S.players[p.id] }); });
    Object.keys(S.players).forEach(function (id) {
      if (!seen[id]) { var p = ctx.find(id); if (p) rows.push({ p: p, s: S.players[id] }); }
    });
    return rows.filter(function (r) { return r.s; });
  }

  // ---------- Charts (SVG and plain divs, so they print) ----------
  function shortOpp(g) { return (g.homeAway === 'away' ? '@' : '') + (g.opponent || 'Opp').slice(0, 9); }

  // Line chart over games. series: [{ name, cls, vals: [number|null] }]. Gaps (null) break the line.
  function lineChart(labels, series, o) {
    o = o || {};
    var n = labels.length;
    if (!n) return '';
    var all = [];
    series.forEach(function (s) { s.vals.forEach(function (v) { if (v !== null && v !== undefined && !isNaN(v)) all.push(v); }); });
    if (!all.length) return '<p class="sx-none">Not enough data yet.</p>';
    var lo = o.min !== undefined ? o.min : Math.min.apply(null, all), hi = o.max !== undefined ? o.max : Math.max.apply(null, all);
    // Round axis steps: 1, 2, 5, 10, 20, 25, 50…
    var raw = Math.max(hi - lo, 4) / 4, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step = mag;
    [1, 2, 2.5, 5, 10].some(function (m) { step = m * mag; return step >= raw; });
    if (o.min === undefined) lo = Math.floor(lo / step) * step;
    if (o.max === undefined) hi = lo + Math.ceil((hi - lo) / step) * step; else step = (hi - lo) / 4;
    var W = o.w || 720, H = o.h || 210, L = o.values ? 50 : 38, R = 30, T = 16, B = 34;
    function x(i) { return n === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1); }
    function y(v) { return T + (hi - v) / (hi - lo || 1) * (H - T - B); }
    var s = ['<svg class="sx-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">'];
    for (var gv = lo; gv <= hi + 0.001; gv += step) {
      var gy = y(gv).toFixed(1);
      s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '" class="g"/>');
      s.push('<text x="' + (L - 6) + '" y="' + (+gy + 4) + '" class="ax" text-anchor="end">' + (o.fmt ? o.fmt(gv) : Math.round(gv)) + '</text>');
    }
    if (o.avg !== undefined && o.avg !== null) {
      var ay = y(o.avg).toFixed(1);
      s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + ay + '" y2="' + ay + '" class="avg"/>');
      s.push('<text x="' + (W - R) + '" y="' + (+ay - 4) + '" class="ax avgt" text-anchor="end">avg ' + (o.fmt ? o.fmt(o.avg) : f1(o.avg)) + '</text>');
    }
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L - R) / 62)));
    labels.forEach(function (lab, i) {
      if (i % every) return;
      s.push('<text x="' + x(i).toFixed(1) + '" y="' + (H - 12) + '" class="xl" text-anchor="middle">' + esc(lab) + '</text>');
    });
    series.forEach(function (se) {
      var seg = [], segs = [];
      se.vals.forEach(function (v, i) {
        if (v === null || v === undefined || isNaN(v)) { if (seg.length) segs.push(seg); seg = []; return; }
        seg.push(x(i).toFixed(1) + ',' + y(v).toFixed(1));
      });
      if (seg.length) segs.push(seg);
      segs.forEach(function (sg) { s.push('<polyline points="' + sg.join(' ') + '" class="ln ' + se.cls + '"/>'); });
      se.vals.forEach(function (v, i) {
        if (v === null || v === undefined || isNaN(v)) return;
        s.push('<circle cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3.6" class="pt ' + se.cls + '"/>');
        if (o.values) s.push('<text x="' + x(i).toFixed(1) + '" y="' + (y(v) - 7).toFixed(1) + '" class="vl ' + se.cls + '" text-anchor="middle">' + (o.fmt ? o.fmt(v) : Math.round(v)) + '</text>');
      });
    });
    s.push('</svg>');
    if (series.length > 1 || o.legend) s.push('<div class="sx-key">' + series.map(function (se) { return '<span><i class="k ' + se.cls + '"></i>' + esc(se.name) + '</span>'; }).join('') + '</div>');
    return s.join('');
  }

  // Wins up, losses down: one column per game, height = margin.
  function marginBars(S, ctx) {
    var D = S.details, max = 5;
    D.forEach(function (d) { max = Math.max(max, Math.abs(d.margin)); });
    return '<div class="sx-mbars">' + D.map(function (d) {
      var h = (Math.abs(d.margin) / max * 42).toFixed(1), up = d.margin >= 0;
      return '<div' + link(ctx, '#report/' + d.g.id) + '><i class="' + (up ? 'w' : 'l') + '" style="height:' + h + '%;' + (up ? 'bottom:50%' : 'top:50%') + '"><b>' +
        (d.margin > 0 ? '+' : '') + d.margin + '</b></i><span>' + esc(shortOpp(d.g)) + '<small>' + d.c.score.us + '–' + d.c.score.them + '</small></span></div>';
    }).join('') + '</div>';
  }

  // Horizontal bars per player for a few stats side by side (small multiples).
  function multiples(rows, cols) {
    var max = cols.map(function (c) { var m = 0; rows.forEach(function (r) { var v = c.v(r.s); if (v > m) m = v; }); return m || 1; });
    return '<div class="sx-mult"><div class="hd"><span></span>' + cols.map(function (c) { return '<span>' + c.lab + '</span>'; }).join('') + '</div>' +
      rows.map(function (r) {
        return '<div class="row"><span class="who">' + r.label + '</span>' + cols.map(function (c, k) {
          var v = c.v(r.s);
          return '<span class="cell"><span class="trk"><i class="' + (c.cls || '') + '" style="width:' + (v / max[k] * 100).toFixed(1) + '%"></i></span><b>' + f1(v) + '</b></span>';
        }).join('') + '</div>';
      }).join('') + '</div>';
  }

  // Diverging bars around zero, e.g. on/off court difference.
  function divBars(rows, fmt) {
    var max = 1;
    rows.forEach(function (r) { max = Math.max(max, Math.abs(r.v)); });
    return '<div class="sx-div' + (rows.some(function (r) { return r.note; }) ? ' noted' : '') + '">' + rows.map(function (r) {
      var w = (Math.abs(r.v) / max * 50).toFixed(1), up = r.v >= 0;
      return '<div class="row"><span class="who">' + r.label + '</span><span class="trk"><i class="' + (up ? 'w' : 'l') + '" style="width:' + w + '%;' +
        (up ? 'left:50%' : 'right:50%') + '"></i></span>' + (r.note ? '<small class="note">' + esc(r.note) + '</small>' : '') + '<b class="' + (up ? 'pos' : 'neg') + '">' + fmt(r.v) + '</b></div>';
    }).join('') + '</div>';
  }

  // Shot volume (x) against efficiency (y), dot size = points per game.
  function scatter(S, ctx) {
    var pts = rosterRows(S, ctx).filter(function (r) { return r.s.gp && r.s.line.fga >= 5; }).map(function (r) {
      return { p: r.p, x: r.s.line.fga / r.s.gp, y: efg(r.s.line) * 100, z: r.s.line.pts / r.s.gp };
    });
    if (pts.length < 2 || !ctx.on.fg) return '';
    var W = 720, H = 280, L = 44, R = 16, T = 16, B = 36;
    var xmax = Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.x; })) + 1), zmax = Math.max.apply(null, pts.map(function (p) { return p.z; })) || 1;
    var ylo = Math.floor(Math.min.apply(null, pts.map(function (p) { return p.y; })) / 10) * 10 - 5, yhi = Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.y; })) / 10) * 10 + 5;
    ylo = Math.max(0, ylo); yhi = Math.min(100, Math.max(yhi, ylo + 20));
    function x(v) { return L + v / xmax * (W - L - R); }
    function y(v) { return T + (yhi - v) / (yhi - ylo) * (H - T - B); }
    var s = ['<svg class="sx-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">'], k;
    for (k = ylo; k <= yhi; k += 10) s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(k).toFixed(1) + '" y2="' + y(k).toFixed(1) + '" class="g"/><text x="' + (L - 6) + '" y="' + (y(k) + 4).toFixed(1) + '" class="ax" text-anchor="end">' + k + '%</text>');
    for (k = 0; k <= xmax; k += Math.max(1, Math.round(xmax / 6))) s.push('<text x="' + x(k).toFixed(1) + '" y="' + (H - 18) + '" class="ax" text-anchor="middle">' + k + '</text>');
    var team = efg(S.team.us) * 100;
    if (team >= ylo && team <= yhi) s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(team).toFixed(1) + '" y2="' + y(team).toFixed(1) + '" class="avg"/><text x="' + (W - R) + '" y="' + (y(team) - 4).toFixed(1) + '" class="ax avgt" text-anchor="end">team ' + f1(team) + '%</text>');
    s.push('<text x="' + ((L + W - R) / 2) + '" y="' + (H - 3) + '" class="ax ttl" text-anchor="middle">Shots per game →</text>');
    s.push('<text x="12" y="' + ((T + H - B) / 2) + '" class="ax ttl" text-anchor="middle" transform="rotate(-90 12 ' + ((T + H - B) / 2) + ')">Effective FG% →</text>');
    pts.sort(function (a, b) { return b.z - a.z; }).forEach(function (p) {
      var r = 7 + p.z / zmax * 13;
      s.push('<circle cx="' + x(p.x).toFixed(1) + '" cy="' + y(p.y).toFixed(1) + '" r="' + r.toFixed(1) + '" class="dot"/>');
      s.push('<text x="' + x(p.x).toFixed(1) + '" y="' + (y(p.y) + 4).toFixed(1) + '" class="dl" text-anchor="middle">' + esc(ctx.jersey(p.p)) + '</text>');
    });
    s.push('</svg>');
    return s.join('') + '<p class="sx-foot" style="margin-top:0.2rem">Up = more efficient, right = shoots more, bigger dot = more points per game. Players with 5+ shots.</p>';
  }

  // ---------- Team ----------
  function teamSheet(S, ctx) {
    var T = S.team, n = T.n, us = T.us, th = T.them, h = [];
    if (!n) return sheet(ctx, 'Team', '', '<p class="sx-none">No finished games' + (ctx.filter !== 'All games' ? ' match this filter' : '') + ' yet.</p>');
    var ppp = ratio(T.pf, T.poss), oppp = ratio(T.pa, T.poss);
    h.push(kpis([
      [rec(T.rec), 'Record', 'big'], [rec(T.home), 'Home'], [rec(T.away), 'Away'], [T.streak || '—', 'Streak'],
      [rec(T.last5), 'Last ' + Math.min(5, n)], [per(T.pf, n), 'Points / game'], [per(T.pa, n), 'Allowed / game'],
      [sgn1((T.pf - T.pa) / n), 'Margin / game', (T.pf >= T.pa ? 'pos' : 'neg')],
      [T.gsN ? C.fmtGs(T.gsSum / T.gsN) : '—', 'Avg Game Score', 'gs', 'per player per game']
    ]));
    h.push(h2('Game Score', 'every player’s games, on the performance scale') + '<div class="sx-cols"><div>' + gsScale(T.gsDist, T.gsN) + '</div><div>' +
      lineChart(S.details.map(function (d) { return shortOpp(d.g); }), [{ name: 'Avg Game Score', cls: 'a', vals: T.gsByGame }], { min: 0, avg: T.gsN ? T.gsSum / T.gsN : null, w: 420, h: 220, values: true, legend: true, fmt: function (v) { return Math.round(v); } }) +
      '</div></div><p class="sx-foot">' + gsNote(S, ctx) + ' The chart is each game’s average over everyone who played; the dashed line is the season average.</p>');

    // Scoring by period: averages with bars.
    var np = T.per.us.length, maxv = 1, cols = [];
    for (var q = 0; q < np; q++) cols.push({ lab: ctx.periodLabel(q + 1), us: T.per.us[q] / T.per.n[q], th: T.per.them[q] / T.per.n[q] });
    if (T.otPts.n) cols.push({ lab: 'OT', us: T.otPts.us / T.otPts.n, th: T.otPts.them / T.otPts.n, note: T.otPts.n + ' game' + (T.otPts.n > 1 ? 's' : '') });
    cols.forEach(function (c) { maxv = Math.max(maxv, c.us, c.th); });
    h.push(h2('Scoring by ' + (np === 2 ? 'half' : 'quarter'), 'average points'));
    h.push('<div class="sx-qs">' + cols.map(function (c) {
      var m = c.us - c.th;
      return '<div class="sx-q"><div class="bars"><i class="us" style="height:' + (c.us / maxv * 100).toFixed(1) + '%"><b>' + f1(c.us) + '</b></i>' +
        '<i class="th" style="height:' + (c.th / maxv * 100).toFixed(1) + '%"><b>' + f1(c.th) + '</b></i></div><span class="lab">' + c.lab + '</span>' +
        '<span class="m ' + (m >= 0 ? 'pos' : 'neg') + '">' + sgn1(m) + '</span>' + (c.note ? '<small>' + c.note + '</small>' : '') + '</div>';
    }).join('') + '<div class="sx-qkey"><span><i class="us"></i>' + esc(ctx.teamName) + '</span><span><i class="th"></i>' + esc(ctx.oppWord) + '</span></div></div>');

    var labs = S.details.map(function (d) { return shortOpp(d.g); });
    h.push(h2('Game by game', 'margin, wins up and losses down') + marginBars(S, ctx));
    h.push('<div class="sx-cols"><div>' + h2('Points by game') + lineChart(labs, [
      { name: ctx.teamName, cls: 'a', vals: S.details.map(function (d) { return d.c.score.us; }) },
      { name: ctx.oppWord, cls: 'b', vals: S.details.map(function (d) { return d.c.score.them; }) }], { min: 0, w: 420, h: 250 }) + '</div>');
    var shotSeries = [];
    if (ctx.on.fg) shotSeries.push({ name: 'FG%', cls: 'a', vals: S.details.map(function (d) { var l = d.c.team.us; return l.fga ? l.fgm / l.fga * 100 : null; }) });
    if (ctx.on.tp) shotSeries.push({ name: '3P%', cls: 'c', vals: S.details.map(function (d) { var l = d.c.team.us; return l.tpa ? l.tpm / l.tpa * 100 : null; }) });
    if (ctx.on.ft) shotSeries.push({ name: 'FT%', cls: 'd', vals: S.details.map(function (d) { var l = d.c.team.us; return l.fta ? l.ftm / l.fta * 100 : null; }) });
    h.push('<div>' + h2('Shooting by game') + (shotSeries.length ? lineChart(labs, shotSeries, { min: 0, max: 100, w: 420, h: 250, fmt: function (v) { return Math.round(v) + '%'; } }) : '<p class="sx-none">Shooting percentages are switched off in Settings.</p>') + '</div></div>');
    h.push('<div class="sx-cols">');
    h.push('<div>' + h2('Shooting') + shotBars(ctx, us) + dl([
      ['Field goals', ctx.on.fg ? pc(ratio(us.fgm, us.fga)) + '% <small>' + ma(us.fgm, us.fga) + '</small>' : 'N/A'],
      ['Effective FG%', efgIf(ctx, us), '3s count 1.5×'], ['True shooting %', tsIf(ctx, us), 'includes free throws'],
      ['3-point attempt rate', pcs(ratio(us.tpa, us.fga)), 'share of shots that are 3s'], ['Free throw rate', f1(ratio(us.fta, us.fga) * 100), 'FTA per 100 shots'],
      ['3-pointers made / game', per(us.tpm, n)], ['Free throws made / game', per(us.ftm, n)]
    ]) + h2('Where the points come from') + mix(us) + '</div>');
    h.push('<div>' + h2('Possessions', 'estimated') + dl([
      ['Possessions / game', per(T.poss, n)], ['Points per 100 possessions', f1(ppp * 100), 'offense'],
      ['Allowed per 100 possessions', f1(oppp * 100), 'defense'], ['Net per 100', sgn1((ppp - oppp) * 100)],
      ['Turnovers / game', per(us.to, n)], ['Turnovers per 100 possessions', f1(ratio(us.to, T.poss) * 100)],
      ['Assists / game', per(us.ast, n)], ['Assisted baskets', pcs(ratio(us.ast, us.fgm)), 'share of made field goals'],
      ['Assist-to-turnover', f1(ratio(us.ast, us.to))], ['Offensive rebounds / game', per(us.oreb, n)],
      ['Defensive rebounds / game', per(us.dreb, n)], ['Steals / game', per(us.stl, n)], ['Blocks / game', per(us.blk, n)],
      ['Charges taken', String(us.chg || 0)], ['Defensive fast break stops / game', per(us.dfs || 0, n)],
      ['Grenades', ma(us.gm || 0, us.ga || 0), 'made-tried · makes count as field goals, misses count for nothing'], ['Clutch shots made', String(us.cs || 0), 'last 30 seconds, within 8']
    ]) + '</div>');
    h.push('</div><div class="sx-cols">');
    h.push('<div>' + h2('Game situations', 'record') + dl([
      ['Close games', rec(T.close), 'decided by 5 or fewer'], ['Won by 15+', String(T.blowW)], ['Lost by 15+', String(T.blowL)],
      ['Overtime', T.ot.w + T.ot.l + T.ot.t ? rec(T.ot) : '—'],
      ['Leading at half', rec(T.leadHalf)], ['Trailing at half', rec(T.trailHalf)], ['Tied at half', rec(T.tiedHalf)],
      ['Scored first', rec(T.first)], [esc(ctx.oppWord) + ' scored first', rec(T.oppFirst)],
      ['Lead changes / game', per(T.lc, n)], ['Times tied / game', per(T.ties, n)]
    ]) + '</div>');
    h.push('<div>' + h2('Fouls and free throws') + dl([
      ['Fouls / game', per(us.pf, n)], ['Fouls drawn / game', per(th.pf, n), esc(ctx.oppWord) + ' fouls'],
      ['Free throw attempts / game', per(us.fta, n)], [esc(ctx.oppWord) + ' free throws made / game', per(th.ftm, n)],
      [esc(ctx.oppWord) + ' 3-pointers / game', per(th.tpm, n)],
      ['Player technicals', String(us.tf || 0)], ['Flagrant fouls', String(us.ff || 0)], ['Coach and bench technicals', String(T.staff.hc + T.staff.ac + T.staff.bench + T.staff.team)],
      ['Timeouts used / game', per(T.toUsed, n)]
    ]) + '</div></div>');

    h.push(h2('Opponents'));
    h.push('<table class="sx-t"><thead><tr><th class="l">Opponent</th><th>GP</th><th>W–L</th><th>PF</th><th>PA</th><th>Margin</th><th class="l">Results</th></tr></thead><tbody>' +
      S.opponents.map(function (o) {
        var gp = o.games.length, one = link(ctx, '#scout/' + encodeURIComponent(o.name));
        var ol = ctx.oppLogo ? ctx.oppLogo(o.name) : '';
        return '<tr' + one + '><td class="l nm">' + (ol ? '<img class="sx-ob" src="' + ol + '" alt="">' : '') + esc(o.name) + '</td><td>' + gp + '</td><td>' + rec(o.rec) + '</td><td>' + o.pf + '</td><td>' + o.pa +
          '</td><td class="' + (o.pf >= o.pa ? 'pos' : 'neg') + '">' + sgn(o.pf - o.pa) + '</td><td class="l dim">' +
          o.games.map(function (d) { return result(d) + ' (' + shortDate(d.g.date) + ')'; }).join(', ') + '</td></tr>';
      }).join('') + '</tbody></table>');

    h.push(h2('Team highs', 'single game'));
    h.push(teamHighs(S, ctx));
    return sheet(ctx, 'Team', '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }

  // ---------- Overview: the simple page Stats opens on ----------
  // Record and scoring, the top three in points, rebounds and assists, the last few results, and one
  // short table of every player. The other tabs have the rest.
  function overviewSheet(S, ctx) {
    var T = S.team, n = T.n, h = [];
    if (!n) return sheet(ctx, 'Overview', '', '<p class="sx-none">No finished games' + (ctx.filter !== 'All games' ? ' match this filter' : '') + ' yet.</p>');
    h.push(kpis([
      [rec(T.rec), 'Record', 'big'], [rec(T.last5), 'Last ' + Math.min(5, n)], [T.streak || '—', 'Streak'],
      [per(T.pf, n), 'Points / game'], [per(T.pa, n), 'Allowed / game'],
      [sgn1((T.pf - T.pa) / n), 'Margin / game', (T.pf >= T.pa ? 'pos' : 'neg')],
      [T.gsN ? C.fmtGs(T.gsSum / T.gsN) : '—', 'Avg Game Score', 'gs', 'per player per game']
    ]));
    var rows = rosterRows(S, ctx).filter(function (r) { return r.s.gp; });
    function top3(fn) { return rows.slice().sort(function (a, b) { return fn(b.s) - fn(a.s); }).filter(function (r) { return fn(r.s) > 0; }).slice(0, 3); }
    function card(lab, unit, fn, isGs) {
      var list = top3(fn);
      return '<div class="sx-ldr ov' + (isGs ? ' gs' : '') + '"><h3>' + lab + ' <small>' + unit + '</small></h3>' + (list.length ? '<ol>' + list.map(function (r) {
        return '<li' + link(ctx, '#player/' + r.p.id) + '>' + pTag(ctx, r.p) + '<b>' + (isGs ? gsChip(fn(r.s)) : f1(fn(r.s))) + '</b></li>';
      }).join('') + '</ol>' : '<p class="sx-none">—</p>') + '</div>';
    }
    h.push(h2('Leaders', 'per game') + '<div class="sx-ldrs ov">' +
      card('Game Score', 'avg', avgGs, true) +
      card('Points', 'PPG', function (s) { return s.line.pts / s.gp; }) +
      card('Rebounds', 'RPG', function (s) { return reb(s.line) / s.gp; }) +
      card('Assists', 'APG', function (s) { return s.line.ast / s.gp; }) + '</div>');
    var bestG = T.gsBest.slice(0, 5);
    if (bestG.length) h.push(h2('Best games', 'highest Game Scores') + '<table class="sx-t ov-games"><tbody>' + bestG.map(function (b) {
      var p = ctx.find(b.id) || { num: '?' }, l = b.line;
      return '<tr' + link(ctx, '#report/' + b.d.g.id) + '><td class="l">' + gsChip(b.gs, b.raw) + '</td><td class="l nm">' + pTag(ctx, p) + '</td><td class="l dim">' + esc(vs(b.d.g)) + ', ' + shortDate(b.d.g.date) +
        '</td><td class="dim">' + l.pts + ' pts · ' + reb(l) + ' reb · ' + l.ast + ' ast</td></tr>';
    }).join('') + '</tbody></table>');
    var recent = S.details.slice(-5).reverse();
    h.push(h2('Recent games', n > 5 ? 'last 5 · all of them under Game log' : '') + '<table class="sx-t ov-games"><tbody>' + recent.map(function (d) {
      var w = d.margin > 0 ? 'W' : d.margin < 0 ? 'L' : 'T';
      return '<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l ov-wl ' + (w === 'W' ? 'pos' : 'neg') + '">' + w + '</td><td class="l nm">' + esc(vs(d.g)) +
        (d.g.type === 'scrimmage' ? ' <small>(S)</small>' : '') + '</td><td class="b">' + d.c.score.us + '–' + d.c.score.them + '</td><td class="dim">' + shortDate(d.g.date) + '</td></tr>';
    }).join('') + '</tbody></table>');
    var byGs = rows.slice().sort(function (a, b) { return avgGs(b.s) - avgGs(a.s); });
    h.push(h2('Players', 'per game · best Game Score first · tap a player for their page') + '<table class="sx-t ov-pl"><thead><tr><th class="l">Player</th><th>Games</th><th class="l b" title="Average Game Score">Game Score</th><th>PTS</th><th>REB</th><th>AST</th></tr></thead><tbody>' +
      byGs.map(function (r) {
        var s = r.s;
        return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td><td>' + s.gp + '</td><td class="l">' + gsChip(avgGs(s), s.rawSum / s.gp, true) + '</td><td class="b">' + per(s.line.pts, s.gp) + '</td><td>' +
          per(reb(s.line), s.gp) + '</td><td>' + per(s.line.ast, s.gp) + '</td></tr>';
      }).join('') + '</tbody></table>');
    h.push(h2('Game Score scale', 'how every player’s games rated') + gsScale(T.gsDist, T.gsN) + '<p class="sx-foot">' + gsNote(S, ctx) + '</p>');
    return sheet(ctx, 'Overview', '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }

  // Games that share a high: "vs Riverdale, Dec 2", "vs Riverdale, Dec 2 · @ Trinity, Dec 6", or "4 games" past 3.
  function tiedGames(gs) {
    if (gs.length > 3) return gs.length + ' games (tied)';
    return gs.map(function (g) { return esc(vs(g)) + ', ' + shortDate(g.date); }).join(' · ');
  }
  function teamHighs(S, ctx) {
    var D = S.details;
    // The best value and every game that reached it (a tie lists them all).
    function best(fn, low, min) {
      var b = null;
      D.forEach(function (d) {
        var v = fn(d); if (v === null || (min && !min(d))) return;
        if (!b || (low ? v < b.v : v > b.v)) b = { v: v, ds: [d] };
        else if (v === b.v) b.ds.push(d);
      });
      return b;
    }
    function row(lab, b, fmt) {
      return [lab, b ? (fmt ? fmt(b.v) : b.v) + ' <small>' + tiedGames(b.ds.map(function (d) { return d.g; })) + '</small>' : '—'];
    }
    var u = function (d) { return d.c.team.us; };
    return dl([
      row('Most points', best(function (d) { return d.c.score.us; })),
      row('Fewest allowed', best(function (d) { return d.c.score.them; }, true)),
      row('Biggest win', best(function (d) { return d.margin > 0 ? d.margin : null; }), function (v) { return 'by ' + v; }),
      row('Most 3-pointers', best(function (d) { return u(d).tpm; })),
      row('Most assists', best(function (d) { return u(d).ast; })),
      row('Most rebounds', best(function (d) { return reb(u(d)); })),
      row('Most steals', best(function (d) { return u(d).stl; })),
      row('Fewest turnovers', best(function (d) { return u(d).to; }, true)),
      row('Best FG%', ctx.on.fg ? best(function (d) { return ratio(u(d).fgm, u(d).fga); }, false, function (d) { return u(d).fga >= 20; }) : null,
        function (v) { return pc(v) + '%'; }),
      row('Biggest lead', best(function (d) { return d.flow.biggestLead.us || null; })),
      row('Best run', best(function (d) { return d.flow.bestRun.us || null; }), function (v) { return v + '–0'; })
    ], 'two');
  }

  // ---------- Players table (per game / totals / shooting / advanced) ----------
  var VIEWS = {
    pergame: 'Per game', totals: 'Totals', shooting: 'Shooting', advanced: 'Advanced', ratings: 'Impact'
  };
  // On/off needs a fair amount of play to mean anything: ONOFF_MIN possessions on the court (and off it).
  var ONOFF_MIN = 40;
  function onOff(s) {
    if (s.onPoss < ONOFF_MIN) return { on: null, off: null };
    var on = (s.onFor - s.onAgainst) / s.onPoss * 100, op = s.tPoss - s.onPoss;
    var off = op >= ONOFF_MIN ? ((s.tFor - s.onFor) - (s.tAgainst - s.onAgainst)) / op * 100 : null;
    return { on: on, off: off };
  }
  function usage(s) { var t = s.team; return ratio(s.line.fga + 0.44 * s.line.fta + s.line.to, t.fga + 0.44 * t.fta + t.to); }

  // ---------- Impact: efficiency, PER and player ratings ----------
  // Efficiency (the NBA's EFF): points + rebounds + assists + steals + blocks − missed shots − missed free throws − turnovers.
  function eff(l) { return l.pts + reb(l) + l.ast + l.stl + l.blk - (l.fga - l.fgm) - (l.fta - l.ftm) - l.to; }
  /*
   * For every player who played: EFF, PER, per-full-game numbers, extra rates and ratings.
   * PER here has no minutes: efficiency per period played, scaled so the team's average is 15.
   * Ratings (40–99) are against teammates (the team's best in each area sets the top of the scale) and
   * are pulled down a little for players with only a game or two. OVR leans on each player's best areas.
   */
  function adv(S, ctx) {
    if (S._adv) return S._adv;
    var rows = rosterRows(S, ctx).filter(function (r) { return r.s.gp; }), out = {}, effSum = 0, perSum = 0;
    var T = S.team.us, teamTs = ts(T) || 0.45, teamPps = ratio(T.pts - T.ftm - (T.awd || 0), T.fga) || 0.9;
    rows.forEach(function (r) { effSum += eff(r.s.line); perSum += r.s.periods; });
    var teamRate = perSum ? effSum / perSum : 0;
    rows.forEach(function (r) {
      var s = r.s, l = s.line, gp = s.gp, sure = gp / (gp + 1.5), n = l.fga + 0.44 * l.fta, x = { s: s };
      x.eff = eff(l) / gp;
      x.per = s.periods && teamRate > 0 ? eff(l) / s.periods / teamRate * 15 : null;
      var full = ctx.fullGame || 4;
      x.full = s.periods ? { pts: l.pts / s.periods * full, reb: reb(l) / s.periods * full, ast: l.ast / s.periods * full } : null;
      x.created = (l.pts + 2 * l.ast) / gp;
      x.astRate = ratio(l.ast, s.team.fgm - l.fgm);
      x.tov = ratio(l.to, l.fga + 0.44 * l.fta + l.to);
      x.hustle = (l.oreb + l.stl + l.blk + (l.chg || 0)) / gp;
      // Raw numbers behind each rating.
      var shot = ctx.on.fg && ctx.on.ft ? ((ts(l) || 0) * n + teamTs * 12) / (n + 12) - teamTs
        : ((ratio(l.pts - l.ftm - (l.awd || 0), l.fga) || 0) * l.fga + teamPps * 12) / (l.fga + 12) - teamPps;
      x.raw = { sco: l.pts / gp * sure, sht: shot, pla: (l.ast / gp) * (0.8 + 0.2 * Math.min(3, l.ast / Math.max(1, l.to)) / 3) * sure,
        reb: (1.3 * l.oreb + l.dreb) / gp * sure, def: (l.stl + l.blk + 1.5 * (l.chg || 0)) / gp * sure };
      out[r.p.id] = x;
    });
    var max = { sco: 0, pla: 0, reb: 0, def: 0 }, ids = Object.keys(out);
    ids.forEach(function (id) { Object.keys(max).forEach(function (k) { max[k] = Math.max(max[k], out[id].raw[k]); }); });
    function scale(v, m) { return m > 0 ? Math.round(40 + 59 * Math.pow(Math.max(0, Math.min(1, v / m)), 0.75)) : 40; }
    var spread = ctx.on.fg && ctx.on.ft ? 0.12 : 0.25;
    ids.forEach(function (id) {
      var x = out[id], rw = x.raw;
      x.rt = { sco: scale(rw.sco, max.sco), sht: Math.round(40 + 59 * Math.max(0, Math.min(1, (rw.sht + spread) / (2 * spread)))),
        pla: scale(rw.pla, max.pla), reb: scale(rw.reb, max.reb), def: scale(rw.def, max.def) };
      // A shooter with hardly any shots shouldn't rate high on shooting alone.
      var vol = Math.min(1, (x.s.line.fga + 0.44 * x.s.line.fta) / (8 * x.s.gp));
      x.rt.sht = Math.round(40 + (x.rt.sht - 40) * (0.5 + 0.5 * vol));
      var v = [x.rt.sco, x.rt.sht, x.rt.pla, x.rt.reb, x.rt.def].sort(function (a, b) { return b - a; });
      x.ovr = Math.min(99, Math.round(0.36 * v[0] + 0.26 * v[1] + 0.18 * v[2] + 0.12 * v[3] + 0.08 * v[4]));
    });
    S._adv = out;
    return out;
  }
  var RT = [['sco', 'Scoring'], ['sht', 'Shooting'], ['pla', 'Playmaking'], ['reb', 'Rebounding'], ['def', 'Defense']];
  // The player ratings: OVR and five ratings (Settings can turn them off).
  function ratingCard(S, ctx, id) {
    if (!ctx.ratings) return '';
    var x = adv(S, ctx)[id];
    if (!x) return '';
    return '<div class="sx-rcard"><div class="ovr"><b>' + x.ovr + '</b><span>OVR</span></div><div class="attrs">' + RT.map(function (k) {
      var v = x.rt[k[0]];
      return '<div class="at"><span>' + k[1] + '</span><span class="sx-bar r' + (v >= 85 ? ' hi' : v >= 70 ? ' md' : '') + '"><i style="width:' + ((v - 40) / 59 * 100).toFixed(1) + '%"></i></span><b>' + v + '</b></div>';
    }).join('') + '</div></div>';
  }
  function playerCols(view, ctx) {
    function c(k, lab, v, fmt, cls, title) { return { k: k, lab: lab, v: v, fmt: fmt || function (x) { return x === null ? '—' : String(x); }, cls: cls, title: title }; }
    // Sorts by the value, shows something else (e.g. made-attempted, sorted by makes).
    function show(col, fn) { col.show = fn; return col; }
    function avgc(k, lab, fn, cls) { return c(k, lab, function (s) { return s.gp ? fn(s.line) / s.gp : null; }, f1, cls); }
    function totc(k, lab, fn, cls, title) { return c(k, lab, function (s) { return fn(s.line); }, null, cls, title); }
    var gsc = c('gsc', 'GAME SCORE', avgGs, function (x) { return x === null ? '—' : C.fmtGs(x); }, 'b gsc', 'Average Game Score (0–100)');
    function pct(k, lab, m, a, on) { return c(k, lab, function (s) { return on ? ratio(s.line[m], s.line[a]) : null; }, function (x) { return on ? pc(x) : 'N/A'; }); }
    var gp = c('gp', 'GP', function (s) { return s.gp; }), gs = c('gs', 'GS', function (s) { return s.gs; });
    if (view === 'totals') return [gp, gs, totc('pts', 'PTS', function (l) { return l.pts; }, 'b'),
      totc('fgm', 'FGM', function (l) { return l.fgm; }), totc('fga', 'FGA', function (l) { return l.fga; }),
      totc('tpm', '3PM', function (l) { return l.tpm; }), totc('tpa', '3PA', function (l) { return l.tpa; }),
      totc('ftm', 'FTM', function (l) { return l.ftm; }), totc('fta', 'FTA', function (l) { return l.fta; }),
      totc('oreb', 'OR', function (l) { return l.oreb; }), totc('dreb', 'DR', function (l) { return l.dreb; }), totc('reb', 'REB', reb),
      totc('ast', 'AST', function (l) { return l.ast; }), totc('stl', 'STL', function (l) { return l.stl; }), totc('blk', 'BLK', function (l) { return l.blk; }),
      totc('to', 'TO', function (l) { return l.to; }), totc('pf', 'PF', function (l) { return l.pf; }), totc('tf', 'TF', function (l) { return l.tf || 0; }),
      totc('chg', 'CHG', function (l) { return l.chg || 0; }),
      totc('dfs', 'DSTP', function (l) { return l.dfs || 0; }, '', 'Defensive fast break stops'),
      show(c('gm', 'GRN', function (s) { return s.line.gm || 0; }, null, '', 'Grenades made-tried (made ones count as field goals)'), function (s) { return ma(s.line.gm || 0, s.line.ga || 0); }),
      totc('cs', 'CLT', function (l) { return l.cs || 0; }, '', 'Clutch shots made'), totc('ff', 'FF', function (l) { return l.ff || 0; }, '', 'Flagrant fouls'),
      c('pm', '+/−', function (s) { return s.pmGp ? s.pm : null; }, sgn)];
    if (view === 'shooting') return [gp,
      show(c('fg', 'FG', function (s) { return s.line.fgm; }), function (s) { return ma(s.line.fgm, s.line.fga); }), pct('fgp', 'FG%', 'fgm', 'fga', ctx.on.fg),
      show(c('two', '2P', function (s) { return s.line.fgm - s.line.tpm; }), function (s) { return ma(s.line.fgm - s.line.tpm, s.line.fga - s.line.tpa); }), c('twop', '2P%', function (s) { return ctx.on.fg ? ratio(s.line.fgm - s.line.tpm, s.line.fga - s.line.tpa) : null; }, function (x) { return ctx.on.fg ? pc(x) : 'N/A'; }),
      show(c('three', '3P', function (s) { return s.line.tpm; }), function (s) { return ma(s.line.tpm, s.line.tpa); }), pct('tpp', '3P%', 'tpm', 'tpa', ctx.on.tp),
      show(c('ft', 'FT', function (s) { return s.line.ftm; }), function (s) { return ma(s.line.ftm, s.line.fta); }), pct('ftp', 'FT%', 'ftm', 'fta', ctx.on.ft),
      c('efg', 'eFG%', function (s) { return ctx.on.fg ? efg(s.line) : null; }, function (x) { return ctx.on.fg ? pc(x) : 'N/A'; }, 'b', 'Effective FG%: 3s count 1.5×'),
      c('ts', 'TS%', function (s) { return ctx.on.fg && ctx.on.ft ? ts(s.line) : null; }, function (x) { return ctx.on.fg && ctx.on.ft ? pc(x) : 'N/A'; }, '', 'True shooting %: includes free throws'),
      c('pps', 'PTS/FGA', function (s) { return ratio(2 * (s.line.fgm - s.line.tpm) + 3 * s.line.tpm, s.line.fga); }, function (x) { return x === null ? '—' : x.toFixed(2); }),
      c('tpr', '3PA%', function (s) { return ratio(s.line.tpa, s.line.fga); }, pc, '', 'Share of shots that are 3s'),
      c('ftr', 'FTr', function (s) { return ratio(s.line.fta, s.line.fga); }, function (x) { return x === null ? '—' : x.toFixed(2); }, '', 'Free throw attempts per shot')];
    if (view === 'ratings') {
      var A = ctx.adv || {};
      var ax = function (fn) { return function (s) { var x = A[s.id]; return x ? fn(x) : null; }; };
      var rcols = ctx.ratings ? [c('ovr', 'OVR', ax(function (x) { return x.ovr; }), null, 'b', 'Overall rating')].concat(RT.map(function (k) {
        return c(k[0], k[1].slice(0, 3).toUpperCase(), ax(function (x) { return x.rt[k[0]]; }), null, '', k[1] + ' rating');
      })) : [];
      return [gp].concat(rcols).concat([
        c('eff', 'EFF', ax(function (x) { return x.eff; }), f1, ctx.ratings ? '' : 'b', 'Efficiency per game'),
        c('per', 'PER', ax(function (x) { return x.per; }), f1, '', 'Efficiency per period played; team average 15'),
        c('crt', 'PTS+2A', ax(function (x) { return x.created; }), f1, '', 'Points created per game: points + 2 × assists'),
        c('p4', 'PTS/FULL', ax(function (x) { return x.full ? x.full.pts : null; }), f1, '', 'Points per full game played (every period)'),
        c('astr', 'AST%', ax(function (x) { return x.astRate; }), pc, '', 'Share of teammates’ baskets assisted'),
        c('tovr', 'TOV%', ax(function (x) { return x.tov; }), pc, '', 'Turnovers per 100 plays used'),
        c('hus', 'HUSTLE', ax(function (x) { return x.hustle; }), f1, '', 'Offensive rebounds + steals + blocks + charges per game'),
        c('clu', 'CLUTCH', function (s) { return s.clutch; }, null, '', 'Points in the last period or OT with the game within 5'),
        c('td', 'TD', function (s) { return s.td; }, null, '', 'Triple-doubles')]);
    }
    if (view === 'advanced') return [gp, gs, gsc,
      c('gsr', 'RAW', function (s) { return s.gp ? s.rawSum / s.gp : null; }, f1, '', 'Raw score per game (before the Game Score scale)'),
      c('gsh', 'GS HIGH', function (s) { var b = null; s.games.forEach(function (g) { if (b === null || g.gs > b) b = g.gs; }); return b; }, function (x) { return x === null ? '—' : C.fmtGs(x); }, '', 'Best Game Score'),
      c('share', '%PTS', function (s) { return ratio(s.line.pts, s.team.pts); }, pc, '', 'Share of team points in games played'),
      c('usg', 'USG%', function (s) { return usage(s); }, pc, '', 'Share of team possessions used (shots, FTs, turnovers)'),
      c('ato', 'AST/TO', function (s) { return ratio(s.line.ast, s.line.to); }, function (x) { return x === null ? '—' : x.toFixed(2); }),
      c('stocks', 'STL+BLK', function (s) { return s.gp ? (s.line.stl + s.line.blk) / s.gp : null; }, f1),
      c('dd', 'DD', function (s) { return s.dd; }, null, '', 'Double-doubles'),
      c('qp', 'QTRS', function (s) { return s.gp ? s.periods / s.gp : null; }, f1, '', 'Periods played per game'),
      c('pm', '+/−', function (s) { return s.pmGp ? s.pm : null; }, sgn),
      c('pmg', '+/− G', function (s) { return s.pmGp ? s.pm / s.pmGp : null; }, sgn1),
      c('onr', 'ON', function (s) { return onOff(s).on; }, sgn1, '', 'Team net points per 100 possessions with them on court'),
      c('offr', 'OFF', function (s) { return onOff(s).off; }, sgn1, '', '…and with them off court'),
      c('diff', 'ON−OFF', function (s) { var o = onOff(s); return o.on !== null && o.off !== null ? o.on - o.off : null; }, sgn1, 'b')];
    // Per game
    return [gp, gs, gsc, avgc('pts', 'PTS', function (l) { return l.pts; }, 'b'), avgc('reb', 'REB', reb),
      avgc('oreb', 'OR', function (l) { return l.oreb; }), avgc('dreb', 'DR', function (l) { return l.dreb; }),
      avgc('ast', 'AST', function (l) { return l.ast; }), avgc('stl', 'STL', function (l) { return l.stl; }), avgc('blk', 'BLK', function (l) { return l.blk; }),
      avgc('to', 'TO', function (l) { return l.to; }), avgc('pf', 'PF', function (l) { return l.pf; }),
      pct('fgp', 'FG%', 'fgm', 'fga', ctx.on.fg), pct('tpp', '3P%', 'tpm', 'tpa', ctx.on.tp), pct('ftp', 'FT%', 'ftm', 'fta', ctx.on.ft),
      c('chg', 'CHG', function (s) { return s.line.chg || 0; }),
      avgc('dfs', 'DSTP', function (l) { return l.dfs || 0; }),
      c('pm', '+/−', function (s) { return s.pmGp ? s.pm / s.pmGp : null; }, sgn1)];
  }

  function playersSheet(S, ctx, view) {
    view = VIEWS[view] ? view : 'pergame';
    rosterRows(S, ctx).forEach(function (r) { r.s.id = r.p.id; });
    if (view === 'ratings') ctx.adv = adv(S, ctx);
    // Default order: most games played first (ties keep jersey order).
    var cols = playerCols(view, ctx), rows = rosterRows(S, ctx), sort = ctx.sort || { k: 'gp', dir: 'desc' };
    var sc = null;
    cols.forEach(function (c) { if (c.k === sort.k) sc = c; });
    if (sc) rows.sort(function (a, b) {
      var x = a.s.gp ? sc.v(a.s) : null, y = b.s.gp ? sc.v(b.s) : null;
      if (x === null && y === null) return 0; if (x === null) return 1; if (y === null) return -1;
      return sort.dir === 'asc' ? x - y : y - x;
    });
    var h = [], played = rosterRows(S, ctx).filter(function (r) { return r.s.gp; }).map(function (r) {
      return { s: r.s, p: r.p, label: pTag(ctx, r.p) };
    });
    if (played.length) {
      if (view === 'pergame' || view === 'totals') {
        var tot = view === 'totals', d = function (fn) { return function (s) { return tot ? fn(s.line) : fn(s.line) / s.gp; }; };
        played.sort(function (a, b) { return b.s.line.pts / (tot ? 1 : b.s.gp) - a.s.line.pts / (tot ? 1 : a.s.gp); });
        h.push(h2(tot ? 'Season totals' : 'Production', tot ? 'points, rebounds, assists, steals + blocks' : 'per game') + multiples(played, [
          { lab: 'Points', v: d(function (l) { return l.pts; }) }, { lab: 'Rebounds', v: d(reb), cls: 'c' },
          { lab: 'Assists', v: d(function (l) { return l.ast; }), cls: 'd' }, { lab: 'Steals + blocks', v: d(function (l) { return l.stl + l.blk; }), cls: 'e' }]));
      } else if (view === 'shooting') {
        var chart = scatter(S, ctx);
        if (chart) h.push(h2('Volume and efficiency') + chart);
      } else {
        // Each bar says how many possessions it rests on; players under ONOFF_MIN are listed below instead.
        // Left out: too little play on the court, or (for players who hardly sit) too little off it to compare with.
        var oo = [], few = [], always = [];
        played.forEach(function (r) {
          var o = onOff(r.s), n = Math.round(r.s.onPoss || 0), off = Math.round((r.s.tPoss || 0) - (r.s.onPoss || 0));
          if (o.on !== null && o.off !== null) oo.push({ label: r.label, v: o.on - o.off, note: n + ' poss' });
          else if (o.on !== null) always.push({ label: r.label, n: off });
          else if (r.s.onPoss > 0 || r.s.gp) few.push({ label: r.label, n: n });
        });
        function names(list) { return list.sort(function (a, b) { return b.n - a.n; }).map(function (x) { return x.label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() + ' (' + x.n + ')'; }).join(', '); }
        oo.sort(function (a, b) { return b.v - a.v; });
        if (oo.length || few.length) h.push(h2('On/off court', 'team net per 100 possessions with them on, minus with them off') + (oo.length ? divBars(oo, sgn1) : '') +
          (few.length ? '<p class="sx-foot">Not shown yet, under ' + ONOFF_MIN + ' possessions on the court: ' + names(few) + '.</p>' : '') +
          (always.length ? '<p class="sx-foot">Hardly ever off the court, so nothing to compare with yet (under ' + ONOFF_MIN + ' possessions off it): ' + names(always) + '.</p>' : ''));
      }
    }
    if (h.length) h.push(h2('Every player', 'tap a column to sort'));
    h.push('<table class="sx-t sx-players"><thead><tr><th class="l">Player</th>');
    cols.forEach(function (c) {
      var on = sc === c;
      h.push('<th' + (c.cls ? ' class="' + c.cls + '"' : '') + (c.title ? ' title="' + esc(c.title) + '"' : '') + '>' +
        (ctx.link ? '<button data-a="statSort" data-x="' + c.k + '">' + c.lab + (on ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '') + '</button>' : c.lab) + '</th>');
    });
    h.push('</tr></thead><tbody>');
    rows.forEach(function (r) {
      h.push('<tr' + link(ctx, '#player/' + r.p.id) + (r.s.gp ? '' : ' class="dim"') + '><td class="l nm">' + pTag(ctx, r.p) + '</td>');
      cols.forEach(function (c) {
        var v = r.s.gp ? c.v(r.s) : null;
        h.push('<td' + (c.cls ? ' class="' + c.cls + '"' : '') + '>' + (r.s.gp || c.k === 'gp' ? (c.show && r.s.gp ? c.show(r.s) : c.fmt(c.k === 'gp' ? r.s.gp : v)) : '—') + '</td>');
      });
      h.push('</tr>');
    });
    // Team row: the same columns over the team's line.
    var T = S.team, tl = { gp: T.n, gs: T.n * 5, line: T.us, team: T.us, pm: T.pf - T.pa, pmGp: T.n, games: [], dd: '', periods: 0,
      onPoss: 0, tPoss: 0 };
    h.push('<tr class="tot"><td class="l">Team</td>');
    cols.forEach(function (c) {
      var skip = view === 'ratings' ? c.k !== 'gp' : { gs: 1, gsc: 1, gsr: 1, gsh: 1, share: 1, usg: 1, dd: 1, qp: 1, onr: 1, offr: 1, diff: 1 }[c.k];
      h.push('<td>' + (skip || !T.n ? '' : c.show ? c.show(tl) : c.fmt(c.v(tl))) + '</td>');
    });
    h.push('</tr></tbody></table>');
    var notes = {
      pergame: 'Averages per game played. GAME SCORE = average Game Score (0–100). DSTP = defensive fast break stops. +/− is per game, from games that recorded substitutions.',
      totals: 'Season totals. TF = technical fouls and FF = flagrant fouls (both included in PF). CHG = charges taken. DSTP = defensive fast break stops. GRN = grenades made-attempted (also in FG). CLT = clutch shots made.',
      shooting: 'eFG% counts 3s as 1.5 makes. TS% adds free throws (0.44 × FTA). PTS/FGA = points per field goal attempt (free throws left out). 3PA% = share of shots that are 3s. FTr = free throw attempts per field goal attempt.',
      ratings: 'Ratings run 40–99 against teammates (the team’s best in each area sets the top of the scale) and are pulled down a little after only a game or two; OVR leans on each player’s best areas. EFF = points + rebounds + assists + steals + blocks − missed shots − missed free throws − turnovers, per game. PER = efficiency per period played, scaled so the team average is 15 (there’s no clock, so periods stand in for minutes). PTS+2A = points created. PTS/FULL = points per full game played. AST% = share of teammates’ baskets assisted. TOV% = turnovers per 100 plays used. HUSTLE = offensive rebounds + steals + blocks + charges per game. CLUTCH = points in the last period or overtime with the game within 5.',
      advanced: 'GAME SCORE = average Game Score (0–100). RAW = raw score per game. GS HIGH = best single game. %PTS = share of team points in games played. USG% = share of team possessions they used. QTRS = periods played per game. ON / OFF = team net points per 100 possessions with them on / off the court (shown from ' + ONOFF_MIN + ' possessions; possessions are estimated). DD = double-doubles.'
    };
    h.push('<p class="sx-foot">' + notes[view] + '</p>');
    return sheet(ctx, 'Players · ' + VIEWS[view], '<b>' + T.n + '</b> game' + (T.n === 1 ? '' : 's'), h.join(''), 'wide');
  }

  // ---------- Leaders ----------
  function leaderCats(ctx) {
    function avg(fn) { return function (s) { return s.gp ? fn(s.line) / s.gp : null; }; }
    function pq(m, a, on, min) {
      return function (s) { var att = typeof a === 'function' ? a(s.line) : s.line[a]; return on && att >= Math.max(min || 5, s.gp) ? (typeof m === 'function' ? m(s.line) : s.line[m]) / att : null; };
    }
    return [
      { lab: 'Game Score', unit: 'average', v: avgGs, fmt: C.fmtGs, gs: true },
      { lab: 'Points', unit: 'per game', v: avg(function (l) { return l.pts; }), fmt: f1 },
      { lab: 'Rebounds', unit: 'per game', v: avg(reb), fmt: f1 },
      { lab: 'Assists', unit: 'per game', v: avg(function (l) { return l.ast; }), fmt: f1 },
      { lab: 'Steals', unit: 'per game', v: avg(function (l) { return l.stl; }), fmt: f1 },
      { lab: 'Blocks', unit: 'per game', v: avg(function (l) { return l.blk; }), fmt: f1 },
      { lab: 'Offensive rebounds', unit: 'per game', v: avg(function (l) { return l.oreb; }), fmt: f1 },
      { lab: 'Field goal %', unit: '5+ attempts', v: pq('fgm', 'fga', ctx.on.fg), fmt: pc },
      { lab: '3-point %', unit: '5+ attempts', v: pq('tpm', 'tpa', ctx.on.tp), fmt: pc },
      { lab: 'Free throw %', unit: '5+ attempts', v: pq('ftm', 'fta', ctx.on.ft), fmt: pc },
      { lab: 'True shooting %', unit: '10+ shots', v: function (s) { return ctx.on.fg && ctx.on.ft && s.line.fga >= 10 ? ts(s.line) : null; }, fmt: pc },
      { lab: '3-pointers made', unit: 'total', v: function (s) { return s.line.tpm; }, fmt: String },
      { lab: 'Free throws made', unit: 'total', v: function (s) { return s.line.ftm; }, fmt: String },
      { lab: 'Defensive fast break stops', unit: 'per game', v: avg(function (l) { return l.dfs || 0; }), fmt: f1 },
      { lab: 'Clutch shots', unit: 'total', v: function (s) { return s.line.cs || 0; }, fmt: String },
      { lab: 'Grenades made', unit: 'total', v: function (s) { return s.line.gm || 0; }, fmt: String },
      { lab: 'Assist-to-turnover', unit: '5+ assists', v: function (s) { return s.line.ast >= 5 ? ratio(s.line.ast, s.line.to || 1) : null; }, fmt: function (x) { return x.toFixed(2); } },
      { lab: 'Steals + blocks', unit: 'per game', v: avg(function (l) { return l.stl + l.blk; }), fmt: f1 },
      { lab: 'Charges taken', unit: 'total', v: function (s) { return s.line.chg || 0; }, fmt: String },
      { lab: 'Plus/minus', unit: 'total', v: function (s) { return s.pmGp ? s.pm : null; }, fmt: sgn, any: true },
      { lab: 'Double-doubles', unit: 'total', v: function (s) { return s.dd; }, fmt: String },
      { lab: 'Efficiency (EFF)', unit: 'per game', v: function (s) { var x = ctx.adv[s.id]; return x ? x.eff : null; }, fmt: f1 },
      { lab: 'PER', unit: '2+ games', v: function (s) { var x = ctx.adv[s.id]; return x && s.gp >= 2 ? x.per : null; }, fmt: f1 },
      { lab: 'Points created', unit: 'per game', v: function (s) { var x = ctx.adv[s.id]; return x ? x.created : null; }, fmt: f1 },
      { lab: 'Clutch points', unit: 'total', v: function (s) { return s.clutch; }, fmt: String },
      { lab: 'Hustle plays', unit: 'per game', v: function (s) { var x = ctx.adv[s.id]; return x ? x.hustle : null; }, fmt: f1 }
    ].concat(ctx.ratings ? [{ lab: 'Overall rating', unit: 'OVR', v: function (s) { var x = ctx.adv[s.id]; return x ? x.ovr : null; }, fmt: String }] : []);
  }
  function ranked(S, ctx, cat) {
    var rows = [];
    ctx.adv = adv(S, ctx);
    rosterRows(S, ctx).forEach(function (r) {
      if (!r.s.gp) return;
      var v = cat.v(r.s);
      if (v !== null && v !== undefined && !isNaN(v) && (cat.any || v > 0)) rows.push({ p: r.p, s: r.s, v: v });
    });
    return rows.sort(function (a, b) { return b.v - a.v; });
  }
  function leadersSheet(S, ctx) {
    if (!S.team.n) return sheet(ctx, 'Leaders', '', '<p class="sx-none">No finished games yet.</p>');
    var h = ['<div class="sx-ldrs">'];
    leaderCats(ctx).forEach(function (cat) {
      var rows = ranked(S, ctx, cat).slice(0, 5);
      var top = rows.length ? Math.abs(rows[0].v) || 1 : 1;
      h.push('<div class="sx-ldr' + (cat.gs ? ' gs' : '') + '"><h3>' + cat.lab + ' <small>' + cat.unit + '</small></h3>' + (rows.length ? '<ol>' + rows.map(function (x) {
        return '<li' + link(ctx, '#player/' + x.p.id) + '>' + pTag(ctx, x.p) + '<b>' + (cat.gs ? gsChip(x.v) : cat.fmt(x.v)) + '</b><i class="lbar" style="width:' + Math.max(0, x.v / top * 100).toFixed(1) + '%"></i></li>';
      }).join('') + '</ol>' : '<p class="sx-none">—</p>') + '</div>');
    });
    h.push('</div>');
    h.push(h2('Single-game highs'));
    var cats = [['Points', function (l) { return l.pts; }], ['Rebounds', reb], ['Assists', function (l) { return l.ast; }],
      ['Steals', function (l) { return l.stl; }], ['Blocks', function (l) { return l.blk; }], ['3-pointers', function (l) { return l.tpm; }],
      ['Free throws made', function (l) { return l.ftm; }], ['Charges', function (l) { return l.chg || 0; }],
      ['Defensive fast break stops', function (l) { return l.dfs || 0; }]];
    cats.unshift(['Game Score', function (l, g) { return g.gs; }]);
    h.push('<table class="sx-t"><thead><tr><th class="l">Category</th><th>High</th><th class="l">Player</th><th class="l">Game</th></tr></thead><tbody>');
    function tieCount(all) {
      var ids = {}; all.forEach(function (x) { ids[x.p.id || x.p.num] = 1; });
      var np = Object.keys(ids).length;
      return np === all.length ? np + ' players' : all.length + ' times · ' + np + ' player' + (np === 1 ? '' : 's');
    }
    // Ties: everyone who reached the high is listed (each with the game), not just whoever came first.
    cats.forEach(function (cat) {
      var best = null;
      rosterRows(S, ctx).forEach(function (r) {
        r.s.games.forEach(function (g) {
          var v = cat[1](g.line, g);
          if (!(v > 0)) return;
          if (!best || v > best.v) best = { v: v, all: [{ p: r.p, g: g }] };
          else if (v === best.v) best.all.push({ p: r.p, g: g });
        });
      });
      var one = best && best.all.length === 1, first = best && best.all[0], MAXT = 4;
      var who = !best ? '' : best.all.slice(0, MAXT).map(function (x) {
        return '<span class="tie">' + pTag(ctx, x.p) + (one ? '' : ' <small class="dim">' + esc(vs(x.g.d.g)) + ', ' + shortDate(x.g.d.g.date) + '</small>') + '</span>';
      }).join('') + (best.all.length > MAXT ? '<span class="tie dim">+' + (best.all.length - MAXT) + ' more</span>' : '');
      h.push('<tr' + (one ? link(ctx, '#report/' + first.g.d.g.id) : '') + '><td class="l">' + cat[0] + (best && !one ? ' <small class="dim">tied</small>' : '') + '</td><td class="b">' +
        (best ? (cat[0] === 'Game Score' ? gsChip(best.v, first.g.raw) : best.v) : '—') + '</td><td class="l nm">' + who + '</td><td class="l dim">' +
        (one ? esc(vs(first.g.d.g)) + ', ' + shortDate(first.g.d.g.date) : best ? tieCount(best.all) : '') + '</td></tr>');
    });
    h.push('</tbody></table>');
    h.push('<p class="sx-foot">Top 5 in each category. Percentages need at least one attempt per game played (and 5 in all). ' + gsNote(S, ctx) + '</p>');
    return sheet(ctx, 'Leaders', '<b>' + S.team.n + '</b> games', h.join(''));
  }

  // ---------- Lineups ----------
  function unitCell(ctx, ids) {
    ids = ids.slice().sort(function (x, y) { var p = ctx.find(x) || {}, q = ctx.find(y) || {}, n = parseInt(p.num, 10), m = parseInt(q.num, 10); return (isNaN(n) ? 999 : n) - (isNaN(m) ? 999 : m); });
    return '<span class="sx-unit">' + ids.map(function (id) { var p = ctx.find(id) || { num: '?' }; return '<span title="' + esc(ctx.name(p)) + '">' + esc(ctx.jersey(p)) + '</span>'; }).join('') + '</span>' +
      '<small class="sx-unames">' + ids.map(function (id) { return esc(ctx.name(ctx.find(id) || {})); }).join(', ') + '</small>';
  }
  function unitRows(ctx, units, min) {
    return units.map(function (u) {
      var thin = u.poss < min, net = ratio(u.pf - u.pa, u.poss);
      return '<tr' + (thin ? ' class="dim"' : '') + '><td class="l">' + unitCell(ctx, u.ids) + '</td><td>' + u.gp + '</td><td>' + Math.round(u.poss) +
        '</td><td>' + u.pf + '</td><td>' + u.pa + '</td><td class="b ' + (u.pf >= u.pa ? 'pos' : 'neg') + '">' + sgn(u.pf - u.pa) + '</td><td>' +
        f1(ratio(u.pf, u.poss) * 100) + '</td><td>' + (thin ? '—' : sgn1(net * 100)) + '</td></tr>';
    }).join('');
  }
  function unitHead() {
    return '<thead><tr><th class="l">Lineup</th><th>GP</th><th title="Our possessions, estimated">POSS</th><th>PF</th><th>PA</th><th>+/−</th>' +
      '<th title="Points scored per 100 possessions">OFF</th><th title="Net points per 100 possessions">NET</th></tr></thead>';
  }
  function lineupsSheet(S, ctx) {
    var tracked = S.details.filter(function (d) { return d.tracked; }).length;
    if (!tracked) return sheet(ctx, 'Lineups', '', '<p class="sx-none">Lineups come from substitutions, so they show for games that recorded subs.</p>');
    var units = S.units.slice().sort(function (a, b) { return b.poss - a.poss; }), h = [];
    var best = units.filter(function (u) { return u.poss >= 10; }).sort(function (a, b) { return (b.pf - b.pa) / b.poss - (a.pf - a.pa) / a.poss; });
    if (best.length) {
      h.push(kpis([
        [sgn1((best[0].pf - best[0].pa) / best[0].poss * 100), 'Best unit, net / 100', 'pos'],
        [String(units.length), 'Five-player units used'], [Math.round(units[0].poss) + '', 'Most-used unit, possessions']
      ]));
    }
    if (best.length > 1) h.push(h2('Net per 100 possessions', 'units with 10+ possessions') + divBars(best.slice(0, 10).map(function (u) {
      return { label: unitCell(ctx, u.ids).replace(/<small[\s\S]*$/, ''), v: (u.pf - u.pa) / u.poss * 100 };
    }), sgn1));
    h.push(h2('Five-player units', 'most used first'));
    h.push('<table class="sx-t">' + unitHead() + '<tbody>' + unitRows(ctx, units.slice(0, 20), 10) + '</tbody></table>');
    if (S.starts.length) {
      h.push(h2('Starting lineups'));
      h.push('<table class="sx-t"><thead><tr><th class="l">Starters</th><th>GS</th><th>W–L</th><th>PF</th><th>PA</th><th>Margin / game</th></tr></thead><tbody>' +
        S.starts.sort(function (a, b) { return (b.rec.w + b.rec.l) - (a.rec.w + a.rec.l); }).map(function (st) {
          var gs = st.rec.w + st.rec.l + st.rec.t;
          return '<tr><td class="l">' + unitCell(ctx, st.ids) + '</td><td>' + gs + '</td><td>' + rec(st.rec) + '</td><td>' + st.pf + '</td><td>' + st.pa +
            '</td><td class="b ' + (st.pf >= st.pa ? 'pos' : 'neg') + '">' + sgn1((st.pf - st.pa) / gs) + '</td></tr>';
        }).join('') + '</tbody></table>');
    }
    h.push('<p class="sx-foot">From ' + tracked + ' game' + (tracked === 1 ? '' : 's') + ' with substitutions recorded. POSS = our possessions with that five on court (estimated); OFF = points scored per 100 of them; NET = points scored minus allowed per 100. Units under 10 possessions are greyed out: too few to judge.</p>');
    return sheet(ctx, 'Lineups', '<b>' + tracked + '</b> games', h.join(''), 'wide');
  }

  // ---------- Game log ----------
  function gamesSheet(S, ctx) {
    if (!S.team.n) return sheet(ctx, 'Game log', '', '<p class="sx-none">No finished games yet.</p>');
    var h = [h2('Margin by game', 'wins up, losses down') + marginBars(S, ctx) + h2('Every game')];
    h.push('<table class="sx-t"><thead><tr><th class="l">Date</th><th class="l">Opponent</th><th class="l">Result</th><th>FG</th><th>FG%</th><th>3P</th><th>FT</th>' +
      '<th>REB</th><th>OR</th><th>AST</th><th>STL</th><th>BLK</th><th>TO</th><th>PF</th><th>POSS</th><th title="Lead changes">LC</th><th class="l">Top scorer</th><th class="l" title="Best Game Score">Top Game Score</th></tr></thead><tbody>');
    S.details.slice().reverse().forEach(function (d) {
      var l = d.c.team.us, top = null;
      Object.keys(d.c.players).forEach(function (id) { var x = d.c.players[id]; if (!top || x.pts > top.pts) top = { id: id, pts: x.pts }; });
      var tp = top && top.pts ? ctx.find(top.id) : null, bg = null;
      Object.keys(d.c.players).forEach(function (id) { var x = d.c.players[id], raw = C.rawScore(x), v = C.gameScoreOf(raw, S.gsBase); if (!bg || v > bg.v) bg = { id: id, v: v, raw: raw }; });
      var bp = bg ? ctx.find(bg.id) : null;
      var glo = ctx.oppLogo ? ctx.oppLogo(d.g.opponent) : '';
      h.push('<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l">' + shortDate(d.g.date) + '</td><td class="l nm">' + (glo ? '<img class="sx-ob" src="' + glo + '" alt="">' : '') + esc(vs(d.g)) + (d.g.type === 'scrimmage' ? ' <small>(S)</small>' : '') +
        '</td><td class="l b ' + (d.margin >= 0 ? 'pos' : 'neg') + '">' + result(d) + (d.ot ? ' OT' : '') + '</td><td>' + ma(l.fgm, l.fga) + '</td><td>' + pcIf(ctx.on.fg, l.fgm, l.fga) +
        '</td><td>' + ma(l.tpm, l.tpa) + '</td><td>' + ma(l.ftm, l.fta) + '</td><td>' + reb(l) + '</td><td>' + l.oreb + '</td><td>' + l.ast + '</td><td>' + l.stl +
        '</td><td>' + l.blk + '</td><td>' + l.to + '</td><td>' + l.pf + '</td><td>' + Math.round(d.poss) + '</td><td>' + d.flow.leadChanges + '</td><td class="l nm">' +
        (tp ? pTag(ctx, tp) + ' <b>' + top.pts + '</b>' : '—') + '</td><td class="l nm">' + (bp ? pTag(ctx, bp) + ' ' + gsChip(bg.v, bg.raw) : '—') + '</td></tr>');
    });
    var T = S.team, u = T.us, n = T.n;
    h.push('<tr class="tot"><td class="l" colspan="3">Per game · ' + rec(T.rec) + '</td><td>' + per(u.fgm, n) + '-' + per(u.fga, n) + '</td><td>' + pcIf(ctx.on.fg, u.fgm, u.fga) +
      '</td><td>' + per(u.tpm, n) + '-' + per(u.tpa, n) + '</td><td>' + per(u.ftm, n) + '-' + per(u.fta, n) + '</td><td>' + per(reb(u), n) + '</td><td>' + per(u.oreb, n) +
      '</td><td>' + per(u.ast, n) + '</td><td>' + per(u.stl, n) + '</td><td>' + per(u.blk, n) + '</td><td>' + per(u.to, n) + '</td><td>' + per(u.pf, n) +
      '</td><td>' + per(T.poss, n) + '</td><td>' + per(T.lc, n) + '</td><td></td><td class="l">' + (T.gsN ? 'avg ' + gsChip(T.gsSum / T.gsN) : '') + '</td></tr></tbody></table>');
    h.push('<p class="sx-foot">POSS = our possessions (estimated). LC = lead changes.' + (ctx.link ? ' Tap a game to open its report.' : '') + '</p>');
    return sheet(ctx, 'Game log', '<b>' + n + '</b> games', h.join(''), 'wide');
  }

  // ---------- Scouting report: one opponent ----------
  function scoutSheet(S, ctx, name) {
    var D = S.details, n = D.length, h = [];
    if (!n) return sheet(ctx, 'Scouting · ' + esc(name), '', '<p class="sx-none">No finished games against ' + esc(name) + ' yet this season. Once you play them, their numbers show up here.</p>');
    var T = S.team, them = T.them, opp = {};
    D.forEach(function (d) {
      Object.keys(d.c.opp).forEach(function (k) {
        var l = d.c.opp[k], o = opp[k] || (opp[k] = { num: k, gp: 0, line: blank(), high: 0, last: 0, maxPf: 0, out: 0 });
        o.gp++; o.line = C.addLines(o.line, l); o.high = Math.max(o.high, l.pts); o.last = l.pts; o.maxPf = Math.max(o.maxPf, l.pf);
        if (C.outReason(l, d.c.rules)) o.out++;
      });
    });
    var all = Object.keys(opp).map(function (k) { return opp[k]; });
    var ppg = function (r) { return r.line.pts / r.gp; };
    var players = all.filter(function (r) { return r.num !== ''; }).sort(function (a, b) { return ppg(b) - ppg(a) || R2(a, b); });
    function R2(a, b) { var x = parseInt(a.num, 10), y = parseInt(b.num, 10); return (isNaN(x) ? 999 : x) - (isNaN(y) ? 999 : y); }
    h.push(kpis([
      [rec(T.rec), 'Record vs them', 'big'], [per(T.pa, n), 'They score / game'], [per(T.pf, n), 'We score / game'],
      [sgn1((T.pf - T.pa) / n), 'Margin / game', T.pf >= T.pa ? 'pos' : 'neg'], [per(them.tpm, n), 'Their 3s / game'],
      [per(them.ftm, n), 'Their FTs made / game'], [per(them.pf, n), 'Their fouls / game']
    ]));
    function jr(r) { return '<span class="sx-jr">#' + esc(r.num) + '</span>'; }
    var watch = [
      ['Top scorers', players.slice(0, 3), function (r) { return per(r.line.pts, r.gp) + ' <small>ppg</small>'; }],
      ['3-point shooters', players.filter(function (r) { return r.line.tpm > 0; }).sort(function (a, b) { return b.line.tpm - a.line.tpm; }).slice(0, 3),
        function (r) { return r.line.tpm + ' <small>made</small>'; }],
      ['At the free throw line', players.filter(function (r) { return r.line.ftm > 0; }).sort(function (a, b) { return b.line.ftm - a.line.ftm; }).slice(0, 3),
        function (r) { return r.line.ftm + ' <small>made</small>'; }],
      ['Foul trouble', players.filter(function (r) { return r.line.pf / r.gp >= 3 || r.maxPf >= 4 || r.out; })
        .sort(function (a, b) { return b.line.pf / b.gp - a.line.pf / a.gp; }).slice(0, 4),
        function (r) { return per(r.line.pf, r.gp) + ' <small>fouls/g' + (r.out ? ' · fouled out' : '') + '</small>'; }]
    ];
    h.push(h2('Watch for') + '<div class="sx-ldrs watch">' + watch.map(function (w) {
      return '<div class="sx-ldr"><h3>' + w[0] + '</h3>' + (w[1].length ? '<ol>' + w[1].map(function (r) { return '<li>' + jr(r) + '<b>' + w[2](r) + '</b></li>'; }).join('') + '</ol>'
        : '<p class="sx-none">Nobody stands out.</p>') + '</div>';
    }).join('') + '</div>');
    // Scoring by period and how they score.
    var qrows = '', np = T.per.us.length;
    for (var q = 0; q < np; q++) qrows += '<td>' + per(T.per.them[q], T.per.n[q]) + '</td>';
    var urows = '';
    for (var q2 = 0; q2 < np; q2++) urows += '<td>' + per(T.per.us[q2], T.per.n[q2]) + '</td>';
    var qhead = '';
    for (var q3 = 0; q3 < np; q3++) qhead += '<th>' + ctx.periodLabel(q3 + 1) + '</th>';
    h.push('<div class="sx-cols"><div>' + h2('Scoring by ' + (np === 2 ? 'half' : 'quarter'), 'average') + '<table class="sx-t"><thead><tr><th class="l"></th>' + qhead +
      '</tr></thead><tbody><tr><td class="l nm">' + esc(name) + '</td>' + qrows + '</tr><tr><td class="l nm">' + esc(ctx.teamName) + '</td>' + urows + '</tr></tbody></table></div>' +
      '<div>' + h2('How they score') + mix(them) + '</div></div>');
    // Every number.
    h.push(h2('By jersey', 'every number we’ve seen'));
    h.push('<table class="sx-t"><thead><tr><th class="l">#</th><th>GP</th><th class="b">PTS</th><th>PPG</th><th>2PM</th><th>3PM</th><th>FTM</th><th>PF</th><th>PF/G</th><th>High</th><th>Last</th></tr></thead><tbody>' +
      all.sort(function (a, b) { return (a.num === '') - (b.num === '') || ppg(b) - ppg(a) || R2(a, b); }).map(function (r) {
        var l = r.line;
        return '<tr><td class="l b">' + (r.num === '' ? '<span class="dim">Team</span>' : '#' + esc(r.num)) + '</td><td>' + r.gp + '</td><td class="b">' + l.pts + '</td><td>' + per(l.pts, r.gp) +
          '</td><td>' + (l.fgm - l.tpm) + '</td><td>' + l.tpm + '</td><td>' + l.ftm + '</td><td>' + l.pf + (l.tf ? ' <small>(' + l.tf + 'T)</small>' : '') + '</td><td' + (l.pf / r.gp >= 3 ? ' class="neg"' : '') + '>' +
          per(l.pf, r.gp) + '</td><td>' + r.high + '</td><td>' + r.last + '</td></tr>';
      }).join('') + '</tbody></table>');
    // How we did against them.
    var ours = rosterRows(S, ctx).filter(function (r) { return r.s.gp; }).sort(function (a, b) { return b.s.line.pts / b.s.gp - a.s.line.pts / a.s.gp; });
    h.push(h2('Our players against them'));
    h.push('<table class="sx-t"><thead><tr><th class="l">Player</th><th>GP</th><th class="b">PPG</th><th>REB</th><th>AST</th><th>STL</th><th>TO</th><th>FG%</th><th>3P%</th><th>+/−</th></tr></thead><tbody>' +
      ours.map(function (r) {
        var s = r.s, l = s.line;
        return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td><td>' + s.gp + '</td><td class="b">' + per(l.pts, s.gp) + '</td><td>' + per(reb(l), s.gp) +
          '</td><td>' + per(l.ast, s.gp) + '</td><td>' + per(l.stl, s.gp) + '</td><td>' + per(l.to, s.gp) + '</td><td>' + pcIf(ctx.on.fg, l.fgm, l.fga) + '</td><td>' + pcIf(ctx.on.tp, l.tpm, l.tpa) +
          '</td><td>' + (s.pmGp ? sgn(s.pm) : '—') + '</td></tr>';
      }).join('') + '</tbody></table>');
    // The games.
    h.push(h2('Games against them'));
    h.push('<table class="sx-t"><thead><tr><th class="l">Date</th><th class="l">Game</th><th class="l">Result</th><th class="l">Our top scorer</th><th class="l">Their top scorer</th><th>LC</th></tr></thead><tbody>' +
      D.slice().reverse().map(function (d) {
        var best = null, theirs = null;
        Object.keys(d.c.players).forEach(function (id) { var x = d.c.players[id]; if (!best || x.pts > best.pts) best = { id: id, pts: x.pts }; });
        Object.keys(d.c.opp).forEach(function (k) { var x = d.c.opp[k]; if (k !== '' && (!theirs || x.pts > theirs.pts)) theirs = { num: k, pts: x.pts }; });
        var bp = best && best.pts ? ctx.find(best.id) : null;
        return '<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l">' + shortDate(d.g.date) + '</td><td class="l nm">' + esc(vs(d.g)) + (d.g.type === 'scrimmage' ? ' <small>(S)</small>' : '') +
          '</td><td class="l b ' + (d.margin >= 0 ? 'pos' : 'neg') + '">' + result(d) + '</td><td class="l nm">' + (bp ? pTag(ctx, bp) + ' <b>' + best.pts + '</b>' : '—') +
          '</td><td class="l">' + (theirs && theirs.pts ? '#' + esc(theirs.num) + ' <b>' + theirs.pts + '</b>' : '—') + '</td><td>' + d.flow.leadChanges + '</td></tr>';
      }).join('') + '</tbody></table>');
    h.push('<p class="sx-foot">From this season’s games against ' + esc(name) + '. A number counts as having played in a game when it scored or fouled (we don’t track their substitutions). PF/G of 3 or more is in red.</p>');
    var ol = ctx.oppLogo ? ctx.oppLogo(name) : '';
    return sheet(ctx, 'Scouting · ' + esc(name), (ol ? '<img class="sx-ologo" src="' + ol + '" alt="">' : '') + '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }

  // ---------- Jersey (player page) ----------
  // A tank-top jersey in the team color with the number, the team name across the chest and tiger
  // stripes down the sides. Plain SVG so it prints.
  var jerseyN = 0;
  function mixHex(hex, to, amt) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '') ? hex.replace('#', '') : '2340C8', t = to.replace('#', ''), out = '#';
    for (var i = 0; i < 3; i++) {
      var a = parseInt(m.substr(i * 2, 2), 16), b = parseInt(t.substr(i * 2, 2), 16);
      out += ('0' + Math.round(a + (b - a) * amt).toString(16)).slice(-2);
    }
    return out;
  }
  function jerseySvg(text, color, team) {
    var id = 'jy' + (++jerseyN), c = color || '#2340C8', dark = mixHex(c, '#000000', 0.45), deep = mixHex(c, '#000000', 0.62), light = mixHex(c, '#ffffff', 0.22);
    var body = 'M30 6 L46 6 C48 27 72 27 74 6 L90 6 C91 26 98 42 108 50 L110 133 Q60 138 10 133 L12 50 C22 42 29 26 30 6 Z';
    var stripes = ['M11 60 C18 60 24 63 29 68 C23 67 17 67 11 69 Z', 'M11 78 C19 77 26 80 31 86 C24 84 17 85 11 88 Z',
      'M11 97 C18 96 25 99 30 105 C23 103 17 104 11 107 Z', 'M11 116 C17 115 22 118 26 123 C20 121 15 122 11 125 Z',
      'M16 52 C20 53 24 55 27 59 C23 58 19 58 15 59 Z'];
    var t = String(text || '?'), size = t.length >= 3 ? 34 : t.length === 2 ? 48 : 56;
    var name = String(team || '').toUpperCase().slice(0, 10);
    return '<svg class="sx-jersey" viewBox="0 0 120 140" role="img" aria-label="Jersey ' + esc(t) + '">' +
      '<defs><linearGradient id="' + id + 'g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="' + light + '"/><stop offset="0.55" stop-color="' + c + '"/><stop offset="1" stop-color="' + dark + '"/></linearGradient>' +
      '<clipPath id="' + id + 'c"><path d="' + body + '"/></clipPath></defs>' +
      '<path d="' + body + '" fill="url(#' + id + 'g)"/>' +
      '<g clip-path="url(#' + id + 'c)" fill="' + deep + '" opacity="0.7">' + stripes.map(function (d) { return '<path d="' + d + '"/>'; }).join('') +
      '<g transform="translate(120 0) scale(-1 1)">' + stripes.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g></g>' +
      '<path d="M36 10 C40 40 42 70 40 130" stroke="#fff" stroke-opacity="0.08" stroke-width="10" fill="none" clip-path="url(#' + id + 'c)"/>' +
      '<path d="M46 6 C48 27 72 27 74 6" fill="none" stroke="#fff" stroke-width="5"/>' +
      '<path d="M90 6 C91 26 98 42 108 50" fill="none" stroke="#fff" stroke-width="5"/><path d="M30 6 C29 26 22 42 12 50" fill="none" stroke="#fff" stroke-width="5"/>' +
      '<path d="' + body + '" fill="none" stroke="#101820" stroke-width="2.5" stroke-linejoin="round"/>' +
      (name ? '<text x="60" y="46" text-anchor="middle" class="jy-team">' + esc(name) + '</text>' : '') +
      '<text x="61.5" y="' + (100 + (56 - size) / 6).toFixed(0) + '" text-anchor="middle" class="jy-num" font-size="' + size + '" fill="' + deep + '" opacity="0.55">' + esc(t) + '</text>' +
      '<text x="60" y="' + (98 + (56 - size) / 6).toFixed(0) + '" text-anchor="middle" class="jy-num" font-size="' + size + '" fill="#fff" stroke="' + deep + '" stroke-width="2.2" paint-order="stroke">' + esc(t) + '</text>' +
      '</svg>';
  }

  // ---------- One player ----------
  function rankOf(S, ctx, id, fn, lowBetter) {
    var rows = rosterRows(S, ctx).filter(function (r) { return r.s.gp; }).map(function (r) { r.s.id = r.p.id; return { id: r.p.id, v: fn(r.s) }; })
      .filter(function (x) { return x.v !== null && x.v !== undefined && !isNaN(x.v); });
    var me = null; rows.forEach(function (x) { if (x.id === id) me = x; });
    if (!me) return '';
    var better = rows.filter(function (x) { return lowBetter ? x.v < me.v : x.v > me.v; }).length + 1;
    var sfx = better % 10 === 1 && better !== 11 ? 'st' : better % 10 === 2 && better !== 12 ? 'nd' : better % 10 === 3 && better !== 13 ? 'rd' : 'th';
    return better + sfx + ' on team';
  }
  function splitRow(ctx, lab, list) {
    var l = blank(), pm = 0, pmn = 0, gsT = 0;
    list.forEach(function (g) { l = C.addLines(l, g.line); gsT += g.gs; if (g.pm !== undefined) { pm += g.pm; pmn++; } });
    var n = list.length;
    if (!n && lab !== 'Season') return '';
    return '<tr><td class="l">' + lab + '</td><td>' + n + '</td><td>' + (n ? gsChip(gsT / n) : '—') + '</td><td class="b">' + per(l.pts, n) + '</td><td>' + per(reb(l), n) + '</td><td>' + per(l.ast, n) +
      '</td><td>' + per(l.stl, n) + '</td><td>' + per(l.to, n) + '</td><td>' + (n ? pcIf(ctx.on.fg, l.fgm, l.fga) : '—') + '</td><td>' + (n ? pcIf(ctx.on.tp, l.tpm, l.tpa) : '—') +
      '</td><td>' + (n ? pcIf(ctx.on.ft, l.ftm, l.fta) : '—') + '</td><td>' + (pmn ? sgn1(pm / pmn) : '—') + '</td></tr>';
  }
  // simple: the overview (what a player page opens on) instead of every detail.
  function playerSheet(S, ctx, id, simple) {
    var p = ctx.find(id) || { num: '?', first: 'Player' }, s = S.players[id], h = [];
    var head = '<div class="sx-hero">' + jerseySvg(ctx.jersey(p), ctx.teamColor, ctx.teamShort || ctx.teamName) + '<div class="who"><div class="sx-eye">' +
      esc(ctx.teamName) + ' · ' + esc(ctx.season) + ' · ' + esc(ctx.filter) + '</div><h1>' + esc(ctx.full(p)) + '</h1>';
    if (!s || !s.gp) {
      return '<section class="sx player">' + head + '<p class="sub">No finished games' + (ctx.filter !== 'All games' ? ' match this filter' : '') + ' yet.</p></div></div></section>';
    }
    var l = s.line, gp = s.gp, oo = onOff(s);
    head += '<p class="sub">' + gp + ' game' + (gp === 1 ? '' : 's') + ' · ' + s.gs + ' start' + (s.gs === 1 ? '' : 's') + ' · played ' + s.periods + ' of ' + s.periodsAvail +
      ' periods</p></div>' + (simple ? '' : '<div class="line"><div><b>' + per(l.pts, gp) + '</b><span>PPG</span></div><div><b>' + per(reb(l), gp) + '</b><span>RPG</span></div><div><b>' +
      per(l.ast, gp) + '</b><span>APG</span></div></div>') + '</div>';
    h.push(head);
    function rk(fn, low) { return rankOf(S, ctx, id, fn, low); }
    function avgOf(fn) { return function (x) { return x.gp ? fn(x.line) / x.gp : null; }; }
    var maxp = 1, avgp = l.pts / gp;
    s.games.forEach(function (g) { maxp = Math.max(maxp, g.line.pts); });
    function spark() {
      return '<div class="sx-spark"><em class="avg" style="bottom:calc((100% - 1.2rem) * ' + (avgp / maxp).toFixed(3) + ')"></em>' + s.games.map(function (g) {
        return '<div' + link(ctx, '#report/' + g.d.g.id) + '><i style="height:' + (g.line.pts / maxp * 100).toFixed(1) + '%"><b>' + g.line.pts + '</b></i><span>' +
          esc((g.d.g.opponent || '').slice(0, 9)) + '</span></div>';
      }).join('') + '</div>';
    }
    // Game Score: the big number on top of a player page, and each game as a bar colored by the scale.
    var gsAvg = avgGs(s), gsRk = rk(avgGs), bestGs = null;
    s.games.forEach(function (g) { if (!bestGs || g.gs > bestGs.gs) bestGs = g; });
    function gsHero() {
      var lv = C.gsLevel(gsAvg, s.rawSum / gp), last = s.games.slice(-3), l3 = last.reduce(function (a, g) { return a + g.gs; }, 0) / (last.length || 1);
      // In the app the big number opens "How Game Score works" on their latest game (a button shows on hover).
      var how = ctx.link && s.games.length ? '#gamescore/' + s.games[s.games.length - 1].d.g.id + '~' + id : '';
      return '<div class="sx-gshero"><div class="v gs-' + lv.cls + (how ? ' how" data-a="go" data-x="' + how + '" title="How is Game Score worked out?' : '') + '"><b>' + C.fmtGs(gsAvg) + '</b><span>Game Score</span>' +
        (how ? '<em class="gs-howbtn">How is it worked out? ›</em><i class="gs-howq" aria-hidden="true">?</i>' : '') + '</div><div class="t"><b>' + lv.label + '</b>' +
        '<span>Average over ' + gp + ' game' + (gp === 1 ? '' : 's') + (gsRk ? ' · ' + gsRk : '') + '</span>' +
        '<span>Best ' + gsChip(bestGs.gs, bestGs.raw) + ' ' + esc(vs(bestGs.d.g)) + ', ' + shortDate(bestGs.d.g.date) + (gp > 3 ? ' · last 3 games ' + gsChip(l3) : '') + '</span></div></div>';
    }
    function gsBars() {
      var top = 100;
      s.games.forEach(function (g) { top = Math.max(top, g.gs); });
      return '<div class="sx-spark gs"><em class="avg" style="bottom:calc((100% - 1.2rem) * ' + ((s.gp ? s.gsSum / s.gp : 0) / top).toFixed(3) + ')"></em>' + s.games.map(function (g) {
        var lv = C.gsLevel(g.gs, g.raw);
        return '<div' + link(ctx, '#report/' + g.d.g.id) + '><i class="gs-' + lv.cls + '" title="' + lv.label + '" style="height:' + Math.max(1, g.gs / top * 100).toFixed(1) + '%"><b>' + C.fmtGs(g.gs) + '</b></i><span>' +
          esc((g.d.g.opponent || '').slice(0, 9)) + '</span></div>';
      }).join('') + '</div>';
    }
    function high(lab, fn) {
      var b = null;
      s.games.forEach(function (g) { var v = fn(g.line); if (v > 0 && (!b || v > b.v)) b = { v: v, gs: [g.d.g] }; else if (b && v === b.v) b.gs.push(g.d.g); });
      return [lab, b ? b.v + ' <small>' + tiedGames(b.gs) + '</small>' : '—'];
    }

    // New season highs / milestones from their latest game (only with all games shown, where "season high" holds).
    var nw = ctx.filter === 'All games' ? playerNews(S, id) : null;
    // Overview: the main numbers, points by game, highs and the last few games. Detailed has the rest.
    if (simple) {
      h.push(gsHero());
      if (nw) h.push(newsCard(ctx, nw));
      h.push(kpis([
        [per(l.pts, gp), 'Points / game', '', rk(avgOf(function (x) { return x.pts; }))],
        [per(reb(l), gp), 'Rebounds / game', '', rk(avgOf(reb))],
        [per(l.ast, gp), 'Assists / game', '', rk(avgOf(function (x) { return x.ast; }))],
        [per(l.stl, gp), 'Steals / game', '', rk(avgOf(function (x) { return x.stl; }))],
        ctx.on.fg ? [pcs(ratio(l.fgm, l.fga)), 'Shooting', '', ma(l.fgm, l.fga) + ' field goals'] : [per(l.fgm, gp), 'Baskets / game', '', '']
      ]));
      h.push(h2('Game Score by game', 'dashed line = their average · tap a game to open it') + gsBars());
      if (ctx.ratings) h.push(h2('Player ratings', 'against teammates, 40–99') + ratingCard(S, ctx, id));
      h.push(h2('Points by game', 'line = season average · tap a game to open it') + spark());
      h.push('<div class="sx-cols"><div>' + h2('Season highs') + dl([['Game Score', gsChip(bestGs.gs, bestGs.raw, true) + ' <small>' + esc(vs(bestGs.d.g)) + ', ' + shortDate(bestGs.d.g.date) + '</small>'],
        high('Points', function (x) { return x.pts; }), high('Rebounds', reb),
        high('Assists', function (x) { return x.ast; }), high('3-pointers', function (x) { return x.tpm; })]) + '</div>');
      h.push('<div>' + h2('Recent games', gp > 5 ? 'last 5' : '') + '<table class="sx-t ov-games"><thead><tr><th class="l">Game</th><th class="l"></th><th class="b">GS</th><th>PTS</th><th>REB</th><th>AST</th></tr></thead><tbody>' +
        s.games.slice(-5).reverse().map(function (g) {
          var x = g.line;
          return '<tr' + link(ctx, '#report/' + g.d.g.id) + '><td class="l nm">' + esc(vs(g.d.g)) + ' <small>' + shortDate(g.d.g.date) + '</small></td><td class="l ' + (g.d.margin >= 0 ? 'pos' : 'neg') + '">' +
            result(g.d) + '</td><td>' + gsChip(g.gs, g.raw) + '</td><td class="b">' + x.pts + '</td><td>' + reb(x) + '</td><td>' + x.ast + '</td></tr>';
        }).join('') + '</tbody></table></div></div>');
      return '<section class="sx player">' + h.join('') + '</section>';
    }
    h.push(gsHero());
    if (nw) h.push(newsCard(ctx, nw));
    h.push(kpis([
      [per(l.pts, gp), 'Points', '', rk(avgOf(function (x) { return x.pts; }))],
      [per(reb(l), gp), 'Rebounds', '', rk(avgOf(reb))],
      [per(l.ast, gp), 'Assists', '', rk(avgOf(function (x) { return x.ast; }))],
      [per(l.stl, gp), 'Steals', '', rk(avgOf(function (x) { return x.stl; }))],
      [per(l.blk, gp), 'Blocks', '', rk(avgOf(function (x) { return x.blk; }))],
      [per(l.to, gp), 'Turnovers', '', ''],
      [s.pmGp ? sgn(s.pm) : '—', 'Plus/minus', s.pm >= 0 ? 'pos' : 'neg', s.pmGp ? rk(function (x) { return x.pmGp ? x.pm : null; }) : '']
    ]));
    var gsGood = s.games.filter(function (g) { return g.gs >= 70; }).length;
    h.push(h2('Game Score', 'every game on the performance scale') + '<div class="sx-cols"><div>' + gsBars() + dl([
      ['Average Game Score', gsChip(gsAvg, s.rawSum / gp, true) + (gsRk ? ' <small>' + gsRk + '</small>' : '')],
      ['Raw score / game', f1(s.rawSum / gp), 'Game Score = raw × 100 ÷ 32'],
      ['Best game', gsChip(bestGs.gs, bestGs.raw) + ' <small>' + esc(vs(bestGs.d.g)) + ', ' + shortDate(bestGs.d.g.date) + '</small>'],
      ['Excellent or better (70+)', gsGood + ' of ' + gp]
    ]) + '</div><div>' + gsScale(s.gsDist, gp) + '</div></div>');

    var X = adv(S, ctx)[id] || {}, effRank = rk(function (x) { var a = adv(S, ctx)[x.id]; return a ? a.eff : null; });
    if (ctx.ratings) h.push(h2('Player ratings', 'against teammates, 40–99') + ratingCard(S, ctx, id));
    h.push(h2('Impact', 'efficiency, PER and more') + '<div class="sx-cols"><div>' + dl([
      ['Efficiency (EFF) / game', f1(X.eff) + (effRank ? ' <small>' + effRank + '</small>' : ''), 'points + rebounds + assists + steals + blocks − misses − turnovers'],
      ['PER', f1(X.per), 'efficiency per period played; team average = 15'],
      ['Points created / game', f1(X.created), 'points + 2 × assists'],
      ['Clutch points', String(s.clutch), 'last period or OT, game within 5'],
      ['Hustle plays / game', f1(X.hustle), 'offensive rebounds + steals + blocks + charges'],
      ['Triple-doubles', String(s.td)]
    ]) + '</div><div>' + dl([
      ['Per full game played', X.full ? f1(X.full.pts) + ' pts · ' + f1(X.full.reb) + ' reb · ' + f1(X.full.ast) + ' ast' : '—', 'like per-36: scaled to every period of a game'],
      ['Assist rate', pcs(X.astRate), 'share of teammates’ baskets they assisted'],
      ['Turnover rate', pcs(X.tov), 'turnovers per 100 plays used'],
      ['Record when playing', rec(s.rec)], ['Record as a starter', s.gs ? rec(s.startRec) : '—'],
      ['Points / game off the bench', s.benchGp ? per(s.benchPts, s.benchGp) + ' <small>' + s.benchGp + ' game' + (s.benchGp === 1 ? '' : 's') + '</small>' : '—']
    ]) + '</div></div>');

    h.push('<div class="sx-cols"><div>' + h2('Shooting') + shotBars(ctx, l) + dl([
      ['Effective FG%', efgIf(ctx, l), '3s count 1.5×'], ['True shooting %', tsIf(ctx, l), 'includes free throws'],
      ['Points per shot', l.fga ? (ratio(2 * (l.fgm - l.tpm) + 3 * l.tpm, l.fga)).toFixed(2) : '—', 'per field goal attempt'],
      ['3-point attempt rate', pcs(ratio(l.tpa, l.fga)), 'share of shots that are 3s'],
      ['Free throw attempts / game', per(l.fta, gp)]
    ]) + h2('Where the points come from') + mix(l) + '</div>');
    h.push('<div>' + h2('Impact') + dl([
      ['Share of team points', pcs(ratio(l.pts, s.team.pts)), 'in games played'],
      ['Usage', pcs(usage(s)), 'team possessions used'],
      ['Assist-to-turnover', f1(ratio(l.ast, l.to))],
      ['Steals + blocks / game', per(l.stl + l.blk, gp)],
      ['Offensive / defensive rebounds', per(l.oreb, gp) + ' / ' + per(l.dreb, gp), 'per game'],
      ['Charges taken', String(l.chg || 0)], ['Fouls / game', per(l.pf, gp) + (l.tf ? ' <small>' + l.tf + ' tech</small>' : '') + (l.ff ? ' <small>' + l.ff + ' flagrant</small>' : '')],
      ['Defensive fast break stops / game', per(l.dfs || 0, gp)],
      ['Grenades', ma(l.gm || 0, l.ga || 0), 'made-tried · makes count as field goals, misses count for nothing'], ['Clutch shots made', String(l.cs || 0), 'last 30 seconds, within 8'],
      ['Double-doubles', String(s.dd)],
      ['Plus/minus / game', s.pmGp ? sgn1(s.pm / s.pmGp) : '—'],
      ['Team net / 100, on court', sgn1(oo.on), 'possessions estimated'], ['Team net / 100, off court', sgn1(oo.off)]
    ]) + '</div></div>');

    // Points by game (bars) and by period.
    h.push(h2('Points by game', 'line = season average'));
    h.push(spark());
    var glabs = s.games.map(function (g) { return shortOpp(g.d.g); });
    h.push('<div class="sx-cols"><div>' + h2('Rebounds and assists by game') + lineChart(glabs, [
      { name: 'Rebounds', cls: 'c', vals: s.games.map(function (g) { return reb(g.line); }) },
      { name: 'Assists', cls: 'd', vals: s.games.map(function (g) { return g.line.ast; }) }], { min: 0, values: true, w: 420, h: 250 }) + '</div>');
    h.push('<div>' + h2('Field goal % by game', 'dashed = season') + (ctx.on.fg ? lineChart(glabs, [
      { name: 'FG%', cls: 'a', vals: s.games.map(function (g) { return g.line.fga ? g.line.fgm / g.line.fga * 100 : null; }) }],
      { min: 0, max: 100, avg: l.fga ? l.fgm / l.fga * 100 : null, values: true, w: 420, h: 250, fmt: function (v) { return Math.round(v) + '%'; } }) : '<p class="sx-none">Shooting percentages are switched off in Settings.</p>') + '</div></div>');
    var qs = '';
    for (var q = 0; q < s.byQ.length; q++) qs += '<div><b>' + per(s.byQ[q], s.byQn[q]) + '</b><span>' + ctx.periodLabel(q + 1) + '</span></div>';
    h.push('<div class="sx-cols"><div>' + h2('Points by ' + (s.byQ.length === 2 ? 'half' : 'quarter'), 'average') + '<div class="sx-perq">' + qs + '</div>');
    h.push(h2('Season highs') + dl([['Points', 'pts'], ['Rebounds', 'reb'], ['Assists', 'ast'], ['Steals', 'stl'], ['Blocks', 'blk'], ['3-pointers', 'tpm'], ['Defensive fast break stops', 'dfs'], ['Game Score', 'gs']].map(function (c) {
      var b = null;
      s.games.forEach(function (g) {
        var v = c[1] === 'reb' ? reb(g.line) : c[1] === 'gs' ? g.gs : g.line[c[1]] || 0;
        if (v > 0 && (!b || v > b.v)) b = { v: v, g: g, gs: [g.d.g] }; else if (b && v === b.v) b.gs.push(g.d.g);
      });
      return [c[0], b ? (c[1] === 'gs' ? gsChip(b.v, b.g.raw) : b.v) + ' <small>' + tiedGames(b.gs) + '</small>' : '—'];
    })) + '</div>');
    var home = s.games.filter(function (g) { return g.d.g.homeAway !== 'away'; }), away = s.games.filter(function (g) { return g.d.g.homeAway === 'away'; });
    h.push('<div>' + h2('Splits', 'per game') + '<table class="sx-t sx-split"><thead><tr><th class="l"></th><th>GP</th><th>GS</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>TO</th>' +
      '<th>FG%</th><th>3P%</th><th>FT%</th><th>+/−</th></tr></thead><tbody>' +
      splitRow(ctx, 'Season', s.games) + splitRow(ctx, 'Home', home) + splitRow(ctx, 'Away', away) +
      splitRow(ctx, 'Wins', s.games.filter(function (g) { return g.d.margin > 0; })) + splitRow(ctx, 'Losses', s.games.filter(function (g) { return g.d.margin < 0; })) +
      splitRow(ctx, 'Started', s.games.filter(function (g) { return g.started; })) + splitRow(ctx, 'Off the bench', s.games.filter(function (g) { return !g.started; })) +
      splitRow(ctx, 'Last 3 games', s.games.slice(-3)) + '</tbody></table>');
    var mine = S.units.filter(function (u) { return u.ids.indexOf(id) >= 0 && u.poss >= 5; })
      .sort(function (a, b) { return (b.pf - b.pa) - (a.pf - a.pa); }).slice(0, 3);
    if (mine.length) h.push(h2('Best lineups with ' + esc(ctx.name(p))) + '<table class="sx-t">' + unitHead() + '<tbody>' + unitRows(ctx, mine, 10) + '</tbody></table>');
    h.push('</div></div>');

    h.push(h2('Game log'));
    h.push('<table class="sx-t"><thead><tr><th class="l">Date</th><th class="l">Opponent</th><th class="l">Result</th><th class="b">PTS</th><th>FG</th><th>3P</th><th>FT</th>' +
      '<th>OR</th><th>DR</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>TO</th><th>PF</th><th>CHG</th><th title="Defensive fast break stops">DSTP</th><th>+/−</th><th class="b">Game Score</th></tr></thead><tbody>');
    s.games.slice().reverse().forEach(function (g) {
      var x = g.line;
      h.push('<tr' + link(ctx, '#report/' + g.d.g.id) + '><td class="l">' + shortDate(g.d.g.date) + '</td><td class="l nm">' + esc(vs(g.d.g)) + (g.started ? '' : ' <small>bench</small>') +
        '</td><td class="l ' + (g.d.margin >= 0 ? 'pos' : 'neg') + '">' + result(g.d) + '</td><td class="b">' + x.pts + '</td><td>' + ma(x.fgm, x.fga) + '</td><td>' + ma(x.tpm, x.tpa) +
        '</td><td>' + ma(x.ftm, x.fta) + '</td><td>' + x.oreb + '</td><td>' + x.dreb + '</td><td>' + reb(x) + '</td><td>' + x.ast + '</td><td>' + x.stl + '</td><td>' + x.blk +
        '</td><td>' + x.to + '</td><td>' + x.pf + (x.ff ? ' <small>' + x.ff + 'F</small>' : '') + '</td><td>' + (x.chg || 0) + '</td><td>' + (x.dfs || 0) + '</td><td>' + sgn(g.pm) + '</td><td>' + gsChip(g.gs, g.raw, true) + '</td></tr>');
    });
    h.push('<tr class="tot"><td class="l" colspan="3">Totals</td><td class="b">' + l.pts + '</td><td>' + ma(l.fgm, l.fga) + '</td><td>' + ma(l.tpm, l.tpa) + '</td><td>' + ma(l.ftm, l.fta) +
      '</td><td>' + l.oreb + '</td><td>' + l.dreb + '</td><td>' + reb(l) + '</td><td>' + l.ast + '</td><td>' + l.stl + '</td><td>' + l.blk + '</td><td>' + l.to + '</td><td>' + l.pf +
      '</td><td>' + (l.chg || 0) + '</td><td>' + (l.dfs || 0) + '</td><td>' + (s.pmGp ? sgn(s.pm) : '—') + '</td><td>avg ' + gsChip(gsAvg) + '</td></tr></tbody></table>');
    h.push('<p class="sx-foot">' + gsNote(S, ctx) + ' Usage = share of team possessions used by shots, free throws and turnovers. On/off court = team points scored minus allowed per 100 possessions (estimated from our plays). Plus/minus counts games that recorded substitutions.</p>');
    return '<section class="sx player">' + h.join('') + '</section>';
  }

  // ---------- What's new for a player: season highs, firsts and milestones from their latest game ----------
  // S: season stats (all games, not a filter). Returns null or { g (the latest game's entry), items: [text] }.
  var MILESTONES = { pts: [25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000], reb: [25, 50, 75, 100, 150, 200, 300], ast: [10, 25, 50, 75, 100, 150] };
  function playerNews(S, id) {
    var s = S.players[id];
    if (!s || !s.games.length) return null;
    var games = s.games, last = games[games.length - 1], prior = games.slice(0, -1), items = [];
    var cats = [['Points', 'points', function (x) { return x.pts; }], ['Rebounds', 'rebounds', reb], ['Assists', 'assists', function (x) { return x.ast; }],
      ['Steals', 'steals', function (x) { return x.stl; }], ['Blocks', 'blocks', function (x) { return x.blk; }], ['3-pointers', '3-pointers', function (x) { return x.tpm; }]];
    if (prior.length) {
      var bestGs = Math.max.apply(null, prior.map(function (g) { return g.gs; }));
      if (last.gs > bestGs && last.gs > 0) items.push('Season-best Game Score: ' + C.fmtGs(last.gs));
      cats.forEach(function (c) {
        var v = c[2](last.line), before = Math.max.apply(null, prior.map(function (g) { return c[2](g.line); }));
        if (v > 0 && before === 0 && c[0] === '3-pointers') items.push('First 3-pointer of the season' + (v > 1 ? 's (' + v + ')' : ''));
        else if (v > before && v >= 2) items.push('Season high: ' + v + ' ' + c[1]);
      });
    }
    var dd = function (x) { return [x.pts, reb(x), x.ast, x.stl, x.blk].filter(function (n) { return n >= 10; }).length >= 2; };
    if (dd(last.line) && !prior.some(function (g) { return dd(g.line); })) items.push('First double-double of the season');
    var tot = { pts: 0, reb: 0, ast: 0 };
    prior.forEach(function (g) { tot.pts += g.line.pts; tot.reb += reb(g.line); tot.ast += g.line.ast; });
    [['pts', 'season points', last.line.pts], ['reb', 'season rebounds', reb(last.line)], ['ast', 'season assists', last.line.ast]].forEach(function (m) {
      var before = tot[m[0]], after = before + m[2], hit = null;
      MILESTONES[m[0]].forEach(function (t) { if (before < t && after >= t) hit = t; });
      if (hit) items.push(hit + ' ' + m[1]);
    });
    return items.length ? { g: last, items: items } : null;
  }
  function newsCard(ctx, nw) {
    return '<div class="sx-news"><span class="tag">New</span><div><b>From ' + esc(vs(nw.g.d.g)) + ', ' + shortDate(nw.g.d.g.date) + '</b><ul>' +
      nw.items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div></div>';
  }
  root.SBStats = {
    news: playerNews,
    VIEWS: VIEWS, overview: overviewSheet, team: teamSheet, scout: scoutSheet, players: playersSheet, leaders: leadersSheet, lineups: lineupsSheet, games: gamesSheet, player: playerSheet
  };
})(this);
