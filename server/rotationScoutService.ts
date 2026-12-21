/**
 * Rotation-based lineup scouting: loads the stints, shots and positions, and
 * puts the scout together with the maths in rotationScout.ts.
 *
 *   GET /api/rotation-scout?player=<player id>&opponent=<team id>&league=<competition id>[,<id>...]&n=15
 *
 * Reads only: lineup_stints (built by the stats worker from substitution
 * events), shot_chart (every shot with its court position), player_stats and players (positions). Nothing
 * is written.
 */
import type { Express, Request, Response } from "express";
import { supabaseAdmin } from "./supabaseServiceClient";
import { callerOf } from "./prep/prepRoutes";
import { planFor } from "./billing/entitlements";
import { BOX_COLUMNS, type BoxLine } from "./prep/playerScout";
import { playerCards, positionModel, readPosition } from "./prep/matchups";
import {
  defenseProfile,
  lastGames,
  likelyMatchups,
  lineupsInWindow,
  rotationProfile,
  sampleNote,
  shotZone,
  shotsByStint,
  stintsOfUnit,
  tacticalNotes,
  shotZones,
  teamGames,
  usualSpells,
  usualWindows,
  SMALL_POSS,
  type DefenseProfile,
  type LineupStintRow,
  type RotationProfile,
  type ShotRow,
  type TacticalNote,
  type UsualWindow,
  type WindowPresence,
  type WindowUnit,
  type Zone,
  type ZoneLine,
} from "./rotationScout";

export const STINT_COLS = [
  "id", "game_key", "team_id", "lineup_key", "lineup_player_ids", "lineup_names", "period", "start_action", "end_action",
  "start_game_secs", "end_game_secs", "seconds_played", "points_for", "points_against", "possessions_for", "possessions_against",
  "dreb", "steals", "blocks", "opp_fg2_made", "opp_fg2_attempted", "opp_fg3_made", "opp_fg3_attempted", "opp_ft_made",
  "opp_ft_attempted", "opp_oreb", "opp_turnovers",
].join(",");

const SHOT_COLS = "id,game_key,team_id,player_id,action_number,period,clock,shot_type,sub_type,success,x,y";

const toShot = (r: any): ShotRow => ({
  game_key: r.game_key,
  team_id: r.team_id,
  player_id: r.player_id,
  action_number: r.action_number,
  period: r.period,
  clock: r.clock,
  action_type: r.shot_type,
  sub_type: r.sub_type,
  success: r.success,
  x: r.x,
  y: r.y,
});

/** There is nothing to build from, as opposed to a read that failed. */
export class NoRotationData extends Error {}

async function pageAll<T>(build: (last: string | number | null) => any): Promise<T[]> {
  const out: T[] = [];
  let last: string | number | null = null;
  for (;;) {
    // A page can be cancelled while the database is busy: twice more, after a pause, before giving up.
    let { data, error } = await build(last);
    for (let i = 1; error && i <= 2; i++) {
      await new Promise((r) => setTimeout(r, 700 * i));
      ({ data, error } = await build(last));
    }
    if (error) throw new Error(error.message);
    const page = (data || []) as (T & { id: string | number })[];
    out.push(...page);
    if (page.length < 1000) break;
    last = page[page.length - 1].id;
  }
  return out;
}

export async function loadLeagueStints(leagueIds: string[]): Promise<LineupStintRow[]> {
  return pageAll<LineupStintRow>((last) => {
    let q = supabaseAdmin.from("lineup_stints").select(STINT_COLS).in("league_id", leagueIds).order("id").limit(1000);
    if (last != null) q = q.gt("id", last);
    return q;
  });
}

/** The shots of the given games, from shot_chart. */
export async function loadShots(gameKeys: string[]): Promise<ShotRow[]> {
  const out: ShotRow[] = [];
  for (let i = 0; i < gameKeys.length; i += 6) {
    const keys = gameKeys.slice(i, i + 6);
    const rows = await pageAll<any>((last) => {
      let q = supabaseAdmin.from("shot_chart").select(SHOT_COLS).in("game_key", keys).order("id").limit(1000);
      if (last != null) q = q.gt("id", last);
      return q;
    });
    out.push(...rows.map(toShot));
  }
  return out;
}

