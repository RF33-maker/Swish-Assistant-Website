# Swish plans: what comes in each

Fills in section 2 of `swish-pricing-spec.md` (the pricing and entitlements spec) for the site and the iOS app as they stand on 2026-11-05, with the two tiers added on 2026-11-12. **Proposal.** Nothing free today is gated; the new Swish+ features show to admins only until `VITE_SWISH_PLUS_LIVE=true`.

## Two tiers

*Set 2026-11-12 at the user's request.*

| Tier | Who it's for | What it adds | Price |
|---|---|---|---|
| **Swish+** | Fans and players | Lineups, clutch, deeper numbers, live alerts, 300 Ask Swish questions a month | £4.99 a month or £39.99 a year (20% founding price) |
| **Swish+ Pro** | Coaches and players | Everything in Swish+. Coaches get one team's Coaches Hub, an AI scouting report on every opponent and printable reports. Players with a claimed profile get a report on their next opponent before every game | £9.99 a month or £79.99 a year |

- **Names.** People see "Swish+ Pro". Inside it keeps its first name: the `coach_access` table, the `coach` entitlement and the coach role. Nothing was renamed in the database.
- **Pro is a subscription, monthly or annual.** The annual plan replaced the £75 season pass (a one-off payment to 31 May). Payments were never switched on in production and `coach_access` had no rows, so nothing moved. Migration `20261112_swish_plus_pro_annual.sql` makes `coach_access.plan` monthly or annual. Apply it before this ships, or an annual purchase can't be recorded.
- **How Pro is bought.** `/plus` shows both tiers. "Get Swish+ Pro for your team" goes to `/coach-access`, where the coach picks their team, then on to Stripe. "Playing, not coaching?" goes to `/plus/pro-player`, where the team comes from the player's claimed profile. One Stripe customer per person: Pro reuses the customer from an earlier Swish+ purchase.
- **Moving up from Swish+.** Pro includes Swish+, so when Pro starts (for a coach or a player), the person's own Swish+ subscription is set to stop at the end of its paid period. Nothing is refunded for the overlap. The Pro page says so before they pay, and the admin email says it was done. If that step fails, Pro is still granted and the email says to stop Swish+ in Stripe by hand.
- **Refunds.** Both Pro plans are subscriptions, so a refund alone changes nothing. Cancelling the subscription in Stripe ends access, and the admin page's Revoke does both.
- **Players.** Built 2026-11-12 on `feature/swish-plus-pro-players`. A player with a claimed profile buys Pro for themselves, at the same prices, and gets a numbers-only report on their next opponent at `/prep`, plus everything in Swish+. There's no team search, no coach role, no Coaches Hub, no coach notes, no playbook and no editing. See "Swish+ Pro for players" below.

## The rule behind the split

*Changed 2026-11-05 at the user's request.*

**Nothing that is free on Swish today goes behind Swish+**, with one exception: Ask Swish costs money per answer, so on 2026-12-12 Free went from 80 questions a month to 1 a day. Swish+ sells only depth that isn't freely available anywhere: lineups, clutch and context numbers, advanced metrics beyond the ones already on the site, and in-depth alerts. That covers every page on the site today, including profiles with every season, splits, shot zones, rank badges, game On/Off, player comparison and the landscape.

Each Swish+ feature is new work. Gates go on as each one is built, and Swish+ goes on sale once there is enough behind it.

## Feature split

