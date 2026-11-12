import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { TeamLogo } from "@/components/TeamLogo";
import { FlatStat } from "@/components/FlatStat";
import { Avatar } from "@/components/coaches-hub/ScoutRoster";
import { useAuth } from "@/hooks/use-auth";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { useReadableTeamColor } from "@/hooks/useReadableColor";
import { useScoutRoster } from "@/hooks/useScoutRoster";
import { withAlpha } from "@/lib/colorContrast";
import { supabase } from "@/lib/supabase";
import { isNativeShell } from "@/lib/plus";
import { fixtureWhen, ordinal, usePrep, type PrepNote, type PrepNumber, type PrepPlayer, type PrepReport, type PrepResponse, type PrepZone } from "@/lib/prep";
import { clubDisplayName } from "@shared/teamIdentity";
import { playerNameKey } from "@shared/playerNameKey";
import type { RosterEntry } from "@shared/scoutRoster";

/**
 * /prep: Swish+ Pro for players. A quick, numbers-only report on the player's
 * next opponent, for their claimed profile's team. It leads with the opponent's
 * top five, each with strengths and weaknesses measured against the league's
 * regulars, then how the team plays, what it's good at, where it struggles and
 * its shot profile. Nothing here is written by a model or edited by anyone; it
 * is the scouting agent's fact pack, read without the player's team, plus the
 * league's box scores (server/prep). The same top five goes out by email on
 * Wednesdays.
 *
 * Admins can add ?player=<profile slug> to see what a claimed player sees.
 */

const fmtSigned = (n: number | null | undefined) => (n == null ? "–" : `${n > 0 ? "+" : ""}${n.toFixed(1)}`);
const pct0 = (n: number | null | undefined) => (n == null ? "–" : `${Math.round(n)}%`);
const dateShort = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="ch-section-title">{title}</h2>
        {aside && <span className="text-[12px] text-[color:var(--ch-text-2)]">{aside}</span>}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Rank({ n, color }: { n: PrepNumber; color: string }) {
  if (n.rank == null || n.of == null) return null;
  return <span className="tabular-nums font-semibold" style={{ color }}>{ordinal(n.rank)} of {n.of}</span>;
}

/** One number per row: what it is, theirs, where it ranks, and the league's. */
function NumberRows({ rows, color, testId }: { rows: PrepNumber[]; color: string; testId: string }) {
  if (!rows.length) return <p className="text-[13.5px] text-[color:var(--ch-text-2)]">Nothing stands out against the rest of the league.</p>;
  return (
    <ul className="border-t border-[color:var(--ch-border-strong)]" data-testid={testId}>
      {rows.map((n) => (
        <li key={n.key} className="grid grid-cols-[1fr_auto] gap-x-3 border-b border-[color:var(--ch-border)] py-2.5">
          <span className="text-[14px] text-[color:var(--ch-text)]">{n.label}</span>
          <span className="ch-display text-[17px] font-bold tabular-nums text-right text-[color:var(--ch-text)]">{n.value}</span>
          <span className="text-[12px] text-[color:var(--ch-text-2)]"><Rank n={n} color={color} /></span>
          <span className="text-[12px] text-right tabular-nums text-[color:var(--ch-text-2)]">{n.leagueAvg ? `League ${n.leagueAvg}` : ""}</span>
        </li>
      ))}
    </ul>
  );
}

