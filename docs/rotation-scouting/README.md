# Rotation-based lineup scouting: overnight write-up (2026-12-17)

Branch `feature/rotation-scouting` (worktree `.claude/worktrees/rotation-scouting`), cut from `main` at 6f5edf97.
Nothing is applied to the live database and nothing is deployed. All live checks were reads only.

## 1. What data exists

The tables the brief asks for mostly exist already. The stats worker (SAB `app/utils/lineup_builder.py`) builds them from substitution events on every parse:

| Brief | What we have | Notes |
|---|---|---|
| stints (one row per player stint) | `player_on_court_stints` (one row per player per *lineup* stint) | A player's spell is split every time a team-mate subs. The new view `player_stints_v1` merges these into one row per continuous spell (`time_on`, `time_off`, `quarter`). |
| lineup stints | `lineup_stints` | One row per five-player unit on court: `lineup_player_ids` (text[] of uuids), `lineup_key`, `start/end_game_secs`, `start/end_action` (the play-by-play action-number range, which `shot_chart` shares), and that stint's box score for both sides (points, possessions, FG2/FG3/FT, OREB/DREB, TOV, `opp_*`). |
| link to possessions/events | `start_action` / `end_action` on each stint | Shots are matched by action number, falling back to the clock for late scorer corrections. |
| rotation profile | not stored; computed | `rotation_profile()` in SQL, `rotationProfile()` in TypeScript. |
| shot locations | `shot_chart` | Every shot with x/y (percent of a 28 x 15 m court), made/missed, `action_number`, clock. The stats worker fills it from the LiveStats feed's per-team shot list (the feed keeps positions there, not on play-by-play rows), so it covers every game with play-by-play: NBL D1 2026-27 136/136 games, 19,502 shots. `live_events.x_coord` is only filled for Scorers Table games. |
| lineup defensive profile | not stored; computed | From the stint box scores plus zoned shots from `shot_chart`. |

### How precise the sub timing is

- Feed clocks are `MM:SS:cc` (time left in the period). In NBL D1 2026-27, 906 of 14,681 substitutions (6%) carry non-zero hundredths; the rest are whole seconds.
- Stints are stored as elapsed game seconds, whole seconds, 0 to 2400 for regulation (overtime runs past 2400). Q1 3:00 is second 420.
- Completeness, NBL D1 2026-27: 266 of 272 team-games have stints covering the full 40 minutes within a minute (262 exactly). The other 6 are left out of profiles automatically.
- 768 zero-length stint rows (several subs at one dead ball) and 104 rows without five players. Both are ignored.
- 10 NBL D1 games went to overtime. Overtime is clipped for now.

So: second-level precision, good enough for 1-minute slots with room to spare.

### Gaps found

