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
    bball: { key: 'bball', label: 'Basketball', short: 'Basketball', sport: 'basketball', book: 'dalton', db: 'scorebook', page: 'index.html' },
    blax: { key: 'blax', label: 'Boys’ lacrosse', short: 'Lacrosse', sport: 'lacrosse', variant: 'boys', book: 'dalton-blax', db: 'scorebook-blax', page: 'lax.html?t=blax' },
    glax: { key: 'glax', label: 'Girls’ lacrosse', short: 'Girls’ lax', sport: 'lacrosse', variant: 'girls', book: 'dalton-glax', db: 'scorebook-glax', page: 'lax.html?t=glax' }
  };
  var ORDER = ['bball', 'blax', 'glax'];
  var LAST = 'sb-last-team';

  function normRole(r) { return r === 'view' || r === 'player' ? r : ''; }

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
  var ICONS = {
    basketball: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="#E8742A" stroke="#1A1A1A" stroke-width="2"/>' +
      '<path d="M3 24h42M24 3v42M9 9c8 6 8 24 0 30M39 9c-8 6-8 24 0 30" fill="none" stroke="#1A1A1A" stroke-width="2"/></svg>',
    lacrosse: '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M8 44L26 22" stroke="#C9D6D4" stroke-width="4" stroke-linecap="round"/>' +
      '<path d="M26 22c-3-6 0-15 7-18 6-2 11 3 10 9-1 6-8 11-17 9z" fill="none" stroke="#fff" stroke-width="2.5"/>' +
      '<path d="M29 9l10 9M27 14l10 7M33 6l6 11" stroke="#fff" stroke-width="1" opacity="0.7"/>' +
      '<circle cx="12" cy="18" r="6" fill="#fff" stroke="#1A1A1A" stroke-width="1.5"/></svg>'
  };

  // The cards for a Switch sport sheet: one button per team this account can open (data-a="goTeam").
  function switchCards(teams, here) {
    return '<div class="team-cards">' + keys(teams).map(function (k) {
      var t = TEAMS[k], r = teams[k];
      return '<button class="team-card' + (k === here ? ' here' : '') + '" data-a="goTeam" data-x="' + k + '">' + ICONS[t.sport] +
        '<b>' + t.label + '</b><small>' + (k === here ? 'Open now' : r === 'player' ? 'Player' : r === 'view' ? 'View only' : 'Full access') + '</small></button>';
    }).join('') + '</div>';
  }

  // Go to another team's page (remembered as the last one used, so the app opens there next time).
  function go(k) {
    if (!TEAMS[k]) return;
    setLastTeam(k);
    root.location.href = TEAMS[k].page;
  }

  var hereKey = TEAMS[root.SB_TEAM_KEY] ? root.SB_TEAM_KEY : 'bball';

  root.SBTeams = {
    TEAMS: TEAMS, ORDER: ORDER, here: hereKey, team: TEAMS[hereKey], normRole: normRole, fromAccess: fromAccess, keys: keys,
    lastTeam: lastTeam, setLastTeam: setLastTeam, destination: destination, switchCards: switchCards, go: go, ICONS: ICONS
  };
  // db.js and cloud.js read the team's database name and book from here.
  root.SB_TEAM = TEAMS[hereKey];
})(this);