function ShotProfile({ shots, color }: { shots: NonNullable<PrepReport["shots"]>; color: string }) {
  const allowed = new Map((shots.allowed ?? []).map((z) => [z.zone, z]));
  const top = Math.max(...shots.zones.map((z) => z.share ?? 0), 1);
  const bar = (z: PrepZone | undefined, tint: string) => (
    <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: withAlpha(tint, 0.15) }}>
      <div className="h-full rounded-full" style={{ width: `${Math.min(100, ((z?.share ?? 0) / top) * 100)}%`, backgroundColor: tint }} />
    </div>
  );
  return (
    <div data-testid="prep-shots">
      <div className="grid grid-cols-[minmax(6.5rem,1fr)_1.4fr_3.2rem_3.2rem] sm:grid-cols-[10rem_1fr_4rem_4rem] gap-x-3 border-b border-[color:var(--ch-border-strong)] pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">
        <span>Zone</span><span>Share of their shots</span><span className="text-right">Share</span><span className="text-right">FG%</span>
      </div>
      {shots.zones.map((z) => (
        <div key={z.zone} className="grid grid-cols-[minmax(6.5rem,1fr)_1.4fr_3.2rem_3.2rem] sm:grid-cols-[10rem_1fr_4rem_4rem] items-center gap-x-3 border-b border-[color:var(--ch-border)] py-2.5">
          <span className="text-[13.5px] text-[color:var(--ch-text)]">{z.label}</span>
          {bar(z, color)}
          <span className="text-right tabular-nums text-[14px] font-semibold text-[color:var(--ch-text)]">{pct0(z.share)}</span>
          <span className="text-right tabular-nums text-[14px] text-[color:var(--ch-text)]">{pct0(z.fgPct)}</span>
        </div>
      ))}
      {shots.allowed && (
        <>
          <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">What they give up</p>
          <div className="mt-1.5 grid grid-cols-[minmax(6.5rem,1fr)_1.4fr_3.2rem_3.2rem] sm:grid-cols-[10rem_1fr_4rem_4rem] gap-x-3 border-b border-[color:var(--ch-border-strong)] pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">
            <span>Zone</span><span>Share of opponents' shots</span><span className="text-right">Share</span><span className="text-right">FG%</span>
          </div>
          {shots.zones.map((z) => {
            const a = allowed.get(z.zone);
            return (
              <div key={z.zone} className="grid grid-cols-[minmax(6.5rem,1fr)_1.4fr_3.2rem_3.2rem] sm:grid-cols-[10rem_1fr_4rem_4rem] items-center gap-x-3 border-b border-[color:var(--ch-border)] py-2.5">
                <span className="text-[13.5px] text-[color:var(--ch-text)]">{z.label}</span>
                {bar(a, "var(--ch-text-2)")}
                <span className="text-right tabular-nums text-[14px] font-semibold text-[color:var(--ch-text)]">{pct0(a?.share)}</span>
                <span className="text-right tabular-nums text-[14px] text-[color:var(--ch-text)]">{pct0(a?.fgPct)}</span>
              </div>
            );
          })}
        </>
      )}
      <p className="mt-2 text-[12px] text-[color:var(--ch-text-2)]">From {shots.charted} charted shots.</p>
    </div>
  );
}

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

