import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Trophy } from "lucide-react";
import type { SearchSuggestion } from "@/hooks/useGlobalSearch";
import { TeamLogo } from "@/components/TeamLogo";
import { useHeadshotUrl } from "@/components/PlayerHeadshot";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { ensureContrast } from "@/lib/colorContrast";
import { compactLogoUrl } from "@/lib/compactLogo";
import { usePlayerQuickView, useQuickViewPhoto } from "@/lib/playerQuickView";
import { raisedClip } from "@/lib/raisedClip";
import { playerPath, teamPath } from "@shared/seo";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * What rises out of Home's docked bar when you pick a search result: a small
 * card that shows who or what it is (photo or badge, team, this season's
 * averages) and a button through to the page. It's small enough to sit
 * between the keyboard and the top of the screen, and it never takes the
 * keyboard away: swipe it down (or type something else) and you're still
 * searching. Styles: .home-raised-* in index.css.
 */
export default function SearchPreview({ item, onClose, onOpen }: {
  item: SearchSuggestion | null;
  onClose: () => void;
  /** Goes on to the page. */
  onOpen: (href: string) => void;
}) {
  // Holds the last one while the card slides back into the bar.
  const [held, setHeld] = useState(item);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (item) {
      setHeld(item);
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const t = window.setTimeout(() => { setHeld(null); setLeaving(false); }, 300);
    return () => window.clearTimeout(t);
  }, [item]);

  const clip = raisedClip();
  if (!held || !clip) return null;
  return createPortal(
    <RaisedCard key={cardKey(held)} leaving={leaving} onClose={onClose}>
      {held.type === "player"
        ? <PlayerCard item={held} onOpen={onOpen} />
        : <PlaceCard item={held} onOpen={onOpen} />}
    </RaisedCard>,
    clip,
  );
}

const cardKey = (s: SearchSuggestion) => `${s.type}:${"player_id" in s ? s.player_id : s.name}`;

/** The card's shell: slides out of the bar, and back in when closed or swiped down. */
function RaisedCard({ leaving, onClose, children }: { leaving: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number; on: boolean } | null>(null);

  const place = (dy: number) => {
    if (ref.current) ref.current.style.transform = dy > 0 ? `translateY(${dy}px)` : "";
  };
  const settle = () => {
    if (ref.current) ref.current.style.transition = "";
  };
  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      className={`home-raised-card sa-pro flex flex-col overflow-hidden bg-[color:var(--ch-surface)]${leaving ? " is-leaving" : ""}`}
      // Touching the card never takes focus from the bar, so the keyboard stays up.
      onPointerDown={(e) => {
        e.preventDefault();
        drag.current = { y: e.clientY, t: performance.now(), dy: 0, on: false };
      }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.dy = e.clientY - d.y;
        // Only once it's clearly a drag, so a tap still reaches the button.
        if (!d.on && d.dy > 6) {
          d.on = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          if (ref.current) ref.current.style.transition = "none";
        }
        if (d.on) place(d.dy);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d?.on) return;
        settle();
        const speed = d.dy / Math.max(1, performance.now() - d.t);
        if (d.dy > 60 || (d.dy > 18 && speed > 0.45)) onClose();
        else place(0);
      }}
      onPointerCancel={() => {
        drag.current = null;
        settle();
        place(0);
      }}
    >
      <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-[color:var(--ch-border-strong)]" aria-hidden="true" />
      {children}
    </div>
  );
}

function OpenButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-[color:var(--ch-text)] py-3 text-[15px] font-semibold text-[color:var(--ch-bg)] active:scale-[0.98] transition-transform"
    >
      {label} <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

const avg = (total: number, gp: number) => (gp > 0 ? (total / gp).toFixed(1) : "–");
const pct = (made: number, att: number) => (att > 0 ? ((made / att) * 100).toFixed(1) : "–");

