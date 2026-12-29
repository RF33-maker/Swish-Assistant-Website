import { computeSwishScore } from "./swishScore";
import { clubDisplayName } from "./teamIdentity";

/**
 * Finds the moments in one game that the alerts in shared/notificationAlerts.ts
 * describe, from what the worker already stores: the schedule status, the live
 * play-by-play (live_events) and the live box score (player_stats).
 *
 * Pure: no database, no clock. The sender (server/pushAlerts.ts) loads the
 * rows, calls detectGameAlerts every minute and works out who gets what. Each
 * moment has an eventKey that stays the same on every run, so the sender's log
 * stops a repeat.
 *
 * Play-by-play moments carry when they happened, so the sender can drop stale
 * ones (a sender switched on mid-game must not announce tip-off an hour late).
 * Box-score moments (milestones) only fire while the game is live, or in the
 * minutes after full time, since a box score says what, not when.
 */

export interface AlertTeam {
  /** Name as imported; the alert text shows clubDisplayName(name). */
  name: string;
  teamId: string | null;
  /** Final or current points, from team_stats. */
  score: number | null;
  /** The feed's short code (team_stats.code), e.g. "LON". Tidied by teamCode. */
  code?: string | null;
}

export interface AlertGame {
  gameKey: string;
  /** game_schedule.status: scheduled, live, final, error (error can mean a break). */
  status: string;
  /** game_schedule.final_detected_at, for the full-time alerts' time. */
  finalDetectedAt: string | null;
  home: AlertTeam;
  away: AlertTeam;
  /** The competition's name, for the short tag on game titles ("Full time – SLBW"). */
  competition?: string | null;
}

/**
 * A team's short code for alert lines: the feed's code tidied ("KR." → "KR",
 * "CoB" → "COB"), or, when it is missing or too long to be a code ("Derby",
 * "Hatter"), the first three letters of the club's name.
 */
export function teamCode(name: string, code?: string | null): string {
  const tidy = (code ?? "").replace(/[^A-Za-z0-9\u00C0-\u024F]/g, "").toUpperCase();
  if (tidy.length >= 2 && tidy.length <= 4) return tidy;
  const words = clubDisplayName(name).split(/\s+/).filter((w) => !/^(the|team|club|bc|fc)$/i.test(w));
  const first = (words[0] ?? name).replace(/[^A-Za-z0-9\u00C0-\u024F]/g, "");
  return first.slice(0, 3).toUpperCase() || tidy.slice(0, 3);
}

/**
 * A competition's short tag: "SLB Women Championship 2026-27" → "SLBW",
 * "NBL Division One 2026-27" → "NBL1", "WNBL National Cup 26-27" → "WNBL Cup",
 * "REBA SL 18U Bristol stop FIBA" → "REBA 18U". Leagues known by an acronym
 * keep it; others use their initials ("Icelandic Women's Premier League" → "IWPL").
 */