function TopFive({ players, roster, color }: { players: PrepPlayer[]; roster: RosterEntry[]; color: string }) {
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

/** The Wednesday email, on or off. Saved on the account (user metadata), so it holds on every device. */
function EmailSwitch({ on }: { on: boolean }) {
  const [value, setValue] = useState(on);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const change = async (next: boolean) => {
    setSaving(true);
    setError(false);
    const { error: err } = await supabase.auth.updateUser({ data: { prep_email: next } });
    setSaving(false);
    if (err) setError(true);
    else setValue(next);
  };
  return (
    <div className="mt-4">
      <label className="inline-flex items-center gap-2.5 text-[13.5px] text-[color:var(--ch-text-2)] cursor-pointer" data-testid="prep-email-switch">
        <input type="checkbox" checked={value} disabled={saving} onChange={(e) => change(e.target.checked)} className="h-4 w-4 accent-[color:var(--ch-accent)]" />
        Email me their top five every Wednesday before a game
      </label>
      {error && <p className="mt-1 text-[12.5px] text-[color:var(--ch-loss)]" role="alert">That didn't save. Try again.</p>}
    </div>
  );
}

function Report({ data, report, color, accent }: { data: PrepResponse; report: PrepReport; color: string; accent: string }) {
  const f = data.fixture!;
  const roster = useScoutRoster(f.leagueId, f.opponent);
  const quarters = report.quarters.filter((q) => q.net != null);
  return (
    <div data-testid="prep-report">
      <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-5">
        <FlatStat label="Record" value={report.record} />
        <FlatStat label="Average margin" value={fmtSigned(report.avgMargin)} />
        {report.closeGames && <FlatStat label="Close games" value={report.closeGames.record} />}
        {report.turnoversForcedPerGame != null && <FlatStat label="Turnovers forced a game" value={report.turnoversForcedPerGame.toFixed(1)} />}
      </div>
      {report.lastGames.length > 0 && (
        <div className="mt-5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">Last {report.lastGames.length}</p>
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-[color:var(--ch-text)]">
            {report.lastGames.map((g) => (
              <li key={`${g.date}-${g.opponent}`} className="tabular-nums">
                <span className="font-bold" style={{ color: g.result === "W" ? "var(--ch-win)" : g.result === "L" ? "var(--ch-loss)" : undefined }}>{g.result ?? "–"}</span>{" "}
                {g.score ?? ""} v {clubDisplayName(g.opponent)} <span className="text-[color:var(--ch-text-2)]">{dateShort(g.date)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {report.players.length > 0 && (
        <Section title="Their top five" aside="Top scorers on their current roster">
          <TopFive players={report.players} roster={roster.data?.roster ?? []} color={color} />
        </Section>
      )}

      <Section title="How they play" aside="Rank in the league">
        <NumberRows rows={report.expect} color={accent} testId="prep-expect" />
      </Section>

      <div className="grid md:grid-cols-2 gap-x-10">
        <Section title="What the team's good at">
          <NumberRows rows={report.goodAt} color={accent} testId="prep-good" />
        </Section>
        <Section title="Where the team struggles">
          <NumberRows rows={report.struggle} color={accent} testId="prep-struggle" />
        </Section>
      </div>

      {report.shots && (
        <Section title="Shot profile">
          <ShotProfile shots={report.shots} color={color} />
        </Section>
      )}

      {report.startingFive && (
        <Section title="Usual starting five" aside={`Started ${report.startingFive.started} of the last ${report.startingFive.of}`}>
          <p className="text-[14.5px] text-[color:var(--ch-text)]">{report.startingFive.players.join(", ")}</p>
        </Section>
      )}

      {quarters.length > 0 && (
        <Section title="By quarter" aside="Average points margin">
          <div className="grid grid-cols-4 gap-x-6">
            {quarters.map((q) => <FlatStat key={q.quarter} label={`Q${q.quarter}`} value={fmtSigned(q.net)} />)}
          </div>
          {report.fastBreakPointsPerGame != null && (
            <p className="mt-4 text-[13.5px] text-[color:var(--ch-text-2)]">{report.fastBreakPointsPerGame.toFixed(1)} fast-break points a game.</p>
          )}
        </Section>
      )}

      <p className="mt-10 border-t border-[color:var(--ch-border)] pt-4 text-[12.5px] text-[color:var(--ch-text-2)]">
        From {report.gamesAnalysed} game{report.gamesAnalysed === 1 ? "" : "s"}{report.dataThrough ? ` through ${dateShort(report.dataThrough)}` : ""}. Ranks are against the other teams in {report.competition ?? "their competition"}.
        {report.rankNote ? ` ${report.rankNote}` : ""}
        {report.comparedWith ? ` ${report.comparedWith}` : ""}
        {report.sampleNote ? ` ${report.sampleNote}` : ""}
      </p>
    </div>
  );
}

export default function PrepPage() {
  const { user, isLoading: authLoading, isAdmin } = useAuth();
  const native = isNativeShell();
  const params = new URLSearchParams(window.location.search);
  const asPlayer = isAdmin ? params.get("player") : null;
  const welcome = params.get("welcome") === "1";
  const prep = usePrep({ asPlayer });
  const d = prep.data;

  const ours = d?.team ?? null;
  const { primaryColor } = useTeamBranding({ teamName: ours?.name ?? "", leagueId: ours?.leagueId ?? "", enabled: !!ours });
  const color = ours ? primaryColor : "var(--ch-accent)";
  const readable = useReadableTeamColor(ours ? primaryColor : null);
  const accent = ours ? readable.body : "var(--ch-accent)";

  // Back from checkout: the webhook may land a moment after the browser does.
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (!welcome || d?.pro || waited >= 10) return;
    const t = window.setTimeout(() => { prep.refetch(); setWaited((n) => n + 1); }, 2000);
    return () => window.clearTimeout(t);
  }, [welcome, d?.pro, waited]);

  const live = import.meta.env.VITE_SWISH_PLUS_LIVE === "true";
  let body: ReactNode;
  if (authLoading || (user && prep.isLoading)) {
    body = <div className="mt-8 space-y-3" aria-label="Loading your prep report"><div className="h-10 w-2/3 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /><div className="h-40 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /></div>;
  } else if (!user || d?.signedIn === false) {
    body = (
      <p className="mt-8 text-[14px] text-[color:var(--ch-text-2)]">
        <Link href={`/auth?next=${encodeURIComponent("/prep")}`} className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Sign in</Link> to see the report on your next opponent.
      </p>
    );
  } else if (prep.isError || !d) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-loss)]" role="alert">Your prep report couldn't load. Try again in a minute.</p>;
  } else if (!d.claim) {
    body = (
      <div className="mt-8" data-testid="prep-no-claim">
        <p className="text-[15px] font-semibold text-[color:var(--ch-text)]">This report is for players with a claimed profile</p>
        <p className="mt-1 text-[14px] text-[color:var(--ch-text-2)]">It follows the team on your profile, so it knows which games are yours.</p>
        <Link href="/claim" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">Claim your profile</Link>
      </div>
    );
  } else if (!d.fixture) {
    body = (
      <p className="mt-8 text-[14px] text-[color:var(--ch-text-2)]" data-testid="prep-no-fixture">
        {ours ? `There's no game on the schedule for ${clubDisplayName(ours.name)} in the next three weeks.` : "We can't see a team on your profile yet."} The report appears here once your next game is on the schedule.
      </p>
    );
  } else if (!d.pro) {
    body = (
      <div className="mt-8" data-testid="prep-locked">
        {welcome ? (
          <p className="text-[15px] font-semibold text-[color:var(--ch-text)]" role="status">
            {waited >= 10 ? "Payment received. Swish+ Pro can take a minute to switch on: refresh this page shortly." : "Payment received. Switching Swish+ Pro on…"}
          </p>
        ) : (
          <>
            <p className="text-[15px] font-semibold text-[color:var(--ch-text)]">The report on {clubDisplayName(d.fixture.opponent)} is part of Swish+ Pro</p>
            <p className="mt-1 text-[14px] text-[color:var(--ch-text-2)]">Their top five players, with the numbers on what each does well and where they don't, plus how the team plays. Here before every game, and by email on Wednesdays.</p>
            {!native && (live || isAdmin) && <Link href="/plus/pro-player" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">See Swish+ Pro for players</Link>}
          </>
        )}
      </div>
    );
  } else if (d.reportError) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-loss)]" role="alert">{d.reportError}</p>;
  } else if (!d.report) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-text-2)]" data-testid="prep-no-data">There are no recorded games for {clubDisplayName(d.fixture.opponent)} yet, so there's nothing to read. Check back after their first game.</p>;
  } else {
    body = <Report data={d} report={d.report} color={color} accent={accent} />;
  }

  const f = d?.fixture ?? null;
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Your next game | Swish Assistant</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <SiteHeader />
      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-8 md:pt-12 pb-20">
        <header className="ch-rise">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: accent }}>
            Your next game{f?.competition ? ` · ${f.competition}` : ""}
          </div>
          {f ? (
            <>
              <div className="mt-3 flex items-center gap-3">
                <TeamLogo teamName={f.opponent} leagueId={f.leagueId} size="lg" className="!w-14 !h-14 object-contain" />
                <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)] min-w-0" data-testid="prep-opponent">
                  {clubDisplayName(f.opponent)}
                </h1>
              </div>
              <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">
                {f.home ? "Home" : "Away"} · {fixtureWhen(f.matchtime)}
                {d?.claim && <> · for {d.claim.playerName}{ours ? `, ${clubDisplayName(ours.name)}` : ""}</>}
              </p>
            </>
          ) : (
            <h1 className="mt-1.5 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)]">Prep report</h1>
          )}
          {welcome && d?.pro && <p className="mt-3 text-[14px] font-semibold text-[color:var(--ch-text)]" role="status">Welcome to Swish+ Pro. Here's your next opponent.</p>}
          {d?.pro && d.claim && !asPlayer && <EmailSwitch on={d.emailOn !== false} />}
        </header>
        {body}
      </main>
    </div>
  );
}
