import { raisedClip } from "@/lib/raisedClip";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Drawer } from "vaul";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { TeamLogo } from "@/components/TeamLogo";
import { useHeadshotUrl } from "@/components/PlayerHeadshot";
import { getTeamLogoCached } from "@/utils/teamLogoCache";
import { clubDisplayName } from "@shared/teamIdentity";
import { heightLabel, nameCase, usePlayerQuickView, useQuickViewPhoto, type CareerSeason } from "@/lib/playerQuickView";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's player quick view: a sheet from the bottom of a game, opened from
 * the box score or the leaders, that shows who the player is and their line
 * without leaving the game. Game shows this game's numbers; Career their
 * averages season by season. Before the game there is no line yet, so it
 * opens on Career alone. "Full profile" goes on to the player's page.
 *
 * The Stats tab opens it too, with no game: the first tab is then the
 * player's averages in the competition the table shows.
 */

export interface QuickViewLine {
  played: boolean;
  min: string;
  pts: number;
  reb: number;
  oreb: number | null;
  dreb: number | null;
  ast: number;
  stl: number;
  blk: number;
  tov: number;
  pf: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  pm: number | null;
}

export interface QuickViewPlayer {
  playerId: string | null;
  name: string;
  first?: string | null;
  last?: string | null;
  team: string;
  side: "home" | "away";
  shirt?: string | number | null;
  position?: string | null;
  /** Null before the game: the sheet shows their career only. */
  line: QuickViewLine | null;
  /** From the Stats tab: their numbers in the competition on show. */
  summary?: QuickViewSummary | null;
  /** Where to find their team's badge when there's no game or summary (Home search). */
  leagueIds?: string[];
}

/** A player's totals in one competition, as the Stats tab adds them up. */
export interface QuickViewSummary {
  /** The tab's name: "Regular Season", "Trophy", "15U". */
  label: string;
  /** "NBL Division 1 2026-27 · Regular Season" */
  heading: string;
  /** The competition's ids, for the team's logo. */
  leagueIds: string[];
  gp: number;
  /** Minutes on court, summed. */
  min: number;
  sums: Record<"pts" | "reb" | "oreb" | "dreb" | "ast" | "stl" | "blk" | "tov" | "pf" | "fgm" | "fga" | "tpm" | "tpa" | "ftm" | "fta" | "pm", number>;
}

export interface QuickViewGame {
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  isLive: boolean;
  /** Not played yet: the strip shows when it tips off instead of a score. */
  upcoming?: boolean;
  date: string;
  leagueId: string | null;
}

function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return { first: "", last: full.trim() };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

const seasonLabel = (key: string) => key.replace(/^(\d{4})-(\d{2})$/, "$1–$2");
const avg = (total: number, gp: number) => (gp > 0 ? (total / gp).toFixed(1) : "0.0");
const pct = (made: number, att: number) => (att > 0 ? `${((made / att) * 100).toFixed(1)}` : "–");

function StatCell({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">{label}</div>
      <div className="mt-1 ch-num text-[22px] font-semibold leading-none text-[color:var(--ch-text)] whitespace-nowrap">{value}</div>
      {sub ? <div className="mt-1 ch-num text-[12px] text-[color:var(--ch-text-2)]">{sub}</div> : null}
    </div>
  );
}

function MadeOf({ made, att }: { made: number; att: number }) {
  return (
    <>
      {made}
      <span className="mx-1 font-sans text-[13px] font-medium text-[color:var(--ch-text-2)]">of</span>
      {att}
    </>
  );
}

