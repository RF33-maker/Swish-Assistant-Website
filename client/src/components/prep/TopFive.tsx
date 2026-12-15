import { ArrowDown, ArrowUp, ThumbsDown, ThumbsUp } from "lucide-react";
import { Avatar } from "@/components/coaches-hub/ScoutRoster";
import { tipList, type PrepNote, type PrepPlayer, type PrepTip } from "@/lib/prep";
import { voteKey, type AfterPlayer, type NoteCheck, type TipVote } from "@/lib/inbox";
import { playerNameKey } from "@shared/playerNameKey";
import type { RosterEntry } from "@shared/scoutRoster";

/**
 * The opponent's top five, each with their numbers, strengths, weaknesses,
 * tendencies and "What you can do" against them. Shared by the prep report
 * (/prep) and the Wednesday prep in the inbox (/inbox/:id). `roster` adds
 * photos and shirts when it has them.
 *
 * In the inbox it also takes votes on each cue (`voting`) and, once the game is
 * played, shows how each of the five did against what the prep said (`after`).
 */

const pct0 = (n: number | null | undefined) => (n == null ? "–" : `${Math.round(n)}%`);

/** How they play, with no judgement attached: where they shoot from, which side, how much of the offence is theirs. */
function tendencies(p: PrepPlayer): string[] {
  const out: string[] = [];
  if (p.topZone) out.push(`Most shots: ${p.topZone.label.toLowerCase()} (${pct0(p.topZone.share)})`);
  if (p.leans) out.push(`Shoots from the ${p.leans.side}: ${p.leans.pct}% of side shots`);
  if (p.usageSharePct != null) out.push(`Uses ${pct0(p.usageSharePct)} of possessions`);
  return out;
}

/** "In the game: 1 of 6 from three ↓", green when it went your way, red when it didn't. */
function Check({ check }: { check: NoteCheck }) {
  const color = check.yourWay == null ? "var(--ch-text-2)" : check.yourWay ? "var(--ch-win)" : "var(--ch-loss)";
  const Arrow = check.trend === "up" ? ArrowUp : check.trend === "down" ? ArrowDown : null;
  const said =
    check.trend === "same" ? "about their usual" : check.trend === "up" ? "up on their usual" : check.trend === "down" ? "down on their usual" : "";
  return (
    <span className="mt-0.5 flex items-center gap-1 text-[12px] tabular-nums" style={{ color }} data-testid="prep-note-check">
      <span className="text-[color:var(--ch-text-2)]">In the game:</span> {check.game}
      {Arrow && <Arrow className="h-3 w-3" aria-hidden="true" />}
      {said && <span className="sr-only">, {said}{check.yourWay == null ? "" : check.yourWay ? ", your way" : ", their way"}</span>}
    </span>
  );
}