/** Every shot in the competitions, for the league baseline. */
async function loadLeagueShots(leagueIds: string[]): Promise<ShotRow[]> {
  const rows = await pageAll<any>((last) => {
    let q = supabaseAdmin.from("shot_chart").select(SHOT_COLS).in("league_id", leagueIds).order("id").limit(1000);
    if (last != null) q = q.gt("id", last);
    return q;
  });
  return rows.map(toShot);
}

async function loadPlayedAt(gameKeys: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  for (let i = 0; i < gameKeys.length; i += 200) {
    const { data, error } = await supabaseAdmin.from("game_schedule").select("game_key, matchtime").in("game_key", gameKeys.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const r of data || []) out.set((r as any).game_key, (r as any).matchtime ?? null);
  }
  return out;
}

async function loadBox(leagueIds: string[]): Promise<(BoxLine & { team_id: string | null; team_name: string | null; full_name: string | null })[]> {
  return pageAll((last) => {
    let q = supabaseAdmin.from("player_stats").select(`id, ${BOX_COLUMNS}, team_id, team_name, full_name`).in("league_id", leagueIds).order("id").limit(1000);
    if (last != null) q = q.gt("id", last);
    return q;
  });
}

// ---------------------------------------------------------------------------

export interface ScoutUnit extends WindowUnit {
  defense: DefenseProfile;
  /** When the exact five has few possessions: the same five plus every unit sharing four of them. */
  nearDefense: DefenseProfile | null;
  /** Which of the two the notes come from. */
  notesFrom: "exact" | "near";
  notes: TacticalNote[];
  sampleNote: string;
}

export interface StintCard {
  window: UsualWindow;
  gamesLooked: number;
  settled: boolean;
  /** Plain-language read of how settled the opponent's rotation is in this window. */
  headline: string;
  /** The five with the most time in the window, with its defence (main prediction). */
  likely: ScoutUnit | null;
  /** Other exact fives seen in the window, most time first. */
  units: ScoutUnit[];
  core: WindowPresence[];
  presence: WindowPresence[];
  matchups: Array<{ playerId: string; name: string; position: string | null; positionSource: "profile" | "likely" | null; share: number }>;
  /** Position of everyone in the likely five and the other groups. */
  positions: Record<string, { position: string; source: "profile" | "likely" }>;
}

export interface RotationScout {
  player: { id: string; name: string; teamId: string; teamName: string; position: string | null; positionSource: "profile" | "likely" | null };
  opponent: { id: string; name: string };
  leagueIds: string[];
  n: number;
  threshold: number;
  games: { mine: number; theirs: number; mineIncomplete: number; theirsIncomplete: number; myPlayed: number };
  /** My row of the swim lane. */
  me: RotationProfile | null;
  /** The opponent's rows, the players who overlap my usual minutes most first. */
  opponents: Array<RotationProfile & { overlap: number }>;
  windows: StintCard[];
  teamDefense: DefenseProfile;
  leagueDefense: DefenseProfile;
  /** My own shots by zone, over every game in these competitions. */
  myZones: Record<Zone, ZoneLine>;
  /** Each opponent's own shots by zone, over the games looked at. */
  opponentZones: Record<string, Record<Zone, ZoneLine>>;
  caveats: string[];
}

const listNames = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

export interface ScoutInput {
  playerId: string;
  opponentTeamId: string;
  leagueIds: string[];
  n?: number;
  threshold?: number;
  topUnits?: number;
  /** Cut my minutes the way a player would describe them (usualSpells), for the individual report. */
  spells?: boolean;
  /** Games to leave out: a report built as of an earlier date must not see later games. */
  exclude?: Set<string>;
}

const memo = new Map<string, { at: number; value: Promise<any> }>();
function cached<T>(key: string, ttlMs: number, make: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = make();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  if (memo.size > 40) memo.delete(memo.keys().next().value as string);
  return value;
}

/** Starts the competition's big loads early, so they run beside the caller's own. Failures show up in buildRotationScout. */
export function warmRotation(leagueIds: string[]): void {
  const key = [...leagueIds].sort().join(",");
  void cached(`stints:${key}`, 10 * 60_000, () => loadLeagueStints(leagueIds)).catch(() => {});
  void cached(`box:${key}`, 10 * 60_000, () => loadBox(leagueIds)).catch(() => {});
  void cached(`leagueshots:${key}`, 10 * 60_000, () => loadLeagueShots(leagueIds)).catch(() => {});
}