| Feature | Free | Swish+ | Swish+ Pro | League member | Key |
|---|---|---|---|---|---|
| **Free, as it is today** | | | | | |
| Live scores, schedules, results, standings, brackets | ✅ | ✅ | ✅ | ✅ | — |
| Box scores, play-by-play, game flow, shot chart, points breakdown, game On/Off | ✅ | ✅ | ✅ | ✅ | — |
| League leaders, team pages, team stats, comparisons, landscape | ✅ | ✅ | ✅ | ✅ | — |
| Player profiles: every season, career, splits, on/off, shot zones, rank badges | ✅ | ✅ | ✅ | ✅ | — |
| News, follows, For You home, Feed tab, shareable cards | ✅ | ✅ | ✅ | ✅ | — |
| **Only on Swish+** | | | | | |
| Every lineup (built): every five-man unit, three-man group and pair, sortable, with the four factors for and against | ❌ preview | ✅ | ✅ | ❌ | `plus` |
| Clutch (built): close-game record, clutch net rating and four factors, players' clutch lines, the competition's clutch table | ❌ preview | ✅ | ✅ | ❌ | `plus` |
| On/off four factors (built): each player's on and off net rating, swing, and eFG% / TOV% / OREB% / FT/FGA on vs off, for and against | ❌ preview | ✅ | ✅ | ❌ | `plus` |
| Still to build: shot profile against league average, competitive minutes (garbage time out) | ❌ preview | ✅ | ✅ | ❌ | `plus` |
| Alerts on followed players and teams: tip-off, live big lines, close finishes, milestones | Final scores | ✅ | ✅ | Final scores | `plus` |
| Ask Swish | 1 a day | 10 a day | 20 a day | 1 a day | `plus` / `coach` |
| **Only on Swish+ Pro (sold on the web)** | | | | | |
| Coaches Hub, advanced insights (own team, last 3/5 games), scouting, reports, playbook | ❌ | ❌ | ✅ | ❌ | `coach` |
| Players with a claimed profile: a report on the next opponent before every game (built) | ❌ | ❌ | ✅ | ❌ | `coach` |
| **League (web only, organiser pays)** | | | | | |
| League hosted on Swish, uploads, scorer's table, live publishing, invite codes | — | — | — | ✅ by role | league paid |

Swish+ Pro includes Swish+ automatically (`plus` row with `source = 'coach_bundle'`). Admins get everything, as today.

### What the Swish+ features build on

- **Lineups:** `lineup_stints` holds 54,000 stints from 1,142 games in 23 competitions, with points, possessions and full box numbers for both sides. The free "Best lineups" panel on team pages already shows each team's top three five-man units by net rating, plus/minus or minutes, and stays free. Swish+ adds everything beyond it: every unit, threes and pairs, the four factors for and against, and players on/off.
- **Clutch:** built from `live_events` (the play-by-play) and the lineup stints, not from `lineup_stints_context_v1`.
- **Deeper metrics:** the `opp_*` columns on `lineup_stints` give opponent shooting, rebounding and turnovers with each player on the floor.
- **Alerts:** nothing exists yet. App push waits for the paid Apple Developer account, and web push or email could come first. `user_follows` already says who follows what.

## How this fits what is already built

- **Coach billing exists, now sold as Swish+ Pro.** PR 217 (merged 2026-10-16) sold Coach at £10 a month or a £75 season pass through Stripe. Since 2026-11-12 it sells Swish+ Pro at £9.99 a month or £79.99 a year, both subscriptions. It writes `coach_access` and turns on the `coach` role in auth metadata. No one has paid yet (`coach_access` is empty), so it can move onto `user_entitlements` cleanly. The Stripe webhook would write `coach` and its bundled `plus` row, and the role would follow from those.
- **A `leagues` table already exists** and means something else. A "league" in the spec is a `competitions` row here. `competition_managers` already gives organisers shared access. The League plan should therefore use `competition_subscriptions` and `competition_members` / `competition_invites` rather than the spec's table names.
- **Ask Swish has free and pro tiers in code** (then 5 an hour, 30 a week, 80 a month; pro is the coach/admin tier). The `ask_swish_questions` table was never created, so only the hourly limit is enforced, and only in memory. It must exist before Ask limits can be sold.
- **`/payment` advertises old "Individual / All Access" plans.** It would become the Swish+ page on the web.
- **Apple in-app purchase needs the paid Apple Developer account**, the same blocker as push. Swish+ on the web through Stripe can ship first. The app shows Swish+ unlocked for web buyers, and IAP is added when the account is ready.

## App Store rules carried into the build

