import type { ReactNode } from "react";
import { positionText, usePlanPhotos, type PlanLine, type PlanZoneKey, type PlayerPlan, type PlayerScoutReport } from "@/lib/playerScout";
import { clubDisplayName } from "@shared/teamIdentity";
import { Avatar } from "@/components/coaches-hub/ScoutRoster";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { CourtPair, PLAN_COLORS, RankStrip, SharedBar, SpellBar, ZoneCourt } from "./PlanVisuals";

/**
 * The individual report's four parts, in the order a player reads them: who
 * they'll likely match up with (both rotations side by side), their strengths
 * against this team, how to prep for those matchups, and the team approach.
 * Rows and rules, no boxes.
 */

const Small = () => <span className="whitespace-nowrap text-[12px] text-[color:var(--ch-text-2)]"> · small sample</span>;

function Lines({ lines, them }: { lines: PlanLine[]; them?: string }) {
  return (
    <ul className="mt-2 space-y-2.5">
      {lines.map((l) => (
        <li key={l.key} data-testid="plan-line">
          <div className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{l.text}</div>
          <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{l.why}{l.small && " Small sample."}</div>
          {them && l.ranks && <RankStrip ranks={l.ranks} them={them} />}
        </li>
      ))}
    </ul>
  );
}

const Section = ({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) => (
  <section className="mt-10">
    <h2 className="ch-section-title">{title}</h2>
    {intro && <p className="mt-1.5 text-[14px] text-[color:var(--ch-text-2)]">{intro}</p>}
    {children}
  </section>
);

/** One player's 40 minutes, a cell a minute, darker the more often they're on. */
function Strip({ name, slots, mine }: { name: string; slots: number[]; mine?: boolean }) {
  return (
    <div className="flex items-center gap-2" role="img" aria-label={`${name}: minutes usually on court, by quarter`}>
      <span className={`w-[92px] md:w-[150px] shrink-0 truncate text-[12.5px] text-[color:var(--ch-text)] ${mine ? "font-bold" : ""}`}>{name}</span>
      <span className="grid flex-1 gap-[1px]" style={{ gridTemplateColumns: "repeat(40, minmax(0, 1fr))" }}>
        {slots.map((v, k) => (
          <span
            key={k}
            className={`h-4 rounded-[2px] ${k && k % 10 === 0 ? "ml-[3px]" : ""}`}
            style={{ background: v < 0.05 ? "var(--ch-surface-3)" : `color-mix(in srgb, ${mine ? "var(--ch-accent)" : "var(--ch-text)"} ${Math.round(10 + Math.pow(Math.min(1, v), 1.6) * 90)}%, var(--ch-surface))` }}
          />
        ))}
      </span>
    </div>
  );
}

const VERDICT = {
  "opens up": "▲ Good matchup",
  tougher: "▼ Tougher here",
  even: "About average",
} as const;

const surname = (n: string) => n.trim().split(/\s+/).slice(-1)[0];

export function PlayerPlanSections({ report, plan }: { report: PlayerScoutReport; plan: PlayerPlan }) {
  const rot = plan.rotation;
  const them = clubDisplayName(report.fixture.opponent);
  const ids = Array.from(new Set([...report.matchups.map((m) => m.playerId), ...(rot?.spells ?? []).flatMap((s) => s.group.map((g) => g.playerId))]));
  const photos = usePlanPhotos(ids).data ?? {};
  const { primaryColor } = useTeamBranding({ teamName: report.fixture.opponent, leagueId: report.fixture.leagueId });
  const face = (id: string, name: string, size: number, shirt: string | null = null) => (
    <Avatar photo={photos[id] ? ({ url: photos[id] } as any) : null} shirt={shirt} name={name} color={primaryColor} size={size} />
  );
  const bestZone = (plan.strengths.find((s) => s.key.startsWith("zone:"))?.key.slice(5) ?? "rim") as PlanZoneKey;
  return (
    <div className={PLAN_COLORS}>
      <Section
        title="Your likely matchups"
        intro={rot
          ? `Based on your minutes over ${rot.myGames} games and the ${them} rotation over ${rot.theirGames}, these are the players you'll most likely match up with.`
          : plan.rotationFailed
            ? "The rotations couldn't be loaded just now, so these come from position and average minutes. Try again in a few minutes."
            : "There's no substitution data for this game's teams, so these come from position and average minutes."}
      >
        <ol className="mt-3 border-t border-[color:var(--ch-border-strong)]">
          {report.matchups.map((m) => (
            <li key={m.playerId} className="border-b border-[color:var(--ch-border)] py-3" data-testid="plan-matchup">
              <div className="flex gap-3.5">
              {face(m.playerId, m.name, 56, m.shirt)}
              <div className="min-w-0 flex-1">
              <div>
                <span className="text-[17px] font-bold text-[color:var(--ch-text)]">
                  {m.name}{m.shirt && <span className="ml-1.5 text-[13px] font-semibold text-[color:var(--ch-text-2)]">#{m.shirt}</span>}
                </span>
                <span className="block text-[12.5px] font-semibold text-[color:var(--ch-text-2)]">{positionText(m.position)}{rot ? ` · ${m.why.split(",")[0].toLowerCase()}` : ""}</span>
              </div>
              {rot && plan.matchups[m.playerId]?.sharedMins != null
                ? <SharedBar shared={plan.matchups[m.playerId].sharedMins!} mine={rot.mins} />
                : <p className="mt-0.5 text-[13.5px] text-[color:var(--ch-text)]">{m.why}</p>}
              <p className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">
                {m.line.ppg.toFixed(1)} pts, {m.line.rebPg.toFixed(1)} reb, {m.line.astPg.toFixed(1)} ast · {m.sample}
              </p>
              {m.availability && <p className="mt-1 text-[13px] font-semibold text-[color:var(--ch-text)]">{m.availability}: they may not play.</p>}
              </div>
              </div>
            </li>
          ))}
        </ol>
        {rot && (
          <div className="mt-4 space-y-1.5" data-testid="plan-strips">
            <div className="flex gap-2 text-[11.5px] text-[color:var(--ch-text-2)]" aria-hidden>
              <span className="w-[92px] md:w-[150px] shrink-0">On court</span>
              <span className="grid flex-1 grid-cols-4"><span>Q1</span><span>Q2</span><span>Q3</span><span>Q4</span></span>
            </div>
            <Strip name="You" slots={rot.slots} mine />
            {report.matchups.map((m) => { const s = plan.matchups[m.playerId]?.slots; return s ? <Strip key={m.playerId} name={m.name} slots={s} /> : null; })}
            <p className="text-[12px] text-[color:var(--ch-text-2)]">One square a minute. A stronger square means they're on more often in the games they play.</p>
          </div>
        )}
      </Section>

      <Section title={`Your strengths against ${them}`}>
        {plan.courts && <CourtPair courts={plan.courts} them={them} first={bestZone} />}
        {plan.strengths.length ? (
          <ul className="mt-2 border-t border-[color:var(--ch-border-strong)]">
            {plan.strengths.map((s) => (
              <li key={s.key} className="border-b border-[color:var(--ch-border)] py-3" data-testid="plan-strength">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[15px] font-semibold text-[color:var(--ch-text)]">{s.label}</span>
                  {s.verdict && <span className="shrink-0 text-[12.5px] font-semibold text-[color:var(--ch-text)]">{VERDICT[s.verdict]}</span>}
                </div>
                <p className="mt-0.5 text-[13px] text-[color:var(--ch-text)]">You: {s.value}{s.small && <Small />}</p>
                {s.against && <p className="text-[13px] text-[color:var(--ch-text-2)]">{s.against}</p>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">Nothing in your numbers stands clear of the league yet.</p>}
      </Section>

      <Section title="How to prep for these matchups">
        {report.matchups.map((m) => {
          const p = plan.matchups[m.playerId];
          return (
            <div key={m.playerId} className="mt-5 border-t border-[color:var(--ch-border)] pt-4" data-testid="plan-prep">
              <h3 className="text-[16px] font-bold text-[color:var(--ch-text)]">Against {m.name}</h3>
              {!!p?.spells.length && <p className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">Usually on with you: {p.spells.join("; ")}</p>}
              <div className="gap-6 sm:flex">
                {p?.court && (
                  <figure className="mt-3 w-full max-w-[230px] shrink-0 sm:w-[210px]" data-testid="plan-diet">
                    <ZoneCourt court={p.court} mode="share" label={`Where ${m.name} shoots from`} />
                    <figcaption className="mt-1 text-[12px] text-[color:var(--ch-text-2)]">Where they shoot from: share of their shots</figcaption>
                  </figure>
                )}
                <div className="min-w-0 flex-1">
                  {p?.lines.length ? <Lines lines={p.lines} /> : <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">Not enough in their numbers to plan around. Play your normal game.</p>}
                </div>
              </div>
            </div>
          );
        })}

        {rot && rot.spells.length > 0 && (
          <div className="mt-8">
            <h3 className="text-[16px] font-bold text-[color:var(--ch-text)]">Spell by spell</h3>
            <p className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">When you're usually on, the group you'll likely face and how to go at them.</p>
            {rot.always.length > 0 && (
              <div className="mt-4 border-t border-[color:var(--ch-border-strong)] pt-4" data-testid="plan-always">
                <h4 className="text-[14px] font-bold text-[color:var(--ch-text)]">All game</h4>
                <Lines lines={rot.always} />
              </div>
            )}
            {rot.spells.map((s) => (
              <div key={s.label} className="mt-4 border-t border-[color:var(--ch-border)] pt-4" data-testid="plan-spell">
                <div className="flex items-center justify-between gap-3">
                  <h4 className="text-[14px] font-bold text-[color:var(--ch-text)]">{s.label}</h4>
                  <SpellBar label={s.label} />
                </div>
                {s.group.length > 0 && (
                  <ul className="mt-3 grid max-w-[420px] grid-cols-5 gap-2" data-testid="plan-group">
                    {s.group.map((g) => (
                      <li key={g.playerId} className="flex min-w-0 flex-col items-center gap-1">
                        {face(g.playerId, g.name, 48)}
                        <span className="w-full truncate text-center text-[11.5px] text-[color:var(--ch-text)]">{surname(g.name)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {s.group.length > 0 && (
                  <p className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">
                    {s.settled ? "Likely group" : "Not settled, best guess"}. Four or more of them were on together here in {s.seen.games} of {s.seen.of} games.
                  </p>
                )}
                {s.lines.length > 0
                  ? <Lines lines={s.lines} />
                  : <p className="mt-2 text-[13.5px] text-[color:var(--ch-text)]">{rot.always.length ? "Nothing extra here: stick to the all-game points." : "No clear weak spot in this group. Play your normal game."}</p>}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Team approach" intro={plan.team.keyPlayers ?? undefined}>
        {([["With the ball", plan.team.withBall], ["Without the ball", plan.team.withoutBall]] as const).map(([title, lines]) => (
          <div key={title} className="mt-5 border-t border-[color:var(--ch-border)] pt-4" data-testid="plan-team">
            <h3 className="text-[16px] font-bold text-[color:var(--ch-text)]">{title}</h3>
            {lines.length ? <Lines lines={[...lines]} them={them} /> : <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">Nothing stands out against the rest of the league.</p>}
          </div>
        ))}
      </Section>
    </div>
  );
}
