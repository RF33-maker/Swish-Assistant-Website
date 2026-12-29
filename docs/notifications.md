# Notifications

## What exists

**Where the pieces live.** The sender, the alert list and the tables are on `main`. The Notifications screen (`client/src/pages/NotificationsPage.tsx`, `client/src/lib/notificationSettings.ts`, `client/src/lib/leagueDirectory.ts`) and the phone side of push (`client/src/lib/push.ts`, the iOS project) ship with the iOS app on `feature/ios-capacitor`. They write to the same tables.

**The screen: `/notifications`** (`client/src/pages/NotificationsPage.tsx`). It's reached from the app's Explore tab, under You.

- A master switch pauses everything but keeps the picks.
- **Who:**
  - **Following** means the teams and players the user follows. A team covers everyone on it.
  - **Leagues** means every game in the leagues they pick. They choose from the same per-division list as `/preferences` (`client/src/lib/leagueDirectory.ts`).
- **Alerts:** each one has two switches, Following and Leagues. The Leagues switches are dimmed until a league is picked.
  - **Scores (free):** full time, half time, top performer, double-doubles.
  - **During the game (Swish+):** tip-off, quarter scores, close finish, overtime, big comeback, upset on, game-winners.
  - **Player milestones (Swish+):** 20, 30 and 40 points, triple-doubles, 15 rebounds, 10 assists, 6 threes, perfect shooting.
- **Without Swish+**, those two sections show switched off and locked, with "These are part of Swish+". There is no price and no link (App Store rules).

**The alert list: `shared/notificationAlerts.ts`.** It holds the keys, labels, free or Swish+ tier, milestone thresholds and `alertsToSend()`. Keys are stored, so add new ones and never rename.

**The stored choice: `public.notification_settings`** (`supabase/migrations/20261116_notification_settings.sql`).
- It holds one row per user: `enabled`, `following` (alert keys), `leagues` (alert keys) and `league_keys` (which leagues).
- League keys are the league follow keys: `league:<brand>`, `league:<brand>:women`, `competition:<slug>`.
- Users read and write their own row through row-level security.
- No row means the defaults: on; the four free alerts for Following; full time for Leagues; no leagues picked.
- Client helpers are in `client/src/lib/notificationSettings.ts`.

**Who to notify about:** `public.user_follows`, unchanged.

**The sender: `server/pushAlerts.ts`** (built 2026-12-08, not deployed). Vercel runs `GET /api/cron/push-alerts` every minute (`vercel.json`).
- `shared/gameAlerts.ts` finds the moments in each live game, and in each game that went final in the last 20 minutes. It reads the schedule status, the play-by-play and the live box score. Tests: `npx tsx --test scripts/gameAlerts.test.ts`.
- Moments older than 20 minutes are dropped, so switching the sender on, or re-parsing a game, never announces old news.
- Only people with a phone in `push_tokens` are considered. The "Find who gets each alert" and "Apply Swish+" rules below are implemented in `wants()`.
- `push_alert_log` gets one row per person per moment before anything is sent, so nothing goes twice. When sizes of one thing arrive together (20/30/40 points, double/triple-double), only the biggest is sent. No one gets more than 6 alerts from one run.
- Delivery is through `server/apns.ts`. Tokens Apple reports as dead are deleted.
- To check, without sending: `npx tsx --env-file=.env scripts/push-alerts-preview.ts <game_key>…` (or `--now`).
- To send one moment to your own phones (admins): `POST /api/admin/push/test {"game":"<key>","alert":"final"}`.
- Settings: `APNS_KEY` (the .p8 contents) or `APNS_KEY_FILE` (a path, locally), plus `CRON_SECRET`. The Key ID (5BG79YUC95), Team ID and bundle ID are defaults in `server/apns.ts`.
- Not done: the in-app inbox (step 4 below) and grouping busy weekends (step 5).

**The Pick'em reminder** (`runPickemReminder` in `server/pushAlerts.ts`, rules in `shared/pickemReminder.ts`).
- **What it says** (three lines, one emoji, no betting words):
  - This week's picks are open 🗓️
  - 12 NBL Division One games (two leagues are named; three or more read "28 games across 4 of your leagues")
  - Picks lock at tip-off (or "2 still to pick · picks lock at tip-off" when some are already in)
