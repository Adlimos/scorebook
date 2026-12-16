# Dalton Scorebook

A digital basketball scorebook for one team, built for the Fire HD 10 (2021, 1920×1200 → 1280×800 in
Chrome, landscape). Also works on the 2017 Fire HD 8 and on iPads. Plain HTML/CSS/JS, no build step, works
offline. All data lives on the tablet.

On wide screens (1024 CSS px and up: the Fire HD 10 and any iPad in landscape) the live screen shows both teams at once: your
five player cards, the opponent's jersey numbers beside them, then the stat pad. Tapping a player on either
side switches the pad to that team (tap a team's name to switch without picking anyone). Narrower screens
use tabs to switch between teams.

The screen stays on whenever the app is open (Settings → Screen can limit it to games). It needs the https
address, and on iPad iPadOS 16.4+ (18.4+ when opened from the home screen); Settings shows whether it's
working on that device.

## Using it during a game

- **Our team:** tap a player card, then what happened (+2, ×3, FOUL, …). After a made basket it asks
  *Assist?*; after a miss it asks *Rebound?* — one tap or ignore it. Each player button shows the jersey number with the
  player's initials under it, and the buttons narrow to fit, so **Theirs** and **Skip** are always on screen. After a free throw the shooter stays
  selected for the second shot. After a rebound or steal that player stays selected too (they often score
  next); tap another card to switch.
- **Stat first works too:** tap a key (+2, ×3, FOUL, GRENADE, …) with no player picked and it lights up and the pad
  says *Select a player for Made 2*; the next player card tapped gets it, no second tap on the key. Tap the key again,
  **Cancel**, or anything else to drop it. (TECH with no player still means a coach or bench technical.)
- **Tap feedback:** on the live scoring pad (the stat keys and the question strip above them), a tapped key lights up
  and fades back over about a second. Other buttons in the app don't.
- **The last play** shows along the bottom. Right after a play it's highlighted for a moment with an **Undo** next to
  it (for about 6 seconds; the Undo at the top right is always there). The same play recorded again in a row shows a
  count, e.g. *defensive rebound (2)*, so a repeat never looks like nothing happened.
- **One foul from out:** a player card (and an opponent's row) says **1 MORE FOUL = OUT** (or TECH / FLAG) next to the
  name, besides turning amber.
- **Big opponent lists:** past 10 numbers the opponent column switches to two columns of compact tiles (still in
  jersey order, so numbers never move), and on narrower screens five chips a row: 15–20 numbers fit without
  scrolling. The number in their latest play has a small dot.
- **Practice scoring** (Settings → Test mode): a practice game in test mode with a guide along the bottom, nine short
  steps (player then stat, stat then player, the Assist/Rebound questions, a repeat, a foul, the other team, Undo,
  the Play log). Each step moves on when it's done, or tap Skip. Nothing is saved; **End practice** leaves it.
- **The pad** has five rows: +2 / +3 / +1 / AST, the misses and STL, OREB / DREB / BLK / TO, then
  **STOP** (defensive fast break stop), **CHG**, **GRENADE** and **CLUTCH**, then **FOUL** (double width), **TECH** and
  **FLAG** (flagrant foul). **GRENADE** asks *Made 3-pointer / Made 2-pointer / Missed*: a made grenade is a normal made shot (a field goal
  attempt and make, with its points) plus a grenade; a missed grenade isn't a shot attempt or a miss in the box
  score (it counts as a grenade try), but it still costs the −0.20 for a shot attempt in Game Score. **CLUTCH** turns **clutch time** on and off. It works only in Q4 (the 2nd half when games are played in halves)
  and overtime, with the game within 8; otherwise the key is greyed and says why. While it's on, the key glows orange, the
  pad gets an orange frame and the period button says CLUTCH, and every play recorded is a clutch play (marked *· clutch*
  in the play log): a made shot is a clutch shot, and Game Score adds a bonus for good plays and an extra cost for
  mistakes (below). It turns itself off when a basket puts the game more than 8 apart, when going back to an earlier
  period and when the game ends; tap it again to end it yourself. **FLAG** is a personal foul
  (it counts toward fouling out and team fouls) that goes straight to *2 shots · who shoots?*; under NFHS rules the
  player is ejected (Rules → *Ejected at flagrants*, 0 = never; scrimmages default to 0). The opponent's pad has
  FLAG too.
- **Free throws:** entered like any other play: tap the shooter, then **+1** or **×1** for each shot (the shooter stays
  selected for the next one). The app no longer asks *Fouled on a shot? / who shoots / made or missed* after a foul, nor
  *Free throw? / Point only* in scrimmages (`FT_GUIDE` in `js/app.js` brings both back). Extra passes (XP) aren't
  recorded any more either, and they don't count in Game Score; games that have them keep them in the box score data.
- **Opponent:** switch to their tab. Tap a jersey number (or **+ Number** to add one), then +1/+2/+3 or
  FOUL. With no number picked, it's logged to their team. A number added by mistake can be removed from the number
  sheet (**+ Add a number** → *Remove a number*, two taps) as long as it has no plays. Their rows turn amber one foul
  from fouling out, without the words our cards show.
- **Top bar:** score, team fouls this quarter (slashed boxes), and on the team that shoots: **1 TO BONUS**
  when the other side's next foul is the bonus foul, **BONUS** once it's been reached; and timeouts left (tall pips = full, short pips = 30-second). Tap the timeouts to record one; a
  countdown (1:00 or 0:30) runs in the bottom bar and turns red at zero. Tap it to end early.
- **Period button:** end the quarter, go to OT, go back to fix a mistake, or end the game.
- **Undo** removes the last entry. **Play log** lets you remove any earlier entry.
- **Play log** search: buttons for the team (both, Dalton, opponent) and the kind of play (fouls, points,
  misses, rebounds, timeouts, subs, other), and a box that takes a jersey number, name, play or period, every word
  counting (`23 foul`, `#5 them`, `3s q2`, `timeout ot`). A line on top sums it up, e.g. **#23 Riverdale · 3 fouls: Q1,
  Q2, Q2**, so "when did he get his third?" is two taps and a number.
- **Reloading mid-game** (reload button, pull-to-refresh) asks first; pull-to-refresh is also turned off on
  the live screen. Everything is saved either way. (Safari on iPad doesn't show this question.)
- **Roster** (bottom bar, highlighted until the first play): a clean list for the other scorebook to copy: every
  jersey number and full name in number order, the starting five marked **S**, and the opponent numbers entered so far.
- **Subs:** open **Subs** (bottom left; the pad's old SUB key is now GRENADE) and tap anyone to take them off (dashed amber) or put them in
  (blue), in any order and with any count along the way. Nothing changes until **Save lineup**, which only
  works with exactly five picked (or everyone still eligible, if fewer than five can play); **Cancel**
  throws the changes away. Each player going in takes the card spot of one coming off, in the order tapped.
  Fouled-out and ejected players can't go back in.
- Subs are recorded in the play log (that's how plus/minus is worked out). Any sub entered before the next
  point counts exactly, so it's fine to catch up during free throws. **Undo** skips over subs; fix a wrong
  one in the Subs sheet or remove it from the play log.
- **Opponent column (wide screens):** rows shrink to fit, switching to slim one-line rows past 8 numbers,
  so about 12 fit before it scrolls.
- **CHG** records a charge taken by the selected player, then asks who on the other team was called for
  the offensive foul (tap their number, **No #**, **+ #** for a new number, or **Skip**).
- **Coach and bench technicals:** tap the team's name (above their column, or their tab), then **TECH**, and
  pick **Head coach**, **Assistant coach**, **Bench player** (pick who) or **Team**. Assistant and bench-player
  technicals count against the head coach too: the top bar shows **HC 1T** / **HC 1+1T** (amber when one more
  would eject) and **HC OUT** at 2 direct or 3 in all (NFHS; both limits and whether these count as team
  fouls are in the rules). Reports list them under each box score.
- **Technicals:** a player's card shows a red **1T** badge and turns amber after one technical; the second
  ejects them (red card, EJECTED). In the box score, **EJ** = ejected and **FO** = fouled out.

**Game day:** on a day with a game on the game schedule (or a *Game day* entry in the practice schedule) that hasn't
started yet, Home shows a big box right under the record: the opponent and logo, time, home or away, and the day's note (e.g. where to
meet). On those days it takes the place of the Today / Tomorrow row, with a small **Practice schedule ›** link in its
corner. Once the game starts, the live game card takes over (and the Today / Tomorrow row comes back).
The box, the Today/Tomorrow line and the practice schedule also say which **jerseys** to wear: white at home and
black away by default (home or away comes from the game schedule, or the game-day note). Full-access accounts can
change it for any game day on the practice schedule (White, Black or Blue); scheduled games in the next three weeks
get a row there for it even without a note.

**New for players:** a player's page shows what's new from their latest game: season highs (points, rebounds,
assists, steals, blocks, 3-pointers, Game Score), firsts (first 3-pointer, first double-double) and season milestones
(e.g. 100 points, 50 rebounds). A player signed in to their own account also sees the first of these on Home for 10
days after the game, linking to their page. (Only with *All games* shown, so a "season high" is one.)

**What a stat means:** tap any column heading in the stats, a player page or a game report (the dotted-underlined
ones: PTS, OR, eFG%, USG%, +/−, …) for a one-line explanation; a heading that sorts still sorts.

**Practice schedule:** Home shows **Today** and **Tomorrow** at the top for every account (players and coaches
too): a practice, open gym, day off or game day, with its time and place. On a game day the game comes from the game
schedule as it is (nothing is added to or changed there), and the day's entry only adds its note, e.g. *Meet at 4:30 in
the locker room*; if the game isn't on the game schedule, the entry can name it. **Practice schedule ›** lists the
days ahead; full-access accounts add, change and remove days there (one entry per day; adding a day that has one
replaces it). It's stored in the record as `meta.practice` and syncs like the roster. The weeks of 2–6 and 7–13 Dec 2026
were added from the coach's messages (`PRACTICE_WEEKS` in `js/app.js`; each week is added once, on a full-access device).

**One device scores a game.** The device that opens a live game is its scorer. On other signed-in devices the game
updates live but is view-only, with a banner saying who's scoring and **Take over scoring** (two taps) to move it.
Leaving the game frees it, and a claim goes stale after 3 minutes without activity (e.g. the tablet went to
sleep). Name each device in Settings → Account and sync. During a game, **Box score** opens both teams' box
scores without leaving the game (also on view-only devices).

## After the game

**End game** plays a short finish: the tiger and the opponent's initials, both scores counting up, a
WIN / LOSS / TIE stamp (confetti for a win), the period-by-period results and the top performer. Tap once to
skip to the end; **See the report** (or another tap) closes it. It plays only when you end a game. With reduced motion turned on, it shows the finished card without animating.

A game's report has two pages, picked by the tabs at the top: **Dalton** and the **opponent**. Each starts with a
**Game** section for both teams (line score, score margin, head to head, game flow, running score), then a labeled
**Dalton stats** or **<opponent> stats** section (at a glance, box score, who scored; ours adds lineups, theirs is by
jersey with points in each quarter, who fouled out and their timeouts). **Print** asks for either page or both.
**Both pages** prints the Game sheet once, then a Dalton stats sheet and an opponent stats sheet, each under a
colored banner, with nothing repeated. Saved files and published links carry everything on one page.

**Quarters played:** each game report (and the live **Box score**) has a table of the quarters (or halves) every
player was on the court: ● for each one, **S** for starters and the total. A player counts for a quarter when they
were on court for any play in it or came in during it (from the logged subs; `SBCore.periodsPlayed`).

**A game opens straight on its detailed stats** (the Dalton page, with the opponent's page one tap away). The
Overview page is gone from the app and from **Print** (both pages, or either team's page).

The detailed report has the key team numbers at a glance, the line score, a score-margin chart (who led and by
how much through the game, with period dividers; hover over it, or touch and slide along it, to see the
score, margin and basket at any point), the full box score, head-to-head bars, who scored (2s,
3s and free throws for both teams), the opponent box score, the lineups used with their plus/minus, game
flow (top performer, lead changes, runs, timeouts) and a running-score grid like the paper book. The charts
are plain HTML/SVG, so they also show in the saved file, the published link and print.

- **Email** opens the mail app with the score, scoring and team stats as text (plus the link if published).
- **Publish link** uploads the report to a private, unlisted link (needs the publishing worker below).
- **Save file** saves a single HTML file you can attach to an email or open anywhere.
- **Share file** (Android and iPad, https address only) opens the tablet's share menu with the report
  file attached and the score summary as the message: Bluetooth (no Wi-Fi needed), Gmail, Drive, etc.
- **Print** prints on Letter paper. Best done from a laptop by opening the published link or saved file.
- **Names on reports:** jersey only / first name + initial / full name, per report or as a default in Settings.
- **Shooting percentages:** in Settings, set 2s, 3s or free throws to N/A if you don't record their misses.
  FG% shows N/A if either 2s or 3s are off.

**Game Score** is the main one-number stat for a player's game:

- Raw score (per game; the diminishing returns are per game, so a season shows the average of its games) =
  points + made shots + made free throws + offensive and defensive rebounds + steals + blocks + assists + charges,
  each with diminishing returns: the n-th point is worth 1.00 for points 1–5, 0.90 for 6–10 … 0.50 from 26;
  made shots max(0.10, 0.40 − 0.02(n−1)); made free throws max(0.10, 0.45 − 0.02(n−1)); offensive rebounds
  max(0.25, 0.75 − 0.05·⌊(n−1)/3⌋); defensive rebounds max(0.15, 0.50 − 0.05·⌊(n−1)/3⌋); steals and blocks
  max(0.20, 1.00 − 0.10·⌊(n−1)/2⌋); assists max(0.25, 1.00 − 0.075(n−1)); charges max(0.50, 1.25 − 0.05(n−1));
  plus 1.25 per defensive fast break stop, 0.25 per clutch shot (extra passes no longer count);
  in clutch time, on top of each play's usual value: +0.20 per made free throw, +0.15 per rebound, assist, steal,
  block, charge or stop; −0.40 per missed free throw, −0.20 per missed shot, −0.50 per turnover, −0.25 per foul
  (`SBCore.CLUTCH_GS`; a made shot in clutch time is a clutch shot, +0.25);
  − 0.20 per field goal attempt (missed grenades too) − 0.55 for each of the first five misses + M per miss after
  that, M = −0.10 − 0.05·min(19, ⌊(100 − FG%) ÷ 5⌋) (FG% and misses leave out missed grenades, which only pay the
  −0.20; made grenades are normal made shots);
  − the n-th free throw attempt min(0.10, 0.40 − 0.02(n−1)) (0.40 down to 0.10);
  − 0.75 per foul (the box score's PF, so technicals and flagrants count here too) − 3 per technical − 2 per
  flagrant − 10 per ejection; − the n-th turnover min(10, 1 + 0.05(2^(n−1) − 1)) (1, 1.05, 1.15, 1.35, 1.75,
  2.55, 4.15, 7.35, then 10 each).
- Game Score = raw × 100 ÷ 32, kept between 0 and 100 (a raw score of 32 or more is 100), shown to two decimals.
  Typical games: 2 pts and a rebound ≈ 4; 6 pts, 3 reb, 2 ast ≈ 20; 12 pts, 5 reb, 3 ast ≈ 38; 22 pts, 8 reb,
  4 ast ≈ 62; 32 pts, 12 reb, 6 ast ≈ 95. (Until Dec 2026 it was raw × 100 ÷ 36 and extra passes added 0.25 each;
  every game, old ones included, is now worked out with the new formula.)
- Scale: 80+ Amazing · 60–79.99 Outstanding · 45–59.99 Excellent · 30–44.99 Good · 15–29.99 Average ·
  0–14.99 Below Average · Poor = a raw score below 0 (shows as 0). Chips are colored by the scale everywhere, and a
  key with each level's color and range sits under the box score, the Game Score chart and *Who did what* (so it
  prints and goes out in saved files and links), under the live Box score, and in Settings → **Game Score**.
- Where it shows: the game report (a GS column next to PTS, a Game Score chart, the top performer, the Overview's
  leaders and *Who did what*), the live Box score, the email text, Home's season leaders, the Stats overview (average
  Game Score, leader card, best games, players table sorted by it, the scale), Team (average and by game), Players
  (per game and advanced columns, sortable), Leaders (average and single-game high), Game log (top Game Score) and
  each player page (a big Game Score on top, Game Score by game, the scale, splits and the game log).
- **How Game Score works** (`#gamescore`, for every account: coach, view-only and player) explains it on one page:
  the short version, a worked example (pick a game and a player: one row per part with its count, working and what it
  adds, then the raw total, raw × 100 ÷ 32 and the final score with its level), the scale, and every part of the formula
  in plain English. It opens on the signed-in player's latest game, otherwise the latest game's best Game Score;
  `#gamescore/<gameId>~<playerId>` opens on one player's game. Links to it: the Game Score note on the stats sheets,
  the big Game Score at the top of a player page (tap it, or hover for a *How is it worked out?* button; it opens on their latest game), a button under each game report, Settings → Game
  Score and Home's Stats links. The rows come from `SBCore.gsParts(line)`, which a test checks against `rawScore`.

**Points by quarter** for checking against another book: the report (both pages' versions and the Overview), the live
Box score and the email list every Dalton player's points in each period, with the team row (it matches the line
score) and the running total. The running-score grid ends with each period's score and the score at the end of it.
The live Box score's opponent tab shows their points by period too.

**Plus/minus** (+/−) is our points minus theirs while each player was on court. It's counted for games
started after subs were recorded (Nov 2026 onward); older games show —.

**Stats** (home screen → Stats, or the links under Season leaders) **opens on the Overview**: record, last 5,
streak, points for and against, the top three in points, rebounds and assists per game, the last five
results (tap one for the game) and one table of every player's games, points, rebounds and assists (tap a
player for their page). **Detailed stats** brings up the tabs (Team, By player, Players, Leaders, Lineups,
Game log), back on the one used last; **‹ Overview** returns. The **Games** menu limits
everything to all games, home, away, wins, losses, the last 5 or 10, or scrimmages (which are otherwise
left out). **Show Number / Initials** labels players by jersey number or initials across the stats, the
leaders and the prints; it's remembered on each device.

**By player** (a Stats tab, and a link on Home) has a card for each player on the roster (points, rebounds
and assists per game, games played, scoring high) that opens their page. **A player page opens on its Overview:**
points, rebounds, assists and steals per game with their rank on the team, shooting, points by game, season
highs and the last five games. **Detailed stats** shows everything else (and stays on while you move from
player to player); Print offers either one. Each player page has a row
of every jersey along the top to jump straight to anyone. Print on the By player tab picks every player's
page.

**Impact numbers.** Each player page has **player ratings**: an overall rating (OVR) and five ratings from 40
to 99 (scoring, shooting, playmaking, rebounding, defense), measured against teammates and pulled down a little
after only a game or two. Detailed stats adds an **Impact** block: efficiency (EFF: points + rebounds + assists +
steals + blocks − missed shots − missed free throws − turnovers), PER (efficiency per period played, team
average 15; there's no clock, so periods stand in for minutes), points created (points + 2 × assists), clutch
points (last period or overtime, game within 5), hustle plays, triple-doubles, per-full-game numbers, assist and
turnover rates, the record when playing and starting, and bench scoring. Players → **Impact** has all of these
in one sortable table, and Leaders adds EFF, PER, points created, clutch points, hustle plays and OVR.
Only full-access accounts see the ratings; coach (view-only) and player accounts, and **View as** either, never do,
not even in search. Settings → **Player ratings** hides them for everyone (the other numbers stay).

**Search** (the magnifier at the top of Stats and player pages; it opens into a search field, and × or
Escape closes it): as you type, a list of matching players, stats
and games appears. Tap one, or press Enter for the first. A player or game opens it, and a stat opens the
players view sorted by it with that column highlighted (e.g. "free throw" → Shooting, FT%), or opens its sheet
right at that line, highlighted for a couple of seconds
(e.g. "close games" on Team). Searching for a player or opponent also narrows the lists on the current tab
to matching rows; **Show all** (or Escape) clears it.

Tabs:

- **Team:** record (home/away, streak, last 5), points for and against, average scoring by quarter,
  margin by game (wins up, losses down), points and shooting percentages game by game,
  shooting (2s, 3s, FTs, effective FG%, true shooting %), where the points come from, possessions and
  points per 100, assists and turnovers, game situations (close games, leading/trailing at half, scored
  first), fouls and free throws, results by opponent, and single-game team highs.
- **Players:** per game, totals, shooting and advanced views, listed by games played (most first); tap a
  column to sort by it (again to flip, a third time to go back to games played). Each view has a chart:
  production bars (points, rebounds, assists, steals + blocks), a volume-vs-efficiency scatter, and on/off bars. Advanced has game score,
  share of team points, usage, assist-to-turnover, double-doubles, quarters played, plus/minus and on/off
  court net points per 100 possessions.
- **Leaders:** top 5 in 18 categories and single-game highs.
- **Lineups:** every five-player unit with possessions, points for/against and net per 100, and the record
  of each starting lineup (from games that recorded subs).
- **Game log:** each game's team numbers and top scorer.

**Scouting report:** for any team you've played this season, **Scout** (on the schedule and Up next, New game, a
live game's Box score, and the Opponents table) opens their record against you, scoring by quarter, how they
score, **Watch for** (top scorers, 3-point shooters, free throw shooters, foul trouble), every jersey number with
points, 3s, free throws and fouls, how our players did against them, and the games. **Print** prints it.

Tap a player anywhere for their page, headed by their jersey in the team color: season line, rank on the team in each stat, shooting bars, points
mix, impact numbers, points by game and by quarter, season highs, splits (home/away, wins/losses, started/
bench, last 3), their best lineups and the full game log. Tap a game to open its report.

There's no game clock, so nothing is per minute. Possessions are estimated from our plays
(FGA − OREB + TO + 0.44 × FTA); the opponent's misses aren't recorded, so their possessions are taken to
equal ours.

**Print** (top right on Stats and player pages) opens a list of sheets: team, the four player views,
leaders, lineups, game log, this player's page or every player's page. Each prints on its own page,
with wide tables in landscape. Best from a laptop or with Save as PDF.

**Back up** from Settings after each game (saves a .json file to Downloads). Restore it from the same page.

## Schedule

Home → **Schedule**, then **Add games** at the bottom (it opens on its own when the schedule is empty):
upload a CSV (Google Sheets: File → Download → CSV; Excel: Save As → CSV) or paste the
schedule, one game per line, then check the preview and add. Columns can be in any order (date, opponent,
home/away, location, time), with or without a header row; lines like "Tue Dec 2 @ Trinity 4:30 PM" or
"12/5 vs Riverdale" work too. Dates without a year are placed in the current season. Games already on the
schedule are skipped. You can also add games one at a time.

**Edit** on an upcoming game changes its date, time, opponent, home/away, game or scrimmage, and location (full
and coach accounts; games already played can't be edited).

The next three games show under **Up next** on the home screen; **Start game** opens New game with the
opponent, date, place and home/away filled in, and the schedule then shows Resume or the final score.

On New game you can also enter the opponent's jersey numbers so their column is ready at tip-off: tap the
number on the pad and **Add** (a keyboard works too: digits, Backspace, Enter). Each number shows as a chip
(tap to remove), with a count next to your roster size.
When it's a team you've already played this season, their numbers from those games (games and
scrimmages) are filled in as soon as you type or pick the name; remove anyone who isn't playing. Numbers
you type yourself are never replaced.
Schedule entries can be scrimmages (Start scrimmage opens the scrimmage setup) or have the opponent
`TBD` (tournaments), which leaves the opponent blank on New game.

**Roster:** the players are listed first; **Add players** at the bottom opens the form (it opens on its own when
the roster is empty) and stays open after each add for the next one.

**No jerseys yet?** On Roster, leave Jersey blank. The player shows with their initials (cards, subs,
running score) and by name elsewhere; type the number in on Roster later and every game, including ones
already played, shows it.

## Opponent logos

Opponents are shown with their school's logo (in the schedule, the games list, the live game's top bar, reports, the
finish animation, scouting reports and the stats tables), matched by name in `OPP_LOGOS` in `js/app.js`. The
images in `icons/opp/` are round 256 px badges made from each team's athletics logo (from the team pages on MaxPreps,
except Horace Mann's and Dwight's, from their own athletics pages; the logos belong to the schools). A team without one gets a grey badge with its initials. To add one: save a 256 px round PNG as
`icons/opp/<name>.png`, add a line to `OPP_LOGOS`, and add the file to the list in `sw.js`.

## Test mode

Settings → **Test mode** → **Start test mode** (or **Start with sample games**) lets you practice or try
things without keeping them: nothing is saved on the tablet or synced, and changes from other tablets
are ignored meanwhile. An amber frame and a **TEST MODE · nothing is saved · Exit** bar show it's on.
**Exit**, or any reload, puts everything back exactly as it was.

## Battery test

Settings → **Battery test** plays a pretend game in test mode (nothing saved) for as long as a real game with
one overtime takes: each period at about 2.4 × its clock minutes, short breaks, a 10-minute halftime and an
overtime (1 h 41 min with 8-minute quarters), with a play every 8 seconds while the ball is live and the
screen kept on. It stops by itself and shows the % the whole game used, % an hour and hours on a full charge.
Tap **Stop** in the bar at the top to end early; it then works out a full game from the rate. Run it unplugged
at game brightness. Fire tablets and Chrome report the battery, so it's read by itself; an iPad (Safari)
doesn't, so you type the % from the status bar at the start and the end (and set Auto-Lock to Never for the
test). Time with the app in the background isn't counted. Results are kept on that device and listed under
Battery test, so you can compare devices.

## Confirmations

Starting a game also asks you to type a short code shown in the box (4 letters and numbers, new each time; capitals
don't matter): **Start game** stays greyed out until it matches, so a game can't be started by a stray tap.
Ending a game (it says if it's early or tied), reopening one, starting or switching a
season, copying last season's roster and publishing a report each ask first, with Cancel and the step's own
button. Removing plays, players, scheduled games and deleting a game keep their tap-twice buttons.

## Scrimmages

On New game, set **Type** to **Scrimmage**. The quick setup has quarters (4, 5, 6 or 8) and minutes; the
last scrimmage's settings are remembered, and **More options** has every rule. By default a scrimmage:

- doesn't count toward the season record, stats, leaders or player game logs (it shows with an **S** and a
  Scrimmage tag in the games list);
- scores each quarter on its own: this quarter's score shows under the period in the top bar (QTR 4–2),
  ending a quarter says who won it, and the report shows each quarter's winner and quarters won;
- lets you add quarters whenever you like (Period button → **End Q6 · start Q7**) and end at any time;
- has unlimited timeouts, no foul-outs and no bonus;
- handles the shooting-foul rule (points for the shot + 1 free throw) through **+1**: after each +1 the pad
  asks **Free throw?** — **Free throw** (or just carry on) keeps it a made free throw; **Point only** or
  **2 points** (fouled on a 3) turns it into points that don't count as a shot, so FT% isn't affected.
  Reports show these in an **SF** column (and as green slashes in the running score).

Otherwise the live screen looks and works exactly like a real game (same score display, foul boxes and
timeout pips, just without limits), so scoring a scrimmage is good practice for game day.

## Rules

Settings → **Rules for new games** sets the defaults: periods (4 quarters or 2 halves, shown as Q1–Q4 or
H1–H2), minutes, foul-out and technical limits, the bonus and an optional double bonus, whether team fouls
reset each period, each half or never, whether they carry into OT, and timeouts (full and 30-second, per
game or per half, plus extra per OT). Each game keeps its own copy: change it for one game on the New game
screen (**Change rules for this game**) or mid-game from the period button (**Rules for this game**).

Defaults to NFHS as played in the Ivy Prep league: 4 × 8 min, foul out at 5 (technicals count toward the 5),
ejected on a 2nd technical, bonus on the 5th team foul
each quarter (4th-quarter fouls carry into OT), 3 full + 2 30-second timeouts, OT 4 min with 1 extra
timeout. All editable in Settings; each game keeps the rules it started with.

## Setting up the tablet

The app must be served over **https** for offline mode and home-screen install. Use **Chrome** on the Fire
(not Silk) — Chrome 95, the last version for Android 5, supports everything the app uses.

The app is hosted on GitHub Pages at **https://c28aa1-rgb.github.io/scorebook/**. Every push to `main`
redeploys it within a minute or two.

It's also on Cloudflare Pages at **https://dalton-scorebook.pages.dev/** (the same app and data; sign-in works
there too). That copy doesn't update on a push: after pushing, run `node tools/deploy-cloudflare.js` (it uploads
only the app's files; sign in once first with `npx wrangler login`). Each address keeps its own offline copy and
home-screen app, so a device should stick to one of them.

1. Open the address in Chrome on the Fire, then menu → **Add to Home screen**. It launches full screen,
   landscape, and works with no Wi-Fi after the first load. On an iPad, use Safari → Share → **Add to Home Screen**.
2. In a browser tab, the **Full screen** button (home screen and live game) hides the browser bars. Settings →
   Screen can make games open full screen automatically.

Data is saved per address, so games entered at a local test address don't appear on the hosted one.
Move them with Settings → **Save backup file** and **Restore from backup**.

## Cloud sync (Firebase)

With `js/firebase-config.js` filled in, the app asks for Google sign-in before anything else and only
lets in accounts on the access list (see below). Every change is saved on the tablet first and
then to Firestore, so scoring never waits on the network; changes made offline upload when the tablet is
back online, and signing in on another tablet shows the same games. Settings → **Account and sync** shows
the account, the sync state and **Sign out**. Backup files still work as an extra copy.

How the roster, schedule, seasons and settings sync (since v33): copies from different tablets are merged
item by item, so a tablet with an older copy adds what it has instead of replacing everything, and
deletions are remembered so they don't come back. Single settings take the newest change. A tablet with
nothing saved yet always takes the cloud's copy on its first sign-in (before v33 a brand-new tablet or
browser could replace the cloud copy with a blank one). **Restore from backup** replaces the record on every
tablet. A tablet only sends the record after it has read the server's copy in that session, and not
while offline (offline changes are merged in when it reconnects).

**Safeguards (since v34):**

- **Automatic backups:** every save keeps an hourly snapshot of the roster, schedule, seasons and settings
  in `books/dalton/history`, plus one from the start of each day that isn't overwritten that day. A snapshot is
  only written when the record differs from the newest one (each carries a fingerprint, `fp`, of its contents
  without the save time), so saves that change nothing add no backups. Signing in on a full-access or view-only
  account makes sure at least one snapshot of the current record exists (so after clearing `history` in the
  console, the next sign-in saves a fresh one). **Back up now** (Settings → Automatic backups) saves one
  straight away, changed or not. Settings
  → **Automatic backups** lists them; **Restore** (two taps) puts one back on every tablet. Games aren't
  part of these snapshots (each game is its own record and is protected by the lock below). A tablet also
  keeps its previous copy in `localStorage` (`sb-meta-before-sync`) whenever a sync shrinks its roster or
  schedule.
- **Database rules** (`firestore.rules`): a save can't remove more than 5 players or 5 scheduled games at
  once, or empty either list, unless it's a restore. The book can't be deleted, and backups can't be deleted
  from the app.
- **Finished games lock** one hour after **End game**: no tablet can reopen, change or delete them after
  that (publishing the report link still works), and a sync never removes a finished game from a tablet.
  Until then the report shows when it locks. Corrections after that are made in the Firebase console (or
  with the admin API), which the rules don't apply to.

The Firebase project is **daltrillion-admin** (shared with Daltrillion, which doesn't use Firestore; the
scorebook is its own web app there, "Dalton Scorebook"). Google sign-in is enabled and
c28aa1-rgb.github.io and dalton-scorebook.pages.dev are authorized domains, so sign-in works on both addresses (not on
localhost unless that's added under Authentication → Settings → Authorized domains).

Data lives under `books/dalton` (roster, seasons, schedule, settings) and `books/dalton/games/{id}`.
**Anyone with a Google account can sign in, but only accounts on the access list get in.** Firebase lists every
account that ever signed in (Authentication → Users), including strangers; an account that isn't on the list sees
*This account isn't allowed in* (its email, why, and **Use a different account** / **Sign out**) and nothing else, and
the database rules refuse it anything. An account taken off the list while the app is open is locked out at once
(*Access removed*).
**Who can sign in** is kept in the database, not in this repo (which is public): one document per Google
account in the `access` collection, named by the email address in lower case (e.g.
`access/coach@dalton.org`, any fields). To add or remove someone, open the Firebase console → Firestore
Database → `access` and add or delete their document. `firestore.rules` only lets accounts with a
document there (and a verified email) read or write `books/`, and nobody can change `access` from the app.
Deploy rule changes with `firebase deploy --only firestore:rules`.

**View-only accounts** (coaches on a laptop): add `role: "view"` (a string field) to their `access` document.
They can see games (live ones too), stats and reports, print and save them, and add, edit and remove players
and scheduled games. They can't start, score or end games, or change seasons or settings: those buttons are
hidden, fields are locked, a **View only** note (with × to close it) shows on Home, and the database rules
refuse those writes anyway (their roster and schedule changes are saved field by field). Test mode and the
battery test still work for them, with everything unlocked, since nothing is saved there. The exception is
**Start with sample games** on a view-only account: it previews the app exactly as that account sees it, with the
limits on, the sample games, and the sample game in progress scored live by a pretend scorer's tablet (a play
every 6 seconds, to the final in about 5 minutes). Remove the field to
give full access. The app watches the access document while it's open, so a role change applies within
seconds on every signed-in device, with no sign-out needed.

**Releasing games to players:** player accounts see every game's score and result, and the team record, points per
game and points allowed count every game; but a game's stats are only theirs once it's released. Each game's report
shows a bar: *Hidden from players* with **Release to players**, or *Released to players · date* with **Revoke**; both
ask for confirmation, and only full-access accounts can use them (view-only coaches see the status). Home marks games
that aren't released (**Not released**). For a player, an unreleased game (live ones too) shows its score with
*Stats soon* and can't be opened (a tap says the stats aren't available yet), and its player stats are left out of
the stats pages, player pages, season leaders, scouting, search and the Game Score page. Releases are stored in the
record (`meta.released`) and sync to every device. This is a view rule in the app: the database rules still let a
signed-in player account read every game.

**Player accounts** (players, on a phone or computer): add `role: "player"` to their `access` document. They
see Home, live games, every game report, all the stats and player pages, the schedule and the roster (a list;
each player opens their page), and can print or save a copy. Nothing else: no editing the roster, no adding or
removing scheduled games, no settings (Settings becomes
**Account**: sign out, number or initials, app version), no test mode. A live game opens as its live overview,
which updates by itself as the game is scored. The database rules refuse every write from a player account, and
the app doesn't try any.

To give every player on the roster a player account at once, run `tools/grant-player-access.js` on your own
computer with the project's admin key (Firebase console → Project settings → Service accounts → Generate new
private key; never commit or share it):

```
npm install --no-save firebase-admin
node tools/grant-player-access.js path/to/key.json           # preview: lists who would be added, changes nothing
node tools/grant-player-access.js path/to/key.json --apply   # adds them
```

It adds `access/<email>` with `role: "player"` for each roster email (current season; `--all-seasons` for all)
that has no entry yet. Existing entries are never changed, so a coach on the roster keeps full access; it lists
them with their role, plus players with no email or one that doesn't look right.

**My stats.** Each player on the roster can have a school email (the Email field on the Roster screen, or when
adding a player). Anyone who signs in with that email, on any kind of account, gets a **My stats** button at the
top of Home that opens their own player page; a player account's Account page says whether it's linked. Emails
only show on the Roster screen for coaches and full-access accounts.

**View as** (Settings, full-access accounts only): see the app the way a coach or a player sees it, on that device
until **Back to my view** (the purple button at the bottom left). Player view asks which roster player to be, for
their **My stats** button. The limits are real while it's on: a player view can't change anything, and a coach
view can only edit the roster and schedule.

**Full screen** (the button, and going full screen when a game opens) is only for full-access accounts; view-only
and player accounts don't get it.

**Phones.** Every screen fits a phone held upright: Home's header is the Dalton logo and one line of buttons,
every header stays on one line, the stat tabs scroll sideways, and the
stat sheets, reports and player pages stack into one column. The scoring screen needs a tablet or laptop, so on
a phone (any account) a live game opens as its live overview instead, and New game and Start game aren't shown. Saved and published reports fit phones too.

**Add to Home Screen tip:** on a phone, from the second time the app is opened in that browser, a card explains how
to add it to the home screen, with steps for the browser in use: Safari, Chrome, Firefox and Edge on iPhone; Chrome,
Samsung Internet, Firefox and Edge on Android (plus an **Install now** button where Chrome offers one). Opened inside
another app (Instagram, Gmail…), it says to open the page in Safari or Chrome first. **Got it** hides it for good, **Later** brings it
back three opens on. It never shows once the app runs from the home screen, or on tablets and computers.

**Offline:** once an account has signed in online on a tablet, the app opens there with no internet:
the sign-in and the "allowed" answer are remembered, and it starts straight from the tablet's copy
without waiting on the network. Everything scored offline uploads when the tablet is back online, and
the app then catches up with changes from other tablets. The very first sign-in on a tablet needs internet.

The Firebase SDK is bundled in `vendor/firebase` (so sign-in works offline once cached) and is only loaded
when a config is set; with `config: null` the app runs on the tablet alone, as before.

## Publishing reports and notifications (optional)

One Cloudflare Worker does both: **Publish link** (a private, unlisted link to a report) and the notifications sent
when a game's stats are released. It's a single file, `worker/src/index.js`, set up in the Cloudflare dashboard:

1. **Workers & Pages → Create → Create Worker** (Hello World), name it `scorebook-reports`, **Deploy**.
2. **Edit code**: replace everything with the contents of `worker/src/index.js`, **Deploy**.
3. **Settings → Bindings → Add binding → KV namespace**: variable name `SCOREBOOK`, namespace `scorebook`, add.
4. **Settings → Variables and Secrets → Add**: type **Secret**, name `PUBLISH_KEY`, value: a long password you make up.
5. Open the worker's address (`https://scorebook-reports.<your-subdomain>.workers.dev`): it says *Scorebook worker is
   running.*
6. In the app: Settings → Sharing → **Publish address** = that address, **Publish key** = the same password.

Reports, notification subscriptions (at most 500) and the notification keys (made by the worker on first use) live in
the KV namespace. (`worker/wrangler.toml` does the same from the command line: `npx wrangler deploy`, then
`npx wrangler secret put PUBLISH_KEY`.)

## Notifications

Players (and anyone else) can get a notification when a game's stats are released: Settings / Account →
**Notifications** → **Turn on notifications**. It works in Chrome, Edge, Firefox and Safari on computers and Android,
and on iPhone and iPad (iOS 16.4 or later) only in the Home Screen app; the section says what to do on each. Releasing
a game sends one to every browser that turned them on ("Game stats are out · Dalton 52, Riverdale 50 (W) · Dec 2"),
and tapping it opens that game. Each browser is subscribed on its own; **Turn off notifications** stops it.
Player and view-only accounts are also asked on Home (*Get notified when stats are out?*: **Turn on**, **Not now**
(asked again three opens later) or **Don't ask again**) once the worker is set up and the browser can get them; on
iPhone that's in the Home Screen app, after the Add to Home Screen tip.

## Lacrosse and teams

The same link serves more than one team. Each team has its own data, kept separately on the device and in the database:

| Team | Key | Page | Firestore book |
|---|---|---|---|
| Basketball | `bball` | `index.html` (unchanged) | `books/dalton` (unchanged) |
| Boys' lacrosse | `blax` | `lax.html?t=blax` | `books/dalton-blax` |
| Girls' lacrosse | `glax` | `lax.html?t=glax` | `books/dalton-glax` |

**Which teams an account opens** comes from its `access` document:

```
{}                                       // old format: basketball, full access (no change needed)
{ role: "player" }                       // old format: basketball, as a player
{ teams: { blax: "player" } }            // boys' lacrosse only
{ teams: { bball: "full", blax: "view" } }  // both, with a role in each ("full", "view" or "player")
{ teams: { blax: "manager" } }           // runs boys' lacrosse, and approves its players (below)
```

If `teams` is there, it decides everything (and `role` is ignored); otherwise the document means basketball only, with
`role`, exactly as before. Signing in:
- An account with one team goes straight to it.
- An account with more than one opens the team it used last on that device. A **⇄** button on Home (and **Sports** in
  Settings / Account) lists its teams, and opens another with one tap. There's no second sign-in.
- An account with no team sees *This account isn't allowed in*; one that opens a page for a team it doesn't have is
  sent to one it does.

**Team managers** run a lacrosse team without the owner adding each player. The owner makes one person the manager
(`teams: { blax: "manager" }`, by hand in the Firebase console or with `tools/set-team-role.js` below). The manager
can do everything a full account can on that team, nothing on the others, and approves players from the **Roster**:
typing a player's school email approves it for that team, so they can sign in as a player (read-only: the team's
released games and stats, and their own My stats). A chip next to each email shows *Can sign in*, *Approving…*, *Not
approved: tap to retry*, *Check the email* or *No email*. Removing the player, or changing their email, takes the
old email off (unless another player on the roster has it). Settings → **Team access** lists every approved email,
with Remove. Approvals live in `books/<book>/members/<email>` (`{ role: "player", name, by, at }`), separate from
the `access` list, and `firestore.rules` lets a manager write only player entries, only for their own team, signed
with their own email; they can't touch `access` or any other team. A full account on the team can approve too;
view-only coaches and players can't. Basketball is unchanged: its access still comes only from `access`.

```
node tools/set-team-role.js path/to/key.json coach@dalton.org --team blax --role manager           # preview
node tools/set-team-role.js path/to/key.json coach@dalton.org --team blax --role manager --apply   # do it
```
`--role` is `manager`, `full`, `view`, `player` or `none` (takes that team away); `--team` is `bball`, `blax` or
`glax`. It keeps the entry's other teams, and an old-format entry keeps its basketball role.

The roster has no position field: the goalie lists (New game, *Who's in goal?*) put players who have been in goal
first, and the faceoff/draw question suggests whoever has taken them, all from the games already scored.

**Lacrosse scoring** (`lax.html`) works like basketball: roster, schedule (same import), new game, one scorer per game,
Undo, play log, test mode, backups, reports, season stats and player pages, releasing games to players. Rules are a
setting: boys (4 × 12 min quarters, 4 min overtime, 2 timeouts a half) or girls (2 × 25 min halves, draws and cards
in place of faceoffs and penalties). Scoring:
- **Dalton**, pick a player then a key (or a key then a player): GOAL (asks *Assist?*), shot SAVED / WIDE / POST /
  BLOCKED, GB, CT, TO, FO WON / FO LOST (asked for after every goal and at the start of each period), PEN (minutes or
  technical; just recorded, no timer), SAVE, CLEAR ✓ / ✗ and TIMEOUT. The **Man-up / Even / Man-down** switch marks
  extra-man goals; a penalty sets it to man-down and a man-up goal back to even.
- **Opponent**: goals only. **THEIR GOAL** asks for the scorer's number (or skip).
- **Goalies**: pick who's in goal (*In goal:*). Each SAVE and each opponent goal counts for the goalie in net, so the
  shots on goal they faced are saves + goals against, and **save % = saves ÷ (saves + goals against)**.
- Tablet first: a scoreboard bar on top (score, period, timeouts, Undo), the goalie card and player cards on the
  left, and the keys on the right in groups (Shots, Ball, Faceoffs/Draws & clears, Defense), each key showing its
  count so far. Follow-up questions (assist, who took the faceoff, their scorer's number) open in place of the keys.
  It also works on a phone held upright.

**Lacrosse stats** (`js/lax-stats.js`), with the same games filter as basketball (home, away, wins, losses, last 5,
last 10, scrimmages): **Overview**, **Team** (record splits, goals by period, game-by-game margins, shooting, man-up
goals, faceoff/draw and clear %, close games, comebacks, runs), **Players** (per game, totals, shooting, ball &
faceoffs, defense & goalies, Game Score; sortable), **Goalies** (save % by game and by goalie), **Faceoffs** (or
**Draws**), **Leaders**, **Game log** and **Opponents** (a scouting page per school with their scorers by number).
The Team sheet also has every stat **by period** for the season (goals, shots, saves, ground balls, faceoffs, clears,
man-up goals, penalty minutes, timeouts; the best period shaded), goals scored while ahead / level / behind, penalty
kill (penalties with no man-down goal against), penalties by type and the most penalized players.
Each player has a page with charts, splits, season highs, their share of the team's totals, goals while ahead / level /
behind, penalties by type, who they assist and who assists them, and a game log.

**Search** (the magnifier on Stats and player pages) finds players by name or number, games and scouting pages by
opponent or date, and any stat: its index is read from the sheets themselves, so every number on them can be found
("save %", "close games", "faceoffs by quarter", "slashing"). Enter opens the first result: a Players column is sorted
and highlighted, anything else is scrolled to and flashed. On a sheet, typing a name narrows its lists.

**Game report** (`#report/<id>`, also the saved file and print; `js/lax-report.js`): top performers (player of the game
by Game Score, top scorer, ground balls, caused turnovers, faceoffs or draws, the goalie), key numbers, the line score, a
**scoring flow** chart (the margin after every goal, by period, with lead changes, ties and runs), **period by period**
(goals bars and every stat per period), how the shots ended for both sides, the possession battle (faceoffs, turnovers,
clears, shots on goal, man-up goals), who did what (points, ground balls, caused turnovers, faceoffs, Game Score), the box
score, assists, goalies with saves by period, their goals by number, penalties or cards with penalty kill, and the
scoring order. The numbers come from `gameStory` in `js/lax-core.js` (tested). The live Box sheet stays compact.
**Game Score** (lacrosse's, `gameScore` in `js/lax-core.js`, tested) rates one game from 0 to 100 like basketball's,
with the same colored chips. Good plays earn less the more there are in a game: the i-th is worth
max(min, start − drop × floor((i − 1) / every)). Mistakes cost more: the i-th costs min(max, start + rise × (i − 1)).

| Good plays | start | drop | every | min |   | Mistakes | start | rise | max |
|---|---|---|---|---|---|---|---|---|---|
| Goals | 1.00 | 0.05 | 2 | 0.25 | | Missed shots (shots − goals) | 0.25 | 0.05 | 0.70 |
| Assists | 0.85 | 0.05 | 2 | 0.20 | | Turnovers | 0.50 | 0.10 | 1.40 |
| Caused turnovers | 0.85 | 0.05 | 2 | 0.20 | | Faceoff losses | 0.20 | 0.05 | 0.60 |
| Saves | 0.65 | 0.05 | 5 | 0.20 | | Goals against (goalie in net) | 0.30 | 0.05 | 0.80 |
| Ground balls | 0.40 | 0.05 | 3 | 0.10 | | | | | |
| Faceoff wins | 0.35 | 0.05 | 3 | 0.10 | | | | | |
| Draw controls (girls) | 0.45 | 0.05 | 3 | 0.10 | | | | | |

Penalties cost 0.40 a minute (a 30-second technical 0.20); girls' cards cost green 0.25, yellow 1, red 3. The raw
score R is good plays minus mistakes and penalties, and **Game Score = 7R + 40**, kept between 0 and 100: 85+
Outstanding, 70 Excellent, 55 Good, 40 Average, 20 Below Average, under 20 Poor. Every goal and assist counts the same
(man-up, free position or not); clears, timeouts, lost draws and the man-up switch count for nobody. A player on the
game's roster with no plays scores 40. A season Game Score is the average of the game scores. `#gamescore` works one
player's game out step by step, like basketball's page; the box score's GS column and the stats notes link to it.

**Same as basketball** (so both sports work alike on one platform): the report page has basketball's bar (names
switch, Delete or Reopen, Play log, **Print** with a choice of the whole report or the box score only, Save file,
**Publish link** through the same reports worker, Email) and heading; text scales with the screen (14px on a phone to
18px on a tablet); test mode has the amber frame. **Home** shows Today / Tomorrow / Practice schedule cards, or the
game-day box (opponent, time, note, jersey) on a game day, and **Scout** on upcoming games against a team already
played. The **practice schedule** (`#practice`; practice, lift, film, off, game day) syncs like basketball's.
Scheduled games can be **edited**, and a new season can **copy last season's roster**. Settings has **View as**
(coach or player, this tab only, its own key), **keep the screen on**, **full screen** when a game opens,
**automatic backups** with Restore, **Practice scoring** (a 9-step guide) and a **battery test** (lacrosse's clock,
its own results list). Phones get the **Add to Home Screen** tip (its own open count; "Got it" counts for both).
**Notifications are not offered for lacrosse yet**: the worker sends to every subscriber, basketball's included, so
lacrosse notifications wait for the shared update after the basketball season.

**Trying it without touching the real site**: a *sandbox* copy has cloud sync off (no sign-in; it can't read or
change the real database; data stays in that browser), every sport open so Switch sport can be tried, and a purple
SANDBOX badge. On a computer: `node tools/serve.js 8080 --sandbox`, then open http://localhost:8080 (or the
computer's address on the Wi-Fi, from a tablet). Or online at its own address: `node tools/deploy-cloudflare.js
--sandbox` uploads it to https://sandbox.dalton-scorebook.pages.dev, leaving the real address alone. Settings →
Test mode → *Sample* fills it with games. The **Sandbox** GitHub Action (`.github/workflows/sandbox.yml`) runs the tests and updates
the online sandbox on every push to a `claude/…` branch, once the `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit) and
`CLOUDFLARE_ACCOUNT_ID` repository secrets are added; it can only upload the sandbox, never the real site.

**Order to turn it on** (the basketball site keeps working the same at every step):
1. Merge and publish the app (this adds the lacrosse page, the Switch button and the new access reading; old
   `access` documents mean exactly what they did).
2. Deploy `firestore.rules` (`firebase deploy --only firestore:rules`). Don't deploy them before step 1: they're
   fine for old documents, but the older app doesn't know about `teams`.
3. Add `teams` to the `access` documents of lacrosse coaches and managers (by hand, or with
   `tools/set-team-role.js`). Keep `role` where it's there, for basketball. Players: the manager approves them from
   the roster (this needs step 2; until then the chips say *Not approved*), or use
   `tools/grant-player-access.js --team blax` below.

`tools/grant-player-access.js path/to/key.json --team blax [--apply]` gives the boys' lacrosse roster player
accounts: a new email gets `{ teams: { blax: "player" } }`; an existing entry without lacrosse gets `blax: "player"`
added to its `teams` (an old-format entry becomes `{ bball: <its role>, blax: "player" }`, keeping its `role` field);
an entry that already has lacrosse is left as it is. Without `--team` it works on basketball as before.

Not done yet: publishing and notifications for lacrosse games, penalty timers, a full girls' test pass.

## Development

```
node tools/serve.js        # http://localhost:8080
node tests/core.test.js    # stat and rules tests
node tests/schedule.test.js  # schedule import tests
node tests/stats.test.js   # season stats tests (the sample games all have 13 opponent numbers; checks use more than 10)
node tests/lax-core.test.js  # lacrosse stat tests
node tests/lax-stats.test.js # lacrosse season stats tests
node tests/actions.test.js   # every button (data-a) has a handler, on both pages
# database rules (per-team access): see the top of tests/rules.test.mjs (needs the Firestore emulator)
# logo and icons: icons/tiger-source.png is the original tiger. tools/render-logo.html draws the cleaned-up
# tiger.png (header, launch screen, reports, stat sheets), favicon-64.png and the app icons from it; open
# http://localhost:8080/tools/render-logo.html, run a receiver on port 8099 for those names, then press Save.
```

When you change any app file, bump `VERSION` in `sw.js` so tablets pick up the update. Tablets check for a
new version on launch and whenever the app comes back on screen; Settings → App version shows the running
version and has **Check for updates**. A new version loads by itself when nothing would be interrupted (not
while scoring or setting up a game, editing the roster or schedule, or during a battery test); otherwise it
loads the next time you move to another screen.
