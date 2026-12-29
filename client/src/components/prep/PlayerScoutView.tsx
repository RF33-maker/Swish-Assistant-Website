import { Link } from "wouter";
import { TeamLogo } from "@/components/TeamLogo";
import { fixtureWhen } from "@/lib/prep";
import { positionText, type MatchupPoint, type PlayerScoutReport, type ReportLine, type ReportMatchup } from "@/lib/playerScout";
import { clubDisplayName } from "@shared/teamIdentity";
import { PlayerPlanSections } from "./PlayerPlanSections";

/**
 * The individual scouting report, as the /scout page and the inbox item show it.
 * Rows and rules, no boxes: every point shows both players' numbers and how
 * each compares with the league's regulars.
 */

const AI_CUES_NOTE = "AI rewords the cues; what each one asks comes from the numbers beside it.";

function lineText(l: ReportLine) {
  const parts = [`${l.ppg.toFixed(1)} pts`, `${l.rebPg.toFixed(1)} reb`, `${l.astPg.toFixed(1)} ast`];
  if (l.mpg != null) parts.push(`${Math.round(l.mpg)} min`);
  return parts.join(" · ");
}

function Point({ p, tone }: { p: MatchupPoint; tone: "edge" | "risk" }) {
  return (
    <li className="border-b border-[color:var(--ch-border)] py-2.5" data-testid={`scout-${tone}`}>
      <div className="flex items-baseline gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em]" style={{ color: tone === "edge" ? "var(--ch-win)" : "var(--ch-loss)" }}>
          {tone === "edge" ? "Your edge" : "Watch"}
        </span>
        <span className="text-[14px] font-semibold text-[color:var(--ch-text)]">{p.label}</span>
      </div>
      <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[13px]">
        <div>
          <span className="text-[color:var(--ch-text-2)]">You: </span>
          <span className="font-semibold tabular-nums text-[color:var(--ch-text)]">{p.you.value}</span>
          <div className="text-[12px] text-[color:var(--ch-text-2)]">{p.you.compare}</div>
        </div>
        <div>
          <span className="text-[color:var(--ch-text-2)]">Them: </span>
          <span className="font-semibold tabular-nums text-[color:var(--ch-text)]">{p.them.value}</span>
          <div className="text-[12px] text-[color:var(--ch-text-2)]">{p.them.compare}</div>
        </div>
      </div>
    </li>
  );
}

function Matchup({ m, rank, cues }: { m: ReportMatchup; rank: number; cues: PlayerScoutReport["cues"] }) {
  const mine = cues.filter((c) => c.about === m.playerId);
  const notes = [...m.strengths.map((n) => ({ n, s: "Strength" })), ...m.weaknesses.map((n) => ({ n, s: "Weakness" }))];
  return (
    <li className="border-b border-[color:var(--ch-border-strong)] py-5" data-testid="scout-matchup">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[17px] font-bold text-[color:var(--ch-text)]">
          <span className="tabular-nums text-[color:var(--ch-text-2)] mr-2">{rank}</span>
          {m.name}{m.shirt ? <span className="ml-1.5 text-[13px] font-semibold text-[color:var(--ch-text-2)]">#{m.shirt}</span> : null}
        </h3>
        <span className="shrink-0 text-[12.5px] font-semibold text-[color:var(--ch-text-2)]">{positionText(m.position)}</span>
      </div>
      <p className="mt-0.5 text-[13px] tabular-nums text-[color:var(--ch-text-2)]">{lineText(m.line)} · {m.sample}</p>
      <p className="mt-0.5 text-[12.5px] text-[color:var(--ch-text-2)]">{m.why}{m.position.source === "likely" && m.position.basis ? ` · Position read from ${m.position.basis}` : ""}</p>
      {m.availability && <p className="mt-1 text-[12.5px] font-semibold text-[color:var(--ch-text)]" data-testid="scout-availability">{m.availability}: they may not play.</p>}

      {m.edges.length + m.risks.length > 0 ? (
        <ul className="mt-3 border-t border-[color:var(--ch-border)]">
          {m.edges.map((p) => <Point key={p.key} p={p} tone="edge" />)}
          {m.risks.map((p) => <Point key={p.key} p={p} tone="risk" />)}
        </ul>
      ) : (
        <p className="mt-3 text-[13px] text-[color:var(--ch-text-2)]">No clear edge either way between you on the numbers.</p>
      )}

      {notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-[13px]">
          {notes.map(({ n, s }) => (
            <li key={`${s}${n.key}`}>
              <span className="text-[color:var(--ch-text-2)]">{s}: </span>
              <span className="text-[color:var(--ch-text)]">{n.label}, {n.value}</span>
              {n.compare && <span className="text-[12px] text-[color:var(--ch-text-2)]"> · {n.compare}</span>}
            </li>
          ))}
        </ul>
      )}

      {mine.length > 0 && (
        <ul className="mt-3 space-y-1" data-testid="scout-cues">
          {mine.map((c) => <li key={c.key} className="text-[14px] font-semibold text-[color:var(--ch-text)]">→ {c.text}</li>)}
        </ul>
      )}
    </li>
  );
}

