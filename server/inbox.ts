import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";

/**
 * The inbox in the app (public.inbox_items, migration 20261113). The server is
 * the only reader and writer: the table has row level security on and no
 * policies, and pages ask through these routes with the person's own token.
 *
 *   GET /api/inbox       the signed-in person's items, newest first, and how many are unread
 *   GET /api/inbox/:id   one of their items, which marks it read
 *
 * Kinds: "prep", Swish+ Pro for players' Wednesday report on the next
 * opponent's top five, and "player_scout", the individual scouting report the
 * day before each game (server/prep; migration 20261215 adds the kind). Items keep what was sent, so a player can
 * look back at earlier weeks.
 */

export type InboxKind = "prep" | "player_scout";

export interface InboxItemInput {
  kind: InboxKind;
  title: string;
  summary: string | null;
  body: Record<string, unknown>;
  /** One item per person per thing (e.g. "prep:<game key>"): delivering it again does nothing. */
  dedupeKey: string;
}

// Until the migration is applied the table is missing: the inbox is just empty.
const tableMissing = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42P01" || error.code === "PGRST205" || /inbox_items/.test(error.message || ""));

/** Puts an item in someone's inbox unless it is already there. True when it was new. */
export async function deliverToInbox(userId: string, item: InboxItemInput): Promise<boolean> {
  return (await deliverToInboxWithId(userId, item)) != null;
}

/** As deliverToInbox, returning the new item's id (null when it was already there). */
export async function deliverToInboxWithId(userId: string, item: InboxItemInput): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("inbox_items")
    .upsert(
      { user_id: userId, kind: item.kind, title: item.title, summary: item.summary, body: item.body, dedupe_key: item.dedupeKey },
      { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw new Error(error.message);
  return (data?.[0] as { id?: string } | undefined)?.id ?? null;
}

/** Whether this person already has the item with this dedupe key. */
export async function inboxHas(userId: string, dedupeKey: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("inbox_items").select("id").eq("user_id", userId).eq("dedupe_key", dedupeKey).limit(1);
  if (tableMissing(error)) return false;
  if (error) throw new Error(error.message);
  return (data?.length ?? 0) > 0;
}

/** The body of this person's item with this dedupe key, or null. */
export async function inboxBody(userId: string, dedupeKey: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabaseAdmin.from("inbox_items").select("body").eq("user_id", userId).eq("dedupe_key", dedupeKey).maybeSingle();
  if (tableMissing(error)) return null;
  if (error) throw new Error(error.message);
  return (data?.body as Record<string, unknown>) ?? null;
}

async function userOf(req: Request): Promise<string | null> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return null;
  const { data, error } = await supabaseAdmin.auth.getUser(header.slice(7));
  return error || !data.user ? null : data.user.id;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export function registerInboxRoutes(app: Express) {
  app.get("/api/inbox", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const userId = await userOf(req);
    if (!userId) return res.status(401).json({ error: "Sign in to see your inbox" });
    try {
      const [list, unread] = await Promise.all([
        supabaseAdmin.from("inbox_items").select("id, kind, title, summary, created_at, read_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(50),
        supabaseAdmin.from("inbox_items").select("id", { count: "exact", head: true }).eq("user_id", userId).is("read_at", null),
      ]);
      if (tableMissing(list.error)) return res.json({ items: [], unread: 0 });
      if (list.error) throw new Error(list.error.message);
      if (unread.error) throw new Error(unread.error.message);
      return res.json({ items: list.data ?? [], unread: unread.count ?? 0 });
    } catch (err: any) {
      console.error("[inbox] list failed:", err?.message);
      return res.status(500).json({ error: "Couldn't load your inbox" });
    }
  });

  app.get("/api/inbox/:id", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const userId = await userOf(req);
    if (!userId) return res.status(401).json({ error: "Sign in to see your inbox" });
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: "Not found" });
    try {
      const { data, error } = await supabaseAdmin.from("inbox_items").select("id, kind, title, summary, body, created_at, read_at").eq("id", req.params.id).eq("user_id", userId).maybeSingle();
      if (tableMissing(error)) return res.status(404).json({ error: "Not found" });
      if (error) throw new Error(error.message);
      if (!data) return res.status(404).json({ error: "Not found" });
      if (!data.read_at) {
        const readAt = new Date().toISOString();
        const { error: mErr } = await supabaseAdmin.from("inbox_items").update({ read_at: readAt }).eq("id", data.id).eq("user_id", userId);
        if (mErr) console.error("[inbox] mark read failed:", mErr.message);
        else data.read_at = readAt;
      }
      return res.json({ item: data });
    } catch (err: any) {
      console.error("[inbox] item failed:", err?.message);
      return res.status(500).json({ error: "Couldn't load that message" });
    }
  });
}
