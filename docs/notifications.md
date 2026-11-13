# Notifications

## What exists

- **The screen.** `/notifications` (`client/src/pages/NotificationsPage.tsx`), reached from the app's Explore tab under You. A signed-in user picks:
  - **Off.**
  - **Scores** (free, the default): final scores for the teams and players they follow. Two free extras:
    - **Tip-off**: when a followed team's game starts.
    - **Whole leagues**: every final score in the leagues they follow.
  - **In-depth** (Swish+): Scores plus more. What "more" covers is still to be decided. Without Swish+ it shows locked, naming Swish+ with no price and no link (App Store rules).
- **The stored choice.** `public.notification_settings`, one row per user, read and written by the user with row-level security (`supabase/migrations/20261116_notification_settings.sql`). There are no rows yet, so everyone has the defaults: Scores, Tip-off off, Whole leagues off, no In-depth topics. Client helpers: `client/src/lib/notificationSettings.ts`.
- **Who to notify about.** `public.user_follows`, unchanged: teams by club slug, players by `player_ids`, leagues by league key (`client/src/lib/leagueKeys.ts`).

Nothing sends notifications yet.

## What the sender needs to do

1. **Trigger.** Run when a game goes final; for Tip-off, also when it starts. The worker already sees both moments. A cron over `game_schedule` would also work.
2. **Find the followers.** For one game:
   - `kind = 'team'` rows whose key is either side's club slug;
   - `kind = 'player'` rows whose `player_ids` overlap the game's box score;
   - with Whole leagues on, `kind = 'league'` rows for the game's competition.
   
   Send one message per user per game, however many of their follows played in it.
3. **Apply the settings.**
   - No row means the defaults.
   - `off` means skip.
   - `tip_off` and `leagues` as stored.
   - `in_depth` counts only if the user has Swish+ right now: a live `plus` row in `user_entitlements`, or an admin or coach role. That is the same rule as `summarise()` in `server/billing/entitlements.ts`. Otherwise send Scores. Check at send time, never at save time, so a lapsed plan needs no clean-up.
4. **Deliver.**
   - **In the app first.** Use the inbox on `feature/prep-top-five-wednesday` (`server/inbox.ts`, `deliverToInbox`, table `inbox_items`, migration 20261113, live). Its `kind` check only allows `'prep'`, so a migration must add, for example, `'score'` and `'tip_off'`. Use a dedupe key per user and game, such as `final:<game_key>` or `tipoff:<game_key>`, so a re-parse never sends twice.
   - **Push later.** This waits on the paid Apple Developer account. It needs:
     - an APNs key;
     - a device-token table (user, token, platform);
     - `@capacitor/push-notifications` in the app;
     - the system permission prompt, asked when someone picks Scores or In-depth here, not on first launch.

## Swish+ check on this branch

`client/src/lib/plus.ts` is a byte-for-byte copy of the file on `main`, so the merge is clean. Before Swish+ launches (`VITE_SWISH_PLUS_LIVE`), only admins count as having it. Add `?plus=locked` to any URL to see the locked view.