function GameLine({ line }: { line: QuickViewLine }) {
  if (!line.played) {
    return <p className="py-8 text-center text-sm text-[color:var(--ch-text-2)]">Hasn't been on the court in this game.</p>;
  }
  const shotPct = (m: number, a: number) => (a > 0 ? `${Math.round((m / a) * 100)}%` : null);
  const cells: Array<{ label: string; value: ReactNode; sub?: ReactNode }> = [
    { label: "Min", value: line.min },
    { label: "Pts", value: line.pts },
    { label: "Reb", value: line.reb },
    { label: "Ast", value: line.ast },
    { label: "FG", value: <MadeOf made={line.fgm} att={line.fga} />, sub: shotPct(line.fgm, line.fga) },
    { label: "3PT", value: <MadeOf made={line.tpm} att={line.tpa} />, sub: shotPct(line.tpm, line.tpa) },
    { label: "FT", value: <MadeOf made={line.ftm} att={line.fta} />, sub: shotPct(line.ftm, line.fta) },
    ...(line.pm != null ? [{ label: "+/-", value: line.pm > 0 ? `+${line.pm}` : String(line.pm) }] : []),
    ...(line.oreb != null ? [{ label: "Off reb", value: line.oreb }] : []),
    ...(line.dreb != null ? [{ label: "Def reb", value: line.dreb }] : []),
    { label: "Stl", value: line.stl },
    { label: "Blk", value: line.blk },
    { label: "TO", value: line.tov },
    { label: "Fouls", value: line.pf },
  ];
  const rows: typeof cells[] = [];
  for (let i = 0; i < cells.length; i += 4) rows.push(cells.slice(i, i + 4));
  return (
    <div className="divide-y divide-[color:var(--ch-border)]">
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-4 gap-3">
          {row.map((c) => <StatCell key={c.label} {...c} />)}
        </div>
      ))}
    </div>
  );
}

