import { supabaseAdmin } from "./supabaseServiceClient";
import { sendLiveActivityPushes, type ApnsEnvironment } from "./apns";
import { activityState, type ActivityEvent, type ActivityState } from "../shared/liveActivityState";

/**
 * Game Live Activities: the score on the lock screen and in the Dynamic Island.
 *
 * The app starts one per game ("Follow live", client/src/lib/liveActivity.ts)
 * and saves its push token in public.live_activities. Every minute the cron
 * builds each followed game's state and, when it has changed, sends it to that
 * game's tokens. At full time it sends the final score and ends the activity;
 * iOS leaves it on the lock screen for a while.
 *
 * The state itself is built by shared/liveActivityState.ts.
 */

/** How long the final score stays on the lock screen. */
const FINAL_SHOWS_MINUTES = 30;
/** Activities whose game never finished are ended after this. */
const GIVE_UP_HOURS = 8;

interface ActivityRow {
  token: string;
  game_key: string;
  environment: ApnsEnvironment;
  created_at: string;
  last_state: string | null;
}

export interface LiveActivityRun {
  games: number;
  sent: number;
  ended: number;
  failed: number;
}

export async function runLiveActivities(now = new Date()): Promise<LiveActivityRun> {
  const out: LiveActivityRun = { games: 0, sent: 0, ended: 0, failed: 0 };
  const { data, error } = await supabaseAdmin
    .from("live_activities")
    .select("token, game_key, environment, created_at, last_state")
    .is("ended_at", null);
  if (error) throw error;
  const rows = (data ?? []) as ActivityRow[];
  if (!rows.length) return out;

  const byGame = new Map<string, ActivityRow[]>();
  for (const r of rows) byGame.set(r.game_key, [...(byGame.get(r.game_key) ?? []), r]);
  out.games = byGame.size;
  const ts = Math.floor(now.getTime() / 1000);

  for (const [gameKey, mine] of Array.from(byGame.entries())) {
    const [{ data: sched }, { data: teams }, { data: events }] = await Promise.all([
      supabaseAdmin.from("game_schedule").select("status").eq("game_key", gameKey).maybeSingle(),
      supabaseAdmin.from("team_stats").select("side, score").eq("game_key", gameKey),
      supabaseAdmin
        .from("live_events")
        .select("action_number, period, period_type, clock, action_type, sub_type, score, scoring, success, player_name")
        .eq("game_key", gameKey)
        .order("action_number", { ascending: false })
        .limit(400),
    ]);
    const total = (side: string) => ((teams ?? []) as any[]).find((t) => String(t.side) === side)?.score ?? null;
    const state = activityState((sched as any)?.status ?? "scheduled", (events ?? []) as ActivityEvent[], { home: total("1"), away: total("2") });
    const stateText = JSON.stringify(state);

    const jobs: Array<{ row: ActivityRow; end: boolean; priority: 5 | 10 }> = [];
    for (const row of mine) {
      const tooOld = now.getTime() - new Date(row.created_at).getTime() > GIVE_UP_HOURS * 3600_000;
      const end = state.status === "final" || tooOld;
      if (!end && row.last_state === stateText) continue;
      const before = row.last_state ? (JSON.parse(row.last_state) as ActivityState) : null;
      // Scores and status changes show at once; a clock tick can wait.
      const big = !before || before.homeScore !== state.homeScore || before.awayScore !== state.awayScore || before.status !== state.status;
      jobs.push({ row, end, priority: big || end ? 10 : 5 });
    }
    if (!jobs.length) continue;

    const results = await sendLiveActivityPushes(
      jobs.map((j) => ({
        token: j.row.token,
        environment: j.row.environment,
        priority: j.priority,
        aps: j.end
          ? { timestamp: ts, event: "end", "content-state": state, "dismissal-date": ts + FINAL_SHOWS_MINUTES * 60 }
          : { timestamp: ts, event: "update", "content-state": state, "stale-date": ts + 15 * 60 },
      })),
    );
    for (let i = 0; i < jobs.length; i++) {
      const j = jobs[i];
      const r = results[i];
      if (r?.ok) out.sent += 1;
      else out.failed += 1;
      // Ended, or the phone dropped it: stop sending to this token.
      const stop = j.end || r?.unregistered;
      // A failed send keeps the old state, so the next minute tries again.
      if (!r?.ok && !stop) continue;
      if (stop) out.ended += 1;
      await supabaseAdmin
        .from("live_activities")
        .update({ last_state: stateText, last_sent_at: now.toISOString(), ...(stop ? { ended_at: now.toISOString() } : {}) })
        .eq("token", j.row.token);
    }
  }
  return out;
}