- Tapping it opens `/pickem`. The alert's `opens` is `"pickem"`, an app page; `alertPath("pickem_reminder")` maps it through `APP_PAGES`. The picture is the logo of the league with the most open games.
- **When:** Mondays at 9am UK time. Vercel crons run in UTC, so `vercel.json` calls `GET /api/cron/pickem-reminder` at 08:00 and 09:00 UTC on Mondays, and only the call that lands at 09:xx in Europe/London sends (09:00 UTC in winter, 08:00 UTC in summer). It's protected by `CRON_SECRET`, like `/api/cron/push-alerts`.
- **Who:**
  - People with a phone in `push_tokens`, notifications on (`enabled`), and `pickem_reminder` in their `following` list.
  - They follow at least one league (`user_follows` kind `league`) with a game this week (Monday to Sunday, UK) that hasn't tipped off. Only public competitions count, and youth competitions (`shared/youth.ts`) are left out.
  - Anyone who has already picked every open game in those leagues (`pickem_picks`) is skipped.
- **Once a week:** the run claims `push_alert_log` row `pickem_reminder:<Monday>` (with game_key `week:<Monday>`) per person before sending, so a second run that week sends nothing. No new table.
- **The switch:** "Pick'em reminder", "Monday morning, when the week's picks open." It's free and on unless turned off. It's stored like the others, as a key in `notification_settings.following`, and it's in `DEFAULT_FOLLOWING_ALERTS`. It is one switch, not Following plus Leagues, so its group (`pickem`) isn't in `ALERT_GROUPS`. The Notifications screen on `feature/ios-capacitor` needs its own row for it before anyone can turn it off.
- **Migration `20261214_pickem_reminder_switch.sql` (not applied):** it adds the key to the column default and to rows saved before the switch existed. Until it's applied, those people don't get the reminder; people with no row get it through the defaults in code.
- **Who it can go to: `PICKEM_REMINDER`** in the server environment. `/pickem` is only in an app build that hasn't shipped, so this is **off by default**.
  - `off` (or unset): nobody. The cron runs and sends nothing.
  - `admins`: admin accounts, plus any user ids in `PICKEM_REMINDER_TESTERS` (comma-separated).
  - `everyone`: switch on once an App Store build has Pick'em.
- **To check, without sending:**
  - `npx tsx --env-file=.env scripts/pickem-reminder-preview.ts` lists who would get what this week and why. Options: `--admins`, `--at <ISO time>`, `--switch-on` (as if the migration were applied).
  - Admins: `GET /api/admin/push/pickem-reminder?audience=everyone|admins` does the same.
  - Tests: `npx tsx --test scripts/pickemReminder.test.ts`.