- The app never shows web prices, web checkout links or "buy on the website" text.
- Swish+ in the app is sold only through IAP and needs a Restore Purchases button. The buy button is hidden when `plus` is already active from any source.
- Swish+ Pro and League are sold on the web only for now. In the app, a coach just sees their access, and a scorer just sees "Join a league with your invite code".
- Later, Swish+ and Swish+ Pro can be two levels of one Apple subscription group, so Apple handles moving between them. If the app unlocks Pro for people who bought it on the web, Apple expects Pro to be on sale in the app too (guideline 3.1.3(b)). Clubs and leagues buying for a whole organisation can stay on the web (3.1.3(c)).

## Prices

| Plan | Monthly | Annual |
|---|---|---|
| Swish+ | £4.99 | £39.99 |
| Swish+ for accounts made before launch | £3.99 (20% off) | £31.99 (20% off) |
| Swish+ Pro | £9.99 | £79.99 |

- **Web:** one Stripe price per period, plus a 20% "forever" coupon for Swish+ only. Checkout applies the coupon automatically when the account was created before the launch date. Swish+ Pro has no founding price.
- **Stripe:** `scripts/stripe-setup.ts` renames the coach product to "Swish+ Pro", creates `pro_monthly` and `pro_annual`, and archives the old `coach_monthly` / `coach_season` prices.
- **iOS:** Apple has no "existing account" discount. The app uses a second Swish+ product at £3.99 / £31.99 in the same subscription group and shows it only to eligible accounts.
- The discount lasts as long as the subscription stays active. If someone cancels and comes back later, they pay the full price.

## What is built (branch feature/swish-plus)

