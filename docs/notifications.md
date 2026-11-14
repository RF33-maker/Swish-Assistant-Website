# Notifications

## What exists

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

Nothing sends notifications yet.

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
   - **Push later**, once the paid Apple Developer account is in place. It needs:
     - an APNs key;
     - a device-token table (user, token, platform);
     - `@capacitor/push-notifications` in the app;
     - the system permission prompt, asked the first time someone switches an alert on, not on launch.
5. **Volume.** Whole-league coverage on a busy weekend can mean dozens of alerts. Consider grouping several finals into one message per league per hour. The screen doesn't promise one message per event.

## Swish+ check on this branch

`client/src/lib/plus.ts` is a byte-for-byte copy of the file on `main`, so the merge is clean. Before Swish+ launches (`VITE_SWISH_PLUS_LIVE`), only admins count as having it. Add `?plus=locked` to any URL to see the locked view.