export async function buildRotationScout(input: ScoutInput): Promise<RotationScout> {
  const n = Math.max(3, Math.min(40, input.n ?? 15));
  const threshold = input.threshold ?? 0.5;
  const topUnits = input.topUnits ?? 3;
  const leagueKey = [...input.leagueIds].sort().join(",");
  const [allStints, allBox, allShots] = await Promise.all([
    cached(`stints:${leagueKey}`, 10 * 60_000, () => loadLeagueStints(input.leagueIds)),
    cached(`box:${leagueKey}`, 10 * 60_000, () => loadBox(input.leagueIds)),
    cached(`leagueshots:${leagueKey}`, 10 * 60_000, () => loadLeagueShots(input.leagueIds)),
  ]);

  const exclude = input.exclude?.size ? input.exclude : null;
  const stints = exclude ? allStints.filter((s) => !exclude.has(s.game_key)) : allStints;
  const box = exclude ? allBox.filter((b) => !b.game_key || !exclude.has(b.game_key)) : allBox;

  const myRows = box.filter((b) => b.player_id === input.playerId);
  const myTeamId = myRows.map((b) => b.team_id).find(Boolean) ?? stints.find((s) => (s.lineup_player_ids || []).includes(input.playerId))?.team_id;
  if (!myTeamId) throw new NoRotationData("That player has no games in these competitions");
  const teamName = (id: string) => box.find((b) => b.team_id === id && b.team_name)?.team_name ?? "";

  const playedAt = await loadPlayedAt(Array.from(new Set(stints.map((s) => s.game_key))));
  const myAll = teamGames(stints, myTeamId, playedAt);
  const theirAll = teamGames(stints, input.opponentTeamId, playedAt);
  const myGames = lastGames(myAll, n).map((g) => g.gameKey);
  const theirGames = lastGames(theirAll, n).map((g) => g.gameKey);
  if (!theirGames.length) throw new NoRotationData("No complete lineup data for that opponent in these competitions");

  const myProfiles = rotationProfile(stints, myTeamId, myGames);
  const me = myProfiles.find((p) => p.playerId === input.playerId) ?? null;
  const theirProfiles = rotationProfile(stints, input.opponentTeamId, theirGames);

  // A player's name can be spelt differently from game to game ("Theo" / "Theodore"): use the
  // spelling seen most, and the longer one on a tie.
  const nameCount = new Map<string, Map<string, number>>();
  for (const st of stints) {
    if (st.team_id !== input.opponentTeamId && st.team_id !== myTeamId) continue;
    (st.lineup_player_ids || []).forEach((id, i) => {
      const nm = (st.lineup_names || [])[i];
      if (!id || !nm) return;
      let m = nameCount.get(id);
      if (!m) nameCount.set(id, (m = new Map()));
      m.set(nm, (m.get(nm) ?? 0) + 1);
    });
  }
  const nameOf = (id: string, fallback = "") => {
    const m = nameCount.get(id);
    if (!m) return fallback;
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0][0];
  };
  for (const p of [...myProfiles, ...theirProfiles]) p.name = nameOf(p.playerId, p.name);

  // positions
  const cards = playerCards(box);
  const model = positionModel(cards.values());
  const ids = Array.from(new Set([input.playerId, ...theirProfiles.map((p) => p.playerId)]));
  const { data: people } = await supabaseAdmin.from("players").select("id, position, height_cm").in("id", ids);
  const stored = new Map((people || []).map((p: any) => [p.id, p]));
  // The stored position is coarse ("Guard" covers point guards and wings), so for matching it is
  // blended with the estimate from the box score where there is one; the label stays the stored one.
  const positionOf = (id: string) => {
    const p: any = stored.get(id);
    const read = readPosition(cards.get(id) ?? null, model, p?.position ?? null, p?.height_cm ?? null);
    if (!read || read.source !== "profile") return read;
    const est = readPosition(cards.get(id) ?? null, model, null, p?.height_cm ?? null);
    return est ? { ...read, scale: Math.round(((2 * read.scale + est.scale) / 3) * 100) / 100 } : read;
  };
  const myPos = positionOf(input.playerId);

  // shots and defence
  const theirKeys = new Set(theirGames);
  const shots = allShots.filter((s) => theirKeys.has(s.game_key));
  const shotsFor = shotsByStint(stints, shots, input.opponentTeamId);
  const theirGameSet = new Set(theirGames);
  const teamDefense = defenseProfile(stints.filter((s) => s.team_id === input.opponentTeamId && theirGameSet.has(s.game_key)), shotsFor);
  const leagueShots = exclude ? allShots.filter((s) => !exclude.has(s.game_key)) : allShots;
  const leagueDefense = await cached(`leaguedef:${leagueKey}:${exclude ? Array.from(exclude).sort().join("|") : ""}`, 10 * 60_000, async () => {
    const all = stints;
    const prof = defenseProfile(all, new Map());
    for (const s of leagueShots) {
      const z = shotZone(s);
      if (!z) continue;
      prof.zones[z].fga += 1;
      if (s.success) prof.zones[z].fgm += 1;
    }
    const total = Object.values(prof.zones).reduce((a, z) => a + z.fga, 0);
    for (const z of Object.values(prof.zones)) {
      z.share = total ? Math.round((z.fga / total) * 1000) / 1000 : null;
      z.pct = z.fga ? Math.round((1000 * z.fgm) / z.fga) / 10 : null;
    }
    return prof;
  });

  const unitProfile = (key: string, members: Array<{ playerId: string; name: string }>, base: Omit<ScoutUnit, "defense" | "nearDefense" | "notesFrom" | "notes" | "sampleNote" | "members"> ) => {
    const exact = defenseProfile(stintsOfUnit(stints, input.opponentTeamId, theirGames, key), shotsFor);
    const near = exact.possessions < SMALL_POSS ? defenseProfile(stintsOfUnit(stints, input.opponentTeamId, theirGames, key, true), shotsFor) : null;
    const use = near && near.possessions > exact.possessions ? near : exact;
    const unit: ScoutUnit = {
      ...base,
      members,
      defense: exact,
      nearDefense: near,
      notesFrom: use === exact ? "exact" : "near",
      notes: tacticalNotes(use, teamDefense, leagueDefense),
      sampleNote: sampleNote(use),
    };
    return unit;
  };

  const myWindows = me ? (input.spells ? usualSpells : usualWindows)(me.slotsWhenPlaying, threshold) : [];
  const windows: StintCard[] = myWindows.map((w) => {
    const read = lineupsInWindow(stints, input.opponentTeamId, theirGames, w.fromSec, w.toSec);
    const lk = read.likely;
    const likely = lk
      ? unitProfile(lk.key, lk.members.map((m) => ({ playerId: m.playerId, name: nameOf(m.playerId, m.name) })), {
          key: lk.key,
          secs: read.units.find((u) => u.key === lk.key)?.secs ?? 0,
          timeShare: read.units.find((u) => u.key === lk.key)?.timeShare ?? 0,
          games: lk.games,
          nearGames: lk.nearGames,
          confidence: lk.confidence,
          nearConfidence: lk.nearConfidence,
        })
      : null;
    const alternatives: ScoutUnit[] = read.units
      .filter((u) => u.key !== lk?.key)
      .slice(0, Math.max(0, topUnits - 1))
      .map((u) => unitProfile(u.key, u.members.map((m) => ({ playerId: m.playerId, name: nameOf(m.playerId, m.name) })), u));
    const presence = read.presence.map((p) => ({ ...p, name: nameOf(p.playerId, p.name) }));
    const core = read.core.map((p) => ({ ...p, name: nameOf(p.playerId, p.name) }));
    const matchupPool = (lk ? lk.members : presence.slice(0, 5)).map((m) => {
      const pos = positionOf(m.playerId);
      return { playerId: m.playerId, name: nameOf(m.playerId, m.name), scale: pos?.scale ?? null, share: presence.find((p) => p.playerId === m.playerId)?.share ?? 0, pos };
    });
    const matchups = likelyMatchups(myPos?.scale ?? null, matchupPool).map((m) => {
      const pos = matchupPool.find((p) => p.playerId === m.playerId)?.pos ?? null;
      return { playerId: m.playerId, name: m.name, position: pos?.position ?? null, positionSource: pos?.source ?? null, share: m.share };
    });
    const g = read.gamesLooked;
    const constants = core.length ? `${listNames(core.map((c) => c.name))} ${core.length === 1 ? "is" : "are"} nearly always out there.` : "";
    const headline = !lk
      ? "No lineup data for this window."
      : read.settled
        ? `Expect this group: these five, or four of them, were out together in ${lk.nearGames} of ${g} games (all five in ${lk.games}).`
        : `Their rotation here isn't settled: these five, or four of them, were out together in only ${lk.nearGames} of ${g} games. ${constants || "No one is a constant."} The other options are below.`;
    const positions: StintCard["positions"] = {};
    for (const u of [likely, ...alternatives]) for (const m of u?.members ?? []) {
      const pos = positionOf(m.playerId);
      if (pos) positions[m.playerId] = { position: pos.position, source: pos.source };
    }
    return { window: w, gamesLooked: g, settled: read.settled, headline, likely, units: alternatives, core, presence, matchups, positions };
  });

  const myMask = me ? me.slotsWhenPlaying.map((v) => (v >= threshold ? 1 : 0)) : [];
  const opponents = theirProfiles
    .map((p) => ({ ...p, overlap: Math.round(p.slots.reduce((a, v, k) => a + v * (myMask[k] ?? 0), 0) * 100) / 100 }))
    .sort((a, b) => b.overlap - a.overlap || b.mpg - a.mpg);

  const caveats: string[] = [];
  const theirIncomplete = theirAll.length - theirAll.filter((g) => g.complete).length;
  const mineIncomplete = myAll.length - myAll.filter((g) => g.complete).length;
  if (theirIncomplete) caveats.push(`${theirIncomplete} opponent game${theirIncomplete === 1 ? " was" : "s were"} left out: the lineup data doesn't cover the full 40 minutes.`);
  if (theirGames.length < n) caveats.push(`Only ${theirGames.length} opponent games with lineup data (asked for ${n}).`);
  if (!myPos) caveats.push("Your position isn't known, so the matchup is a guess from who plays the most in that window.");
  const unknown = opponents.filter((p) => p.overlap > 0 && !positionOf(p.playerId)).map((p) => p.name);
  if (unknown.length) caveats.push(`No position for ${unknown.join(", ")}: they can't be matched by position.`);
  const unplaced = shots.filter((x) => x.x == null || x.y == null).length;
  if (unplaced) caveats.push(`${unplaced} of ${shots.length} shots in their games have no court position: only layups, dunks and tip-ins among them get a zone.`);
  caveats.push("Overtime is left out.");

  return {
    player: {
      id: input.playerId,
      name: me?.name || myRows.find((r) => r.full_name)?.full_name || "",
      teamId: myTeamId,
      teamName: teamName(myTeamId),
      position: myPos?.position ?? null,
      positionSource: myPos?.source ?? null,
    },
    opponent: { id: input.opponentTeamId, name: teamName(input.opponentTeamId) },
    leagueIds: input.leagueIds,
    n,
    threshold,
    games: { mine: myGames.length, theirs: theirGames.length, mineIncomplete, theirsIncomplete: theirIncomplete, myPlayed: me?.gamesPlayed ?? 0 },
    me,
    opponents,
    windows,
    teamDefense,
    leagueDefense,
    myZones: shotZones(leagueShots.filter((s) => s.player_id === input.playerId)),
    opponentZones: Object.fromEntries(theirProfiles.map((p) => [p.playerId, shotZones(shots.filter((s) => s.player_id === p.playerId))])),
    caveats,
  };
}