**Ticket reminders** (`runTicketReminders` in `server/ticketReminders.ts`, rules in `shared/ticketReminders.ts`).
- **What they cover:** home games of a followed team, linking to that club's page in `club_ticket_links`; and finals of a followed or picked league, from `ticket_finals`, which admins fill in on `/admin/finals`. Away games are left out.
- **When:** 6pm UK time, three days before and the night before. Vercel calls `GET /api/cron/ticket-reminders` at 17:00 and 18:00 UTC; only the call at 18:xx in Europe/London sends.
- **The switch:** `ticket_reminders`, one switch stored in `notification_settings.following`. It is **off until someone turns it on**, and must stay out of the defaults: Apple allows promotional alerts only to people who asked for them (guideline 4.5.4).
- **Limits:** two a day per person, finals first, then tomorrow's games. `push_alert_log` stops repeats; its key holds the game's date, so a game that moves is announced again.
- **Tapping one:** the payload's `url` opens the game (or league) in the app and `link` then opens the seller in the phone's browser (`openOutside` in `client/src/lib/push.ts`). App builds from before `link` existed stop at the game page.
- **Left out:** fixtures not linked to a competition yet (their names don't say men's or women's), clubs with no ticket page, private and youth competitions.
- **Finals need `20261230_ticket_finals.sql` (not applied yet).** Until then team reminders work and there are no finals. Add a final before its first reminder is due: on that day it also replaces the home club's link, which would be the wrong seller at a neutral venue.
- **To check, without sending:** `npx tsx --env-file=.env scripts/ticket-reminder-preview.ts` (`--at <ISO time>`, `--switch-on`). Tests: `npx tsx --test scripts/ticketReminders.test.ts`.

## What the sender needs to do

1. **Watch games.**
   - Full time and half time come from the game's status.
   - Quarter scores, tip-off, overtime, close finish, comeback, upset and game-winner come from live periods, the clock and the score. Upset also needs the league table.
   - Milestones come from live box scores, sent the moment a player crosses `milestone.at`.
   - Top performer is the best Swish Score line at full time.
   - The worker already sees all of this.
2. **Find who gets each alert.**
   - **Following:** `kind = 'team'` follows whose key is either side's club slug, and `kind = 'player'` follows whose `player_ids` include the player. For player alerts, a team follow counts too.
   - **Leagues:** users whose `league_keys` cover the game's competition. Resolve keys as `lib/leagueKeys.ts` does.
   - Keep the alert only if its key is in that scope's list, and only if `enabled` is true.
   - If someone qualifies through both scopes, send it once.
3. **Apply Swish+.** Pass each list through `alertsToSend(keys, hasPlus)`. `hasPlus` means a live `plus` row in `user_entitlements`, or an admin or coach role; this is the same rule as `summarise()` in `server/billing/entitlements.ts`. Check at send time, never at save time, so a lapsed plan needs no clean-up.
4. **Deliver.**
   - **In the app first:** the inbox on `feature/prep-top-five-wednesday` (`server/inbox.ts`, `deliverToInbox`, table `inbox_items`, migration 20261113, live).
     - Its `kind` check only allows `'prep'`, so add a kind such as `'alert'`.
     - Use one dedupe key per user, game and alert, for example `final:<game_key>` or `points_30:<game_key>:<player_id>`, so a re-parse never repeats one.
   - **Push** (app side built 2026-12-08):
     - `@capacitor/push-notifications`, `ios/App/App/App.entitlements` (aps-environment), and token hand-off in `AppDelegate.swift`.
     - `client/src/lib/push.ts` saves the phone's token with `register_push_token` and drops it on sign-out with `unregister_push_token` (`supabase/migrations/20261209_push_tokens.sql`, table `push_tokens`).
     - iOS asks for permission only from `/notifications`: the "Allow notifications on this iPhone" row, or switching an alert on.
     - A tapped alert opens the site path in the payload's `url` key, e.g. `{"aps":{"alert":{...}},"url":"/competition/…/game/…?tab=boxscore&player=…"}`.
     - The sender builds that path with `alertPath(alertKey, gameKey, { competitionSlug, playerId })` in `shared/notificationAlerts.ts`. Pass the slug so the app skips the website game page. Where each alert lands:
       - Full time, half time: the game's Stats tab.
       - Tip-off, quarter scores, close finish, overtime, comeback, upset, game-winner: the Feed tab.
       - Top performer, double-double and every player milestone: the Box Score, scrolled to that player's row, which is highlighted (`?player=<player_id>`).
     - `push_tokens.environment` says which Apple push service the token belongs to: `development` (Xcode runs) means api.sandbox.push.apple.com, `production` (TestFlight, App Store) means api.push.apple.com.
     - The sender still needs the APNs key (.p8, Key ID, Team ID R7VHCJXG49) and must delete a token when Apple answers 410 or BadDeviceToken.
5. **Volume.** Whole-league coverage on a busy weekend can mean dozens of alerts. Consider grouping several finals into one message per league per hour. The screen doesn't promise one message per event.

## Swish+ check on this branch

`client/src/lib/plus.ts` is a byte-for-byte copy of the file on `main`, so the merge is clean. Before Swish+ launches (`VITE_SWISH_PLUS_LIVE`), only admins count as having it. Add `?plus=locked` to any URL to see the locked view.
