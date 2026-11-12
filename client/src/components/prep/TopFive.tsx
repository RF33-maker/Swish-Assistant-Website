import { Avatar } from "@/components/coaches-hub/ScoutRoster";
import type { PrepNote, PrepPlayer } from "@/lib/prep";
import { playerNameKey } from "@shared/playerNameKey";
import type { RosterEntry } from "@shared/scoutRoster";

/**
 * The opponent's top five, each with their numbers, strengths, weaknesses and
 * tendencies. Shared by the prep report (/prep) and the Wednesday prep in the
 * inbox (/inbox/:id). `roster` adds photos and shirts when it has them.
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

function Notes({ notes, title, color, empty }: { notes: PrepNote[]; title: string; color: string; empty: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em]" style={{ color }}>{title}</p>
      {notes.length ? (
        <ul className="mt-1 space-y-1.5">
          {notes.map((n) => (
            <li key={n.key} className="text-[13.5px] leading-snug">
              <span className="font-semibold text-[color:var(--ch-text)]">{n.label}</span>{" "}
              <span className="tabular-nums text-[color:var(--ch-text)]">{n.value}</span>
              {n.compare && <span className="block text-[12px] tabular-nums text-[color:var(--ch-text-2)]">{n.compare}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[13px] text-[color:var(--ch-text-2)]">{empty}</p>
      )}
    </div>
  );
}

export function TopFive({ players, roster, color }: { players: PrepPlayer[]; roster: RosterEntry[]; color: string }) {
  const byKey = new Map(roster.map((r) => [playerNameKey(r.name), r]));
  return (
    <ol className="border-t border-[color:var(--ch-border-strong)]" data-testid="prep-players">
      {players.map((p) => {
        const r = byKey.get(playerNameKey(p.name));
        const shirt = p.shirt ?? (r?.shirt != null ? String(r.shirt) : null);
        const tends = tendencies(p);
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
              <div className="mt-3 grid sm:grid-cols-2 gap-x-6 gap-y-3" data-testid="prep-player-notes">
                <Notes notes={p.strengths} title="Strengths" color="var(--ch-win)" empty="Nothing well above the league's regulars." />
                <Notes notes={p.weaknesses} title="Weaknesses" color="var(--ch-loss)" empty="Nothing well below the league's regulars." />
              </div>
              {tends.length > 0 && (
                <ul className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[12.5px] text-[color:var(--ch-text-2)]">
                  {tends.map((f) => <li key={f} className="tabular-nums">{f}</li>)}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
