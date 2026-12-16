/*
 * Lacrosse game report graphics: top performers, key numbers, the scoring-flow chart, period by period,
 * shots, the possession battle, player contributions, assists, penalties and goalies by period.
 * Pure HTML/SVG strings built from js/lax-core.js (computeGame and gameStory). Styles are in css/lax.css
 * (lrg-*), which saved report files carry too, so the charts look the same in the app, in a file and in print.
 *
 * ctx: { us, them (names, already escaped), girls, rules, name(id) (plain text), link (rows open player pages) }
 */
(function (root) {
  'use strict';
  var X = root.SBLax || (typeof require !== 'undefined' ? require('./lax-core.js') : null);

  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pc(m, a) { return a ? Math.round(m / a * 100) + '%' : '—'; }
  function f1(n) { return (Math.round(n * 10) / 10).toFixed(1); }
  function pl(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function P(ctx, q) { return X.periodLabel(q, ctx.rules); }
  function sec(title, body, cls, sub) { return '<div class="lr-sec' + (cls ? ' ' + cls : '') + '"><h3>' + title + (sub ? ' <small>' + sub + '</small>' : '') + '</h3>' + body + '</div>'; }
  function rowAttrs(ctx, id) { return ctx.link && id ? ' class="tap" data-a="go" data-x="#player/' + esc(id) + '"' : ''; }

  // ----- Top performers -----
  function performers(g, c, ctx) {
    var ids = Object.keys(c.lines), cards = [];
    function top(fn, min) { var b = null, bv = min; ids.forEach(function (id) { var v = fn(c.lines[id]); if (v > bv) { bv = v; b = id; } }); return b ? { id: b, v: bv } : null; }
    var star = top(function (l) { return X.gameScore(l); }, -1);
    if (star && !(c.lines[star.id].g || c.lines[star.id].a || c.lines[star.id].gb || c.lines[star.id].ct || c.lines[star.id].sv || c.lines[star.id].fow || c.lines[star.id].dc)) star = null;
    function card(lab, id, big, small, cls) {
      return '<div class="lrg-pf' + (cls ? ' ' + cls : '') + '"' + (ctx.link && id ? ' data-a="go" data-x="#player/' + esc(id) + '"' : '') + '><span class="eye">' + lab + '</span><b class="who">' + esc(ctx.name(id)) + '</b><span class="big">' + big + '</span>' + (small ? '<small>' + small + '</small>' : '') + '</div>';
    }
    if (star) {
      var sl = c.lines[star.id], sg = c.goalies[star.id];
      cards.push(card('Player of the game', star.id, 'Game Score ' + f1(star.v) + ' <small class="gsl">' + X.gsLevel(star.v).label + '</small>', sg ? sg.sv + ' saves · ' + X.fmtSv(sg.sv, sg.ga) + ' · ' + sg.ga + ' GA' : lineBits(sl, ctx), 'star'));
    }
    var pts = top(function (l) { return l.g + l.a + l.g / 100; }, 0);
    if (pts && (!star || pts.id !== star.id)) { var pl1 = c.lines[pts.id]; cards.push(card('Top scorer', pts.id, pl1.g + 'G ' + pl1.a + 'A', pl1.sh ? pl1.g + ' of ' + pl1.sh + ' shots' : '')); }
    var gb = top(function (l) { return l.gb; }, 1);
    if (gb) cards.push(card('Ground balls', gb.id, gb.v + ' GB', ''));
    var ct = top(function (l) { return l.ct; }, 1);
    if (ct) cards.push(card('Caused turnovers', ct.id, ct.v + ' CT', ''));
    if (ctx.girls) { var dc = top(function (l) { return l.dc; }, 1); if (dc) cards.push(card('Draw controls', dc.id, dc.v + ' DC', '')); }
    else { var fo = top(function (l) { return l.fow + l.fol; }, 2); if (fo) { var fl = c.lines[fo.id]; cards.push(card('Faceoffs', fo.id, fl.fow + '–' + fl.fol, pc(fl.fow, fl.fow + fl.fol) + ' won')); } }
    var gk = null; Object.keys(c.goalies).forEach(function (id) { if (!gk || c.goalies[id].gq > c.goalies[gk].gq) gk = id; });
    if (gk && (!star || star.id !== gk)) { var x = c.goalies[gk]; cards.push(card('In goal', gk, x.sv + ' saves', X.fmtSv(x.sv, x.ga) + ' · ' + x.ga + ' GA')); }
    return cards.length ? sec('Top performers', '<div class="lrg-pfs">' + cards.join('') + '</div>') : '';
  }
  function lineBits(l, ctx) {
    return [l.g ? l.g + 'G' : '', l.a ? l.a + 'A' : '', l.gb ? l.gb + 'GB' : '', l.ct ? l.ct + 'CT' : '', ctx.girls ? (l.dc ? l.dc + 'DC' : '') : (l.fow + l.fol ? l.fow + '/' + (l.fow + l.fol) + 'FO' : ''),
      l.sv ? l.sv + 'SV' : ''].filter(Boolean).join(' · ');
  }

  // ----- Key numbers -----
  function keyNumbers(g, c, S, ctx) {
    var t = c.team, k = [];
    function tile(v, lab, sub, cls) { k.push('<div' + (cls ? ' class="' + cls + '"' : '') + '><b>' + v + '</b><span>' + lab + '</span>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>'); }
    tile(t.sh, 'Shots', t.sog + ' on goal (' + pc(t.sog, t.sh) + ')');
    tile(pc(t.g, t.sh), 'Shooting', t.g + ' of ' + t.sh);
    if (ctx.girls) tile(c.draws.w + '–' + c.draws.l, 'Draws', pc(c.draws.w, c.draws.w + c.draws.l) + ' won', c.draws.w >= c.draws.l ? 'up' : 'down');
    else tile(c.fo.w + '–' + c.fo.l, 'Faceoffs', pc(c.fo.w, c.fo.w + c.fo.l) + ' won', c.fo.w >= c.fo.l ? 'up' : 'down');
    tile(t.gb, 'Ground balls', '');
    tile((t.ct - t.to > 0 ? '+' : '') + (t.ct - t.to), 'Turnover margin', t.ct + ' caused · ' + t.to + ' lost', t.ct >= t.to ? 'up' : 'down');
    tile(pc(c.clears.y, c.clears.y + c.clears.n), 'Clears', c.clears.y + ' of ' + (c.clears.y + c.clears.n));
    tile(X.fmtSv(t.sv, c.score.them), 'Save %', t.sv + ' saves · ' + c.score.them + ' GA');
    tile(c.emo.upG, 'Man-up goals', '');
    if (S.pk.pens) tile(S.pk.killed + '/' + S.pk.pens, ctx.girls ? 'Cards killed' : 'Penalties killed', S.pk.ga ? pl(S.pk.ga, 'man-down goal') + ' allowed' : 'no man-down goals');
    tile(S.scorers, 'Different scorers', S.assisted + ' assisted · ' + S.unassisted + ' unassisted');
    return sec('Key numbers', '<div class="lrg-kpis">' + k.join('') + '</div>');
  }

  // ----- Scoring flow: the margin after every goal, stepped, with the periods marked -----
  function flowChart(g, c, S, ctx) {
    var F = c.flow, nP = S.periods.length;
    if (!F.length) return '';
    var per = [], i; for (i = 0; i < nP; i++) per.push(0);
    F.forEach(function (f) { per[f.q - 1] = (per[f.q - 1] || 0) + 1; });
    var units = per.map(function (n) { return Math.max(1, n); }), U = 0, start = [];
    units.forEach(function (u) { start.push(U); U += u; });
    var seen = {}, xs = F.map(function (f) { var k = f.q - 1; seen[k] = (seen[k] || 0) + 1; return start[k] + seen[k] - 0.5; });
    var hi = Math.max(1, c.lead.us), lo = -Math.max(1, c.lead.them);
    // Drawn twice: wide for tablets and print, narrower and taller for phones (only one shows).
    return sec('Scoring flow', svgFor(720, 220, 'lrg-wide') + svgFor(400, 250, 'lrg-narrow') + flowNotes(c, S, ctx), '', 'the margin after each goal');
    function svgFor(W, H, cls) {
    var L = 34, R = 14, T = 14, B = 30;
    function x(u) { return L + u / U * (W - L - R); }
    function y(m) { return T + (hi - m) / (hi - lo) * (H - T - B); }
    var s = ['<svg class="lrg-svg ' + cls + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scoring flow: the score margin after each goal">'];
    var step = hi - lo > 8 ? 2 : 1;
    for (var m = lo; m <= hi; m++) {
      if (m % step) continue;
      s.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(m).toFixed(1) + '" y2="' + y(m).toFixed(1) + '" class="' + (m ? 'g' : 'z') + '"/><text x="' + (L - 6) + '" y="' + (y(m) + 4).toFixed(1) + '" class="ax" text-anchor="end">' + (m > 0 ? '+' + m : m < 0 ? '−' + (-m) : '0') + '</text>');
    }
    for (i = 0; i < nP; i++) {
      if (i) s.push('<line x1="' + x(start[i]).toFixed(1) + '" x2="' + x(start[i]).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" class="pd"/>');
      s.push('<text x="' + x(start[i] + units[i] / 2).toFixed(1) + '" y="' + (H - 10) + '" class="xl" text-anchor="middle">' + P(ctx, i + 1) + '</text>');
    }
    // Filled steps: from each goal to the next, the margin at that time.
    var marg = F.map(function (f) { return f.us - f.them; });
    var pts = [x(0).toFixed(1) + ',' + y(0).toFixed(1)];
    F.forEach(function (f, j) {
      var x0 = x(xs[j]), x1 = j + 1 < F.length ? x(xs[j + 1]) : x(U), mg = marg[j];
      if (mg) s.push('<rect x="' + x0.toFixed(1) + '" width="' + Math.max(0, x1 - x0).toFixed(1) + '" y="' + Math.min(y(0), y(mg)).toFixed(1) + '" height="' + Math.abs(y(mg) - y(0)).toFixed(1) + '" class="' + (mg > 0 ? 'fu' : 'ft') + '"/>');
      pts.push(x0.toFixed(1) + ',' + y(j ? marg[j - 1] : 0).toFixed(1), x0.toFixed(1) + ',' + y(mg).toFixed(1));
    });
    pts.push(x(U).toFixed(1) + ',' + y(marg[marg.length - 1]).toFixed(1));
    s.push('<polyline points="' + pts.join(' ') + '" class="ln"/>');
    F.forEach(function (f, j) {
      var who = f.tm === 'us' ? (f.p ? ctx.name(f.p) : ctx.usPlain) + (f.a ? ' (' + ctx.name(f.a) + ')' : '') : ctx.themPlain + (f.p ? ' #' + f.p : '');
      s.push('<circle cx="' + x(xs[j]).toFixed(1) + '" cy="' + y(marg[j]).toFixed(1) + '" r="4.2" class="' + (f.tm === 'us' ? 'du' : 'dt') + '"><title>' + esc(P(ctx, f.q) + ' · ' + who + ' · ' + f.us + '–' + f.them + (f.emo === 'up' ? ' · man-up' : '')) + '</title></circle>');
    });
    s.push('</svg>');
    return s.join('');
    }
  }
  function flowNotes(c, S, ctx) {
    var notes = [];
    notes.push(c.lead.changes ? pl(c.lead.changes, 'lead change') : 'no lead changes', c.lead.ties ? 'tied ' + pl(c.lead.ties, 'time') : 'never tied after the start');
    if (c.lead.us) notes.push('biggest ' + ctx.us + ' lead ' + c.lead.us);
    if (c.lead.them) notes.push('biggest ' + ctx.them + ' lead ' + c.lead.them);
    function run(r, nm) { return r && r.n > 1 ? 'longest ' + nm + ' run ' + r.n + '–0 (' + r.from.us + '–' + r.from.them + ' to ' + r.to.us + '–' + r.to.them + ', ' + P(ctx, r.q) + (r.q2 !== r.q ? '–' + P(ctx, r.q2) : '') + ')' : ''; }
    [run(S.runUs, ctx.us), run(S.runThem, ctx.them)].forEach(function (x) { if (x) notes.push(x); });
    if (S.firstGoal) notes.push((S.firstGoal.tm === 'us' ? ctx.us : ctx.them) + ' scored first');
    var key = '<div class="lrg-key"><span><i class="fu"></i>' + ctx.us + ' ahead</span><span><i class="ft"></i>' + ctx.them + ' ahead</span><span><i class="du"></i>' + ctx.us + ' goal</span><span><i class="dt"></i>' + ctx.them + ' goal</span></div>';
    return key + '<p class="note">' + notes.join(' · ') + '</p>';
  }

  // ----- Period by period -----
  function periodSection(g, c, S, ctx) {
    var Pp = S.periods, n = Pp.length, max = 1, i;
    Pp.forEach(function (p) { max = Math.max(max, p.g, p.ga); });
    var bars = '<div class="lrg-qbars">' + Pp.map(function (p, k) {
      var m = p.g - p.ga, e = S.ends[k];
      return '<div class="q"><div class="bars"><i class="us" style="height:' + (p.g / max * 100).toFixed(1) + '%"><b>' + p.g + '</b></i><i class="th" style="height:' + (p.ga / max * 100).toFixed(1) + '%"><b>' + p.ga + '</b></i></div>' +
        '<span class="lab">' + P(ctx, k + 1) + '</span><span class="m ' + (m > 0 ? 'pos' : m < 0 ? 'neg' : '') + '">' + (m > 0 ? '+' : '') + m + '</span><small>' + e.us + '–' + e.them + ' after</small></div>';
    }).join('') + '<div class="lrg-qkey"><span><i class="us"></i>' + ctx.us + '</span><span><i class="th"></i>' + ctx.them + '</span></div></div>';
    var rows = [
      ['Goals', function (p) { return p.g; }], ['Goals against', function (p) { return p.ga; }, true],
      ['Shots', function (p) { return p.sh; }], ['Shots on goal', function (p) { return p.sog; }],
      ['Shooting', function (p) { return p.sh ? p.g / p.sh : null; }, false, function (v, p) { return p.sh ? Math.round(v * 100) + '%' : '–'; }],
      ['Saves', function (p) { return p.sv; }],
      ['Save %', function (p) { return p.sv + p.ga ? p.sv / (p.sv + p.ga) : null; }, false, function (v, p) { return p.sv + p.ga ? X.fmtSv(p.sv, p.ga) : '–'; }],
      ['Ground balls', function (p) { return p.gb; }], ['Caused turnovers', function (p) { return p.ct; }], ['Turnovers', function (p) { return p.to; }, true],
      ctx.girls ? ['Draws won', function (p) { return p.dcw + p.dcl ? p.dcw / (p.dcw + p.dcl) : null; }, false, function (v, p) { return p.dcw + p.dcl ? p.dcw + '–' + p.dcl : '–'; }]
        : ['Faceoffs', function (p) { return p.fow + p.fol ? p.fow / (p.fow + p.fol) : null; }, false, function (v, p) { return p.fow + p.fol ? p.fow + '–' + p.fol : '–'; }],
      ['Clears', function (p) { return p.cly + p.cln ? p.cly / (p.cly + p.cln) : null; }, false, function (v, p) { return p.cly + p.cln ? p.cly + '/' + (p.cly + p.cln) : '–'; }],
      ['Man-up goals', function (p) { return p.emog; }], ['Man-down goals against', function (p) { return p.emoga; }, true],
      ctx.girls ? ['Cards', function (p) { return p.cards; }, true] : ['Penalty minutes', function (p) { return p.pim; }, true, function (v) { return v ? X.fmtMin(v) : '–'; }],
      ['Timeouts (us–them)', function (p) { return null; }, false, function (v, p) { return p.toUs || p.toThem ? p.toUs + '–' + p.toThem : '–'; }]
    ];
    var tot = {}; Object.keys(Pp[0] || {}).forEach(function (k) { tot[k] = 0; Pp.forEach(function (p) { tot[k] += p[k]; }); });
    var h = ['<div class="tw"><table class="st lrg-pt"><thead><tr><th class="l"></th>'];
    for (i = 0; i < n; i++) h.push('<th>' + P(ctx, i + 1) + '</th>');
    h.push('<th>Game</th></tr></thead><tbody>');
    rows = rows.filter(function (r) { return r[0] !== 'Timeouts (us–them)' || tot.toUs + tot.toThem; });
    rows.forEach(function (r) {
      var vals = Pp.map(function (p) { return r[1](p); }), best = null;
      vals.forEach(function (v) { if (v !== null && (best === null || (r[2] ? v < best : v > best))) best = v; });
      var spread = vals.filter(function (v) { return v !== null; });
      var allSame = spread.every(function (v) { return v === spread[0]; });
      h.push('<tr><td class="l">' + r[0] + '</td>' + Pp.map(function (p, k) {
        var v = vals[k], show = r[3] ? r[3](v, p) : (v || '<span class="z">0</span>');
        return '<td' + (!allSame && v !== null && v === best ? ' class="best"' : '') + '>' + show + '</td>';
      }).join('') + '<td class="b">' + (r[3] ? r[3](r[1](tot), tot) : r[1](tot)) + '</td></tr>');
    });
    h.push('</tbody></table></div><p class="note">Shaded: the best period for each line.</p>');
    return sec('Period by period', bars + h.join(''));
  }

  // ----- Shots -----
  function stack(parts, label) {
    var tot = 0; parts.forEach(function (p) { tot += p[0]; });
    if (!tot) return '';
    return '<div class="lrg-stack"><span class="lab">' + label + '</span><div class="bar">' + parts.map(function (p) {
      return p[0] ? '<i class="' + p[1] + '" style="width:' + (p[0] / tot * 100).toFixed(1) + '%" title="' + esc(p[2] + ': ' + p[0]) + '">' + (p[0] / tot >= 0.09 ? p[0] : '') + '</i>' : '';
    }).join('') + '</div><span class="n">' + tot + '</span></div>';
  }
  function stackKey(parts) { return '<div class="lrg-key">' + parts.map(function (p) { return '<span><i class="' + p[1] + '"></i>' + p[2] + '</span>'; }).join('') + '</div>'; }
  function shotsSection(g, c, S, ctx) {
    var a = S.shots, b = S.theirShots;
    var ours = [[a.g, 's-g', 'Goal'], [a.saved, 's-sv', 'Saved'], [a.wide, 's-w', 'Wide'], [a.post, 's-p', 'Post'], [a.blk, 's-b', 'Blocked']];
    var theirs = [[b.g, 's-tg', 'Their goal'], [b.saved, 's-ts', 'Our save']];
    if (!(a.g + a.saved + a.wide + a.post + a.blk + b.g + b.saved)) return '';
    var t = c.team;
    var facts = [
      ['Shooting', pc(t.g, t.sh), t.g + ' of ' + t.sh],
      ['On goal', pc(t.sog, t.sh), t.sog + ' of ' + t.sh + ' shots'],
      ['Finishing', pc(t.g, t.sog), 'goals ÷ shots on goal'],
      ['Their shots on goal', String(c.oppSog), c.score.them + ' goals · ' + t.sv + ' saves']
    ];
    if (ctx.girls) facts.push(['Free positions', t.fpg + '/' + t.fpa, pc(t.fpg, t.fpa)]);
    return sec('Shots', stack(ours, ctx.us) + stack(theirs, ctx.them + ' on goal') + stackKey(ours.concat(theirs)) +
      '<div class="lrg-kpis lrg-facts">' + facts.map(function (f) { return '<div><b>' + f[1] + '</b><span>' + f[0] + '</span><small>' + f[2] + '</small></div>'; }).join('') + '</div>');
  }

  // ----- The possession battle: two-sided bars -----
  function duel(lab, a, b, aLab, bLab) {
    var t = a + b;
    return '<div class="lrg-duel"><span class="lab">' + lab + '</span><b class="a">' + a + '</b><div class="bar">' + (t ? '<i class="a" style="width:' + (a / t * 100).toFixed(1) + '%"></i><i class="b" style="width:' + (b / t * 100).toFixed(1) + '%"></i>' : '<i class="e"></i>') +
      '</div><b class="b">' + b + '</b><small><span>' + aLab + '</span><span>' + bLab + '</span></small></div>';
  }
  function battle(g, c, S, ctx) {
    var t = c.team, h = [];
    if (ctx.girls) h.push(duel('Draws', c.draws.w, c.draws.l, 'won', 'lost'));
    else h.push(duel('Faceoffs', c.fo.w, c.fo.l, 'won', 'lost'));
    h.push(duel('Turnovers', t.ct, t.to, 'we caused', 'we lost'));
    h.push(duel('Clears', c.clears.y, c.clears.n, 'made', 'failed'));
    h.push(duel('Shots on goal', t.sog, c.oppSog, ctx.us, ctx.them));
    h.push(duel('Goals', c.score.us, c.score.them, ctx.us, ctx.them));
    h.push(duel('Man-up goals', c.emo.upG, c.emo.downG, ctx.us, ctx.them));
    return sec('The battle', h.join('') + '<p class="note">' + ctx.us + ' won ' + t.gb + ' ground balls. Only goals are kept for ' + ctx.them + ', so their shots on goal are our saves plus their goals.</p>');
  }

  // ----- Player contributions -----
  function contributions(g, c, S, ctx) {
    var ids = Object.keys(c.lines).filter(function (id) { var l = c.lines[id]; return l.g || l.a || l.gb || l.ct || l.dc || l.fow || l.sv; });
    if (!ids.length) return '';
    ids.sort(function (a, b) { return X.gameScore(c.lines[b]) - X.gameScore(c.lines[a]); });
    var mp = 1, mg = 1, mc = 1, mf = 1;
    function fv(l) { return ctx.girls ? l.dc : l.fow; }
    ids.forEach(function (id) { var l = c.lines[id]; mp = Math.max(mp, l.g + l.a); mg = Math.max(mg, l.gb); mc = Math.max(mc, l.ct); mf = Math.max(mf, fv(l)); });
    var h = ['<div class="lrg-contrib"><div class="hd"><span>Player</span><span>Points <small>goals · assists</small></span><span>Ground balls</span><span>Caused TO</span><span>' + (ctx.girls ? 'Draw controls' : 'Faceoff wins') + '</span><span>Game Score</span></div>'];
    ids.forEach(function (id) {
      var l = c.lines[id], im = X.gameScore(l), lv = X.gsLevel(im), ctv = l.ct, f = fv(l);
      h.push('<div class="row' + (ctx.link ? ' tap' : '') + '"' + (ctx.link ? ' data-a="go" data-x="#player/' + esc(id) + '"' : '') + '><span class="who">' + esc(ctx.name(id)) + '</span>' +
        '<span class="cell"><span class="trk"><i class="g" style="width:' + (l.g / mp * 100).toFixed(1) + '%"></i><i class="a" style="width:' + (l.a / mp * 100).toFixed(1) + '%"></i></span><b>' + (l.g + l.a ? l.g + '+' + l.a : '–') + '</b></span>' +
        '<span class="cell"><span class="trk"><i class="gb" style="width:' + (l.gb / mg * 100).toFixed(1) + '%"></i></span><b>' + (l.gb || '–') + '</b></span>' +
        '<span class="cell"><span class="trk"><i class="ct" style="width:' + (ctv / mc * 100).toFixed(1) + '%"></i></span><b>' + (ctv || '–') + '</b></span>' +
        '<span class="cell"><span class="trk"><i class="fo" style="width:' + (f / mf * 100).toFixed(1) + '%"></i></span><b>' + (ctx.girls ? (f || '–') : (l.fow + l.fol ? l.fow + '–' + l.fol : '–')) + '</b></span>' +
        '<span class="cell imp"><span class="trk"><i class="gs-' + lv.cls + '" style="width:' + im.toFixed(1) + '%"></i></span><b class="gsv gs-' + lv.cls + '" title="' + lv.label + '">' + f1(im) + '</b></span></div>');
    });
    h.push('</div>');
    return sec('Who did what', h.join(''), '', 'best Game Score first');
  }

  // ----- Assists, penalties, goalies by period, their scorers -----
  function assists(g, c, S, ctx) {
    if (!S.pairs.length) return '';
    return sec('Assists', '<ul class="lrg-pairs">' + S.pairs.map(function (x) {
      return '<li><span>' + esc(ctx.name(x.a)) + '</span><i>→</i><span>' + esc(x.p ? ctx.name(x.p) : ctx.usPlain) + '</span>' + (x.n > 1 ? '<b>×' + x.n + '</b>' : '') + '</li>';
    }).join('') + '</ul>', '', S.assisted + ' of ' + c.team.g + ' goals assisted');
  }
  function penalties(g, c, S, ctx) {
    if (!S.pens.length) return '';
    var byType = {};
    S.pens.forEach(function (p) { var k = p.w || (ctx.girls ? 'Card' : 'Not recorded'); byType[k] = (byType[k] || 0) + 1; });
    var types = Object.keys(byType).sort(function (a, b) { return byType[b] - byType[a]; });
    var list = '<table class="st"><thead><tr><th class="l">When</th><th class="l">Player</th><th class="l">' + (ctx.girls ? 'Card' : 'Time') + '</th><th class="l">For</th></tr></thead><tbody>' + S.pens.map(function (p) {
      var what = ctx.girls ? ({ g: 'Green', y: 'Yellow', r: 'Red' }[p.v] || '') : (X.fmtMin(+p.v || 0) + (p.k === 't' ? ' tech.' : '') + (p.nr ? ' NR' : ''));
      return '<tr><td class="l">' + P(ctx, p.q) + '</td><td class="l nm">' + esc(p.p ? ctx.name(p.p) : 'Team') + '</td><td class="l">' + what + '</td><td class="l">' + esc(p.w || '–') + '</td></tr>';
    }).join('') + '</tbody></table>';
    var mix = types.length > 1 ? '<p class="note">' + types.map(function (k) { return esc(k) + ' ' + byType[k]; }).join(' · ') + '</p>' : '';
    var pk = S.pk.pens ? '<p class="note">' + (ctx.girls ? 'Cards' : 'Penalties') + ' killed: <b>' + S.pk.killed + ' of ' + S.pk.pens + '</b>' + (S.pk.ga ? ' (' + pl(S.pk.ga, 'man-down goal') + ' allowed)' : '') + '.</p>' : '';
    return sec(ctx.girls ? 'Cards' : 'Penalties', list + mix + pk, '', ctx.girls ? pl(S.pens.length, 'card') : pl(S.pens.length, 'penalty').replace('penaltys', 'penalties') + ' · ' + X.fmtMin(c.team.pim));
  }
  function goalieBars(g, c, S, ctx) {
    var Pp = S.periods;
    if (!Pp.some(function (p) { return p.sv || p.ga; })) return '';
    var max = 1; Pp.forEach(function (p) { max = Math.max(max, p.sv + p.ga); });
    return '<div class="lrg-gk">' + Pp.map(function (p, k) {
      var t = p.sv + p.ga;
      return '<div class="q"><div class="col"><i class="ga" style="height:' + (p.ga / max * 100).toFixed(1) + '%"></i><i class="sv" style="height:' + (p.sv / max * 100).toFixed(1) + '%"></i></div><span class="lab">' + P(ctx, k + 1) + '</span><small>' + p.sv + '/' + t + (t ? ' · ' + X.fmtSv(p.sv, p.ga) : '') + '</small></div>';
    }).join('') + '<div class="lrg-qkey"><span><i class="sv"></i>Saves</span><span><i class="ga"></i>Goals against</span></div></div>';
  }
  function theirScorers(g, c, S, ctx) {
    var nums = Object.keys(c.opp).sort(function (a, b) { return (a === '') - (b === '') || c.opp[b].g - c.opp[a].g || +a - +b; });
    if (!nums.length) return '';
    var max = 1; nums.forEach(function (n) { max = Math.max(max, c.opp[n].g); });
    return '<div class="lrg-hb">' + nums.map(function (n) {
      var o = c.opp[n];
      return '<div><span class="who">' + (n ? '#' + esc(n) : 'Not recorded') + '</span><span class="trk"><i style="width:' + (o.g / max * 100).toFixed(1) + '%"></i></span><b>' + o.g + '</b><small>' + o.q.map(function (q) { return P(ctx, q); }).join(', ') + '</small></div>';
    }).join('') + '</div>';
  }

  var LaxReport = {
    performers: performers, keyNumbers: keyNumbers, flowChart: flowChart, periodSection: periodSection, shotsSection: shotsSection,
    battle: battle, contributions: contributions, assists: assists, penalties: penalties, goalieBars: goalieBars, theirScorers: theirScorers
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = LaxReport;
  else root.SBLaxReport = LaxReport;
})(this);