function PlayerCard({ item, onOpen }: { item: Extract<SearchSuggestion, { type: "player" }>; onOpen: (href: string) => void }) {
  const id = String(item.player_id);
  const { bio, career, careerLoading } = usePlayerQuickView(id);
  // This record's own photo first, then one from their linked records.
  const fast = useQuickViewPhoto(id);
  const photo = useHeadshotUrl(fast.data?.url ?? item.photo_url ?? bio?.photoUrl ?? null, "web");
  const [failed, setFailed] = useState(false);

  // This season is their latest one, and so is the team shown: search only
  // knows the first team it found for them.
  const now = career?.[0] ?? null;
  // The team of their most recent game, the same one search names.
  const team = now?.latest?.team || (now?.teams.length ? now.teams[now.teams.length - 1] : null) || item.team;
  const teamRef = now?.latest?.ref || (now && team && now.teamRefs?.[team]) || (item.league_id && item.team ? { name: item.team, leagueId: item.league_id } : null);
  const brand = useTeamBranding({ teamName: teamRef?.name ?? "", leagueId: teamRef?.leagueId ?? "", enabled: !!teamRef });
  const fill = ensureContrast(brand.colors?.primary || "#ea580c", "#ffffff", 3);
  const href = item.player_slug ? `/player/${item.player_slug}` : playerPath({ id, name: item.name });

  const stats: Array<[string, string]> = [
    ["PTS", now ? avg(now.pts, now.gp) : ""],
    ["REB", now ? avg(now.reb, now.gp) : ""],
    ["AST", now ? avg(now.ast, now.gp) : ""],
    ["FG%", now ? pct(now.fgm, now.fga) : ""],
  ];

  return (
    <div className="home-raised-foot relative px-4 pt-3">
      {/* The team's badge fills the card's top-right corner. */}
      {teamRef && (
        <span className="pointer-events-none absolute -right-7 -top-9 grid h-[150px] w-[150px] place-items-center" aria-hidden="true">
          <span className="scale-[1.55]"><TeamLogo teamName={teamRef.name} leagueId={teamRef.leagueId} size="xl" /></span>
        </span>
      )}
      <div className="flex items-center gap-3">
        <span className="h-[60px] w-[60px] shrink-0 overflow-hidden rounded-full" style={{ background: fill, boxShadow: `0 0 0 3px ${fill}` }}>
          {photo && !failed ? (
            <img src={photo} alt="" onError={() => setFailed(true)} className="h-full w-full object-cover object-top" />
          ) : (
            <span className="grid h-full w-full place-items-center text-[20px] font-bold text-white">{initials(item.name)}</span>
          )}
        </span>
        {/* Room on the right for the team's badge. */}
        <div className={`min-w-0 flex-1${teamRef ? " pr-[96px]" : ""}`}>
          <div className="ch-display truncate text-[21px] font-bold leading-tight text-[color:var(--ch-text)]">{item.name}</div>
          <div className="truncate text-[14px] text-[color:var(--ch-text-2)]">{team ? clubDisplayName(team) : " "}</div>
        </div>
      </div>

      <div className="mt-3 rounded-2xl bg-[color:var(--ch-surface-3)] px-3.5 py-2.5">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-muted)]">
          {now ? `${now.key} · ${now.gp} ${now.gp === 1 ? "game" : "games"} · per game` : careerLoading ? "This season" : "No games yet"}
        </div>
        {(now || careerLoading) && (
          <div className="mt-1.5 grid grid-cols-4">
            {stats.map(([label, value]) => (
              <div key={label}>
                <div className="h-[22px] font-mono text-[22px] font-semibold tabular-nums leading-none text-[color:var(--ch-text)]">
                  {value || <span className="inline-block h-[18px] w-10 animate-pulse rounded bg-[color:var(--ch-border)]" />}
                </div>
                <div className="mt-1 text-[11px] font-semibold tracking-[0.06em] text-[color:var(--ch-muted)]">{label}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {href && <OpenButton label="View full profile" onPress={() => onOpen(href)} />}
    </div>
  );
}

function PlaceCard({ item, onOpen }: { item: Exclude<SearchSuggestion, { type: "player" }>; onOpen: (href: string) => void }) {
  const team = item.type === "team" ? item : null;
  const href = item.type === "team" ? teamPath(item.name) || `/team/${encodeURIComponent(item.name)}`
    : item.type === "league" ? `/league/${item.slug}`
    : `/competition/${item.slug}`;
  const kind = item.type === "team" ? "Team" : item.type === "league" ? "League" : "Competition";
  const name = team ? clubDisplayName(team.name) : item.name;
  const sub = team ? (team.league_name ? `Plays in ${team.league_name}` : "Team") : kind;

  return (
    <div className="home-raised-foot px-4 pt-3">
      <div className="flex items-center gap-3">
        <span className="grid h-[60px] w-[60px] shrink-0 place-items-center overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
          {team ? (
            <TeamLogo teamName={team.name} leagueId={team.league_id} size="md" />
          ) : "logo_url" in item && item.logo_url ? (
            <img src={compactLogoUrl(item.logo_url)} alt="" className="h-[44px] w-[44px] object-contain" />
          ) : (
            <Trophy className="h-7 w-7 text-orange-500" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="ch-display truncate text-[21px] font-bold leading-tight text-[color:var(--ch-text)]">{name}</div>
          <div className="truncate text-[14px] text-[color:var(--ch-text-2)]">{sub}</div>
        </div>
      </div>
      <OpenButton label={`View ${kind.toLowerCase()}`} onPress={() => onOpen(href)} />
    </div>
  );
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
}