export function PlayerScoutView({ report, sentAt }: { report: PlayerScoutReport; sentAt?: string | null }) {
  const f = report.fixture;
  const me = report.player;
  const plan = report.matchups.length ? report.plan : null;
  const played = new Date(f.matchtime).getTime() < Date.now() - 3 * 3_600_000;
  return (
    <article data-testid="player-scout">
      <header className="mt-5 ch-rise">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[color:var(--ch-accent)]">
          Your individual scouting report{f.competition ? ` · ${f.competition}` : ""}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <TeamLogo teamName={f.opponent} leagueId={f.leagueId} size="lg" className="!w-14 !h-14 object-contain" />
          <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)] min-w-0">
            {f.home ? "v" : "at"} {clubDisplayName(f.opponent)}
          </h1>
        </div>
        <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">{f.home ? "Home" : "Away"} · {fixtureWhen(f.matchtime)}</p>
      </header>

      {plan ? <PlayerPlanSections report={report} plan={plan} /> : <>
      <section className="mt-8">
        <h2 className="ch-section-title">You</h2>
        <p className="mt-2 text-[15px] font-semibold text-[color:var(--ch-text)]">{me.name} · {positionText(me.position)}</p>
        <p className="text-[13px] tabular-nums text-[color:var(--ch-text-2)]">{lineText(me.line)} · {me.sample}</p>
        {[...me.strengths.map((n) => ({ n, s: "Strength" })), ...me.weaknesses.map((n) => ({ n, s: "Weakness" }))].map(({ n, s }) => (
          <p key={`${s}${n.key}`} className="mt-1 text-[13px]">
            <span className="text-[color:var(--ch-text-2)]">{s}: </span>
            <span className="text-[color:var(--ch-text)]">{n.label}, {n.value}</span>
            {n.compare && <span className="text-[12px] text-[color:var(--ch-text-2)]"> · {n.compare}</span>}
          </p>
        ))}
      </section>

      {report.cues.length > 0 && (
        <section className="mt-8">
          <h2 className="ch-section-title">What to do</h2>
          <ul className="mt-2 space-y-1.5" data-testid="scout-top-cues">
            {report.cues.map((c) => {
              const who = report.matchups.find((m) => m.playerId === c.about);
              return (
                <li key={`${c.about}${c.key}`} className="text-[15px] text-[color:var(--ch-text)]">
                  <span className="font-semibold">{c.text}</span>
                  {who && <span className="text-[13px] text-[color:var(--ch-text-2)]"> · against {who.name}</span>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="ch-section-title">Your likely matchups</h2>
          <span className="text-[12px] text-[color:var(--ch-text-2)]">Who you'll guard, and who'll guard you</span>
        </div>
        {report.matchups.length ? (
          <ol className="mt-2 border-t border-[color:var(--ch-border-strong)]">
            {report.matchups.map((m, i) => <Matchup key={m.playerId} m={m} rank={i + 1} cues={report.cues} />)}
          </ol>
        ) : (
          <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]" data-testid="scout-empty">{report.empty}</p>
        )}
      </section>
      </>}

      {played && (
        <div className="mt-6">
          <Link href={`/game/${encodeURIComponent(f.gameKey)}`} className="ch-btn ch-btn-primary h-10 px-5 inline-flex">See how the game went</Link>
        </div>
      )}

      <p className="mt-8 border-t border-[color:var(--ch-border)] pt-4 text-[12.5px] text-[color:var(--ch-text-2)]">
        {sentAt ? `Sent ${new Date(sentAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}. ` : ""}
        {report.comparedWith ? `${report.comparedWith} ` : ""}
        {plan?.rotation ? "Matchups come from positions and shared minutes: the play-by-play doesn't record who guards whom. A group's numbers count it and near-identical groups with four of the same five. " : ""}
        Under 4 games is marked as a small sample: those numbers move a lot from game to game. {report.positionsNote}
        {report.cuesBy === "ai" ? ` ${AI_CUES_NOTE}` : ""}
      </p>
    </article>
  );
}
