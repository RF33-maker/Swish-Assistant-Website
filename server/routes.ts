import type { Express, Request, Response } from "express";
import { createServer, type Server } from "http";
import * as https from "https";
import * as http from "http";
import { ObjectStorageService, ObjectNotFoundError } from "./objectStorage";
import { supabaseAdmin } from "./supabaseServiceClient";
import { detectDuplicates } from "./playerMergeUtils";
import { generateReportNarrative, narrativeAvailable } from "./matchNarrative";
import { computeLineupCombos, computeLineups } from "./lineupsService";
import { plusAccessFor } from "./billing/plusAccess";
import { computeTeamClutch } from "./clutchService";
import type { LineupMetric } from "./lineups";
import { resolveAmbiguousTeam, syncTeamIdentitiesForLeague, teamClubKey } from "./teamIdentityService";
import { getTeamCompetitions } from "./teamCompetitions";
import { getLeagueSides } from "./teamSides";
import { clubLeagueIds, clubSearchCore } from "@shared/clubLeagues";
import { isSameTeam } from "@shared/teamIdentity";
import { leagueReel, readGames, teamDive, type ReelEvent, type ReelMeta, type ReelTopic, type TeamGame } from "@shared/reelGames";
import { registerScoutAgentRoutes } from "./scoutAgentRoutes";
import { registerAskSwishRoutes } from "./askSwishRoutes";
import { registerTeamWidgetRoutes } from "./teamWidget";
import { registerPlaybookRoutes } from "./playbookRoutes";
import { registerFeedCommentRoutes } from "./feedComments";
import { registerMediaSpotlightRoutes } from "./mediaSpotlight";
import { registerCreatorSpaceRoutes } from "./creatorSpace";
import { registerScoutRosterRoutes } from "./scoutRoster";
import { registerBillingRoutes } from "./billing/billingRoutes";
import { registerPrepRoutes } from "./prep/prepRoutes";
import { registerPlayerReportRoutes } from "./prep/playerReportRoutes";
import { registerPrepLearnRoutes } from "./prep/prepLearnRoutes";
import { registerInboxRoutes } from "./inbox";
import { registerMemberAccountRoutes } from "./memberAccounts";
import { registerNewsArticleRoutes } from "./newsArticles";
import { registerWeekendReportRoutes } from "./weekendReports";
import { registerPushAlertRoutes } from "./pushAlerts";
import { registerNblScoreRoutes } from "./nblScores";
import { registerAllTimeLeaderRoutes, refreshAllTimeForPlayers } from "./allTimeLeaders";
import { registerNationalCupRoutes } from "./nationalCup";
import { registerPreferredNameRoutes } from "./preferredNames";
import { registerClaimEmailRoutes } from "./claimEmail";
import { registerGameTimeReviewRoutes } from "./gameTimeReview";
import { registerContactRequestRoutes } from "./contactRequests";
import { registerSeoRoutes } from "./seoIndex";
import { SITE_BASE } from "@shared/seo";
import { compileAccountExport, liveAccountDataDeps, runAccountDeletion, type StepResult } from "./accountData";
import { getStripe, stripeConfigured, stripeTestMode } from "./billing/stripeClient";

/** Account export and deletion run against the service-role client and the payment provider. */
function accountDataDeps() {
  return liveAccountDataDeps(
    supabaseAdmin,
    stripeConfigured()
      ? {
          liveKey: !stripeTestMode(),
          async cancelSubscription(id: string) {
            const stripe = getStripe();
            try {
              // Already over: cancelling again would be refused, and there's nothing to stop.
              const sub = await stripe.subscriptions.retrieve(id);
              if (sub.status === "canceled" || sub.status === "incomplete_expired") return;
              await stripe.subscriptions.cancel(id);
            } catch (e: any) {
              if (e?.code !== "resource_missing") throw e; // already gone
            }
          },
        }
      : null,
  );
}
import multer from 'multer';
import OpenAI from 'openai';
import { XMLParser } from 'fast-xml-parser';
import * as fs from 'fs';
import * as path from 'path';
import { validatePassword } from "@shared/passwordPolicy";

let _openai: OpenAI | null = null;
function getOpenAI(): OpenAI {
  if (!_openai) {
    if (!process.env.OPENAI_API_KEY) {
      throw new Error("OPENAI_API_KEY environment variable is not set");
    }
    _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return _openai;
}

// ── Photo fallback map ──────────────────────────────────────────────────────
// Keyed by normalised full name (lowercase, trimmed, collapsed whitespace,
// non-alpha stripped) → photo_path_bg_removed.  Used as a fallback when a
// player's specific ID has no photo set but another record for the same person
// (different league/season) does.
function normalisePlayerName(name: string): string {
  return name.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^a-z\s]/g, '');
}

function formatCanonicalPlayerName(name: string): string {
  const parts = name.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (parts.length > 1 && /^[A-Za-z]$/.test(parts[0])) {
    parts[0] = `${parts[0].toUpperCase()}.`;
  }
  return parts.join(" ");
}

// ── Team logo fallback ──────────────────────────────────────────────────────
// A club's logo is stored per competition (bucket file "<league_id>_<Team_Name>"
// or teams.logo_url), so a new season, a sibling competition (e.g. BCB Trophy vs
// British Championship Basketball) or the women's/men's side of the same club
// starts with none. These helpers let the team-logos endpoint borrow a logo for
// the same club from elsewhere when its own competition has none.
function logoNameKey(name: string): string {
  return (name || "")
    .replace(/_/g, " ")
    .replace(/!/g, "")
    .replace(/\s+Senior\s+(Men|Women)\b/gi, "")
    .replace(/\s+I\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

type LogoIndex = {
  storage: Map<string, { leagueId: string; file: string }[]>;
  db: Map<string, string>;
  at: number;
};
let logoIndexCache: LogoIndex | null = null;

async function getLogoIndex(): Promise<LogoIndex> {
  if (logoIndexCache && Date.now() - logoIndexCache.at < 5 * 60 * 1000) return logoIndexCache;

  const storage = new Map<string, { leagueId: string; file: string }[]>();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabaseAdmin.storage.from("team-logos").list("", { limit: 1000, offset });
    if (error || !data || data.length === 0) break;
    for (const f of data) {
      const m = f.name.match(/^([0-9a-f-]{36})_(.+)\.[^.]+$/i);
      if (!m) continue;
      const key = logoNameKey(m[2]);
      const list = storage.get(key) || [];
      list.push({ leagueId: m[1], file: f.name });
      storage.set(key, list);
    }
    if (data.length < 1000) break;
  }

  const db = new Map<string, string>();
  const { data: teamRows } = await supabaseAdmin.from("teams").select("name, logo_url").not("logo_url", "is", null);
  for (const t of (teamRows || []) as { name: string; logo_url: string }[]) {
    const key = logoNameKey(t.name);
    if (key && t.logo_url && !db.has(key)) db.set(key, t.logo_url);
  }

  logoIndexCache = { storage, db, at: Date.now() };
  return logoIndexCache;
}

const PHOTO_FALLBACK_TTL_MS = 5 * 60 * 1000;
let photoFallbackCache: { map: Map<string, string>; at: number } | null = null;

async function fetchPhotoFallbackMap(): Promise<Map<string, string>> {
  const now = Date.now();
  if (photoFallbackCache && now - photoFallbackCache.at < PHOTO_FALLBACK_TTL_MS) {
    return photoFallbackCache.map;
  }
  const { data } = await supabaseAdmin
    .from('players')
    .select('full_name, photo_path_bg_removed')
    .not('photo_path_bg_removed', 'is', null)
    .neq('photo_path_bg_removed', '');
  const map = new Map<string, string>();
  for (const row of (data || []) as { full_name: string; photo_path_bg_removed: string }[]) {
    if (row.full_name && row.photo_path_bg_removed) {
      const key = normalisePlayerName(row.full_name);
      if (key && !map.has(key)) map.set(key, row.photo_path_bg_removed);
    }
  }
  photoFallbackCache = { map, at: now };
  return map;
}

// The same lookup for players' ordinary profile photos (photo_path), which
// the homepage's trending cards use when a player has no cut-out.
let profilePhotoFallbackCache: { map: Map<string, string>; at: number } | null = null;

async function fetchProfilePhotoFallbackMap(): Promise<Map<string, string>> {
  const now = Date.now();
  if (profilePhotoFallbackCache && now - profilePhotoFallbackCache.at < PHOTO_FALLBACK_TTL_MS) {
    return profilePhotoFallbackCache.map;
  }
  const { data } = await supabaseAdmin
    .from('players')
    .select('full_name, photo_path')
    .not('photo_path', 'is', null)
    .neq('photo_path', '');
  const map = new Map<string, string>();
  for (const row of (data || []) as { full_name: string; photo_path: string }[]) {
    if (row.full_name && row.photo_path) {
      const key = normalisePlayerName(row.full_name);
      if (key && !map.has(key)) map.set(key, row.photo_path);
    }
  }
  profilePhotoFallbackCache = { map, at: now };
  return map;
}

function generatePlayerSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseCSV(text: string): Record<string, string>[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length < 2) return [];

  const parseRow = (line: string): string[] => {
    const fields: string[] = [];
    let i = 0;
    while (i < line.length) {
      if (line[i] === '"') {
        let field = "";
        i++;
        while (i < line.length) {
          if (line[i] === '"' && line[i + 1] === '"') {
            field += '"';
            i += 2;
          } else if (line[i] === '"') {
            i++;
            break;
          } else {
            field += line[i++];
          }
        }
        fields.push(field);
        if (line[i] === ",") i++;
      } else {
        let field = "";
        while (i < line.length && line[i] !== ",") field += line[i++];
        fields.push(field.trim());
        if (line[i] === ",") i++;
      }
    }
    return fields;
  };

  const headers = parseRow(nonEmpty[0]).map((h) => h.trim().toLowerCase());
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < nonEmpty.length; r++) {
    const values = parseRow(nonEmpty[r]);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] ?? "";
    });
    rows.push(row);
  }
  return rows;
}

const upload = multer({ storage: multer.memoryStorage() });

async function authenticateSupabaseUser(req: Request): Promise<string | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7);
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user.id;
}

async function requireAdmin(req: Request, res: Response): Promise<string | null> {
  const userId = await authenticateSupabaseUser(req);
  if (!userId) { res.status(401).json({ error: 'Authentication required' }); return null; }
  const { data: adminUserData, error: adminUserError } = await supabaseAdmin.auth.admin.getUserById(userId);
  if (adminUserError || !adminUserData?.user) { res.status(403).json({ error: 'Admin access required' }); return null; }
  if (adminUserData.user.app_metadata?.role !== 'admin') { res.status(403).json({ error: 'Admin access required' }); return null; }
  return userId;
}

// The creator, an assigned admin (competition_managers), or either of those for a
// season this competition sits under. Mirrors can_manage_competition() in the database.
async function verifyLeagueOwnership(userId: string, leagueId: string): Promise<boolean> {
  const seen = new Set<string>();
  let id: string | null = leagueId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const competition: { user_id: string | null; created_by: string | null; parent_league_id: string | null } | null = (
      await supabaseAdmin.from('competitions').select('user_id, created_by, parent_league_id').eq('league_id', id).maybeSingle()
    ).data;
    if (!competition) return false;
    if (competition.user_id === userId || competition.created_by === userId) return true;
    const { data: assigned } = await supabaseAdmin
      .from('competition_managers')
      .select('user_id')
      .eq('league_id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (assigned) return true;
    id = competition.parent_league_id;
  }
  return false;
}

// Spellings the scorers keep entering for a player (their old name after a rename,
// or the name of a duplicate that was merged away). The ingestion worker matches
// feed names against players.aliases, so recording them here keeps the fix
// from being undone by the next game's stat capture.
function withAliases(existing: string[] | null | undefined, canonicalName: string, ...names: (string | null | undefined)[]): string[] {
  const canonicalKey = canonicalName.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [...(existing || []), ...names]) {
    const trimmed = (name || "").replace(/\s+/g, " ").trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || key === canonicalKey || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

const RENDER_BACKEND_URL = (process.env.VITE_BACKEND_URL || '').replace(/\/$/, '');

function proxyToRender(req: Request, res: Response, urlPath: string): void {
  if (!RENDER_BACKEND_URL) {
    res.status(503).json({ error: 'VITE_BACKEND_URL is not configured on the server.' });
    return;
  }
  const targetUrl = `${RENDER_BACKEND_URL}${urlPath}`;
  console.log(`[proxy] → ${req.method} ${targetUrl}`);

  const body = JSON.stringify(req.body);
  let parsed: URL;
  try { parsed = new URL(targetUrl); } catch {
    res.status(500).json({ error: `Invalid VITE_BACKEND_URL: ${RENDER_BACKEND_URL}` });
    return;
  }

  const options: http.RequestOptions = {
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? '443' : '80'),
    path: parsed.pathname + parsed.search,
    method: req.method,
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    timeout: 55_000,
  };

  const transport = parsed.protocol === 'https:' ? https : http;
  const proxyReq = transport.request(options, (proxyRes) => {
    let data = '';
    proxyRes.on('data', (chunk: Buffer) => { data += chunk.toString(); });
    proxyRes.on('end', () => {
      const ct = proxyRes.headers['content-type'] || '';
      console.log(`[proxy] ← ${proxyRes.statusCode} content-type="${ct}" body-start="${data.slice(0, 100)}"`);
      if (ct.includes('text/html')) {
        res.status(502).json({ error: `Backend returned HTML (${proxyRes.statusCode}) — may be sleeping. URL: ${targetUrl}` });
      } else {
        res.status(proxyRes.statusCode || 500).set('Content-Type', 'application/json').send(data);
      }
    });
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    res.status(504).json({ error: 'Python backend timed out after 55 seconds.' });
  });

  proxyReq.on('error', (err: Error) => {
    console.error(`[proxy] error:`, err.message);
    res.status(502).json({ error: `Upstream error: ${err.message}` });
  });

  proxyReq.write(body);
  proxyReq.end();
}

const PODCAST_RSS_URL = "https://anchor.fm/s/116813140/podcast/rss";
const PODCAST_CACHE_TTL_MS = 15 * 60 * 1000;
const PODCAST_FETCH_TIMEOUT_MS = 8_000;
// The RSS feed provides Spotify's episode URL. These optional public URLs can
// be set when official YouTube and Apple Podcasts destinations are available.
const PODCAST_PLATFORM_LINKS = {
  youtube: process.env.PODCAST_YOUTUBE_URL?.trim() || "https://www.youtube.com/@SwishAssistant",
  apple: process.env.PODCAST_APPLE_URL?.trim() || null,
};

type PodcastEpisode = {
  title: string;
  description: string;
  publishedAt: string | null;
  duration: string | null;
  artworkUrl: string | null;
  episodeUrl: string | null;
  audioUrl: string | null;
};

type PodcastResponse = {
  episode: PodcastEpisode | null;
  platforms: {
    youtube: string | null;
    spotify: string | null;
    apple: string | null;
  };
};

let podcastCache: { data: PodcastResponse; at: number } | null = null;

function rssValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (value && typeof value === "object" && "#text" in value) {
    return String((value as { "#text": unknown })["#text"] ?? "").trim();
  }
  return "";
}

