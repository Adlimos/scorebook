/*
 * Lacrosse season stats: the numbers (compute) and the stat sheets (HTML strings in basketball's .sx styles,
 * css/app.css, plus a few lacrosse ones in css/lax.css). Everything comes from the play-by-play
 * (js/lax-core.js computeGame). Plain divs and SVG, so the sheets print. ES5.
 *
 * ctx (from js/lax-app.js): { teamName, season, filter (label), players (season roster), find(id) -> player,
 *   name(p), jersey(p), full(p), pos(p), link (rows open pages), girls, rules, logo, oppLogo(name),
 *   sort { k, dir } for the players table }
 */
(function (root) {
  'use strict';
  var X = root.SBLax || (typeof require === 'function' ? require('./lax-core.js') : null);

  // =====================================================================================
  // The numbers
  // =====================================================================================
  function emptyRec() { return { w: 0, l: 0, t: 0 }; }
  function addRec(o, m) { if (m > 0) o.w++; else if (m < 0) o.l++; else o.t++; }
  function oppKey(s) { return String(s || '').trim().toLowerCase(); }
  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created || 0) - (b.created || 0); }

  // One finished game: the score, halftime, who scored first, runs, the game-winning goal, the goalie of record.
  function gameDetail(g) {
    var c = X.computeGame(g), r = c.rules, n = r.periods || 4, us = c.score.us, them = c.score.them, i;
    var d = {
      g: g, c: c, us: us, them: them, margin: us - them, wl: us > them ? 'W' : us < them ? 'L' : 'T', home: g.homeAway !== 'away',
      ot: !r.openEnded && (g.quarter || 1) > n, half: null, first: '', run: { us: 0, them: 0 }, maxLead: 0, maxDef: 0, gwg: '', fpg: 0, unast: 0, dec: ''
    };
    if (!r.openEnded && n >= 2) {
      var h = { us: 0, them: 0 };
      for (i = 0; i < n / 2; i++) { h.us += c.byQ.us[i] || 0; h.them += c.byQ.them[i] || 0; }
      d.half = h;
    }
    var cur = '', len = 0;
    c.flow.forEach(function (f) {
      if (!d.first) d.first = f.tm;
      if (f.tm === cur) len++; else { cur = f.tm; len = 1; }
      if (len > d.run[cur]) d.run[cur] = len;
      d.maxLead = Math.max(d.maxLead, f.us - f.them);
      d.maxDef = Math.max(d.maxDef, f.them - f.us);
      if (f.tm === 'us') {
        if (!f.a) d.unast++;
        // The game-winner: the goal that put us one past their final total.
        if (d.margin > 0 && f.us === them + 1 && !d.gwg) d.gwg = f.p || '-';
      }
    });
    (g.events || []).forEach(function (e) { if (e.t === 'goal' && e.tm !== 'them' && e.fp) d.fpg++; });
    d.st = X.gameStory(g, c);
    // The goalie of record: in goal for the most periods (the starter on a tie).
    var most = -1;
    Object.keys(c.goalies).forEach(function (id) {
      var q = c.goalies[id].gq;
      if (q > most || (q === most && id === g.goalie)) { most = q; d.dec = id; }
    });
    return d;
  }

  function blankPlayer() {
    return { gp: 0, line: X.emptyLine(), games: [], impSum: 0, byQ: [], ot: 0, firsts: 0, gwg: 0, hat: 0, multi: 0, unast: 0,
      astTo: {}, astBy: {}, highs: {}, gk: null, penTypes: {}, state: { ahead: 0, level: 0, behind: 0 } };
  }

  /*
   * games: finished games (any order). players: the season roster. Returns
   *   details: per game, oldest first (see gameDetail)
   *   team: record and every team total, by period, situations, runs
   *   players: id -> { gp, line, games: [{ d, line, imp, goalie }], impSum, byQ, ot, firsts, gwg, hat, multi, unast,
   *            astTo / astBy: id -> n, highs: stat -> { v, d }, gk: { gp, rec, sv, ga, gq, games } }
   *   opponents: [{ name, games, rec, gf, ga, nums: jersey -> goals }]
   *   conn: [{ a (passer), p (scorer), n }], most first
   */
  function ctx_girls(r) { return X.isGirls(r); }
  function compute(games, players) {
    var D = games.slice().sort(byDate).map(gameDetail), P = {};
    (players || []).forEach(function (p) { P[p.id] = blankPlayer(); });
    var T = {
      n: D.length, rec: emptyRec(), home: emptyRec(), away: emptyRec(), last5: emptyRec(), streak: '', gf: 0, ga: 0, line: X.emptyLine(),
      per: { us: [], them: [], n: [] }, otG: { us: 0, them: 0, n: 0 }, fo: { w: 0, l: 0 }, draws: { w: 0, l: 0 }, clears: { y: 0, n: 0 }, oppSog: 0,
      emoUp: 0, emoDown: 0, fpg: 0, unast: 0, oneGoal: emptyRec(), bigW: 0, bigL: 0, otRec: emptyRec(), leadHalf: emptyRec(), trailHalf: emptyRec(), tiedHalf: emptyRec(),
      first: emptyRec(), oppFirst: emptyRec(), comebacks: 0, blown: 0, changes: 0, ties: 0, runUs: null, runThem: null, toUs: 0, toThem: 0, shutPer: 0, pers: 0,
      // From each game's story (lax-core gameStory): every stat by period (regulation periods, then all overtime as one),
      // goals while ahead / level / behind, penalty kill, penalties by type, and different scorers.
      pp: [], ppOT: null, ppN: [], otN: 0, state: { ahead: 0, level: 0, behind: 0 }, pk: { pens: 0, ga: 0, killed: 0 }, penTypes: {}, scorers: 0
    };
    function addP(a, b) { var o = {}, k; for (k in b) o[k] = (a ? a[k] : 0) + b[k]; return o; }
    var conn = {};
    D.forEach(function (d, k) {
      var c = d.c, r = c.rules, n = r.periods || 4;
      addRec(T.rec, d.margin); addRec(d.home ? T.home : T.away, d.margin);
      if (k >= D.length - 5) addRec(T.last5, d.margin);
      T.gf += d.us; T.ga += d.them; T.line = X.addLines(T.line, c.team);
      c.byQ.us.forEach(function (v, i) {
        var t = c.byQ.them[i] || 0;
        if (!r.openEnded && i >= n) { T.otG.us += v; T.otG.them += t; return; }
        T.per.us[i] = (T.per.us[i] || 0) + v; T.per.them[i] = (T.per.them[i] || 0) + t; T.per.n[i] = (T.per.n[i] || 0) + 1;
        T.pers++; if (!t) T.shutPer++;
      });
      if (d.ot) { T.otG.n++; addRec(T.otRec, d.margin); }
      T.fo.w += c.fo.w; T.fo.l += c.fo.l; T.draws.w += c.draws.w; T.draws.l += c.draws.l;
      T.clears.y += c.clears.y; T.clears.n += c.clears.n; T.oppSog += c.oppSog;
      T.emoUp += c.emo.upG; T.emoDown += c.emo.downG; T.fpg += d.fpg; T.unast += d.unast;
      if (Math.abs(d.margin) === 1) addRec(T.oneGoal, d.margin);
      if (d.margin >= 5) T.bigW++;
      if (d.margin <= -5) T.bigL++;
      if (d.half) addRec(d.half.us > d.half.them ? T.leadHalf : d.half.us < d.half.them ? T.trailHalf : T.tiedHalf, d.margin);
      if (d.first) addRec(d.first === 'us' ? T.first : T.oppFirst, d.margin);
      if (d.margin > 0 && d.maxDef > 0) T.comebacks++;
      if (d.margin < 0 && d.maxLead > 0) T.blown++;
      T.changes += c.lead.changes; T.ties += c.lead.ties;
      if (d.run.us && (!T.runUs || d.run.us > T.runUs.n)) T.runUs = { n: d.run.us, d: d };
      if (d.run.them && (!T.runThem || d.run.them > T.runThem.n)) T.runThem = { n: d.run.them, d: d };
      T.toUs += c.timeouts.us.length; T.toThem += c.timeouts.them.length;
      var st = d.st, hadOT = false;
      st.periods.forEach(function (x, i) {
        if (!r.openEnded && i >= n) { T.ppOT = addP(T.ppOT, x); hadOT = true; return; }
        T.pp[i] = addP(T.pp[i], x); T.ppN[i] = (T.ppN[i] || 0) + 1;
      });
      if (hadOT) T.otN++;
      ['ahead', 'level', 'behind'].forEach(function (k) { T.state[k] += st.state[k]; });
      T.pk.pens += st.pk.pens; T.pk.ga += st.pk.ga; T.pk.killed += st.pk.killed; T.scorers += st.scorers;
      st.pens.forEach(function (x) {
        var k = x.w || (ctx_girls(r) ? { g: 'Green card', y: 'Yellow card', r: 'Red card' }[x.v] || 'Card' : 'Not recorded'), m = ctx_girls(r) ? 0 : +x.v || 0;
        var t = T.penTypes[k] || (T.penTypes[k] = { n: 0, min: 0, who: {} }); t.n++; t.min += m;
        if (x.p) { t.who[x.p] = (t.who[x.p] || 0) + 1; var ps = P[x.p] || (P[x.p] = blankPlayer()), pt = ps.penTypes[k] || (ps.penTypes[k] = { n: 0, min: 0 }); pt.n++; pt.min += m; }
      });
      c.flow.forEach(function (f) {
        if (f.tm !== 'us' || !f.p) return;
        var m = (f.us - 1) - f.them, ps = P[f.p] || (P[f.p] = blankPlayer());
        ps.state[m > 0 ? 'ahead' : m < 0 ? 'behind' : 'level']++;
      });

      var played = {};
      (d.g.roster || []).forEach(function (p) { played[p.id] = true; });
      Object.keys(c.lines).forEach(function (id) { played[id] = true; });
      Object.keys(played).forEach(function (id) {
        var s = P[id] || (P[id] = blankPlayer()), l = c.lines[id] || X.emptyLine(), imp = X.gameScore(l), pts = X.pts(l), gk = c.goalies[id];
        s.gp++; s.line = X.addLines(s.line, l); s.impSum += imp;
        s.games.push({ d: d, line: l, imp: imp, goalie: !!gk });
        if (l.g >= 3) s.hat++;
        if (pts >= 2) s.multi++;
        [['g', l.g], ['a', l.a], ['pts', pts], ['sh', l.sh], ['gb', l.gb], ['ct', l.ct], ['fow', l.fow], ['dc', l.dc], ['sv', l.sv], ['imp', imp]].forEach(function (h) {
          var was = s.highs[h[0]];
          if (h[1] > 0 && (!was || h[1] > was.v)) s.highs[h[0]] = { v: h[1], d: d };
        });
        if (d.gwg === id) s.gwg++;
        if (gk) {
          var G = s.gk || (s.gk = { gp: 0, rec: emptyRec(), sv: 0, ga: 0, gq: 0, games: [] });
          G.gp++; G.sv += gk.sv; G.ga += gk.ga; G.gq += gk.gq;
          if (d.dec === id) addRec(G.rec, d.margin);
          G.games.push({ d: d, sv: gk.sv, ga: gk.ga, gq: gk.gq });
        }
      });
      c.flow.forEach(function (f, i) {
        if (f.tm !== 'us' || !f.p || !P[f.p]) return;
        var s = P[f.p];
        if (!r.openEnded && f.q > n) s.ot++; else s.byQ[f.q - 1] = (s.byQ[f.q - 1] || 0) + 1;
        if (i === 0) s.firsts++;
        if (!f.a) { s.unast++; return; }
        s.astBy[f.a] = (s.astBy[f.a] || 0) + 1;
        if (P[f.a]) P[f.a].astTo[f.p] = (P[f.a].astTo[f.p] || 0) + 1;
        conn[f.a + '>' + f.p] = (conn[f.a + '>' + f.p] || 0) + 1;
      });
    });
    // Streak: the run of the same result back from the latest game.
    if (D.length) {
      var last = D[D.length - 1].wl, run = 0;
      for (var i = D.length - 1; i >= 0 && D[i].wl === last; i--) run++;
      T.streak = last + run;
    }
    var byOpp = {}, opponents = [];
    D.forEach(function (d) {
      var key = oppKey(d.g.opponent), o = byOpp[key];
      if (!o) { o = byOpp[key] = { name: d.g.opponent || 'Opponent', games: [], rec: emptyRec(), gf: 0, ga: 0, nums: {} }; opponents.push(o); }
      o.games.push(d); addRec(o.rec, d.margin); o.gf += d.us; o.ga += d.them;
      Object.keys(d.c.opp).forEach(function (num) { if (num) o.nums[num] = (o.nums[num] || 0) + d.c.opp[num].g; });
    });
    opponents.sort(function (a, b) { return b.games.length - a.games.length || (a.name < b.name ? -1 : 1); });
    var pairs = Object.keys(conn).map(function (k) { var x = k.split('>'); return { a: x[0], p: x[1], n: conn[k] }; })
      .sort(function (a, b) { return b.n - a.n; });
    return { details: D, team: T, players: P, opponents: opponents, conn: pairs };
  }

  // =====================================================================================
  // Formatting and charts
  // =====================================================================================
  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function ok(n) { return n !== null && n !== undefined && !isNaN(n) && isFinite(n); }
  function f1(n) { return ok(n) ? (Math.round(n * 10) / 10).toFixed(1) : '—'; }
  function per(n, gp) { return gp ? f1(n / gp) : '—'; }
  function ratio(n, d) { return d ? n / d : null; }
  function pc(r) { return ok(r) ? (r * 100 >= 99.95 ? '100' : (r * 100).toFixed(1)) : '—'; }
  function pcs(r) { return ok(r) ? pc(r) + '%' : '—'; }
  function sv3(sv, ga) { return X.fmtSv(sv, ga); }
  function sgn(n) { return ok(n) ? (n > 0 ? '+' + n : String(n)) : '—'; }
  function sgn1(n) { return ok(n) ? (n > 0 ? '+' : '') + f1(n) : '—'; }
  function rec(o) { return o.w + '–' + o.l + (o.t ? '–' + o.t : ''); }
  function anyRec(o) { return o.w + o.l + o.t ? rec(o) : '—'; }
  function wm(w, l) { return w + '–' + l; }
  function ord(n) { var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function shortDate(iso) { var p = String(iso || '').split('-'); return p.length < 3 ? '' : MON[+p[1] - 1] + ' ' + +p[2]; }
  function vs(g) { return (g.homeAway === 'away' ? '@ ' : 'vs ') + (g.opponent || 'Opponent'); }
  function shortOpp(g) { return (g.homeAway === 'away' ? '@' : '') + (g.opponent || 'Opp').slice(0, 9); }
  function result(d) { return d.wl + ' ' + d.us + '–' + d.them; }
  function gameLab(d) { return vs(d.g) + ', ' + shortDate(d.g.date); }
  function link(ctx, hash) { return ctx.link ? ' class="tap" data-a="go" data-x="' + hash + '"' : ''; }
  function linkCls(ctx, hash, cls) { return ctx.link ? ' class="tap ' + cls + '" data-a="go" data-x="' + hash + '"' : ' class="' + cls + '"'; }
  function pTag(ctx, p) { return '<span class="sx-jr">' + esc(ctx.jersey(p)) + '</span>' + esc(ctx.name(p)); }
  function who(ctx, id) { var p = ctx.find(id); return p ? pTag(ctx, p) : '<span class="sx-jr">?</span>Player'; }

  function sheet(ctx, title, right, body, cls) {
    return '<section class="sx lxs' + (cls ? ' ' + cls : '') + '"><header class="sx-hd">' + (ctx.logo ? '<img class="sx-logo" src="' + esc(ctx.logo) + '" alt="">' : '') +
      '<div class="sx-title"><div class="sx-eye">' + esc(ctx.teamName) + ' · ' + esc(ctx.season) + ' · ' + esc(ctx.filter) + '</div><h1>' + title + '</h1></div><div class="sx-meta">' + (right || '') + '</div></header>' + body + '</section>';
  }
  function none(ctx, title) {
    return sheet(ctx, title, '', '<p class="sx-none">No finished games' + (ctx.filter !== 'All games' ? ' match this filter' : '') + ' yet. Scrimmages only count under their own filter.</p>');
  }
  function h2(t, small) { return '<h2>' + t + (small ? ' <small>' + small + '</small>' : '') + '</h2>'; }
  function kpis(list) {
    return '<div class="sx-kpis">' + list.map(function (k) {
      return '<div' + (k[2] ? ' class="' + k[2] + '"' : '') + '><b>' + k[0] + '</b><span>' + k[1] + '</span>' + (k[3] ? '<em>' + k[3] + '</em>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function dl(rows, cls) {
    return '<dl class="sx-dl' + (cls ? ' ' + cls : '') + '">' + rows.filter(Boolean).map(function (r) {
      return '<div><dt>' + r[0] + (r[2] ? '<small>' + r[2] + '</small>' : '') + '</dt><dd>' + r[1] + '</dd></div>';
    }).join('') + '</dl>';
  }
  function bar(frac, cls) {
    var w = Math.max(0, Math.min(1, frac || 0)) * 100;
    return '<span class="sx-bar' + (cls ? ' ' + cls : '') + '"><i style="width:' + w.toFixed(1) + '%"></i></span>';
  }
  // A percentage row: label, bar, value and made-of.
  function pctRow(lab, m, a, cls) {
    return '<div class="sx-shot lxs-pr' + (cls ? ' ' + cls : '') + '"><span class="lab">' + lab + '</span>' + bar(a ? m / a : 0, 'shot') +
      '<span class="v"><b>' + (a ? pc(m / a) + '%' : '—') + '</b><small>' + m + '/' + a + '</small></span></div>';
  }
  // A stacked bar with its key: parts [[value, class, label]].
  function mix(parts, emptyText) {
    var tot = 0; parts.forEach(function (p) { tot += p[0]; });
    if (!tot) return '<p class="sx-none">' + (emptyText || 'Nothing yet.') + '</p>';
    return '<div class="sx-mix lxs-mix">' + parts.map(function (p) { return p[0] ? '<i class="' + p[1] + '" style="width:' + (p[0] / tot * 100).toFixed(1) + '%" title="' + esc(p[2]) + '"></i>' : ''; }).join('') + '</div>' +
      '<div class="sx-key lxs-key">' + parts.map(function (p) { return p[0] ? '<span><i class="' + p[1] + '"></i>' + esc(p[2]) + ' ' + Math.round(p[0] / tot * 100) + '% <small>(' + p[0] + ')</small></span>' : ''; }).join('') + '</div>';
  }

  // Game Score (js/lax-core.js) as a colored chip, rated like basketball's.
  var IMP_BANDS = X.GS_SCALE.map(function (r) { return [r[0], r[2], r[1]]; });
  function impBand(v) { for (var i = 0; i < IMP_BANDS.length; i++) if (v >= IMP_BANDS[i][0]) return IMP_BANDS[i]; return IMP_BANDS[IMP_BANDS.length - 1]; }
  function impChip(v, lab) {
    if (!ok(v)) return '—';
    var b = impBand(v);
    return '<span class="gsv gs-' + b[1] + '" title="' + b[2] + '">' + f1(v) + '</span>' + (lab ? ' <small class="gsl">' + b[2] + '</small>' : '');
  }
  function impScale(list) {
    var dist = {}, max = 1;
    list.forEach(function (v) { var b = impBand(v)[1]; dist[b] = (dist[b] || 0) + 1; });
    IMP_BANDS.forEach(function (b) { max = Math.max(max, dist[b[1]] || 0); });
    return '<div class="sx-gscale">' + IMP_BANDS.map(function (b, i) {
      var n = dist[b[1]] || 0, range = i === 0 ? b[0] + '–100' : b[0] + '–' + (IMP_BANDS[i - 1][0] - 1);
      return '<div class="row"><span class="gsv gs-' + b[1] + '">' + range + '</span><span class="lab">' + b[2] + '</span><span class="trk"><i class="gs-' + b[1] + '" style="width:' +
        (n / max * 100).toFixed(1) + '%"></i></span><b>' + n + '</b><small>' + (list.length ? Math.round(n / list.length * 100) + '%' : '') + '</small></div>';
    }).join('') + '</div>';
  }
  var IMP_NOTE = 'Game Score rates a player’s game from 0 to 100, like basketball’s: 40 is an even game, and every point of good plays adds 7. ' +
    'Goals start at 1, assists and caused turnovers at 0.85, saves 0.65, draw controls 0.45, ground balls 0.4, faceoff wins 0.35, each worth a little less the more there are. ' +
    'Missed shots start at −0.25, turnovers −0.5, faceoff losses −0.2, goals against −0.3 (goalie in net), each costing a little more the more there are; ' +
    'a penalty minute is −0.4, a green card −0.25, yellow −1, red −3. Ratings: 85+ Outstanding, 70 Excellent, 55 Good, 40 Average, 20 Below Average, under 20 Poor.';

  function impNote(ctx) { return '<p class="sx-foot">' + IMP_NOTE + '</p>' + (ctx && ctx.link ? '<p class="no-print"><button class="btn sm" data-a="go" data-x="#gamescore">How Game Score is worked out ›</button></p>' : ''); }
  // Line chart over games. series: [{ name, cls, vals: [number|null] }]. Gaps (null) break the line.
  function lineChart(labels, series, o) {
    o = o || {};
    var n = labels.length, all = [];
    if (!n) return '';
    series.forEach(function (s) { s.vals.forEach(function (v) { if (ok(v)) all.push(v); }); });
    if (!all.length) return '<p class="sx-none">Not enough data yet.</p>';
    var lo = o.min !== undefined ? o.min : Math.min.apply(null, all), hi = o.max !== undefined ? o.max : Math.max.apply(null, all);
    var raw = Math.max(hi - lo, 4) / 4, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), step = mag;
    [1, 2, 2.5, 5, 10].some(function (m) { step = m * mag; return step >= raw; });
    if (o.min === undefined) lo = Math.floor(lo / step) * step;
    if (o.max === undefined) hi = lo + Math.ceil((hi - lo) / step) * step; else step = (hi - lo) / 4;
    var W = o.w || 720, H = o.h || 210, L = 40, R = 30, Tp = 16, B = 34;
    function x(i) { return n === 1 ? (L + W - R) / 2 : L + i * (W - L - R) / (n - 1); }
    function y(v) { return Tp + (hi - v) / (hi - lo || 1) * (H - Tp - B); }
    function fmt(v) { return o.fmt ? o.fmt(v) : String(Math.round(v)); }
    var s = ['<svg class="sx-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">'];
    for (var gv = lo; gv <= hi + 0.001; gv += step) {
      var gy = y(gv).toFixed(1);
      s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '" class="g"/><text x="' + (L - 6) + '" y="' + (+gy + 4) + '" class="ax" text-anchor="end">' + fmt(gv) + '</text>');
    }
    if (ok(o.avg)) {
      var ay = y(o.avg).toFixed(1);
      s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + ay + '" y2="' + ay + '" class="avg"/><text x="' + (W - R) + '" y="' + (+ay - 4) + '" class="ax avgt" text-anchor="end">avg ' + (o.fmt ? o.fmt(o.avg) : f1(o.avg)) + '</text>');
    }
    var every = Math.ceil(n / Math.max(3, Math.floor((W - L - R) / 62)));
    labels.forEach(function (lab, i) { if (!(i % every)) s.push('<text x="' + x(i).toFixed(1) + '" y="' + (H - 12) + '" class="xl" text-anchor="middle">' + esc(lab) + '</text>'); });
    series.forEach(function (se) {
      var seg = [], segs = [];
      se.vals.forEach(function (v, i) {
        if (!ok(v)) { if (seg.length) segs.push(seg); seg = []; return; }
        seg.push(x(i).toFixed(1) + ',' + y(v).toFixed(1));
      });
      if (seg.length) segs.push(seg);
      segs.forEach(function (sg) { s.push('<polyline points="' + sg.join(' ') + '" class="ln ' + se.cls + '"/>'); });
      se.vals.forEach(function (v, i) {
        if (!ok(v)) return;
        s.push('<circle cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3.6" class="pt ' + se.cls + '"/>');
        if (o.values) s.push('<text x="' + x(i).toFixed(1) + '" y="' + (y(v) - 7).toFixed(1) + '" class="vl ' + se.cls + '" text-anchor="middle">' + fmt(v) + '</text>');
      });
    });
    s.push('</svg>');
    if (series.length > 1 || o.legend) s.push('<div class="sx-key">' + series.map(function (se) { return '<span><i class="k ' + se.cls + '"></i>' + esc(se.name) + '</span>'; }).join('') + '</div>');
    return s.join('');
  }
  // Wins up, losses down: one column per game, height = goal difference.
  function marginBars(D, ctx) {
    var max = 4;
    D.forEach(function (d) { max = Math.max(max, Math.abs(d.margin)); });
    return '<div class="sx-mbars lxs-mb' + (D.length > 7 ? ' many' : '') + '">' + D.map(function (d) {
      var hgt = (Math.abs(d.margin) / max * 42).toFixed(1), up = d.margin >= 0;
      return '<div' + link(ctx, '#report/' + d.g.id) + '><i class="' + (up ? 'w' : 'l') + '" style="height:' + hgt + '%;' + (up ? 'bottom:50%' : 'top:50%') + '"><b>' +
        (d.margin > 0 ? '+' : '') + d.margin + '</b></i><span>' + esc(shortOpp(d.g)) + '<small>' + d.us + '–' + d.them + '</small></span></div>';
    }).join('') + '</div>';
  }
  // Ours and theirs side by side, by period.
  function periodBars(cols, ctx, unit) {
    var maxv = 0.5;
    cols.forEach(function (c) { maxv = Math.max(maxv, c.us, c.th); });
    return '<div class="sx-qs">' + cols.map(function (c) {
      var m = c.us - c.th;
      return '<div class="sx-q"><div class="bars"><i class="us" style="height:' + (c.us / maxv * 100).toFixed(1) + '%"><b>' + f1(c.us) + '</b></i>' +
        '<i class="th" style="height:' + (c.th / maxv * 100).toFixed(1) + '%"><b>' + f1(c.th) + '</b></i></div><span class="lab">' + c.lab + '</span>' +
        '<span class="m ' + (m >= 0 ? 'pos' : 'neg') + '">' + sgn1(m) + '</span>' + (c.note ? '<small>' + c.note + '</small>' : '') + '</div>';
    }).join('') + '<div class="sx-qkey"><span><i class="us"></i>' + esc(ctx.teamName) + '</span><span><i class="th"></i>Opponents</span>' + (unit ? '<small>' + unit + '</small>' : '') + '</div></div>';
  }
  // Horizontal bars per player for a few stats side by side (small multiples).
  function multiples(rows, cols) {
    var max = cols.map(function (c) { var m = 0; rows.forEach(function (r) { var v = c.v(r.s); if (v > m) m = v; }); return m || 1; });
    return '<div class="sx-mult lxs-mult" style="--cols:' + cols.length + '"><div class="hd"><span></span>' + cols.map(function (c) { return '<span>' + c.lab + '</span>'; }).join('') + '</div>' +
      rows.map(function (r) {
        return '<div class="row"><span class="who">' + r.label + '</span>' + cols.map(function (c, k) {
          var v = c.v(r.s);
          return '<span class="cell"><span class="trk"><i class="' + (c.cls || '') + '" style="width:' + (v / max[k] * 100).toFixed(1) + '%"></i></span><b>' + (c.fmt ? c.fmt(v) : f1(v)) + '</b></span>';
        }).join('') + '</div>';
      }).join('') + '</div>';
  }
  // A list with a bar per row, relative to the biggest.
  function hbars(rows, cls) {
    var max = 0;
    rows.forEach(function (r) { max = Math.max(max, r.v); });
    return '<div class="lxs-hb">' + rows.map(function (r) {
      return '<div' + (r.attrs || '') + '><span class="who">' + r.label + '</span><span class="trk"><i class="' + (cls || '') + '" style="width:' + (max ? r.v / max * 100 : 0).toFixed(1) + '%"></i></span><b>' + (r.show || r.v) + '</b></div>';
    }).join('') + '</div>';
  }
  // Columns per game (e.g. a player's points), with the season average as a dashed line.
  function spark(ctx, items, avg, cls) {
    var max = 1;
    items.forEach(function (it) { max = Math.max(max, it.v); });
    return '<div class="sx-spark">' + (ok(avg) ? '<span class="avg" style="bottom:' + (avg / max * 100).toFixed(1) + '%" title="Average ' + f1(avg) + '"></span>' : '') + items.map(function (it) {
      return '<div' + (it.hash ? link(ctx, it.hash) : '') + '><i class="' + (it.cls || cls || '') + '" style="height:' + (it.v / max * 100).toFixed(1) + '%"><b>' + (it.show !== undefined ? it.show : it.v) + '</b></i><span>' + esc(it.lab) + '</span></div>';
    }).join('') + '</div>';
  }
  // Shots per game (x) against shooting % (y); dot size = points per game.
  function scatter(rows, ctx) {
    var pts = rows.filter(function (r) { return r.s.gp && r.s.line.sh >= 5; }).map(function (r) {
      return { p: r.p, x: r.s.line.sh / r.s.gp, y: r.s.line.g / r.s.line.sh * 100, z: X.pts(r.s.line) / r.s.gp };
    });
    if (pts.length < 2) return '';
    var W = 720, H = 280, L = 44, R = 16, Tp = 16, B = 36;
    var xmax = Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.x; })) + 1), zmax = Math.max.apply(null, pts.map(function (p) { return p.z; })) || 1;
    var ylo = Math.max(0, Math.floor(Math.min.apply(null, pts.map(function (p) { return p.y; })) / 10) * 10 - 5);
    var yhi = Math.min(100, Math.max(Math.ceil(Math.max.apply(null, pts.map(function (p) { return p.y; })) / 10) * 10 + 5, ylo + 20));
    function x(v) { return L + v / xmax * (W - L - R); }
    function y(v) { return Tp + (yhi - v) / (yhi - ylo) * (H - Tp - B); }
    var s = ['<svg class="sx-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img">'], k;
    for (k = Math.ceil(ylo / 10) * 10; k <= yhi; k += 10) s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(k).toFixed(1) + '" y2="' + y(k).toFixed(1) + '" class="g"/><text x="' + (L - 6) + '" y="' + (y(k) + 4).toFixed(1) + '" class="ax" text-anchor="end">' + k + '%</text>');
    for (k = 0; k <= xmax; k += Math.max(1, Math.round(xmax / 6))) s.push('<text x="' + x(k).toFixed(1) + '" y="' + (H - 18) + '" class="ax" text-anchor="middle">' + k + '</text>');
    s.push('<text x="' + ((L + W - R) / 2) + '" y="' + (H - 3) + '" class="ax ttl" text-anchor="middle">Shots per game →</text>');
    s.push('<text x="12" y="' + ((Tp + H - B) / 2) + '" class="ax ttl" text-anchor="middle" transform="rotate(-90 12 ' + ((Tp + H - B) / 2) + ')">Shooting % →</text>');
    pts.sort(function (a, b) { return b.z - a.z; }).forEach(function (p) {
      var r = 7 + p.z / zmax * 13;
      s.push('<circle cx="' + x(p.x).toFixed(1) + '" cy="' + y(p.y).toFixed(1) + '" r="' + r.toFixed(1) + '" class="dot"/><text x="' + x(p.x).toFixed(1) + '" y="' + (y(p.y) + 4).toFixed(1) + '" class="dl" text-anchor="middle">' + esc(ctx.jersey(p.p)) + '</text>');
    });
    s.push('</svg>');
    return s.join('') + '<p class="sx-foot" style="margin-top:0.2rem">Up = finishes more of their shots, right = shoots more, bigger dot = more points a game. Players with 5+ shots.</p>';
  }

  // Players with games under the filter: the roster first, then anyone else who played (off the roster now).
  function rosterRows(S, ctx) {
    var seen = {}, rows = [];
    (ctx.players || []).forEach(function (p) { seen[p.id] = true; if (S.players[p.id] && S.players[p.id].gp) rows.push({ p: p, s: S.players[p.id] }); });
    Object.keys(S.players).forEach(function (id) {
      if (seen[id] || !S.players[id].gp) return;
      var p = ctx.find(id); if (p) rows.push({ p: p, s: S.players[id] });
    });
    return rows;
  }
  function avgImp(s) { return s && s.gp ? s.impSum / s.gp : null; }
  function foPct(l) { return l.fow + l.fol ? l.fow / (l.fow + l.fol) : null; }
  function svPct(sv, ga) { return sv + ga ? sv / (sv + ga) : null; }
  function teamLabel(T, ctx) { return ctx.girls ? 'Draws' : 'Faceoffs'; }
  function periodName(ctx, i) { return X.periodLabel(i + 1, ctx.rules); }

  // =====================================================================================
  // Overview: what Stats opens on
  // =====================================================================================
  function overviewSheet(S, ctx) {
    var T = S.team, n = T.n, l = T.line, h = [];
    if (!n) return none(ctx, 'Overview');
    var pos = ctx.girls ? T.draws : T.fo;
    h.push(kpis([
      [rec(T.rec), 'Record', 'big'], [rec(T.last5), 'Last ' + Math.min(5, n)], [T.streak || '—', 'Streak'],
      [per(T.gf, n), 'Goals / game'], [per(T.ga, n), 'Allowed / game'], [sgn1((T.gf - T.ga) / n), 'Margin / game', T.gf >= T.ga ? 'pos' : 'neg'],
      [pcs(ratio(l.g, l.sh)), 'Shooting'], [sv3(l.sv, T.ga), 'Save %'], [pcs(ratio(pos.w, pos.w + pos.l)), ctx.girls ? 'Draw controls' : 'Faceoffs']
    ]));
    var rows = rosterRows(S, ctx);
    function card(lab, unit, fn, fmt, chip) {
      var list = rows.filter(function (r) { return ok(fn(r.s)) && fn(r.s) > 0; }).sort(function (a, b) { return fn(b.s) - fn(a.s); }).slice(0, 3), top = list.length ? fn(list[0].s) : 1;
      return '<div class="sx-ldr ov' + (chip ? ' gs' : '') + '"><h3>' + lab + ' <small>' + unit + '</small></h3>' + (list.length ? '<ol>' + list.map(function (r) {
        var v = fn(r.s);
        return '<li' + link(ctx, '#player/' + r.p.id) + '>' + pTag(ctx, r.p) + '<b>' + (chip ? impChip(v) : fmt ? fmt(v) : f1(v)) + '</b><i class="lbar" style="width:' + (v / top * 100).toFixed(1) + '%"></i></li>';
      }).join('') + '</ol>' : '<p class="sx-none">—</p>') + '</div>';
    }
    h.push(h2('Leaders', 'per game · tap a player for their page') + '<div class="sx-ldrs ov">' +
      card('Game Score', 'avg', avgImp, null, true) +
      card('Points', 'per game', function (s) { return X.pts(s.line) / s.gp; }) +
      card('Goals', 'per game', function (s) { return s.line.g / s.gp; }) +
      card('Assists', 'per game', function (s) { return s.line.a / s.gp; }) +
      card('Ground balls', 'per game', function (s) { return s.line.gb / s.gp; }) +
      card('Caused turnovers', 'per game', function (s) { return s.line.ct / s.gp; }) +
      (ctx.girls ? card('Draw controls', 'per game', function (s) { return s.line.dc / s.gp; })
        : card('Faceoffs', 'won, 10+ taken', function (s) { return s.line.fow + s.line.fol >= 10 ? foPct(s.line) : null; }, pcs)) +
      card('Saves', 'per game in goal', function (s) { return s.gk && s.gk.gp ? s.gk.sv / s.gk.gp : null; }) + '</div>');
    h.push(h2('Game by game', 'goal difference · wins up, losses down') + marginBars(S.details, ctx));
    var best = [];
    rows.forEach(function (r) { r.s.games.forEach(function (x) { best.push({ p: r.p, x: x }); }); });
    best.sort(function (a, b) { return b.x.imp - a.x.imp; });
    h.push('<div class="sx-cols"><div>' + h2('Recent games') + '<table class="sx-t ov-games"><tbody>' + S.details.slice(-6).reverse().map(function (d) {
      var tops = topScorers(d, ctx, 2);
      return '<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l ov-wl ' + (d.wl === 'W' ? 'pos' : 'neg') + '">' + d.wl + '</td><td class="l nm">' + esc(vs(d.g)) +
        '</td><td class="b">' + d.us + '–' + d.them + '</td><td class="l dim">' + tops + '</td></tr>';
    }).join('') + '</tbody></table></div>');
    h.push('<div>' + h2('Best games', 'highest Game Score') + (best.length ? '<table class="sx-t ov-games"><tbody>' + best.slice(0, 6).map(function (b) {
      var x = b.x.line;
      return '<tr' + link(ctx, '#report/' + b.x.d.g.id) + '><td class="l">' + impChip(b.x.imp) + '</td><td class="l nm">' + pTag(ctx, b.p) + '</td><td class="l dim">' + esc(gameLab(b.x.d)) + '</td><td class="dim">' + lineText(x, b.x.goalie) + '</td></tr>';
    }).join('') + '</tbody></table>' : '<p class="sx-none">—</p>') + '</div></div>');
    var byImp = rows.slice().sort(function (a, b) { return avgImp(b.s) - avgImp(a.s); });
    h.push(h2('Players', 'per game · best Game Score first') + '<div class="tw"><table class="sx-t ov-pl"><thead><tr><th class="l">Player</th><th>GP</th><th class="l">Game Score</th><th>G</th><th>A</th><th>PTS</th><th>GB</th><th>CT</th></tr></thead><tbody>' +
      byImp.map(function (r) {
        var s = r.s;
        return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td><td>' + s.gp + '</td><td class="l">' + impChip(avgImp(s), true) + '</td><td>' + per(s.line.g, s.gp) + '</td><td>' +
          per(s.line.a, s.gp) + '</td><td class="b">' + per(X.pts(s.line), s.gp) + '</td><td>' + per(s.line.gb, s.gp) + '</td><td>' + per(s.line.ct, s.gp) + '</td></tr>';
      }).join('') + '</tbody></table></div>');
    var all = [];
    rows.forEach(function (r) { r.s.games.forEach(function (x) { all.push(x.imp); }); });
    h.push(h2('Game Score scale', 'how every player’s games rated') + impScale(all) + impNote(ctx));
    return sheet(ctx, 'Overview', '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }
  function lineText(l, goalie) {
    var b = [];
    if (l.g) b.push(l.g + ' G'); if (l.a) b.push(l.a + ' A'); if (l.gb) b.push(l.gb + ' GB'); if (l.ct) b.push(l.ct + ' CT');
    if (l.fow + l.fol) b.push(l.fow + '/' + (l.fow + l.fol) + ' FO'); if (l.dc) b.push(l.dc + ' DC');
    if (goalie) b.push(l.sv + ' SV, ' + l.ga + ' GA');
    return b.join(' · ') || '—';
  }
  function topScorers(d, ctx, k) {
    var c = d.c, ids = Object.keys(c.lines).filter(function (id) { return X.pts(c.lines[id]) > 0; })
      .sort(function (a, b) { return X.pts(c.lines[b]) - X.pts(c.lines[a]) || c.lines[b].g - c.lines[a].g; }).slice(0, k || 2);
    return ids.map(function (id) { var p = ctx.find(id), l = c.lines[id]; return esc(p ? ctx.name(p) : 'Player') + ' ' + [l.g ? l.g + 'G' : '', l.a ? l.a + 'A' : ''].filter(Boolean).join(' '); }).join(', ');
  }

  // =====================================================================================
  // Team
  // =====================================================================================
  // Every stat by period over the season (sums from each game's story), the best period for each line shaded.
  function periodTable(T, ctx) {
    var cols = T.pp.map(function (x, i) { return { lab: periodName(ctx, i), x: x, n: T.ppN[i] }; });
    if (T.ppOT) cols.push({ lab: 'OT', x: T.ppOT, n: T.otN });
    if (!cols.length) return '';
    var tot = null; cols.forEach(function (c) { tot = tot ? (function () { var o = {}; for (var k in tot) o[k] = tot[k] + c.x[k]; return o; })() : c.x; });
    function frac(m, a, f) { return { v: a ? m / a : null, show: a ? f : '–' }; }
    var rows = [
      ['Goals', function (p) { return { v: p.g, show: p.g }; }], ['Goals against', function (p) { return { v: p.ga, show: p.ga }; }, true],
      ['Shots', function (p) { return { v: p.sh, show: p.sh }; }], ['Shots on goal', function (p) { return { v: p.sog, show: p.sog }; }],
      ['Shooting %', function (p) { return frac(p.g, p.sh, pcs(ratio(p.g, p.sh))); }],
      ['Saves', function (p) { return { v: p.sv, show: p.sv }; }], ['Save %', function (p) { return frac(p.sv, p.sv + p.ga, sv3(p.sv, p.ga)); }],
      ['Ground balls', function (p) { return { v: p.gb, show: p.gb }; }], ['Caused turnovers', function (p) { return { v: p.ct, show: p.ct }; }],
      ['Turnovers', function (p) { return { v: p.to, show: p.to }; }, true],
      ctx.girls ? ['Draws', function (p) { return frac(p.dcw, p.dcw + p.dcl, wm(p.dcw, p.dcl) + ' <small>' + pcs(ratio(p.dcw, p.dcw + p.dcl)) + '</small>'); }]
        : ['Faceoffs', function (p) { return frac(p.fow, p.fow + p.fol, wm(p.fow, p.fol) + ' <small>' + pcs(ratio(p.fow, p.fow + p.fol)) + '</small>'); }],
      ['Clears', function (p) { return frac(p.cly, p.cly + p.cln, p.cly + '/' + (p.cly + p.cln) + ' <small>' + pcs(ratio(p.cly, p.cly + p.cln)) + '</small>'); }],
      ['Man-up goals', function (p) { return { v: p.emog, show: p.emog }; }], ['Man-down goals against', function (p) { return { v: p.emoga, show: p.emoga }; }, true],
      ctx.girls ? ['Cards', function (p) { return { v: p.cards, show: p.cards }; }, true] : ['Penalty minutes', function (p) { return { v: p.pim, show: p.pim ? X.fmtMin(p.pim) : '0:00' }; }, true],
      ['Timeouts (ours)', function (p) { return { v: null, show: p.toUs }; }], ['Timeouts (theirs)', function (p) { return { v: null, show: p.toThem }; }]
    ];
    var h = '<div class="tw"><table class="sx-t lrg-pt"><thead><tr><th class="l"></th>' + cols.map(function (c) { return '<th>' + c.lab + '</th>'; }).join('') + '<th>Season</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      var vals = cols.map(function (c) { return r[1](c.x); }), best = null;
      vals.forEach(function (v) { if (ok(v.v) && (best === null || (r[2] ? v.v < best : v.v > best))) best = v.v; });
      var nums = vals.filter(function (v) { return ok(v.v); }), same = nums.every(function (v) { return v.v === nums[0].v; });
      h += '<tr><td class="l">' + r[0] + '</td>' + vals.map(function (v) { return '<td' + (!same && ok(v.v) && v.v === best ? ' class="best"' : '') + '>' + v.show + '</td>'; }).join('') + '<td class="b">' + r[1](tot).show + '</td></tr>';
    });
    return h + '</tbody></table></div><p class="sx-foot">Season totals in each period (overtime together). Shaded: the best period for each line.</p>';
  }
  function penTypeList(types, ctx, girls) {
    var keys = Object.keys(types).sort(function (a, b) { return types[b].n - types[a].n; });
    if (!keys.length) return '<p class="sx-none">None yet.</p>';
    return hbars(keys.slice(0, 8).map(function (k) {
      var t = types[k];
      return { v: t.n, label: esc(k), show: t.n + (girls || !t.min ? '' : ' <small>' + X.fmtMin(t.min) + '</small>') };
    }), 'c');
  }
  function teamSheet(S, ctx) {
    var T = S.team, n = T.n, l = T.line, D = S.details, h = [];
    if (!n) return none(ctx, 'Team');
    var pos = ctx.girls ? T.draws : T.fo, clr = T.clears;
    h.push(kpis([
      [rec(T.rec), 'Record', 'big'], [rec(T.home), 'Home'], [rec(T.away), 'Away'], [T.streak || '—', 'Streak'], [rec(T.last5), 'Last ' + Math.min(5, n)],
      [per(T.gf, n), 'Goals / game'], [per(T.ga, n), 'Allowed / game'], [sgn1((T.gf - T.ga) / n), 'Margin / game', T.gf >= T.ga ? 'pos' : 'neg'],
      [per(l.sh, n), 'Shots / game'], [sv3(l.sv, T.ga), 'Save %']
    ]));
    // Goals by period.
    var cols = [];
    T.per.us.forEach(function (v, i) { cols.push({ lab: periodName(ctx, i), us: v / T.per.n[i], th: T.per.them[i] / T.per.n[i] }); });
    if (T.otG.n) cols.push({ lab: 'OT', us: T.otG.us / T.otG.n, th: T.otG.them / T.otG.n, note: T.otG.n + ' game' + (T.otG.n > 1 ? 's' : '') });
    h.push(h2('Goals by ' + ((ctx.rules && ctx.rules.periods) === 2 ? 'half' : 'quarter'), 'average a game') + periodBars(cols, ctx));
    h.push(h2('By period', 'every stat, all season') + periodTable(T, ctx));
    h.push(h2('Game by game', 'goal difference · wins up, losses down') + marginBars(D, ctx));
    var labs = D.map(function (d) { return shortOpp(d.g); });
    h.push('<div class="sx-cols"><div>' + h2('Goals by game') + lineChart(labs, [
      { name: ctx.teamName, cls: 'a', vals: D.map(function (d) { return d.us; }) },
      { name: 'Opponents', cls: 'b', vals: D.map(function (d) { return d.them; }) }], { min: 0, w: 420, h: 240 }) + '</div>');
    h.push('<div>' + h2('Percentages by game') + lineChart(labs, [
      { name: 'Shooting', cls: 'a', vals: D.map(function (d) { var t = d.c.team; return t.sh ? t.g / t.sh * 100 : null; }) },
      { name: 'Save %', cls: 'c', vals: D.map(function (d) { var t = d.c.team; return t.sv + d.them ? t.sv / (t.sv + d.them) * 100 : null; }) },
      { name: ctx.girls ? 'Draws' : 'Faceoffs', cls: 'd', vals: D.map(function (d) { var x = ctx.girls ? d.c.draws : d.c.fo; return x.w + x.l ? x.w / (x.w + x.l) * 100 : null; }) }],
      { min: 0, max: 100, w: 420, h: 240, fmt: function (v) { return Math.round(v) + '%'; } }) + '</div></div>');

    // Offense.
    h.push('<div class="sx-cols"><div>' + h2('Offense') + pctRow('SH%', l.g, l.sh) + pctRow('ON GOAL', l.sog, l.sh) + pctRow('FINISH', l.g, l.sog) + dl([
      ['Goals / game', per(T.gf, n)], ['Shots / game', per(l.sh, n)], ['Shots on goal / game', per(l.sog, n)],
      ['Shooting %', pcs(ratio(l.g, l.sh)), 'goals ÷ shots'], ['On-goal %', pcs(ratio(l.sog, l.sh)), 'shots on goal ÷ shots'],
      ['Finishing on goal', pcs(ratio(l.g, l.sog)), 'goals ÷ shots on goal (their save % is the rest)'],
      ['Assisted goals', pcs(ratio(l.a, l.g)), l.a + ' of ' + l.g], ['Unassisted goals', String(T.unast)],
      ['Different scorers / game', per(T.scorers, n)],
      ['Goals while ahead', String(T.state.ahead)], ['Goals while level', String(T.state.level)], ['Goals while behind', String(T.state.behind)],
      ['Man-up goals', T.emoUp + ' <small>' + per(T.emoUp, n) + ' a game</small>'],
      ctx.girls ? ['Free-position goals', T.fpg + ' <small>of ' + l.fpa + ' tries</small>'] : null,
      ['Off the post', String(l.post)], ['Blocked', String(l.blk)]
    ]) + '</div>');
    h.push('<div>' + h2('How our shots ended') + mix([[l.g, 'o-g', 'Goal'], [l.sog - l.g, 'o-sv', 'Saved'], [l.wide, 'o-w', 'Wide'], [l.post, 'o-p', 'Post'], [l.blk, 'o-b', 'Blocked']], 'No shots yet.') +
      h2('How our goals came') + mix([[l.a, 'o-g', 'Assisted'], [T.unast, 'o-sv', 'Unassisted']], 'No goals yet.') +
      mix([[T.state.ahead, 'o-g', 'While ahead'], [T.state.level, 'o-w', 'While level'], [T.state.behind, 'o-sv', 'While behind']], '') +
      mix([[l.g - T.emoUp - (ctx.girls ? T.fpg : 0), 'o-g', 'Even strength'], [T.emoUp, 'o-up', 'Man-up']].concat(ctx.girls ? [[T.fpg, 'o-fp', 'Free position']] : []), '') +
      h2('Where the goals come from', 'share of our goals') + mix(rosterRows(S, ctx).filter(function (r) { return r.s.line.g; }).sort(function (a, b) { return b.s.line.g - a.s.line.g; }).slice(0, 6)
        .map(function (r, i) { return [r.s.line.g, 'o-s' + i, '#' + ctx.jersey(r.p) + ' ' + ctx.name(r.p)]; }).concat([[l.g - top6(S, ctx), 'o-rest', 'Everyone else']]), 'No goals yet.') + '</div></div>');

    // Possession and defense.
    h.push('<div class="sx-cols"><div>' + h2('Possession') + pctRow(ctx.girls ? 'DRAW' : 'FO', pos.w, pos.w + pos.l) + pctRow('CLEAR', clr.y, clr.y + clr.n) + dl([
      [ctx.girls ? 'Draw controls' : 'Faceoffs', wm(pos.w, pos.l) + ' <small>' + pcs(ratio(pos.w, pos.w + pos.l)) + '</small>'],
      [ctx.girls ? 'Draw controls / game' : 'Faceoff wins / game', per(pos.w, n)],
      ['Ground balls / game', per(l.gb, n)], ['Caused turnovers / game', per(l.ct, n)], ['Turnovers / game', per(l.to, n)],
      ['Takeaway margin', sgn1((l.ct - l.to) / n), 'caused turnovers − turnovers, a game'],
      ['Clears', clr.y + '/' + (clr.y + clr.n) + ' <small>' + pcs(ratio(clr.y, clr.y + clr.n)) + '</small>'],
      ['Timeouts / game', per(T.toUs, n), 'opponents: ' + per(T.toThem, n)]
    ]) + '</div>');
    h.push('<div>' + h2('Defense') + pctRow('SAVE', l.sv, l.sv + T.ga) + dl([
      ['Allowed / game', per(T.ga, n)], ['Their shots on goal / game', per(T.oppSog, n), 'saves + goals against'],
      ['Saves / game', per(l.sv, n)], ['Save %', sv3(l.sv, T.ga) + ' <small>' + l.sv + ' of ' + T.oppSog + '</small>'],
      ['Man-down goals allowed', T.emoDown + ' <small>' + pcs(ratio(T.emoDown, T.ga)) + ' of goals against</small>'],
      [(ctx.rules && ctx.rules.periods) === 2 ? 'Halves held scoreless' : 'Quarters held scoreless', T.shutPer + ' <small>of ' + T.pers + '</small>'],
      ['Most goals allowed', mostAllowed(D)], ['Fewest goals allowed', fewestAllowed(D)]
    ]) + '</div></div>');

    // Situations and discipline.
    h.push('<div class="sx-cols"><div>' + h2('Game situations', 'record') + dl([
      ['One-goal games', anyRec(T.oneGoal)], ['Won by 5+', String(T.bigW)], ['Lost by 5+', String(T.bigL)], ['Overtime', anyRec(T.otRec)],
      ['Leading at half', anyRec(T.leadHalf)], ['Trailing at half', anyRec(T.trailHalf)], ['Tied at half', anyRec(T.tiedHalf)],
      ['Scored first', anyRec(T.first)], ['Opponent scored first', anyRec(T.oppFirst)],
      ['Comeback wins', String(T.comebacks), 'won after trailing'], ['Leads lost', String(T.blown), 'lost after leading'],
      ['Lead changes / game', per(T.changes, n)], ['Times tied / game', per(T.ties, n)],
      ['Longest run', T.runUs ? T.runUs.n + ' straight <small>' + esc(gameLab(T.runUs.d)) + '</small>' : '—'],
      ['Longest run against', T.runThem ? T.runThem.n + ' straight <small>' + esc(gameLab(T.runThem.d)) + '</small>' : '—']
    ]) + '</div>');
    h.push('<div>' + h2(ctx.girls ? 'Cards' : 'Penalties') + dl(ctx.girls ? [
      ['Cards', String(l.gc + l.yc + l.rc), per(l.gc + l.yc + l.rc, n) + ' a game'], ['Green', String(l.gc)], ['Yellow', String(l.yc)], ['Red', String(l.rc)],
      ['Man-down goals allowed', String(T.emoDown)],
      ['Cards killed', T.pk.pens ? T.pk.killed + '/' + T.pk.pens + ' <small>' + pcs(ratio(T.pk.killed, T.pk.pens)) + '</small>' : '—', 'yellow and red cards with no goal against']
    ] : [
      ['Penalties / game', per(l.pen, n)], ['Penalty minutes / game', X.fmtMin(l.pim / n)], ['Penalty minutes', X.fmtMin(l.pim)],
      ['Penalty kill', T.pk.pens ? T.pk.killed + '/' + T.pk.pens + ' <small>' + pcs(ratio(T.pk.killed, T.pk.pens)) + '</small>' : '—', 'penalties with no man-down goal against'],
      ['Man-down goals allowed', String(T.emoDown), 'their goals while we were a player down'], ['Man-up goals', String(T.emoUp)]
    ]) + h2(ctx.girls ? 'Cards by type' : 'Penalties by type') + penTypeList(T.penTypes, ctx, ctx.girls) +
      h2('Most ' + (ctx.girls ? 'carded' : 'penalized')) + (function () {
        var rows = rosterRows(S, ctx).filter(function (r) { return r.s.line.pen; }).sort(function (a, b) { return b.s.line.pen - a.s.line.pen || b.s.line.pim - a.s.line.pim; }).slice(0, 5);
        return rows.length ? hbars(rows.map(function (r) { return { v: r.s.line.pen, label: pTag(ctx, r.p), show: r.s.line.pen + (ctx.girls ? '' : ' <small>' + X.fmtMin(r.s.line.pim) + '</small>'), attrs: link(ctx, '#player/' + r.p.id) }; }), 'c') : '<p class="sx-none">None yet.</p>';
      })() + h2('Assist connections', 'passer → scorer') + connList(S.conn.slice(0, 8), ctx) + '</div></div>');

    h.push(h2('Opponents', 'tap one for scouting') + oppTable(S, ctx));
    h.push(h2('Team highs', 'single game') + teamHighs(S, ctx));
    return sheet(ctx, 'Team', '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }
  function top6(S, ctx) {
    var t = 0;
    rosterRows(S, ctx).filter(function (r) { return r.s.line.g; }).sort(function (a, b) { return b.s.line.g - a.s.line.g; }).slice(0, 6).forEach(function (r) { t += r.s.line.g; });
    return t;
  }
  function mostAllowed(D) { var b = null; D.forEach(function (d) { if (!b || d.them > b.them) b = d; }); return b ? b.them + ' <small>' + esc(gameLab(b)) + '</small>' : '—'; }
  function fewestAllowed(D) { var b = null; D.forEach(function (d) { if (!b || d.them < b.them) b = d; }); return b ? b.them + ' <small>' + esc(gameLab(b)) + '</small>' : '—'; }
  function connList(list, ctx) {
    if (!list.length) return '<p class="sx-none">No assisted goals yet.</p>';
    return hbars(list.map(function (c) { return { v: c.n, label: who(ctx, c.a) + ' <i class="arr">→</i> ' + who(ctx, c.p) }; }), 'c');
  }
  function oppTable(S, ctx) {
    return '<div class="tw"><table class="sx-t"><thead><tr><th class="l">Opponent</th><th>GP</th><th>W–L</th><th>GF</th><th>GA</th><th>Diff</th><th class="l">Results</th></tr></thead><tbody>' +
      S.opponents.map(function (o) {
        var ol = ctx.oppLogo ? ctx.oppLogo(o.name) : '';
        return '<tr' + link(ctx, '#stats/opponents/' + encodeURIComponent(o.name)) + '><td class="l nm">' + (ol ? '<img class="sx-ob" src="' + ol + '" alt="">' : '') + esc(o.name) + '</td><td>' + o.games.length + '</td><td>' + rec(o.rec) +
          '</td><td>' + o.gf + '</td><td>' + o.ga + '</td><td class="' + (o.gf >= o.ga ? 'pos' : 'neg') + '">' + sgn(o.gf - o.ga) + '</td><td class="l dim">' +
          o.games.map(function (d) { return result(d) + ' (' + shortDate(d.g.date) + ')'; }).join(', ') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function teamHighs(S, ctx) {
    var D = S.details;
    function best(fn, low, fmt) {
      var top = null, list = [];
      D.forEach(function (d) { var v = fn(d); if (!ok(v)) return; if (top === null || (low ? v < top : v > top)) { top = v; list = [d]; } else if (v === top) list.push(d); });
      if (top === null) return '—';
      return (fmt ? fmt(top) : top) + ' <small>' + (list.length > 3 ? list.length + ' games' : list.map(function (d) { return esc(gameLab(d)); }).join(' · ')) + '</small>';
    }
    return dl([
      ['Most goals', best(function (d) { return d.us; })], ['Fewest goals allowed', best(function (d) { return d.them; }, true)],
      ['Biggest win', best(function (d) { return d.margin > 0 ? d.margin : null; }, false, function (v) { return '+' + v; })],
      ['Most shots', best(function (d) { return d.c.team.sh; })], ['Best shooting', best(function (d) { return d.c.team.sh >= 10 ? d.c.team.g / d.c.team.sh : null; }, false, pcs), '10+ shots'],
      ['Most ground balls', best(function (d) { return d.c.team.gb; })], ['Most caused turnovers', best(function (d) { return d.c.team.ct; })],
      ['Fewest turnovers', best(function (d) { return d.c.team.to; }, true)],
      ctx.girls ? ['Most draw controls', best(function (d) { return d.c.draws.w; })] : ['Best faceoffs', best(function (d) { var f = d.c.fo; return f.w + f.l >= 8 ? f.w / (f.w + f.l) : null; }, false, pcs), '8+ taken'],
      ['Most saves', best(function (d) { return d.c.team.sv; })], ['Best save %', best(function (d) { var t = d.c.team; return t.sv + d.them >= 10 ? t.sv / (t.sv + d.them) : null; }, false, function (v) { return sv3(Math.round(v * 1000), 1000 - Math.round(v * 1000)); }), '10+ shots on goal'],
      ['Most assists', best(function (d) { return d.c.team.a; })]
    ], 'two');
  }

  // =====================================================================================
  // Players table: views, every column sortable
  // =====================================================================================
  var VIEWS = { pergame: 'Per game', totals: 'Totals', shooting: 'Shooting', possession: 'Ball & faceoffs', defense: 'Defense & goalies', impact: 'Game Score' };
  function viewLabel(k, girls) { return girls && k === 'possession' ? 'Ball & draws' : VIEWS[k]; }
  function col(k, lab, title, v, fmt, cls) { return { k: k, lab: lab, title: title, v: v, fmt: fmt, cls: cls }; }
  function pgc(k, lab, title, fn) { return col(k, lab, title, function (s) { return s.gp ? fn(s.line, s) / s.gp : null; }, f1); }
  function tot(k, lab, title, fn) { return col(k, lab, title, function (s) { return fn(s.line, s); }, String); }
  function pct(k, lab, title, m, a) { return col(k, lab, title, function (s) { var d = a(s.line, s); return d ? m(s.line, s) / d : null; }, pc); }
  function playerCols(view, ctx) {
    var gl = ctx.girls;
    var GP = tot('gp', 'GP', 'Games played', function (l, s) { return s.gp; });
    var IMP = col('imp', 'GS', 'Game Score a game', avgImp, function (v) { return impChip(v); }, 'l');
    if (view === 'totals') return [GP, tot('g', 'G', 'Goals', function (l) { return l.g; }), tot('a', 'A', 'Assists', function (l) { return l.a; }), tot('pts', 'PTS', 'Points: goals + assists', X.pts),
      tot('sh', 'SH', 'Shots', function (l) { return l.sh; }), tot('sog', 'SOG', 'Shots on goal', function (l) { return l.sog; }), tot('gb', 'GB', 'Ground balls', function (l) { return l.gb; }),
      tot('ct', 'CT', 'Caused turnovers', function (l) { return l.ct; }), tot('to', 'TO', 'Turnovers', function (l) { return l.to; })]
      .concat(gl ? [tot('dc', 'DC', 'Draw controls', function (l) { return l.dc; }), tot('cards', 'CARDS', 'Green, yellow and red cards', function (l) { return l.gc + l.yc + l.rc; })]
        : [tot('fow', 'FOW', 'Faceoffs won', function (l) { return l.fow; }), tot('fol', 'FOL', 'Faceoffs lost', function (l) { return l.fol; }), tot('pen', 'PEN', 'Penalties', function (l) { return l.pen; }),
          col('pim', 'PIM', 'Penalty minutes', function (s) { return s.line.pim; }, function (v) { return v ? X.fmtMin(v) : '0'; })])
      .concat([tot('sv', 'SV', 'Saves', function (l) { return l.sv; })]);
    if (view === 'shooting') return [GP, tot('g', 'G', 'Goals', function (l) { return l.g; }), tot('sh', 'SH', 'Shots', function (l) { return l.sh; }),
      pct('shp', 'SH%', 'Shooting: goals ÷ shots', function (l) { return l.g; }, function (l) { return l.sh; }),
      tot('sog', 'SOG', 'Shots on goal (goals + saved)', function (l) { return l.sog; }), pct('sogp', 'SOG%', 'Shots on goal ÷ shots', function (l) { return l.sog; }, function (l) { return l.sh; }),
      pct('fin', 'FIN%', 'Goals ÷ shots on goal', function (l) { return l.g; }, function (l) { return l.sog; }),
      tot('wide', 'WIDE', 'Missed the cage', function (l) { return l.wide; }), tot('post', 'POST', 'Off the post', function (l) { return l.post; }), tot('blk', 'BLK', 'Blocked', function (l) { return l.blk; }),
      tot('emog', 'EMO G', 'Man-up goals', function (l) { return l.emog; }), tot('unast', 'UNAST', 'Unassisted goals', function (l, s) { return s.unast; })]
      .concat(gl ? [tot('fpg', 'FP G', 'Free-position goals', function (l) { return l.fpg; }), tot('fpa', 'FP', 'Free-position shots', function (l) { return l.fpa; })] : [])
      .concat([tot('gwg', 'GWG', 'Game-winning goals', function (l, s) { return s.gwg; }), tot('hat', 'HAT', 'Hat tricks (3+ goals)', function (l, s) { return s.hat; })]);
    if (view === 'possession') return [GP, tot('gb', 'GB', 'Ground balls', function (l) { return l.gb; }), pgc('gbg', 'GB/G', 'Ground balls a game', function (l) { return l.gb; }),
      tot('ct', 'CT', 'Caused turnovers', function (l) { return l.ct; }), pgc('ctg', 'CT/G', 'Caused turnovers a game', function (l) { return l.ct; }),
      tot('to', 'TO', 'Turnovers', function (l) { return l.to; }), pgc('tog', 'TO/G', 'Turnovers a game', function (l) { return l.to; }),
      col('net', '+/−', 'Caused turnovers − turnovers', function (s) { return s.line.ct - s.line.to; }, sgn)]
      .concat(gl ? [tot('dc', 'DC', 'Draw controls', function (l) { return l.dc; }), pgc('dcg', 'DC/G', 'Draw controls a game', function (l) { return l.dc; })]
        : [tot('fow', 'FOW', 'Faceoffs won', function (l) { return l.fow; }), tot('fol', 'FOL', 'Faceoffs lost', function (l) { return l.fol; }),
          pct('fop', 'FO%', 'Faceoffs won ÷ taken', function (l) { return l.fow; }, function (l) { return l.fow + l.fol; })]);
    if (view === 'defense') return [GP, tot('ct', 'CT', 'Caused turnovers', function (l) { return l.ct; }), tot('gb', 'GB', 'Ground balls', function (l) { return l.gb; })]
      .concat(gl ? [tot('gc', 'GC', 'Green cards', function (l) { return l.gc; }), tot('yc', 'YC', 'Yellow cards', function (l) { return l.yc; }), tot('rc', 'RC', 'Red cards', function (l) { return l.rc; })]
        : [tot('pen', 'PEN', 'Penalties', function (l) { return l.pen; }), col('pim', 'PIM', 'Penalty minutes', function (s) { return s.line.pim; }, function (v) { return v ? X.fmtMin(v) : '0'; })])
      .concat([col('ggp', 'G GP', 'Games in goal', function (s) { return s.gk ? s.gk.gp : 0; }, String), tot('sv', 'SV', 'Saves', function (l) { return l.sv; }),
        tot('ga', 'GA', 'Goals against', function (l) { return l.ga; }), col('svp', 'SV%', 'Saves ÷ (saves + goals against)', function (s) { return svPct(s.line.sv, s.line.ga); }, function (v) { return ok(v) ? sv3(Math.round(v * 1000), 1000 - Math.round(v * 1000)) : '—'; })]);
    if (view === 'impact') return [GP, IMP, col('best', 'BEST', 'Best Game Score', function (s) { return s.highs.imp ? s.highs.imp.v : null; }, function (v) { return impChip(v); }, 'l'),
      col('low', 'LOW', 'Lowest Game Score', function (s) { return s.games.length ? Math.min.apply(null, s.games.map(function (x) { return x.imp; })) : null; }, function (v) { return impChip(v); }, 'l'),
      col('g55', '55+', 'Games rated Good or better', function (s) { return s.games.filter(function (x) { return x.imp >= 55; }).length; }, String),
      tot('multi', '2+ PTS', 'Games with 2 or more points', function (l, s) { return s.multi; }), tot('hat', 'HAT', 'Hat tricks', function (l, s) { return s.hat; }),
      tot('firsts', '1ST G', 'Scored our first goal of the game', function (l, s) { return s.firsts; }), tot('gwg', 'GWG', 'Game-winning goals', function (l, s) { return s.gwg; })];
    return [GP, pgc('g', 'G', 'Goals a game', function (l) { return l.g; }), pgc('a', 'A', 'Assists a game', function (l) { return l.a; }), pgc('pts', 'PTS', 'Points a game', X.pts),
      pgc('sh', 'SH', 'Shots a game', function (l) { return l.sh; }), pgc('gb', 'GB', 'Ground balls a game', function (l) { return l.gb; }),
      pgc('ct', 'CT', 'Caused turnovers a game', function (l) { return l.ct; }), pgc('to', 'TO', 'Turnovers a game', function (l) { return l.to; })]
      .concat(gl ? [pgc('dc', 'DC', 'Draw controls a game', function (l) { return l.dc; })] : [pgc('fow', 'FOW', 'Faceoff wins a game', function (l) { return l.fow; })])
      .concat([IMP]);
  }
  function playersSheet(S, ctx, view) {
    view = VIEWS[view] ? view : 'pergame';
    var vlab = viewLabel(view, ctx.girls);
    if (!S.team.n) return none(ctx, 'Players · ' + vlab);
    var cols = playerCols(view, ctx), sort = ctx.sort || {}, sk = sort.k, dir = sort.dir === 1 ? 1 : -1, rows = rosterRows(S, ctx);
    var sc = null; cols.forEach(function (c) { if (c.k === sk) sc = c; });
    if (!sc) { sc = view === 'impact' ? cols[1] : cols[3] || cols[1]; dir = -1; }
    rows.sort(function (a, b) {
      var x = sc.v(a.s), y = sc.v(b.s);
      if (!ok(x) && !ok(y)) return 0; if (!ok(x)) return 1; if (!ok(y)) return -1;
      return (x - y) * dir || b.s.gp - a.s.gp;
    });
    var h = '<div class="tw"><table class="sx-t sx-players"><thead><tr><th class="l">Player</th>' + cols.map(function (c) {
      return '<th title="' + esc(c.title) + '" class="' + (c === sc ? 'b on ' : '') + (c.cls || '') + '"><button data-a="statSort" data-x="' + c.k + '">' + c.lab + (c === sc ? (dir > 0 ? ' ▲' : ' ▼') : '') + '</button></th>';
    }).join('') + '</tr></thead><tbody>' + rows.map(function (r) {
      return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td>' + cols.map(function (c) {
        var v = c.v(r.s);
        return '<td class="' + (c === sc ? 'b ' : '') + (c.cls || '') + '">' + (ok(v) ? c.fmt(v) : '—') + '</td>';
      }).join('') + '</tr>';
    }).join('');
    // Team totals for the count views.
    if (view === 'totals' || view === 'shooting' || view === 'possession') {
      var ts = { gp: S.team.n, line: S.team.line, unast: S.team.unast, gwg: 0, hat: 0, gk: null };
      rows.forEach(function (r) { ts.gwg += r.s.gwg; ts.hat += r.s.hat; });
      h += '<tr class="tot"><td class="l">Team</td>' + cols.map(function (c) { var v = c.v(ts); return '<td>' + (ok(v) ? c.fmt(v) : '—') + '</td>'; }).join('') + '</tr>';
    }
    h += '</tbody></table></div><p class="sx-foot">' + cols.map(function (c) { return '<b>' + c.lab + '</b> ' + esc(c.title); }).join(' · ') + '.' + (view === 'impact' || view === 'pergame' ? ' ' + IMP_NOTE : '') + '</p>';
    if (view === 'pergame' || view === 'shooting') {
      var top = rows.slice().sort(function (a, b) { return X.pts(b.s.line) / b.s.gp - X.pts(a.s.line) / a.s.gp; }).slice(0, 12)
        .map(function (r) { return { label: pTag(ctx, r.p), s: r.s }; });
      h += h2('Side by side', 'per game · top 12 in points') + multiples(top, [
        { lab: 'Goals', v: function (s) { return s.line.g / s.gp; } }, { lab: 'Assists', v: function (s) { return s.line.a / s.gp; }, cls: 'c' },
        { lab: 'Ground balls', v: function (s) { return s.line.gb / s.gp; }, cls: 'd' }, { lab: 'Caused TOs', v: function (s) { return s.line.ct / s.gp; }, cls: 'e' }]);
      h += h2('Shooting', 'volume and finishing') + (scatter(rows, ctx) || '<p class="sx-none">Not enough shots yet.</p>');
    }
    return sheet(ctx, 'Players · ' + vlab, '<b>' + rows.length + '</b> players', h, 'wide');
  }

  // =====================================================================================
  // Goalies
  // =====================================================================================
  function goaliesSheet(S, ctx) {
    var T = S.team, n = T.n, D = S.details, h = [];
    if (!n) return none(ctx, 'Goalies');
    var gs = rosterRows(S, ctx).filter(function (r) { return r.s.gk; }).sort(function (a, b) { return b.s.gk.gq - a.s.gk.gq; });
    var full = (ctx.rules && ctx.rules.periods) || 4;
    h.push(kpis([
      [sv3(T.line.sv, T.ga), 'Team save %', 'big'], [per(T.line.sv, n), 'Saves / game'], [per(T.ga, n), 'Allowed / game'], [per(T.oppSog, n), 'Shots on goal faced / game'],
      [String(T.emoDown), 'Man-down goals allowed'], [T.shutPer + '/' + T.pers, (full === 2 ? 'Halves' : 'Quarters') + ' held scoreless']
    ]));
    if (!gs.length) h.push('<p class="sx-none">No goalie set in any game yet. Set one on the scoring screen (In goal).</p>');
    else {
      h.push(h2('Goalies') + '<div class="tw"><table class="sx-t"><thead><tr><th class="l">Goalie</th><th title="Games in goal">GP</th><th title="Decisions: in goal for the most periods">W–L</th><th title="Periods in goal">PER</th>' +
        '<th>SV</th><th>GA</th><th title="Shots on goal faced: saves + goals against">SOG</th><th class="b" title="Saves ÷ shots on goal">SV%</th><th title="Goals against a full game (' + full + ' periods)">GAA</th><th>SV/G</th><th class="l">Most saves</th></tr></thead><tbody>' +
        gs.map(function (r) {
          var G = r.s.gk, hi = null;
          G.games.forEach(function (x) { if (!hi || x.sv > hi.sv) hi = x; });
          return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td><td>' + G.gp + '</td><td>' + anyRec(G.rec) + '</td><td>' + G.gq + '</td><td>' + G.sv + '</td><td>' + G.ga + '</td><td>' + (G.sv + G.ga) +
            '</td><td class="b">' + sv3(G.sv, G.ga) + '</td><td>' + (G.gq ? f1(G.ga / G.gq * full) : '—') + '</td><td>' + per(G.sv, G.gp) + '</td><td class="l dim">' + (hi ? hi.sv + ' · ' + esc(gameLab(hi.d)) : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>');
      var cls = ['a', 'c', 'd', 'b'];
      h.push('<div class="sx-cols"><div>' + h2('Save % by game') + lineChart(D.map(function (d) { return shortOpp(d.g); }), gs.slice(0, 4).map(function (r, i) {
        return { name: '#' + ctx.jersey(r.p) + ' ' + ctx.name(r.p), cls: cls[i], vals: D.map(function (d) { var x = d.c.goalies[r.p.id]; return x && x.sv + x.ga ? x.sv / (x.sv + x.ga) * 100 : null; }) };
      }), { min: 0, max: 100, w: 420, h: 240, legend: true, fmt: function (v) { return Math.round(v) + '%'; } }) + '</div>');
      h.push('<div>' + h2('Saves and goals against by game') + lineChart(D.map(function (d) { return shortOpp(d.g); }), [
        { name: 'Saves', cls: 'c', vals: D.map(function (d) { return d.c.team.sv; }) }, { name: 'Goals against', cls: 'b', vals: D.map(function (d) { return d.them; }) }], { min: 0, w: 420, h: 240 }) + '</div></div>');
      h.push(h2('Save % by goalie') + hbars(gs.map(function (r) { var G = r.s.gk; return { v: svPct(G.sv, G.ga) || 0, label: pTag(ctx, r.p) + ' <small>' + (G.sv + G.ga) + ' shots on goal</small>', show: sv3(G.sv, G.ga) }; }), 'c'));
    }
    var cols = [];
    T.per.us.forEach(function (v, i) { cols.push({ lab: periodName(ctx, i), us: v / T.per.n[i], th: T.per.them[i] / T.per.n[i] }); });
    h.push(h2('Goals against by period', 'average a game') + periodBars(cols, ctx));
    h.push('<p class="sx-foot">Every opponent shot that our goalie stopped is a SAVE; every opponent goal counts against the goalie in net. Shots on goal faced = saves + goals against, and save % = saves ÷ shots on goal. ' +
      'GAA is goals against over a full game of ' + full + ' periods. W–L goes to the goalie in goal for the most periods.</p>');
    return sheet(ctx, 'Goalies', '<b>' + gs.length + '</b> goalie' + (gs.length === 1 ? '' : 's'), h.join(''));
  }

  // =====================================================================================
  // Faceoffs (girls: draws) and clears
  // =====================================================================================
  function possessionSheet(S, ctx) {
    var T = S.team, n = T.n, D = S.details, l = T.line, gl = ctx.girls, h = [];
    var title = gl ? 'Draws & possession' : 'Faceoffs & possession';
    if (!n) return none(ctx, title);
    var pos = gl ? T.draws : T.fo, clr = T.clears;
    h.push(kpis([
      [wm(pos.w, pos.l), gl ? 'Draws' : 'Faceoffs', 'big'], [pcs(ratio(pos.w, pos.w + pos.l)), gl ? 'Draw %' : 'Faceoff %'], [per(pos.w, n), 'Wins / game'],
      [clr.y + '/' + (clr.y + clr.n), 'Clears'], [pcs(ratio(clr.y, clr.y + clr.n)), 'Clear %'],
      [per(l.gb, n), 'Ground balls / game'], [per(l.ct, n), 'Caused TOs / game'], [per(l.to, n), 'Turnovers / game']
    ]));
    var labs = D.map(function (d) { return shortOpp(d.g); });
    h.push('<div class="sx-cols"><div>' + h2((gl ? 'Draw' : 'Faceoff') + ' % and clear % by game') + lineChart(labs, [
      { name: gl ? 'Draws' : 'Faceoffs', cls: 'a', vals: D.map(function (d) { var x = gl ? d.c.draws : d.c.fo; return x.w + x.l ? x.w / (x.w + x.l) * 100 : null; }) },
      { name: 'Clears', cls: 'c', vals: D.map(function (d) { var x = d.c.clears; return x.y + x.n ? x.y / (x.y + x.n) * 100 : null; }) }],
      { min: 0, max: 100, w: 420, h: 240, fmt: function (v) { return Math.round(v) + '%'; } }) + '</div>');
    h.push('<div>' + h2('Ground balls, caused and turnovers by game') + lineChart(labs, [
      { name: 'Ground balls', cls: 'a', vals: D.map(function (d) { return d.c.team.gb; }) }, { name: 'Caused TOs', cls: 'c', vals: D.map(function (d) { return d.c.team.ct; }) },
      { name: 'Turnovers', cls: 'd', vals: D.map(function (d) { return d.c.team.to; }) }], { min: 0, w: 420, h: 240 }) + '</div></div>');
    var rows = rosterRows(S, ctx);
    var men = rows.filter(function (r) { return gl ? r.s.line.dc : r.s.line.fow + r.s.line.fol; }).sort(function (a, b) {
      return gl ? b.s.line.dc - a.s.line.dc : (b.s.line.fow + b.s.line.fol) - (a.s.line.fow + a.s.line.fol);
    });
    if (gl) h.push(h2('Draw controls', 'who got the ball') + (men.length ? hbars(men.map(function (r) { return { v: r.s.line.dc, label: pTag(ctx, r.p), show: r.s.line.dc + ' <small>' + per(r.s.line.dc, r.s.gp) + '/g</small>', attrs: link(ctx, '#player/' + r.p.id) }; }), '') : '<p class="sx-none">No draw controls recorded by player.</p>'));
    else h.push(h2('Faceoff specialists') + (men.length ? '<div class="tw"><table class="sx-t"><thead><tr><th class="l">Player</th><th>GP</th><th>W</th><th>L</th><th class="b">FO%</th><th class="l"></th><th>W/G</th><th>GB</th><th class="l">Best game</th></tr></thead><tbody>' +
      men.map(function (r) {
        var x = r.s.line, hi = r.s.highs.fow;
        return '<tr' + link(ctx, '#player/' + r.p.id) + '><td class="l nm">' + pTag(ctx, r.p) + '</td><td>' + r.s.gp + '</td><td>' + x.fow + '</td><td>' + x.fol + '</td><td class="b">' + pcs(foPct(x)) + '</td><td class="l lxs-fobar">' +
          bar(foPct(x), 'fo') + '</td><td>' + per(x.fow, r.s.gp) + '</td><td>' + x.gb + '</td><td class="l dim">' + (hi ? hi.v + ' won · ' + esc(gameLab(hi.d)) : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="sx-none">No faceoffs recorded by player yet (tap who took it on the faceoff question).</p>') +
      '<p class="sx-foot">Faceoffs recorded without a player count for the team only: ' + wm(T.fo.w - sum(rows, 'fow'), T.fo.l - sum(rows, 'fol')) + '.</p>');
    var top = rows.filter(function (r) { return r.s.line.gb + r.s.line.ct + r.s.line.to; }).sort(function (a, b) { return b.s.line.gb / b.s.gp - a.s.line.gb / a.s.gp; }).slice(0, 14);
    h.push(h2('The ball', 'per game') + multiples(top.map(function (r) { return { label: pTag(ctx, r.p), s: r.s }; }), [
      { lab: 'Ground balls', v: function (s) { return s.line.gb / s.gp; } }, { lab: 'Caused TOs', v: function (s) { return s.line.ct / s.gp; }, cls: 'c' },
      { lab: 'Turnovers', v: function (s) { return s.line.to / s.gp; }, cls: 'e' }]));
    return sheet(ctx, title, '<b>' + n + '</b> game' + (n === 1 ? '' : 's'), h.join(''));
  }
  function sum(rows, k) { var t = 0; rows.forEach(function (r) { t += r.s.line[k]; }); return t; }

  // =====================================================================================
  // Leaders: every category, totals and per game, and single-game highs
  // =====================================================================================
  function leadersSheet(S, ctx) {
    if (!S.team.n) return none(ctx, 'Leaders');
    var rows = rosterRows(S, ctx), gl = ctx.girls;
    function cat(lab, unit, fn, fmt, min) {
      var list = rows.map(function (r) { return { p: r.p, v: fn(r.s) }; }).filter(function (x) { return ok(x.v) && x.v > 0; })
        .sort(function (a, b) { return b.v - a.v; }).slice(0, 5), top = list.length ? list[0].v : 1;
      return '<div class="sx-ldr"><h3>' + lab + ' <small>' + unit + '</small></h3>' + (list.length ? '<ol>' + list.map(function (x) {
        return '<li' + link(ctx, '#player/' + x.p.id) + '>' + pTag(ctx, x.p) + '<b>' + (fmt ? fmt(x.v) : x.v) + '</b><i class="lbar" style="width:' + (x.v / top * 100).toFixed(1) + '%"></i></li>';
      }).join('') + '</ol>' : '<p class="sx-none">—</p>') + (min ? '<p class="sx-foot lxs-min">' + min + '</p>' : '') + '</div>';
    }
    function L(k) { return function (s) { return s.line[k]; }; }
    function PG(fn) { return function (s) { return s.gp ? fn(s) / s.gp : null; }; }
    var h = [];
    h.push(h2('Season totals') + '<div class="sx-ldrs">' + [
      cat('Points', 'goals + assists', function (s) { return X.pts(s.line); }), cat('Goals', '', L('g')), cat('Assists', '', L('a')), cat('Shots', '', L('sh')),
      cat('Ground balls', '', L('gb')), cat('Caused turnovers', '', L('ct')),
      gl ? cat('Draw controls', '', L('dc')) : cat('Faceoff wins', '', L('fow')),
      cat('Saves', '', L('sv')), cat('Man-up goals', '', L('emog')), cat('Game-winning goals', '', function (s) { return s.gwg; }),
      cat('Hat tricks', '3+ goals in a game', function (s) { return s.hat; }), cat('Multi-point games', '2+ points', function (s) { return s.multi; })
    ].join('') + '</div>');
    h.push(h2('Per game and rates') + '<div class="sx-ldrs">' + [
      cat('Game Score', 'a game', avgImp, function (v) { return impChip(v); }), cat('Points', 'a game', PG(function (s) { return X.pts(s.line); }), f1),
      cat('Goals', 'a game', PG(L('g')), f1), cat('Assists', 'a game', PG(L('a')), f1), cat('Ground balls', 'a game', PG(L('gb')), f1), cat('Caused turnovers', 'a game', PG(L('ct')), f1),
      cat('Shooting %', 'goals ÷ shots', function (s) { return s.line.sh >= 10 ? s.line.g / s.line.sh : null; }, pcs, '10+ shots'),
      cat('On-goal %', 'shots on goal ÷ shots', function (s) { return s.line.sh >= 10 ? s.line.sog / s.line.sh : null; }, pcs, '10+ shots'),
      gl ? cat('Draw controls', 'a game', PG(L('dc')), f1) : cat('Faceoff %', 'won', function (s) { var t = s.line.fow + s.line.fol; return t >= 20 ? s.line.fow / t : null; }, pcs, '20+ faceoffs'),
      cat('Save %', 'saves ÷ shots on goal', function (s) { return s.gk && s.gk.sv + s.gk.ga >= 20 ? svPct(s.gk.sv, s.gk.ga) : null; }, function (v) { return sv3(Math.round(v * 1000), 1000 - Math.round(v * 1000)); }, '20+ shots on goal'),
      cat('Ball security', 'touches per turnover', function (s) { var t = s.line.g + s.line.a + s.line.gb; return t >= 8 ? t / Math.max(1, s.line.to) : null; }, f1, '(goals + assists + ground balls) ÷ turnovers, 8+ of those'),
      cat('Takeaway margin', 'caused − turnovers', function (s) { return s.line.ct - s.line.to; }, sgn)
    ].join('') + '</div>');
    // Single-game highs: the best games in each category.
    function highs(lab, fn, fmt) {
      var list = [];
      rows.forEach(function (r) { r.s.games.forEach(function (x) { var v = fn(x); if (ok(v) && v > 0) list.push({ p: r.p, x: x, v: v }); }); });
      list.sort(function (a, b) { return b.v - a.v; });
      return '<div class="sx-ldr"><h3>' + lab + ' <small>in one game</small></h3>' + (list.length ? '<ol>' + list.slice(0, 5).map(function (y) {
        return '<li' + link(ctx, '#report/' + y.x.d.g.id) + '>' + pTag(ctx, y.p) + ' <small class="lxs-g">' + esc(shortOpp(y.x.d.g)) + '</small><b>' + (fmt ? fmt(y.v) : y.v) + '</b></li>';
      }).join('') + '</ol>' : '<p class="sx-none">—</p>') + '</div>';
    }
    h.push(h2('Single-game highs') + '<div class="sx-ldrs">' + [
      highs('Points', function (x) { return X.pts(x.line); }), highs('Goals', function (x) { return x.line.g; }), highs('Assists', function (x) { return x.line.a; }),
      highs('Ground balls', function (x) { return x.line.gb; }), highs('Caused turnovers', function (x) { return x.line.ct; }),
      gl ? highs('Draw controls', function (x) { return x.line.dc; }) : highs('Faceoff wins', function (x) { return x.line.fow; }),
      highs('Saves', function (x) { return x.goalie ? x.line.sv : null; }), highs('Game Score', function (x) { return x.imp; }, function (v) { return impChip(v); })
    ].join('') + '</div>');
    h.push(h2('Team highs', 'single game') + teamHighs(S, ctx));
    return sheet(ctx, 'Leaders', '', h.join(''));
  }

  // =====================================================================================
  // Game log
  // =====================================================================================
  function gamesSheet(S, ctx) {
    var D = S.details, gl = ctx.girls;
    if (!D.length) return none(ctx, 'Game log');
    var h = [h2('Game by game', 'goal difference') + marginBars(D, ctx)];
    h.push('<div class="tw"><table class="sx-t lxs-log"><thead><tr><th class="l">Date</th><th class="l">Opponent</th><th class="b">Result</th><th class="l">By period</th>' +
      '<th title="Shots">SH</th><th title="Shots on goal">SOG</th><th title="Shooting %">SH%</th><th title="Ground balls">GB</th><th title="Caused turnovers">CT</th><th title="Turnovers">TO</th>' +
      (gl ? '<th title="Draw controls">DRAW</th>' : '<th title="Faceoffs">FO</th>') + '<th title="Clears">CLR</th><th title="Saves">SV</th><th title="Save %">SV%</th><th class="l">Top scorers</th></tr></thead><tbody>' +
      D.slice().reverse().map(function (d) {
        var c = d.c, t = c.team, pos = gl ? c.draws : c.fo, ol = ctx.oppLogo ? ctx.oppLogo(d.g.opponent) : '';
        var byq = c.byQ.us.map(function (v, i) { return v + '-' + (c.byQ.them[i] || 0); }).join(' · ');
        return '<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l">' + shortDate(d.g.date) + '</td><td class="l nm">' + (ol ? '<img class="sx-ob" src="' + ol + '" alt="">' : '') + esc(vs(d.g)) +
          (d.ot ? ' <small>OT</small>' : '') + '</td><td class="b ' + (d.margin > 0 ? 'pos' : d.margin < 0 ? 'neg' : '') + '">' + result(d) + '</td><td class="l dim">' + byq + '</td><td>' + t.sh + '</td><td>' + t.sog + '</td><td>' +
          pcs(ratio(t.g, t.sh)) + '</td><td>' + t.gb + '</td><td>' + t.ct + '</td><td>' + t.to + '</td><td>' + wm(pos.w, pos.l) + '</td><td>' + c.clears.y + '/' + (c.clears.y + c.clears.n) + '</td><td>' + t.sv +
          '</td><td>' + sv3(t.sv, d.them) + '</td><td class="l dim">' + topScorers(d, ctx, 3) + '</td></tr>';
      }).join('') + '</tbody></table></div>');
    return sheet(ctx, 'Game log', '<b>' + D.length + '</b> game' + (D.length === 1 ? '' : 's'), h.join(''), 'wide');
  }

  // =====================================================================================
  // Opponents: one card each, or one opponent in full (scouting)
  // =====================================================================================
  function opponentsSheet(S, ctx, name) {
    if (!S.team.n) return none(ctx, 'Opponents');
    var list = S.opponents;
    if (name) list = list.filter(function (o) { return oppKey(o.name) === oppKey(name); });
    if (!list.length) return sheet(ctx, 'Opponents', '', '<p class="sx-none">No finished games against ' + esc(name) + ' under this filter.</p>');
    var h = [];
    if (!name) h.push(oppTable(S, ctx));
    list.forEach(function (o) {
      var ol = ctx.oppLogo ? ctx.oppLogo(o.name) : '', gp = o.games.length, ours = {}, sv = 0, sh = 0, g = 0, fo = { w: 0, l: 0 }, emoDown = 0;
      o.games.forEach(function (d) {
        var c = d.c, x = ctx.girls ? c.draws : c.fo;
        Object.keys(c.lines).forEach(function (id) { var l = c.lines[id]; if (X.pts(l)) { var t = ours[id] = ours[id] || { g: 0, a: 0 }; t.g += l.g; t.a += l.a; } });
        sv += c.team.sv; sh += c.team.sh; g += c.team.g; fo.w += x.w; fo.l += x.l; emoDown += c.emo.downG;
      });
      var nums = Object.keys(o.nums).sort(function (a, b) { return o.nums[b] - o.nums[a]; });
      var oursList = Object.keys(ours).sort(function (a, b) { return (ours[b].g + ours[b].a) - (ours[a].g + ours[a].a); }).slice(0, 6);
      h.push('<div class="lxs-opp"><div class="hd">' + (ol ? '<img src="' + ol + '" alt="">' : '<span class="ini">' + esc((o.name || '?').charAt(0)) + '</span>') + '<div><b>' + esc(o.name) + '</b><small>' +
        gp + ' game' + (gp === 1 ? '' : 's') + ' · ' + rec(o.rec) + ' · ' + o.gf + '–' + o.ga + '</small></div>' +
        (name || !ctx.link ? '' : '<button class="btn sm" data-a="go" data-x="#stats/opponents/' + encodeURIComponent(o.name) + '">Scouting ›</button>') + '</div>');
      h.push(kpis([[per(o.gf, gp), 'Goals / game'], [per(o.ga, gp), 'Allowed / game'], [pcs(ratio(g, sh)), 'Our shooting'], [sv3(sv, o.ga), 'Our save %'],
        [pcs(ratio(fo.w, fo.w + fo.l)), ctx.girls ? 'Draws' : 'Faceoffs'], [String(emoDown), 'Their man-up goals']]));
      h.push('<div class="sx-cols"><div>' + h2('Their scorers', 'goals by jersey number') + (nums.length ? hbars(nums.slice(0, 8).map(function (k) { return { v: o.nums[k], label: '<span class="sx-jr">#' + esc(k) + '</span>' }; }), 'th') +
        (o.ga - sumObj(o.nums) > 0 ? '<p class="sx-foot">' + (o.ga - sumObj(o.nums)) + ' goal' + (o.ga - sumObj(o.nums) === 1 ? '' : 's') + ' with no number.</p>' : '') : '<p class="sx-none">No numbers recorded.</p>') + '</div>' +
        '<div>' + h2('Our scorers', 'goals + assists against them') + (oursList.length ? hbars(oursList.map(function (id) { return { v: ours[id].g + ours[id].a, label: who(ctx, id), show: ours[id].g + 'G ' + ours[id].a + 'A' }; }), '') : '<p class="sx-none">—</p>') + '</div></div>');
      h.push('<table class="sx-t ov-games"><tbody>' + o.games.map(function (d) {
        return '<tr' + link(ctx, '#report/' + d.g.id) + '><td class="l ov-wl ' + (d.wl === 'W' ? 'pos' : 'neg') + '">' + d.wl + '</td><td class="l nm">' + esc(vs(d.g)) + ', ' + shortDate(d.g.date) + '</td><td class="b">' + d.us + '–' + d.them +
          '</td><td class="l dim">' + topScorers(d, ctx, 3) + '</td></tr>';
      }).join('') + '</tbody></table></div>');
    });
    return sheet(ctx, name ? 'Scouting · ' + esc(list[0].name) : 'Opponents', '<b>' + list.length + '</b> opponent' + (list.length === 1 ? '' : 's'), h.join(''));
  }
  function sumObj(o) { var t = 0; Object.keys(o).forEach(function (k) { t += o[k]; }); return t; }

  // =====================================================================================
  // One player
  // =====================================================================================
  function rankOf(S, ctx, id, fn) {
    var rows = rosterRows(S, ctx).filter(function (r) { return ok(fn(r.s)); }), mine = null;
    rows.forEach(function (r) { if (r.p.id === id) mine = fn(r.s); });
    if (!ok(mine) || mine <= 0) return '';
    var better = 0; rows.forEach(function (r) { if (fn(r.s) > mine) better++; });
    return better < 3 ? ord(better + 1) + ' on team' : '';
  }
  function splitRow(lab, games) {
    var n = games.length, t = X.emptyLine(), imp = 0;
    games.forEach(function (x) { t = X.addLines(t, x.line); imp += x.imp; });
    return '<tr><td class="l">' + lab + '</td><td>' + n + '</td><td>' + per(t.g, n) + '</td><td>' + per(t.a, n) + '</td><td class="b">' + per(X.pts(t), n) + '</td><td>' + pcs(ratio(t.g, t.sh)) + '</td><td>' + per(t.gb, n) +
      '</td><td>' + per(t.ct, n) + '</td><td>' + per(t.to, n) + '</td><td class="l">' + (n ? impChip(imp / n) : '—') + '</td></tr>';
  }
  function playerSheet(S, ctx, id) {
    var p = ctx.find(id), s = S.players[id], gl = ctx.girls, h = [];
    if (!p) return sheet(ctx, 'Player', '', '<p class="sx-none">Player not found.</p>');
    var nm = esc(ctx.full(p));
    if (!s || !s.gp) {
      return sheet(ctx, nm, '', '<div class="sx-hero"><div class="sx-cell"><span>' + esc(ctx.jersey(p)) + '</span><i></i></div><div class="who"><h1>' + nm + '</h1><p class="sub">' + esc(ctx.pos(p)) + '</p></div></div>' +
        '<p class="sx-none">No games' + (ctx.filter !== 'All games' ? ' under this filter' : '') + ' yet.</p>');
    }
    var l = s.line, n = s.gp, G = s.gk, fo = l.fow + l.fol;
    h.push('<div class="sx-hero"><div class="sx-cell"><span>' + esc(ctx.jersey(p)) + '</span><i></i></div><div class="who"><h1>' + nm + '</h1><p class="sub">' + esc(ctx.pos(p)) + ' · ' + n + ' game' + (n === 1 ? '' : 's') +
      ' · Game Score ' + impChip(avgImp(s), true) + '</p></div><div class="line">' + (G && !l.g && !l.a ? '<div><b>' + G.sv + '</b><span>SV</span></div><div><b>' + sv3(G.sv, G.ga) + '</b><span>SV%</span></div><div><b>' + G.ga + '</b><span>GA</span></div>'
        : '<div><b>' + l.g + '</b><span>G</span></div><div><b>' + l.a + '</b><span>A</span></div><div><b>' + X.pts(l) + '</b><span>PTS</span></div>') + '<div><b>' + l.gb + '</b><span>GB</span></div></div></div>');
    function rk(fn) { return rankOf(S, ctx, id, fn); }
    h.push(kpis([
      [per(l.g, n), 'Goals / game', '', rk(function (x) { return x.line.g / x.gp; })], [per(l.a, n), 'Assists / game', '', rk(function (x) { return x.line.a / x.gp; })],
      [per(X.pts(l), n), 'Points / game', '', rk(function (x) { return X.pts(x.line) / x.gp; })], [pcs(ratio(l.g, l.sh)), 'Shooting', '', l.g + ' of ' + l.sh],
      [per(l.gb, n), 'Ground balls / game', '', rk(function (x) { return x.line.gb / x.gp; })], [per(l.ct, n), 'Caused TOs / game', '', rk(function (x) { return x.line.ct / x.gp; })],
      [per(l.to, n), 'Turnovers / game'],
      gl ? [per(l.dc, n), 'Draw controls / game', '', rk(function (x) { return x.line.dc / x.gp; })] : fo ? [pcs(foPct(l)), 'Faceoffs', '', l.fow + '–' + l.fol] : null,
      G ? [sv3(G.sv, G.ga), 'Save %', '', G.sv + ' saves'] : null
    ].filter(Boolean)));
    var items = s.games.map(function (x) { return { v: X.pts(x.line), show: X.pts(x.line), lab: shortOpp(x.d.g), hash: '#report/' + x.d.g.id }; });
    h.push('<div class="sx-cols"><div>' + h2(G && !l.g ? 'Saves by game' : 'Points by game', 'dashed line: average') +
      (G && !l.g ? spark(ctx, G.games.map(function (x) { return { v: x.sv, lab: shortOpp(x.d.g), hash: '#report/' + x.d.g.id }; }), G.sv / G.gp) : spark(ctx, items, X.pts(l) / n)) + '</div>');
    h.push('<div>' + h2('Game Score by game') + lineChart(s.games.map(function (x) { return shortOpp(x.d.g); }), [{ name: 'Game Score', cls: 'a', vals: s.games.map(function (x) { return x.imp; }) }],
      { avg: avgImp(s), min: 0, max: 100, w: 420, h: 210, values: true, fmt: function (v) { return v % 1 ? f1(v) : String(v); } }) + '</div></div>');
    // Scoring and shooting.
    var byq = '';
    var nper = (ctx.rules && ctx.rules.periods) || 4;
    for (var i = 0; i < nper; i++) byq += '<div><b>' + (s.byQ[i] || 0) + '</b><span>' + periodName(ctx, i) + '</span></div>';
    if (s.ot) byq += '<div><b>' + s.ot + '</b><span>OT</span></div>';
    h.push('<div class="sx-cols"><div>' + h2('Shooting') + mix([[l.g, 'o-g', 'Goal'], [l.sog - l.g, 'o-sv', 'Saved'], [l.wide, 'o-w', 'Wide'], [l.post, 'o-p', 'Post'], [l.blk, 'o-b', 'Blocked']], 'No shots yet.') + dl([
      ['Shots', l.sh + ' <small>' + per(l.sh, n) + ' a game</small>'], ['Shooting %', pcs(ratio(l.g, l.sh)), 'goals ÷ shots'], ['On goal', pcs(ratio(l.sog, l.sh)), 'shots on goal ÷ shots'],
      ['Finishing on goal', pcs(ratio(l.g, l.sog)), 'goals ÷ shots on goal'], ['Man-up goals', String(l.emog)], ['Unassisted goals', String(s.unast)],
      gl ? ['Free-position goals', l.fpg + ' <small>of ' + l.fpa + '</small>'] : null
    ]) + '</div><div>' + h2('Goals by period') + '<div class="sx-perq">' + byq + '</div>' + dl([
      ['First goal of the game', String(s.firsts)], ['Game-winning goals', String(s.gwg)], ['Hat tricks', String(s.hat), '3+ goals'], ['Multi-point games', String(s.multi), '2+ points'],
      ['Goals while ahead', String(s.state.ahead)], ['Goals while level', String(s.state.level)], ['Goals while behind', String(s.state.behind)]
    ]) + '</div></div>');
    // Share of the team's totals (games they played and the ones they didn't count alike: the season's team totals).
    var TL = S.team.line;
    h.push(h2('Share of the team', 'their part of the team’s season totals') + '<div class="sx-cols"><div>' +
      pctRow('G', l.g, TL.g) + pctRow('A', l.a, TL.a) + pctRow('PTS', X.pts(l), X.pts(TL)) + pctRow('SH', l.sh, TL.sh) + '</div><div>' +
      pctRow('GB', l.gb, TL.gb) + pctRow('CT', l.ct, TL.ct) + pctRow('TO', l.to, TL.to) +
      (gl ? pctRow('DC', l.dc, TL.dc) : pctRow('FOW', l.fow, TL.fow)) + (G ? pctRow('SV', l.sv, TL.sv) : '') + '</div></div>');
    if (Object.keys(s.penTypes).length) h.push(h2(gl ? 'Cards by type' : 'Penalties by type') + penTypeList(s.penTypes, ctx, gl));
    // The ball and connections.
    var to = Object.keys(s.astTo).sort(function (a, b) { return s.astTo[b] - s.astTo[a]; }), by = Object.keys(s.astBy).sort(function (a, b) { return s.astBy[b] - s.astBy[a]; });
    h.push('<div class="sx-cols"><div>' + h2('The ball') + dl([
      ['Ground balls', l.gb + ' <small>' + per(l.gb, n) + ' a game</small>'], ['Caused turnovers', l.ct + ' <small>' + per(l.ct, n) + ' a game</small>'],
      ['Turnovers', l.to + ' <small>' + per(l.to, n) + ' a game</small>'], ['Takeaway margin', sgn(l.ct - l.to), 'caused − turnovers'],
      gl ? ['Draw controls', l.dc + ' <small>' + per(l.dc, n) + ' a game</small>'] : fo ? ['Faceoffs', wm(l.fow, l.fol) + ' <small>' + pcs(foPct(l)) + '</small>'] : null,
      gl ? ['Cards', (l.gc + l.yc + l.rc) + ' <small>' + [l.gc ? l.gc + ' green' : '', l.yc ? l.yc + ' yellow' : '', l.rc ? l.rc + ' red' : ''].filter(Boolean).join(', ') + '</small>']
        : ['Penalties', l.pen + ' <small>' + X.fmtMin(l.pim) + '</small>']
    ]) + '</div><div>' + h2('Assisted', 'who they set up') + (to.length ? hbars(to.slice(0, 5).map(function (k) { return { v: s.astTo[k], label: who(ctx, k) }; }), 'c') : '<p class="sx-none">No assists yet.</p>') +
      h2('Assisted by', 'who sets them up') + (by.length ? hbars(by.slice(0, 5).map(function (k) { return { v: s.astBy[k], label: who(ctx, k) }; }), 'c') : '<p class="sx-none">No assisted goals yet.</p>') + '</div></div>');
    if (G) {
      h.push(h2('In goal') + kpis([[String(G.gp), 'Games in goal'], [anyRec(G.rec), 'Record'], [String(G.sv), 'Saves'], [String(G.ga), 'Goals against'], [sv3(G.sv, G.ga), 'Save %'],
        [G.gq ? f1(G.ga / G.gq * nper) : '—', 'GAA', '', 'a full game']]) +
        lineChart(G.games.map(function (x) { return shortOpp(x.d.g); }), [{ name: 'Save %', cls: 'c', vals: G.games.map(function (x) { return x.sv + x.ga ? x.sv / (x.sv + x.ga) * 100 : null; }) }],
          { min: 0, max: 100, h: 190, values: true, legend: true, fmt: function (v) { return Math.round(v) + '%'; } }));
    }
    // Splits and highs.
    var gs = s.games;
    h.push('<div class="sx-cols"><div>' + h2('Splits', 'per game') + '<div class="tw"><table class="sx-t sx-split"><thead><tr><th class="l"></th><th>GP</th><th>G</th><th>A</th><th class="b">PTS</th><th>SH%</th><th>GB</th><th>CT</th><th>TO</th><th class="l">GS</th></tr></thead><tbody>' +
      splitRow('Home', gs.filter(function (x) { return x.d.home; })) + splitRow('Away', gs.filter(function (x) { return !x.d.home; })) +
      splitRow('Wins', gs.filter(function (x) { return x.d.margin > 0; })) + splitRow('Losses', gs.filter(function (x) { return x.d.margin < 0; })) +
      splitRow('Last 3', gs.slice(-3)) + '</tbody></table></div></div>');
    function hi(k, lab) { var x = s.highs[k]; return x ? [lab, (k === 'imp' ? impChip(x.v) : x.v) + ' <small>' + esc(gameLab(x.d)) + '</small>'] : null; }
    h.push('<div>' + h2('Season highs') + dl([hi('pts', 'Points'), hi('g', 'Goals'), hi('a', 'Assists'), hi('sh', 'Shots'), hi('gb', 'Ground balls'), hi('ct', 'Caused turnovers'),
      gl ? hi('dc', 'Draw controls') : hi('fow', 'Faceoff wins'), hi('sv', 'Saves'), hi('imp', 'Game Score')]) + '</div></div>');
    // Game log.
    h.push(h2('Game log', 'tap a game for its report') + '<div class="tw"><table class="sx-t"><thead><tr><th class="l">Game</th><th class="l">Result</th><th>G</th><th>A</th><th class="b">PTS</th><th>SH</th><th>SOG</th><th>GB</th><th>CT</th><th>TO</th>' +
      (gl ? '<th>DC</th>' : '<th>FO</th>') + (G ? '<th>SV</th><th>GA</th>' : '') + '<th class="l">GS</th></tr></thead><tbody>' + gs.slice().reverse().map(function (x) {
        var y = x.line;
        return '<tr' + link(ctx, '#report/' + x.d.g.id) + '><td class="l nm">' + esc(gameLab(x.d)) + '</td><td class="l ' + (x.d.margin > 0 ? 'pos' : 'neg') + '">' + result(x.d) + '</td><td>' + y.g + '</td><td>' + y.a + '</td><td class="b">' + X.pts(y) +
          '</td><td>' + y.sh + '</td><td>' + y.sog + '</td><td>' + y.gb + '</td><td>' + y.ct + '</td><td>' + y.to + '</td><td>' + (gl ? y.dc : y.fow + y.fol ? wm(y.fow, y.fol) : '–') + '</td>' +
          (G ? '<td>' + (x.goalie ? y.sv : '–') + '</td><td>' + (x.goalie ? y.ga : '–') + '</td>' : '') + '<td class="l">' + impChip(x.imp) + '</td></tr>';
      }).join('') + '<tr class="tot"><td class="l">Total</td><td class="l">' + rec(winLoss(gs)) + '</td><td>' + l.g + '</td><td>' + l.a + '</td><td>' + X.pts(l) + '</td><td>' + l.sh + '</td><td>' + l.sog + '</td><td>' + l.gb + '</td><td>' + l.ct +
      '</td><td>' + l.to + '</td><td>' + (gl ? l.dc : fo ? wm(l.fow, l.fol) : '–') + '</td>' + (G ? '<td>' + G.sv + '</td><td>' + G.ga + '</td>' : '') + '<td class="l">' + impChip(avgImp(s)) + '</td></tr></tbody></table></div>');
    h.push(impNote(ctx));
    return sheet(ctx, nm, '', h.join(''));
  }
  function winLoss(gs) { var r = emptyRec(); gs.forEach(function (x) { addRec(r, x.d.margin); }); return r; }

  var SB = {
    compute: compute, VIEWS: VIEWS, viewLabel: viewLabel, playerCols: playerCols, impChip: impChip, IMP_NOTE: IMP_NOTE,
    overview: overviewSheet, team: teamSheet, players: playersSheet, goalies: goaliesSheet, possession: possessionSheet,
    leaders: leadersSheet, games: gamesSheet, opponents: opponentsSheet, player: playerSheet
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = SB;
  else root.SBLaxStats = SB;
})(this);
