# Usage analytics

Shows which screens and features people use, on the site and in the app, using
PostHog. It is **off** until the settings below are added: without
`VITE_POSTHOG_KEY` nobody is asked anything and nothing is sent.

## Switching it on

1. Create a PostHog account and project, choosing **EU** hosting.
2. In the project's settings, turn on **Discard client IP data**, and leave
   autocapture, session replay and heatmaps off. (The code sends none of them.)
3. Site: in Vercel, add these for **Production only**, then redeploy.

   | Name | Value |
   |---|---|
   | `VITE_POSTHOG_KEY` | The project API key (starts `phc_`). It can only send events, so it is safe in the page. |
   | `POSTHOG_PROJECT_ID` | The project's number, from its settings. |
   | `POSTHOG_PERSONAL_API_KEY` | A personal API key with only the `person:write` scope. **Secret.** Deleting an account uses it; without it, account deletion stops with an error once analytics is on. |

4. App: put `VITE_POSTHOG_KEY=phc_…` in `client/.env.production` (git ignores
   it) on the Mac that makes the app builds, then make new iOS and Android builds.
5. Update the store answers before those builds go out:
   - **App Store, App Privacy:** Usage Data (Product Interaction),
     Identifiers (User ID) and Diagnostics (Crash Data), all *linked to the
     user*, used for *Analytics*, *not* used for tracking.
   - **Google Play, Data safety:** App interactions and User IDs, collected,
     optional, for Analytics, with deletion on request.

## Permission

- **Site:** the cookie banner. People who accepted before are asked again,
  because this counts more than the page views they agreed to. A no still stands.
- **App:** a step in the first-run setup. Accounts already set up get one sheet
  on Home. Closing or skipping it counts as no.
- **Changing it:** the switch on the Cookie Policy and account pages, and a row
  in the app's Explore. The answer belongs to the device, not the account.

## What is sent

The full list is `client/src/lib/usageEvents.ts`; `track()` accepts nothing else.

| Event | Tells you |
|---|---|
| `screen_viewed` | Screens opened, with the league and section where there is one |
| `game_tab_opened` | Box Score, On/Off, Shots and so on |
| `shot_filter_used` | Which shot chart filters get used |
| `question_asked` | Ask Swish use (never the question) |
| `follow_added`, `follow_removed` | Leagues, teams or players |
| `post_liked`, `picks_made`, `shared` | Feed likes, picks, links and images shared |
| `ticket_link_opened` | Interest in tickets, from a game or a schedule |
| `alert_opened` | Alerts that bring people back |
| `setup_finished` | Whether people complete the first-run setup |
| `plan_tapped`, `checkout_started` | Interest in Swish+ |

The iPhone app's own side adds these, through PostHog's iOS library
(`UsageReporting` in `ios/App/App/AppDelegate.swift`). It starts only after the
same yes, and everything else that library collects by itself is switched off:

| Event | Tells you |
|---|---|
| `live_activity_started`, `live_activity_start_failed`, `live_activity_ended` | Use of "Follow live" (league and game status, never the game) |
| `team_widget_teams_updated` | Use of the Team widget (how many teams) |
| `image_saved_to_photos`, `photos_access_denied` | Images saved |
| `$exception` | Crash reports, with the iPhone model and iOS version. Sent at the next launch. |

Every event from the page also has `platform` (`ios`, `android`, `web`), `role` (`visitor`,
`member`, `coach`, `admin`) and, in the app, `app_version`. Signed-in people are
identified by account id, everyone else by a random id. No names, emails, player
or game ids, page addresses or IP addresses are included.

## Charts worth making first

Filter out `role = admin` everywhere, so your own testing doesn't count.

- **Most used:** `screen_viewed`, unique users, by `screen`, weekly.
- **Most liked:** a retention chart for each main feature: of the people who
  used it one week, how many came back to it the next? This beats raw taps,
  which mostly show what is easiest to find.
- **Drop-off to Swish+:** a funnel from `screen_viewed` (`plus`) to `plan_tapped`
  or `checkout_started`.
- **App against site:** any of these, by `platform`.

Only people who said yes are counted, so read these as shares and trends, not
as the total number of users.

## Adding an event

Add its name and properties to `UsageEvents`, call `track("name", { … })` when the
action succeeds, and add it to the table above. If it holds anything new about a
person, the Privacy Policy and store answers need to change too.

Data exports: "Request my data" doesn't include usage analytics. Export that
person from PostHog (search for their account id) when fulfilling a request.