function Notes({ notes, title, color, empty, checks }: { notes: PrepNote[]; title: string; color: string; empty: string; checks?: Map<string, NoteCheck> }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color }}>{title}</p>
      {notes.length ? (
        <ul className="mt-1 space-y-1.5">
          {notes.map((n) => {
            const check = checks?.get(n.key);
            return (
              <li key={n.key} className="text-[13.5px] leading-snug">
                <span className="font-semibold text-[color:var(--ch-text)]">{n.label}</span>{" "}
                <span className="tabular-nums text-[color:var(--ch-text)]">{n.value}</span>
                {n.compare && <span className="block text-[12px] tabular-nums text-[color:var(--ch-text-2)]">{n.compare}</span>}
                {check && <Check check={check} />}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-1 text-[13px] text-[color:var(--ch-text-2)]">{empty}</p>
      )}
    </div>
  );
}

/** Votes on cues: what the player has said so far, and how to say more. */
export interface TipVoting {
  votes: Record<string, TipVote>;
  onVote: (subject: string, tipKey: string, vote: TipVote | 0) => void;
}

function VoteButtons({ subject, tip, voting }: { subject: string; tip: PrepTip; voting: TipVoting }) {
  const current = voting.votes[voteKey(subject, tip.key)] ?? 0;
  const button = (vote: TipVote, label: string, Icon: typeof ThumbsUp, on: string) => {
    const pressed = current === vote;
    return (
      <button
        type="button"
        aria-pressed={pressed}
        aria-label={`${label}: ${tip.text}`}
        title={label}
        onClick={() => voting.onVote(subject, tip.key, pressed ? 0 : vote)}
        className="grid h-7 w-7 place-items-center rounded-md text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)] hover:bg-[color:var(--ch-surface-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--ch-accent)]"
        style={pressed ? { color: on } : undefined}
      >
        <Icon className="h-[15px] w-[15px]" fill={pressed ? "currentColor" : "none"} fillOpacity={pressed ? 0.18 : 0} aria-hidden="true" />
      </button>
    );
  };
  return (
    <span className="ml-1 inline-flex shrink-0 -my-1">
      {button(1, "Useful", ThumbsUp, "var(--ch-accent)")}
      {button(-1, "Not for me", ThumbsDown, "var(--ch-loss)")}
    </span>
  );
}

/** "What you can do": short cues, each answering one of the numbers beside it. With `voting`, each can be marked Useful or Not for me. */
export function Tips({ tips, subject, voting, title = "What you can do", testId }: {
  tips: Array<PrepTip | string> | undefined;
  /** Who the cues are about, for votes: the player's name, or "team". */
  subject?: string;
  voting?: TipVoting;
  title?: string;
  testId?: string;
}) {
  const list = tipList(tips);
  if (!list.length) return null;
  return (
    <div data-testid={testId}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-accent)]">{title}</p>
      <ul className="mt-1 space-y-1">
        {list.map((t) => (
          <li key={t.text} className="flex items-start justify-between gap-2">
            <span className="relative pl-3.5 text-[13.5px] leading-snug font-medium text-[color:var(--ch-text)]">
              <span className="absolute left-0 top-[0.55em] h-[5px] w-[5px] rounded-full bg-[color:var(--ch-accent)]" aria-hidden="true" />
              {t.text}
            </span>
            {voting && subject && t.key && <VoteButtons subject={subject} tip={t} voting={voting} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "In the game: 18 pts · 6 reb · 2 ast · 31 min", or that they didn't play. */
function GameLine({ after }: { after: AfterPlayer }) {
  const l = after.line;
  return (
    <p className="mt-1 text-[13px] tabular-nums text-[color:var(--ch-text)]" data-testid="prep-player-game">
      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">In the game </span>
      {after.played && l ? (
        <>
          <strong>{l.pts}</strong> pts · {l.reb} reb · {l.ast} ast · {l.fgm}/{l.fga} FG · {l.threem}/{l.threea} 3PT · {l.tov} TO
          <span className="text-[color:var(--ch-text-2)]"> · {l.min} min</span>
        </>
      ) : (
        <span className="text-[color:var(--ch-text-2)]">Didn't play</span>
      )}
    </p>
  );
}

export function TopFive({ players, roster, color, voting, after }: {
  players: PrepPlayer[];
  roster: RosterEntry[];
  color: string;
  voting?: TipVoting;
  /** After the game, by player name. */
  after?: Map<string, AfterPlayer>;
}) {
  const byKey = new Map(roster.map((r) => [playerNameKey(r.name), r]));
  return (
    <ol className="border-t border-[color:var(--ch-border-strong)]" data-testid="prep-players">
      {players.map((p) => {
        const r = byKey.get(playerNameKey(p.name));
        const shirt = p.shirt ?? (r?.shirt != null ? String(r.shirt) : null);
        const tends = tendencies(p);
        const game = after?.get(p.name);
        const checks = game ? new Map(game.checks.map((c) => [c.key, c])) : undefined;
        const strengthChecks = checks && new Map(Array.from(checks).filter(([, c]) => c.side === "strength"));
        const weaknessChecks = checks && new Map(Array.from(checks).filter(([, c]) => c.side === "weakness"));
        return (
          <li key={p.name} className="flex gap-3.5 border-b border-[color:var(--ch-border)] py-4">
            <Avatar photo={r?.photo} shirt={shirt} name={p.name} color={color} size={52} />
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">
                {p.name}{shirt && <span className="ml-1.5 font-normal text-[color:var(--ch-text-2)]">#{shirt}</span>}
              </p>
              <p className="mt-0.5 text-[14px] tabular-nums text-[color:var(--ch-text)]">
                <strong>{p.ppg.toFixed(1)}</strong> pts · {p.rebPg.toFixed(1)} reb · {p.astPg.toFixed(1)} ast{p.mpg != null ? ` · ${p.mpg.toFixed(1)} min` : ""}
                <span className="text-[color:var(--ch-text-2)]"> · {p.starts} of {p.gp} starts</span>
              </p>
              {game && <GameLine after={game} />}
              <div className="mt-3 grid sm:grid-cols-2 gap-x-6 gap-y-3" data-testid="prep-player-notes">
                <Notes notes={p.strengths} title="Strengths" color="var(--ch-win)" empty="Nothing well above the league's regulars." checks={strengthChecks} />
                <Notes notes={p.weaknesses} title="Weaknesses" color="var(--ch-loss)" empty="Nothing well below the league's regulars." checks={weaknessChecks} />
              </div>
              {tends.length > 0 && (
                <ul className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] text-[color:var(--ch-text-2)]">
                  {tends.map((f) => <li key={f} className="tabular-nums">{f}</li>)}
                </ul>
              )}
              {p.tips?.length ? <div className="mt-3"><Tips tips={p.tips} subject={p.name} voting={voting} testId="prep-player-tips" /></div> : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