function stripRssHtml(value: unknown): string {
  return rssValue(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function rssItems(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return value && typeof value === "object" ? [value as Record<string, unknown>] : [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
}

function parseRssEpisode(item: Record<string, unknown>, channel: Record<string, unknown>): PodcastEpisode {
  const enclosure = item.enclosure && typeof item.enclosure === "object"
    ? item.enclosure as Record<string, unknown>
    : {};
  const itemImage = item["itunes:image"] && typeof item["itunes:image"] === "object"
    ? item["itunes:image"] as Record<string, unknown>
    : {};
  const channelImage = channel["itunes:image"] && typeof channel["itunes:image"] === "object"
    ? channel["itunes:image"] as Record<string, unknown>
    : {};
  const publishedAt = rssValue(item.pubDate);
  const parsedDate = publishedAt ? new Date(publishedAt) : null;

  return {
    title: stripRssHtml(item.title) || "The Swish Roundup",
    description: stripRssHtml(item.description || item["itunes:summary"]),
    publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null,
    duration: rssValue(item["itunes:duration"]) || null,
    artworkUrl: rssValue(itemImage["@_href"]) || rssValue(channelImage["@_href"]) || null,
    episodeUrl: rssValue(item.link) || null,
    audioUrl: rssValue(enclosure["@_url"]) || null,
  };
}

async function fetchLatestPodcast(): Promise<PodcastResponse> {
  const response = await fetch(PODCAST_RSS_URL, {
    headers: { "User-Agent": "Swish Assistant podcast feed reader" },
    signal: AbortSignal.timeout(PODCAST_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Podcast feed returned ${response.status}`);

  const xml = await response.text();
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true });
  const parsed = parser.parse(xml) as { rss?: { channel?: Record<string, unknown> } };
  const channel = parsed.rss?.channel;
  if (!channel) throw new Error("Podcast feed did not contain a channel");

  const items = rssItems(channel.item)
    .map((item) => ({ item, date: new Date(rssValue(item.pubDate)).getTime() }))
    .filter(({ date }) => Number.isFinite(date))
    .sort((a, b) => b.date - a.date);
  const episode = items.length > 0 ? parseRssEpisode(items[0].item, channel) : null;
  const channelLink = rssValue(channel.link) || null;

  return {
    episode,
    platforms: {
      youtube: PODCAST_PLATFORM_LINKS.youtube,
      spotify: episode?.episodeUrl || channelLink,
      apple: PODCAST_PLATFORM_LINKS.apple,
    },
  };
}

export async function registerRoutes(app: Express): Promise<Server> {
  registerScoutAgentRoutes(app);
  registerAskSwishRoutes(app);
  registerTeamWidgetRoutes(app);
  registerPlaybookRoutes(app);
  registerFeedCommentRoutes(app);
  registerMediaSpotlightRoutes(app, { requireAdmin, authenticate: authenticateSupabaseUser });
  registerCreatorSpaceRoutes(app);
  registerScoutRosterRoutes(app, { filterLeagueIdsForPublicScope });
  registerBillingRoutes(app);
  registerPrepRoutes(app);
  registerPlayerReportRoutes(app);
  registerPrepLearnRoutes(app);
  registerInboxRoutes(app);
  registerMemberAccountRoutes(app);

  // Test endpoint to verify routes are working
  app.get("/api/test", (req, res) => {
    res.json({ message: "API routes are working!", timestamp: new Date().toISOString() });
  });

  // Public, server-side RSS proxy for the latest Swish Roundup episode.
  // Keeping the feed fetch here avoids browser CORS issues and protects the
  // upstream feed from one request per landing-page visitor.
  app.get("/api/public/podcast/latest", async (_req: Request, res: Response) => {
    const now = Date.now();
    if (podcastCache && now - podcastCache.at < PODCAST_CACHE_TTL_MS) {
      res.setHeader("Cache-Control", "public, max-age=900");
      return res.json({ ...podcastCache.data, cached: true });
    }

    try {
      const data = await fetchLatestPodcast();
      podcastCache = { data, at: now };
      res.setHeader("Cache-Control", "public, max-age=900");
      return res.json({ ...data, cached: false });
    } catch (error) {
      console.error("[podcast] RSS fetch failed:", error);
      if (podcastCache) {
        res.setHeader("Cache-Control", "public, max-age=300");
        return res.json({ ...podcastCache.data, cached: true, stale: true });
      }
      return res.status(502).json({ error: "The latest podcast episode is temporarily unavailable." });
    }
  });

  // Proxy PDF/Excel parse to Render backend (server-side avoids CORS)
  app.post("/api/parse", (req, res) => proxyToRender(req, res, "/api/parse"));

  // League chatbot AI — DISABLED in this release.
  // The endpoint is retained so future entitlement checks can be added here
  // before the AI service is re-enabled. All requests receive a 503 response
  // and the OpenAI SDK is NOT called, ensuring no usage is incurred while
  // the feature is unavailable.
  app.post("/api/chat/league", async (_req: Request, res: Response) => {
    // Future gate: verify session, check chatbot entitlement, then proceed.
    res.status(503).json({
      error: "The League Assistant is not yet available.",
      status: "unavailable",
    });
  });

  // Team logo upload endpoint - Get upload URL
  app.post("/api/team-logos/upload", async (req, res) => {
    try {
      const objectStorageService = new ObjectStorageService();
      const uploadURL = await objectStorageService.getTeamLogoUploadURL();
      res.json({ uploadURL });
    } catch (error) {
      console.error("Error getting team logo upload URL:", error);
      res.status(500).json({ error: "Failed to get upload URL" });
    }
  });

  app.post("/api/team-identities/sync", async (req: Request, res: Response) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });
      const { leagueIds, dryRun = false } = req.body || {};
      if (!Array.isArray(leagueIds) || leagueIds.length === 0) {
        return res.status(400).json({ error: "leagueIds is required" });
      }
      const uniqueIds = Array.from(new Set(leagueIds.filter((id): id is string => typeof id === "string" && id.length > 0)));
      for (const leagueId of uniqueIds) {
        if (!(await verifyLeagueOwnership(userId, leagueId)) && !(await requireAdmin(req, res))) return;
      }
      const results = [];
      for (const leagueId of uniqueIds) {
        results.push(await syncTeamIdentitiesForLeague(leagueId, { dryRun: Boolean(dryRun) }));
      }
      res.json({ results });
    } catch (error: any) {
      console.error("Team identity sync failed:", error);
      res.status(500).json({ error: error.message || "Team identity sync failed" });
    }
  });

  app.post("/api/team-identities/resolve", async (req: Request, res: Response) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });
      const { leagueId, teamName, sourceTeamId } = req.body || {};
      if (!leagueId || !teamName) return res.status(400).json({ error: "leagueId and teamName are required" });
      if (!(await verifyLeagueOwnership(userId, leagueId)) && !(await requireAdmin(req, res))) return;
      const result = await resolveAmbiguousTeam(leagueId, teamName, sourceTeamId);
      res.json({ result });
    } catch (error: any) {
      console.error("Team identity resolution failed:", error);
      res.status(500).json({ error: error.message || "Team identity resolution failed" });
    }
  });

  // Team logo save endpoint - Save logo association after upload
  app.post("/api/team-logos", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const { leagueId, teamName, logoUrl } = req.body;

      if (!leagueId || !teamName || !logoUrl) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) {
        return res.status(403).json({ error: "Only league owners can save team logos" });
      }

      const objectStorageService = new ObjectStorageService();
      const logoPath = objectStorageService.normalizeTeamLogoPath(logoUrl);

      const { data: logoData, error: logoError } = await supabaseAdmin
        .from("team_logos")
        .upsert({
          league_id: leagueId,
          team_name: teamName,
          logo_url: logoPath,
          uploaded_by: "system",
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'league_id,team_name',
        })
        .select()
        .single();

      if (logoError) {
        const isTableMissing = logoError.code === '42P01';
        if (!isTableMissing) {
          console.error("Database error:", logoError);
          return res.status(500).json({ error: "Failed to save team logo" });
        }
        console.warn("team_logos table does not exist, skipping DB persist");
      }

      if (logoData) {
        const { error: teamError } = await supabaseAdmin
          .from("teams")
          .upsert({
            league_id: leagueId,
            name: teamName,
            logo_url: logoPath,
          }, {
            onConflict: 'league_id,name',
          });

        if (teamError) {
          console.error("Error updating team with logo_url:", teamError);
        }
      }

      res.json({
        success: true,
        logoPath,
        teamLogo: logoData,
      });
    } catch (error) {
      console.error("Error saving team logo:", error);
      res.status(500).json({ error: "Failed to save team logo" });
    }
  });

  // Team logo serving endpoint
  app.get("/team-logos/:logoPath(*)", async (req, res) => {
    try {
      const logoPath = `/team-logos/${req.params.logoPath}`;
      const objectStorageService = new ObjectStorageService();
      const logoFile = await objectStorageService.getTeamLogoFile(logoPath);
      objectStorageService.downloadObject(logoFile, res);
    } catch (error) {
      console.error("Error serving team logo:", error);
      if (error instanceof ObjectNotFoundError) {
        return res.status(404).json({ error: "Logo not found" });
      }
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Direct upload endpoint to bypass RLS policies
  app.post("/api/team-logos/upload-direct", upload.single('file'), async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }
      
      const file = req.file;
      const { fileName, leagueId, teamName } = req.body;
      
      if (!fileName || !file || !leagueId || !teamName) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) {
        return res.status(403).json({ error: "Only league owners can upload team logos" });
      }
      // The store is written with the service key, so the name must be one of this league's own.
      if (!String(fileName).startsWith(`${leagueId}_`) || String(fileName).includes("..")) {
        return res.status(400).json({ error: "Invalid file name" });
      }

      console.log("Uploading:", fileName, "Size:", file.size);

      // Use service role client to upload (bypasses RLS)
      const { data, error } = await supabaseAdmin.storage
        .from('team-logos')
        .upload(fileName, file.buffer, {
          upsert: true,
          contentType: file.mimetype
        });

      if (error) {
        console.error("Storage upload error:", error);
        return res.status(500).json({ error: error.message });
      }

      const { data: { publicUrl } } = supabaseAdmin.storage
        .from('team-logos')
        .getPublicUrl(fileName);

      console.log("Upload successful, public URL:", publicUrl);

      // Update teams.logo_url for the matching team row(s)
      const { error: dbError } = await supabaseAdmin
        .from("teams")
        .update({ logo_url: publicUrl })
        .eq("league_id", leagueId)
        .eq("name", teamName);

      if (dbError) {
        console.error("Error updating teams.logo_url:", dbError);
      }

      res.json({
        success: true,
        publicUrl,
        fileName
      });
    } catch (error) {
      console.error("Direct upload error:", error);
      res.status(500).json({ error: "Upload failed" });
    }
  });

  // Strips a trailing season/year off a competition name to get its brand
  // name, e.g. "NBL Division One 2026-27" -> "NBL Division One". Mirrors
  // SAB's app/utils/json_parser.py _strip_season so the auto-created
  // `leagues` brand name matches what the backend's own fuzzy matching
  // would derive.
  function stripSeasonSuffix(name: string): string {
    const stripped = (name || "").replace(/\s*(?:\d{2,4}\s*[/–-]\s*\d{2,4}|\d{4})\s*$/, "").trim();
    return stripped || (name || "").trim();
  }

  function slugify(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .trim();
  }

  async function uniqueLeagueSlug(baseSlug: string): Promise<string> {
    let candidate = baseSlug || "league";
    let suffix = 2;
    while (true) {
      const { data } = await supabaseAdmin.from("leagues").select("id").eq("slug", candidate).maybeSingle();
      if (!data) return candidate;
      candidate = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
  }

  // Links a competition to an existing one so they're recognised as the same
  // league across seasons: both rows' `competitions.competition_id` get set
  // to the same `leagues.id` (the same "brand" row that already powers the
  // public /competition/:slug brand page — season picker, gender split,
  // etc.), creating that leagues row on the fly if the existing competition
  // isn't part of one yet. It also moves the existing competition's teams
  // forward onto the new one, mirroring the "move forward" behaviour
  // json_parser.py already does automatically once real fixture data is
  // uploaded — this just does it up front so a pre-season competition can
  // show its teams before any games exist.
  app.post("/api/league-management/link-season", async (req: Request, res: Response) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { newLeagueId, existingLeagueId } = req.body || {};
      if (!newLeagueId || !existingLeagueId) {
        return res.status(400).json({ error: "newLeagueId and existingLeagueId are required" });
      }
      if (newLeagueId === existingLeagueId) {
        return res.status(400).json({ error: "Cannot link a competition to itself" });
      }

      const [isNewOwner, isExistingOwner] = await Promise.all([
        verifyLeagueOwnership(userId, newLeagueId),
        verifyLeagueOwnership(userId, existingLeagueId),
      ]);
      if (!isNewOwner || !isExistingOwner) {
        return res.status(403).json({ error: "Only the owner of both competitions can link them" });
      }

      const { data: existing, error: existingError } = await supabaseAdmin
        .from("competitions")
        .select("league_id, competition_id, name, logo_url")
        .eq("league_id", existingLeagueId)
        .single();
      if (existingError || !existing) {
        return res.status(404).json({ error: "Existing league not found" });
      }

      let rootId = existing.competition_id;

      if (!rootId) {
        const brandName = stripSeasonSuffix(existing.name);
        const slug = await uniqueLeagueSlug(slugify(brandName));
        const { data: newBrand, error: brandError } = await supabaseAdmin
          .from("leagues")
          .insert({ name: brandName, slug, logo_url: existing.logo_url || null })
          .select("id")
          .single();
        if (brandError || !newBrand) {
          console.error("Error creating league brand:", brandError);
          return res.status(500).json({ error: "Failed to link competitions" });
        }
        rootId = newBrand.id;

        const { error: rootUpdateError } = await supabaseAdmin
          .from("competitions")
          .update({ competition_id: rootId })
          .eq("league_id", existingLeagueId);
        if (rootUpdateError) {
          console.error("Error setting root competition_id:", rootUpdateError);
          return res.status(500).json({ error: "Failed to link competitions" });
        }
      }

      const { error: newUpdateError } = await supabaseAdmin
        .from("competitions")
        .update({ competition_id: rootId })
        .eq("league_id", newLeagueId);
      if (newUpdateError) {
        console.error("Error setting new competition_id:", newUpdateError);
        return res.status(500).json({ error: "Failed to link competitions" });
      }

      const { data: movedTeams, error: teamsError } = await supabaseAdmin
        .from("teams")
        .update({ league_id: newLeagueId })
        .eq("league_id", existingLeagueId)
        .select("team_id");
      if (teamsError) {
        console.error("Error moving teams to linked competition:", teamsError);
        return res.status(500).json({ error: "Linked competitions, but failed to carry teams over" });
      }

      res.json({ success: true, rootId, teamsMoved: movedTeams?.length || 0 });
    } catch (err: any) {
      console.error("Error linking competition to league:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Delete team logo endpoint - uses service role to bypass RLS
  app.delete("/api/team-logos/delete", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const { leagueId, teamName } = req.body;
      
      if (!leagueId || !teamName) {
        return res.status(400).json({ error: "Missing required fields: leagueId, teamName" });
      }

      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) {
        return res.status(403).json({ error: "Only league owners can delete team logos" });
      }

      console.log("Deleting logo for team:", teamName, "in league:", leagueId);

      const baseFileName = `${leagueId}_${teamName.replace(/\s+/g, '_')}`;
      const extensions = ['png', 'jpg', 'jpeg', 'gif', 'webp'];
      let deletedFiles: string[] = [];
      let errors: string[] = [];

      // Try to delete files with all extensions
      for (const ext of extensions) {
        const fileName = `${baseFileName}.${ext}`;
        const { error } = await supabaseAdmin.storage
          .from('team-logos')
          .remove([fileName]);
        
        if (error) {
          console.log(`Could not delete ${fileName}:`, error.message);
          errors.push(`${fileName}: ${error.message}`);
        } else {
          console.log(`Deleted ${fileName}`);
          deletedFiles.push(fileName);
        }
      }

      // Clear logo_url on the teams row
      const { error: dbError } = await supabaseAdmin
        .from("teams")
        .update({ logo_url: null })
        .eq("league_id", leagueId)
        .eq("name", teamName);

      if (dbError) {
        console.error("Error clearing teams.logo_url:", dbError);
      }

      res.json({
        success: true,
        deletedFiles,
        errors: errors.length > 0 ? errors : undefined
      });
    } catch (error) {
      console.error("Delete logo error:", error);
      res.status(500).json({ error: "Failed to delete logo" });
    }
  });

  // API endpoint for TeamLogo component to get team logos for a league
  app.get("/api/leagues/:leagueId/team-logos", async (req, res) => {
    try {
      const { leagueId } = req.params;
      const teamLogos: Record<string, string> = {};

      // Prefer database-backed logos. Schedule team IDs may deliberately point
      // at a stable team row created in an earlier season.
      const { data: scheduleRows } = await supabaseAdmin
        .from("game_schedule")
        .select("hometeam, awayteam, home_team_id, away_team_id")
        .eq("league_id", leagueId);
      const linkedIds = Array.from(new Set(
        (scheduleRows || []).flatMap((game: any) => [game.home_team_id, game.away_team_id]).filter(Boolean),
      ));
      if (linkedIds.length > 0) {
        const { data: linkedTeams } = await supabaseAdmin
          .from("teams")
          .select("team_id, logo_url")
          .in("team_id", linkedIds)
          .not("logo_url", "is", null);
        const logoById = new Map((linkedTeams || []).map((team: any) => [team.team_id, team.logo_url]));
        for (const game of scheduleRows || []) {
          const homeLogo = logoById.get(game.home_team_id);
          const awayLogo = logoById.get(game.away_team_id);
          if (game.hometeam && homeLogo) teamLogos[game.hometeam] = homeLogo;
          if (game.awayteam && awayLogo) teamLogos[game.awayteam] = awayLogo;
        }
      }

      const { data: allTeamRows } = await supabaseAdmin
        .from("teams")
        .select("name, logo_url")
        .eq("league_id", leagueId);
      for (const team of allTeamRows || []) {
        if (team.name && team.logo_url) teamLogos[team.name] = team.logo_url;
      }

      // List all files in the bucket whose name starts with this league's ID.
      // This is a single API call rather than N*5 HEAD requests — much faster.
      const prefix = leagueId + "_";
      const { data: storageFiles, error: listError } = await supabaseAdmin.storage
        .from('team-logos')
        .list('', { limit: 500, search: leagueId.substring(0, 8) });

      if (listError) {
        console.error("Error listing team-logos bucket:", listError);
        return res.json(teamLogos);
      }

      // Filter to only files that belong to this exact league ID
      const leagueFiles = (storageFiles || []).filter(f => f.name.startsWith(prefix));

      // (fallback for teams without a logo of their own is applied below)

      // Build a normalised-name → public-URL map from the storage listing.
      // File names look like: <leagueId>_<Team_Name_With_Underscores>.<ext>
      for (const file of leagueFiles) {
        const withoutLeaguePrefix = file.name.slice(prefix.length);
        // Strip extension
        const nameWithUnderscores = withoutLeaguePrefix.replace(/\.[^.]+$/, "");
        const teamName = nameWithUnderscores.replace(/_/g, " ");
        const { data: urlData } = supabaseAdmin.storage
          .from('team-logos')
          .getPublicUrl(file.name);
        teamLogos[teamName] = urlData.publicUrl;
      }

      // Fallback: teams in this competition that still have no logo borrow one for
      // the same club — first from other competitions in the same brand (newest
      // first), then from any competition. This competition's own logos always win.
      const haveKeys = new Set(Object.keys(teamLogos).map(logoNameKey));
      const wanted = new Set<string>();
      for (const g of scheduleRows || []) {
        if (g.hometeam) wanted.add(g.hometeam);
        if (g.awayteam) wanted.add(g.awayteam);
      }
      for (const t of (allTeamRows || [])) if (t.name) wanted.add(t.name);
      const missing = Array.from(wanted).filter((n) => !haveKeys.has(logoNameKey(n)));

      if (missing.length > 0) {
        const index = await getLogoIndex();
        const { data: thisComp } = await supabaseAdmin
          .from("competitions").select("competition_id").eq("league_id", leagueId).maybeSingle();
        const brandOrder: string[] = [];
        if (thisComp?.competition_id) {
          const { data: siblings } = await supabaseAdmin
            .from("competitions")
            .select("league_id, created_at")
            .eq("competition_id", thisComp.competition_id)
            .neq("league_id", leagueId)
            .order("created_at", { ascending: false });
          for (const c of siblings || []) brandOrder.push(c.league_id);
        }
        for (const name of missing) {
          const key = logoNameKey(name);
          const candidates = index.storage.get(key) || [];
          const pick =
            brandOrder.map((id) => candidates.find((c) => c.leagueId === id)).find(Boolean) ||
            candidates[0];
          if (pick) {
            teamLogos[name] = supabaseAdmin.storage.from("team-logos").getPublicUrl(pick.file).data.publicUrl;
          } else if (index.db.has(key)) {
            teamLogos[name] = index.db.get(key)!;
          }
        }
      }

      res.set('Cache-Control', 'public, max-age=300');
      res.json(teamLogos);
    } catch (error) {
      console.error("Error fetching team logos API:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.post("/api/league-logos/upload", upload.single('file'), async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const file = req.file;
      const { leagueId } = req.body;

      if (!file || !leagueId) {
        return res.status(400).json({ error: "Missing required fields: file and leagueId" });
      }

      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) {
        return res.status(403).json({ error: "Only league owners can upload logos" });
      }

      const fileExt = file.originalname.split('.').pop();
      const fileName = `${leagueId}_${Date.now()}.${fileExt}`;

      const { data, error } = await supabaseAdmin.storage
        .from('league-banners')
        .upload(`logos/${fileName}`, file.buffer, {
          upsert: true,
          contentType: file.mimetype,
        });

      if (error) {
        console.error("Logo storage upload error:", error);
        return res.status(500).json({ error: error.message });
      }

      const { data: { publicUrl } } = supabaseAdmin.storage
        .from('league-banners')
        .getPublicUrl(`logos/${fileName}`);

      const { error: updateError } = await supabaseAdmin
        .from('competitions')
        .update({ logo_url: publicUrl })
        .eq('league_id', leagueId);

      if (updateError) {
        console.error("Error updating league logo_url:", updateError);
        return res.status(500).json({ error: updateError.message });
      }

      res.json({ success: true, publicUrl });
    } catch (error) {
      console.error("Logo upload error:", error);
      res.status(500).json({ error: "Logo upload failed" });
    }
  });

  app.post("/api/league-banners/upload", upload.single('file'), async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      const file = req.file;
      const { leagueId, type } = req.body;
      const isLogo = type === 'logo';

      if (!file || !leagueId) {
        return res.status(400).json({ error: "Missing required fields: file and leagueId" });
      }

      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) {
        return res.status(403).json({ error: "Only league owners can upload assets" });
      }

      const fileExt = file.originalname.split('.').pop();
      const fileName = isLogo
        ? `logos/${leagueId}_${Date.now()}.${fileExt}`
        : `${leagueId}_${Date.now()}.${fileExt}`;

      const { error } = await supabaseAdmin.storage
        .from('league-banners')
        .upload(fileName, file.buffer, {
          upsert: true,
          contentType: file.mimetype,
        });

      if (error) {
        console.error("Asset storage upload error:", error);
        return res.status(500).json({ error: error.message });
      }

      const { data: { publicUrl } } = supabaseAdmin.storage
        .from('league-banners')
        .getPublicUrl(fileName);

      const updateField = isLogo ? { logo_url: publicUrl } : { banner_url: publicUrl };

      const { error: updateError } = await supabaseAdmin
        .from('competitions')
        .update(updateField)
        .eq('league_id', leagueId);

      if (updateError) {
        console.error("Error updating league asset:", updateError);
        return res.status(500).json({ error: updateError.message });
      }

      res.json({ success: true, publicUrl });
    } catch (error) {
      console.error("Asset upload error:", error);
      res.status(500).json({ error: "Upload failed" });
    }
  });

  app.get("/api/league/:leagueId/competitions", async (req: Request, res: Response) => {
    try {
      const { leagueId } = req.params;
      if (!leagueId) return res.status(400).json({ error: "leagueId is required" });

      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("league_id, competition_id, parent_league_id, age_group, stop, is_public, name, slug, season, gender, division")
        .eq("competition_id", leagueId)
        .order("season", { ascending: false });

      if (error) {
        console.error("league competitions error:", error);
        return res.status(500).json({ error: "Failed to fetch competitions" });
      }

      res.json(data || []);
    } catch (err: any) {
      console.error("Error fetching league competitions:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Headline platform numbers for the homepage hero ("7,700+ players").
  // Head-only counts plus one small team-name read, cached in memory for an
  // hour — the homepage is the most-visited page, so it must never turn into
  // a live query per visitor. Clubs are deduped by name because the same
  // club has one teams row per competition it plays in.
  let platformStatsCache: { at: number; body: Record<string, number> } | null = null;
  app.get("/api/public/platform-stats", async (_req: Request, res: Response) => {
    try {
      const ONE_HOUR = 60 * 60 * 1000;
      if (!platformStatsCache || Date.now() - platformStatsCache.at > ONE_HOUR) {
        const [players, games, competitions, teams] = await Promise.all([
          supabaseAdmin.from("players").select("*", { count: "exact", head: true }),
          supabaseAdmin.from("v_game_results").select("*", { count: "exact", head: true }).not("home_score", "is", null),
          supabaseAdmin.from("competitions").select("*", { count: "exact", head: true }).eq("is_public", true),
          supabaseAdmin.from("teams").select("name").limit(5000),
        ]);
        const firstError = players.error || games.error || competitions.error || teams.error;
        if (firstError) throw firstError;
        const clubs = new Set(
          (teams.data || []).map((t: any) => String(t.name || "").trim().toLowerCase()).filter(Boolean)
        );
        platformStatsCache = {
          at: Date.now(),
          body: {
            players: players.count ?? 0,
            games: games.count ?? 0,
            competitions: competitions.count ?? 0,
            teams: clubs.size,
          },
        };
      }
      res.setHeader("Cache-Control", "public, max-age=900");
      res.json(platformStatsCache.body);
    } catch (err: any) {
      console.error("platform-stats failed:", err?.message || err);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Every competition a club has played in (record, games, record thresholds),
  // matched on club identity rather than a per-competition team_id.
  app.get("/api/public/team-competitions", async (req: Request, res: Response) => {
    try {
      const team = String(req.query.team || "").trim();
      if (!team) return res.status(400).json({ error: "team is required" });
      const competition = String(req.query.competition || "").trim() || null;
      const competitions = await getTeamCompetitions(team, competition);
      res.set("Cache-Control", "public, max-age=60, stale-while-revalidate=600");
      res.json(competitions);
    } catch (err: any) {
      console.error("Error fetching team competitions:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/api/public/league-branding/:slug", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      if (!slug) return res.status(400).json({ error: "slug is required" });

      // No is_public filter — parent leagues like REBA SL may have
      // is_public=false yet still have a public-facing page. Branding data
      // (name, colors, logo) is low-sensitivity so we expose it regardless.
      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("league_id, name, slug, brand_primary_colour, banner_url, logo_url")
        .eq("slug", slug)
        .single();

      if (error || !data) {
        console.error("league-branding error:", JSON.stringify(error), "slug:", slug);
        return res.status(404).json({ error: "League not found" });
      }

      const responseData = {
        ...data,
        primary_color: data.brand_primary_colour,
      };

      res.json(responseData);
    } catch (err: any) {
      console.error("Error fetching public league branding:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/api/public/league-branding-by-id/:leagueId", async (req: Request, res: Response) => {
    try {
      const { leagueId } = req.params;
      if (!leagueId) return res.status(400).json({ error: "leagueId is required" });

      // No is_public filter — same reasoning as the slug variant above.
      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("league_id, name, slug, brand_primary_colour, banner_url, logo_url")
        .eq("league_id", leagueId)
        .single();

      if (error || !data) {
        console.error("league-branding-by-id error:", JSON.stringify(error), "leagueId:", leagueId);
        return res.status(404).json({ error: "League not found" });
      }

      const responseData = {
        ...data,
        primary_color: data.brand_primary_colour,
      };

      res.json(responseData);
    } catch (err: any) {
      console.error("Error fetching public league branding by id:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Returns child league rows for a given parent_league_id, bypassing
  // RLS via the service-role client. Public parent league pages need
  // this to roll up data from children that have been marked
  // is_public=false (the anon-key client filters those rows out under
  // the existing RLS policy on `leagues`). The endpoint itself is
  // public-read because it only exposes basic competition metadata
  // (id/name/slug/logo/age_group/stop) that's already implied by the
  // parent league page.
  app.get("/api/public/league-children/:parentId", async (req: Request, res: Response) => {
    try {
      const { parentId } = req.params;
      if (!parentId) return res.status(400).json({ error: "parentId is required" });

      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("league_id, name, slug, logo_url, age_group, stop, stop_name, gender, season")
        .eq("parent_league_id", parentId);

      if (error) {
        console.error("Error fetching league children:", error);
        return res.status(500).json({ error: "Failed to fetch league children" });
      }

      res.json({ children: data || [] });
    } catch (err: any) {
      console.error("Error fetching league children:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Service-role-backed read endpoint that lets parent league pages roll up
  // data from private (is_public=false) child leagues. The anon-key Supabase
  // client gets filtered by RLS on `teams`, `team_stats`, and `players`, so
  // a public REBA SL parent page would otherwise show empty standings /
  // player stats / team stats whenever its sub-competitions have been hidden
  // from search via is_public=false.
  //
  // Access control:
  //   - Restricted to a known allow-list of tables and a fixed per-table
  //     column projection (no caller-controlled `select`).
  //   - Each requested league_id is validated server-side to be either
  //     itself public, or a child of a public parent league. League IDs
  //     that don't satisfy that scope are dropped silently before the
  //     data fetch — preventing arbitrary-id enumeration of fully
  //     private leagues that have no public parent.
  // Explicit per-table column projections (no caller-controlled select).
  // The team_stats list mirrors the columns the league page actually
  // reads in fetchTeamStats — keep this in sync with
  // client/src/pages/pages/league/[slug].tsx if new aggregations are
  // added there.
  const TEAM_STATS_COLS = [
    "name",
    "league_id",
    "tot_sminutes",
    "tot_spoints",
    "tot_sfieldgoalsmade",
    "tot_sfieldgoalsattempted",
    "tot_sthreepointersmade",
    "tot_sthreepointersattempted",
    "tot_stwopointersmade",
    "tot_stwopointersattempted",
    "tot_sfreethrowsmade",
    "tot_sfreethrowsattempted",
    "tot_sreboundstotal",
    "tot_sreboundsoffensive",
    "tot_sreboundsdefensive",
    "tot_sassists",
    "tot_ssteals",
    "tot_sblocks",
    "tot_sturnovers",
    "tot_sfoulspersonal",
    "tot_splusminuspoints",
    "tot_spointsinthepaint",
    "tot_spointsfastbreak",
    "tot_spointssecondchance",
    "tot_spointsfromturnovers",
    "tot_timesscoreslevel",
    "tot_leadchanges",
    "tot_timeleading",
    "tot_biggestscoringrun",
    "off_rating",
    "def_rating",
    "net_rating",
    "pace",
    "ast_percent",
    "ast_to_ratio",
    "oreb_percent",
    "dreb_percent",
    "reb_percent",
    "tov_percent",
    "efg_percent",
    "ts_percent",
    "ft_rate",
    "three_point_rate",
    "pie",
    "opp_efg_percent",
    "opp_ft_rate",
    "opp_tov_percent",
    "opp_oreb_percent",
    "opp_3pm",
    "opp_fgm",
    "opp_fga",
    "opp_points",
    "opp_turnovers",
    "opp_possessions",
    "fga_percent_2pt",
    "fga_percent_3pt",
    "fga_percent_midrange",
    "pts_percent_2pt",
    "pts_percent_3pt",
    "pts_percent_midrange",
    "pts_percent_pitp",
    "pts_percent_fastbreak",
    "pts_percent_second_chance",
    "pts_percent_off_turnovers",
    "pts_percent_ft",
  ].join(", ");

  const ALLOWED_LEAGUE_DATA_COLUMNS: Record<string, string> = {
    teams: "team_id, name, league_id",
    team_stats: TEAM_STATS_COLS,
    players: "id, full_name, slug, league_id",
  };

  async function filterLeagueIdsForPublicScope(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const { data, error } = await supabaseAdmin
      .from("competitions")
      .select("league_id, is_public, parent_league_id")
      .in("league_id", ids);
    if (error || !data) {
      console.error("filterLeagueIdsForPublicScope: leagues lookup failed:", error?.message);
      return [];
    }
    const directlyAllowed = new Set<string>();
    const parentIdsToCheck = new Set<string>();
    const idToParent = new Map<string, string | null>();
    for (const row of data as Array<{ league_id: string; is_public: boolean | null; parent_league_id: string | null }>) {
      if (row.is_public) {
        directlyAllowed.add(row.league_id);
      } else if (row.parent_league_id) {
        parentIdsToCheck.add(row.parent_league_id);
        idToParent.set(row.league_id, row.parent_league_id);
      }
    }
    const publicParents = new Set<string>();
    if (parentIdsToCheck.size > 0) {
      const { data: parents, error: parentErr } = await supabaseAdmin
        .from("competitions")
        .select("league_id, is_public")
        .in("league_id", Array.from(parentIdsToCheck));
      if (parentErr) {
        console.error("filterLeagueIdsForPublicScope: parent lookup failed:", parentErr.message);
      } else if (parents) {
        for (const p of parents as Array<{ league_id: string; is_public: boolean | null }>) {
          if (p.is_public) publicParents.add(p.league_id);
        }
      }
    }
    const allowed = new Set<string>(directlyAllowed);
    for (const [childId, parentId] of idToParent.entries()) {
      if (parentId && publicParents.has(parentId)) allowed.add(childId);
    }
    return ids.filter((id) => allowed.has(id));
  }

  app.post("/api/public/team-logos", async (req: Request, res: Response) => {
    try {
      const { leagueIds } = req.body || {};
      if (!Array.isArray(leagueIds) || leagueIds.length === 0) {
        return res.json({ rows: [] });
      }
      const ids = leagueIds.filter((v: unknown): v is string => typeof v === "string" && v.length > 0);
      if (ids.length === 0) return res.json({ rows: [] });

      const { data, error } = await supabaseAdmin
        .from("team_logos")
        .select("team_name, logo_url, league_id")
        .in("league_id", ids);

      if (error) {
        return res.json({ rows: [] });
      }
      return res.json({ rows: data || [] });
    } catch {
      return res.json({ rows: [] });
    }
  });

  // Service-role-backed lookup of every competition a given team plays in.
  //
  // Coaches Hub needs this because the live parser writes each feed into its
  // own competition record, kept private (is_public=false) beneath a public
  // parent — see .agents/memory/bcb-live-feed-league-alias.md. RLS on
  // `competitions` and `teams` checks is_public directly (not the parent
  // chain), so an anon/authenticated client resolving a coach's competitions
  // never sees those feed children: the coach silently loses the competition
  // their team is actually playing in right now. Their stats are visible —
  // team_stats, player_stats and game_schedule all expose this league
  // already — it's only the competition and teams rows that are hidden.
  //
  // Scope: the same "public, or a child of a public parent" envelope as
  // /api/public/league-data, via filterLeagueIdsForPublicScope. Fully private
  // leagues with no public parent stay invisible, so this can't be used to
  // enumerate them by guessing team ids.
  app.get("/api/public/team-competitions/:teamId", async (req: Request, res: Response) => {
    try {
      const { teamId } = req.params;
      if (!teamId) return res.status(400).json({ error: "teamId is required" });

      const { data: homeTeam, error: teamError } = await supabaseAdmin
        .from("teams")
        .select("league_id, name")
        .eq("team_id", teamId)
        .maybeSingle();
      if (teamError) {
        console.error("team-competitions: team lookup failed:", teamError.message);
        return res.status(500).json({ error: "Failed to resolve team" });
      }
      if (!homeTeam?.name) return res.status(404).json({ error: "Team not found" });

      // A club fields the same team across several competitions at once (a league season plus a
      // cup), each with its own teams row and team_id, and often spelled differently ("Gloucester
      // City Kings", "... Senior Men", the odd typo). Match on club identity, not the exact name —
      // the coach's account is provisioned against only one of them.
      const core = clubSearchCore(homeTeam.name);
      const { data: siblingTeams, error: siblingError } = core.length >= 3
        ? await supabaseAdmin.from("teams").select("team_id, name, league_id").ilike("name", `%${core}%`).limit(2000)
        : { data: [], error: null };
      if (siblingError) {
        console.error("team-competitions: sibling lookup failed:", siblingError.message);
        return res.status(500).json({ error: "Failed to resolve competitions" });
      }
      // The same name in a women's competition is the other side of the club: a coach for the
      // women's "London Lions" must not be shown the men's competitions.
      const sides = await getLeagueSides();
      const leagueIds = clubLeagueIds((siblingTeams || []) as any[], homeTeam.name, homeTeam.league_id, sides);
      const allowedIds = await filterLeagueIdsForPublicScope(leagueIds);
      if (allowedIds.length === 0) {
        return res.json({ teamName: homeTeam.name, homeLeagueId: homeTeam.league_id, competitions: [], clubTeams: [] });
      }

      // The club's own team row in each of those competitions. Its box scores are filed under a
      // different team_id in every competition, so reading one season across league and cup needs
      // all of them.
      const allowed = new Set(allowedIds);
      const wantedSide = sides.name(homeTeam.name, homeTeam.league_id);
      const clubTeams = new Map<string, { league_id: string; team_id: string }>();
      if (allowed.has(homeTeam.league_id)) clubTeams.set(teamId, { league_id: homeTeam.league_id, team_id: teamId });
      for (const row of (siblingTeams || []) as Array<{ team_id: string | null; name: string | null; league_id: string | null }>) {
        if (!row.team_id || !row.name || !row.league_id || !allowed.has(row.league_id)) continue;
        if (isSameTeam(sides.name(row.name, row.league_id), wantedSide)) clubTeams.set(row.team_id, { league_id: row.league_id, team_id: row.team_id });
      }

      const { data: comps, error: compsError } = await supabaseAdmin
        .from("competitions")
        .select("*")
        .in("league_id", allowedIds);
      if (compsError) {
        console.error("team-competitions: competitions lookup failed:", compsError.message);
        return res.status(500).json({ error: "Failed to resolve competitions" });
      }

      res.json({
        teamName: homeTeam.name,
        homeLeagueId: homeTeam.league_id,
        competitions: comps || [],
        clubTeams: Array.from(clubTeams.values()),
      });
    } catch (err: any) {
      console.error("team-competitions: unexpected error:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Written analysis layered over the Coaches Hub reports. The reports
  // themselves are computed client-side and always render; this endpoint only
  // supplies the prose, and every failure path returns 200 with
  // { narrative: null } so a slow or unconfigured model degrades to the
  // numbers-only report rather than an error state.
  app.post("/api/reports/narrative", async (req: Request, res: Response) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { kind, facts, sectionKeys } = req.body || {};
      if (kind !== "match" && kind !== "scout" && kind !== "compare") {
        return res.status(400).json({ error: "kind must be 'match', 'scout' or 'compare'" });
      }
      if (!facts || typeof facts !== "object") {
        return res.status(400).json({ error: "facts object is required" });
      }
      const keys = Array.isArray(sectionKeys)
        ? sectionKeys.filter((k: unknown): k is string => typeof k === "string").slice(0, 12)
        : [];

      // Bound the payload: these are pre-computed facts, so anything large is
      // a caller bug rather than a legitimate request.
      const serialized = JSON.stringify(facts);
      if (serialized.length > 20000) {
        return res.status(400).json({ error: "facts payload too large" });
      }

      // Checked after validation so a malformed request still gets a 400 —
      // otherwise every caller bug looks like a missing API key.
      if (!narrativeAvailable()) {
        return res.json({ narrative: null, reason: "not_configured" });
      }

      const narrative = await generateReportNarrative({ kind, facts, sectionKeys: keys });
      return res.json({ narrative });
    } catch (err: any) {
      console.error("[report-narrative] failed:", err?.message);
      return res.json({ narrative: null, reason: "error" });
    }
  });

  app.post("/api/public/league-data", async (req: Request, res: Response) => {
    try {
      const { table, leagueIds, parentLeagueId } = req.body || {};
      if (typeof table !== "string" || !(table in ALLOWED_LEAGUE_DATA_COLUMNS)) {
        return res.status(400).json({ error: "Invalid or unsupported table" });
      }
      if (!Array.isArray(leagueIds) || leagueIds.length === 0) {
        return res.status(400).json({ error: "leagueIds must be a non-empty array" });
      }
      const ids = leagueIds.filter((v: unknown): v is string => typeof v === "string" && v.length > 0);
      if (ids.length === 0) {
        return res.status(400).json({ error: "leagueIds must contain at least one valid id" });
      }

      let allowedIds: string[];
      if (parentLeagueId && typeof parentLeagueId === "string") {
        // Caller supplies a parent league context — validate each id is a genuine
        // child of that parent OR is the parent itself. This bypasses the
        // is_public gate for parent leagues that have is_public=false (e.g. REBA SL).
        const { data: childRows } = await supabaseAdmin
          .from("competitions")
          .select("league_id")
          .in("league_id", ids)
          .eq("parent_league_id", parentLeagueId);
        const validatedIds = new Set((childRows || []).map((r: any) => r.league_id));
        // Allow the parent itself in case its own league_id is in the list.
        const { data: parentRow } = await supabaseAdmin
          .from("competitions")
          .select("league_id")
          .eq("league_id", parentLeagueId)
          .single();
        if (parentRow) validatedIds.add(parentLeagueId);
        allowedIds = ids.filter((id) => validatedIds.has(id));
      } else {
        allowedIds = await filterLeagueIdsForPublicScope(ids);
      }

      if (allowedIds.length === 0) {
        return res.json({ rows: [] });
      }

      const cols = ALLOWED_LEAGUE_DATA_COLUMNS[table];
      const { data, error } = await supabaseAdmin
        .from(table)
        .select(cols)
        .in("league_id", allowedIds);

      if (error) {
        console.error(`Error fetching league-data for ${table}:`, error);
        return res.status(500).json({ error: "Failed to fetch league data" });
      }

      res.json({ rows: data || [] });
    } catch (err: any) {
      console.error("Error in /api/public/league-data:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Paginated player_stats fetch via service role — bypasses RLS so that
  // private child leagues (e.g. REBA SL age groups) are included.
  // Body: { leagueIds: string[], page: number, pageSize: number, parentLeagueId?: string }
  // If parentLeagueId is supplied we validate each id has that parent in the DB,
  // which allows parent leagues that are themselves is_public=false (REBA SL).
  // Response: { rows: any[] }
  app.post("/api/public/player-stats", async (req: Request, res: Response) => {
    try {
      const { leagueIds, page = 0, pageSize = 500, parentLeagueId } = req.body as {
        leagueIds?: string[];
        page?: number;
        pageSize?: number;
        parentLeagueId?: string;
      };
      if (!Array.isArray(leagueIds) || leagueIds.length === 0) {
        return res.status(400).json({ error: "leagueIds must be a non-empty array" });
      }
      const safePage = Math.max(0, Math.floor(Number(page) || 0));
      const safePageSize = Math.min(1000, Math.max(1, Math.floor(Number(pageSize) || 500)));

      let allowedIds: string[];
      if (parentLeagueId && typeof parentLeagueId === "string") {
        // Caller says all ids are children of parentLeagueId — validate in DB.
        // This handles parent leagues that have is_public=false (e.g. REBA SL):
        // the children are allowed as long as they genuinely belong to this parent.
        const { data: childRows } = await supabaseAdmin
          .from("competitions")
          .select("league_id")
          .in("league_id", leagueIds)
          .eq("parent_league_id", parentLeagueId);
        const validatedChildIds = new Set((childRows || []).map((r: any) => r.league_id));
        // Also allow the parent itself if it's in the list.
        const { data: parentRow } = await supabaseAdmin
          .from("competitions")
          .select("league_id")
          .eq("league_id", parentLeagueId)
          .single();
        if (parentRow) validatedChildIds.add(parentLeagueId);
        allowedIds = leagueIds.filter((id) => validatedChildIds.has(id));
      } else {
        allowedIds = await filterLeagueIdsForPublicScope(leagueIds);
      }

      if (allowedIds.length === 0) {
        return res.json({ rows: [] });
      }

      const from = safePage * safePageSize;
      const to = from + safePageSize - 1;

      const { data, error } = await supabaseAdmin
        .from("player_stats")
        .select("*")
        .in("league_id", allowedIds)
        .order("player_id", { ascending: true, nullsFirst: false })
        .range(from, to);

      if (error) {
        console.error("Error in /api/public/player-stats:", error.message);
        return res.status(500).json({ error: "Failed to fetch player stats" });
      }

      res.json({ rows: data || [] });
    } catch (err: any) {
      console.error("Error in /api/public/player-stats:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // Fixed-shape performance feed for Swish Social. This uses the service-role
  // client only after every requested competition has been validated as public
  // or as a direct child of a public competition.
  const SOCIAL_PERFORMANCE_COLUMNS = [
    "id",
    "league_id",
    "player_id",
    "numeric_id",
    "game_key",
    "firstname",
    "familyname",
    "team_name",
    "sminutes",
    "spoints",
    "sreboundstotal",
    "sassists",
    "ssteals",
    "sblocks",
    "sfieldgoalsmade",
    "sfieldgoalsattempted",
    "sthreepointersmade",
    "sthreepointersattempted",
    "sfreethrowsmade",
    "sfreethrowsattempted",
    "sturnovers",
    "splusminuspoints",
    "players:player_id(id, full_name, photo_path)",
  ].join(", ");

  app.post("/api/public/social-performances", async (req: Request, res: Response) => {
    try {
      const { leagueIds, offset = 0, limit = 50, createdAfter } = req.body as {
        leagueIds?: string[];
        offset?: number;
        limit?: number;
        createdAfter?: string;
      };
      if (!Array.isArray(leagueIds) || leagueIds.length === 0) {
        return res.status(400).json({ error: "leagueIds must be a non-empty array" });
      }

      const requestedIds = Array.from(
        new Set(leagueIds.filter((value): value is string => typeof value === "string" && value.length > 0)),
      ).slice(0, 200);
      const allowedIds = await filterLeagueIdsForPublicScope(requestedIds);
      if (allowedIds.length === 0) {
        return res.json({ rows: [], teamStats: [] });
      }

      const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 50)));
      let statsQuery = supabaseAdmin
        .from("player_stats")
        .select(SOCIAL_PERFORMANCE_COLUMNS)
        .in("league_id", allowedIds)
        .gt("spoints", 0)
        .order("spoints", { ascending: false });

      if (createdAfter) {
        const timestamp = Date.parse(createdAfter);
        if (!Number.isFinite(timestamp)) {
          return res.status(400).json({ error: "createdAfter must be a valid timestamp" });
        }
        statsQuery = statsQuery.gte("created_at", new Date(timestamp).toISOString());
      }

      const { data: rows, error: statsError } = await statsQuery.range(
        safeOffset,
        safeOffset + safeLimit - 1,
      );
      if (statsError) {
        console.error("Error fetching Social performances:", statsError.message);
        return res.status(500).json({ error: "Failed to fetch performances" });
      }

      const numericIds = Array.from(
        new Set((rows || []).map((row: any) => row.numeric_id).filter(Boolean)),
      );
      const gameKeys = Array.from(
        new Set((rows || []).map((row: any) => row.game_key).filter(Boolean)),
      );
      const teamQueries: PromiseLike<{ data: any[] | null; error: any }>[] = [];
      const teamStatsProjection = "numeric_id, game_key, name, tot_spoints, league_id";

      if (numericIds.length > 0) {
        teamQueries.push(
          supabaseAdmin
            .from("team_stats")
            .select(teamStatsProjection)
            .in("league_id", allowedIds)
            .in("numeric_id", numericIds),
        );
      }
      if (gameKeys.length > 0) {
        teamQueries.push(
          supabaseAdmin
            .from("team_stats")
            .select(teamStatsProjection)
            .in("league_id", allowedIds)
            .in("game_key", gameKeys),
        );
      }

      const teamResults = await Promise.all(teamQueries);
      const teamStatsByKey = new Map<string, any>();
      for (const result of teamResults) {
        if (result.error) {
          console.error("Error fetching Social team scores:", result.error.message);
          return res.status(500).json({ error: "Failed to fetch performance scores" });
        }
        for (const row of result.data || []) {
          const key = `${row.league_id}:${row.numeric_id || ""}:${row.game_key || ""}:${row.name || ""}`;
          teamStatsByKey.set(key, row);
        }
      }

      return res.json({
        rows: rows || [],
        teamStats: Array.from(teamStatsByKey.values()),
      });
    } catch (err: any) {
      console.error("Error in /api/public/social-performances:", err.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Batch league info lookup using service role — bypasses RLS so private
  // child leagues (e.g. REBA SL age groups) resolve names/parents correctly.
  // Body: { ids: string[] }
  // Response: { [leagueId]: { name, parent_league_id, age_group, stop } }
  app.post("/api/public/league-info", async (req: Request, res: Response) => {
    try {
      const { ids } = req.body as { ids?: string[] };
      if (!Array.isArray(ids) || ids.length === 0) {
        return res.json({});
      }
      const unique = Array.from(new Set(ids)).slice(0, 100);
      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("league_id, name, slug, parent_league_id, age_group, stop, stop_name")
        .in("league_id", unique);
      if (error) {
        console.error("Error in /api/public/league-info:", error.message);
        return res.status(500).json({ error: "Internal server error" });
      }
      const result: Record<string, { name: string; slug: string | null; parent_league_id: string | null; age_group: string | null; stop: number | null; stop_name?: string | null }> = {};
      for (const row of data || []) {
        result[row.league_id] = {
          name: row.name,
          slug: row.slug || null,
          parent_league_id: row.parent_league_id || null,
          age_group: row.age_group || null,
          stop: row.stop ?? null,
          stop_name: row.stop_name ?? null,
        };
      }
      res.json(result);
    } catch (err: any) {
      console.error("Error in /api/public/league-info:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/api/public/league-logo/:leagueId", async (req: Request, res: Response) => {
    try {
      const { leagueId } = req.params;
      if (!leagueId) return res.status(400).json({ error: "leagueId is required" });

      // No is_public filter — private child leagues must still resolve branding
      // via their public parent so that player profiles display the right colour.
      const { data, error } = await supabaseAdmin
        .from("competitions")
        .select("logo_url, parent_league_id, brand_primary_colour, is_public")
        .eq("league_id", leagueId)
        .single();

      if (error || !data) {
        return res.status(404).json({ error: "League not found" });
      }

      // If this league has its own logo, return it (plus its colour).
      if (data.logo_url) {
        return res.json({
          logo_url: data.logo_url,
          brand_primary_colour: data.brand_primary_colour || null,
        });
      }

      // No logo — try the parent league (private children inherit parent branding).
      if (data.parent_league_id) {
        const { data: parentData } = await supabaseAdmin
          .from("competitions")
          .select("logo_url, brand_primary_colour")
          .eq("league_id", data.parent_league_id)
          .single();

        return res.json({
          logo_url: parentData?.logo_url || null,
          brand_primary_colour:
            data.brand_primary_colour || parentData?.brand_primary_colour || null,
        });
      }

      res.json({ logo_url: null, brand_primary_colour: data.brand_primary_colour || null });
    } catch (err: any) {
      console.error("Error fetching public league logo:", err.message);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // ---- Player on/off impact (disk-cached + retried) ----
  // The Supabase `player_on_off` view is expensive to compute on a cold
  // plan cache and frequently exceeds the 30s statement timeout when the
  // browser hits it directly. This endpoint proxies the query through the
  // server, caches successful responses both in memory AND on disk (so
  // results survive workflow restarts and HMR), and retries on transient
  // timeout errors (Postgres SQLSTATE 57014). When all retries fail we
  // serve any previously-saved snapshot rather than 503-ing — the on/off
  // numbers don't change minute-to-minute, so an hours-old cache is still
  // far more useful than an empty card.
  type OnOffRow = Record<string, any>;
  type OnOffEntry = { at: number; rows: OnOffRow[] };
  const PLAYER_ON_OFF_TTL_MS = 60 * 60 * 1000;
  const PLAYER_ON_OFF_DISK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const byIdCache = new Map<string, OnOffEntry>();
  const byNamesCache = new Map<string, OnOffEntry>();
  const ON_OFF_CACHE_DIR = path.join(process.cwd(), '.cache', 'player_on_off');
  try { fs.mkdirSync(ON_OFF_CACHE_DIR, { recursive: true }); } catch {}

  function diskPathFor(playerId: string) {
    return path.join(ON_OFF_CACHE_DIR, `${playerId}.json`);
  }
  function readDiskCache(playerId: string): OnOffEntry | null {
    try {
      const fp = diskPathFor(playerId);
      if (!fs.existsSync(fp)) return null;
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!parsed || !Array.isArray(parsed.rows)) return null;
      return { at: Number(parsed.at) || 0, rows: parsed.rows as OnOffRow[] };
    } catch (err) {
      console.warn('player_on_off disk read failed for', playerId, (err as Error)?.message);
      return null;
    }
  }
  function writeDiskCache(playerId: string, entry: OnOffEntry) {
    try {
      fs.writeFileSync(diskPathFor(playerId), JSON.stringify(entry));
    } catch (err) {
      console.warn('player_on_off disk write failed for', playerId, (err as Error)?.message);
    }
  }

  async function fetchByIdOnce(playerId: string): Promise<OnOffRow[]> {
    const { data, error } = await supabaseAdmin
      .from('player_on_off')
      .select('*')
      .eq('player_id', playerId);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return (data || []) as OnOffRow[];
  }

  async function fetchByNamesOnce(names: string[]): Promise<OnOffRow[]> {
    if (names.length === 0) return [];
    const { data, error } = await supabaseAdmin
      .from('player_on_off')
      .select('*')
      .in('player_name', names);
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return (data || []) as OnOffRow[];
  }

  async function withTimeoutRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: any = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return await fn();
      } catch (err: any) {
        lastErr = err;
        if (err?.code !== '57014') break;
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    throw lastErr;
  }

  function dedupeRows(rows: OnOffRow[]): OnOffRow[] {
    const seen = new Set<string>();
    const out: OnOffRow[] = [];
    for (const r of rows) {
      const key = `${r.player_id || ''}::${r.game_key || ''}::${r.player_name || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  }

  function evictOldest(map: Map<string, OnOffEntry>, max: number) {
    if (map.size <= max) return;
    const oldestKey = map.keys().next().value;
    if (oldestKey) map.delete(oldestKey);
  }

  app.get('/api/player-on-off/:playerId', async (req: Request, res: Response) => {
    const playerId = req.params.playerId;
    if (!/^[0-9a-f-]{36}$/i.test(playerId)) {
      return res.status(400).json({ error: 'Invalid playerId' });
    }
    const now = Date.now();

    const namesParam = req.query.names;
    let names: string[] = [];
    if (typeof namesParam === 'string' && namesParam.length > 0) {
      names = namesParam
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 100);
      names = Array.from(new Set(names)).slice(0, 10);
    }
    const namesKey = names.length
      ? names.map((n) => n.toLowerCase()).sort().join('|')
      : '';

    let idCached = byIdCache.get(playerId);
    if (!idCached) {
      const fromDisk = readDiskCache(playerId);
      if (fromDisk) {
        byIdCache.set(playerId, fromDisk);
        idCached = fromDisk;
      }
    }
    const namesCached = namesKey ? byNamesCache.get(namesKey) : undefined;

    const idFresh = idCached && now - idCached.at < PLAYER_ON_OFF_TTL_MS;
    const namesFresh = !namesKey || (namesCached && now - namesCached.at < PLAYER_ON_OFF_TTL_MS);

    if (idFresh && namesFresh) {
      const merged = dedupeRows([
        ...(idCached?.rows || []),
        ...(namesCached?.rows || []),
      ]);
      return res.json({ rows: merged, cached: true });
    }

    type BranchResult =
      | { ok: true; rows: OnOffRow[]; fromCache: boolean }
      | { ok: false; err: any };

    const idPromise: Promise<BranchResult> = idFresh
      ? Promise.resolve({ ok: true, rows: idCached!.rows, fromCache: true })
      : withTimeoutRetry(() => fetchByIdOnce(playerId)).then(
          (rows): BranchResult => ({ ok: true, rows, fromCache: false }),
          (err): BranchResult => ({ ok: false, err })
        );

    const namesPromise: Promise<BranchResult> = namesFresh
      ? Promise.resolve({ ok: true, rows: namesCached?.rows || [], fromCache: true })
      : withTimeoutRetry(() => fetchByNamesOnce(names)).then(
          (rows): BranchResult => ({ ok: true, rows, fromCache: false }),
          (err): BranchResult => ({ ok: false, err })
        );

    const [idResult, namesResult] = await Promise.all([idPromise, namesPromise]);

    if (idResult.ok && !idResult.fromCache) {
      const entry = { at: now, rows: idResult.rows };
      byIdCache.set(playerId, entry);
      writeDiskCache(playerId, entry);
      evictOldest(byIdCache, 500);
    }
    if (namesResult.ok && !namesResult.fromCache && namesKey) {
      byNamesCache.set(namesKey, { at: now, rows: namesResult.rows });
      evictOldest(byNamesCache, 1000);
    }

    // Track cache *existence* (within disk TTL) separately from row
    // count: a successful cached snapshot of "no rows" is a valid
    // fallback and means the branch is NOT lost on a later live
    // failure. Without this distinction we'd misreport unavailable
    // for players who genuinely have no on/off rows.
    const idCacheUsable = !!(idCached && now - idCached.at < PLAYER_ON_OFF_DISK_TTL_MS);
    const namesCacheUsable = !!(namesCached && now - namesCached.at < PLAYER_ON_OFF_DISK_TTL_MS);

    const idRows = idResult.ok
      ? idResult.rows
      : (idCacheUsable ? idCached!.rows : []);
    const nameRows = namesResult.ok
      ? namesResult.rows
      : (namesCacheUsable ? namesCached!.rows : []);
    const merged = dedupeRows([...idRows, ...nameRows]);

    // A branch is "lost" when its live fetch failed AND no within-TTL
    // cache snapshot exists at all. An empty-but-fresh cache is a
    // valid snapshot and preserves the genuine "no data" path. The
    // names branch only counts when the caller actually supplied
    // names — without them, that branch cannot contribute or fail.
    const idLost = !idResult.ok && !idCacheUsable;
    const namesLost = namesKey !== '' && !namesResult.ok && !namesCacheUsable;

    if (merged.length === 0 && (idLost || namesLost)) {
      const errCode =
        (!idResult.ok ? idResult.err?.code : undefined) ??
        (!namesResult.ok ? namesResult.err?.code : undefined);
      console.error('player_on_off endpoint unavailable for', playerId, errCode);
      return res.json({ rows: [], unavailable: true, code: errCode });
    }

    const partial = !idResult.ok || (namesKey !== '' && !namesResult.ok);
    const stale =
      (!idResult.ok && idRows.length > 0) ||
      (namesKey !== '' && !namesResult.ok && nameRows.length > 0);
    res.json({
      rows: merged,
      cached: stale,
      ...(partial ? { partial: true } : {}),
      ...(stale ? { stale: true } : {}),
    });
  });

  // ---- Player Merge Routes ----

  // Helper: fetch all league IDs in scope (the league itself + its direct children)
  async function getScopedLeagueIds(leagueId: string): Promise<string[]> {
    const { data } = await supabaseAdmin
      .from('competitions')
      .select('league_id')
      .eq('parent_league_id', leagueId);
    const childIds = (data || []).map((r: any) => r.league_id);
    return [leagueId, ...childIds];
  }

  // List all players for a league + its children (for manual search)
  app.get("/api/leagues/:leagueId/players", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { leagueId } = req.params;
      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) return res.status(403).json({ error: "Only league owners can access this" });

      const allIds = await getScopedLeagueIds(leagueId);

      const { data, error } = await supabaseAdmin
        .from('players')
        .select('id, full_name, slug, league_id')
        .in('league_id', allIds)
        .order('full_name');

      if (error) return res.status(500).json({ error: error.message });
      res.json({ players: data || [] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Correct the canonical player name used throughout league-facing displays.
  // Source names on player_stats remain untouched so imported data is auditable.
  app.patch("/api/leagues/:leagueId/players/:playerId/name", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { leagueId, playerId } = req.params;
      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) return res.status(403).json({ error: "Only league owners can edit player names" });

      const fullName = String(req.body?.fullName || "").replace(/\s+/g, " ").trim();
      if (!fullName || fullName.length > 120) {
        return res.status(400).json({ error: "Enter a player name between 1 and 120 characters" });
      }
      if (/[\u0000-\u001F\u007F]/.test(fullName)) {
        return res.status(400).json({ error: "Player name contains invalid characters" });
      }

      const nameParts = fullName.split(" ").filter(Boolean);
      if (nameParts.length < 2 || nameParts[nameParts.length - 1].replace(/[.'’-]/g, "").length < 2) {
        return res.status(400).json({
          error: "Enter a first name or initial followed by a surname, for example J. Smith",
        });
      }

      const allIds = await getScopedLeagueIds(leagueId);
      const { data: player, error: playerError } = await supabaseAdmin
        .from("players")
        .select("id, league_id, full_name, aliases")
        .eq("id", playerId)
        .maybeSingle();

      if (playerError) return res.status(500).json({ error: playerError.message });
      if (!player || !allIds.includes(player.league_id)) {
        return res.status(404).json({ error: "Player not found in this league" });
      }

      const formattedName = formatCanonicalPlayerName(fullName);

      const { data: updated, error: updateError } = await supabaseAdmin
        .from("players")
        .update({ full_name: formattedName, aliases: withAliases(player.aliases, formattedName, player.full_name) })
        .eq("id", playerId)
        .select("id, full_name, slug, league_id")
        .single();

      if (updateError) return res.status(500).json({ error: updateError.message });
      res.json({ player: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Detect duplicate player pairs for a league + its children
  app.get("/api/leagues/:leagueId/duplicate-players", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { leagueId } = req.params;
      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) return res.status(403).json({ error: "Only league owners can access this" });

      const allIds = await getScopedLeagueIds(leagueId);

      // Fetch all players across the league and its children
      const PAGE = 1000;
      const players: any[] = [];
      let offset = 0;
      while (true) {
        const { data, error } = await supabaseAdmin
          .from('players')
          // team_id and shirtNumber are corroborating signals, not filters:
          // two records on the same squad with different numbers are very
          // likely different people, so detectDuplicates demotes that pair.
          .select('id, full_name, league_id, slug, team_id, "shirtNumber"')
          .in('league_id', allIds)
          .range(offset, offset + PAGE - 1);
        if (error) return res.status(500).json({ error: error.message });
        if (!data || data.length === 0) break;
        players.push(...data);
        if (data.length < PAGE) break;
        offset += PAGE;
      }

      if (players.length === 0) return res.json({ pairs: [] });

      // Fetch stats counts
      const statsCounts = new Map<string, number>();
      const CHUNK = 200;
      for (let i = 0; i < players.length; i += CHUNK) {
        const chunk = players.slice(i, i + CHUNK).map((p: any) => p.id);
        const { data, error: statsError } = await supabaseAdmin
          .from('player_stats')
          .select('player_id')
          .in('player_id', chunk);
        if (statsError) {
          console.error('Error fetching stats counts for duplicate detection:', statsError.message);
        }
        for (const row of data || []) {
          statsCounts.set(row.player_id, (statsCounts.get(row.player_id) || 0) + 1);
        }
      }

      const pairs = detectDuplicates(players, statsCounts);
      res.json({ pairs });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Merge a duplicate player into the canonical player
  app.post("/api/leagues/:leagueId/merge-players", async (req, res) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });

      const { leagueId } = req.params;
      const isOwner = await verifyLeagueOwnership(userId, leagueId);
      if (!isOwner) return res.status(403).json({ error: "Only league owners can merge players" });

      const { canonicalId, duplicateId } = req.body;
      if (!canonicalId || !duplicateId) {
        return res.status(400).json({ error: "canonicalId and duplicateId are required" });
      }
      if (canonicalId === duplicateId) {
        return res.status(400).json({ error: "canonicalId and duplicateId must be different" });
      }

      // Fetch both player records
      const { data: playerCheck, error: checkError } = await supabaseAdmin
        .from('players')
        .select('id, league_id, full_name, aliases')
        .in('id', [canonicalId, duplicateId]);

      if (checkError) return res.status(500).json({ error: checkError.message });
      if (!playerCheck || playerCheck.length !== 2) {
        return res.status(404).json({ error: "One or both players not found" });
      }

      const canonical = playerCheck.find((p: any) => p.id === canonicalId);
      const duplicate = playerCheck.find((p: any) => p.id === duplicateId);

      if (!canonical || !duplicate) {
        return res.status(404).json({ error: "One or both players not found" });
      }

      // Both players must belong to the league or one of its children
      const allIds = await getScopedLeagueIds(leagueId);
      const allIdSet = new Set(allIds);
      if (!allIdSet.has(canonical.league_id) || !allIdSet.has(duplicate.league_id)) {
        return res.status(403).json({ error: "Players must belong to this league or one of its sub-leagues" });
      }

      console.log(`[merge-players] calling merge_players_bulk: duplicate=${duplicateId} → canonical=${canonicalId}`);

      const { data: rpcResult, error: rpcError } = await supabaseAdmin.rpc('merge_players_bulk', {
        p_pairs: [{ keep_id: canonicalId, remove_id: duplicateId }],
      });

      if (rpcError) {
        console.error('[merge-players] RPC failed:', rpcError.message, rpcError);
        return res.status(500).json({ error: `Merge failed: ${rpcError.message}` });
      }

      const result = rpcResult as { processed?: number; skipped?: number; errors?: string[] } | null;
      const mergeErrors = result?.errors ?? [];
      if (mergeErrors.length > 0) {
        console.error('[merge-players] RPC returned errors:', mergeErrors);
        return res.status(500).json({ error: mergeErrors.join('; ') });
      }

      console.log(`[merge-players] RPC complete — processed=${result?.processed ?? 0}, skipped=${result?.skipped ?? 0}`);

      if ((result?.processed ?? 0) > 0) {
        const { error: aliasError } = await supabaseAdmin
          .from('players')
          .update({ aliases: withAliases(canonical.aliases, canonical.full_name || '', duplicate.full_name, ...(duplicate.aliases || [])) })
          .eq('id', canonicalId);
        if (aliasError) console.error('[merge-players] could not record alias:', aliasError.message);
      }

      res.json({
        success: true,
        canonicalName: canonical.full_name || '',
        duplicateName: duplicate.full_name || '',
        processed: result?.processed ?? 0,
        skipped: result?.skipped ?? 0,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Player Identities API ────────────────────────────────────────────────
  // Links multiple players.id rows to a single canonical real-world person.
  // Tables required (run supabase/migrations/20260625_player_identities.sql):
  //   player_identities       (id, canonical_name, photo_path, photo_path_bg_removed, …)
  //   player_identity_members (id, identity_id, player_id UNIQUE, …)
  //
  // These endpoints are admin-only (authentication required).

  // GET /api/player-identities?name=<search>
  // Returns all identities, optionally filtered by canonical_name ilike.
  // Requires admin role.
  app.get('/api/player-identities', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const name = (req.query.name as string | undefined) || '';
      let q = supabaseAdmin
        .from('player_identities')
        .select('id, canonical_name, photo_path, photo_path_bg_removed, created_at')
        .order('canonical_name');
      if (name.trim()) q = q.ilike('canonical_name', `%${name.trim()}%`);
      const { data, error } = await q;
      if (error) {
        if ((error as any).code === '42P01') {
          return res.status(503).json({ error: 'player_identities table not yet created. Run the migration first.', migration: true });
        }
        return res.status(500).json({ error: error.message });
      }
      res.json({ identities: data || [] });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // GET /api/player-identities/:identityId/members
  // Returns all player_id rows linked to an identity. Requires admin role.
  app.get('/api/player-identities/:identityId/members', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { identityId } = req.params;
      const { data, error } = await supabaseAdmin
        .from('player_identity_members')
        .select('id, player_id, created_at')
        .eq('identity_id', identityId)
        .order('created_at');
      if (error) return res.status(500).json({ error: error.message });

      const playerIds = (data || []).map((r: any) => r.player_id);
      if (playerIds.length === 0) return res.json({ members: [] });

      const { data: players, error: pErr } = await supabaseAdmin
        .from('players')
        .select('id, full_name, team_name, league_id, slug')
        .in('id', playerIds);
      if (pErr) return res.status(500).json({ error: pErr.message });

      const playerMap = new Map((players || []).map((p: any) => [p.id, p]));
      const members = (data || []).map((r: any) => ({
        memberId: r.id,
        playerId: r.player_id,
        player: playerMap.get(r.player_id) || null,
      }));
      res.json({ members });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // A verified player's claim covers all of their players rows (one per
  // competition) — the same "one person, many rows" grouping as an identity.
  // Only approved claims count, so a pending claim can't merge stats.
  async function claimIdentityForPlayer(playerId: string) {
    const { data: link } = await supabaseAdmin
      .from('player_claim_rows')
      .select('claim_id')
      .eq('player_id', playerId)
      .maybeSingle();
    if (!link?.claim_id) return null;
    const { data: claim } = await supabaseAdmin
      .from('player_claims')
      .select('id, status, player_id')
      .eq('id', link.claim_id)
      .maybeSingle();
    if (!claim || claim.status !== 'approved') return null;
    const [{ data: rows }, { data: primary }] = await Promise.all([
      supabaseAdmin.from('player_claim_rows').select('player_id').eq('claim_id', claim.id),
      supabaseAdmin.from('players').select('full_name, photo_path, photo_path_bg_removed').eq('id', claim.player_id).maybeSingle(),
    ]);
    return {
      id: `claim:${claim.id}`,
      canonical_name: primary?.full_name ?? null,
      photo_path: primary?.photo_path ?? null,
      photo_path_bg_removed: primary?.photo_path_bg_removed ?? null,
      playerIds: (rows || []).map((r: any) => r.player_id),
    };
  }

  // GET /api/player-identities/for-player/:playerId
  // Returns the identity group for a player (if any), including all sibling player_ids.
  // Falls back to the player's approved claim when there's no identity group.
  app.get('/api/player-identities/for-player/:playerId', async (req: Request, res: Response) => {
    try {
      const { playerId } = req.params;
      const { data: membership, error: mErr } = await supabaseAdmin
        .from('player_identity_members')
        .select('identity_id')
        .eq('player_id', playerId)
        .maybeSingle();
      if (mErr) {
        if ((mErr as any).code === '42P01' || (mErr as any).code === 'PGRST205') {
          return res.json({ identity: await claimIdentityForPlayer(playerId) });
        }
        return res.status(500).json({ error: mErr.message });
      }
      if (!membership) return res.json({ identity: await claimIdentityForPlayer(playerId) });

      const identityId = membership.identity_id;
      const [idRes, membersRes] = await Promise.all([
        supabaseAdmin
          .from('player_identities')
          .select('id, canonical_name, photo_path, photo_path_bg_removed')
          .eq('id', identityId)
          .single(),
        supabaseAdmin
          .from('player_identity_members')
          .select('player_id')
          .eq('identity_id', identityId),
      ]);
      if (idRes.error) return res.status(500).json({ error: idRes.error.message });
      const playerIds = (membersRes.data || []).map((r: any) => r.player_id);
      res.json({ identity: { ...idRes.data, playerIds } });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/player-identities
  // Creates a new identity group from an array of playerIds. Requires admin role.
  // Body: { canonicalName: string, playerIds: string[] }
  app.post('/api/player-identities', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { canonicalName, playerIds } = req.body as { canonicalName?: string; playerIds?: string[] };
      if (!canonicalName || !playerIds || playerIds.length < 2) {
        return res.status(400).json({ error: 'canonicalName and at least two playerIds are required' });
      }

      // Check if any of these players are already in a different identity group
      const { data: existing } = await supabaseAdmin
        .from('player_identity_members')
        .select('player_id, identity_id')
        .in('player_id', playerIds);
      if (existing && existing.length > 0) {
        const alreadyLinked = (existing as any[]).map((r) => r.player_id);
        return res.status(409).json({
          error: 'Some players are already in an identity group. Unlink them first.',
          alreadyLinked,
        });
      }

      // Fetch best available photo from any of the player records
      const { data: playerRows } = await supabaseAdmin
        .from('players')
        .select('id, photo_path, photo_path_bg_removed')
        .in('id', playerIds);
      const withPhoto = (playerRows || []).find((p: any) => p.photo_path_bg_removed || p.photo_path);
      const canonicalPhoto = withPhoto?.photo_path || null;
      const canonicalPhotoBg = withPhoto?.photo_path_bg_removed || null;

      // Create identity record
      const { data: identity, error: idErr } = await supabaseAdmin
        .from('player_identities')
        .insert({ canonical_name: canonicalName, photo_path: canonicalPhoto, photo_path_bg_removed: canonicalPhotoBg })
        .select('id')
        .single();
      if (idErr) {
        if ((idErr as any).code === '42P01') {
          return res.status(503).json({ error: 'player_identities table not yet created. Run the migration first.', migration: true });
        }
        return res.status(500).json({ error: idErr.message });
      }

      // Insert members
      const memberRows = playerIds.map((pid: string) => ({ identity_id: identity.id, player_id: pid }));
      const { error: memErr } = await supabaseAdmin
        .from('player_identity_members')
        .insert(memberRows);
      if (memErr) {
        await supabaseAdmin.from('player_identities').delete().eq('id', identity.id);
        return res.status(500).json({ error: memErr.message });
      }

      // Propagate photo to all linked player records
      if (canonicalPhoto || canonicalPhotoBg) {
        const updatePayload: Record<string, string | null> = {};
        if (canonicalPhoto) updatePayload.photo_path = canonicalPhoto;
        if (canonicalPhotoBg) updatePayload.photo_path_bg_removed = canonicalPhotoBg;
        await supabaseAdmin.from('players').update(updatePayload).in('id', playerIds);
      }

      photoFallbackCache = null;
      await refreshAllTimeForPlayers(playerIds);
      res.json({ id: identity.id, canonicalName, playerIds });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/player-identities/:identityId/members
  // Adds a player to an existing identity group. Requires admin role.
  // Body: { playerId: string }
  app.post('/api/player-identities/:identityId/members', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { identityId } = req.params;
      const { playerId } = req.body as { playerId?: string };
      if (!playerId) return res.status(400).json({ error: 'playerId is required' });

      // Verify identity exists
      const { data: identity, error: idErr } = await supabaseAdmin
        .from('player_identities')
        .select('id, photo_path, photo_path_bg_removed')
        .eq('id', identityId)
        .single();
      if (idErr || !identity) return res.status(404).json({ error: 'Identity not found' });

      // Check not already in another group
      const { data: existingMembership } = await supabaseAdmin
        .from('player_identity_members')
        .select('identity_id')
        .eq('player_id', playerId)
        .maybeSingle();
      if (existingMembership) {
        return res.status(409).json({ error: 'Player is already in an identity group. Unlink first.' });
      }

      const { error: memErr } = await supabaseAdmin
        .from('player_identity_members')
        .insert({ identity_id: identityId, player_id: playerId });
      if (memErr) return res.status(500).json({ error: memErr.message });

      // Propagate canonical photo to the newly added player
      if (identity.photo_path || identity.photo_path_bg_removed) {
        const updatePayload: Record<string, string | null> = {};
        if (identity.photo_path) updatePayload.photo_path = identity.photo_path;
        if (identity.photo_path_bg_removed) updatePayload.photo_path_bg_removed = identity.photo_path_bg_removed;
        await supabaseAdmin.from('players').update(updatePayload).eq('id', playerId);
      }

      photoFallbackCache = null;
      await refreshAllTimeForPlayers([playerId]);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // DELETE /api/player-identities/:identityId/members/:playerId
  // Removes a player from an identity group (does not delete the player row).
  // Requires admin role. Returns { success, deleted } where deleted=true if the group was dissolved.
  app.delete('/api/player-identities/:identityId/members/:playerId', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { identityId, playerId } = req.params;
      const { error } = await supabaseAdmin
        .from('player_identity_members')
        .delete()
        .eq('identity_id', identityId)
        .eq('player_id', playerId);
      if (error) return res.status(500).json({ error: error.message });

      // If group now has < 2 members, delete the identity entirely
      const { data: remaining } = await supabaseAdmin
        .from('player_identity_members')
        .select('player_id')
        .eq('identity_id', identityId);
      let deleted = false;
      if (!remaining || remaining.length < 2) {
        await supabaseAdmin.from('player_identities').delete().eq('id', identityId);
        deleted = true;
      }

      photoFallbackCache = null;
      await refreshAllTimeForPlayers([playerId, ...(remaining || []).map((r: any) => r.player_id)]);
      res.json({ success: true, deleted });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // DELETE /api/player-identities/:identityId
  // Deletes the entire identity group (cascade removes all members). Requires admin role.
  app.delete('/api/player-identities/:identityId', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { identityId } = req.params;
      // The members go with the group (cascade), so note them first for the all-time rebuild.
      const { data: members } = await supabaseAdmin
        .from('player_identity_members')
        .select('player_id')
        .eq('identity_id', identityId);
      const { error } = await supabaseAdmin
        .from('player_identities')
        .delete()
        .eq('id', identityId);
      if (error) return res.status(500).json({ error: error.message });

      photoFallbackCache = null;
      await refreshAllTimeForPlayers((members || []).map((r: any) => r.player_id));
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST /api/player-identities/:identityId/sync-photo
  // Propagates a photo uploaded to any member player to all other members + identity record.
  // Requires admin role. Body: { photoPath?: string, photoPathBgRemoved?: string }
  app.post('/api/player-identities/:identityId/sync-photo', async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const { identityId } = req.params;
      const { photoPath, photoPathBgRemoved } = req.body as { photoPath?: string; photoPathBgRemoved?: string };
      if (!photoPath && !photoPathBgRemoved) {
        return res.status(400).json({ error: 'photoPath or photoPathBgRemoved is required' });
      }

      // Get all member player_ids
      const { data: members } = await supabaseAdmin
        .from('player_identity_members')
        .select('player_id')
        .eq('identity_id', identityId);
      const playerIds = (members || []).map((r: any) => r.player_id);

      const identityUpdate: Record<string, string> = {};
      const playerUpdate: Record<string, string> = {};
      if (photoPath) { identityUpdate.photo_path = photoPath; playerUpdate.photo_path = photoPath; }
      if (photoPathBgRemoved) { identityUpdate.photo_path_bg_removed = photoPathBgRemoved; playerUpdate.photo_path_bg_removed = photoPathBgRemoved; }

      await Promise.all([
        supabaseAdmin.from('player_identities').update(identityUpdate).eq('id', identityId),
        playerIds.length > 0
          ? supabaseAdmin.from('players').update(playerUpdate).in('id', playerIds)
          : Promise.resolve(),
      ]);

      photoFallbackCache = null;
      res.json({ success: true, syncedTo: playerIds.length });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // News article create/update API
  registerNewsArticleRoutes(app, requireAdmin);
  registerWeekendReportRoutes(app, { requireAdmin, formatName: formatCanonicalPlayerName });
  registerPushAlertRoutes(app, { requireAdmin });
  registerNblScoreRoutes(app, { requireAdmin });
  registerAllTimeLeaderRoutes(app, { requireAdmin });
  registerNationalCupRoutes(app, { requireAdmin });
  registerClaimEmailRoutes(app, { requireAdmin });
  registerGameTimeReviewRoutes(app, { requireAdmin });
  registerContactRequestRoutes(app, { requireAdmin });
  registerPreferredNameRoutes(app, { requireAdmin, authenticate: authenticateSupabaseUser, withAliases, formatName: formatCanonicalPlayerName });

  // ── Home competition activity scope ─────────────────────────────────────────
  // Parser-managed feeds can write games and performances to private child
  // competitions. Home feeds must include those rows while displaying and
  // linking to their nearest public ancestor.
  interface HomeCompetitionRow {
    league_id: string;
    name: string | null;
    slug: string | null;
    trending_position: number | null;
    is_public: boolean | null;
    parent_league_id: string | null;
  }

  interface HomeCompetitionScope {
    sourceIds: string[];
    displayRows: Array<{
      league_id: string;
      name: string;
      slug: string;
      trending_position: number | null;
    }>;
    sourceToDisplay: Map<string, HomeCompetitionRow>;
  }

  const HOME_FINAL_STATUSES = new Set([
    "final", "finished", "complete", "completed", "ft", "full time", "full-time",
  ]);
  const HOME_LIVE_STATUS_KEYWORDS = [
    "live", "in_progress", "in progress", "playing",
  ];
  const HOME_LIVE_STATUS_FILTER = [
    "status.ilike.live%",
    "status.ilike.%in_progress%",
    "status.ilike.%in progress%",
    "status.ilike.%playing%",
    "status.ilike.q1%",
    "status.ilike.q2%",
    "status.ilike.q3%",
    "status.ilike.q4%",
    "status.ilike.ot%",
    "status.ilike.halftime%",
    "status.ilike.half time%",
  ].join(",");

  function isHomeFinalStatus(status: string | null | undefined): boolean {
    return !!status && HOME_FINAL_STATUSES.has(status.toLowerCase().trim());
  }

  function isHomeLiveStatus(status: string | null | undefined): boolean {
    if (!status) return false;
    const normalized = status.toLowerCase().trim();
    if (HOME_FINAL_STATUSES.has(normalized)) return false;
    if (HOME_LIVE_STATUS_KEYWORDS.some((keyword) => normalized.includes(keyword))) return true;
    return /^(q[1-4]|ot\d*|halftime|half time)(?:\b|$)/.test(normalized);
  }

  function isHomeCurrentLive(
    status: string | null | undefined,
    matchtime: string | null | undefined,
  ): boolean {
    if (!isHomeLiveStatus(status) || !matchtime) return false;
    const tipoff = Date.parse(matchtime);
    if (!Number.isFinite(tipoff)) return false;
    const now = Date.now();
    return tipoff >= now - 12 * 60 * 60 * 1000 && tipoff <= now + 6 * 60 * 60 * 1000;
  }

  const HOME_SCOPE_TTL_MS = 60 * 1000;
  let homeScopeCache: { data: HomeCompetitionScope; at: number } | null = null;

  async function fetchHomeCompetitionScope(): Promise<HomeCompetitionScope> {
    if (homeScopeCache && Date.now() - homeScopeCache.at < HOME_SCOPE_TTL_MS) {
      return homeScopeCache.data;
    }
    const { data, error } = await supabaseAdmin
      .from("competitions")
      .select("league_id,name,slug,trending_position,is_public,parent_league_id");

    if (error || !data) {
      throw new Error(`Home competition lookup failed: ${error?.message || "No data"}`);
    }

    const rows = data as HomeCompetitionRow[];
    const byId = new Map(rows.map((row) => [row.league_id, row]));
    const sourceToDisplay = new Map<string, HomeCompetitionRow>();
    const displayById = new Map<string, HomeCompetitionRow>();

    const findPublicDisplay = (source: HomeCompetitionRow): HomeCompetitionRow | null => {
      if (source.is_public) return source;
      const visited = new Set<string>([source.league_id]);
      let parentId = source.parent_league_id;
      while (parentId && !visited.has(parentId)) {
        visited.add(parentId);
        const parent = byId.get(parentId);
        if (!parent) return null;
        if (parent.is_public) return parent;
        parentId = parent.parent_league_id;
      }
      return null;
    };

    for (const source of rows) {
      const display = findPublicDisplay(source);
      if (!display?.name || !display.slug) continue;
      if (display.name.toLowerCase().includes("reba")) continue;
      sourceToDisplay.set(source.league_id, display);
      displayById.set(display.league_id, display);
    }

    const displayRows = Array.from(displayById.values())
      .map((row) => ({
        league_id: row.league_id,
        name: row.name!,
        slug: row.slug!,
        trending_position: row.trending_position,
      }))
      .sort((a, b) => {
        const ap = a.trending_position ?? Number.MAX_SAFE_INTEGER;
        const bp = b.trending_position ?? Number.MAX_SAFE_INTEGER;
        return ap - bp;
      });

    const scope = {
      sourceIds: Array.from(sourceToDisplay.keys()),
      displayRows,
      sourceToDisplay,
    };
    homeScopeCache = { data: scope, at: Date.now() };
    return scope;
  }

  interface HomeLatestGamesPayload {
    leagues: HomeCompetitionScope["displayRows"];
    games: any[];
    schedule: any[];
  }

  const HOME_GAMES_TTL_MS = 30 * 1000;
  let homeGamesCache: { data: HomeLatestGamesPayload; at: number } | null = null;
  let homeGamesInFlight: Promise<HomeLatestGamesPayload> | null = null;

  async function fetchHomeLatestGames(): Promise<HomeLatestGamesPayload> {
    const scope = await fetchHomeCompetitionScope();
    if (scope.sourceIds.length === 0) {
      return { leagues: [], games: [], schedule: [] };
    }

    const now = Date.now();
    const scheduleStart = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const scheduleEnd = new Date(now + 2 * 24 * 60 * 60 * 1000).toISOString();
    const liveWindowStart = new Date(now - 12 * 60 * 60 * 1000).toISOString();
    const liveWindowEnd = new Date(now + 6 * 60 * 60 * 1000).toISOString();
    const [resultsRes, scheduleRes, liveScheduleRes] = await Promise.all([
      supabaseAdmin
        .from("v_game_results")
        .select("game_key,league_id,match_time,home_team,away_team,home_score,away_score,game_status")
        .in("league_id", scope.sourceIds)
        .not("home_score", "is", null)
        .not("away_score", "is", null)
        .order("match_time", { ascending: false, nullsFirst: false })
        .limit(300),
      supabaseAdmin
        .from("game_schedule")
        .select("game_key,league_id,matchtime,hometeam,awayteam,status")
        .in("league_id", scope.sourceIds)
        .gte("matchtime", scheduleStart)
        .lte("matchtime", scheduleEnd)
        .order("matchtime", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("game_schedule")
        .select("game_key,league_id,matchtime,hometeam,awayteam,status")
        .in("league_id", scope.sourceIds)
        .or(HOME_LIVE_STATUS_FILTER)
        .gte("matchtime", liveWindowStart)
        .lte("matchtime", liveWindowEnd)
        .order("matchtime", { ascending: false })
        .limit(100),
    ]);

    if (resultsRes.error) {
      throw new Error(`Home results lookup failed: ${resultsRes.error.message}`);
    }
    if (scheduleRes.error) {
      throw new Error(`Home schedule lookup failed: ${scheduleRes.error.message}`);
    }
    if (liveScheduleRes.error) {
      throw new Error(`Home live schedule lookup failed: ${liveScheduleRes.error.message}`);
    }

    const remapLeague = (row: any) => {
      const display = scope.sourceToDisplay.get(row.league_id);
      return display ? { ...row, league_id: display.league_id } : null;
    };

    const scheduleByKey = new Map<string, any>();
    for (const row of scheduleRes.data || []) {
      if (row.game_key) scheduleByKey.set(row.game_key, row);
    }
    for (const row of liveScheduleRes.data || []) {
      if (row.game_key && isHomeCurrentLive(row.status, row.matchtime)) scheduleByKey.set(row.game_key, row);
    }

    return {
      leagues: scope.displayRows,
      games: (resultsRes.data || []).map(remapLeague).filter(Boolean),
      schedule: Array.from(scheduleByKey.values()).map(remapLeague).filter(Boolean),
    };
  }

  // ── Scores page (/scores) ───────────────────────────────────────────────────
  // One place for "what's on": live games, what's coming up next, and results
  // from the last day. The homepage ticker is capped at a few games per league,
  // which hid up to half of a busy Saturday; this endpoint is the complete view
  // behind it.
  //
  // The rolling rules live here rather than in the client so every consumer
  // (the page, and later the homepage block) agrees on them:
  //   live      in progress now
  //   upcoming  the rest of today (UK time) and the next six days, grouped by
  //             day. It used to be one day only, which on a Friday showed just
  //             that night's SLB games and hid every league playing Saturday.
  //   results   finished games that tipped off in the last 24 hours
  //
  // Competition scope and feed-child remapping reuse fetchHomeCompetitionScope,
  // so private feed competitions (e.g. the BCB Trophy) appear under their public
  // parent and REBA stays excluded, exactly as on the homepage.
  const SCORES_TTL_MS = 30 * 1000;
  const SCORES_RESULTS_WINDOW_MS = 24 * 60 * 60 * 1000;
  // A game whose tip-off has passed but whose feed hasn't flipped to live yet
  // stays in "coming up" for a while rather than vanishing from the page.
  const SCORES_LATE_START_GRACE_MS = 3 * 60 * 60 * 1000;
  const SCORES_LOOKAHEAD_MS = 21 * 24 * 60 * 60 * 1000;
  // Calendar days of fixtures in "upcoming", today included.
  const SCORES_UPCOMING_DAYS = 7;
  let scoresCache: { data: any; at: number } | null = null;
  let scoresInFlight: Promise<any> | null = null;

  // The feed stores tip-offs as UK wall-clock time labelled +00 (a 19:30
  // tip-off is stored as 19:30+00 even during BST), which is why the rest of
  // the site formats match times in UTC. So a game's calendar day is read in
  // UTC, while "today" is the real date in the UK. The instant comparisons
  // below (live window, late-start grace, 24h results) are therefore up to an
  // hour off in summer; they are hours-wide windows, so that is tolerable,
  // but don't tighten them to minutes without converting properly first.
  const dateKey = (d: Date, timeZone: string): string =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const gameDayKey = (iso: string): string => dateKey(new Date(iso), "UTC");
  const ukTodayKey = (): string => dateKey(new Date(), "Europe/London");

  // "British Championship Basketball 2026-2027" -> "British Championship Basketball"
  const stripSeason = (name: string): string =>
    name
      .replace(/\s+(20\d{2}\s*[-/]\s*(20)?\d{2}|\d{2}\s*[-/]\s*\d{2}|20\d{2})\s*$/i, "")
      .trim() || name;

  async function fetchScores() {
    const scope = await fetchHomeCompetitionScope();
    const empty = { generatedAt: new Date().toISOString(), leagues: [], live: [], upcoming: { date: null, games: [], days: [] }, results: [] };
    if (scope.sourceIds.length === 0) return empty;

    const now = Date.now();
    const [resultsRes, scheduleRes] = await Promise.all([
      supabaseAdmin
        .from("v_game_results")
        .select("game_key,league_id,match_time,home_team,away_team,home_score,away_score,game_status")
        .in("league_id", scope.sourceIds)
        .gte("match_time", new Date(now - 36 * 60 * 60 * 1000).toISOString())
        .order("match_time", { ascending: false })
        .limit(400),
      supabaseAdmin
        .from("game_schedule")
        .select("game_key,league_id,matchtime,hometeam,awayteam,status")
        .in("league_id", scope.sourceIds)
        .gte("matchtime", new Date(now - 36 * 60 * 60 * 1000).toISOString())
        .lte("matchtime", new Date(now + SCORES_LOOKAHEAD_MS).toISOString())
        .order("matchtime", { ascending: true })
        .limit(1000),
    ]);
    if (resultsRes.error) throw new Error(`Scores results lookup failed: ${resultsRes.error.message}`);
    if (scheduleRes.error) throw new Error(`Scores schedule lookup failed: ${scheduleRes.error.message}`);

    const display = (leagueId: string) => scope.sourceToDisplay.get(leagueId) || null;
    const toGame = (d: any, row: {
      game_key: string; match_time: string; home_team: string; away_team: string;
      home_score: number | null; away_score: number | null; status: string | null;
    }) => ({
      game_key: row.game_key,
      league_id: d.league_id,
      league_name: stripSeason(d.name),
      league_slug: d.slug,
      match_time: row.match_time,
      home_team: row.home_team,
      away_team: row.away_team,
      home_score: row.home_score,
      away_score: row.away_score,
      status: row.status,
    });

    // game_schedule's status is authoritative for live/final; v_game_results
    // carries the scores (including partial scores while live).
    const scheduleByKey = new Map<string, any>();
    for (const s of scheduleRes.data || []) if (s.game_key) scheduleByKey.set(s.game_key, s);

    const live: any[] = [];
    const results: any[] = [];
    const seen = new Set<string>();

    for (const g of resultsRes.data || []) {
      if (!g.game_key || !g.home_team || !g.away_team || seen.has(g.game_key)) continue;
      const d = display(g.league_id);
      if (!d) continue;
      const status = scheduleByKey.get(g.game_key)?.status || g.game_status;
      const row = {
        game_key: g.game_key, match_time: g.match_time, home_team: g.home_team, away_team: g.away_team,
        home_score: g.home_score, away_score: g.away_score, status,
      };
      if (isHomeCurrentLive(status, g.match_time)) {
        live.push(toGame(d, row));
        seen.add(g.game_key);
      } else if (isHomeFinalStatus(status) && g.home_score != null && g.away_score != null) {
        const tip = Date.parse(g.match_time);
        if (Number.isFinite(tip) && now - tip <= SCORES_RESULTS_WINDOW_MS) results.push(toGame(d, row));
        seen.add(g.game_key);
      }
    }

    const upcomingPool: any[] = [];
    for (const s of scheduleRes.data || []) {
      if (!s.game_key || !s.hometeam || !s.awayteam || !s.matchtime || seen.has(s.game_key)) continue;
      const d = display(s.league_id);
      if (!d) continue;
      const row = {
        game_key: s.game_key, match_time: s.matchtime, home_team: s.hometeam, away_team: s.awayteam,
        home_score: null, away_score: null, status: s.status,
      };
      if (isHomeCurrentLive(s.status, s.matchtime)) {
        // Live in the schedule but no score row yet — still live.
        live.push(toGame(d, row));
        seen.add(s.game_key);
        continue;
      }
      if (isHomeFinalStatus(s.status)) continue;
      const tip = Date.parse(s.matchtime);
      if (!Number.isFinite(tip) || tip < now - SCORES_LATE_START_GRACE_MS) continue;
      upcomingPool.push(toGame(d, row));
    }

    // Today's remaining games and the next six days', by day.
    const todayKey = ukTodayKey();
    const lastDay = new Date(`${todayKey}T12:00:00Z`);
    lastDay.setUTCDate(lastDay.getUTCDate() + SCORES_UPCOMING_DAYS - 1);
    const lastKey = lastDay.toISOString().slice(0, 10);
    const upcomingGames = upcomingPool.filter((g) => {
      const key = gameDayKey(g.match_time);
      return key >= todayKey && key <= lastKey;
    });

    // Games often share a tip-off time (a whole league at 19:30), and the
    // database returns ties in no fixed order — so without a tie-break the
    // list could reshuffle on every 30-second refresh. League, then home team.
    const tieBreak = (a: any, b: any) =>
      a.league_name.localeCompare(b.league_name) || a.home_team.localeCompare(b.home_team);
    live.sort((a, b) => Date.parse(a.match_time) - Date.parse(b.match_time) || tieBreak(a, b));
    upcomingGames.sort((a, b) => Date.parse(a.match_time) - Date.parse(b.match_time) || tieBreak(a, b));
    results.sort((a, b) => Date.parse(b.match_time) - Date.parse(a.match_time) || tieBreak(a, b));

    const days: Array<{ date: string; isToday: boolean; games: any[] }> = [];
    for (const g of upcomingGames) {
      const key = gameDayKey(g.match_time);
      if (days[days.length - 1]?.date !== key) days.push({ date: key, isToday: key === todayKey, games: [] });
      days[days.length - 1].games.push(g);
    }

    // Filter chips: only competitions with something to show, in trending order.
    const present = new Set([...live, ...upcomingGames, ...results].map((g) => g.league_id));
    const leagues = scope.displayRows
      .filter((l) => present.has(l.league_id))
      .map((l) => ({ league_id: l.league_id, name: stripSeason(l.name), slug: l.slug }));

    return {
      generatedAt: new Date(now).toISOString(),
      leagues,
      live,
      // `date`/`isToday` are the first day with games; `games` is every day's
      // games in tip-off order, `days` the same games grouped by day.
      upcoming: { date: days[0]?.date ?? null, isToday: days[0]?.isToday ?? false, games: upcomingGames, days },
      results,
    };
  }

  app.get("/api/scores", async (_req: Request, res: Response) => {
    const now = Date.now();
    if (scoresCache && now - scoresCache.at < SCORES_TTL_MS) {
      res.set("Cache-Control", "public, max-age=15");
      return res.json(scoresCache.data);
    }
    if (!scoresInFlight) {
      scoresInFlight = fetchScores().finally(() => { scoresInFlight = null; });
    }
    try {
      const data = await scoresInFlight;
      scoresCache = { data, at: Date.now() };
      res.set("Cache-Control", "public, max-age=15");
      return res.json(data);
    } catch (err: any) {
      console.error("[Scores] fetch error", err.message);
      if (scoresCache) return res.json(scoresCache.data);
      return res.status(500).json({ error: "Failed to load scores" });
    }
  });

  app.get("/api/home/latest-games", async (_req: Request, res: Response) => {
    const now = Date.now();
    if (homeGamesCache && now - homeGamesCache.at < HOME_GAMES_TTL_MS) {
      return res.json(homeGamesCache.data);
    }
    if (!homeGamesInFlight) {
      homeGamesInFlight = fetchHomeLatestGames().finally(() => {
        homeGamesInFlight = null;
      });
    }
    try {
      const data = await homeGamesInFlight;
      homeGamesCache = { data, at: Date.now() };
      return res.json(data);
    } catch (err: any) {
      console.error("[HomeLatestGames] fetch error", err.message);
      if (homeGamesCache) return res.json(homeGamesCache.data);
      return res.status(500).json({ leagues: [], games: [], schedule: [] });
    }
  });

  // ── Trending Performances (home page card) ──────────────────────────────────
  // Queries vw_player_game_scores server-side so we can cache the result in
  // memory and avoid hammering Supabase with one query per user per page load.
  // The view is slow (57014 timeouts under load); a single background query
  // every TRENDING_TTL_MS serves all concurrent visitors from cache.
  // vw_player_game_scores columns (confirmed 2026-06-15):
  // league_id, game_key, game_date, week_start, player_id, full_name,
  // team_id, team_name, pts, reb, ast, stl, blk, tov, fga, fta,
  // ts_pct, box_impact, win_flag, ts_bonus_points, win_bonus_points,
  // game_score, game_rank
  interface TrendingPerfRow {
    league_id: string; game_date: string | null; game_key: string | null;
    player_id: string; full_name: string;
    team_id: string | null; team_name: string | null;
    pts: number | null; reb: number | null; ast: number | null;
    stl: number | null; blk: number | null; tov: number | null;
    fga: number | null; fta: number | null;
    fgm?: number | null; ftm?: number | null;
    tpm?: number | null; tpa?: number | null;
    game_score: number | null; ts_pct: number | null;
    opponent_name?: string | null;
    game_result?: string | null;
    /** True while the game is still being played, so the card can say so. */
    game_live?: boolean;
  }
  interface TrendingApiPayload {
    perfs: TrendingPerfRow[];
    leagueNames: Record<string, string>;
    // `profileAvailable` mirrors the `players` RLS policy: a row is publicly
    // readable when its own league (or any ancestor via parent_league_id) is
    // public. `scope.sourceToDisplay` already only contains leagues with a
    // resolvable public ancestor, so membership there is the same check.
    playerMeta: Record<string, { slug: string | null; photo_path_bg_removed: string | null; photo_path?: string | null; profileAvailable: boolean }>;
    // Each display league's logo: its own, else a parent competition's, else
    // its league brand's (the brands carry most of the logos).
    leagueLogos?: Record<string, string | null>;
    // The homepage picker's competitions, and the one these perfs come from
    // (null for the default "latest" pick).
    competitions?: TrendingCompetitionOption[];
    competitionId?: string | null;
  }
  interface TrendingCompetitionOption {
    league_id: string;
    name: string;
    logo_url: string | null;
  }
  const TRENDING_TTL_MS = 60 * 1000;
  let trendingCache: { data: TrendingApiPayload; at: number } | null = null;
  let trendingInFlight: Promise<TrendingApiPayload> | null = null;

  const TRENDING_PERF_COLUMNS = "league_id,game_date,game_key,player_id,full_name,team_id,team_name,pts,reb,ast,stl,blk,tov,fga,fta,game_score,ts_pct";

  /**
   * The default homepage pick: live games first, else the newest completed
   * competition's latest game day, else the newest rows anywhere in scope.
   */
  async function selectLatestTrendingRows(scope: HomeCompetitionScope): Promise<TrendingPerfRow[]> {
    const recentStart = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const nearFuture = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const liveWindowStart = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
    const [activityRes, liveActivityRes] = await Promise.all([
      supabaseAdmin
        .from("game_schedule")
        .select("game_key,league_id,matchtime,status")
        .in("league_id", scope.sourceIds)
        .gte("matchtime", recentStart)
        .lte("matchtime", nearFuture)
        .order("matchtime", { ascending: false })
        .limit(500),
      supabaseAdmin
        .from("game_schedule")
        .select("game_key,league_id,matchtime,status")
        .in("league_id", scope.sourceIds)
        .or(HOME_LIVE_STATUS_FILTER)
        .gte("matchtime", liveWindowStart)
        .lte("matchtime", nearFuture)
        .order("matchtime", { ascending: false })
        .limit(100),
    ]);

    if (activityRes.error) {
      console.error("[TrendingPerf] schedule lookup error", activityRes.error.message);
    }
    if (liveActivityRes.error) {
      console.error("[TrendingPerf] live schedule lookup error", liveActivityRes.error.message);
    }

    const activityByKey = new Map<string, {
      game_key: string | null;
      league_id: string;
      matchtime: string | null;
      status: string | null;
    }>();
    for (const row of activityRes.data || []) {
      if (row.game_key) activityByKey.set(row.game_key, row);
    }
    for (const row of liveActivityRes.data || []) {
      if (row.game_key && isHomeCurrentLive(row.status, row.matchtime)) activityByKey.set(row.game_key, row);
    }
    const activity = Array.from(activityByKey.values())
      .sort((a, b) => String(b.matchtime || "").localeCompare(String(a.matchtime || "")));
    const liveRows = activity.filter((row) => isHomeCurrentLive(row.status, row.matchtime));
    const completedRows = activity.filter((row) => isHomeFinalStatus(row.status));
    const perfColumns = TRENDING_PERF_COLUMNS;

    let perfs: TrendingPerfRow[] = [];
    if (liveRows.length > 0) {
      const liveGameKeys = Array.from(new Set(liveRows.map((row) => row.game_key).filter(Boolean))) as string[];
      const { data: livePerfs, error: liveError } = await supabaseAdmin
        .from("vw_player_game_scores")
        .select(perfColumns)
        .in("game_key", liveGameKeys)
        .order("game_score", { ascending: false })
        .limit(8)
        .returns<TrendingPerfRow[]>();
      if (liveError) {
        console.error("[TrendingPerf] live query error", liveError.message);
      } else {
        perfs = livePerfs || [];
      }
    }

    // Live games with no player rows yet fall back to the newest completed
    // competition instead of leaving the home card empty.
    if (perfs.length === 0 && completedRows.length > 0) {
      const latest = completedRows[0];
      const latestDate = latest.matchtime?.slice(0, 10) || null;
      let latestQuery = supabaseAdmin
        .from("vw_player_game_scores")
        .select(perfColumns)
        .eq("league_id", latest.league_id)
        .order("game_score", { ascending: false });
      if (latestDate) latestQuery = latestQuery.eq("game_date", latestDate);
      const { data: latestPerfs, error: latestError } = await latestQuery
        .limit(8)
        .returns<TrendingPerfRow[]>();
      if (latestError) {
        console.error("[TrendingPerf] latest competition query error", latestError.message);
      } else {
        perfs = latestPerfs || [];
      }
    }

    // Fallback for competitions that have performance rows but no schedule rows.
    if (perfs.length === 0) {
      const { data: fallbackPerfs, error: fallbackError } = await supabaseAdmin
        .from("vw_player_game_scores")
        .select(perfColumns)
        .in("league_id", scope.sourceIds)
        .order("game_date", { ascending: false, nullsFirst: false })
        .order("game_score", { ascending: false })
        .limit(8)
        .returns<TrendingPerfRow[]>();
      if (fallbackError) {
        console.error("[TrendingPerf] fallback query error", fallbackError.message);
      } else {
        perfs = fallbackPerfs || [];
      }
    }

    return perfs;
  }

  /**
   * One competition's pick for the homepage picker: its best lines from its
   * most recent game week (Mon–Sun), across every source league that rolls up
   * into it, so a Friday–Sunday round shows as a whole.
   */
  async function selectCompetitionTrendingRows(scope: HomeCompetitionScope, competitionId: string): Promise<TrendingPerfRow[]> {
    const sourceIds = Array.from(scope.sourceToDisplay.entries())
      .filter(([, display]) => display.league_id === competitionId)
      .map(([sourceId]) => sourceId);
    if (sourceIds.length === 0) return [];

    const { data: latestWeek, error: weekError } = await supabaseAdmin
      .from("vw_player_game_scores")
      .select("week_start")
      .in("league_id", sourceIds)
      .order("week_start", { ascending: false, nullsFirst: false })
      .limit(1)
      .returns<{ week_start: string | null }[]>();
    if (weekError) {
      console.error("[TrendingPerf] competition week lookup error", competitionId, weekError.message);
    }

    let query = supabaseAdmin
      .from("vw_player_game_scores")
      .select(TRENDING_PERF_COLUMNS)
      .in("league_id", sourceIds)
      .order("game_score", { ascending: false });
    const weekStart = latestWeek?.[0]?.week_start;
    if (weekStart) query = query.eq("week_start", weekStart);
    const { data, error } = await query.limit(8).returns<TrendingPerfRow[]>();
    if (error) {
      console.error("[TrendingPerf] competition query error", competitionId, error.message);
      return [];
    }
    return data || [];
  }

  /**
   * Each competition's logo: its own, else the nearest parent competition's,
   * else its league brand's (leagues.logo_url, where most logos live).
   */
  async function resolveTrendingLeagueLogos(displayIds: string[]): Promise<Record<string, string | null>> {
    const leagueLogos: Record<string, string | null> = {};
    if (displayIds.length === 0) return leagueLogos;

    // Walk up from the display competitions through their parents.
    type LogoCompRow = { league_id: string; logo_url: string | null; parent_league_id: string | null; competition_id: string | null };
    const comps = new Map<string, LogoCompRow>();
    let pending = displayIds;
    for (let depth = 0; pending.length > 0 && depth < 4; depth++) {
      const { data: compRows } = await supabaseAdmin
        .from("competitions")
        .select("league_id,logo_url,parent_league_id,competition_id")
        .in("league_id", pending);
      const parents: string[] = [];
      for (const c of (compRows || []) as LogoCompRow[]) {
        comps.set(c.league_id, c);
        if (c.parent_league_id) parents.push(c.parent_league_id);
      }
      pending = Array.from(new Set(parents)).filter((id) => !comps.has(id));
    }

    const chain = (id: string): LogoCompRow[] => {
      const rows: LogoCompRow[] = [];
      const seen = new Set<string>();
      for (let c = comps.get(id); c && !seen.has(c.league_id); c = c.parent_league_id ? comps.get(c.parent_league_id) : undefined) {
        seen.add(c.league_id);
        rows.push(c);
      }
      return rows;
    };

    const brandIds = Array.from(new Set(
      displayIds.flatMap((id) => chain(id).map((c) => c.competition_id).filter((b): b is string => !!b)),
    ));
    const brandLogo = new Map<string, string | null>();
    if (brandIds.length > 0) {
      const { data: brandRows } = await supabaseAdmin
        .from("leagues")
        .select("id,logo_url")
        .in("id", brandIds);
      for (const b of (brandRows || []) as { id: string; logo_url: string | null }[]) brandLogo.set(b.id, b.logo_url);
    }

    for (const id of displayIds) {
      let logo: string | null = null;
      for (const c of chain(id)) {
        logo = c.logo_url || (c.competition_id ? brandLogo.get(c.competition_id) ?? null : null);
        if (logo) break;
      }
      leagueLogos[id] = logo;
    }
    return leagueLogos;
  }

  const TRENDING_OPTIONS_TTL_MS = 5 * 60 * 1000;
  let trendingOptionsCache: { data: TrendingCompetitionOption[]; at: number } | null = null;

  /**
   * The homepage trending picker's list: public competitions with a finished
   * or live game in the last 30 days, in the curated home order.
   */
  async function fetchTrendingCompetitionOptions(scope: HomeCompetitionScope): Promise<TrendingCompetitionOption[]> {
    if (trendingOptionsCache && Date.now() - trendingOptionsCache.at < TRENDING_OPTIONS_TTL_MS) {
      return trendingOptionsCache.data;
    }
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const until = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from("game_schedule")
      .select("league_id,matchtime,status")
      .in("league_id", scope.sourceIds)
      .gte("matchtime", since)
      .lte("matchtime", until)
      .order("matchtime", { ascending: false })
      .limit(1000);
    if (error) {
      console.error("[TrendingPerf] competition options lookup error", error.message);
      return trendingOptionsCache?.data ?? [];
    }

    const lastPlayed = new Map<string, string>();
    for (const row of (data || []) as { league_id: string; matchtime: string | null; status: string | null }[]) {
      if (!isHomeFinalStatus(row.status) && !isHomeCurrentLive(row.status, row.matchtime)) continue;
      const display = scope.sourceToDisplay.get(row.league_id);
      if (display && !lastPlayed.has(display.league_id)) lastPlayed.set(display.league_id, row.matchtime || "");
    }

    const logos = await resolveTrendingLeagueLogos(Array.from(lastPlayed.keys()));
    const options = scope.displayRows
      .filter((row) => lastPlayed.has(row.league_id))
      .sort((a, b) =>
        (a.trending_position ?? Number.MAX_SAFE_INTEGER) - (b.trending_position ?? Number.MAX_SAFE_INTEGER)
        || (lastPlayed.get(b.league_id) || "").localeCompare(lastPlayed.get(a.league_id) || ""),
      )
      .map((row) => ({ league_id: row.league_id, name: row.name, logo_url: logos[row.league_id] ?? null }));
    trendingOptionsCache = { data: options, at: Date.now() };
    return options;
  }

  async function fetchTrendingPerformances(competitionId?: string): Promise<TrendingApiPayload> {
    const empty: TrendingApiPayload = { perfs: [], leagueNames: {}, playerMeta: {} };
    const scope = await fetchHomeCompetitionScope();
    if (scope.sourceIds.length === 0) return empty;
    const leagueNames: Record<string, string> = {};
    for (const [sourceId, display] of scope.sourceToDisplay.entries()) {
      if (display.name) leagueNames[sourceId] = display.name;
    }
    const [perfs, competitions] = await Promise.all([
      competitionId ? selectCompetitionTrendingRows(scope, competitionId) : selectLatestTrendingRows(scope),
      fetchTrendingCompetitionOptions(scope),
    ]);

    for (const perf of perfs) {
      const display = scope.sourceToDisplay.get(perf.league_id);
      if (display) {
        perf.league_id = display.league_id;
        if (display.name) leagueNames[display.league_id] = display.name;
      }
    }
    console.log("[TrendingPerf] selected:", perfs.map((p) => `${leagueNames[p.league_id] || p.league_id} ${p.game_date || ""}`));

    const playerMeta: TrendingApiPayload["playerMeta"] = {};
    const playerIds = [...new Set(perfs.map((p) => p.player_id))];
    if (playerIds.length > 0) {
      const { data: metaRows, error: pErr } = await supabaseAdmin
        .from("players")
        .select("id, full_name, league_id, slug, photo_path_bg_removed, photo_path")
        .in("id", playerIds);
      if (!pErr) {
        for (const p of (metaRows || []) as { id: string; full_name: string | null; league_id: string | null; slug: string | null; photo_path_bg_removed: string | null; photo_path: string | null }[]) {
          // A player's own league_id is public exactly when it maps to itself as
          // its display target (findPublicDisplay returns the source unchanged).
          const profileAvailable = !!p.league_id && scope.sourceToDisplay.has(p.league_id);
          playerMeta[p.id] = { slug: p.slug, photo_path_bg_removed: p.photo_path_bg_removed, photo_path: p.photo_path, profileAvailable };
          // `perf.league_id` was already remapped to the display league above, so
          // match on player id alone (globally unique) rather than re-checking
          // league_id equality against the now-remapped value.
          if (p.full_name) {
            for (const perf of perfs) {
              if (perf.player_id === p.id) {
                perf.full_name = formatCanonicalPlayerName(p.full_name);
              }
            }
          }
        }
      }
      // Fallback: fill missing photos by normalised name across all leagues —
      // a cut-out first, then an ordinary profile photo.
      const [fallbackMap, profileFallbackMap] = await Promise.all([
        fetchPhotoFallbackMap(),
        fetchProfilePhotoFallbackMap(),
      ]);
      for (const perf of perfs) {
        const meta = playerMeta[perf.player_id];
        if (!meta?.photo_path_bg_removed && perf.full_name) {
          const key = normalisePlayerName(perf.full_name);
          const fallback = fallbackMap.get(key);
          const profileFallback = meta?.photo_path ? null : profileFallbackMap.get(key);
          if (fallback || profileFallback) {
            playerMeta[perf.player_id] = {
              slug: meta?.slug ?? null,
              photo_path_bg_removed: fallback ?? null,
              photo_path: meta?.photo_path ?? profileFallback ?? null,
              profileAvailable: meta?.profileAvailable ?? false,
            };
          }
        }
      }
    }

    // Fetch FGM/FTM and threes from player_stats so the card can show
    // "makes/attempts" for FG, 3PT and FT (e.g. 8/12).
    const gameKeys = [...new Set(perfs.filter(p => p.game_key).map(p => p.game_key!))];
    if (gameKeys.length > 0 && playerIds.length > 0) {
      const { data: shootingRows } = await supabaseAdmin
        .from("player_stats")
        .select("game_key,player_id,sfieldgoalsmade,sfreethrowsmade,sthreepointersmade,sthreepointersattempted")
        .in("game_key", gameKeys)
        .in("player_id", playerIds);
      const shootingMap: Record<string, { fgm: number | null; ftm: number | null; tpm: number | null; tpa: number | null }> = {};
      for (const row of (shootingRows || []) as { game_key: string; player_id: string; sfieldgoalsmade: number | null; sfreethrowsmade: number | null; sthreepointersmade: number | null; sthreepointersattempted: number | null }[]) {
        shootingMap[`${row.game_key}_${row.player_id}`] = {
          fgm: row.sfieldgoalsmade,
          ftm: row.sfreethrowsmade,
          tpm: row.sthreepointersmade,
          tpa: row.sthreepointersattempted,
        };
      }
      for (const perf of perfs) {
        const s = shootingMap[`${perf.game_key}_${perf.player_id}`];
        if (s) { perf.fgm = s.fgm; perf.ftm = s.ftm; perf.tpm = s.tpm; perf.tpa = s.tpa; }
      }
    }

    // Fetch opponent name + game result from v_game_results.
    if (gameKeys.length > 0) {
      const { data: gameRows } = await supabaseAdmin
        .from("v_game_results")
        .select("game_key,home_team,away_team,home_score,away_score")
        .in("game_key", gameKeys)
        .returns<{ game_key: string; home_team: string | null; away_team: string | null; home_score: number | null; away_score: number | null }[]>();
      const gameMap: Record<string, { home_team: string | null; away_team: string | null; home_score: number | null; away_score: number | null }> = {};
      for (const g of (gameRows || [])) {
        gameMap[g.game_key] = { home_team: g.home_team, away_team: g.away_team, home_score: g.home_score, away_score: g.away_score };
      }
      for (const perf of perfs) {
        if (!perf.game_key) continue;
        const g = gameMap[perf.game_key];
        if (!g) continue;
        const isHome = g.home_team && perf.team_name && g.home_team.toLowerCase() === perf.team_name.toLowerCase();
        const myScore = isHome ? g.home_score : g.away_score;
        const oppScore = isHome ? g.away_score : g.home_score;
        perf.opponent_name = isHome ? g.away_team : g.home_team;
        if (myScore !== null && oppScore !== null) {
          const wl = myScore > oppScore ? "W" : myScore < oppScore ? "L" : "T";
          perf.game_result = `${wl} ${myScore}-${oppScore}`;
        }
      }
    }

    // Cards for a game still in progress carry a live marker; the stat lines
    // and score on them are partial until the game ends.
    if (gameKeys.length > 0) {
      const { data: scheduleRows } = await supabaseAdmin
        .from("game_schedule")
        .select("game_key,status,matchtime")
        .in("game_key", gameKeys);
      const liveKeys = new Set<string>();
      for (const s of (scheduleRows || []) as { game_key: string | null; status: string | null; matchtime: string | null }[]) {
        if (s.game_key && isHomeCurrentLive(s.status, s.matchtime)) liveKeys.add(s.game_key);
      }
      for (const perf of perfs) {
        if (perf.game_key && liveKeys.has(perf.game_key)) perf.game_live = true;
      }
    }

    const leagueLogos = await resolveTrendingLeagueLogos(Array.from(new Set(perfs.map((p) => p.league_id))));

    return { perfs, leagueNames, playerMeta, leagueLogos, competitions, competitionId: competitionId ?? null };
  }

  // ─── Helpers for player-leaders name deduplication (mirrors fuzzyMatch.ts) ────
  function plNormalizeName(name: string): string {
    return name.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[^a-z\s]/g, '');
  }
  function plNormalizeTeam(name: string): string {
    if (!name) return '';
    return name.trim()
      .replace(/\s+Senior\s+Men\s*/gi, ' ')
      .replace(/!/g, '')
      .replace(/\s+I(?![IVX])\s*$/i, '')
      .replace(/\s+/g, ' ').trim();
  }
  function plJaro(s1: string, s2: string): number {
    const l1 = s1.length, l2 = s2.length;
    if (!l1 && !l2) return 1; if (!l1 || !l2) return 0;
    const win = Math.floor(Math.max(l1, l2) / 2) - 1;
    const m1 = new Array(l1).fill(false), m2 = new Array(l2).fill(false);
    let matches = 0, t = 0;
    for (let i = 0; i < l1; i++) {
      const lo = Math.max(0, i - win), hi = Math.min(i + win + 1, l2);
      for (let j = lo; j < hi; j++) {
        if (m2[j] || s1[i] !== s2[j]) continue;
        m1[i] = m2[j] = true; matches++; break;
      }
    }
    if (!matches) return 0;
    let k = 0;
    for (let i = 0; i < l1; i++) {
      if (!m1[i]) continue; while (!m2[k]) k++;
      if (s1[i] !== s2[k]) t++; k++;
    }
    const jaro = (matches / l1 + matches / l2 + (matches - t / 2) / matches) / 3;
    let pLen = 0;
    for (let i = 0; i < Math.min(4, l1, l2); i++) { if (s1[i] === s2[i]) pLen++; else break; }
    return jaro + pLen * 0.1 * (1 - jaro);
  }
  function plNamesMatch(a: string, b: string): boolean {
    const n1 = plNormalizeName(a), n2 = plNormalizeName(b);
    if (n1 === n2) return true;
    const p1 = n1.split(' ').filter(Boolean), p2 = n2.split(' ').filter(Boolean);
    if (p1.length === p2.length && p1.length >= 2) {
      const firstMatch = p1[0] === p2[0] ||
        (p1[0].length === 1 && p2[0].startsWith(p1[0])) ||
        (p2[0].length === 1 && p1[0].startsWith(p2[0])) ||
        plJaro(p1[0], p2[0]) >= 0.82;
      if (firstMatch && plJaro(p1[p1.length-1], p2[p2.length-1]) >= 0.85) return true;
    }
    if (p1.length !== p2.length && p1.length >= 1 && p2.length >= 1) {
      const sh = p1.length < p2.length ? p1 : p2, lo = p1.length < p2.length ? p2 : p1;
      if (plJaro(sh[sh.length-1], lo[lo.length-1]) >= 0.85) {
        const sf = sh[0], lf = lo[0];
        if ((sf.length === 1 && lf.startsWith(sf)) || (lf.length === 1 && sf.startsWith(lf))) return true;
        if (plJaro(sf, lf) >= 0.8) return true;
      }
    }
    return false;
  }

  // ─── Home page: player leaders (same raw aggregation as league page) ──────────
  const playerLeadersCache = new Map<string, { data: any; at: number }>();
  const PLAYER_LEADERS_TTL = 5 * 60 * 1000;

  // ── Season recap ──────────────────────────────────────────────────────────
  // A finished season in numbers plus its leaders per age group, for the next
  // season's preview (REBA SL Season 2 shows Season 1). Built for parents whose
  // stats live on stop / age-group children: one player is merged by name
  // within an age group, so a player who played several stops counts once.
  const seasonRecapCache = new Map<string, { at: number; data: any }>();
  const SEASON_RECAP_TTL = 60 * 60 * 1000;
  // Age groups with fewer games than this (one-off 13U / 16+ events) are
  // counted in the totals but get no leaderboard of their own.
  const RECAP_MIN_GROUP_GAMES = 20;
  // Leaders must have played 30% of the busiest player's games (never fewer
  // than 3), so one hot stop doesn't top a season-long list.
  const recapMinGames = (maxGames: number) => Math.max(3, Math.ceil(maxGames * 0.3));

  app.get("/api/competition/:slug/season-recap", async (req: Request, res: Response) => {
    const { slug } = req.params;
    const cached = seasonRecapCache.get(slug);
    if (cached && Date.now() - cached.at < SEASON_RECAP_TTL) return res.json(cached.data);

    try {
      const { data: parent } = await supabaseAdmin
        .from("competitions")
        .select("league_id, name, slug, season")
        .eq("slug", slug)
        .maybeSingle();
      if (!parent) return res.status(404).json({ error: "Not found" });
      const allowed = await filterLeagueIdsForPublicScope([parent.league_id]);
      if (!allowed.includes(parent.league_id)) return res.status(403).json({ error: "Forbidden" });

      const { data: children } = await supabaseAdmin
        .from("competitions")
        .select("league_id, age_group, stop")
        .eq("parent_league_id", parent.league_id);
      const childRows = (children || []) as Array<{ league_id: string; age_group: string | null; stop: number | null }>;
      const ageByLeague = new Map(childRows.map((c) => [c.league_id, c.age_group]));
      const queryIds = childRows.length > 0 ? childRows.map((c) => c.league_id) : [parent.league_id];

      const allStats: any[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data: page, error } = await supabaseAdmin
          .from("player_stats")
          .select("league_id, game_key, player_id, full_name, firstname, familyname, team_name, spoints, sreboundstotal, sassists, sminutes")
          .in("league_id", queryIds)
          .order("id")
          .range(offset, offset + 999);
        if (error) return res.status(500).json({ error: error.message });
        if (!page || page.length === 0) break;
        allStats.push(...page);
        if (page.length < 1000) break;
      }

      const { data: scheduleDates } = await supabaseAdmin
        .from("game_schedule")
        .select("matchtime")
        .in("league_id", queryIds)
        .order("matchtime", { ascending: true });
      const dates = (scheduleDates || []).map((g: any) => g.matchtime).filter(Boolean);

      type Agg = { key: string; name: string; team: string; player_id: string; games: number; pts: number; reb: number; ast: number };
      const groups = new Map<string, { games: Set<string>; players: Map<string, Agg> }>();
      const allGames = new Set<string>();
      const allPlayers = new Set<string>();
      const allTeams = new Set<string>();
      let totalPoints = 0;

      for (const s of allStats) {
        const name = (s.full_name || `${s.firstname || ""} ${s.familyname || ""}`).replace(/\s+/g, " ").trim();
        if (!name || !s.game_key) continue;
        const key = normalisePlayerName(name);
        const age = ageByLeague.get(s.league_id) || "Open";
        allGames.add(s.game_key);
        allPlayers.add(key);
        if (s.team_name) allTeams.add(s.team_name.trim().toLowerCase());
        totalPoints += s.spoints || 0;

        const played = (s.sminutes && s.sminutes !== "0:00" && s.sminutes !== 0)
          || (s.spoints || 0) > 0 || (s.sreboundstotal || 0) > 0 || (s.sassists || 0) > 0;
        if (!groups.has(age)) groups.set(age, { games: new Set(), players: new Map() });
        const group = groups.get(age)!;
        group.games.add(s.game_key);
        if (!played) continue;
        let agg = group.players.get(key);
        if (!agg) {
          agg = { key, name, team: s.team_name || "", player_id: s.player_id, games: 0, pts: 0, reb: 0, ast: 0 };
          group.players.set(key, agg);
        }
        agg.games += 1;
        agg.pts += s.spoints || 0;
        agg.reb += s.sreboundstotal || 0;
        agg.ast += s.sassists || 0;
        if (name.length > agg.name.length) agg.name = name;
      }

      const ageOrder = (a: string) => {
        const m = a.match(/(\d+)/);
        return (m ? parseInt(m[1], 10) : 99) + (a.includes("+") ? 0.5 : 0);
      };
      const leaderGroups = Array.from(groups.entries())
        .filter(([, g]) => g.games.size >= RECAP_MIN_GROUP_GAMES)
        .sort(([a], [b]) => ageOrder(a) - ageOrder(b));

      // Slug + cut-out photo for every player who could appear in a top 3.
      const picked: Agg[] = [];
      const board = (rows: Agg[], stat: "pts" | "reb" | "ast", minGames: number) =>
        rows
          .filter((p) => p.games >= minGames)
          .sort((a, b) => b[stat] / b.games - a[stat] / a.games)
          .slice(0, 3);
      const boards = leaderGroups.map(([age, g]) => {
        const rows = Array.from(g.players.values());
        const minGames = recapMinGames(rows.reduce((m, p) => Math.max(m, p.games), 0));
        const b = {
          age, games: g.games.size, players: rows.length, minGames,
          points: board(rows, "pts", minGames), rebounds: board(rows, "reb", minGames), assists: board(rows, "ast", minGames),
        };
        picked.push(...b.points, ...b.rebounds, ...b.assists);
        return b;
      });

      const ids = Array.from(new Set(picked.map((p) => p.player_id).filter(Boolean)));
      const meta = new Map<string, { slug: string | null; photo: string | null }>();
      if (ids.length > 0) {
        const { data: rows } = await supabaseAdmin
          .from("players")
          .select("id, slug, photo_path_bg_removed")
          .in("id", ids);
        (rows || []).forEach((p: any) => meta.set(p.id, { slug: p.slug ?? null, photo: p.photo_path_bg_removed ?? null }));
      }
      const fallback = await fetchPhotoFallbackMap();
      const shape = (p: Agg) => {
        const m = meta.get(p.player_id);
        const gp = p.games || 1;
        return {
          player_id: p.player_id,
          full_name: formatCanonicalPlayerName(p.name),
          team: p.team,
          slug: m?.slug ?? null,
          photo_path_bg_removed: m?.photo ?? fallback.get(p.key) ?? null,
          games: p.games,
          ppg: Math.round((p.pts / gp) * 10) / 10,
          rpg: Math.round((p.reb / gp) * 10) / 10,
          apg: Math.round((p.ast / gp) * 10) / 10,
        };
      };

      const data = {
        competition: { name: parent.name, slug: parent.slug, season: parent.season },
        totals: {
          games: allGames.size,
          players: allPlayers.size,
          teams: allTeams.size,
          points: totalPoints,
          stops: new Set(childRows.map((c) => c.stop).filter((s) => s != null)).size,
          first_game: dates[0] ?? null,
          last_game: dates[dates.length - 1] ?? null,
        },
        age_groups: boards.map((b) => ({
          age_group: b.age,
          games: b.games,
          players: b.players,
          min_games: b.minGames,
          points: b.points.map(shape),
          rebounds: b.rebounds.map(shape),
          assists: b.assists.map(shape),
        })),
      };
      seasonRecapCache.set(slug, { at: Date.now(), data });
      res.json(data);
    } catch (err: any) {
      console.error("[SeasonRecap]", err?.message || err);
      res.status(500).json({ error: "Failed to build season recap" });
    }
  });

  app.get("/api/home/player-leaders/:leagueId", async (req: Request, res: Response) => {
    const { leagueId } = req.params;
    const now = Date.now();
    const cached = playerLeadersCache.get(leagueId);
    if (cached && now - cached.at < PLAYER_LEADERS_TTL) return res.json(cached.data);

    try {
      // Verify the league is public
      const allowed = await filterLeagueIdsForPublicScope([leagueId]);
      if (!allowed.includes(leagueId)) return res.status(403).json({ error: "Forbidden" });

      // Resolve the effective league IDs to query — for parent leagues, player_stats
      // rows live under the child competition IDs, not the parent's own ID.
      // This mirrors the league page's psIds = isParentFetch ? parentChildIds : [statsLeagueId]
      const { data: children } = await supabaseAdmin
        .from("competitions")
        .select("league_id")
        .eq("parent_league_id", leagueId);
      const childIds: string[] = (children || []).map((c: any) => c.league_id);
      const queryIds: string[] = childIds.length > 0 ? childIds : [leagueId];
      console.log(`[PlayerLeaders] ${leagueId}: querying ids=${JSON.stringify(queryIds)}`);

      // Fetch ALL raw game-by-game stats — paginate to avoid the default 1 000-row
      // PostgREST cap (same approach as /api/public/player-stats).
      const SELECT_COLS =
        "player_id, full_name, firstname, familyname, team_name, " +
        "spoints, sreboundstotal, sassists, ssteals, sblocks, sturnovers, " +
        "sfieldgoalsattempted, sfreethrowsattempted, sminutes";
      const PAGE_SIZE = 1000;
      const allStats: any[] = [];
      let offset = 0;
      while (true) {
        const q = supabaseAdmin
          .from("player_stats")
          .select(SELECT_COLS)
          .range(offset, offset + PAGE_SIZE - 1);
        const { data: page, error: pageErr } = await (
          queryIds.length === 1
            ? q.eq("league_id", queryIds[0])
            : q.in("league_id", queryIds)
        );
        if (pageErr) {
          console.error("[PlayerLeaders] page error", pageErr.message);
          return res.status(500).json({ error: pageErr.message });
        }
        if (!page || page.length === 0) break;
        allStats.push(...page);
        if (page.length < PAGE_SIZE) break; // last page
        offset += PAGE_SIZE;
      }

      if (allStats.length === 0) {
        return res.json({ scoring: [], rebounding: [], assists: [],
          scoring_total: [], rebounding_total: [], assists_total: [] });
      }
      console.log(`[PlayerLeaders] ${leagueId}: ${allStats.length} rows fetched`);

      // Aggregate by player_id — mirrors aggregatePlayerStats on the league page
      const byPlayerId = new Map<string, {
        name: string; team: string; player_id: string;
        games: number; totalPoints: number; totalRebounds: number; totalAssists: number;
      }>();

      for (const stat of allStats) {
        if (!stat.player_id) continue;
        const name = (stat.full_name ||
          `${stat.firstname || ""} ${stat.familyname || ""}`.trim() ||
          "Unknown").trim();
        const team = stat.team_name || "";

        const hasAnyStats =
          (stat.spoints || 0) > 0 || (stat.sreboundstotal || 0) > 0 ||
          (stat.sassists || 0) > 0 || (stat.ssteals || 0) > 0 ||
          (stat.sblocks || 0) > 0 || (stat.sfieldgoalsattempted || 0) > 0 ||
          (stat.sfreethrowsattempted || 0) > 0 || (stat.sturnovers || 0) > 0;

        const mins = stat.sminutes;
        let minutesPlayed = 0;
        if (typeof mins === "number") minutesPlayed = mins;
        else if (typeof mins === "string") {
          const parts = mins.split(":");
          minutesPlayed = parts.length === 2
            ? parseInt(parts[0]) + parseInt(parts[1]) / 60
            : parseFloat(mins) || 0;
        }
        if (!minutesPlayed && !hasAnyStats) continue; // DNP — skip

        if (!byPlayerId.has(stat.player_id)) {
          byPlayerId.set(stat.player_id, {
            name, team, player_id: stat.player_id,
            games: 0, totalPoints: 0, totalRebounds: 0, totalAssists: 0,
          });
        }
        const agg = byPlayerId.get(stat.player_id)!;
        agg.games += 1;
        agg.totalPoints += stat.spoints || 0;
        agg.totalRebounds += stat.sreboundstotal || 0;
        agg.totalAssists += stat.sassists || 0;
      }

      // Second pass: merge same-team entries whose names fuzzy-match
      // (mirrors aggregatePlayerStats cross-player-id merge on the league page)
      const mergedPlayers: Array<{ name: string; team: string; player_id: string;
        games: number; totalPoints: number; totalRebounds: number; totalAssists: number }> = [];
      const processedIds = new Set<string>();

      for (const [pid, player] of byPlayerId.entries()) {
        if (processedIds.has(pid)) continue;
        const normTeam = plNormalizeTeam(player.team);
        for (const [otherId, other] of byPlayerId.entries()) {
          if (otherId === pid || processedIds.has(otherId)) continue;
          if (plNormalizeTeam(other.team) === normTeam && plNamesMatch(player.name, other.name)) {
            player.games += other.games;
            player.totalPoints += other.totalPoints;
            player.totalRebounds += other.totalRebounds;
            player.totalAssists += other.totalAssists;
            // prefer the longer/more-complete name
            if (other.name.length > player.name.length) player.name = other.name;
            processedIds.add(otherId);
          }
        }
        processedIds.add(pid);
        mergedPlayers.push(player);
      }

      // Enrich with slug + photo from players table
      const playerIds = mergedPlayers.map(p => p.player_id).slice(0, 1000);
      const metaById = new Map<string, { slug: string | null; photo_path_bg_removed: string | null }>();
      if (playerIds.length > 0) {
        const { data: playerRows } = await supabaseAdmin
          .from("players")
          .select("id, slug, photo_path_bg_removed")
          .in("id", playerIds);
        (playerRows || []).forEach((p: any) => {
          metaById.set(p.id, { slug: p.slug ?? null, photo_path_bg_removed: p.photo_path_bg_removed ?? null });
        });
        // Fallback: fill missing photos by normalised name across all leagues
        const fallbackMap = await fetchPhotoFallbackMap();
        for (const player of mergedPlayers) {
          const meta = metaById.get(player.player_id);
          if (!meta?.photo_path_bg_removed && player.name) {
            const key = normalisePlayerName(player.name);
            const fallback = fallbackMap.get(key);
            if (fallback) {
              metaById.set(player.player_id, { slug: meta?.slug ?? null, photo_path_bg_removed: fallback });
            }
          }
        }
      }

      const allRows = mergedPlayers.map((p) => {
        const gp = p.games || 1;
        const meta = metaById.get(p.player_id);
        return {
          player_id: p.player_id,
          full_name: p.name,
          team: p.team,
          slug: meta?.slug ?? null,
          photo_path_bg_removed: meta?.photo_path_bg_removed ?? null,
          games: p.games,
          total_pts: p.totalPoints,
          total_reb: p.totalRebounds,
          total_ast: p.totalAssists,
          ppg: Math.round((p.totalPoints / gp) * 10) / 10,
          rpg: Math.round((p.totalRebounds / gp) * 10) / 10,
          apg: Math.round((p.totalAssists / gp) * 10) / 10,
        };
      });

      // Adaptive min-games qualifier — mirrors the league page's leadersQualifier logic.
      // Averages leaderboards only; totals lists are unfiltered.
      const maxGamesAny = allRows.reduce((m, p) => Math.max(m, p.games || 0), 0);
      const minGames = maxGamesAny < 3
        ? 1
        : Math.max(1, Math.ceil(maxGamesAny * 0.4));
      const qualified = allRows.filter((p) => (p.games || 0) >= minGames);
      // Fall back to unfiltered if qualifier produces an empty list
      const avgPool = qualified.length > 0 ? qualified : allRows;
      console.log(`[PlayerLeaders] ${leagueId}: maxGames=${maxGamesAny} minGames=${minGames} qualified=${qualified.length}/${allRows.length}`);

      const result = {
        scoring:          [...avgPool].sort((a, b) => b.ppg       - a.ppg).slice(0, 5),
        rebounding:       [...avgPool].sort((a, b) => b.rpg       - a.rpg).slice(0, 5),
        assists:          [...avgPool].sort((a, b) => b.apg       - a.apg).slice(0, 5),
        scoring_total:    [...allRows].sort((a, b) => b.total_pts - a.total_pts).slice(0, 5),
        rebounding_total: [...allRows].sort((a, b) => b.total_reb - a.total_reb).slice(0, 5),
        assists_total:    [...allRows].sort((a, b) => b.total_ast - a.total_ast).slice(0, 5),
      };

      playerLeadersCache.set(leagueId, { data: result, at: Date.now() });
      return res.json(result);
    } catch (err: any) {
      console.error("[PlayerLeaders] error", err.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // ─── GameSwitcherBar server proxy ───────────────────────────────────────────
  // Proxies game_schedule / team_stats / live_events queries server-side so
  // they never hit Supabase directly from the browser (avoids CORS issues on
  // custom domains like swishassistant.com).
  app.get("/api/game-switcher/:leagueId", async (req: Request, res: Response) => {
    const { leagueId } = req.params;
    const schema = (req.query.schema as string) === "test" ? "test" : "public";
    const db = schema === "test" ? supabaseAdmin.schema("test") : supabaseAdmin;

    const now = new Date();
    const sevenDaysAgo = new Date(now); sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysFromNow = new Date(now); sevenDaysFromNow.setDate(sevenDaysFromNow.getDate() + 7);

    try {
      const [liveResp, rangeResp] = await Promise.all([
        db.from("game_schedule")
          .select("game_key, hometeam, awayteam, matchtime, status")
          .eq("league_id", leagueId)
          .or("status.ilike.%live%,status.eq.in_progress"),
        db.from("game_schedule")
          .select("game_key, hometeam, awayteam, matchtime, status")
          .eq("league_id", leagueId)
          .gte("matchtime", sevenDaysAgo.toISOString())
          .lte("matchtime", sevenDaysFromNow.toISOString())
          .order("matchtime", { ascending: true }),
      ]);

      const combined = [...(liveResp.data || []), ...(rangeResp.data || [])];
      const unique = combined.filter((g, i, arr) => i === arr.findIndex(x => x.game_key === g.game_key));

      let teamStats: any[] = [];
      let liveEvents: any[] = [];

      if (unique.length > 0) {
        const gameKeys = unique.map(g => g.game_key);
        const [tsResp, leResp] = await Promise.all([
          db.from("team_stats").select("game_key, name, tot_spoints").in("game_key", gameKeys),
          db.from("live_events").select("game_key, period, period_type, clock, created_at, action_type, sub_type, action_number")
            .in("game_key", gameKeys).order("created_at", { ascending: false }),
        ]);
        teamStats = tsResp.data || [];
        liveEvents = leResp.data || [];
      }

      return res.json({ games: unique, teamStats, liveEvents });
    } catch (err: any) {
      console.error("[GameSwitcher] error", err.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Per-slug cache for league-scoped trending performances (keyed by slug).
  const leagueTrendingCache = new Map<string, { data: TrendingApiPayload; at: number }>();
  const leagueTrendingInFlight = new Map<string, Promise<TrendingApiPayload>>();

  // Resolve a public competition from its slug (or UUID) plus its direct children.
  // Enforces is_public=true so private leagues cannot be read by unauthenticated callers.
  // `viewer`: pass the request to also let a signed-in owner or admin read a private competition
  // (used by the admin-only Swish Social tools). Without it only public competitions resolve.
  async function resolvePublicLeagueFamily(slug: string, logTag: string, viewer?: Request) {
    // league_id / competition_id are uuid columns — only include them in the OR
    // filter when the slug is itself a valid UUID, otherwise PostgreSQL throws
    // "invalid input syntax for type uuid".
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isUuid = UUID_RE.test(slug);

    let leagueQuery = supabaseAdmin
      .from("competitions")
      .select("league_id, name, is_public, user_id, created_by");
    if (!viewer) leagueQuery = leagueQuery.eq("is_public", true);

    if (isUuid) {
      leagueQuery = leagueQuery.or(`slug.eq.${slug},competition_id.eq.${slug},league_id.eq.${slug}`);
    } else {
      leagueQuery = leagueQuery.eq("slug", slug);
    }

    const { data: leagueRow, error: lErr } = await leagueQuery.maybeSingle();

    if (lErr || !leagueRow) {
      console.error(`[${logTag}] league lookup error (not found or not public)`, slug, lErr?.message);
      return null;
    }

    const { league_id, name, is_public, user_id: ownerId, created_by: creatorId } = leagueRow as {
      league_id: string; name: string | null; is_public: boolean; user_id: string | null; created_by: string | null;
    };
    if (!is_public) {
      const userId = viewer ? await authenticateSupabaseUser(viewer) : null;
      let allowed = !!userId && (ownerId === userId || creatorId === userId);
      if (userId && !allowed) {
        const { data: adminUser } = await supabaseAdmin.auth.admin.getUserById(userId);
        allowed = adminUser?.user?.app_metadata?.role === "admin";
      }
      if (!allowed) {
        console.error(`[${logTag}] private league requested without access`, slug);
        return null;
      }
    }
    const leagueNames: Record<string, string> = { [league_id]: name || slug };
    const { data: childRows, error: childError } = await supabaseAdmin
      .from("competitions")
      .select("league_id, name")
      .eq("parent_league_id", league_id);

    if (childError) {
      console.error(`[${logTag}] child competition lookup error`, slug, childError.message);
    }

    const leagueIds = [league_id];
    for (const child of childRows || []) {
      if (!child.league_id || leagueIds.includes(child.league_id)) continue;
      leagueIds.push(child.league_id);
      leagueNames[child.league_id] = child.name || name || slug;
    }
    return { league_id, name, leagueIds, leagueNames };
  }

  async function fetchLeagueTrendingPerformances(slug: string): Promise<TrendingApiPayload> {
    const empty: TrendingApiPayload = { perfs: [], leagueNames: {}, playerMeta: {} };

    const family = await resolvePublicLeagueFamily(slug, "LeagueTrendingPerf");
    if (!family) return empty;
    const { leagueIds, leagueNames } = family;

    // Show the whole most recent game week (Mon–Sun) across the parent and its
    // child competitions, so a Fri–Sun weekend stays on the card until the next
    // week's games start rather than only the latest day.
    const { data: latestGame } = await supabaseAdmin
      .from("vw_player_game_scores")
      .select("week_start")
      .in("league_id", leagueIds)
      .order("week_start", { ascending: false, nullsFirst: false })
      .limit(1)
      .returns<{ week_start: string | null }[]>();

    const mostRecentWeekStart = latestGame?.[0]?.week_start ?? null;

    let query = supabaseAdmin
      .from("vw_player_game_scores")
      .select("league_id,game_date,game_key,player_id,full_name,team_id,team_name,pts,reb,ast,stl,blk,tov,fga,fta,game_score,ts_pct")
      .in("league_id", leagueIds)
      .order("game_score", { ascending: false });

    if (mostRecentWeekStart) {
      query = query.eq("week_start", mostRecentWeekStart);
    }

    const { data: rows, error } = await query
      .limit(5)
      .returns<TrendingPerfRow[]>();

    if (error) {
      console.error("[LeagueTrendingPerf] query error", slug, error.message);
      return empty;
    }

    // ts_pct is pre-computed in vw_player_game_scores, no calculation needed.
    const perfs: TrendingPerfRow[] = rows || [];

    const playerMeta: TrendingApiPayload["playerMeta"] = {};
    const playerIds = [...new Set(perfs.map((p) => p.player_id))];
    if (playerIds.length > 0) {
      const { data: metaRows, error: pErr } = await supabaseAdmin
        .from("players")
        .select("id, full_name, league_id, slug, photo_path_bg_removed")
        .in("id", playerIds);
      if (!pErr) {
        for (const p of (metaRows || []) as { id: string; full_name: string | null; league_id: string | null; slug: string | null; photo_path_bg_removed: string | null }[]) {
          // `league_id` is the requested league (always public) plus its direct
          // children — the `players` RLS policy allows reads through that same
          // parent chain, so any player found here is publicly viewable.
          const profileAvailable = !!p.league_id && leagueIds.includes(p.league_id);
          playerMeta[p.id] = { slug: p.slug, photo_path_bg_removed: p.photo_path_bg_removed, profileAvailable };
          if (p.full_name) {
            for (const perf of perfs) {
              if (perf.player_id === p.id) {
                perf.full_name = formatCanonicalPlayerName(p.full_name);
              }
            }
          }
        }
      }
      // Fallback: fill missing photos by normalised name across all leagues
      const fallbackMap = await fetchPhotoFallbackMap();
      for (const perf of perfs) {
        const meta = playerMeta[perf.player_id];
        if (!meta?.photo_path_bg_removed && perf.full_name) {
          const key = normalisePlayerName(perf.full_name);
          const fallback = fallbackMap.get(key);
          if (fallback) {
            playerMeta[perf.player_id] = { slug: meta?.slug ?? null, photo_path_bg_removed: fallback, profileAvailable: meta?.profileAvailable ?? false };
          }
        }
      }
    }

    // Fetch FGM/FTM from player_stats so the card can show "makes/attempts" (e.g. 8/12).
    const gameKeys = [...new Set(perfs.filter(p => p.game_key).map(p => p.game_key!))];
    if (gameKeys.length > 0 && playerIds.length > 0) {
      const { data: shootingRows } = await supabaseAdmin
        .from("player_stats")
        .select("game_key,player_id,sfieldgoalsmade,sfreethrowsmade")
        .in("game_key", gameKeys)
        .in("player_id", playerIds);
      const shootingMap: Record<string, { fgm: number | null; ftm: number | null }> = {};
      for (const row of (shootingRows || []) as { game_key: string; player_id: string; sfieldgoalsmade: number | null; sfreethrowsmade: number | null }[]) {
        shootingMap[`${row.game_key}_${row.player_id}`] = { fgm: row.sfieldgoalsmade, ftm: row.sfreethrowsmade };
      }
      for (const perf of perfs) {
        const s = shootingMap[`${perf.game_key}_${perf.player_id}`];
        if (s) { perf.fgm = s.fgm; perf.ftm = s.ftm; }
      }
    }

    // Fetch opponent name + game result from v_game_results.
    if (gameKeys.length > 0) {
      const { data: gameRows } = await supabaseAdmin
        .from("v_game_results")
        .select("game_key,home_team,away_team,home_score,away_score")
        .in("game_key", gameKeys)
        .returns<{ game_key: string; home_team: string | null; away_team: string | null; home_score: number | null; away_score: number | null }[]>();
      const gameMap: Record<string, { home_team: string | null; away_team: string | null; home_score: number | null; away_score: number | null }> = {};
      for (const g of (gameRows || [])) {
        gameMap[g.game_key] = { home_team: g.home_team, away_team: g.away_team, home_score: g.home_score, away_score: g.away_score };
      }
      for (const perf of perfs) {
        if (!perf.game_key) continue;
        const g = gameMap[perf.game_key];
        if (!g) continue;
        const isHome = g.home_team && perf.team_name && g.home_team.toLowerCase() === perf.team_name.toLowerCase();
        const myScore = isHome ? g.home_score : g.away_score;
        const oppScore = isHome ? g.away_score : g.home_score;
        perf.opponent_name = isHome ? g.away_team : g.home_team;
        if (myScore !== null && oppScore !== null) {
          const wl = myScore > oppScore ? "W" : myScore < oppScore ? "L" : "T";
          perf.game_result = `${wl} ${myScore}-${oppScore}`;
        }
      }
    }

    // Lines from a game still in progress carry a live marker, so the card
    // doesn't read as a finished game (same check as the homepage cards).
    if (gameKeys.length > 0) {
      const { data: scheduleRows } = await supabaseAdmin
        .from("game_schedule")
        .select("game_key,status,matchtime")
        .in("game_key", gameKeys);
      const liveKeys = new Set<string>();
      for (const s of (scheduleRows || []) as { game_key: string | null; status: string | null; matchtime: string | null }[]) {
        if (s.game_key && isHomeCurrentLive(s.status, s.matchtime)) liveKeys.add(s.game_key);
      }
      for (const perf of perfs) {
        if (perf.game_key && liveKeys.has(perf.game_key)) perf.game_live = true;
      }
    }

    console.log(`[LeagueTrendingPerf] ${slug}: ${perfs.length} rows`);
    return { perfs, leagueNames, playerMeta };
  }

  app.get("/api/league/:slug/trending-performances", async (req: Request, res: Response) => {
    const { slug } = req.params;
    const now = Date.now();
    const cached = leagueTrendingCache.get(slug);
    if (cached && now - cached.at < TRENDING_TTL_MS) {
      // Serve cached result — if it has no leagueNames the league wasn't found/public.
      if (Object.keys(cached.data.leagueNames).length === 0) {
        return res.status(404).json({ error: "League not found or not public" });
      }
      return res.json(cached.data);
    }
    if (!leagueTrendingInFlight.has(slug)) {
      const p = fetchLeagueTrendingPerformances(slug).finally(() => {
        leagueTrendingInFlight.delete(slug);
      });
      leagueTrendingInFlight.set(slug, p);
    }
    try {
      const data = await leagueTrendingInFlight.get(slug)!;
      // Only cache successful league lookups (leagueNames populated = public league found).
      // Don't persist "not found" results so a later publish/add can succeed without a restart.
      if (Object.keys(data.leagueNames).length > 0) {
        leagueTrendingCache.set(slug, { data, at: Date.now() });
        return res.json(data);
      }
      return res.status(404).json({ error: "League not found or not public" });
    } catch (err: any) {
      console.error("[LeagueTrendingPerf] fetch error", slug, err.message);
      if (cached) return res.json(cached.data);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Team / Player of the Week: the best single-game scores across a Mon–Sun week
  // (one entry per player), enriched with photo, opponent and shooting splits.
  app.get("/api/league/:slug/weekly-awards", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const family = await resolvePublicLeagueFamily(slug, "WeeklyAwards");
      if (!family) return res.status(404).json({ error: "League not found or not public" });
      const { leagueIds, leagueNames, name } = family;

      const { data: weekRows } = await supabaseAdmin
        .from("vw_player_game_scores")
        .select("week_start")
        .in("league_id", leagueIds)
        .order("week_start", { ascending: false, nullsFirst: false })
        .limit(3000)
        .returns<{ week_start: string | null }[]>();
      const weeks = Array.from(new Set((weekRows || []).map((r) => r.week_start).filter((w): w is string => !!w))).slice(0, 12);

      const requestedWeek = typeof req.query.weekStart === "string" ? req.query.weekStart : "";
      const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek) ? requestedWeek : weeks[0] ?? null;
      const count = Math.max(1, Math.min(10, Number(req.query.count) || 5));
      if (!weekStart) return res.json({ league: { name: name || slug }, weekStart: null, weeks, awards: [] });

      const { data: rows, error } = await supabaseAdmin
        .from("vw_player_game_scores")
        .select("league_id,game_date,game_key,player_id,full_name,team_id,team_name,pts,reb,ast,stl,blk,tov,fga,fta,ts_pct,game_score")
        .in("league_id", leagueIds)
        .eq("week_start", weekStart)
        .order("game_score", { ascending: false })
        .limit(80)
        .returns<TrendingPerfRow[]>();
      if (error) {
        console.error("[WeeklyAwards] query error", slug, error.message);
        return res.status(500).json({ error: "Internal server error" });
      }

      const seen = new Set<string>();
      const top: TrendingPerfRow[] = [];
      for (const r of rows || []) {
        if (seen.has(r.player_id)) continue;
        seen.add(r.player_id);
        top.push(r);
        if (top.length >= count) break;
      }

      const playerIds = top.map((p) => p.player_id);
      const gameKeys = Array.from(new Set(top.map((p) => p.game_key).filter((k): k is string => !!k)));

      const [playersResp, statsResp, gamesResp] = await Promise.all([
        playerIds.length
          ? supabaseAdmin.from("players").select("id, full_name, slug, photo_path, photo_path_bg_removed, photo_focus_y").in("id", playerIds)
          : Promise.resolve({ data: [] as any[] }),
        playerIds.length
          ? supabaseAdmin
              .from("player_stats")
              .select("game_key,player_id,shirtnumber,sminutes,sfieldgoalsmade,sfieldgoalsattempted,sthreepointersmade,sthreepointersattempted,sfreethrowsmade,sfreethrowsattempted,splusminuspoints")
              .in("game_key", gameKeys)
              .in("player_id", playerIds)
          : Promise.resolve({ data: [] as any[] }),
        gameKeys.length
          ? supabaseAdmin
              .from("v_game_results")
              .select("game_key,home_team,away_team,home_score,away_score")
              .in("game_key", gameKeys)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const playerById = new Map<string, any>((playersResp.data || []).map((p: any) => [p.id, p]));

      // Players without their own photo (or cut-out) borrow one from another record with the same name.
      const needPhoto = top
        .filter((p) => !playerById.get(p.player_id)?.photo_path || !playerById.get(p.player_id)?.photo_path_bg_removed)
        .map((p) => playerById.get(p.player_id)?.full_name || p.full_name);
      const photoByName = new Map<string, { photo_path: string; photo_focus_y: number | null }>();
      const cutoutByName = new Map<string, string>();
      if (needPhoto.length > 0) {
        const { data: sameName } = await supabaseAdmin
          .from("players")
          .select("full_name, photo_path, photo_path_bg_removed, photo_focus_y")
          .in("full_name", needPhoto)
          .or("photo_path.not.is.null,photo_path_bg_removed.not.is.null");
        for (const p of (sameName || []) as any[]) {
          const key = String(p.full_name).toLowerCase();
          if (p.photo_path && !photoByName.has(key)) photoByName.set(key, p);
          if (p.photo_path_bg_removed && !cutoutByName.has(key)) cutoutByName.set(key, p.photo_path_bg_removed);
        }
      }

      // Each player's season in this competition, for the stacked card: averages, the total and
      // where this game's Swish Score ranks among their own games.
      type SeasonRow = { player_id: string; game_key: string | null; pts: number | null; reb: number | null; ast: number | null; stl: number | null; blk: number | null; game_score: number | null };
      const seasonRows = playerIds.length
        ? ((
            await supabaseAdmin
              .from("vw_player_game_scores")
              .select("player_id,game_key,pts,reb,ast,stl,blk,game_score")
              .in("league_id", leagueIds)
              .in("player_id", playerIds)
              .limit(2000)
              .returns<SeasonRow[]>()
          ).data || [])
        : [];
      const seasonByPlayer = new Map<string, SeasonRow[]>();
      for (const r of seasonRows) {
        const list = seasonByPlayer.get(r.player_id) || [];
        list.push(r);
        seasonByPlayer.set(r.player_id, list);
      }
      const seasonLine = (playerId: string, gameKey: string | null, score: number | null) => {
        const games = seasonByPlayer.get(playerId) || [];
        if (games.length === 0) return null;
        const avg = (pick: (g: SeasonRow) => number | null) =>
          Math.round((games.reduce((sum, g) => sum + (Number(pick(g)) || 0), 0) / games.length) * 10) / 10;
        const better = score == null ? 0 : games.filter((g) => g.game_key !== gameKey && Number(g.game_score) > Number(score)).length;
        return {
          games: games.length,
          ppg: avg((g) => g.pts),
          rpg: avg((g) => g.reb),
          apg: avg((g) => g.ast),
          spg: avg((g) => g.stl),
          bpg: avg((g) => g.blk),
          total_pts: games.reduce((sum, g) => sum + (Number(g.pts) || 0), 0),
          score_rank: better + 1,
        };
      };

      const statsByKey = new Map<string, any>((statsResp.data || []).map((s: any) => [`${s.game_key}_${s.player_id}`, s]));
      const gameByKey = new Map<string, any>((gamesResp.data || []).map((g: any) => [g.game_key, g]));
      const photoUrl = (path: string | null | undefined) =>
        path ? supabaseAdmin.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;

      const awards = top.map((perf, i) => {
        const player = playerById.get(perf.player_id);
        const fullName = player?.full_name || perf.full_name;
        const borrowed = !player?.photo_path ? photoByName.get(String(fullName).toLowerCase()) : undefined;
        const s = statsByKey.get(`${perf.game_key}_${perf.player_id}`);
        const g = perf.game_key ? gameByKey.get(perf.game_key) : undefined;
        const isHome = g?.home_team && perf.team_name && g.home_team.toLowerCase() === perf.team_name.toLowerCase();
        const myScore = g ? (isHome ? g.home_score : g.away_score) : null;
        const oppScore = g ? (isHome ? g.away_score : g.home_score) : null;
        return {
          rank: i + 1,
          player_id: perf.player_id,
          league_id: perf.league_id,
          slug: player?.slug ?? null,
          full_name: formatCanonicalPlayerName(fullName),
          team_name: perf.team_name,
          game_key: perf.game_key,
          game_date: perf.game_date,
          pts: perf.pts, reb: perf.reb, ast: perf.ast, stl: perf.stl, blk: perf.blk, tov: perf.tov,
          fgm: s?.sfieldgoalsmade ?? null, fga: s?.sfieldgoalsattempted ?? perf.fga,
          tpm: s?.sthreepointersmade ?? null, tpa: s?.sthreepointersattempted ?? null,
          ftm: s?.sfreethrowsmade ?? null, fta: s?.sfreethrowsattempted ?? perf.fta,
          minutes: s?.sminutes ?? null,
          plus_minus: s?.splusminuspoints ?? null,
          ts_pct: perf.ts_pct,
          game_score: perf.game_score,
          photoUrl: photoUrl(player?.photo_path || borrowed?.photo_path),
          photoFocusY: player?.photo_path ? player?.photo_focus_y ?? 50 : borrowed?.photo_focus_y ?? 50,
          cutoutUrl: photoUrl(player?.photo_path_bg_removed || cutoutByName.get(String(fullName).toLowerCase())),
          shirt: s?.shirtnumber != null && String(s.shirtnumber).trim() !== "" ? String(s.shirtnumber).trim() : null,
          season: seasonLine(perf.player_id, perf.game_key, perf.game_score),
          opponent_name: g ? (isHome ? g.away_team : g.home_team) : null,
          game_result:
            myScore != null && oppScore != null
              ? `${myScore > oppScore ? "W" : myScore < oppScore ? "L" : "T"} ${myScore}-${oppScore}`
              : null,
        };
      });

      return res.json({ league: { name: name || slug, leagueNames }, weekStart, weeks, awards });
    } catch (err: any) {
      console.error("[WeeklyAwards] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // League leaders: per-game season leaders for players or teams in one public competition
  // (and its child competitions), for the Swish Social leaders cards.
  type LeaderCategory = {
    key: string;
    label: string;
    title: string;
    short: string;
    lowerIsBetter?: boolean;
    col?: string; // per-game average of this column
    made?: string; // percentage categories: made / attempted
    att?: string;
    minAtt?: number;
    /** Percentage categories: attempts required per game of the league's longest-playing player, so a few makes can't top the list. */
    minAttPerGame?: number;
    signed?: boolean;
  };
  const PLAYER_LEADER_CATEGORIES: LeaderCategory[] = [
    { key: "pts", title: "Points Per Game", label: "Points", short: "PPG", col: "spoints" },
    { key: "reb", title: "Rebounds Per Game", label: "Rebounds", short: "RPG", col: "sreboundstotal" },
    { key: "ast", title: "Assists Per Game", label: "Assists", short: "APG", col: "sassists" },
    { key: "stl", title: "Steals Per Game", label: "Steals", short: "SPG", col: "ssteals" },
    { key: "blk", title: "Blocks Per Game", label: "Blocks", short: "BPG", col: "sblocks" },
    { key: "tpm", title: "3-Pointers Made Per Game", label: "3-Pointers Made", short: "3PM", col: "sthreepointersmade" },
    { key: "facilitator", title: "Facilitator", label: "Facilitator (assists minus bad passes)", short: "NET AST", signed: true },
    { key: "fg_pct", title: "Field Goal Percentage", label: "Field Goal %", short: "FG%", made: "sfieldgoalsmade", att: "sfieldgoalsattempted", minAtt: 5, minAttPerGame: 4 },
    { key: "tp_pct", title: "3-Point Percentage", label: "3-Point %", short: "3P%", made: "sthreepointersmade", att: "sthreepointersattempted", minAtt: 5, minAttPerGame: 3 },
    { key: "ft_pct", title: "Free Throw Percentage", label: "Free Throw %", short: "FT%", made: "sfreethrowsmade", att: "sfreethrowsattempted", minAtt: 5, minAttPerGame: 2 },
  ];
  const TEAM_LEADER_CATEGORIES: LeaderCategory[] = [
    { key: "pts", title: "Points Scored Per Game", label: "Points Scored", short: "PPG", col: "tot_spoints" },
    { key: "opp", title: "Points Allowed Per Game", label: "Points Allowed", short: "OPP", lowerIsBetter: true },
    { key: "diff", title: "Point Differential Per Game", label: "Point Differential", short: "DIFF", signed: true },
    { key: "reb", title: "Rebounds Per Game", label: "Rebounds", short: "RPG", col: "tot_sreboundstotal" },
    { key: "ast", title: "Assists Per Game", label: "Assists", short: "APG", col: "tot_sassists" },
    { key: "stl", title: "Steals Per Game", label: "Steals", short: "SPG", col: "tot_ssteals" },
    { key: "blk", title: "Blocks Per Game", label: "Blocks", short: "BPG", col: "tot_sblocks" },
    { key: "tov", title: "Fewest Turnovers Per Game", label: "Fewest Turnovers", short: "TOV", lowerIsBetter: true, col: "tot_sturnovers" },
    { key: "fg_pct", title: "Field Goal Percentage", label: "Field Goal %", short: "FG%", made: "tot_sfieldgoalsmade", att: "tot_sfieldgoalsattempted", minAtt: 1 },
    { key: "tp_pct", title: "3-Point Percentage", label: "3-Point %", short: "3P%", made: "tot_sthreepointersmade", att: "tot_sthreepointersattempted", minAtt: 1 },
    { key: "ft_pct", title: "Free Throw Percentage", label: "Free Throw %", short: "FT%", made: "tot_sfreethrowsmade", att: "tot_sfreethrowsattempted", minAtt: 1 },
  ];

  async function fetchAllLeagueRows(
    table: string,
    columns: string,
    leagueIds: string[],
    narrow: (query: any) => any = (query) => query,
  ): Promise<Record<string, any>[]> {
    const out: Record<string, any>[] = [];
    for (let from = 0; from < 60000; from += 1000) {
      const { data, error } = await narrow(supabaseAdmin.from(table).select(columns).in("league_id", leagueIds))
        .order("id")
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...((data || []) as unknown as Record<string, any>[]));
      if ((data?.length || 0) < 1000) break;
    }
    return out;
  }

  const minutesPlayed = (v: unknown): number => {
    if (typeof v === "number") return v;
    const m = /^(\d+):(\d+)/.exec(String(v ?? ""));
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  };

  const shirtKey = (gameKey: unknown, teamId: unknown, shirt: unknown) => `${gameKey}|${teamId}|${String(shirt ?? "").trim()}`;

  // Bad-pass turnovers by game, team and shirt. The play-by-play's own player_id often points at
  // a different record of the same player than the box score does; the shirt within a game does not.
  async function fetchBadPasses(leagueIds: string[]) {
    const events = await fetchAllLeagueRows("live_events", "game_key, team_id, shirt_number, action_number, sub_type", leagueIds, (q) =>
      q.eq("action_type", "turnover"),
    );
    const games = new Set<string>();
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    for (const e of events) {
      games.add(e.game_key);
      const eventKey = `${e.game_key}|${e.action_number}`;
      if (String(e.sub_type).toLowerCase() !== "badpass" || seen.has(eventKey)) continue;
      seen.add(eventKey);
      const key = shirtKey(e.game_key, e.team_id, e.shirt_number);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { games, counts };
  }

  app.get("/api/league/:slug/leaders", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const kind = req.query.kind === "team" ? "team" : "player";
      const family = await resolvePublicLeagueFamily(slug, "LeagueLeaders");
      if (!family) return res.status(404).json({ error: "League not found or not public" });
      const { leagueIds, name } = family;

      const categories = kind === "team" ? TEAM_LEADER_CATEGORIES : PLAYER_LEADER_CATEGORIES;
      const category = categories.find((c) => c.key === req.query.category) ?? categories[0];
      const limit = Math.max(1, Math.min(10, Number(req.query.limit) || 5));
      const categoryList = categories.map(({ key, label, title, short, lowerIsBetter }) => ({ key, label, title, short, lowerIsBetter: !!lowerIsBetter }));

      type Agg = { id: string; name: string; team_name: string | null; team_id: string | null; league_id: string; games: number; sums: Record<string, number> };
      const aggs = new Map<string, Agg>();
      const bump = (id: string, seed: Omit<Agg, "games" | "sums">, values: Record<string, number>) => {
        let a = aggs.get(id);
        if (!a) aggs.set(id, (a = { ...seed, games: 0, sums: {} }));
        a.games += 1;
        a.team_name = seed.team_name ?? a.team_name;
        for (const [k, v] of Object.entries(values)) a.sums[k] = (a.sums[k] || 0) + v;
      };
      const num = (v: unknown) => Number(v) || 0;

      let gamesCounted = 0;
      if (kind === "player") {
        const cols = ["player_id", "full_name", "team_id", "team_name", "league_id", "game_key", "sminutes", "spoints", "sreboundstotal", "sassists", "ssteals", "sblocks", "sthreepointersmade", "sthreepointersattempted", "sfieldgoalsmade", "sfieldgoalsattempted", "sfreethrowsmade", "sfreethrowsattempted"];
        const rows = await fetchAllLeagueRows("player_stats", [...cols, "shirtnumber"].join(","), leagueIds);
        // Bad passes come from the play-by-play, so only games that have one count, or assists
        // would be measured over games with no bad passes to take off them.
        const badPasses = category.key === "facilitator" ? await fetchBadPasses(leagueIds) : null;
        gamesCounted = new Set(rows.map((r) => r.game_key).filter((g) => !badPasses || badPasses.games.has(g))).size;
        // A box score can carry the same player twice; count each player once per game.
        const seenPlayerGames = new Set<string>();
        for (const r of rows) {
          if (!r.player_id) continue;
          if (badPasses && !badPasses.games.has(r.game_key)) continue;
          const playerGame = `${r.player_id}|${r.game_key}`;
          if (seenPlayerGames.has(playerGame)) continue;
          seenPlayerGames.add(playerGame);
          const played = minutesPlayed(r.sminutes) > 0 || cols.slice(7).some((c) => num(r[c]) > 0);
          if (!played) continue;
          const values: Record<string, number> = {};
          for (const c of cols.slice(7)) values[c] = num(r[c]);
          if (badPasses) values.badPasses = badPasses.counts.get(shirtKey(r.game_key, r.team_id, r.shirtnumber)) ?? 0;
          bump(r.player_id, { id: r.player_id, name: r.full_name, team_name: r.team_name, team_id: r.team_id, league_id: r.league_id }, values);
        }
      } else {
        const cols = ["team_id", "name", "league_id", "game_key", "tot_spoints", "tot_sreboundstotal", "tot_sassists", "tot_ssteals", "tot_sblocks", "tot_sturnovers", "tot_sfieldgoalsmade", "tot_sfieldgoalsattempted", "tot_sthreepointersmade", "tot_sthreepointersattempted", "tot_sfreethrowsmade", "tot_sfreethrowsattempted"];
        const rows = await fetchAllLeagueRows("team_stats", cols.join(","), leagueIds);
        gamesCounted = new Set(rows.map((r) => r.game_key)).size;
        const byGame = new Map<string, Record<string, any>[]>();
        for (const r of rows) byGame.set(r.game_key, [...(byGame.get(r.game_key) || []), r]);
        for (const r of rows) {
          const id = r.team_id || r.name;
          if (!id) continue;
          const values: Record<string, number> = {};
          for (const c of cols.slice(4)) values[c] = num(r[c]);
          const opponent = (byGame.get(r.game_key) || []).find((o) => o !== r);
          if (opponent) {
            values.opp = num(opponent.tot_spoints);
            values.oppGames = 1;
          }
          bump(id, { id, name: r.name, team_name: r.name, team_id: r.team_id, league_id: r.league_id }, values);
        }
      }

      const maxGames = Math.max(0, ...Array.from(aggs.values()).map((a) => a.games));
      const requestedMin = Number(req.query.minGames);
      const minGames = Number.isFinite(requestedMin) && requestedMin >= 1 ? Math.floor(requestedMin) : Math.max(1, Math.ceil(maxGames * 0.5));

      // Players' percentage categories also need enough attempts that a handful of makes can't lead the league.
      const minAttempts =
        kind === "player" && category.made ? Math.max(category.minAtt ?? 1, Math.ceil(maxGames * (category.minAttPerGame ?? 0))) : null;

      const scored: { agg: Agg; value: number; display: string }[] = [];
      for (const a of Array.from(aggs.values())) {
        if (a.games < minGames) continue;
        let value: number | null = null;
        if (category.made && category.att) {
          const att = a.sums[category.att] || 0;
          if (att >= (minAttempts ?? category.minAtt ?? 1)) value = ((a.sums[category.made] || 0) / att) * 100;
        } else if (category.key === "opp") {
          const g = a.sums.oppGames || 0;
          if (g > 0) value = (a.sums.opp || 0) / g;
        } else if (category.key === "diff") {
          const g = a.sums.oppGames || 0;
          if (g > 0) value = ((a.sums.tot_spoints || 0) - (a.sums.opp || 0)) / g;
        } else if (category.key === "facilitator") {
          value = ((a.sums.sassists || 0) - (a.sums.badPasses || 0)) / a.games;
        } else if (category.col) {
          value = (a.sums[category.col] || 0) / a.games;
        }
        if (value == null || !Number.isFinite(value)) continue;
        const display = category.made ? `${value.toFixed(1)}%` : category.signed ? `${value > 0 ? "+" : ""}${value.toFixed(1)}` : value.toFixed(1);
        scored.push({ agg: a, value, display });
      }
      scored.sort((x, y) => (category.lowerIsBetter ? x.value - y.value : y.value - x.value) || y.agg.games - x.agg.games);
      const top = scored.slice(0, limit);

      // Players: canonical name and photo (borrowing another record's photo of the same name if needed).
      const playerInfo = new Map<string, any>();
      const borrowed = new Map<string, { photo_path: string; photo_focus_y: number | null }>();
      if (kind === "player" && top.length > 0) {
        const { data: playerRows } = await supabaseAdmin
          .from("players")
          .select("id, full_name, photo_path, photo_focus_y")
          .in("id", top.map((t) => t.agg.id));
        for (const p of playerRows || []) playerInfo.set(p.id, p);
        const needPhoto = top.map((t) => playerInfo.get(t.agg.id)).filter((p) => p && !p.photo_path).map((p) => p.full_name);
        if (needPhoto.length > 0) {
          const { data: sameName } = await supabaseAdmin
            .from("players")
            .select("full_name, photo_path, photo_focus_y")
            .in("full_name", needPhoto)
            .not("photo_path", "is", null);
          for (const p of (sameName || []) as any[]) {
            const key = String(p.full_name).toLowerCase();
            if (p.photo_path && !borrowed.has(key)) borrowed.set(key, p);
          }
        }
      }
      const photoUrl = (path: string | null | undefined) =>
        path ? supabaseAdmin.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;

      const leaders = top.map(({ agg, value, display }, i) => {
        const info = playerInfo.get(agg.id);
        const fullName = kind === "player" ? formatCanonicalPlayerName(info?.full_name || agg.name) : agg.name;
        const borrow = info && !info.photo_path ? borrowed.get(String(info.full_name).toLowerCase()) : undefined;
        return {
          rank: i + 1,
          id: agg.id,
          name: fullName,
          team_name: agg.team_name,
          team_id: agg.team_id,
          league_id: agg.league_id,
          games: agg.games,
          value: Math.round(value * 100) / 100,
          display,
          detail:
            category.key === "facilitator"
              ? `${((agg.sums.sassists || 0) / agg.games).toFixed(1)} AST  ·  ${((agg.sums.badPasses || 0) / agg.games).toFixed(1)} BAD PASSES`
              : null,
          photoUrl: kind === "player" ? photoUrl(info?.photo_path || borrow?.photo_path) : null,
          photoFocusY: info?.photo_path ? info?.photo_focus_y ?? 50 : borrow?.photo_focus_y ?? 50,
        };
      });

      return res.json({
        league: { name: name || slug },
        kind,
        category: { key: category.key, label: category.label, title: category.title, short: category.short, lowerIsBetter: !!category.lowerIsBetter },
        categories: categoryList,
        minGames,
        minAttempts,
        maxGames,
        gamesCounted,
        leaders,
      });
    } catch (err: any) {
      console.error("[LeagueLeaders] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Single-game records: the biggest one-game totals in a public competition (and its child
  // competitions), one box-score column at a time, for the Swish Social records cards.
  const RECORD_CATEGORIES: { key: string; label: string; title: string; short: string; col: string }[] = [
    { key: "pts", label: "Points", title: "Most Points in a Game", short: "PTS", col: "spoints" },
    { key: "reb", label: "Rebounds", title: "Most Rebounds in a Game", short: "REB", col: "sreboundstotal" },
    { key: "oreb", label: "Offensive Rebounds", title: "Most Offensive Rebounds in a Game", short: "OREB", col: "sreboundsoffensive" },
    { key: "dreb", label: "Defensive Rebounds", title: "Most Defensive Rebounds in a Game", short: "DREB", col: "sreboundsdefensive" },
    { key: "ast", label: "Assists", title: "Most Assists in a Game", short: "AST", col: "sassists" },
    { key: "stl", label: "Steals", title: "Most Steals in a Game", short: "STL", col: "ssteals" },
    { key: "blk", label: "Blocks", title: "Most Blocks in a Game", short: "BLK", col: "sblocks" },
    { key: "tpm", label: "3-Pointers Made", title: "Most 3-Pointers in a Game", short: "3PM", col: "sthreepointersmade" },
    { key: "fgm", label: "Field Goals Made", title: "Most Field Goals in a Game", short: "FGM", col: "sfieldgoalsmade" },
    { key: "ftm", label: "Free Throws Made", title: "Most Free Throws in a Game", short: "FTM", col: "sfreethrowsmade" },
  ];

  app.get("/api/league/:slug/records", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const family = await resolvePublicLeagueFamily(slug, "LeagueRecords");
      if (!family) return res.status(404).json({ error: "League not found or not public" });
      const { leagueIds, name } = family;

      const category = RECORD_CATEGORIES.find((c) => c.key === req.query.category) ?? RECORD_CATEGORIES[0];
      const limit = Math.max(1, Math.min(10, Number(req.query.limit) || 5));
      const categoryList = RECORD_CATEGORIES.map(({ key, label, title, short }) => ({ key, label, title, short }));

      const rows = await fetchAllLeagueRows(
        "player_stats",
        ["player_id", "full_name", "team_id", "team_name", "league_id", "game_key", category.col].join(","),
        leagueIds,
      );
      const gamesCounted = new Set(rows.map((r) => r.game_key)).size;

      // A box score can carry the same player twice; count each player once per game.
      const best = new Map<string, Record<string, any>>();
      for (const r of rows) {
        const value = Number(r[category.col]) || 0;
        if (!r.player_id || !r.game_key || value <= 0) continue;
        const playerGame = `${r.player_id}|${r.game_key}`;
        const seen = best.get(playerGame);
        if (!seen || value > (Number(seen[category.col]) || 0)) best.set(playerGame, r);
      }
      const sorted = Array.from(best.values()).sort((a, b) => (Number(b[category.col]) || 0) - (Number(a[category.col]) || 0));
      const recordValue = sorted.length ? Number(sorted[0][category.col]) || 0 : 0;
      const tiedForRecord = sorted.filter((r) => (Number(r[category.col]) || 0) === recordValue).length;
      // Everyone who shares the record, plus the next best up to the limit.
      const top = sorted.slice(0, Math.max(limit, tiedForRecord));

      const playerIds = Array.from(new Set(top.map((r) => r.player_id)));
      const gameKeys = Array.from(new Set(top.map((r) => r.game_key)));
      const [playersResp, gamesResp] = await Promise.all([
        playerIds.length
          ? supabaseAdmin.from("players").select("id, full_name, photo_path, photo_focus_y").in("id", playerIds)
          : Promise.resolve({ data: [] as any[] }),
        gameKeys.length
          ? supabaseAdmin.from("v_game_results").select("game_key,match_time,home_team,away_team,home_score,away_score").in("game_key", gameKeys)
          : Promise.resolve({ data: [] as any[] }),
      ]);
      const playerById = new Map<string, any>((playersResp.data || []).map((p: any) => [p.id, p]));
      const gameByKey = new Map<string, any>((gamesResp.data || []).map((g: any) => [g.game_key, g]));

      // Players without their own photo borrow one from another record with the same name.
      const borrowed = new Map<string, { photo_path: string; photo_focus_y: number | null }>();
      const needPhoto = Array.from(playerById.values()).filter((p) => !p.photo_path).map((p) => p.full_name);
      if (needPhoto.length > 0) {
        const { data: sameName } = await supabaseAdmin
          .from("players")
          .select("full_name, photo_path, photo_focus_y")
          .in("full_name", needPhoto)
          .not("photo_path", "is", null);
        for (const p of (sameName || []) as any[]) {
          const key = String(p.full_name).toLowerCase();
          if (p.photo_path && !borrowed.has(key)) borrowed.set(key, p);
        }
      }
      const photoUrl = (path: string | null | undefined) =>
        path ? supabaseAdmin.storage.from("player-photos").getPublicUrl(path).data.publicUrl : null;

      const records = top.map((r) => {
        const info = playerById.get(r.player_id);
        const borrow = info && !info.photo_path ? borrowed.get(String(info.full_name).toLowerCase()) : undefined;
        const value = Number(r[category.col]) || 0;
        const g = gameByKey.get(r.game_key);
        const isHome = !!(g?.home_team && r.team_name && g.home_team.toLowerCase() === String(r.team_name).toLowerCase());
        const myScore = g ? (isHome ? g.home_score : g.away_score) : null;
        const oppScore = g ? (isHome ? g.away_score : g.home_score) : null;
        return {
          rank: sorted.findIndex((s) => (Number(s[category.col]) || 0) === value) + 1,
          id: r.player_id,
          name: formatCanonicalPlayerName(info?.full_name || r.full_name),
          team_name: r.team_name,
          team_id: r.team_id,
          league_id: r.league_id,
          game_key: r.game_key,
          game_date: g?.match_time ?? null,
          opponent_name: g ? (isHome ? g.away_team : g.home_team) : null,
          game_result:
            myScore != null && oppScore != null
              ? `${myScore > oppScore ? "W" : myScore < oppScore ? "L" : "T"} ${myScore}-${oppScore}`
              : null,
          value,
          photoUrl: photoUrl(info?.photo_path || borrow?.photo_path),
          photoFocusY: info?.photo_path ? info?.photo_focus_y ?? 50 : borrow?.photo_focus_y ?? 50,
        };
      });

      return res.json({
        league: { name: name || slug },
        category: categoryList.find((c) => c.key === category.key),
        categories: categoryList,
        gamesCounted,
        tiedForRecord,
        records,
      });
    } catch (err: any) {
      console.error("[LeagueRecords] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Team landscape: every team's season numbers for the Swish Social scatter cards, which plot
  // one against another (offence against defence, pace against three-point rate, and so on).
  // Possessions are estimated from the box score and shared between the two teams in a game,
  // so both sides of a game are measured over the same number. Formulas match formComparison.ts.
  app.get("/api/league/:slug/landscape", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const family = await resolvePublicLeagueFamily(slug, "LeagueLandscape");
      if (!family) return res.status(404).json({ error: "League not found or not public" });
      const { leagueIds, name, leagueNames } = family;

      const STATS = {
        pts: "tot_spoints",
        fga: "tot_sfieldgoalsattempted",
        fgm: "tot_sfieldgoalsmade",
        tpa: "tot_sthreepointersattempted",
        tpm: "tot_sthreepointersmade",
        fta: "tot_sfreethrowsattempted",
        oreb: "tot_sreboundsoffensive",
        dreb: "tot_sreboundsdefensive",
        tov: "tot_sturnovers",
        paint: "tot_spointsinthepaint",
        fastbreak: "tot_spointsfastbreak",
        offTov: "tot_spointsfromturnovers",
        bench: "tot_sbenchpoints",
      } as const;
      type Stat = keyof typeof STATS;
      type Line = Record<Stat, number>;
      const STAT_KEYS = Object.keys(STATS) as Stat[];
      const num = (v: unknown) => Number(v) || 0;
      const emptyLine = () => Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Line;
      const lineOf = (r: Record<string, any>) => Object.fromEntries(STAT_KEYS.map((k) => [k, num(r[STATS[k]])])) as Line;
      const add = (into: Line, from: Line) => STAT_KEYS.forEach((k) => (into[k] += from[k]));
      const possessions = (l: Line) => l.fga + 0.44 * l.fta - l.oreb + l.tov;
      // Game length from the box score's team minutes, e.g. "199:60" (regulation) or
      // "249:60" (two overtimes): five players' minutes summed, seconds sometimes 60.
      // Falls back to 40 when the feed leaves it out or it makes no sense.
      const gameMinutes = (...values: unknown[]) => {
        for (const v of values) {
          if (v == null || v === "") continue;
          const [m, s = "0"] = String(v).split(":");
          const game = (Number(m) + Number(s) / 60) / 5;
          if (Number.isFinite(game) && game >= 35 && game <= 80) return game;
        }
        return 40;
      };

      const rows = await fetchAllLeagueRows("team_stats", ["team_id", "name", "league_id", "game_key", "tot_sminutes", ...Object.values(STATS)].join(","), leagueIds);
      const byGame = new Map<string, Record<string, any>[]>();
      for (const r of rows) byGame.set(r.game_key, [...(byGame.get(r.game_key) || []), r]);

      type Agg = { id: string; name: string; team_id: string | null; league_id: string; games: number; poss: number; mins: number; own: Line; opp: Line };
      const aggs = new Map<string, Agg>();
      const league = { games: 0, poss: 0, mins: 0, own: emptyLine() };
      let gamesCounted = 0;
      for (const pair of Array.from(byGame.values())) {
        // A game only counts once both box scores are in and it has actually been played.
        if (pair.length !== 2) continue;
        const lines = [lineOf(pair[0]), lineOf(pair[1])];
        const poss = (possessions(lines[0]) + possessions(lines[1])) / 2;
        if (poss < 20 || lines[0].pts + lines[1].pts <= 0) continue;
        const mins = gameMinutes(pair[0].tot_sminutes, pair[1].tot_sminutes);
        gamesCounted += 1;
        pair.forEach((r, i) => {
          const id = r.team_id || r.name;
          if (!id) return;
          let a = aggs.get(id);
          if (!a) aggs.set(id, (a = { id, name: r.name, team_id: r.team_id, league_id: r.league_id, games: 0, poss: 0, mins: 0, own: emptyLine(), opp: emptyLine() }));
          a.games += 1;
          a.name = r.name ?? a.name;
          a.poss += poss;
          a.mins += mins;
          add(a.own, lines[i]);
          add(a.opp, lines[1 - i]);
          league.games += 1;
          league.poss += poss;
          league.mins += mins;
          add(league.own, lines[i]);
        });
      }

      // Some feeds leave the scoring breakdowns empty; a stat nobody has is not recorded, rather than zero.
      const recorded = (k: Stat) => league.own[k] > 0;
      const round1 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
      const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
      const metricsOf = (own: Line, opp: Line, games: number, poss: number, mins: number) => {
        const perGame = (k: Stat) => (games > 0 && recorded(k) ? own[k] / games : null);
        const ortg = poss > 0 ? (100 * own.pts) / poss : null;
        const drtg = poss > 0 ? (100 * opp.pts) / poss : null;
        const raw: Record<string, number | null> = {
          ortg,
          drtg,
          net: ortg != null && drtg != null ? ortg - drtg : null,
          // Per 40 minutes, so overtime games don't make a team look faster than it is.
          pace: mins > 0 ? (40 * poss) / mins : null,
          margin: games > 0 ? (own.pts - opp.pts) / games : null,
          efg: pct(own.fgm + 0.5 * own.tpm, own.fga),
          oppEfg: pct(opp.fgm + 0.5 * opp.tpm, opp.fga),
          tovPct: pct(own.tov, own.fga + 0.44 * own.fta + own.tov),
          forcedTovPct: pct(opp.tov, opp.fga + 0.44 * opp.fta + opp.tov),
          orebPct: pct(own.oreb, own.oreb + opp.dreb),
          drebPct: pct(own.dreb, own.dreb + opp.oreb),
          threeRate: pct(own.tpa, own.fga),
          threePct: pct(own.tpm, own.tpa),
          threeAttPg: perGame("tpa"),
          threeMadePg: perGame("tpm"),
          paintPpg: perGame("paint"),
          fastbreakPpg: perGame("fastbreak"),
          offTovPpg: perGame("offTov"),
          benchPpg: perGame("bench"),
        };
        return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, round1(v)]));
      };

      const all = Array.from(aggs.values());
      const maxGames = Math.max(0, ...all.map((a) => a.games));
      const requestedMin = Number(req.query.minGames);
      const minGames = Number.isFinite(requestedMin) && requestedMin >= 1 ? Math.floor(requestedMin) : Math.max(1, Math.ceil(maxGames * 0.5));

      const teams = all
        .filter((a) => a.games >= minGames && a.poss > 0)
        .map((a) => ({ id: a.id, name: a.name, team_id: a.team_id, league_id: a.league_id, games: a.games, metrics: metricsOf(a.own, a.opp, a.games, a.poss, a.mins) }))
        .sort((x, y) => (y.metrics.net ?? 0) - (x.metrics.net ?? 0) || y.games - x.games);

      // The crosshairs: the league as one team playing itself, so every game counts once on each side.
      const averages = metricsOf(league.own, league.own, league.games, league.poss, league.mins);

      // Pools or conferences entered as child competitions, so a card can show one at a time.
      const groups = leagueIds
        .filter((id) => teams.some((t) => t.league_id === id))
        .map((id) => ({ id, name: leagueNames[id] || name || slug }));

      return res.json({
        league: { name: name || slug },
        averages,
        minGames,
        maxGames,
        gamesCounted,
        groups: groups.length > 1 ? groups : [],
        teams,
      });
    } catch (err: any) {
      console.error("[LeagueLandscape] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Reels: one side of the game across a league (comebacks, close games, quarters, style,
  // blown leads), then one team up close. All of it is sums over the play-by-play, read once
  // per competition and kept for ten minutes, so moving between topics and teams is quick.
  // See shared/reelGames.ts.
  const REEL_TOPICS: ReelTopic[] = ["comebacks", "blown", "closing", "quarters", "style"];
  const reelCache = new Map<string, { at: number; data: Promise<{ games: TeamGame[]; meta: ReelMeta; latest: string | null; name: string; groups: { id: string; name: string }[] }> }>();

  async function loadReelGames(slug: string) {
    const family = await resolvePublicLeagueFamily(slug, "Reels");
    if (!family) return null;
    const key = family.leagueIds.slice().sort().join(",");
    const hit = reelCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
    const data = (async () => {
      const statRows = await fetchAllLeagueRows("team_stats", "team_id, name, league_id, game_key", family.leagueIds);
      const names: Record<string, string> = {};
      const leagues: Record<string, string> = {};
      for (const r of statRows) {
        if (!r.team_id) continue;
        if (r.name && !names[r.team_id]) names[r.team_id] = r.name;
        if (r.league_id && !leagues[r.team_id]) leagues[r.team_id] = r.league_id;
      }
      const keys = Array.from(new Set(statRows.map((r) => r.game_key).filter(Boolean))) as string[];

      const dates: Record<string, string | null> = {};
      const live = new Set<string>();
      for (let i = 0; i < keys.length; i += 300) {
        const { data: rows } = await supabaseAdmin.from("game_schedule").select("game_key,status,matchtime").in("game_key", keys.slice(i, i + 300));
        for (const s of (rows || []) as { game_key: string | null; status: string | null; matchtime: string | null }[]) {
          if (!s.game_key) continue;
          dates[s.game_key] = s.matchtime;
          if (isHomeCurrentLive(s.status, s.matchtime)) live.add(s.game_key);
        }
      }
      const finished = keys.filter((k) => !live.has(k));

      // live_events has no league index, so rows come by game (which is indexed), a few games at a time.
      const chunks: string[][] = [];
      for (let i = 0; i < finished.length; i += 8) chunks.push(finished.slice(i, i + 8));
      const events: ReelEvent[] = [];
      for (let i = 0; i < chunks.length; i += 6) {
        const batch = await Promise.all(
          chunks.slice(i, i + 6).map(async (chunk) => {
            const rows: ReelEvent[] = [];
            for (let from = 0; from < 30000; from += 1000) {
              const { data: page, error } = await supabaseAdmin
                .from("live_events")
                .select("game_key, action_number, team_no, team_id, period, period_type, clock, action_type, sub_type, qualifiers, success, score, player_name")
                .in("game_key", chunk)
                .order("game_key")
                .order("action_number")
                .range(from, from + 999);
              if (error) throw new Error(error.message);
              rows.push(...((page || []) as ReelEvent[]));
              if ((page?.length || 0) < 1000) break;
            }
            return rows;
          }),
        );
        batch.forEach((rows) => events.push(...rows));
      }
      const games = readGames(events, dates);
      const played = games.map((g) => g.date).filter(Boolean) as string[];
      const latest = played.sort().pop() ?? null;
      const groups = family.leagueIds
        .filter((id) => games.some((g) => leagues[g.teamId] === id))
        .map((id) => ({ id, name: family.leagueNames[id] || family.name || slug }));
      return { games, meta: { names, leagues, dates }, latest, name: family.name || slug, groups: groups.length > 1 ? groups : [] };
    })();
    reelCache.set(key, { at: Date.now(), data });
    data.catch(() => reelCache.delete(key));
    return data;
  }

  const reelParams = (req: Request) => {
    const topic = REEL_TOPICS.includes(req.query.topic as ReelTopic) ? (req.query.topic as ReelTopic) : "comebacks";
    const requested = Number(req.query.deficit);
    const deficit = Number.isFinite(requested) && requested >= 3 && requested <= 40 ? Math.floor(requested) : 10;
    return { topic, deficit };
  };

  app.get("/api/league/:slug/reels", async (req: Request, res: Response) => {
    try {
      const loaded = await loadReelGames(req.params.slug);
      if (!loaded) return res.status(404).json({ error: "League not found or not public" });
      const { topic, deficit } = reelParams(req);
      const { games, meta, latest, name, groups } = loaded;
      return res.json({ league: { name }, groups, latestGameAt: latest, ...leagueReel(topic, games, meta, deficit) });
    } catch (err: any) {
      console.error("[Reels] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.get("/api/league/:slug/reels/:teamId", async (req: Request, res: Response) => {
    try {
      const loaded = await loadReelGames(req.params.slug);
      if (!loaded) return res.status(404).json({ error: "League not found or not public" });
      const { topic, deficit } = reelParams(req);
      const dive = teamDive(topic, loaded.games, loaded.meta, req.params.teamId, deficit);
      if (!dive) return res.status(404).json({ error: "Team not found in this competition" });
      return res.json(dive);
    } catch (err: any) {
      console.error("[Reels] team error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Player landscape: every regular's season numbers, for the league page's scatter charts that
  // plot one per-game figure against another. Players count once they've played enough of the
  // games and minutes to say something; percentages need enough attempts behind them.
  app.get("/api/league/:slug/player-landscape", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const family = await resolvePublicLeagueFamily(slug, "PlayerLandscape");
      if (!family) return res.status(404).json({ error: "League not found or not public" });
      const { leagueIds, name } = family;

      const STATS = {
        pts: "spoints",
        fga: "sfieldgoalsattempted",
        fgm: "sfieldgoalsmade",
        tpa: "sthreepointersattempted",
        tpm: "sthreepointersmade",
        fta: "sfreethrowsattempted",
        oreb: "sreboundsoffensive",
        dreb: "sreboundsdefensive",
        ast: "sassists",
        stl: "ssteals",
        blk: "sblocks",
        tov: "sturnovers",
      } as const;
      type Stat = keyof typeof STATS;
      const STAT_KEYS = Object.keys(STATS) as Stat[];
      const num = (v: unknown) => Number(v) || 0;

      const rows = await fetchAllLeagueRows(
        "player_stats",
        ["player_id", "full_name", "team_id", "team_name", "league_id", "game_key", "sminutes", ...Object.values(STATS)].join(","),
        leagueIds,
      );

      type Agg = { id: string; name: string; team_id: string | null; team_name: string; league_id: string; games: number; secs: number; sums: Record<Stat, number> };
      const aggs = new Map<string, Agg>();
      // A box score can carry the same player twice; count each player once per game.
      const seen = new Set<string>();
      for (const r of rows) {
        if (!r.player_id || seen.has(`${r.player_id}|${r.game_key}`)) continue;
        seen.add(`${r.player_id}|${r.game_key}`);
        const secs = minutesPlayed(r.sminutes);
        if (secs <= 0 && !STAT_KEYS.some((k) => num(r[STATS[k]]) > 0)) continue;
        let a = aggs.get(r.player_id);
        if (!a) {
          a = { id: r.player_id, name: r.full_name, team_id: r.team_id, team_name: r.team_name, league_id: r.league_id, games: 0, secs: 0, sums: Object.fromEntries(STAT_KEYS.map((k) => [k, 0])) as Record<Stat, number> };
          aggs.set(r.player_id, a);
        }
        a.games += 1;
        a.secs += secs;
        a.team_name = r.team_name ?? a.team_name;
        a.team_id = r.team_id ?? a.team_id;
        a.league_id = r.league_id ?? a.league_id;
        for (const k of STAT_KEYS) a.sums[k] += num(r[STATS[k]]);
      }

      // One name per team: box scores from different sources can spell the same team differently.
      const nameCounts = new Map<string, Map<string, number>>();
      for (const r of rows) {
        if (!r.team_id || !r.team_name) continue;
        const counts = nameCounts.get(r.team_id) ?? new Map<string, number>();
        counts.set(r.team_name, (counts.get(r.team_name) ?? 0) + 1);
        nameCounts.set(r.team_id, counts);
      }
      const all = Array.from(aggs.values());
      for (const a of all) {
        const counts = a.team_id ? nameCounts.get(a.team_id) : undefined;
        if (counts) a.team_name = Array.from(counts.entries()).sort((x, y) => y[1] - x[1])[0][0];
      }
      const maxGames = Math.max(0, ...all.map((a) => a.games));
      const requestedMin = Number(req.query.minGames);
      const minGames = Number.isFinite(requestedMin) && requestedMin >= 1 ? Math.floor(requestedMin) : Math.max(1, Math.ceil(maxGames * 0.4));
      // Feeds without minutes (secs all zero) can't be held to a minutes bar.
      const hasMinutes = all.some((a) => a.secs > 0);
      const MIN_MPG = 10;

      const round1 = (v: number | null) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
      const players = all
        .filter((a) => a.games >= minGames && (!hasMinutes || a.secs / 60 / a.games >= MIN_MPG))
        .map((a) => {
          const s = a.sums;
          const g = a.games;
          const shots = s.fga + 0.44 * s.fta;
          const raw: Record<string, number | null> = {
            ppg: s.pts / g,
            rpg: (s.oreb + s.dreb) / g,
            orebPg: s.oreb / g,
            drebPg: s.dreb / g,
            apg: s.ast / g,
            spg: s.stl / g,
            bpg: s.blk / g,
            tovPg: s.tov / g,
            mpg: hasMinutes ? a.secs / 60 / g : null,
            // Shooting numbers need at least two shots a game (one three a game for 3P%) to mean anything.
            tsPct: shots >= 2 * g ? (100 * s.pts) / (2 * shots) : null,
            efgPct: s.fga >= 2 * g ? (100 * (s.fgm + 0.5 * s.tpm)) / s.fga : null,
            threePct: s.tpa >= g ? (100 * s.tpm) / s.tpa : null,
            threeAttPg: s.tpa / g,
            astTo: s.ast + s.tov > 0 ? s.ast / Math.max(1, s.tov) : null,
          };
          return {
            id: a.id,
            name: a.name,
            team_id: a.team_id,
            team_name: a.team_name,
            league_id: a.league_id,
            games: g,
            metrics: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, round1(v)])),
          };
        });

      // Canonical names and profile slugs, so a dot can open the player's page.
      const info = new Map<string, { full_name: string | null; slug: string | null }>();
      const ids = players.map((p) => p.id);
      for (let i = 0; i < ids.length; i += 300) {
        const { data } = await supabaseAdmin.from("players").select("id, full_name, slug").in("id", ids.slice(i, i + 300));
        for (const p of (data || []) as any[]) info.set(p.id, p);
      }

      return res.json({
        league: { name: name || slug },
        minGames,
        maxGames,
        minMinutes: hasMinutes ? MIN_MPG : null,
        gamesCounted: new Set(rows.map((r) => r.game_key)).size,
        players: players.map((p) => {
          const fullName = formatCanonicalPlayerName(info.get(p.id)?.full_name || p.name || "Unknown");
          // Many player rows have no slug; the league page derives one from the name the same way.
          const slugFromName = fullName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
          return { ...p, name: fullName, slug: info.get(p.id)?.slug || slugFromName || null };
        }),
      });
    } catch (err: any) {
      console.error("[PlayerLandscape] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Competitions the signed-in admin/owner can use in Swish Social, including private ones the
  // browser's own query can't see because of row-level security.
  app.get("/api/social/competitions", async (req: Request, res: Response) => {
    try {
      const userId = await authenticateSupabaseUser(req);
      if (!userId) return res.status(401).json({ error: "Authentication required" });
      const { data: adminUser } = await supabaseAdmin.auth.admin.getUserById(userId);
      const isAdmin = adminUser?.user?.app_metadata?.role === "admin";
      let query = supabaseAdmin
        .from("competitions")
        .select("slug, name, is_public")
        .not("slug", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000);
      if (!isAdmin) query = query.or(`is_public.eq.true,user_id.eq.${userId},created_by.eq.${userId}`);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return res.json((data || []).filter((c) => c.slug && c.name));
    } catch (err: any) {
      console.error("[SocialCompetitions] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Best five-man units for one team, from the on-court stints. Admin tooling: a signed-in owner
  // or admin may also read a private competition.
  app.get("/api/league/:slug/lineups", async (req: Request, res: Response) => {
    try {
      const { slug } = req.params;
      const family = await resolvePublicLeagueFamily(slug, "Lineups", req);
      if (!family) return res.status(404).json({ error: "League not found or not accessible" });
      const { leagueIds, name } = family;

      const metric: LineupMetric = req.query.metric === "plusminus" || req.query.metric === "minutes" ? req.query.metric : "net";
      const minMinutes = Math.max(1, Math.min(30, Number(req.query.minMinutes) || 8));
      const limit = Math.max(1, Math.min(10, Number(req.query.limit) || 3));
      const requestedTeam = typeof req.query.team_id === "string" ? req.query.team_id : "";
      const requestedTeamName = typeof req.query.team_name === "string" ? req.query.team_name.slice(0, 120) : "";

      const result = await computeLineups({
        leagueIds,
        leagueName: name || slug,
        rootLeagueId: family.league_id,
        metric,
        minMinutes,
        limit,
        teamId: requestedTeam,
        teamName: requestedTeamName || undefined,
        formatName: formatCanonicalPlayerName,
        onlyReliable: req.query.onlyReliable !== "false",
      });
      return res.json(result);
    } catch (err: any) {
      console.error("[Lineups] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Swish+: every five-man unit, three-man group or pair a team has used, with the four factors.
  // Members only once Swish+ is on sale; admins only before then (see server/billing/plusAccess.ts).
  app.get("/api/league/:slug/lineups/explore", async (req: Request, res: Response) => {
    try {
      const access = await plusAccessFor(req);
      if (access === "hidden") return res.status(404).json({ error: "Not found" });
      if (access === "locked") return res.status(402).json({ error: "Lineups in full come with Swish+", locked: true });

      const family = await resolvePublicLeagueFamily(req.params.slug, "Lineups explorer", req);
      if (!family) return res.status(404).json({ error: "League not found or not accessible" });
      const teamName = typeof req.query.team_name === "string" ? req.query.team_name.slice(0, 120) : "";
      if (!teamName) return res.status(400).json({ error: "team_name is required" });
      const size = req.query.size === "1" ? 1 : req.query.size === "2" ? 2 : req.query.size === "3" ? 3 : 5;
      const minMinutes = Math.max(1, Math.min(200, Number(req.query.minMinutes) || 8));

      const result = await computeLineupCombos({
        leagueIds: family.leagueIds,
        leagueName: family.name || req.params.slug,
        rootLeagueId: family.league_id,
        teamName,
        size,
        minMinutes,
        formatName: formatCanonicalPlayerName,
      });
      res.setHeader("Cache-Control", "private, no-store");
      return res.json(result);
    } catch (err: any) {
      console.error("[Lineups explorer] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // Swish+: a team's clutch numbers (last five minutes of the final quarter and overtime, within
  // five points), its players in clutch time, and the competition's clutch table.
  app.get("/api/league/:slug/clutch", async (req: Request, res: Response) => {
    try {
      const access = await plusAccessFor(req);
      if (access === "hidden") return res.status(404).json({ error: "Not found" });
      if (access === "locked") return res.status(402).json({ error: "Clutch numbers come with Swish+", locked: true });

      const family = await resolvePublicLeagueFamily(req.params.slug, "Clutch", req);
      if (!family) return res.status(404).json({ error: "League not found or not accessible" });
      const teamName = typeof req.query.team_name === "string" ? req.query.team_name.slice(0, 120) : "";
      if (!teamName) return res.status(400).json({ error: "team_name is required" });

      const result = await computeTeamClutch({
        leagueIds: family.leagueIds,
        leagueName: family.name || req.params.slug,
        rootLeagueId: family.league_id,
        teamName,
        formatName: formatCanonicalPlayerName,
      });
      res.setHeader("Cache-Control", "private, no-store");
      return res.json(result);
    } catch (err: any) {
      console.error("[Clutch] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // How a competition appears on trading cards outside the homepage (player
  // profiles): ?ids=<league_id>,… → { [league_id]: { name, logo } }. The name
  // is the public competition it shows under (as on the homepage cards); the
  // logo is that competition's own, else its parent's, else its brand's.
  const COMPETITION_DISPLAY_TTL_MS = 10 * 60 * 1000;
  const competitionDisplayCache = new Map<string, { value: { name: string | null; logo: string | null }; at: number }>();
  app.get("/api/competition-display", async (req: Request, res: Response) => {
    const raw = typeof req.query.ids === "string" ? req.query.ids : "";
    const ids = Array.from(new Set(raw.split(",").map((id) => id.trim())))
      .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
      .slice(0, 20);
    const now = Date.now();
    const result: Record<string, { name: string | null; logo: string | null }> = {};
    const missing: string[] = [];
    for (const id of ids) {
      const hit = competitionDisplayCache.get(id);
      if (hit && now - hit.at < COMPETITION_DISPLAY_TTL_MS) result[id] = hit.value;
      else missing.push(id);
    }
    if (missing.length > 0) {
      try {
        const scope = await fetchHomeCompetitionScope();
        const displayIdFor = (id: string) => scope.sourceToDisplay.get(id)?.league_id ?? id;
        const logos = await resolveTrendingLeagueLogos(Array.from(new Set(missing.map(displayIdFor))));
        for (const id of missing) {
          const value = { name: scope.sourceToDisplay.get(id)?.name ?? null, logo: logos[displayIdFor(id)] ?? null };
          result[id] = value;
          competitionDisplayCache.set(id, { value, at: now });
        }
      } catch (err: any) {
        console.error("[CompetitionDisplay] lookup error", err.message);
        for (const id of missing) result[id] = { name: null, logo: null };
      }
    }
    return res.json(result);
  });

  // ── /teams directory ────────────────────────────────────────────────────────
  // Every club in the competitions the site shows publicly, once per club side
  // however many competitions it has played in (NBL's "… Senior Men I" and
  // BCB's plain name are the same club). Each club opens its team page in the
  // competition it played most recently. A few table reads, cached, since it
  // only changes when fixtures do.
  interface TeamsDirectoryCompetition {
    id: string;           // the public competition it's listed under
    name: string;
    slug: string;         // the competition its team page opens in
    teamName: string;     // the club's name in that competition
    lastPlayed: string | null;
    nextGame: string | null;
    games: number;
  }
  interface TeamsDirectoryClub {
    key: string;
    name: string;
    logo: string | null;
    competitions: TeamsDirectoryCompetition[];
    lastPlayed: string | null;
    nextGame: string | null;
    games: number;
  }
  interface TeamsDirectoryPayload {
    clubs: TeamsDirectoryClub[];
    competitions: Array<{ id: string; name: string; slug: string; logo: string | null; clubs: number }>;
  }

  const TEAMS_DIRECTORY_TTL_MS = 10 * 60 * 1000;
  let teamsDirectoryCache: { data: TeamsDirectoryPayload; at: number } | null = null;
  let teamsDirectoryInFlight: Promise<TeamsDirectoryPayload> | null = null;

  // Placeholder sides from exhibitions and parse slips ("Team White",
  // "14U Team 2", "Coach: …") aren't clubs anyone would look up.
  const isDirectoryClubName = (name: string) => {
    const n = name.trim();
    if (n.length < 3 || /^\d+$/.test(n) || n.includes(":")) return false;
    if (/^team(\s+\d+)?$/i.test(n) || /^(team\s+)?(black|white|red|blue|green|gold|diamond)$/i.test(n)) return false;
    if (/^(u\d{1,2}|\d{1,2}u|\d{1,2}\+)\s+team\b/i.test(n)) return false;
    return true;
  };

  // "Worcester Wolves Senior Men I" → "Worcester Wolves", "… Senior Women" → "… Women".
  const directoryClubName = (name: string) =>
    name
      .replace(/\s+Senior\s+Men\b/i, "")
      .replace(/\s+Senior\s+Women\b/i, " Women")
      .replace(/\s+I$/, "")
      .replace(/\s+/g, " ")
      .trim();

  // PostgREST caps a response at 1,000 rows, so read in pages.
  async function selectPaged(
    page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>,
  ): Promise<any[]> {
    const rows: any[] = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await page(from, from + 999);
      if (error) throw new Error(error.message);
      rows.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return rows;
  }

  async function buildTeamsDirectory(): Promise<TeamsDirectoryPayload> {
    const scope = await fetchHomeCompetitionScope();
    if (scope.sourceIds.length === 0) return { clubs: [], competitions: [] };
    // A women's competition's "London Lions" is its own club, apart from the men's.
    const sides = await getLeagueSides();

    const [teams, boxScores, schedule, { data: comps, error: compsError }, logoIndex] = await Promise.all([
      selectPaged((from, to) =>
        supabaseAdmin.from("teams").select("team_id, name, league_id, logo_url")
          .in("league_id", scope.sourceIds).order("team_id").range(from, to)),
      selectPaged((from, to) =>
        supabaseAdmin.from("team_stats").select("league_id, game_key, name, created_at")
          .in("league_id", scope.sourceIds).eq("is_public", true).not("game_key", "is", null)
          .order("id").range(from, to)),
      selectPaged((from, to) =>
        supabaseAdmin.from("game_schedule").select("league_id, game_key, matchtime, hometeam, awayteam")
          .in("league_id", scope.sourceIds).order("game_key").range(from, to)),
      supabaseAdmin.from("competitions").select("league_id, slug").in("league_id", scope.sourceIds),
      getLogoIndex(),
    ]);
    if (compsError) throw new Error(compsError.message);
    const slugById = new Map((comps || []).map((c: any) => [c.league_id as string, c.slug as string | null]));

    // Games each club side has played (box scores) and its next fixture, per
    // competition. Plenty of fixtures have no tip-off time and some
    // competitions have box scores but no schedule, so a played game takes
    // its date from the schedule when it's there, else from its import.
    type Activity = { last: number | null; next: number | null; games: number };
    const activity = new Map<string, Activity>();
    const touch = (leagueId: string, side: string) => {
      const id = `${leagueId}|${teamClubKey(sides.name(side, leagueId))}`;
      let a = activity.get(id);
      if (!a) activity.set(id, (a = { last: null, next: null, games: 0 }));
      return a;
    };
    const now = Date.now();
    const tipOff = new Map<string, number>();
    for (const game of schedule) {
      const at = game.matchtime ? Date.parse(game.matchtime) : NaN;
      if (Number.isFinite(at) && game.game_key) tipOff.set(`${game.league_id}|${game.game_key}`, at);
      for (const side of [game.hometeam, game.awayteam]) {
        if (!side) continue;
        const a = touch(game.league_id, side);
        if (Number.isFinite(at) && at > now && (a.next === null || at < a.next)) a.next = at;
      }
    }
    const counted = new Set<string>();
    for (const row of boxScores) {
      if (!row.name) continue;
      const id = `${row.league_id}|${row.game_key}|${teamClubKey(sides.name(row.name, row.league_id))}`;
      if (counted.has(id)) continue;
      counted.add(id);
      const a = touch(row.league_id, row.name);
      a.games += 1;
      const at = tipOff.get(`${row.league_id}|${row.game_key}`) ?? Date.parse(row.created_at);
      if (Number.isFinite(at) && (a.last === null || at > a.last)) a.last = at;
    }

    type Entry = { team: any; displayId: string; displayName: string; slug: string; act: Activity };
    const byClub = new Map<string, Entry[]>();
    for (const team of teams) {
      if (!team.name || !isDirectoryClubName(team.name)) continue;
      const display = scope.sourceToDisplay.get(team.league_id);
      const slug = slugById.get(team.league_id) || display?.slug;
      if (!display?.name || !slug) continue;
      const key = teamClubKey(sides.name(team.name, team.league_id));
      // A side with no fixtures has nothing to show on its page yet.
      const act = activity.get(`${team.league_id}|${key}`);
      if (!act) continue;
      const list = byClub.get(key) || [];
      list.push({ team, displayId: display.league_id, displayName: display.name, slug, act });
      byClub.set(key, list);
    }

    const recency = (a: Activity) => Math.max(a.last ?? 0, a.next ?? 0);
    const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
    const logoUrl = (file: string) => supabaseAdmin.storage.from("team-logos").getPublicUrl(file).data.publicUrl;

    const clubs: TeamsDirectoryClub[] = [];
    for (const [key, entries] of Array.from(byClub.entries())) {
      entries.sort((a, b) => recency(b.act) - recency(a.act));

      // One row per public competition, opening its most recent side, with
      // the games of every side it lists (a feed can split one competition).
      const competitions: TeamsDirectoryCompetition[] = [];
      const byDisplay = new Map<string, { row: TeamsDirectoryCompetition; last: number | null; next: number | null }>();
      for (const e of entries) {
        const existing = byDisplay.get(e.displayId);
        if (existing) {
          existing.row.games += e.act.games;
          if (e.act.last !== null && (existing.last === null || e.act.last > existing.last)) existing.last = e.act.last;
          if (e.act.next !== null && (existing.next === null || e.act.next < existing.next)) existing.next = e.act.next;
          continue;
        }
        const row: TeamsDirectoryCompetition = {
          id: e.displayId,
          name: e.displayName,
          slug: e.slug,
          teamName: e.team.name,
          lastPlayed: null,
          nextGame: null,
          games: e.act.games,
        };
        competitions.push(row);
        byDisplay.set(e.displayId, { row, last: e.act.last, next: e.act.next });
      }
      for (const { row, last, next } of Array.from(byDisplay.values())) {
        row.lastPlayed = iso(last);
        row.nextGame = iso(next);
      }

      // The name it goes by most, preferring its latest spelling on a tie.
      const tally = new Map<string, number>();
      for (const e of entries) {
        const n = directoryClubName(sides.name(e.team.name, e.team.league_id));
        tally.set(n, (tally.get(n) || 0) + 1);
      }
      const name = Array.from(tally.entries()).sort((a, b) => b[1] - a[1])[0][0];

      // Its own logo in its latest competition first, then any it has elsewhere.
      let logo: string | null = null;
      for (const e of entries) {
        const own = (logoIndex.storage.get(logoNameKey(e.team.name)) || []).find((c) => c.leagueId === e.team.league_id);
        logo = own ? logoUrl(own.file) : e.team.logo_url || null;
        if (logo) break;
      }
      if (!logo) {
        for (const e of entries) {
          const k = logoNameKey(e.team.name);
          const any = (logoIndex.storage.get(k) || [])[0];
          logo = any ? logoUrl(any.file) : logoIndex.db.get(k) || null;
          if (logo) break;
        }
      }

      const last = entries.reduce<number | null>((m, e) => (e.act.last !== null && (m === null || e.act.last > m) ? e.act.last : m), null);
      const next = entries.reduce<number | null>((m, e) => (e.act.next !== null && (m === null || e.act.next < m) ? e.act.next : m), null);
      clubs.push({
        key,
        name,
        logo,
        competitions,
        lastPlayed: iso(last),
        nextGame: iso(next),
        games: entries.reduce((sum, e) => sum + e.act.games, 0),
      });
    }
    clubs.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

    // The filter's list: curated home order first, then whoever played last.
    const clubCount = new Map<string, number>();
    const latest = new Map<string, number>();
    for (const club of clubs) {
      for (const c of club.competitions) {
        clubCount.set(c.id, (clubCount.get(c.id) || 0) + 1);
        const t = Math.max(c.lastPlayed ? Date.parse(c.lastPlayed) : 0, c.nextGame ? Date.parse(c.nextGame) : 0);
        latest.set(c.id, Math.max(latest.get(c.id) || 0, t));
      }
    }
    const logos = await resolveTrendingLeagueLogos(Array.from(clubCount.keys()));
    const competitions = scope.displayRows
      .filter((row) => clubCount.has(row.league_id))
      .sort((a, b) =>
        (a.trending_position ?? Number.MAX_SAFE_INTEGER) - (b.trending_position ?? Number.MAX_SAFE_INTEGER)
        || (latest.get(b.league_id) || 0) - (latest.get(a.league_id) || 0),
      )
      .map((row) => ({ id: row.league_id, name: row.name, slug: row.slug, logo: logos[row.league_id] ?? null, clubs: clubCount.get(row.league_id) || 0 }));

    return { clubs, competitions };
  }

  app.get("/api/public/teams-directory", async (_req: Request, res: Response) => {
    try {
      if (!teamsDirectoryCache || Date.now() - teamsDirectoryCache.at > TEAMS_DIRECTORY_TTL_MS) {
        if (!teamsDirectoryInFlight) {
          teamsDirectoryInFlight = buildTeamsDirectory().finally(() => { teamsDirectoryInFlight = null; });
        }
        teamsDirectoryCache = { data: await teamsDirectoryInFlight, at: Date.now() };
      }
      res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=600");
      res.json(teamsDirectoryCache.data);
    } catch (err: any) {
      console.error("[TeamsDirectory] build failed:", err?.message || err);
      if (teamsDirectoryCache) return res.json(teamsDirectoryCache.data);
      res.status(500).json({ error: "Internal server error" });
    }
  });

  // A single competition's pick changes less often than the live default.
  const TRENDING_COMPETITION_TTL_MS = 3 * 60 * 1000;
  const trendingCompetitionCache = new Map<string, { data: TrendingApiPayload; at: number }>();
  const trendingCompetitionInFlight = new Map<string, Promise<TrendingApiPayload>>();

  app.get("/api/home/trending-performances", async (req: Request, res: Response) => {
    const now = Date.now();

    // ?competition=<league_id> picks one competition for the homepage picker.
    // Only competitions the homepage shows are accepted, which also keeps the
    // cache bounded.
    const competitionId = typeof req.query.competition === "string" ? req.query.competition : "";
    if (competitionId) {
      const empty: TrendingApiPayload = { perfs: [], leagueNames: {}, playerMeta: {}, competitionId };
      try {
        const scope = await fetchHomeCompetitionScope();
        if (!scope.displayRows.some((row) => row.league_id === competitionId)) {
          return res.status(404).json(empty);
        }
      } catch (err: any) {
        console.error("[TrendingPerf] scope lookup error", err.message);
        return res.json(empty);
      }
      const cached = trendingCompetitionCache.get(competitionId);
      if (cached && now - cached.at < TRENDING_COMPETITION_TTL_MS) return res.json(cached.data);
      let inFlight = trendingCompetitionInFlight.get(competitionId);
      if (!inFlight) {
        inFlight = fetchTrendingPerformances(competitionId).finally(() => {
          trendingCompetitionInFlight.delete(competitionId);
        });
        trendingCompetitionInFlight.set(competitionId, inFlight);
      }
      try {
        const data = await inFlight;
        trendingCompetitionCache.set(competitionId, { data, at: Date.now() });
        return res.json(data);
      } catch (err: any) {
        console.error("[TrendingPerf] competition fetch error", competitionId, err.message);
        if (cached) return res.json(cached.data);
        return res.json(empty);
      }
    }

    if (trendingCache && now - trendingCache.at < TRENDING_TTL_MS) {
      return res.json(trendingCache.data);
    }
    // Deduplicate concurrent requests — only one in-flight fetch at a time.
    if (!trendingInFlight) {
      trendingInFlight = fetchTrendingPerformances().finally(() => {
        trendingInFlight = null;
      });
    }
    try {
      const data = await trendingInFlight;
      trendingCache = { data, at: Date.now() };
      return res.json(data);
    } catch (err: any) {
      console.error("[TrendingPerf] fetch error", err.message);
      if (trendingCache) return res.json(trendingCache.data);
      return res.json({ perfs: [], leagueNames: {}, playerMeta: {} });
    }
  });

  // ─── Player CSV import endpoint ─────────────────────────────────────────────
  app.post("/api/admin/import-players", upload.single("file"), async (req: Request, res: Response) => {
    try {
      const userId = await requireAdmin(req, res);
      if (!userId) return;

      const file = req.file;
      if (!file) return res.status(400).json({ error: "No CSV file uploaded" });

      const csvText = file.buffer.toString("utf-8");
      const rows = parseCSV(csvText);

      if (rows.length === 0) return res.status(400).json({ error: "CSV is empty or has no data rows" });

      const { data: existingPlayers, error: playersError } = await supabaseAdmin
        .from("players")
        .select("id, full_name, slug");

      if (playersError || !existingPlayers) {
        return res.status(500).json({ error: "Failed to fetch existing players" });
      }

      const normalize = (s: string) =>
        s.toLowerCase().replace(/\s+/g, " ").trim();

      const playerByName = new Map<string, { id: string; slug: string }>();
      for (const p of existingPlayers) {
        if (p.full_name) playerByName.set(normalize(p.full_name), { id: p.id, slug: p.slug });
      }

      const existingSlugs = new Set(existingPlayers.map((p: any) => p.slug).filter(Boolean));

      let updated = 0;
      let created = 0;
      let skipped = 0;
      const errors: string[] = [];

      for (const row of rows) {
        const rawName = (row["full_name"] || "").trim();
        if (!rawName) { skipped++; continue; }

        const previousTeamsRaw = (row["previous_teams"] || "").trim();
        const previousTeams = previousTeamsRaw
          ? previousTeamsRaw.split(";").map((t: string) => t.trim()).filter(Boolean)
          : null;

        // Enrichment fields — the only fields updated on existing matched players.
        const enrichmentOnly: Record<string, any> = {};
        if (row["current_team"] !== undefined && row["current_team"] !== "")
          enrichmentOnly.current_team = row["current_team"].trim();
        if (previousTeams !== null && previousTeams.length > 0)
          enrichmentOnly.previous_teams = previousTeams;
        if (row["instagram_handle"] !== undefined && row["instagram_handle"] !== "")
          enrichmentOnly.instagram_handle = row["instagram_handle"].replace(/^@/, "").trim();

        // Additional fields allowed only for new inserts (do not overwrite stats-sourced data).
        const insertExtras: Record<string, any> = {};
        if (row["position"] !== undefined && row["position"] !== "")
          insertExtras.position = row["position"].trim();
        if (row["height_cm"] !== undefined && row["height_cm"] !== "") {
          const h = parseFloat(row["height_cm"]);
          if (!isNaN(h)) insertExtras.height_cm = h;
        }
        if (row["date_of_birth"] !== undefined && row["date_of_birth"] !== "")
          insertExtras.date_of_birth = row["date_of_birth"].trim();

        const normName = normalize(rawName);
        const existing = playerByName.get(normName);

        if (existing) {
          if (Object.keys(enrichmentOnly).length === 0) { skipped++; continue; }
          const { error: updateError } = await supabaseAdmin
            .from("players")
            .update(enrichmentOnly)
            .eq("id", existing.id);

          if (updateError) {
            errors.push(`Row "${rawName}": ${updateError.message}`);
          } else {
            updated++;
          }
        } else {
          const baseSlug = generatePlayerSlug(rawName);
          let slug = baseSlug;
          let counter = 1;
          while (existingSlugs.has(slug)) {
            slug = `${baseSlug}-${counter++}`;
          }
          existingSlugs.add(slug);

          const newRow: Record<string, any> = {
            full_name: rawName,
            slug,
            ...enrichmentOnly,
            ...insertExtras,
          };

          const { error: insertError } = await supabaseAdmin
            .from("players")
            .insert(newRow);

          if (insertError) {
            errors.push(`Row "${rawName}" (new): ${insertError.message}`);
          } else {
            created++;
            playerByName.set(normName, { id: "", slug });
          }
        }
      }

      return res.json({ updated, created, skipped, errors });
    } catch (err: any) {
      console.error("[import-players] error:", err.message);
      return res.status(500).json({ error: err.message || "Internal server error" });
    }
  });

  function escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  app.get("/competition/:slug/game/:gameKey", async (req: Request, res: Response, next) => {
    try {
      const { slug, gameKey } = req.params;

      const ua = (req.headers["user-agent"] || "").toLowerCase();
      const isSocialBot = /twitterbot|facebookexternalhit|linkedinbot|whatsapp|slackbot|telegrambot|applebot|googlebot|bingbot|duckduckbot|discordbot|embedly|quora link preview|rogerbot|showyoubot|outbrain|pinterest|vkshare|w3c_validator|facebot/.test(ua);
      if (!isSocialBot) return next();

      const { data: game } = await supabaseAdmin
        .from("v_game_detail")
        .select("home_team, away_team, home_score, away_score, match_time, competitionname, game_status")
        .eq("game_key", gameKey)
        .limit(1)
        .maybeSingle();

      if (!game) return next();

      const d = game as any;
      const homeTeam: string = d.home_team || "Home";
      const awayTeam: string = d.away_team || "Away";
      const homeScore: number = d.home_score ?? 0;
      const awayScore: number = d.away_score ?? 0;
      const competitionName: string = d.competitionname || slug;
      const status: string = d.game_status || "Final";

      const matchDate = d.match_time
        ? new Date(d.match_time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
        : "";

      const ogTitle = `${awayTeam} ${awayScore} - ${homeScore} ${homeTeam} | ${competitionName}`;
      const ogDescription = matchDate
        ? `${status} score from ${competitionName} on ${matchDate}. ${awayTeam} vs ${homeTeam}.`
        : `${status} score: ${awayTeam} ${awayScore} \u2013 ${homeScore} ${homeTeam}. ${competitionName}.`;
      const ogUrl = `https://swishassistant.com/competition/${encodeURIComponent(slug)}/game/${encodeURIComponent(gameKey)}`;
      const ogImage = "https://swishassistant.com/og-image.png";

      const safeTitle = escapeHtml(ogTitle);
      const safeDescription = escapeHtml(ogDescription);

      const injectedTags = `    <title>${safeTitle}</title>
    <meta name="description" content="${safeDescription}" />
    <meta property="og:title" content="${safeTitle}" />
    <meta property="og:description" content="${safeDescription}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${ogUrl}" />
    <meta property="og:image" content="${ogImage}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${safeTitle}" />
    <meta name="twitter:description" content="${safeDescription}" />
    <meta name="twitter:image" content="${ogImage}" />
    <link rel="canonical" href="${ogUrl}" />`;

      const candidatePaths = [
        path.resolve(import.meta.dirname, "public", "index.html"),
        path.resolve(import.meta.dirname, "..", "client", "index.html"),
      ];
      let template = "";
      for (const p of candidatePaths) {
        if (fs.existsSync(p)) {
          template = await fs.promises.readFile(p, "utf-8");
          break;
        }
      }
      if (!template) return next();

      let html = template;
      html = html.replace(/<title>[\s\S]*?<\/title>/i, "");
      html = html.replace(/<meta\s+name="description"[^>]*>/gi, "");
      html = html.replace(/<meta\s+property="og:[^"]*"[^>]*>/gi, "");
      html = html.replace(/<meta\s+name="twitter:[^"]*"[^>]*>/gi, "");
      html = html.replace(/<link\s+rel="canonical"[^>]*>/gi, "");
      html = html.replace(/<\/head>/, `  ${injectedTags}\n  </head>`);

      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "public, max-age=60" }).end(html);
    } catch (err) {
      next(err);
    }
  });

  // /sitemap.xml, /sitemap/<section>.xml and /api/public/team-page/:key — built from
  // the shared SEO index (see seoIndex.ts).
  registerSeoRoutes(app);

  // ─── Admin owner provisioning ────────────────────────────────────────────────
  // POST /api/admin/provision-owner
  // Grants the "admin" role to a Supabase user.
  // Authorization: either a valid ADMIN_BOOTSTRAP_SECRET (initial bootstrap only)
  // or an existing admin bearer token (ongoing management).
  app.post("/api/admin/provision-owner", async (req: Request, res: Response) => {
    const { userId, bootstrapSecret } = req.body || {};
    if (!userId) return res.status(400).json({ error: "userId is required" });

    let authorized = false;

    if (bootstrapSecret) {
      const configuredSecret = process.env.ADMIN_BOOTSTRAP_SECRET;
      if (!configuredSecret) {
        return res.status(403).json({
          error: "Bootstrap provisioning is not enabled. Set ADMIN_BOOTSTRAP_SECRET in the environment to allow initial owner setup.",
        });
      }
      if (bootstrapSecret !== configuredSecret) {
        return res.status(403).json({ error: "Invalid bootstrap secret" });
      }
      authorized = true;
    } else {
      // Require an existing admin's bearer token
      const adminId = await requireAdmin(req, res);
      if (!adminId) return; // requireAdmin already sent 401/403
      authorized = true;
    }

    if (!authorized) return res.status(403).json({ error: "Unauthorized" });

    // Fetch the target user to preserve existing app_metadata fields
    const { data: targetUserData, error: fetchError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (fetchError || !targetUserData?.user) {
      return res.status(404).json({ error: "User not found" });
    }

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      app_metadata: { ...targetUserData.user.app_metadata, role: "admin" },
    });

    if (updateError) {
      console.error("[provision-owner] Failed to grant admin role:", updateError.message);
      return res.status(500).json({ error: "Failed to provision owner" });
    }

    console.log(`[provision-owner] Granted admin role to user ${userId}`);
    return res.json({ success: true, userId, email: targetUserData.user.email });
  });

  // POST /api/admin/revoke-owner
  // Removes the "admin" role from a Supabase user.
  // Requires an existing admin bearer token; an admin cannot revoke their own role.
  app.post("/api/admin/revoke-owner", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    const { userId } = req.body || {};
    if (!userId) return res.status(400).json({ error: "userId is required" });
    if (userId === adminId) {
      return res.status(400).json({ error: "An admin cannot revoke their own role" });
    }

    const { data: targetUserData, error: fetchError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (fetchError || !targetUserData?.user) {
      return res.status(404).json({ error: "User not found" });
    }

    const updatedMeta = { ...targetUserData.user.app_metadata };
    delete updatedMeta.role;

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      app_metadata: updatedMeta,
    });

    if (updateError) {
      console.error("[revoke-owner] Failed to revoke admin role:", updateError.message);
      return res.status(500).json({ error: "Failed to revoke owner role" });
    }

    console.log(`[revoke-owner] Revoked admin role from user ${userId}`);
    return res.json({ success: true, userId });
  });

  // ─── Team (coach) account provisioning ─────────────────────────────────────
  // POST /api/admin/provision-coach
  // Grants the "coach" role, scoped to one team, to a Supabase user. This is
  // the paying-client "team login": a coach signs in and Coaches Hub opens
  // straight into their team's league (see CoachesHub.tsx), with the same
  // full analytics/scouting access any league owner already has — the role
  // exists so future team-private content (video breakdowns from the
  // StatsThread pipeline) can be scoped to team_id via RLS. Admin-only, same
  // pattern as provision-owner above.
  app.post("/api/admin/provision-coach", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    const { userId, teamId } = req.body || {};
    if (!userId) return res.status(400).json({ error: "userId is required" });
    if (!teamId) return res.status(400).json({ error: "teamId is required" });

    // Verify the team actually exists before granting access to it — avoids
    // silently provisioning a coach login pointed at a typo'd team_id.
    const { data: team, error: teamError } = await supabaseAdmin
      .from("teams")
      .select("team_id, name, league_id")
      .eq("team_id", teamId)
      .maybeSingle();
    if (teamError) {
      console.error("[provision-coach] Failed to look up team:", teamError.message);
      return res.status(500).json({ error: "Failed to look up team" });
    }
    if (!team) return res.status(404).json({ error: "Team not found" });

    const { data: targetUserData, error: fetchError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (fetchError || !targetUserData?.user) {
      return res.status(404).json({ error: "User not found" });
    }

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      app_metadata: { ...targetUserData.user.app_metadata, role: "coach", team_id: teamId },
    });

    if (updateError) {
      console.error("[provision-coach] Failed to grant coach role:", updateError.message);
      return res.status(500).json({ error: "Failed to provision coach" });
    }

    console.log(`[provision-coach] Granted coach role for team ${teamId} (${team.name}) to user ${userId}`);
    return res.json({ success: true, userId, email: targetUserData.user.email, team: { id: team.team_id, name: team.name, leagueId: team.league_id } });
  });

  // POST /api/admin/revoke-coach
  // Removes the "coach" role and team_id from a Supabase user, reverting
  // them to a standard free member. Admin-only.
  app.post("/api/admin/revoke-coach", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    const { userId } = req.body || {};
    if (!userId) return res.status(400).json({ error: "userId is required" });

    const { data: targetUserData, error: fetchError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (fetchError || !targetUserData?.user) {
      return res.status(404).json({ error: "User not found" });
    }

    const updatedMeta = { ...targetUserData.user.app_metadata };
    delete updatedMeta.role;
    delete updatedMeta.team_id;

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      app_metadata: updatedMeta,
    });

    if (updateError) {
      console.error("[revoke-coach] Failed to revoke coach role:", updateError.message);
      return res.status(500).json({ error: "Failed to revoke coach role" });
    }

    console.log(`[revoke-coach] Revoked coach role from user ${userId}`);
    return res.json({ success: true, userId });
  });

  // ─── Member account registration & data-rights endpoints ─────────────────

  // POST /api/account/register
  // Fully server-side registration endpoint.  The client sends credentials,
  // consent choices, and an explicit termsAccepted flag.
  //
  // Flow:
  //   1. Validate input — refuse if termsAccepted is not exactly true.
  //   2. Call Supabase's public /auth/v1/signup REST endpoint (same path that
  //      the JS SDK's signUp() uses) so Supabase sends the normal email
  //      verification link per project settings.  The Admin createUser API
  //      does NOT trigger that email, so we use the public endpoint here.
  //   3. Write member_profiles and member_consents via service-role key.
  //
  // By routing registration through this endpoint the server controls every
  // write: consent records are created only when termsAccepted===true was
  // received and the Supabase signup succeeded.
  app.post("/api/account/register", async (req: Request, res: Response) => {
    const { email, password, termsAccepted, marketingConsent = false } = req.body ?? {};

    // Reject immediately if the caller did not explicitly accept the terms.
    // This is the server-side gate that prevents fabricated consent records.
    if (termsAccepted !== true) {
      return res.status(400).json({
        error: "You must accept the Terms of Service and Privacy Policy to create an account.",
      });
    }

    if (!email || typeof email !== "string") {
      return res.status(400).json({ error: "email is required" });
    }
    if (!password || typeof password !== "string") {
      return res.status(400).json({ error: "password is required" });
    }
    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ error: passwordError });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const supabaseUrl = process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      console.error("[register] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY");
      return res.status(500).json({ error: "Server configuration error" });
    }

    // Call the same public REST endpoint that supabase.auth.signUp() uses.
    // This path sends Supabase's email-confirmation message per project settings
    // and returns an unconfirmed user object (no session).
    //
    // email_redirect_to is set explicitly rather than left to the Supabase
    // dashboard's "Site URL" default — that default was still pointing at a
    // now-dead Replit preview URL from before this app moved to Vercel, so
    // every confirmation email sent users to a dead end after verifying.
    // Setting it here means confirmation links always land somewhere real
    // regardless of what the dashboard setting happens to be.
    const signUpRes = await fetch(`${supabaseUrl}/auth/v1/signup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": supabaseAnonKey,
        "Authorization": `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({
        email: normalizedEmail,
        password,
        options: { email_redirect_to: `${SITE_BASE}/dashboard` },
      }),
    });

    const signUpBody = await signUpRes.json().catch(() => null);
    if (!signUpRes.ok || signUpBody?.error) {
      const msg = signUpBody?.error_description ?? signUpBody?.msg ?? signUpBody?.error ?? "Registration failed";
      return res.status(signUpRes.status === 422 ? 422 : 400).json({ error: msg });
    }

    const userId: string | undefined = signUpBody?.id;
    if (!userId) {
      return res.status(400).json({ error: "Registration did not return a user ID" });
    }

    const now = new Date().toISOString();

    // Write member_profiles (display name set later by the member).
    const { error: profileError } = await supabaseAdmin.from("member_profiles").insert({
      id: userId,
      marketing_consent: Boolean(marketingConsent),
      ...(marketingConsent ? { marketing_consent_at: now } : {}),
      created_at: now,
      updated_at: now,
    });
    if (profileError) {
      console.error("[register] profile insert error:", profileError.message);
    }

    // Write consent records — authoritative audit entries.
    // Only written here (terms/privacy) and in /api/account/update-marketing-consent (marketing).
    // termsAccepted was validated as true above, so these rows are always intentional.
    const consentRows: object[] = [
      { user_id: userId, consent_type: "terms_v1",   accepted: true, accepted_at: now },
      { user_id: userId, consent_type: "privacy_v1", accepted: true, accepted_at: now },
    ];
    if (marketingConsent) {
      consentRows.push({ user_id: userId, consent_type: "marketing", accepted: true, accepted_at: now });
    }

    const { error: consentError } = await supabaseAdmin.from("member_consents").insert(consentRows);
    if (consentError) {
      console.error("[register] consent insert error:", consentError.message);
    }

    console.log(`[register] User ${userId} registered (email=${normalizedEmail}, marketing=${marketingConsent})`);
    return res.json({ success: true });
  });

  // POST /api/account/resend-verification
  // Resends the email-confirmation link for an unverified account.
  // Works for both authenticated users (token in Authorization header) and
  // unauthenticated callers (new registrants who have no session yet) by
  // accepting the email address directly in the request body.
  //
  // Rate-limited to one resend per email per 60 seconds (in-memory map).
  // Supabase's own public resend endpoint also enforces its own limits.
  const resendVerificationCooldowns = new Map<string, number>();

  app.post("/api/account/resend-verification", async (req: Request, res: Response) => {
    const supabaseUrl = process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      console.error("[resend-verification] Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY");
      return res.status(500).json({ error: "Server configuration error" });
    }

    let email: string | undefined;

    // Prefer the authenticated path: derive email from the bearer token so
    // the caller cannot specify an arbitrary address.
    const userId = await authenticateSupabaseUser(req);
    if (userId) {
      const { data: userData, error: userError } = await supabaseAdmin.auth.admin.getUserById(userId);
      if (!userError && userData?.user) {
        if (userData.user.email_confirmed_at) {
          return res.status(400).json({ error: "Email is already verified" });
        }
        email = userData.user.email;
      }
    }

    // Fall back to the email supplied in the request body (unauthenticated
    // callers such as new registrants who cannot sign in yet).
    if (!email) {
      const bodyEmail = req.body?.email;
      if (!bodyEmail || typeof bodyEmail !== "string") {
        return res.status(400).json({
          error: "email is required when no authenticated session is present",
        });
      }
      email = bodyEmail.trim().toLowerCase();
    }

    // Enforce 60-second cooldown per email address
    const now = Date.now();
    const lastSent = resendVerificationCooldowns.get(email);
    if (lastSent && now - lastSent < 60_000) {
      const secondsLeft = Math.ceil((60_000 - (now - lastSent)) / 1000);
      return res.status(429).json({ error: `Please wait ${secondsLeft} seconds before resending.` });
    }

    // See the matching comment in /api/account/register — email_redirect_to
    // is set explicitly so a resent confirmation link doesn't fall back to
    // the dashboard's stale Site URL either.
    const resendRes = await fetch(`${supabaseUrl}/auth/v1/resend`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": supabaseAnonKey,
        "Authorization": `Bearer ${supabaseAnonKey}`,
      },
      body: JSON.stringify({
        type: "signup",
        email,
        options: { email_redirect_to: `${SITE_BASE}/dashboard` },
      }),
    });

    if (!resendRes.ok) {
      const body = await resendRes.json().catch(() => null);
      const msg =
        (body as any)?.error_description ??
        (body as any)?.msg ??
        (body as any)?.error ??
        "Failed to resend verification email";
      console.error("[resend-verification] Supabase error:", msg);
      return res.status(500).json({ error: msg });
    }

    resendVerificationCooldowns.set(email, now);
    console.log(`[resend-verification] Sent to ${email} (userId=${userId ?? "unauthenticated"})`);
    return res.json({ success: true });
  });

  // GET /api/admin/unconfirmed-users
  // Lists accounts that signed up but never confirmed their email, so an
  // admin can prompt them again — e.g. after fixing a bug in the
  // confirmation flow itself, where a backlog of stuck accounts is expected.
  // Excludes anyone who signed up within the last `olderThanMinutes` (default
  // 60) since they likely just haven't checked their inbox yet.
  app.get("/api/admin/unconfirmed-users", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    try {
      const olderThanMinutes = Math.max(0, Number(req.query.olderThanMinutes) || 60);
      const cutoff = Date.now() - olderThanMinutes * 60_000;

      const users: { id: string; email: string; createdAt: string; confirmationSentAt: string | null }[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw new Error(error.message);
        for (const u of data.users) {
          if (!u.email_confirmed_at && u.email && new Date(u.created_at).getTime() <= cutoff) {
            users.push({
              id: u.id,
              email: u.email,
              createdAt: u.created_at,
              confirmationSentAt: u.confirmation_sent_at ?? null,
            });
          }
        }
        if (data.users.length < 1000) break;
      }
      users.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      return res.json({ users });
    } catch (err: any) {
      console.error("[AdminUnconfirmedUsers] error", err?.message);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  // POST /api/account/export-request
  // Creates a data_export_requests row for the authenticated user.
  // The actual data assembly is performed by the admin fulfilment endpoint below.
  app.post("/api/account/export-request", async (req: Request, res: Response) => {
    const userId = await authenticateSupabaseUser(req);
    if (!userId) return res.status(401).json({ error: "Authentication required" });

    // Check for an already-pending request to avoid duplicates.
    const { data: existing } = await supabaseAdmin
      .from("data_export_requests")
      .select("id, status")
      .eq("user_id", userId)
      .in("status", ["pending", "processing", "ready"])
      .limit(1);

    if (existing && existing.length > 0) {
      return res.status(409).json({
        error: "You already have an export request in progress.",
        status: existing[0].status,
      });
    }

    const { data, error } = await supabaseAdmin
      .from("data_export_requests")
      .insert({ user_id: userId, status: "pending" })
      .select()
      .single();

    if (error) {
      console.error("[export-request] DB error:", error.message);
      return res.status(500).json({ error: "Failed to record export request" });
    }

    console.log(`[export-request] User ${userId} requested data export (id=${data.id})`);
    return res.json({ success: true, requestId: data.id, status: "pending" });
  });

  // POST /api/account/deletion-request
  // Schedules account deletion for 30 days from now and signs the user out
  // on the server side. The client should call supabase.auth.signOut() too.
  app.post("/api/account/deletion-request", async (req: Request, res: Response) => {
    const userId = await authenticateSupabaseUser(req);
    if (!userId) return res.status(401).json({ error: "Authentication required" });

    // Check for duplicate pending request.
    const { data: existing } = await supabaseAdmin
      .from("deletion_requests")
      .select("id, status, scheduled_for")
      .eq("user_id", userId)
      .in("status", ["pending", "confirmed"])
      .limit(1);

    if (existing && existing.length > 0) {
      return res.status(409).json({
        error: "You already have a deletion request in progress.",
        scheduledFor: existing[0].scheduled_for,
      });
    }

    const scheduledFor = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await supabaseAdmin
      .from("deletion_requests")
      .insert({ user_id: userId, status: "pending", scheduled_for: scheduledFor })
      .select()
      .single();

    if (error) {
      console.error("[deletion-request] DB error:", error.message);
      return res.status(500).json({ error: "Failed to record deletion request" });
    }

    // Revoke the user's sessions immediately so they cannot continue using
    // the service after requesting deletion.
    const { error: signOutError } = await supabaseAdmin.auth.admin.signOut(userId);
    if (signOutError) {
      console.warn(`[deletion-request] Could not revoke sessions for ${userId}:`, signOutError.message);
    }

    console.log(`[deletion-request] User ${userId} requested deletion — scheduled for ${scheduledFor}`);
    return res.json({ success: true, requestId: data.id, scheduledFor });
  });

  // ─── Admin data-rights fulfilment endpoints ──────────────────────────────
  //
  // These endpoints let the operations team manually fulfil export and deletion
  // requests. They require an admin bearer token and are not exposed in the UI.
  //
  // POST /api/admin/account/fulfil-export/:requestId
  // Compiles the user's account data and marks the export as ready.
  // The compiled JSON is returned in the response for the admin to email to the user.
  app.post("/api/admin/account/fulfil-export/:requestId", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    const { requestId } = req.params;

    // Fetch the export request.
    const { data: exportReq, error: reqErr } = await supabaseAdmin
      .from("data_export_requests")
      .select("id, user_id, status")
      .eq("id", requestId)
      .single();

    if (reqErr || !exportReq) return res.status(404).json({ error: "Export request not found" });
    if (exportReq.status === "delivered") return res.status(409).json({ error: "Already delivered" });

    const userId = exportReq.user_id;

    // Everything held about the account (server/accountData.ts lists every table).
    // A failed lookup fails the export: never hand the member one with a section silently missing.
    const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(userId);
    const u = authUser?.user;
    let exportPayload: Record<string, unknown>;
    try {
      exportPayload = await compileAccountExport(
        accountDataDeps(),
        { userId, email: u?.email ?? null },
        u ? {
          email: u.email ?? null,
          email_confirmed_at: u.email_confirmed_at ?? null,
          created_at: u.created_at ?? null,
          last_sign_in_at: u.last_sign_in_at ?? null,
          user_metadata: u.user_metadata ?? null,
        } : null,
      );
    } catch (err: any) {
      console.error(`[fulfil-export] compile failed for ${userId}:`, err?.message);
      return res.status(500).json({ error: "Failed to compile this export: " + (err?.message ?? "unknown error") });
    }

    // Mark export as ready (download_url stores a note about delivery method).
    await supabaseAdmin
      .from("data_export_requests")
      .update({ status: "ready", ready_at: new Date().toISOString(), download_url: "delivered_by_email" })
      .eq("id", requestId);

    console.log(`[fulfil-export] Admin ${adminId} fulfilled export ${requestId} for user ${userId}`);
    return res.json({ success: true, exportPayload });
  });

  // POST /api/admin/account/process-deletion/:requestId
  // Executes a scheduled deletion.  Irreversible.
  // ?dryRun=true changes nothing and returns what each step would touch (any date).
  //
  // Deletion order:
  //   1. Enforce scheduled_for — refuse to process before the stated date so
  //      the privacy policy's 30-day grace period is honoured.
  //   2. runAccountDeletion (server/accountData.ts): cancel running
  //      subscriptions, remove the details added to claimed player profiles,
  //      close the creator profile and its files, delete coach notes, Ask
  //      Swish usage and messages, unlink league data and club-shared reports,
  //      keep the payment record without the person, keep the consent record
  //      unlinked, delete the profile. Any failure stops here, before the auth
  //      user goes, and every step is safe to run again.
  //   3. Delete the auth user — the rest goes by foreign key (ON DELETE CASCADE),
  //      including deletion_requests.
  app.post("/api/admin/account/process-deletion/:requestId", async (req: Request, res: Response) => {
    const adminId = await requireAdmin(req, res);
    if (!adminId) return;

    const { requestId } = req.params;
    const force = req.query.force === "true"; // admin escape-hatch: ?force=true
    const dryRun = req.query.dryRun === "true";

    const { data: delReq, error: reqErr } = await supabaseAdmin
      .from("deletion_requests")
      .select("id, user_id, status, scheduled_for")
      .eq("id", requestId)
      .single();

    if (reqErr || !delReq) return res.status(404).json({ error: "Deletion request not found" });
    if (delReq.status === "processed") return res.status(409).json({ error: "Already processed" });
    if (delReq.status === "cancelled") return res.status(409).json({ error: "Request was cancelled" });

    // Enforce the scheduled date unless the admin overrides with ?force=true.
    const scheduledFor = new Date(delReq.scheduled_for);
    if (!dryRun && !force && scheduledFor > new Date()) {
      return res.status(409).json({
        error: `Deletion is scheduled for ${scheduledFor.toISOString()}. Pass ?force=true to process early, or ?dryRun=true to see what it would do.`,
        scheduledFor: delReq.scheduled_for,
      });
    }

    const userId = delReq.user_id;
    const now = new Date().toISOString();

    // The email finds what was sent before signing in (contact forms, newsletter, creator applications).
    const { data: authUser, error: authGetError } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (authGetError && !/not found/i.test(authGetError.message)) {
      return res.status(500).json({ error: "Could not load the account: " + authGetError.message });
    }
    const who = { userId, email: authUser?.user?.email ?? null };

    let steps: StepResult[];
    try {
      steps = await runAccountDeletion(accountDataDeps(), who, { dryRun });
    } catch (err: any) {
      console.error(`[process-deletion] ${dryRun ? "Dry run" : "Clean-up"} failed for ${userId}:`, err?.message);
      return res.status(500).json({
        error: `Stopped before deleting the account: ${err?.message ?? "unknown error"}. Nothing after that step ran; fix it and run again.`,
      });
    }

    if (dryRun) return res.json({ dryRun: true, userId, scheduledFor: delReq.scheduled_for, steps });

    // The rest goes with the auth user by foreign key (cascades deletion_requests too).
    if (authUser?.user) {
      const { error: authDelError } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (authDelError) {
        console.error(`[process-deletion] Failed to delete auth user ${userId}:`, authDelError.message);
        return res.status(500).json({ error: "Failed to delete auth user: " + authDelError.message, steps });
      }
    }

    console.log(`[process-deletion] Admin ${adminId} processed deletion ${requestId} for user ${userId} (forced=${force})`, JSON.stringify(steps));
    return res.json({ success: true, deletedUserId: userId, processedAt: now, steps });
  });

  const httpServer = createServer(app);
  return httpServer;
}