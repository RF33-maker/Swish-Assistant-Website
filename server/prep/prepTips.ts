/**
 * Swish+ Pro for players: "What you can do", short cues on how to play the
 * opponent's top five and the team, so the report is something to act on and
 * not just numbers.
 *
 * These are the phrasebook cues, keyed to one strength, weakness or league
 * rank that is already in the report with its number, so a cue only appears
 * when its number does. Every report gets them; prepTipsAi.ts then asks a model
 * for fresh wording and keeps these wherever its cues don't pass. Edit the
 * wording here; the keys are the note keys in playerScout.ts and the team
 * metric keys in prepRules.ts.
 */

import type { PrepNote } from "./playerScout";
import type { PrepNumber, PrepPlayer, PrepReport } from "./prepRules";

/**
 * One cue and what it answers: "s:threePct" (a strength), "w:tovPg" (a weakness),
 * "topZone" or "leans" (where they shoot from), "team:orebPct" (a team rank).
 * The key is what players' votes and the after-game check are recorded against.
 */
export interface PrepTip {
  key: string;
  text: string;
}

/** Against a player's strength: how to take it away. */
const AGAINST_STRENGTH: Record<string, string> = {
  ppg: "Deny them the ball; make someone else beat you",
  threePct: "Close out high and hard; no open threes",
  threePaPg: "Stay attached off the ball; run them off the line",
  twoPct: "Wall up at the rim; don't swipe",
  ftaPg: "Avoid fouling: wall up, don't reach",
  ftPct: "Don't foul late: they make their free throws",
  orebPg: "Find them and box out on every shot",
  rebPg: "Box them out on every shot",
  astPg: "Pressure the ball; take away their first pass",
  stlPg: "Protect the ball near them; no lazy passes",
  blkPg: "Pump fake and draw them away from the rim",
  tovPg: "Don't gamble for steals; stay in front",
  selfCreated: "Stay in front; make them give it up",
};

/** Against a player's weakness: how to use it. */
const AGAINST_WEAKNESS: Record<string, string> = {
  threePct: "Go under screens; give space, take away the drive",
  noThrees: "Sag off and take away the drive",
  twoPct: "Make them finish over you; contest without fouling",
  fgPct: "Make them take tough, contested shots",
  ftPct: "Foul before a lay-up: they miss at the line",
  tovPg: "Pressure them on the ball; force turnovers",
  foulTrouble: "Attack them early; get them in foul trouble",
  foulsPg: "Attack them early; get them in foul trouble",
  assisted: "Deny the catch; they need others to set them up",
};

/** Turnovers: a sharper cue when we know how they usually give it away. */
const TURNOVER_CUES: Record<string, string> = {
  badpass: "Get your hands in the passing lanes: they throw bad passes",
  ballhandling: "Pressure the dribble: they lose the ball",
  offensive: "Hold your spot and take the charge",
  travel: "Pressure them on the catch",
};

/**
 * Up to three cues for one player: the clearest strength to take away, then the
 * clearest weakness to use, and so on, never the same cue twice.
 */