export function competitionTag(name: string | null | undefined): string | null {
  if (!name) return null;
  let n = name
    .replace(/\b(19|20)\d{2}\s*[-/–]\s*(\d{2}|\d{4})\b|\b\d{2}-\d{2}\b|\b(19|20)\d{2}\b/g, "")
    .replace(/\bFIBA\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const age = (n.match(/\b(\d{2}U|\d{2}\+)/i)?.[1] ?? n.match(/\bunder[ -]?(\d{2})\b/i)?.[1]?.concat("U"))?.toUpperCase();
  const div = n.match(/\bD(\d)\b/)?.[1];
  const cup = /\bcup\b/i.test(n);
  const trophy = /\btrophy\b/i.test(n);
  const words = n.split(" ");
  const acronym = /^[A-Z]{2,6}$/.test(words[0]) ? words[0] : null;
  let tag: string;
  if (acronym) {
    tag = acronym;
    if (/\bwom[ae]n'?s?\b/i.test(n) && !tag.startsWith("W")) tag += "W";
    if (/\bdivision one\b|\bD1\b/i.test(n)) tag += "1";
    else if (/\bdivision two\b|\bD2\b/i.test(n)) tag += "2";
  } else {
    if (/^british championship basketball$/i.test(n)) return "BCB";
    tag = words
      .filter((w) => !/^(of|the|and|&|stop|D\d)$/i.test(w) && /^[A-Za-z\u00C0-\u024F]/.test(w))
      .map((w) => w[0].toUpperCase())
      .join("");
    if (div) tag += ` D${div}`;
  }
  if (age && !tag.includes(age)) tag += ` ${age}`;
  else if (cup) tag += " Cup";
  else if (trophy) tag += " Trophy";
  return tag || null;
}

/** Game-level alerts whose title carries the competition tag. */
const TAGGED_TITLES = new Set(["tip_off", "quarter_scores", "halftime", "overtime", "close_finish", "final", "upset"]);

export interface AlertEventRow {
  action_number: number;
  period: number | null;
  period_type: string | null;
  /** "MM:SS:cc" left in the period. */
  clock: string | null;
  action_type: string | null;
  sub_type: string | null;
  /** 1 home, 2 away, 0 neither. */
  team_no: number | null;
  /** "home-away" after this action. */
  score: string | null;
  scoring: boolean | null;
  success: boolean | null;
  player_name: string | null;
  shirt_number: string | null;
  created_at: string | null;
}

export interface AlertPlayerLine {
  playerId: string;
  name: string;
  /** "1" home, "2" away (player_stats.side). */
  side: string | null;
  shirt: string | null;
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  tov: number;
  threes: number;
  fgm: number;
  fga: number;
  fta: number;
}

/** League positions of the two sides, for "Upset on". Leave out when unknown. */
export interface AlertStandings {
  home: { position: number; played: number };
  away: { position: number; played: number };
}

export interface DetectedAlert {
  /** A key from NOTIFICATION_ALERTS. */
  alertKey: string;
  /** The same on every run for the same moment, e.g. "points_30:<game>:<player>". */
  eventKey: string;
  title: string;
  body: string;
  /** For player alerts: who it is about (opens their row in the box score). */
  playerId: string | null;
  /** Which side it is about, when it is about one: 1 home, 2 away. */
  side: 1 | 2 | null;
  /** When it happened, from the play-by-play or full time. Null for box-score moments. */
  happenedAt: string | null;
  /**
   * Alerts that say the same thing at different sizes share a group, e.g. a
   * player's 20/30/40 points. Per person the sender sends only the highest
   * rank they get, and logs the rest as sent so they never arrive late.
   */
  group?: { key: string; rank: number };
}

const UPSET_MIN_PLAYED = 3;
/** Places apart in the table, e.g. 7th leading 2nd. Closer than this isn't an upset. */
const UPSET_MIN_PLACES = 5;
const COMEBACK_DOWN = 15;
const COMEBACK_WITHIN = 3;
const CLOSE_SECONDS = 180;
const CLOSE_MARGIN = 5;
/** A game-winner: the last go-ahead basket, within one shot clock of the end. */
const WINNER_SECONDS = 24;
/** A run: this many points in a row with none for the other side. */
const RUN_POINTS = 10;

/** "04:32:10" → 272.1 seconds; null if unreadable. */
export function clockSeconds(clock: string | null | undefined): number | null {
  const m = String(clock ?? "").match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 100 : 0);
}

/** "37-46" → [37, 46]. */
export function parseScore(score: string | null | undefined): [number, number] | null {
  const m = String(score ?? "").match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const ordinal = (n: number) => {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
};

/** 272 → "4:32"; under a minute keeps tenths: 4.3 → "4.3s". */
export function clockText(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.floor(seconds * 10) / 10)}s`;
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * "Xaviera Alexandria Dyer" → "X. Dyer", "Isabel Vilolo Dos Santos" → "I. Dos Santos".
 * Names already short ("K. Farrell") or of one word are kept.
 */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || /^[A-Za-zÀ-ÿ]\.$/.test(words[0])) return words.join(" ");
  // "Jr", "II" and the like stay with the surname ("E. Reynolds II", not "E. Ii").
  const SUFFIX = /^(jr|sr|ii|iii|iv|v)\.?$/i;
  let end = words.length;
  while (end > 2 && SUFFIX.test(words[end - 1])) end -= 1;
  const suffix = words.slice(end).map((w) => (/^(jr|sr)\.?$/i.test(w) ? w[0].toUpperCase() + w.slice(1, 2).toLowerCase() : w.toUpperCase()));
  const PARTICLES = /^(da|de|del|della|der|di|do|dos|du|la|le|van|von|st\.?|mac|mc|al|el|bin|ben)$/i;
  let start = end - 1;
  while (start > 1 && PARTICLES.test(words[start - 1])) start -= 1;
  const surname = words.slice(start, end).join(" ");
  // A very short surname ("Ou", "Lee") says little on its own: use the first name in full.
  const first = surname.replace(/[^A-Za-zÀ-ÿ]/g, "").length <= 3 ? words[0] : `${words[0][0].toUpperCase()}.`;
  return [first, surname, ...suffix].join(" ");
}

/** Where a game stands at one moment, for the last line of an alert. */
interface Moment {
  period: number | null;
  overtime: boolean;
  /** Seconds left in the period, when known. */
  left: number | null;
  /** The period has just ended (a break). */
  ended: boolean;
}

const periodLabel = (m: Moment) => {
  if (m.overtime) {
    const n = Math.max(1, (m.period ?? 5) - 4);
    return n === 1 ? "OT" : `OT${n}`;
  }
  return `Q${m.period ?? 1}`;
};

/** One emoji at the end of each title, the same for an alert type every time. */
export const ALERT_EMOJI: Record<string, string> = {
  tip_off: "🏀",
  quarter_scores: "🔔",
  halftime: "⏸️",
  overtime: "⏱️",
  comeback: "🔥",
  close_finish: "😬",
  upset: "🚨",
  final: "🏁",
  game_winner: "🎯",
  run: "⚡",
  top_performer: "⭐",
  perfect_shooting: "🎯",
  double_double: "💪",
  triple_double: "💪",
  points_20: "🤯",
  points_30: "🤯",
  points_40: "🤯",
  rebounds_15: "🤯",
  assists_10: "🤯",
  threes_6: "🤯",
  pickem_reminder: "🗓️",
  ticket_reminders: "🎟️",
};

const sideOf = (p: AlertPlayerLine): 1 | 2 | null => (p.side === "1" ? 1 : p.side === "2" ? 2 : null);

const isOvertime = (e: Pick<AlertEventRow, "period" | "period_type">) =>
  /^OVERTIME$/i.test(e.period_type ?? "") || (e.period ?? 0) > 4;

export function detectGameAlerts(
  game: AlertGame,
  events: AlertEventRow[],
  players: AlertPlayerLine[],
  standings: AlertStandings | null = null,
): DetectedAlert[] {
  const g = game.gameKey;
  const homeName = clubDisplayName(game.home.name);
  const awayName = clubDisplayName(game.away.name);
  const fullName = (side: 1 | 2) => (side === 1 ? homeName : awayName);
  // Score lines use short codes ("ESS beat LON 84–80"), unless both come out the same.
  const codes = [teamCode(game.home.name, game.home.code), teamCode(game.away.name, game.away.code)];
  const sideName = codes[0] !== codes[1] ? (side: 1 | 2) => codes[side - 1] : fullName;
  const matchup = `${homeName} v ${awayName}`;
  const tag = competitionTag(game.competition);
  /**
   * "Stjarnan lead Valur 52–50 · 4:12 Q3": the score from one side's point of
   * view (the player's team, for a player alert), else from the leader's.
   */
  const scoreFrom = (h: number, a: number, mine: 1 | 2 | null, verb: { lead: string; trail: string; level: string }) => {
    const me: 1 | 2 = mine ?? (a > h ? 2 : 1);
    const [us, them] = me === 1 ? [h, a] : [a, h];
    const other = me === 1 ? 2 : 1;
    if (us === them) return `${sideName(1)} and ${sideName(2)} ${verb.level} ${h}–${a}`;
    return `${sideName(me)} ${us > them ? verb.lead : verb.trail} ${sideName(other)} ${us}–${them}`;
  };
  const liveState = (h: number, a: number, m: Moment | null, mine: 1 | 2 | null = null) => {
    const line = scoreFrom(h, a, mine, { lead: "lead", trail: "trail", level: "level" });
    if (!m) return line;
    if (m.ended) return `${line} · ${!m.overtime && m.period === 2 ? "Half time" : `End of ${periodLabel(m)}`}`;
    return m.left !== null ? `${line} · ${clockText(m.left)} ${periodLabel(m)}` : `${line} · ${periodLabel(m)}`;
  };
  const finalState = (h: number, a: number, mine: 1 | 2 | null = null, overtime = false) =>
    `${scoreFrom(h, a, mine, { lead: "beat", trail: "lost to", level: "drew with" }).replace(/ and (.+) drew with /, " drew with $1 ")}${overtime ? " (OT)" : ""}`;
  const status = (game.status || "").toLowerCase();
  const isFinal = status === "final";
  const inPlay = status === "live" || status === "error";

  const out: DetectedAlert[] = [];
  const add = (a: Omit<DetectedAlert, "playerId" | "side"> & Partial<Pick<DetectedAlert, "playerId" | "side">>) => {
    const emoji = ALERT_EMOJI[a.alertKey];
    const title = tag && TAGGED_TITLES.has(a.alertKey) ? `${a.title} – ${tag}` : a.title;
    out.push({ playerId: null, side: null, ...a, title: emoji ? `${title} ${emoji}` : title });
  };

  const sorted = [...events].sort((a, b) => a.action_number - b.action_number);
  const byShirt = (side: number | null, shirt: string | null) =>
    players.find((p) => String(p.side) === String(side) && (p.shirt ?? "").trim() === (shirt ?? "").trim() && !!shirt);

  const withTopScorer = (line: string) => {
    const top = topScorerLine();
    return top ? `${line}\n${top}` : line;
  };
  // Points so far by player, from the play-by-play, for the top scorer at each break.
  const pointsSoFar = new Map<string, { side: 1 | 2; shirt: string; name: string; pts: number }>();
  const POINTS: Record<string, number> = { "3pt": 3, "2pt": 2, freethrow: 1 };
  const topScorerLine = (): string | null => {
    let best: { side: 1 | 2; shirt: string; name: string; pts: number } | null = null;
    for (const p of Array.from(pointsSoFar.values())) if (!best || p.pts > best.pts) best = p;
    if (!best || best.pts <= 0) return null;
    const name = byShirt(best.side, best.shirt)?.name || best.name;
    return name ? `Top scorer: ${shortName(name)} (${sideName(best.side)}), ${best.pts} pts` : null;
  };

  // Play-by-play moments.
  let tipped = false;
  let closeSent = false;
  let upsetSent = false;
  let otCount = 0;
  const comebackSent = new Set<1 | 2>();
  // The current run: who is scoring, the score when it began, and whether it was sent.
  let prevMade: [number, number] = [0, 0];
  let run = null as { side: 1 | 2; from: [number, number]; start: number; sent: boolean } | null;
  const worstDeficit: Record<1 | 2, number> = { 1: 0, 2: 0 };
  let lastScore: [number, number] = [0, 0];
  let lastMoment: Moment | null = null;
  const momentOf = (e: AlertEventRow, ended = false): Moment => ({ period: e.period, overtime: isOvertime(e), left: clockSeconds(e.clock), ended });

  for (const e of sorted) {
    const type = (e.action_type ?? "").toLowerCase();
    const sub = (e.sub_type ?? "").toLowerCase();
    const at = e.created_at;
    const score = parseScore(e.score) ?? lastScore;
    lastScore = score;
    const [h, a] = score;
    if (e.period != null) lastMoment = momentOf(e, (e.action_type ?? "").toLowerCase() === "period" && (e.sub_type ?? "").toLowerCase() === "end");
    if (e.scoring && e.success !== false && POINTS[type] && (e.team_no === 1 || e.team_no === 2) && (e.shirt_number || e.player_name)) {
      const k = `${e.team_no}:${(e.shirt_number ?? "").trim() || e.player_name}`;
      const cur = pointsSoFar.get(k) ?? { side: e.team_no as 1 | 2, shirt: (e.shirt_number ?? "").trim(), name: e.player_name ?? "", pts: 0 };
      cur.pts += POINTS[type];
      pointsSoFar.set(k, cur);
    }

    if (!tipped && ((type === "game" && sub === "start") || (type === "period" && sub === "start" && e.period === 1 && !isOvertime(e)))) {
      tipped = true;
      add({ alertKey: "tip_off", eventKey: `tip_off:${g}`, title: "Tip-off", body: `${matchup} is under way`, happenedAt: at });
    }

    if (type === "period" && sub === "end" && !isOvertime(e)) {
      if (e.period === 1 || e.period === 3) {
        add({
          alertKey: "quarter_scores",
          eventKey: `quarter_scores:${g}:${e.period}`,
          title: `End of Q${e.period}`,
          body: withTopScorer(scoreFrom(h, a, null, { lead: "lead", trail: "trail", level: "level" })),
          happenedAt: at,
        });
      } else if (e.period === 2) {
        add({ alertKey: "halftime", eventKey: `halftime:${g}`, title: "Half time", body: withTopScorer(scoreFrom(h, a, null, { lead: "lead", trail: "trail", level: "level" })), happenedAt: at });
      }
    }

    if (type === "period" && sub === "start" && isOvertime(e)) {
      otCount += 1;
      add({
        alertKey: "overtime",
        eventKey: `overtime:${g}:${otCount}`,
        title: otCount === 1 ? "Overtime" : `Overtime ${otCount}`,
        body: `${sideName(1)} and ${sideName(2)} level ${h}–${a} after ${otCount === 1 ? "the 4th" : "overtime"}`,
        happenedAt: at,
      });
    }

    const made = !!e.scoring && e.success !== false && parseScore(e.score) !== null;
    if (!made) continue;

    // Runs: 10 or more points in a row for one side, sent once per run.
    const scorer: 1 | 2 | null = h > prevMade[0] && a === prevMade[1] ? 1 : a > prevMade[1] && h === prevMade[0] ? 2 : null;
    if (!scorer) run = null;
    else if (run?.side !== scorer) run = { side: scorer, from: prevMade, start: e.action_number, sent: false };
    prevMade = score;
    if (run && !run.sent) {
      const pts = run.side === 1 ? h - run.from[0] : a - run.from[1];
      if (pts >= RUN_POINTS) {
        run.sent = true;
        add({
          alertKey: "run",
          eventKey: `run:${g}:${run.start}`,
          // "an 11–0 run", "an 18–0 run", "a 10–0 run".
          title: `${fullName(run.side)} on ${/^(8|11|18)/.test(String(pts)) ? "an" : "a"} ${pts}–0 run`,
          body: liveState(h, a, momentOf(e), run.side),
          side: run.side,
          happenedAt: at,
        });
      }
    }

    // Comebacks: a side that was down 15 or more is back within 3.
    worstDeficit[1] = Math.max(worstDeficit[1], a - h);
    worstDeficit[2] = Math.max(worstDeficit[2], h - a);
    for (const side of [1, 2] as const) {
      const deficit = side === 1 ? a - h : h - a;
      if (!comebackSent.has(side) && worstDeficit[side] >= COMEBACK_DOWN && deficit <= COMEBACK_WITHIN) {
        comebackSent.add(side);
        const where = deficit > 0 ? `within ${deficit}` : deficit === 0 ? "level" : `ahead by ${-deficit}`;
        add({
          alertKey: "comeback",
          eventKey: `comeback:${g}:${side}`,
          title: `Comeback: ${fullName(side)}`,
          body: `Were down ${worstDeficit[side]}, now ${where}\n${liveState(h, a, momentOf(e), side)}`,
          side,
          happenedAt: at,
        });
      }
    }

    // Close finish: within 5 in the last 3 minutes of the 4th or of overtime.
    const left = clockSeconds(e.clock);
    const lastPeriod = isOvertime(e) || e.period === 4;
    if (!closeSent && lastPeriod && left !== null && left <= CLOSE_SECONDS && Math.abs(h - a) <= CLOSE_MARGIN) {
      closeSent = true;
      add({
        alertKey: "close_finish",
        eventKey: `close_finish:${g}`,
        title: "Close finish",
        body: liveState(h, a, momentOf(e)),
        happenedAt: at,
      });
    }

    // Upset on: a side well below the other in the table leading in the 4th.
    if (!upsetSent && standings && e.period === 4 && !isOvertime(e) && h !== a) {
      const { home, away } = standings;
      if (home.played >= UPSET_MIN_PLAYED && away.played >= UPSET_MIN_PLAYED) {
        const leader: 1 | 2 = h > a ? 1 : 2;
        const leaderPos = leader === 1 ? home.position : away.position;
        const otherPos = leader === 1 ? away.position : home.position;
        if (leaderPos - otherPos >= UPSET_MIN_PLACES) {
          upsetSent = true;
          add({
            alertKey: "upset",
            eventKey: `upset:${g}`,
            title: "Upset on",
            body: `${sideName(leader)} (${ordinal(leaderPos)}) lead ${sideName(leader === 1 ? 2 : 1)} (${ordinal(otherPos)}) ${Math.max(h, a)}–${Math.min(h, a)} · ${clockText(left ?? 0)} Q4`,
            side: leader,
            happenedAt: at,
          });
        }
      }
    }
  }

  const fullTimeFresh = isFinal ? game.finalDetectedAt : null;

  // Full time.
  if (isFinal) {
    const h = game.home.score ?? lastScore[0];
    const a = game.away.score ?? lastScore[1];
    const wentToOt = sorted.some((e) => isOvertime(e));
    const ft = (mine: 1 | 2 | null = null) => finalState(h, a, mine, wentToOt);
    const winner: 1 | 2 | null = h > a ? 1 : a > h ? 2 : null;

    // Best Swish Score of the game, for the full-time line and Top performer.
    const scored = players
      .filter((p) => p.pts + p.reb + p.ast > 0)
      .map((p) => {
        const side = sideOf(p);
        const won = winner && side ? side === winner : null;
        return { p, side, score: computeSwishScore({ pts: p.pts, reb: p.reb, ast: p.ast, stl: p.stl, blk: p.blk, tov: p.tov, fga: p.fga, fta: p.fta, won }) };
      })
      .sort((x, y) => y.score - x.score);

    // Full time: the result, then the winning side's best player.
    const winnersBest = winner ? scored.find((x) => x.side === winner) : undefined;
    add({
      alertKey: "final",
      eventKey: `final:${g}`,
      title: "Full time",
      body: winnersBest ? `${ft()}\n${shortName(winnersBest.p.name)}: ${statLine(winnersBest.p)}` : ft(),
      happenedAt: fullTimeFresh,
    });

    // Game-winner: the last lead change came in the final 24 seconds and that side won.
    let before: [number, number] = [0, 0];
    let lastLeadChange: AlertEventRow | null = null;
    for (const e of sorted) {
      const s = parseScore(e.score);
      if (!s) continue;
      if (e.scoring && e.success !== false) {
        const sideBefore = Math.sign(before[0] - before[1]);
        const sideAfter = Math.sign(s[0] - s[1]);
        if (sideAfter !== 0 && sideAfter !== sideBefore) lastLeadChange = e;
      }
      before = s;
    }
    const finalPeriod = sorted.reduce((p, e) => Math.max(p, e.period ?? 0), 0);
    if (winner && lastLeadChange && lastLeadChange.period === finalPeriod && lastLeadChange.team_no === winner) {
      const left = clockSeconds(lastLeadChange.clock);
      if (left !== null && left <= WINNER_SECONDS) {
        const shooter = byShirt(lastLeadChange.team_no, lastLeadChange.shirt_number);
        const who = shooter?.name || lastLeadChange.player_name;
        add({
          alertKey: "game_winner",
          eventKey: `game_winner:${g}`,
          title: who ? `Game-winner: ${shortName(who)}` : "Game-winner",
          body: `Go-ahead basket with ${clockText(left)} left\n${ft(winner)}`,
          side: winner,
          playerId: shooter?.playerId ?? null,
          happenedAt: fullTimeFresh,
        });
      }
    }

    // Top performer: the best Swish Score of the game.
    const best = scored[0];
    if (best) {
      add({
        alertKey: "top_performer",
        eventKey: `top_performer:${g}`,
        title: `Top performer: ${shortName(best.p.name)}`,
        body: `${statLine(best.p)}\n${ft(best.side)}`,
        playerId: best.p.playerId,
        side: best.side,
        happenedAt: fullTimeFresh,
      });
    }

    // Perfect shooting is only certain once the game is over.
    for (const p of players) {
      if (p.fga >= 8 && p.fgm === p.fga) {
        add({
          alertKey: "perfect_shooting",
          eventKey: `perfect_shooting:${g}:${p.playerId}`,
          title: `${shortName(p.name)}: ${p.fgm} of ${p.fga} shooting`,
          body: `${statLine(p)}\n${ft(sideOf(p))}`,
          playerId: p.playerId,
          side: sideOf(p),
          happenedAt: fullTimeFresh,
        });
      }
    }
  }

  // Milestones, live (and in the minutes after full time, for the last basket).
  if (inPlay || isFinal) {
    const happenedAt = isFinal ? fullTimeFresh : null;
    const wentToOt = sorted.some((e) => isOvertime(e));
    // The game around the moment: the score from the player's side, and the clock.
    const where = (side: 1 | 2 | null) =>
      isFinal
        ? finalState(game.home.score ?? lastScore[0], game.away.score ?? lastScore[1], side, wentToOt)
        : sorted.length
          ? liveState(lastScore[0], lastScore[1], lastMoment, side)
          : `${sideName(1)} v ${sideName(2)}`;
    for (const p of players) {
      const side = sideOf(p);
      const who = shortName(p.name);
      const milestone = (alertKey: string, stat: number, at: number, label: string, group: string) => {
        if (stat < at) return;
        add({
          alertKey,
          eventKey: `${alertKey}:${g}:${p.playerId}`,
          title: `${who}: ${stat} ${label}`,
          body: `${statLine(p, group === "threes")}\n${where(side)}`,
          playerId: p.playerId,
          side,
          happenedAt,
          group: { key: `${group}:${p.playerId}`, rank: at },
        });
      };
      milestone("points_20", p.pts, 20, "points", "points");
      milestone("points_30", p.pts, 30, "points", "points");
      milestone("points_40", p.pts, 40, "points", "points");
      milestone("rebounds_15", p.reb, 15, "rebounds", "rebounds");
      milestone("assists_10", p.ast, 10, "assists", "assists");
      milestone("threes_6", p.threes, 6, "threes", "threes");

      const tens = [p.pts, p.reb, p.ast, p.stl, p.blk].filter((v) => v >= 10).length;
      if (tens >= 2) {
        const triple = tens >= 3;
        add({
          alertKey: triple ? "triple_double" : "double_double",
          eventKey: `${triple ? "triple_double" : "double_double"}:${g}:${p.playerId}`,
          title: `${who}: ${triple ? "triple-double" : "double-double"}`,
          body: `${statLine(p)}\n${where(side)}`,
          playerId: p.playerId,
          side,
          happenedAt,
          group: { key: `doubles:${p.playerId}`, rank: triple ? 3 : 2 },
        });
        // A triple-double is also a double-double: offered at the lower rank so
        // someone with only double-doubles switched on still hears about it.
        if (triple) {
          add({
            alertKey: "double_double",
            eventKey: `double_double:${g}:${p.playerId}`,
            title: `${who}: double-double`,
            body: `${statLine(p)}\n${where(side)}`,
            playerId: p.playerId,
            side,
            happenedAt,
            group: { key: `doubles:${p.playerId}`, rank: 2 },
          });
        }
      }
    }
  }

  return out;
}

/**
 * "31 pts, 12 reb, 4 ast, 3 3PM": points always, rebounds and assists when
 * there are any, steals, blocks and threes when there are 3 or more (threes
 * always for a threes alert). Short labels, as a box score has them.
 */
export function statLine(p: AlertPlayerLine, threesAlways = false): string {
  const parts: Array<[number, string, boolean]> = [
    [p.pts, "pts", true],
    [p.reb, "reb", p.reb > 0],
    [p.ast, "ast", p.ast > 0],
    [p.stl, "stl", p.stl >= 3],
    [p.blk, "blk", p.blk >= 3],
    [p.threes, "3PM", threesAlways ? p.threes > 0 : p.threes >= 3],
  ];
  return parts.filter(([, , show]) => show).map(([v, l]) => `${v} ${l}`).join(", ");
}