function Career({ seasons, loading }: { seasons: CareerSeason[] | null; loading: boolean }) {
  if (loading && !seasons) {
    return (
      <SwishLoader label="Loading career" className="min-h-[240px]" />
    );
  }
  if (!seasons || seasons.length === 0) {
    return <p className="py-8 text-center text-sm text-[color:var(--ch-text-2)]">No career numbers yet.</p>;
  }
  const now = seasons[0];
  const big = [
    { label: "Pts", value: avg(now.pts, now.gp) },
    { label: "Reb", value: avg(now.reb, now.gp) },
    { label: "Ast", value: avg(now.ast, now.gp) },
    { label: "FG%", value: pct(now.fgm, now.fga) },
  ];
  const cols: Array<[string, (s: CareerSeason) => string | number]> = [
    ["GP", (s) => s.gp],
    ["Min", (s) => avg(s.min, s.gp)],
    ["Pts", (s) => avg(s.pts, s.gp)],
    ["Reb", (s) => avg(s.reb, s.gp)],
    ["Ast", (s) => avg(s.ast, s.gp)],
    ["Stl", (s) => avg(s.stl, s.gp)],
    ["Blk", (s) => avg(s.blk, s.gp)],
    ["FG%", (s) => pct(s.fgm, s.fga)],
  ];
  return (
    <div className="pt-4">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">
        {seasonLabel(now.key)} season · {now.gp} {now.gp === 1 ? "game" : "games"}
      </div>
      <div className="mt-3 grid grid-cols-4 gap-3">
        {big.map((b) => (
          <div key={b.label} className="min-w-0">
            <div className="ch-display text-[30px] font-bold leading-none tabular-nums text-[color:var(--ch-text)]">{b.value}</div>
            <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">{b.label}</div>
          </div>
        ))}
      </div>

      <h4 className="ch-section-title mt-7 mb-2">Per game</h4>
      <div className="-mx-5 overflow-x-auto px-5">
        <table className="w-full min-w-[460px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[color:var(--ch-border-strong)] text-[11px] font-semibold uppercase tracking-[0.06em] text-[color:var(--ch-text-2)]">
              <th className="sticky left-0 z-10 bg-[color:var(--ch-bg)] py-2 pr-3 text-left font-semibold">Season</th>
              {cols.map(([label]) => <th key={label} className="px-1.5 py-2 text-right font-semibold">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {seasons.map((s) => (
              <tr key={s.key} className="border-b border-[color:var(--ch-border)] align-top">
                <td className="sticky left-0 z-10 bg-[color:var(--ch-bg)] py-2.5 pr-3">
                  <div className="ch-num font-semibold text-[color:var(--ch-text)] whitespace-nowrap">{seasonLabel(s.key)}</div>
                  {s.teams.length > 0 && (
                    <div className="mt-0.5 max-w-[8.5rem] text-[11.5px] leading-snug text-[color:var(--ch-text-2)]">{s.teams.join(", ")}</div>
                  )}
                </td>
                {cols.map(([label, get]) => (
                  <td key={label} className="ch-num px-1.5 py-2.5 text-right text-[color:var(--ch-text)] whitespace-nowrap">{get(s)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Their averages in the competition the Stats tab is showing. */
function Summary({ summary }: { summary: QuickViewSummary }) {
  const { gp, sums } = summary;
  const per = (v: number) => avg(v, gp);
  const shotPct = (m: number, a: number) => (a > 0 ? `${((m / a) * 100).toFixed(1)}%` : "–");
  const pm = gp > 0 ? sums.pm / gp : 0;
  const madeOf = (m: number, a: number) => (a > 0 ? `${per(m)} of ${per(a)}` : null);
  const big = [
    { label: "Pts", value: per(sums.pts) },
    { label: "Reb", value: per(sums.reb) },
    { label: "Ast", value: per(sums.ast) },
    { label: "Min", value: per(summary.min) },
  ];
  // Grouped like a box score reads: shooting, then the glass and defence, then the rest.
  const groups: Array<{ title: string; cols: 3 | 4; cells: Array<{ label: string; value: ReactNode; sub?: ReactNode }> }> = [
    {
      title: "Shooting",
      cols: 3,
      cells: [
        { label: "FG", value: shotPct(sums.fgm, sums.fga), sub: madeOf(sums.fgm, sums.fga) },
        { label: "3PT", value: shotPct(sums.tpm, sums.tpa), sub: madeOf(sums.tpm, sums.tpa) },
        { label: "FT", value: shotPct(sums.ftm, sums.fta), sub: madeOf(sums.ftm, sums.fta) },
      ],
    },
    {
      title: "Rebounds and defence",
      cols: 4,
      cells: [
        { label: "Off reb", value: per(sums.oreb) },
        { label: "Def reb", value: per(sums.dreb) },
        { label: "Stl", value: per(sums.stl) },
        { label: "Blk", value: per(sums.blk) },
      ],
    },
    {
      title: "Other",
      cols: 3,
      cells: [
        { label: "TO", value: per(sums.tov) },
        { label: "Fouls", value: per(sums.pf) },
        { label: "+/-", value: pm > 0 ? `+${pm.toFixed(1)}` : pm.toFixed(1) },
      ],
    },
  ];
  return (
    <div className="pt-4">
      <div className="text-[12px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">
        {summary.heading}
      </div>
      <div className="mt-0.5 text-[12px] text-[color:var(--ch-text-2)]">
        {gp} {gp === 1 ? "game" : "games"} · averages per game
      </div>
      <div className="mt-3 grid grid-cols-4 gap-3">
        {big.map((b) => (
          <div key={b.label} className="min-w-0">
            <div className="ch-display text-[30px] font-bold leading-none tabular-nums text-[color:var(--ch-text)]">{b.value}</div>
            <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">{b.label}</div>
          </div>
        ))}
      </div>
      {groups.map((g) => (
        <section key={g.title} className="mt-6">
          <h4 className="ch-section-title mb-0">{g.title}</h4>
          <div className={`grid gap-3 border-t border-[color:var(--ch-border)] ${g.cols === 3 ? "grid-cols-3" : "grid-cols-4"}`}>
            {g.cells.map((c) => <StatCell key={c.label} {...c} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function useLogoUrl(teamName: string, leagueIds: string[]) {
  const [url, setUrl] = useState<string | null>(null);
  const key = leagueIds.join(",");
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    const [leagueId, ...extra] = key ? key.split(",") : [];
    if (!teamName || !leagueId) return;
    void getTeamLogoCached({ leagueId, teamName, extraLeagueIds: extra.length ? extra : undefined }).then((u) => { if (!cancelled) setUrl(u); });
    return () => { cancelled = true; };
  }, [teamName, key]);
  return url;
}

type QuickTab = "game" | "summary" | "career";
const firstTab = (p: QuickViewPlayer | null): QuickTab => (p?.line ? "game" : p?.summary ? "summary" : "career");

export default function PlayerQuickView({
  player, game, fills, onClose, onOpenProfile, backLabel, raised = false,
}: {
  player: QuickViewPlayer | null;
  /** The game it opened from; null from the Stats tab, where the player carries a summary instead. */
  game: QuickViewGame | null;
  /** The teams' colours from the banner; white text reads on them. */
  fills: { home: string; away: string };
  onClose: () => void;
  /** Null when the player has no page to go to. */
  onOpenProfile: (() => void) | null;
  /** A second button beside "Full profile" that just closes the sheet: "Back to stats". */
  backLabel?: string;
  /** Home's docked search: the card rises out of the top of the bar, the bar and tabs still showing. */
  raised?: boolean;
}) {
  // Holds the last player while the sheet slides away, so it doesn't empty mid-close.
  const [shown, setShown] = useState<QuickViewPlayer | null>(player);
  useEffect(() => { if (player) setShown(player); }, [player]);
  const [tab, setTab] = useState<QuickTab>(firstTab(player));
  useEffect(() => { if (player) setTab(firstTab(player)); }, [player?.playerId, player?.name, player?.line, player?.summary]);

  const { bio, career, careerLoading } = usePlayerQuickView(shown?.playerId ?? null);
  // This record's own photo comes first (one quick read, often ready before the
  // tap); the bio's, from the player's linked records, only when it has none.
  const fastPhoto = useQuickViewPhoto(shown?.playerId ?? null);
  const photoSource = fastPhoto.isLoading ? null : fastPhoto.data ?? (bio?.photoUrl ? { url: bio.photoUrl, cutout: bio.cutout } : null);
  const photo = useHeadshotUrl(photoSource?.url ?? null, "web");
  const [photoLoaded, setPhotoLoaded] = useState(false);
  useEffect(() => setPhotoLoaded(false), [photo]);

  // The sheet keeps the height it opened at when you switch tabs; a longer tab scrolls inside it.
  const sheetRef = useRef<HTMLDivElement>(null);
  const [lockedHeight, setLockedHeight] = useState<number | null>(null);
  useEffect(() => setLockedHeight(null), [player?.playerId, player?.name]);
  const pickTab = (next: QuickTab) => {
    if (lockedHeight == null && sheetRef.current) setLockedHeight(sheetRef.current.offsetHeight);
    setTab(next);
  };
  const logoUrl = useLogoUrl(shown?.team ?? "", game?.leagueId ? [game.leagueId] : shown?.summary?.leagueIds ?? shown?.leagueIds ?? []);
  const [photoFailed, setPhotoFailed] = useState(false);
  useEffect(() => setPhotoFailed(false), [photo]);

  const p = shown;
  const teamFill = p?.side === "away" ? fills.away : fills.home;
  const split = p ? splitName(p.name) : { first: "", last: "" };
  const first = nameCase(bio?.first || p?.first || split.first);
  const last = nameCase(bio?.last || p?.last || split.last);
  const shirt = p?.shirt != null && String(p.shirt).trim() !== "" ? String(p.shirt) : bio?.shirt;
  const position = bio?.position || p?.position || null;
  const idLine = [position, shirt ? `#${shirt}` : null, p ? clubDisplayName(p.team) : null].filter(Boolean).join(" · ");
  const bodyLine = [heightLabel(bio?.heightCm), bio?.age ? `${bio.age} yrs` : null].filter(Boolean).join(" · ");
  const gameDate = game ? new Date(game.date) : null;
  const dateLabel = gameDate ? gameDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "";
  const tipLabel = gameDate
    ? `${gameDate.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })} · ${gameDate.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`
    : "";
  // The tabs: this game or this competition first, when there is one, then Career.
  const tabs: Array<{ id: QuickTab; label: string }> = [
    ...(p?.line ? [{ id: "game" as const, label: "Game" }] : p?.summary ? [{ id: "summary" as const, label: p.summary.label }] : []),
    { id: "career", label: "Career" },
  ];
  const showPhoto = !!photo && !photoFailed;

  return (
    <Drawer.Root open={!!player} onOpenChange={(open) => { if (!open) onClose(); }} shouldScaleBackground={false}>
      <Drawer.Portal>
        <Drawer.Overlay className={`fixed bg-black/55 ${raised ? "home-raised-overlay z-[46]" : "inset-0 z-[70]"}`} />
      </Drawer.Portal>
      {/* Raised: inside the bar's window, so it slides out of the bar. */}
      <Drawer.Portal container={raised ? raisedClip() : undefined}>
        <Drawer.Content
          ref={sheetRef}
          className={`sa-pro flex flex-col overflow-hidden outline-none ${raised ? "home-raised-card" : "fixed inset-x-0 bottom-0 z-[70] max-h-[92dvh] rounded-t-[26px]"}`}
          style={lockedHeight ? { height: lockedHeight } : undefined}
          aria-describedby={undefined}
          data-testid="player-quick-view"
        >
          <Drawer.Title className="sr-only">{p ? `${first} ${last}`.trim() : "Player"}</Drawer.Title>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {/* Header in the team's colour, the photo over their badge on the right. */}
            <div
              className="relative min-h-[204px] overflow-hidden text-white"
              style={{ background: `linear-gradient(125deg, ${teamFill} 0%, ${teamFill} 45%, color-mix(in srgb, ${teamFill} 62%, #000) 100%)` }}
            >
              <div className="absolute left-1/2 top-2 h-1.5 w-11 -translate-x-1/2 rounded-full bg-white/45" aria-hidden="true" />
              {logoUrl && (
                <div className="absolute -right-14 -top-6 flex h-[232px] w-[232px] items-center justify-center rounded-full bg-white shadow-[0_0_0_6px_rgba(255,255,255,0.18)]" aria-hidden="true">
                  <img src={logoUrl} alt="" className="h-[66%] w-[66%] object-contain" />
                </div>
              )}
              {showPhoto && (photoSource?.cutout ? (
                <img
                  src={photo!}
                  alt=""
                  onLoad={() => setPhotoLoaded(true)}
                  onError={() => setPhotoFailed(true)}
                  className={`absolute bottom-0 right-1 h-[196px] w-[176px] object-contain object-bottom drop-shadow-[0_10px_18px_rgba(0,0,0,0.35)] transition-opacity duration-200 ${photoLoaded ? "opacity-100" : "opacity-0"}`}
                />
              ) : (
                <img
                  src={photo!}
                  alt=""
                  onLoad={() => setPhotoLoaded(true)}
                  onError={() => setPhotoFailed(true)}
                  className={`absolute bottom-5 right-7 h-[128px] w-[128px] rounded-full object-cover object-top ring-4 ring-white transition-opacity duration-200 ${photoLoaded ? "opacity-100" : "opacity-0"}`}
                />
              ))}
              <div className="relative z-10 flex min-h-[204px] w-[58%] flex-col justify-end px-5 pb-5 pt-9">
                {first && <div className="text-[17px] font-medium leading-tight text-white/90">{first}</div>}
                <div className="ch-display break-words text-[34px] font-bold leading-[0.95]">{last}</div>
                {idLine && <div className="mt-2.5 text-[14px] font-bold leading-snug">{idLine}</div>}
                {bodyLine && <div className="mt-0.5 text-[14px] leading-snug text-white/80">{bodyLine}</div>}
              </div>
            </div>

            {/* This game, both sides: the score, or when it tips off. */}
            {!game ? null : game.upcoming ? (
              <div className="flex items-center justify-between gap-3 border-b border-[color:var(--ch-border)] px-5 py-3.5">
                {game.leagueId && <TeamLogo teamName={game.homeTeam} leagueId={game.leagueId} size="sm" />}
                <div className="text-center leading-tight">
                  <div className="text-[13px] font-bold uppercase tracking-[0.08em] text-[color:var(--ch-text)]">Next up</div>
                  <div className="text-[12px] text-[color:var(--ch-text-2)]">{tipLabel}</div>
                </div>
                {game.leagueId && <TeamLogo teamName={game.awayTeam} leagueId={game.leagueId} size="sm" />}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 border-b border-[color:var(--ch-border)] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  {game.leagueId && <TeamLogo teamName={game.homeTeam} leagueId={game.leagueId} size="sm" />}
                  <span className="ch-score text-[28px] leading-none tabular-nums" style={{ opacity: p?.side === "away" ? 0.6 : 1 }}>{game.homeScore}</span>
                </div>
                <div className="text-center leading-tight">
                  {game.isLive ? (
                    <div className="text-[14px] font-bold text-red-500">Live</div>
                  ) : (
                    <div className="text-[13px] font-bold uppercase tracking-[0.08em] text-[color:var(--ch-text)]">Final</div>
                  )}
                  <div className="text-[12px] text-[color:var(--ch-text-2)]">{dateLabel}</div>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="ch-score text-[28px] leading-none tabular-nums" style={{ opacity: p?.side === "home" ? 0.6 : 1 }}>{game.awayScore}</span>
                  {game.leagueId && <TeamLogo teamName={game.awayTeam} leagueId={game.leagueId} size="sm" />}
                </div>
              </div>
            )}

            <div className="px-5">
              {/* Before tip-off there is no game line, so nothing to switch between. */}
              {tabs.length > 1 && <div className="flex border-b border-[color:var(--ch-border)]" role="tablist">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => pickTab(t.id)}
                    className={`relative flex-1 py-3 text-[15px] font-semibold transition-colors ${tab === t.id ? "text-[color:var(--ch-text)]" : "text-[color:var(--ch-text-2)]"}`}
                  >
                    {t.label}
                    {tab === t.id && <span className="absolute inset-x-6 bottom-[-1px] h-[3px] rounded-full bg-[color:var(--ch-text)]" />}
                  </button>
                ))}
              </div>}
              <div className={tabs.length > 1 ? "pb-5" : "pt-1 pb-5"}>
                {p && (tab === "game" && p.line
                  ? <GameLine line={p.line} />
                  : tab === "summary" && p.summary
                    ? <Summary summary={p.summary} />
                    : <Career seasons={career} loading={careerLoading} />)}
              </div>
            </div>
          </div>

          {(onOpenProfile || backLabel) && (
            <div className={`flex gap-2.5 border-t border-[color:var(--ch-border)] px-5 pt-3 ${raised ? "home-raised-foot" : "pb-[calc(0.75rem+env(safe-area-inset-bottom))]"}`}>
              {backLabel && (
                <button
                  type="button"
                  onClick={onClose}
                  className="flex flex-1 items-center justify-center gap-1 rounded-full py-3 text-[15px] font-semibold text-[color:var(--ch-text)] ring-1 ring-inset ring-[color:var(--ch-border-strong)] active:scale-[0.98] transition-transform"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" /> {backLabel}
                </button>
              )}
              {onOpenProfile && (
                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[color:var(--ch-text)] py-3 text-[15px] font-semibold text-[color:var(--ch-bg)] active:scale-[0.98] transition-transform"
                >
                  Full profile <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
