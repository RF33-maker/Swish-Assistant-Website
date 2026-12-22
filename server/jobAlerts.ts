/**
 * Tells the owner when a scheduled data job fails, so it can't go unnoticed. Two routes:
 *
 *   - an email to ADMIN_NOTIFY_EMAIL through Resend, sent by the cron run that failed
 *     (at most one per job per day),
 *   - GET /api/admin/feed-health, which Swish Social shows as a warning. It reads the saved
 *     data (shared/feedHealth.ts), so it needs no settings and also catches a job that
 *     never ran.
 */

import type { Express, Request, Response } from "express";
import { sendViaResend } from "./claimEmail";
import { supabaseAdmin } from "./supabaseServiceClient";
import { feedProblems } from "../shared/feedHealth";

type Deps = { requireAdmin: (req: Request, res: Response) => Promise<string | null> };

/** Today's date in the UK, which is where the games are played. */
function todayInUk(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Never throws: the job has already failed and still has to answer. */
export async function alertJobFailure(job: string, detail: string): Promise<void> {
  const to = process.env.ADMIN_NOTIFY_EMAIL;
  if (!to) {
    console.error(`[job-alert] not emailed, ADMIN_NOTIFY_EMAIL is unset: ${job} failed: ${detail}`);
    return;
  }
  const subject = `Swish Assistant: the ${job} job failed`;
  const text = [
    `The scheduled ${job} job failed on ${todayInUk()}.`,
    detail,
    "What is already saved stays as it is until a run succeeds. The logs are in Vercel, project swish-assistant-website.",
  ].join("\n\n");
  const html = text
    .split("\n\n")
    .map((p) => `<p>${escapeHtml(p)}</p>`)
    .join("");
  const result = await sendViaResend(to, { subject, text, html }, `job-alert/${job.replace(/\s+/g, "-")}/${todayInUk()}`);
  if (!result.sent) console.error(`[job-alert] email failed for ${job}: ${result.reason}`);
}

async function currentProblems(): Promise<string[]> {
  const today = todayInUk();
  const [scores, cup] = await Promise.all([
    supabaseAdmin.from("nbl_scores").select("scraped_at").order("scraped_at", { ascending: false }).limit(1),
    supabaseAdmin
      .from("cup_bracket_games")
      .select("game_date")
      .lt("game_date", today)
      .is("home_score", null)
      .not("forfeit", "is", true)
      .not("is_bye", "is", true),
  ]);
  if (scores.error) throw new Error(scores.error.message);
  if (cup.error) throw new Error(cup.error.message);
  return feedProblems({
    today,
    scoresReadAt: scores.data?.[0]?.scraped_at ?? null,
    unscoredCupDates: (cup.data ?? []).map((r: any) => r.game_date as string),
  });
}

export function registerFeedHealthRoutes(app: Express, { requireAdmin }: Deps) {
  app.get("/api/admin/feed-health", async (req: Request, res: Response) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      res.json({ problems: await currentProblems() });
    } catch (err: any) {
      console.error("[job-alert] feed health failed", err?.message);
      res.status(500).json({ error: "Couldn't check the data feeds." });
    }
  });
}