1. **Shot locations: none missing (corrected 2026-12-18).** The overnight draft said only 165 shots had x/y. That counted `live_events`, which only holds positions for Scorers Table games. LiveStats games keep them in `shot_chart`, which has every shot. Zones come from position: rim (restricted area, 1.25 m), other paint, mid-range, **corner three** (within 3 m of the baseline, out by the sideline) and **above-the-break three**. The shot type decides which side of the arc, as the scorer called it. NBL D1 2026-27: rim 5,989 (57.2%), paint 4,201 (39.5%), mid 1,804 (29.3%), corner three 1,146 (30.8%), above the break 6,362 (29.4%). A shot with no position only gets a zone if it's a layup, dunk or tip-in.
2. **Exact five-player units hardly ever repeat.** In Worcester's games the most common exact five in any one-minute window was out there in at most 3 of 12 games, usually 1. Bench minutes get shared around too much at this level. So the main prediction is the "likely five" (see Decisions), not the most common exact five.
3. **Duplicate player ids.** Chukwudumekwu "Dume" Okibe (Worcester) has two ids: `db1f035a…` (5 games, to 31 Oct) and `072bba07…` (3 games, since). He shows as two rows and his units are split. Not merged: it's a live data fix for the usual merge procedure.
4. **Name spellings vary by game** ("Theo"/"Theodore" Bailey, "Finley"/"Finlay" Rennie, "Sterhiopoulos"/"Stergiopoulos"). The ids are the same, so this is display only; the scout uses each id's most common spelling.
5. **Positions are coarse and patchy.** `players.position` is Guard/Forward/Centre where set (4 of Worcester's likely five are "Guard"), empty for about half the rotation, and `height_cm` is empty for everyone checked. Matchups blend the stored position with the box-score estimate already used by the player scouting report (`server/prep/matchups.ts`), and say "likely" when it's only an estimate.
6. **No stints at all** for PDF-only competitions (REBA, Ball Park): no substitution events.

## 2. Schema / migration

`supabase/migrations/20261219_rotation_scouting.sql`, **not applied**. Additive only: one view and six read-only functions, no new tables, nothing dropped or altered.

- `player_stints_v1` (view, security invoker): one row per player per continuous spell.
- `rotation_shot_zone(shot_type, sub_type, x, y)`: rim / paint / mid / corner3 / above3 from court position.
- `rotation_team_games(team, leagues[], n)`: last N complete games, newest first.
- `rotation_profile(team, leagues[], n)`: per player and slot (0-39), `on_share` over all games and `on_share_when_playing`.
- `rotation_window_presence(team, leagues[], from_sec, to_sec, n)`: each player's share of a window.
- `rotation_window_lineups(team, leagues[], from_sec, to_sec, n)`: exact fives in a window, with games and near-identical games.
- `lineup_defense_profile(team, leagues[], player_ids[], n, min_shared)`: what a unit (5) or it plus near-identical units (4) gives up, with zones.

I didn't add a cached `rotation_profiles` table: the whole scout builds in 2-6 seconds from the existing tables, so a cache would only add something to keep fresh. Easy to add if it's needed later.

**How it was checked without applying it:** the functions were created as session-only temporary objects (`pg_temp`), run, and compared with the TypeScript output. Rotation slots, window presence, unit game counts and the defensive box numbers matched exactly. Shot zones differ by 3 shots in 236: the SQL matches by action number only, and the TypeScript also places late scorer corrections by clock. After the switch to `shot_chart`, the SQL and TypeScript zone rules give identical counts on all 19,502 NBL D1 shots.

## 3. Queries and functions

- `server/rotationScout.ts`: the maths, pure and tested (`scripts/rotationScout.test.ts`, 13 tests): game selection, rotation profile, usual windows, lineups in a window, the likely five, matchups, shot zones, shot-to-stint matching, defensive profile, tactical notes.
- `server/rotationScoutService.ts`: loads the data and builds the scout. Route `GET /api/rotation-scout?player=&opponent=&league=[,…]&n=15&threshold=0.5`, for Swish+ Pro and admins.
- `scripts/rotation-scout-run.ts`: runs a scout from the command line (read only) and writes JSON.

### The algorithm as built

1. **My windows.** From my team's last N complete games, the share of each minute I'm on court, counting only games I played (so an injury doesn't hide my usual pattern). Runs of minutes at or above 50% are my usual windows, cut at quarter breaks and at 4 minutes, one stint card each.
2. **Their likely five.** For each window, every opponent player's share of that window over their last N complete games. Candidates are the five with the most time and the exact fives seen most; the likely five is the candidate out there (or four of it) in the most games.
3. **Confidence.** The number of games in which those five, or four of them, were on court together for 30s+ in the window (and how many had all five). Under 40% of games is called "not settled": the card says so, names the players who are nearly always out there (70%+), and lists the exact fives actually seen.
4. **Matchup.** The player in the likely five closest to my position, then most minutes.
5. **Defence.** The likely five's season numbers. If the exact five has under 80 possessions together, it uses every unit sharing four of the five, and says so. Points per 100 possessions, opponent eFG, opponent offensive-rebound %, turnovers forced per 100, free-throw rate, and shots allowed by zone with FG%.
6. **Notes.** Each number is compared with the same team's defence over the same games and with the league. A note needs a real gap (e.g. 7+ points of FG% on 12+ attempts in that zone) and needs the league to agree, so "worse than their team but still better than the league" is not called a weakness. Small samples are labelled (under 30 possessions "very small", under 80 "small").

## 4. Test run: Rhys Farrell (Gloucester) v Worcester Wolves, NBL D1, Sat 19 Dec

Full output: `docs/rotation-scouting/worcester-test-run.txt` (and `.json`). Built in 2.5-6s from 11 Gloucester games (Rhys played 10) and 12 Worcester games.

Rhys's usual minutes: Q1 4:00 to 3:00, Q1 2:00 to the end, Q2 10:00 to 6:00 and 4:00 to the half, Q3 7:00 to the end, Q4 10:00 to 7:00 and 6:00 to 5:00.

Examples:

- **Q1, 4:00 to 3:00, first check-in.** Expect Robinson, Antonio, Godwin, Rennie, Shaba: four or more of them together in 5 of 12 games (all five never). This group (and units sharing four) gives up 99.2 per 100 (Worcester 92, league 91.5) and forces 19.2 turnovers per 100 (Worcester 24.6): "be patient".
- **Q1, 2:00 to the end.** Not settled: the likely five (Robinson, Godwin, Ferreira, Shaba, Agbaso) were together, or four of them, in only 4 of 12 games; Marcus Robinson is the constant (86% of the window). When that group is out there it leaks: 125.9 per 100, 75% at the rim (21/28), 45.8% on above-the-break threes, 53.7% of their misses rebounded by the opponent. "Crash."
- **Q3, 7:00 to 3:00.** The most settled window: Robinson, Antonio, Rennie, Shaba, Bailey, four or more of them together in 8 of 12 games (all five in 3). Their best regular group: 89.5 per 100, and opponents shoot 23.5% from the corners (4/17; league 30.9%): don't settle for corner threes against them.
- **Q3, 3:00 to the end and Q4, 10:00 to 7:00.** Robinson, Godwin, Baldwin, Agbaso, Shaba: 102.4 per 100, 51% offensive rebounds conceded.
- Worcester as a team: 92 points per 100 (league 91.5), forces turnovers (24.6 per 100 vs 21.8), concedes offensive boards (42.6% vs 37.1%).

## 5. UI first pass

`/rotation-scout?player=&opponent=&league=` (`client/src/pages/rotation-scout.tsx`):

- **Swim lane timeline** (`components/rotation/RotationTimeline.tsx`): one square a minute across Q1-Q4. My row is pinned on top in the accent colour. Opponents sit below, ordered by overlap with my minutes. Shading runs from faint (sometimes) to bold (almost always). The minutes I'm usually off are faded so your eye runs straight down to who lights up, with a toggle to show the whole game. Hovering a square gives the exact share and games.
- **Stint cards** (`components/rotation/StintCard.tsx`): when, the headline (settled or not), the likely five with positions and minutes share, your likely matchup, how they defend (rates against team and league, shots by zone), how to attack them (Attack / Respect notes with icons, so colour is never the only signal), and the other groups seen.
- Checked in the browser with the Worcester output at desktop width and at 375px (no sideways scroll), with no console errors. I checked it with a temporary local sample hook because the API needs a signed-in Pro account. That hook is removed. **Not yet seen signed in against the live API.**
- There is no picker yet: the page takes ids in the URL, or offers a bare id form.

## 6. Decisions made

1. Used the existing `lineup_stints` rather than new stint tables. Added only a merged per-player view.
2. Main prediction is the "likely five": the candidate (top five by time, or an exact five seen) that is out there, or four of it, in the most games. Not simply the most frequent exact five (gap 2 above).
3. "Near-identical" = shares four of five players.
4. "Out there in a game" = 30+ seconds in the window.
5. My profile counts only the games I played. The opponent's profile counts all their games (a player who's been missing is genuinely less likely to be out there).
6. Windows are cut at quarter breaks and at 4 minutes.
7. Defence for small units falls back to units sharing four of five, and says so.
8. Notes compare against the same team over the same games and need the league to agree.
9. Default N = 15 games. Only complete games count (stints cover 40 minutes within a minute).
10. Gated like the player scouting report: Swish+ Pro or admin.
11. No cache table (fast enough without one).

## 7. Open questions

1. **Zone lines**: the corner-three cut (3 m from the baseline) and the rim radius (1.25 m) follow the FIBA court. Happy with these, or would you rather draw zones the way the site's shot chart does?
2. **Okibe's duplicate id**: merge it the usual way? Are there more in other teams (the same check can run per team)?
3. **Where it lives**: inside the player scouting report (`/scout`) and the inbox the day before a game, or as its own page? For coaches: in the Coaches Hub Scouting tab, with a team-level view (opponent's full rotation and which units to target before a final)? The data and API already support a team-level view: the opponent rows are the full rotation.
4. **Which competitions count**: league only, or league + cup? (Cup games may use different team ids for the same club.)
5. **Private competitions**: the route checks Pro/admin but not whether the caller may see a private competition. Fine for NBL; needs the usual scope check before it's open to everyone.
6. **Thresholds** (50% for a usual minute, 40% for "settled", 30s presence, 4-minute windows): tune after real use?
7. **Positions**: worth filling `players.position` and heights for regular rotations? Matchups are only as good as those.
8. **Apply the migration?** Only needed for SQL users (Ask Swish, ad-hoc analysis). The site doesn't depend on it.

## 8. Later

- **Fatigue**: `player_stints_v1` gives each spell's length, and each lineup stint carries its own box score, so per-player efficiency by minutes into a spell (0-2, 2-4, 4-6, 6+) is a straight join. The lineup stints would need the player's own events (not just the unit's), which live_events has by `player_id` and action range.
- **Overtime**: extend slots past 40 (5-minute periods) once there's enough of it to profile.
- **Animation**: highlight my blocks, then pull the overlapping opponent rows into the cards.
- **Live use**: the same window read could run in-game off the live stints.
