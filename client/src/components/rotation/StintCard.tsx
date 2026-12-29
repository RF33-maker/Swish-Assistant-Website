import { ArrowUpRight, ShieldAlert } from "lucide-react";
import { pct, ZONES, ZONE_SHORT, type DefenseProfile, type RotationScout, type ScoutUnit, type StintCardData } from "@/lib/rotationScout";

/**
 * One card per stint the player usually plays: when they check in, the group
 * they'll most likely face, how that group defends, the likely matchup inside
 * it, and how to attack it. When the opponent's rotation isn't settled in that
 * window, the card says so and lists the other groups seen.
 */

function Notes({ unit }: { unit: ScoutUnit }) {
  if (!unit.notes.length) return <p className="text-[13px] text-[color:var(--ch-text-2)]">Nothing stands out from their usual defence.</p>;
  return (
    <ul className="space-y-1.5">
      {unit.notes.map((n, i) => (
        <li key={i} className="flex gap-2 text-[13px] leading-snug text-[color:var(--ch-text)]">
          {n.kind === "attack" ? (
            <span className="mt-[1px] inline-flex items-center gap-1 shrink-0 text-[11px] font-bold uppercase tracking-wide text-[color:var(--ch-win)]">
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden /> Attack
            </span>
          ) : (
            <span className="mt-[1px] inline-flex items-center gap-1 shrink-0 text-[11px] font-bold uppercase tracking-wide text-[color:var(--ch-loss)]">
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden /> Respect
            </span>
          )}
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

function ZoneTable({ d, team }: { d: DefenseProfile; team: DefenseProfile }) {
  return (
    <table className="w-full text-[12px] tabular-nums">
      <caption className="sr-only">Shots this group allows, by zone, against the team's usual</caption>
      <thead>
        <tr className="text-left text-[color:var(--ch-muted)]">
          <th className="font-medium py-1">Shots allowed</th>
          <th className="font-medium py-1 text-right">Share</th>
          <th className="font-medium py-1 text-right">Made</th>
          <th className="font-medium py-1 text-right">FG%</th>
          <th className="font-medium py-1 text-right">Team FG%</th>
        </tr>
      </thead>
      <tbody>
        {ZONES.map((z) => (
          <tr key={z} className="border-t border-[color:var(--ch-border)]">
            <td className="py-1 text-[color:var(--ch-text)]">{ZONE_SHORT[z]}</td>
            <td className="py-1 text-right">{d.zones[z].share != null ? pct(d.zones[z].share!) : "–"}</td>
            <td className="py-1 text-right text-[color:var(--ch-text-2)]">{d.zones[z].fgm} of {d.zones[z].fga}</td>
            <td className="py-1 text-right font-semibold">{d.zones[z].pct != null ? `${d.zones[z].pct}%` : "–"}</td>
            <td className="py-1 text-right text-[color:var(--ch-text-2)]">{team.zones[z].pct != null ? `${team.zones[z].pct}%` : "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Rates({ d, team, league }: { d: DefenseProfile; team: DefenseProfile; league: DefenseProfile }) {
  const items: Array<[string, number | null, number | null, number | null, string]> = [
    ["Points / 100 poss", d.drtg, team.drtg, league.drtg, ""],
    ["Opp. eFG", d.oppEfg, team.oppEfg, league.oppEfg, "%"],
    ["Opp. off. boards", d.oppOrebPct, team.oppOrebPct, league.oppOrebPct, "%"],
    ["Turnovers forced / 100", d.tovPct, team.tovPct, league.tovPct, ""],
  ];
  return (
    <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2">
      {items.map(([label, v, t, l, unit]) => (
        <div key={label}>
          <dt className="text-[11px] text-[color:var(--ch-muted)]">{label}</dt>
          <dd className="text-[17px] font-bold tabular-nums text-[color:var(--ch-text)]">{v != null ? `${v}${unit}` : "–"}</dd>
          <dd className="text-[11px] tabular-nums text-[color:var(--ch-text-2)]">team {t ?? "–"}{unit} · league {l ?? "–"}{unit}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StintCard({ card, data }: { card: StintCardData; data: RotationScout }) {
  const lk = card.likely;
  const d = lk ? (lk.notesFrom === "near" && lk.nearDefense ? lk.nearDefense : lk.defense) : null;
  const presence = new Map(card.presence.map((p) => [p.playerId, p]));
  const matchIds = new Set(card.matchups.slice(0, 1).map((m) => m.playerId));
  return (
    <article className="rounded-[var(--ch-radius)] bg-[color:var(--ch-surface)] shadow-[var(--ch-shadow)] border border-[color:var(--ch-border)] p-4 md:p-5" data-testid="stint-card">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="ch-display uppercase font-bold tracking-tight text-[20px] text-[color:var(--ch-text)]">{card.window.label}</h3>
        <span className="text-[12px] text-[color:var(--ch-text-2)]">
          {card.window.starts ? "You usually start this stretch" : "You usually check in here"} · on court {pct(card.window.share)}
        </span>
      </header>
      <p className={`mt-2 text-[13.5px] leading-snug ${card.settled ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}>{card.headline}</p>

      {lk && (
        <>
          <h4 className="mt-4 text-[11px] font-bold uppercase tracking-wide text-[color:var(--ch-muted)]">Expect</h4>
          <ul className="mt-1 divide-y divide-[color:var(--ch-border)]">
            {lk.members.map((m) => {
              const p = presence.get(m.playerId);
              const pos = card.positions?.[m.playerId];
              return (
                <li key={m.playerId} className="flex items-center gap-3 py-1.5">
                  <span className="flex-1 min-w-0 truncate text-[14px] text-[color:var(--ch-text)]">
                    {m.name}
                    {pos && <span className="ml-1.5 text-[12px] text-[color:var(--ch-muted)]">{pos.source === "likely" ? `likely ${pos.position}` : pos.position}</span>}
                  </span>
                  {matchIds.has(m.playerId) && (
                    <span className="text-[11px] font-bold uppercase tracking-wide rounded-full px-2 py-0.5 bg-[color:var(--ch-accent-soft)] text-[color:var(--ch-accent)]">Your likely matchup</span>
                  )}
                  <span className="w-[92px] text-right text-[12px] tabular-nums text-[color:var(--ch-text-2)]" title="Share of this window on court, over their games">
                    {p ? `${pct(p.share)} of the time` : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          {card.matchups[1] && (
            <p className="mt-1 text-[12px] text-[color:var(--ch-text-2)]">
              Matchup by position{data.player.position ? ` (you: ${data.player.positionSource === "likely" ? "likely " : ""}${data.player.position})` : ""}, or {card.matchups[1].name}.
              {data.player.position ? "" : " Your position isn't known, so this is a guess from minutes."}
            </p>
          )}

          {d && (
            <>
              <h4 className="mt-5 text-[11px] font-bold uppercase tracking-wide text-[color:var(--ch-muted)]">How they defend</h4>
              <p className="mt-0.5 text-[12px] text-[color:var(--ch-text-2)]">
                {lk.notesFrom === "near" ? "This group and the near-identical ones (four of the five), all season. " : "This exact group, all season. "}
                {lk.sampleNote}
              </p>
              <div className="mt-3"><Rates d={d} team={data.teamDefense} league={data.leagueDefense} /></div>
              <div className="mt-3"><ZoneTable d={d} team={data.teamDefense} /></div>
              <h4 className="mt-5 text-[11px] font-bold uppercase tracking-wide text-[color:var(--ch-muted)]">How to attack them</h4>
              <div className="mt-2"><Notes unit={lk} /></div>
            </>
          )}
        </>
      )}

      {card.units.length > 0 && (
        <details className="mt-5 group" open={!card.settled}>
          <summary className="cursor-pointer text-[12.5px] font-semibold text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)]">
            Other groups seen in this window ({card.units.length})
          </summary>
          <div className="mt-2 space-y-3">
            {card.units.map((u) => (
              <div key={u.key} className="border-t border-[color:var(--ch-border)] pt-2">
                <div className="text-[13px] font-medium text-[color:var(--ch-text)]">{u.members.map((m) => m.name).join(", ")}</div>
                <div className="text-[11.5px] text-[color:var(--ch-text-2)]">
                  All five in {u.games} of {card.gamesLooked} games, four or more of them in {u.nearGames}. {u.sampleNote}
                </div>
                <div className="mt-1.5"><Notes unit={u} /></div>
              </div>
            ))}
          </div>
        </details>
      )}
    </article>
  );
}
