/*
 * Teams on the one platform: basketball (index.html) and lacrosse (lax.html?t=blax / ?t=glax).
 * Each team has its own Firestore book and its own database on the device, and each account may open
 * any of them, with its own role in each, from its access/{email} document:
 *
 *   { role: 'player' }                          the old format: basketball only ('' / missing = full access)
 *   { teams: { blax: 'player' } }               boys' lacrosse only
 *   { teams: { bball: 'full', blax: 'view' } }  both, with a role in each ('full', 'view' or 'player')
 *
 * A page says which team it is by setting window.SB_TEAM_KEY before this file loads (basketball if not).
 * Pure ES5, so it also runs in Node tests.
 */
(function (root) {
  'use strict';

  var TEAMS = {
    bball: { key: 'bball', label: 'Basketball', short: 'Basketball', tag: 'Basketball', sport: 'basketball', book: 'dalton', db: 'scorebook', page: './' },
    blax: { key: 'blax', label: 'Boys’ lacrosse', short: 'Lacrosse', tag: 'Blax', sport: 'lacrosse', variant: 'boys', book: 'dalton-blax', db: 'scorebook-blax', page: 'lax.html?t=blax' },
    glax: { key: 'glax', label: 'Girls’ lacrosse', short: 'Girls’ lax', tag: 'Glax', sport: 'lacrosse', variant: 'girls', book: 'dalton-glax', db: 'scorebook-glax', page: 'lax.html?t=glax' }
  };
  var ORDER = ['bball', 'blax', 'glax'];
  var LAST = 'sb-last-team';

  // Roles: '' (full), 'manager' (full, and approves the team's players by their roster emails), 'view', 'player'.
  function normRole(r) { return r === 'view' || r === 'player' || r === 'manager' ? r : ''; }

  // The teams an access document opens, each with its role: { bball: '', blax: 'player' }.
  // No document (or an empty teams map) opens nothing.
  function fromAccess(data) {
    var out = {};
    if (!data) return out;
    if (data.teams && typeof data.teams === 'object') {
      ORDER.forEach(function (k) { if (data.teams.hasOwnProperty(k) && data.teams[k] !== null && data.teams[k] !== false) out[k] = normRole(data.teams[k]); });
      return out;
    }
    out.bball = normRole(data.role);
    return out;
  }
  function keys(teams) { return ORDER.filter(function (k) { return teams && teams.hasOwnProperty(k); }); }

  function lsGet(k) { try { return root.localStorage ? root.localStorage.getItem(k) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { if (root.localStorage) root.localStorage.setItem(k, v); } catch (e) {} }
  function lastTeam() { var k = lsGet(LAST); return TEAMS[k] ? k : ''; }
  function setLastTeam(k) { if (TEAMS[k]) lsSet(LAST, k); }

  // Where an account should be, given the teams it can open and the page it's on:
  // '' = stay here; otherwise the key of the team to go to.
  //  - Not allowed here but allowed somewhere else: the last team used if allowed, else the first one.
  //  - Allowed here, but the last team used was another one it can open: that one (so opening the app
  //    lands on the sport used last).
  function destination(teams, here, last) {
    var ks = keys(teams);
    if (!ks.length) return '';
    if (teams.hasOwnProperty(here)) return last && last !== here && teams.hasOwnProperty(last) ? last : '';
    return last && teams.hasOwnProperty(last) ? last : ks[0];
  }

  // Small drawn icons for the Switch sport cards.
  // Crossed lacrosse sticks (strung heads, metal shafts) with a ball between the heads.
  function laxIcon() {
    var HEAD = 'M24 19.5c-2.6 0-3.9-2-4.7-4.8-.8-2.8-2-6.6-1.8-9.2C17.7 3 20 1.7 21.8 2.3c.9.3 1.5 1 2.2 1s1.3-.7 2.2-1C28 1.7 30.3 3 30.5 5.5c.2 2.6-1 6.4-1.8 9.2-.8 2.8-2.1 4.8-4.7 4.8z';
    var mesh = '', i;
    for (i = -12; i <= 14; i += 2.8) mesh += 'M14 ' + i.toFixed(1) + 'l20 20M34 ' + i.toFixed(1) + 'L14 ' + (i + 20).toFixed(1);
    function stick(a) {
      return '<g transform="rotate(' + a + ' 24 31)">' +
        '<rect x="22.1" y="18.5" width="3.8" height="29" rx="1.9" fill="#1A1A1A"/>' +
        '<rect x="22.8" y="19" width="2.4" height="28" rx="1.2" fill="url(#sbLxShaft)"/>' +
        '<rect x="22.1" y="44.4" width="3.8" height="3.4" rx="1.3" fill="#1A1A1A"/>' +
        '<path d="' + HEAD + '" fill="#26343E"/>' +
        '<path clip-path="url(#sbLxHead)" d="' + mesh + '" stroke="#C3D2D5" stroke-width=".7" fill="none"/>' +
        '<path d="' + HEAD + '" fill="none" stroke="#1A1A1A" stroke-width="3.6" stroke-linejoin="round"/>' +
        '<path d="' + HEAD + '" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M18.2 7.4c1.9.6 3.8.9 5.8.9s3.9-.3 5.8-.9" stroke="#FFFFFF" stroke-width="1" fill="none"/></g>';
    }
    return '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><clipPath id="sbLxHead"><path d="' + HEAD + '"/></clipPath>' +
      '<linearGradient id="sbLxShaft" x1="0" x2="1"><stop offset="0" stop-color="#6B7A82"/><stop offset=".45" stop-color="#EEF2F3"/><stop offset="1" stop-color="#8996A0"/></linearGradient>' +
      '<radialGradient id="sbLxBall" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#FFF1C2"/><stop offset=".5" stop-color="#F7BE24"/><stop offset="1" stop-color="#C7870A"/></radialGradient></defs>' +
      stick(-28) + stick(28) + '<circle cx="24" cy="8.6" r="4.6" fill="url(#sbLxBall)" stroke="#1A1A1A" stroke-width="1.3"/></svg>';
  }
  var ICONS = {
    basketball: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="#E8742A" stroke="#1A1A1A" stroke-width="2"/>' +
      '<path d="M3 24h42M24 3v42M9 9c8 6 8 24 0 30M39 9c-8 6-8 24 0 30" fill="none" stroke="#1A1A1A" stroke-width="2"/></svg>',
    lacrosse: laxIcon()
  };

  // The cards for a Switch sport sheet: one button per team this account can open (data-a="goTeam").
  function switchCards(teams, here) {
    return '<div class="team-cards">' + keys(teams).map(function (k) {
      var t = TEAMS[k], r = teams[k];
      return '<button class="team-card sport-' + t.sport + (k === here ? ' here' : '') + '" data-a="goTeam" data-x="' + k + '">' + ICONS[t.sport] +
        '<b>' + t.label + '</b><small>' + (k === here ? 'Open now' : r === 'player' ? 'Player' : r === 'view' ? 'View only' : 'Full access') + '</small></button>';
    }).join('') + '</div>';
  }

  // The sport tag for the top bar, plain text: "Blax · Spring 2027" as Home's title (with a season), or just
  // "Blax" in front of other pages' titles. With more than one team it opens Switch sport (data-a="switchSport").
  function tagEsc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function sportTag(teams, here, season) {
    var t = TEAMS[here] || TEAMS.bball, multi = keys(teams).length > 1;
    var cls = 'sport-tag sport-' + t.sport + (season ? ' main' : '');
    var text = tagEsc(t.tag) + (season ? ' · ' + tagEsc(season) : '');
    return multi
      ? '<button class="' + cls + '" data-a="switchSport" title="Switch sport">' + text + '<i aria-hidden="true">⇄</i></button>'
      : '<span class="' + cls + '">' + text + '</span>';
  }

  // Go to another team's page (remembered as the last one used, so the app opens there next time).
  // animate: a sport switch the person picked (not the automatic one at launch) gets its own short transition
  // instead of the launch animation: a panel in the new sport's colours slides up, the page changes underneath,
  // and the next page slides it away once it's ready (see #splash.switch in css/app.css).
  var SWITCH = 'sb-switching';
  function reducedMotion() { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function switchInner(k) {
    var t = TEAMS[k];
    var sub = t.label.toLowerCase() === t.tag.toLowerCase() ? '' : '<small>' + tagEsc(t.label) + '</small>';
    return '<div class="sw-mark">' + ICONS[t.sport] + '</div><div class="sw-word">' + tagEsc(t.tag) + sub + '</div>';
  }
  function go(k, animate) {
    if (!TEAMS[k]) return;
    setLastTeam(k);
    var url = TEAMS[k].page, doc = root.document;
    if (!animate || reducedMotion() || !doc || !doc.body) { root.location.href = url; return; }
    try { root.sessionStorage.setItem(SWITCH, k + '|' + Date.now()); } catch (e) {}
    var el = doc.createElement('div');
    el.id = 'sport-switch';
    el.className = 'sport-' + TEAMS[k].sport;
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = switchInner(k);
    doc.body.appendChild(el);
    setTimeout(function () { root.location.href = url; }, 420);
  }
  // Coming back to a page with Back (restored as it was): take the panel away again.
  if (root.addEventListener) root.addEventListener('pageshow', function () {
    var el = root.document && root.document.getElementById('sport-switch');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });
  // On the page a switch arrives at: the launch animation becomes the switch panel (the page's head marks it early,
  // so the tiger never shows), which the app slides away once it's ready.
  var arrivedBySwitch = false;
  (function arrive() {
    var doc = root.document, v = null;
    try { v = root.sessionStorage.getItem(SWITCH); root.sessionStorage.removeItem(SWITCH); } catch (e) {}
    var sp = doc && doc.getElementById('splash');
    if (doc) doc.documentElement.className = doc.documentElement.className.replace(/\s*sb-switching(-\w+)?/g, '');
    if (!v || !sp) return;
    var parts = v.split('|'), k = parts[0];
    if (!TEAMS[k] || Date.now() - (+parts[1] || 0) > 15000) return;
    arrivedBySwitch = true;
    sp.className = 'switch sport-' + TEAMS[k].sport;
    sp.innerHTML = switchInner(k);
  })();

  // Sandbox copy (tools/serve.js --sandbox, tools/deploy-cloudflare.js --sandbox): no cloud, no sign-in,
  // data stays in this browser. Every team is open, so the sport routing and Switch sport can be tried.
  // Returns null when this isn't a sandbox, 'go' when it's sending the page to the sport used last,
  // otherwise the teams to offer.
  function sandbox() {
    var F = root.SB_FIREBASE;
    if (!F || !F.sandbox || F.config) return null;
    var all = {};
    ORDER.forEach(function (k) { all[k] = 'full'; });
    var dest = destination(all, hereKey, lastTeam());
    if (dest) { go(dest); return 'go'; }
    setLastTeam(hereKey);
    if (root.document && root.document.body) {
      var b = root.document.createElement('div');
      b.className = 'sandbox-badge';
      b.textContent = (root.innerWidth || 1000) < 700 ? 'SANDBOX' : 'SANDBOX · not the real scorebook · saved in this browser only';
      // Bottom-left corner, where it covers the least (at the top it hid the live scoreboard's period on phones).
      b.setAttribute('style', 'position:fixed;left:0;bottom:0;z-index:9999;background:#7c3aed;color:#fff;opacity:.9;' +
        'font:700 10px/1 system-ui,sans-serif;letter-spacing:.04em;padding:4px 9px;white-space:nowrap;border-radius:0 8px 0 0;pointer-events:none;');
      root.document.body.appendChild(b);
    }
    return all;
  }

  var hereKey = TEAMS[root.SB_TEAM_KEY] ? root.SB_TEAM_KEY : 'bball';

  root.SBTeams = {
    TEAMS: TEAMS, ORDER: ORDER, here: hereKey, team: TEAMS[hereKey], normRole: normRole, fromAccess: fromAccess, keys: keys,
    lastTeam: lastTeam, setLastTeam: setLastTeam, destination: destination, switchCards: switchCards, sportTag: sportTag, go: go, arrivedBySwitch: arrivedBySwitch, sandbox: sandbox, ICONS: ICONS
  };
  // db.js and cloud.js read the team's database name and book from here.
  root.SB_TEAM = TEAMS[hereKey];
})(this);
