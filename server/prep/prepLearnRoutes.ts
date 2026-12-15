import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "../supabaseServiceClient";
import { isSameTeam } from "@shared/teamIdentity";
import { afterGame, feedbackSummary, findTip, type GameRow } from "./prepLearn";

/**
 * Swish+ Pro for players: what the Wednesday prep learns from (prepLearn.ts).
 *
 *   GET  /api/prep/feedback?item=<inbox id>   the signed-in player's votes on that prep's cues
 *   POST /api/prep/feedback                   { item, subject, tipKey, vote: 1 | -1 | 0 } (0 takes it back)
 *   GET  /api/prep/after?item=<inbox id>      after the game: their top five's lines, each read checked
 *   GET  /api/admin/prep-feedback             admins: votes counted by what each cue answered
 *
 * Every vote is checked against the cues actually in that person's inbox item,
 * and the cue's text, key and writer are copied from there, never from the request.
 */

type Caller = { id: string; role: string | null };

async function callerOf(req: Request): Promise<Caller | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7));
  return error || !data.user ? null : { id: data.user.id, role: (data.user.app_metadata?.role as string) ?? null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Until the migration is applied the table is missing: no votes, and voting says so.
const tableMissing = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42P01" || error.code === "PGRST205" || /prep_tip_feedback/.test(error.message || ""));

/** The caller's own prep item, or null. */
async function prepItem(userId: string, id: unknown) {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { data, error } = await supabaseAdmin
    .from("inbox_items").select("id, kind, body, dedupe_key")
    .eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  return data && data.kind === "prep" ? (data as { id: string; kind: string; body: any; dedupe_key: string }) : null;
}

const GAME_COLUMNS = [
  "full_name", "shirtnumber", "team_name", "sminutes", "spoints", "sfieldgoalsmade", "sfieldgoalsattempted",
  "stwopointersmade", "stwopointersattempted", "sthreepointersmade", "sthreepointersattempted",
  "sfreethrowsmade", "sfreethrowsattempted", "sreboundstotal", "sreboundsoffensive", "sassists",
  "sturnovers", "ssteals", "sblocks", "sfoulspersonal",
].join(", ");

export function registerPrepLearnRoutes(app: Express) {
  app.get("/api/prep/feedback", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ error: "Sign in first" });
    try {
      const item = await prepItem(caller.id, req.query.item);
      if (!item) return res.status(404).json({ error: "Not found" });
      const { data, error } = await supabaseAdmin
        .from("prep_tip_feedback").select("subject, tip_key, vote")
        .eq("user_id", caller.id).eq("item_id", item.id);
      if (tableMissing(error)) return res.json({ votes: [], enabled: false });
      if (error) throw new Error(error.message);
      return res.json({ votes: (data ?? []).map((v: any) => ({ subject: v.subject, tipKey: v.tip_key, vote: v.vote })), enabled: true });
    } catch (err: any) {
      console.error("[prep] votes failed:", err?.message);
      return res.status(500).json({ error: "Couldn't load your votes" });
    }
  });

  app.post("/api/prep/feedback", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ error: "Sign in first" });
    const { item: itemId, subject, tipKey, vote } = req.body ?? {};
    if (typeof subject !== "string" || typeof tipKey !== "string" || ![1, -1, 0].includes(vote)) {
      return res.status(400).json({ error: "A vote needs the cue and 1, -1 or 0" });
    }
    try {
      const item = await prepItem(caller.id, itemId);
      if (!item) return res.status(404).json({ error: "Not found" });
      const tip = findTip(item.body, subject, tipKey);
      if (!tip) return res.status(404).json({ error: "That cue isn't in this prep" });
      const where = { user_id: caller.id, item_id: item.id, subject, tip_key: tip.key };
      if (vote === 0) {
        const { error } = await supabaseAdmin.from("prep_tip_feedback").delete().match(where);
        if (tableMissing(error)) return res.status(503).json({ error: "Votes aren't switched on yet" });
        if (error) throw new Error(error.message);
        return res.json({ ok: true, vote: 0 });
      }
      const b = item.body ?? {};
      const { error } = await supabaseAdmin.from("prep_tip_feedback").upsert(
        {
          ...where,
          game_key: String(b.gameKey ?? ""),
          league_id: b.leagueId ?? null,
          opponent: String(b.opponent ?? ""),
          tip_text: tip.text,
          tips_by: b.tipsBy === "ai" ? "ai" : "phrasebook",
          vote,
          is_test: item.dedupe_key.startsWith("test:"),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,item_id,subject,tip_key" },
      );
      if (tableMissing(error)) return res.status(503).json({ error: "Votes aren't switched on yet" });
      if (error) throw new Error(error.message);
      return res.json({ ok: true, vote });
    } catch (err: any) {
      console.error("[prep] vote failed:", err?.message);
      return res.status(500).json({ error: "Couldn't save that" });
    }
  });

  app.get("/api/prep/after", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ error: "Sign in first" });
    try {
      const item = await prepItem(caller.id, req.query.item);
      if (!item) return res.status(404).json({ error: "Not found" });
      const b = item.body ?? {};
      if (!b.gameKey || !b.opponent || !Array.isArray(b.players)) return res.json({ played: false, players: [] });
      const { data: game, error: gErr } = await supabaseAdmin.from("game_schedule").select("status").eq("game_key", b.gameKey).limit(1).maybeSingle();
      if (gErr) throw new Error(gErr.message);
      if (game?.status !== "final") return res.json({ played: false, players: [] });
      const { data: rows, error } = await supabaseAdmin.from("player_stats").select(GAME_COLUMNS).eq("game_key", b.gameKey).limit(60);
      if (error) throw new Error(error.message);
      const theirs = ((rows ?? []) as unknown as GameRow[]).filter((r) => r.team_name && isSameTeam(r.team_name, b.opponent));
      if (!theirs.length) return res.json({ played: false, players: [] });
      const players = b.players.map((p: any) => ({ name: p.name, shirt: p.shirt ?? null, strengths: p.strengths ?? [], weaknesses: p.weaknesses ?? [] }));
      return res.json({ played: true, players: afterGame(players, theirs) });
    } catch (err: any) {
      console.error("[prep] after-game failed:", err?.message);
      return res.status(500).json({ error: "Couldn't load the game" });
    }
  });

  app.get("/api/admin/prep-feedback", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ error: "Sign in first" });
    if (caller.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    try {
      const { data, error } = await supabaseAdmin
        .from("prep_tip_feedback").select("tip_key, tips_by, vote")
        .eq("is_test", req.query.tests === "1").limit(20000);
      if (tableMissing(error)) return res.json({ votes: 0, byKey: [], byWriter: {} });
      if (error) throw new Error(error.message);
      return res.json({ votes: data?.length ?? 0, ...feedbackSummary((data ?? []) as any) });
    } catch (err: any) {
      console.error("[prep] feedback summary failed:", err?.message);
      return res.status(500).json({ error: "Couldn't count the votes" });
    }
  });
}