export function playerTips(strengths: PrepNote[], weaknesses: PrepNote[], commonTurnovers: Array<{ type?: string }> = []): PrepTip[] {
  const cue = (n: PrepNote, side: "s" | "w") => {
    if (side === "w" && n.key === "tovPg") {
      const kind = commonTurnovers.map((t) => t?.type).find((t) => t && TURNOVER_CUES[t]);
      if (kind) return TURNOVER_CUES[kind];
    }
    return (side === "s" ? AGAINST_STRENGTH : AGAINST_WEAKNESS)[n.key] ?? null;
  };
  const out: PrepTip[] = [];
  for (let i = 0; i < Math.max(strengths.length, weaknesses.length) && out.length < 3; i++) {
    for (const [n, side] of [[strengths[i], "s"], [weaknesses[i], "w"]] as const) {
      const t = n ? cue(n, side) : null;
      if (t && !out.some((o) => o.text === t) && out.length < 3) out.push({ key: `${side}:${n!.key}`, text: t });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The team

/** A ranked team number from the report: its key, rank and how many teams. */
interface Ranked { key: string; rank: number | null; of: number | null }

/** Where a team is strong (top third of the league). `group` keeps one cue per theme. */
const TEAM_GOOD: Record<string, { cue: string; group: string }> = {
  efgPct: { cue: "Contest every shot: they shoot it well", group: "shooting" },
  tovPct: { cue: "Don't gamble for steals: they rarely turn it over", group: "ball" },
  orebPct: { cue: "Box out on every shot: they crash the glass", group: "glass" },
  drebPct: { cue: "Get back after a miss: they clean up their own glass", group: "glass" },
  ftRate: { cue: "Defend without fouling: they get to the line", group: "fouls" },
  astPct: { cue: "Talk through screens and stay with cutters: they share it", group: "passing" },
  oppEfgPct: { cue: "Move the ball for an open look: they contest well", group: "shooting-d" },
  forcedTovPct: { cue: "Strong, simple passes: they force turnovers", group: "pressure" },
};

/** Where a team struggles (bottom third). */
const TEAM_STRUGGLE: Record<string, { cue: string; group: string }> = {
  defRating: { cue: "Be aggressive: they give up a lot of points", group: "defence" },
  efgPct: { cue: "Make them shoot contested jumpers", group: "shooting" },
  tovPct: { cue: "Pressure the ball: they turn it over", group: "ball" },
  orebPct: { cue: "Secure the rebound and run", group: "glass" },
  drebPct: { cue: "Crash the offensive glass", group: "glass" },
  astPct: { cue: "Help on drives: they play a lot of one-on-one", group: "passing" },
  oppEfgPct: { cue: "Be ready to shoot: they give up good looks", group: "shooting-d" },
  forcedTovPct: { cue: "Be patient with the ball: they don't pressure much", group: "pressure" },
  oppFtRate: { cue: "Attack the rim: they foul", group: "fouls" },
};

/** How they play: near the top of the league (fast, lots of threes) or near the bottom. */
const TEAM_STYLE_HIGH: Record<string, { cue: string; group: string }> = {
  pace: { cue: "Sprint back in transition: they play fast", group: "transition" },
  ptsShareFastBreak: { cue: "Sprint back in transition: they score on the break", group: "transition" },
  threeRate: { cue: "Run them off the three-point line", group: "three" },
  ptsShareThrees: { cue: "Run them off the three-point line", group: "three" },
  ptsShareInPaint: { cue: "Wall up and protect the paint", group: "paint" },
  ptsShareSecondChance: { cue: "Box out: second chances are a big part of their scoring", group: "glass" },
  ptsShareOffTurnovers: { cue: "Look after the ball: they punish turnovers", group: "pressure" },
};
const TEAM_STYLE_LOW: Record<string, { cue: string; group: string }> = {
  pace: { cue: "Be ready for long possessions: they slow it down", group: "transition" },
  threeRate: { cue: "Pack the paint: they rarely shoot threes", group: "three" },
};

const band = (of: number) => Math.max(2, Math.round(of / 3));

/**
 * Up to four cues for the team, most clear-cut first: their best and worst ranks
 * (already picked out as goodAt and struggle) and any style near either end of
 * the league. One cue per theme.
 */
export function teamTips(report: { goodAt: Ranked[]; struggle: Ranked[]; expect: Ranked[] }): PrepTip[] {
  type C = { cue: string; group: string; edge: number; key: string };
  const out: C[] = [];
  const push = (map: Record<string, { cue: string; group: string }>, n: Ranked, edge: number) => {
    const hit = map[n.key];
    if (hit) out.push({ ...hit, edge, key: `team:${n.key}` });
  };
  // edge: 0 = first or last in the league, rising towards the middle.
  for (const n of report.goodAt) if (n.rank != null && n.of) push(TEAM_GOOD, n, (n.rank - 1) / n.of);
  for (const n of report.struggle) if (n.rank != null && n.of) push(TEAM_STRUGGLE, n, (n.of - n.rank) / n.of);
  for (const n of report.expect) {
    if (n.rank == null || !n.of || n.of < 4) continue;
    if (n.rank <= band(n.of)) push(TEAM_STYLE_HIGH, n, (n.rank - 1) / n.of);
    else if (n.rank > n.of - band(n.of)) push(TEAM_STYLE_LOW, n, (n.of - n.rank) / n.of);
  }
  const seen = new Set<string>();
  return out
    .sort((a, b) => a.edge - b.edge)
    .filter((c) => !seen.has(c.group) && !!seen.add(c.group))
    .slice(0, 4)
    .map((c) => ({ key: c.key, text: c.cue }));
}

// ---------------------------------------------------------------------------
// The model's cues (prepTipsAi.ts makes the call): what it reads, and the checks
// every cue has to pass before it replaces the phrasebook's.

export const MAX_PLAYER_TIPS = 3;
export const MAX_TEAM_TIPS = 4;
const MAX_TIP_CHARS = 70;

export interface AiTips {
  players: Array<{ player: number; cues: Array<{ basis: string; text: string }> }>;
  team: Array<{ basis: string; text: string }>;
}

const noteLine = (side: "s" | "w", n: PrepNote) => `  - [${side}:${n.key}] ${n.label}: ${n.value}${n.compare ? `. ${n.compare}` : ""}`;

/** The keys a player's cues may answer. */
export function playerBases(p: PrepPlayer): Set<string> {
  const keys = [...p.strengths.map((n) => `s:${n.key}`), ...p.weaknesses.map((n) => `w:${n.key}`)];
  if (p.topZone) keys.push("topZone");
  if (p.leans) keys.push("leans");
  return new Set(keys);
}

const rankLine = (n: PrepNumber) =>
  `  - [team:${n.key}] ${n.label}: ${n.value}${n.rank != null && n.of ? `, ${n.rank} of ${n.of} in the league` : ""}${n.leagueAvg ? ` (league average ${n.leagueAvg})` : ""}`;

/** The report as the model reads it: only the items a cue may answer, each with its key. */
export function tipsPrompt(report: PrepReport): string {
  const players = report.players.map((p, i) => {
    const lines = [
      `Player ${i + 1}: ${p.ppg.toFixed(1)} points, ${p.rebPg.toFixed(1)} rebounds and ${p.astPg.toFixed(1)} assists a game${p.mpg != null ? ` in ${Math.round(p.mpg)} minutes` : ""}`,
      p.strengths.length ? "  Strengths:" : "  Strengths: none stand out",
      ...p.strengths.map((n) => noteLine("s", n)),
      p.weaknesses.length ? "  Weaknesses:" : "  Weaknesses: none stand out",
      ...p.weaknesses.map((n) => noteLine("w", n)),
    ];
    if (p.topZone) lines.push(`  - [topZone] Most of their shots: ${p.topZone.label} (${p.topZone.share}%)`);
    if (p.leans) lines.push(`  - [leans] Of their shots from the sides, ${p.leans.pct}% come from the ${p.leans.side}`);
    return lines.join("\n");
  });
  const style = styleAtTheEnds(report);
  const team = [
    report.goodAt.length ? "What they're good at:" : "",
    ...report.goodAt.map(rankLine),
    report.struggle.length ? "Where they struggle:" : "",
    ...report.struggle.map(rankLine),
    style.length ? "How they play (near the top or bottom of the league):" : "",
    ...style.map(rankLine),
  ].filter(Boolean);
  return `<report>\nTheir top five:\n\n${players.join("\n\n")}\n\nThe team (${report.record}, ${report.gamesAnalysed} games):\n${team.join("\n") || "No team ranks yet."}\n</report>`;
}

/** How they play, where it's near the top or bottom of the league (the middle says nothing to act on). */
function styleAtTheEnds(report: PrepReport): PrepNumber[] {
  const ranked = new Set([...report.goodAt, ...report.struggle].map((n) => n.key));
  return report.expect.filter((n) => n.rank != null && !!n.of && n.of >= 4 && !ranked.has(n.key) && (n.rank <= band(n.of) || n.rank > n.of - band(n.of)));
}

/** The team items a team cue may answer: the ones the model was shown. */
export function teamBases(report: PrepReport): Set<string> {
  return new Set([...report.goodAt, ...report.struggle, ...styleAtTheEnds(report)].map((n) => `team:${n.key}`));
}

/** A cue fit to show, or null: short, no numbers, no names, no he/she, no shouting. */
export function cleanTip(raw: unknown, names: string[]): string | null {
  let t = String(raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s*[—–]\s*/g, ": ")
    .trim()
    .replace(/[.\s]+$/, "");
  if (!t) return null;
  t = t[0].toUpperCase() + t.slice(1);
  if (t.length < 8 || t.length > MAX_TIP_CHARS) return null;
  // Digits, percentages, exclamation marks, emoji (astral characters and the symbol block).
  if (/[\d%!\u2600-\u27BF\uD800-\uDFFF]/.test(t)) return null;
  if (/\b(he|him|his|she|her|hers|himself|herself)\b/i.test(t)) return null;
  const lower = t.toLowerCase();
  if (names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower))) return null;
  return t;
}

/** Name parts long enough to spot in a cue ("Iguma", "Osifo-Henry"), lower case. */
function nameParts(report: PrepReport): string[] {
  const parts = report.players.flatMap((p) => p.name.toLowerCase().split(/[\s.]+/)).filter((w) => w.length >= 3);
  return Array.from(new Set(parts));
}

/**
 * The model's cues in place of the phrasebook's, wherever it gave at least one
 * that passes. A player or the team with none that pass keeps the phrasebook.
 */
export function applyAiTips(report: PrepReport, ai: AiTips): PrepReport {
  const names = nameParts(report);
  const used = new Set<string>();
  const take = (cues: Array<{ basis: string; text: string }> | undefined, allowed: Set<string>, max: number) => {
    const out: PrepTip[] = [];
    const bases = new Set<string>();
    for (const c of cues ?? []) {
      if (out.length >= max) break;
      if (!c || !allowed.has(c.basis) || bases.has(c.basis)) continue;
      const t = cleanTip(c.text, names);
      if (!t || used.has(t.toLowerCase())) continue;
      out.push({ key: c.basis, text: t });
      bases.add(c.basis);
      used.add(t.toLowerCase());
    }
    return out;
  };
  let wrote = 0;
  const players = report.players.map((p, i) => {
    const mine = ai.players?.find((x) => x?.player === i + 1);
    const tips = take(mine?.cues, playerBases(p), MAX_PLAYER_TIPS);
    if (!tips.length) return p;
    wrote++;
    return { ...p, tips };
  });
  const team = take(ai.team, teamBases(report), MAX_TEAM_TIPS);
  if (team.length) wrote++;
  if (!wrote) return report;
  return { ...report, players, teamTips: team.length ? team : report.teamTips, tipsBy: "ai" };
}
