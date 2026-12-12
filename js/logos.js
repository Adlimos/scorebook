/*
 * Opponent logos (icons/opp/, from each school's athletics pages), shared by basketball and lacrosse.
 * Matched by name; teams without one get a round badge with their initials. ES5.
 */
(function (root) {
  'use strict';
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // Matched by name; teams without one get a badge with their initials.
  var OPP_LOGOS = [[/riverdale/, 'riverdale'], [/trinity/, 'trinity'], [/horace\s*mann/, 'horacemann'], [/hackley/, 'hackley'],
    [/friends/, 'friendsseminary'], [/berkeley/, 'berkeleycarroll'], [/hunter/, 'hunter'], [/grace\s*church/, 'gracechurch'],
    [/trevor/, 'trevorday'], [/\brye\b/, 'ryecountryday'], [/fieldston|ethical\s*culture|\becfs\b/, 'fieldston'], [/collegiate/, 'collegiate'],
    [/poly\s*prep|^poly$/, 'polyprep'], [/dwight/, 'dwight'], [/packer/, 'packer']];
  function oppLogo(name) {
    var n = String(name || '').toLowerCase();
    for (var i = 0; i < OPP_LOGOS.length; i++) if (OPP_LOGOS[i][0].test(n)) return 'icons/opp/' + OPP_LOGOS[i][1] + '.png';
    return '';
  }
  function oppInitials(name) {
    var words = String(name || 'Opponent').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words.map(function (w) { return w.charAt(0); }).join('').slice(0, 3) : (words[0] || 'OPP').slice(0, 3)).toUpperCase();
  }
  // A small round badge: the logo, or the initials.
  function oppBadge(name, cls) {
    var src = oppLogo(name);
    return src ? '<img class="ob' + (cls ? ' ' + cls : '') + '" src="' + src + '" alt="">' : '<span class="ob ob-init' + (cls ? ' ' + cls : '') + '">' + esc(oppInitials(name)) + '</span>';
  }
  // Logos as data URLs (loaded once), so saved and published reports carry them inside the file.
  var logoCache = {};
  function logoData(src) {
    if (!src) return '';
    if (logoCache[src] === undefined) {
      logoCache[src] = '';
      try { fetch(src).then(function (r) { return r.blob(); }).then(function (b) { var fr = new FileReader(); fr.onload = function () { logoCache[src] = String(fr.result); }; fr.readAsDataURL(b); })['catch'](function () {}); } catch (e) {}
    }
    return logoCache[src];
  }
  root.SBLogos = { OPP_LOGOS: OPP_LOGOS, oppLogo: oppLogo, oppInitials: oppInitials, oppBadge: oppBadge, logoData: logoData };
})(this);