// ---------------------------------------------------------------------------

const ID = /^[0-9a-f-]{36}$/i;

export function registerRotationScoutRoutes(app: Express) {
  app.get("/api/rotation-scout", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    const caller = await callerOf(req);
    if (!caller) return res.status(401).json({ error: "Sign in to see rotation scouting" });
    const plan = await planFor(caller.id, caller.role);
    if (caller.role !== "admin" && !plan.coach) return res.status(403).json({ error: "Rotation scouting is part of Swish+ Pro" });
    const player = String(req.query.player || "");
    const opponent = String(req.query.opponent || "");
    const leagueIds = String(req.query.league || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (!ID.test(player) || !ID.test(opponent) || !leagueIds.length || leagueIds.some((l) => !ID.test(l))) {
      return res.status(400).json({ error: "Pass player, opponent and league (ids)" });
    }
    const n = Number(req.query.n) || 15;
    const threshold = Math.min(0.95, Math.max(0.2, Number(req.query.threshold) || 0.5));
    try {
      res.json(await buildRotationScout({ playerId: player, opponentTeamId: opponent, leagueIds, n, threshold }));
    } catch (err: any) {
      console.error("[rotation-scout]", err?.message);
      res.status(400).json({ error: err?.message || "Could not build the rotation scout" });
    }
  });
}