- **Database:** migration `20261106_swish_plus_entitlements.sql`, which adds `user_entitlements`, a read-your-own-rows policy and `has_entitlement()`. It also widens the Ask question log to free / plus / pro. Both it and `20261030_ask_swish_usage.sql` were applied to the live database on 2026-11-05. The live site's Ask Swish already writes to `ask_swish_questions`, so its weekly and monthly limits (free 30 a week, 80 a month) now hold across deploys.
- **Swish+ Pro includes Swish+:** every write to `coach_access` also writes a `coach` row and a `plus` row (source `coach_bundle`) with the same end date. They end together. Admins and hand-set coaches count as having both.
- **Stripe:** `/api/billing/plan` (what you have, with your prices), `/api/billing/plus/checkout`, and the billing portal for Swish+ customers. The webhook handles Swish+ events first, then coach events. The daily cron also re-checks Swish+ renewals that look missed. `scripts/stripe-setup.ts` creates the Swish+ product, the `plus_monthly` / `plus_annual` prices and the `swish_plus_founding_20` coupon. They exist in test mode as of 2026-11-05.
- **Founding price:** `SWISH_PLUS_LAUNCH_AT` (an ISO date) is the cut-off. While it is unset, every account counts as made before launch, so set it on launch day.
- **Ask limits:** Free is 1 a day and Swish+ 10 a day and Coach 20 a day (midnight to midnight, UK time), set 2026-12-12 to stop Free running at a loss, and to be reviewed against real use after release. Set in `server/askSwish/limits.ts`. A question that fails on our side is not counted. Logged answers average about 2p each on the everyday model and 5p to 6p on the Coach model. Coach also gets the stronger model. `ask_swish_questions` exists since 2026-11-05, so all three windows are counted.
- **Pages:** `/plus` (both tiers side by side with one Annual / Monthly switch, Swish+ checkout, a Free / Swish+ / Pro table, status), `/coach-access` (Swish+ Pro: pick a team, monthly or annual), and a "Your plan" line in the account centre.
- **Gates:** `PlusGate` (blurred preview, lock and a Get Swish+ link) and `usePlusAccess()` wrap the new features only. Nothing on the site today is gated. The first version gated profiles, game On/Off, comparison and the landscape, and that was removed on 2026-11-05. The server checks too: Swish+ routes answer 404 before launch (admins excepted), 402 to non-members after, and `Cache-Control: private, no-store`.
- **Every lineup + On/off:** `GET /api/league/:slug/lineups/explore?team_name&size=1|2|3|5&minMinutes` (`server/lineupCombos.ts`, `server/lineupsService.ts`), shown as "Every lineup" under the free panel on the team page's Lineups tab (`LineupExplorer.tsx`). Same trusted games as the free panel (lineup tracking matches the box score). A pair or three is every minute they shared, whoever else was on. On/off: off is the team in the same games while the player sat, shown with 4+ minutes and 12+ possessions off.
- **Clutch:** `GET /api/league/:slug/clutch?team_name` (`server/clutch.ts`, `server/clutchService.ts`), a Clutch tab on both team views (`TeamClutchPanel.tsx`). Clutch = the last 5:00 of the fourth quarter and any overtime with the score within 5 before the play. Only games whose play-by-play adds up to the final score for both teams count, so a player's clutch line always sits inside their team's. On-floor minutes and +/- also need the game's lineups trusted; a player's own points and shooting need every basket credited to the same player as in the box score. Free throws belong to the lineup on the floor at the foul. Overtime is found from the period starts, since some feeds restart overtime at period 1 with no type.
- **Shared names:** two teammates with the same initial and surname (Laditan-Adebiyi sisters at Myerscough, Banjoko and Hawes at CoLA Southwark Pride) are kept apart by full name wherever the feed gives both full names in one stint. Where it gives only "S. Laditan-Adebiyi" they can't be told apart: clutch leaves those team-games out of the lineup or player numbers (31 and 39 of 446 in NBL D1 2025-26), and lineups leave that stint out. In 2025-26 these pairs still show as one player in lineups, as on the free panel before.
- **Checks against live data (read only):** `scripts/check-lineup-combos.ts [slug]`, `scripts/check-clutch.ts [slug]` and `scripts/check-clutch-naive.ts [slug]` (an independent re-count of clutch points; 761 of 762 team-games agree and the one difference is the simple count's). All pass on NBL D1 2026-27, NBL D1 2025-26 and Super League 2025-26.
- **Speed:** a cold clutch request for a full Super League season takes about 4s (reads by game, a few games at a time), then about 0.2s from a 10-minute cache. The explorer takes about 4s cold. The free "Best lineups" panel now reads the same way: about 4s cold for NBL D1 2025-26, down from about 30s on the live site, which was close to the 60s hosting limit. Its numbers match the live site's, apart from the shared-name fix above. Live also shows nothing for teams in past seasons (London Lions in Super League 2025-26), which this branch fixes.
- **Errors:** if the server turns down a Swish+ request (signed out, or no Swish+), the explorer and Clutch tab show the Swish+ lock, not "Couldn't load".
- **Switching on:** Swish+ features stay admin-only until `VITE_SWISH_PLUS_LIVE=true` (the server also reads `SWISH_PLUS_LIVE`). Add `?plus=locked` to any page to see the locked view, `?plus=member` on a dev server for the member layout (the server still checks, so its data needs a member or admin), and `?plus=off` to stop.
- **Tests:** `npx tsx --test scripts/billing.test.ts scripts/plus-billing.test.ts scripts/pro-player.test.ts scripts/lineup-combos.test.ts scripts/clutch.test.ts`.

## Swish+ Pro for players (branch feature/swish-plus-pro-players)

*Built 2026-11-12. The user asked for a quick, numbers-only report players can read, with no write-up and nothing to edit. Later the same day they added short "What you can do" cues written by AI from those numbers (below).*

- **Recording it.** No migration. The webhook writes two `user_entitlements` rows keyed by the Stripe subscription id (`sub_…`): `coach` (source `stripe`) and its `plus` (source `coach_bundle`). There is no `coach_access` row and no coach role, so the Coaches Hub stays closed. A coach's Pro rows carry their `coach_access` id instead, which is how `/api/billing/plan` tells them apart (`proFor: "team" | "player"`). Renewals, cancel at period end, refunds and cancelling move both rows together. The daily re-check of missed renewals covers player Pro and leaves the coach mirror rows to `coach_access`.
- **Buying.** `POST /api/billing/pro/player/checkout { plan }` needs a signed-in account with an approved claim on its own profile and a team found from that player's games. It turns away anyone who already has Pro, and the coach checkout turns away a player who has Pro ("cancel it in Manage billing first"). The checkout carries `product: "pro_player"`, the player and the team name but no `team_id`, so the coach handler leaves it alone. Starting player Pro stops the person's own Swish+ renewal, as for coaches. The admin email says it's a player and that it gives prep reports, not the Coaches Hub.
- **The next game.** The team is the one in the player's latest game. The next game is the soonest unfinished `game_schedule` row from 3 hours ago to 21 days ahead, in any competition, cups included. Sides are matched as everywhere else, so women's, age-group and reserve teams stay apart. Times are UK wall-clock.
- **The report** (`GET /api/prep`, `server/prep/`). It comes from the scouting agent's fact pack (the `facts` action, preview tier, no team named), so there is no AI text, no coach notes and no matchup, and the server copies over only the fields the page shows. It covers:
  - record, average margin, close games, turnovers forced and the last 5;
  - what to expect (pace, threes, where the points come from);
  - what they're good at and where they struggle: their best and worst league ranks, top or bottom third, only when 4 or more teams are ranked;
  - shot profile and what they give up;
  - first, their top five: the top 5 scorers on the current roster, each with up to three strengths and three weaknesses (below), plus where they shoot from, which side and their share of possessions;
  - the usual starting five and the margin by quarter.

  Each report is cached for an hour per opponent and takes about 2 to 3s cold.
- **Strengths and weaknesses** (`server/prep/playerScout.ts`, added 2026-11-12). The user asked for "the top 5 players on Saturday's game, numbers, data to support their strengths and weaknesses". Every point is a fixed rule with the player's number, never model text.
  - The league is the fixture's competition's regulars (2+ games and 10+ minutes a game, or 2+ games where box scores have no minutes) from `player_stats`. Under 40 regulars (a cup, early season), it adds the competition most of the opponent's analysed games came from. A metric needs 12 players to compare against; shooting needs 30 field goals, 20 twos, 15 threes or 12 free throws, for the league and the player.
  - Strengths: scoring, three-point shooting or volume, finishing inside, getting to the line or free throws, rebounding (offensive first), playmaking, steals, blocks, looking after the ball (busy players only), and making their own shot (65%+ of baskets unassisted).
  - Weaknesses: cold three-point shooting (or not shooting threes at all), finishing inside, overall shooting, free throws, turnovers (with their usual kind, e.g. bad passes), foul trouble (4+ fouls in a third of games) or fouls, and scoring mostly off others' passes.
  - Each comparison reads "More than 90% of league regulars · league 1.7": rounded down to a multiple of 5, never past 95%, so it never flatters. Up to three of each, clearest first.
- **What you can do** (`server/prep/prepTips.ts`, `server/prep/prepTipsAi.ts`, added 2026-11-12). The user asked for short cues on what to do against each player ("wall up, avoid fouling, pressure him on the ball and force turnovers") and the team, then for AI to write them ("Sonnet... is cheap but keeps it different").
  - Up to three cues per top-five player (under Strengths and Weaknesses) and up to four for the team ("Playing the team"). Each answers one item that is already in the report with its number: a strength (take it away), a weakness (use it), their main shooting spot or side, or one of the team's top or bottom ranks.
  - The model (`claude-sonnet-5-5`, low effort, `PREP_TIPS_MODEL` to change it) writes them once per opponent report, through the same Anthropic client as Ask Swish. It only sees the numbers, never names. A cue is kept only if it names the item it answers, has no numbers of its own, no names, no he/she, no exclamation marks or emoji, and is 70 characters or fewer. Anything dropped, and every report when the call fails or declines, keeps a fixed phrasebook cue for the same item, so a report always has cues.
  - The inbox item keeps the cues it was sent with, and `/prep` shows those same cues until new games change the report. Reports whose cues AI wrote say so in the footer. About 2,600 to 2,900 tokens in and 650 out per report on Saturday 14 November's real NBL D1 game: around a penny each.
- **Learning from the prep** (`server/prep/prepLearn.ts`, `server/prep/prepLearnRoutes.ts`, added 2026-11-13). The user: "start to gather real data and learn off the suggestions and build it to more and more personal to the player". Phase one gathers the data:
  - Every cue keeps the key of what it answers (`s:threePct`, `w:tovPg`, `topZone`, `team:orebPct`), and every strength and weakness keeps its season number (`n`).
  - In the inbox, each cue can be marked Useful or Not for me (`POST /api/prep/feedback`; tap again to take it back). Votes go in `prep_tip_feedback` (migration `20261114_prep_tip_feedback.sql`, RLS on with no policies): one per person, item, player (or the team) and cue, with the cue's text, key and writer copied from the inbox item, never from the request. Votes on test items are marked `is_test`. Admins: `GET /api/admin/prep-feedback` counts votes by key and by writer (AI or phrasebook).
  - After the game (`GET /api/prep/after`, once the game is final), the inbox item shows each of the five's line in that game, and under every strength and weakness the game's number with an arrow, green when it went your team's way (fewer points, more turnovers) and red when it didn't. Checked on the real Gloucester v Tees Valley game of 8 November.
  - Phase two (not built): use each player's votes and their own role (from their claimed profile's stats) to choose which cues they get, and the after-game checks to learn which reads hold.
- **The Wednesday inbox** (`server/prep/prepInbox.ts`, `server/inbox.ts`, cron `/api/cron/prep-reports`, Wednesdays 08:00 and 09:00 UTC). The user chose the inbox in the app over email. Every approved self-claim with Pro whose team plays in the next 7 days gets an item: the opponent's top five as they were that week, linking to `/prep` before the game and to the game page after. One item per person and game (`inbox_items` unique on user + `prep:<game key>`), so the second run only reaches people the first ran out of time for (it stops starting new people after 45s). The table (migration `20261113_inbox_items.sql`) has row level security on and no policies; only the server reads and writes it, through `GET /api/inbox` and `GET /api/inbox/:id` (opening marks read). The site menu shows Inbox with an unread count; the iOS app needs its own way in on `feature/ios-capacitor`. Admins: `/api/admin/prep-inbox/run` is a dry run, `POST /api/admin/prep-inbox/test?player=<slug>` puts that player's prep in the admin's own inbox. No push notifications yet (they wait for the paid Apple account).
- **Split names.** The fact pack sometimes has one player under two spellings, for example "Fortune Iguma" and "Osarumwense Fortune Iguma", or "Vic Osifo-Henry" and "Victoria Osifo Henry". The report joins two cards when they have the same shirt, the same surname, and games that can't overlap. It weights the numbers by games and attempts. Coaches' scouting reports still show both cards.
- **Where it shows.**
  - `/plus` lists it in the Pro column.
  - The profile owner sees "Your next game" on their own profile. With Pro it links to the report, and without Pro to the buy page.
  - "Your plan" links to `/prep`.
  - Before launch the offer and links show to admins only, behind the same switch as Swish+.
  - The iOS app shows no prices or buy links, but someone who has Pro sees their report there.
- **Checked:** the report against live data for a men's NBL Division One player and a women's WEABL U19 player, at desktop and phone width. The signed-in buy page and a test-mode purchase from start to finish have not been tried.

## Open decisions

- [x] The rule: nothing free today gets gated (2026-11-05)
- [x] Which Swish+ feature to build first: lineups, then clutch, then on/off four factors (built 2026-11-05)
- [ ] Free alert level (final scores only?)
- [x] Swish+ price: £4.99 / £39.99, with 20% off for accounts made before launch
- [x] Two tiers: Swish+ for fans and players, Swish+ Pro for coaches and players, £9.99 / £79.99, annual replacing the season pass (2026-11-12)
- [ ] Whether Swish+ Pro gets a founding price too (it doesn't yet)
- [ ] Moving up from Swish+: credit the unused Swish+ time, or keep stopping its renewal with no refund (today)
- [x] Player prep scouts on Pro: bought from their claimed profile (team from their latest game), recorded as entitlements only; a numbers-only report on the next opponent, nothing to edit (2026-11-12)
- [ ] Club price for several teams
- [ ] RevenueCat or DIY for Apple
- [ ] League billing: flat per season or per team per season
- [ ] Whether league players get Swish+ during the season
