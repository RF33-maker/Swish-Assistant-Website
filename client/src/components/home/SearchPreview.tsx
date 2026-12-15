import { useEffect, useMemo, useState } from "react";
import { Drawer } from "vaul";
import { ChevronLeft, ChevronRight, Trophy } from "lucide-react";
import type { SearchSuggestion } from "@/hooks/useGlobalSearch";
import PlayerQuickView, { type QuickViewPlayer } from "@/components/game/app/PlayerQuickView";
import { TeamLogo } from "@/components/TeamLogo";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { ensureContrast } from "@/lib/colorContrast";
import { compactLogoUrl } from "@/lib/compactLogo";
import { playerPath, teamPath } from "@shared/seo";
import { clubDisplayName } from "@shared/teamIdentity";
import { raisedClip } from "@/lib/raisedClip";

/**
 * What rises from Home's docked bar when you pick a search result: a card
 * that shows who or what it is, so you can be sure before opening the page.
 * A player gets the Stats tab's player sheet (photo, team colour, career);
 * a team or league gets a card in the same shape.
 */
export default function SearchPreview({ item, onClose, onOpen }: {
  item: SearchSuggestion | null;
  onClose: () => void;
  /** Goes on to the page. */
  onOpen: (href: string) => void;
}) {
  const player = item?.type === "player" ? item : null;
  const other = item && item.type !== "player" ? item : null;
  return (
    <>
      <PlayerPreview item={player} onClose={onClose} onOpen={onOpen} />
      <PlacePreview item={other} onClose={onClose} onOpen={onOpen} />
    </>
  );
}

type PlayerItem = Extract<SearchSuggestion, { type: "player" }>;
type PlaceItem = Exclude<SearchSuggestion, PlayerItem>;

function PlayerPreview({ item, onClose, onOpen }: { item: PlayerItem | null; onClose: () => void; onOpen: (href: string) => void }) {
  const [held, setHeld] = useState(item);
  useEffect(() => { if (item) setHeld(item); }, [item]);
  const brand = useTeamBranding({ teamName: held?.team ?? "", leagueId: held?.league_id ?? "", enabled: !!held?.team && !!held?.league_id });
  const fill = ensureContrast(brand.colors?.primary || "#334155", "#ffffff", 3);
  const player = useMemo<QuickViewPlayer | null>(() => item ? {
    playerId: String(item.player_id),
    name: item.name,
    team: item.team,
    side: "home",
    line: null,
    leagueIds: item.league_id ? [item.league_id] : [],
  } : null, [item]);
  const href = held ? (held.player_slug ? `/player/${held.player_slug}` : playerPath({ id: String(held.player_id), name: held.name })) : null;
  return (
    <PlayerQuickView
      player={player}
      game={null}
      fills={{ home: fill, away: fill }}
      onClose={onClose}
      backLabel="Back"
      raised
      onOpenProfile={href ? () => onOpen(href) : null}
    />
  );
}

function PlaceRows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="divide-y divide-[color:var(--ch-border)]">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-4 py-3">
          <dt className="text-[14px] text-[color:var(--ch-text-2)]">{k}</dt>
          <dd className="text-[15px] font-semibold text-[color:var(--ch-text)] text-right">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function PlacePreview({ item, onClose, onOpen }: { item: PlaceItem | null; onClose: () => void; onOpen: (href: string) => void }) {
  // Holds the last one while the card slides away.
  const [held, setHeld] = useState(item);
  useEffect(() => { if (item) setHeld(item); }, [item]);
  const team = held?.type === "team" ? held : null;
  const brand = useTeamBranding({ teamName: team?.name ?? "", leagueId: team?.league_id ?? "", enabled: !!team });
  const fill = team ? ensureContrast(brand.colors?.primary || "#334155", "#ffffff", 3) : "#ea580c";

  const href = !held ? null
    : held.type === "team" ? teamPath(held.name) || `/team/${encodeURIComponent(held.name)}`
    : held.type === "league" ? `/league/${held.slug}`
    : `/competition/${held.slug}`;
  const name = team ? clubDisplayName(team.name) : held?.name ?? "";
  const kind = !held ? "" : held.type === "team" ? "Team" : held.type === "league" ? "League" : "Competition";
  const rows: Array<[string, string]> = team
    ? [["Plays in", team.league_name || "—"]]
    : [["Type", kind]];

  return (
    <Drawer.Root open={!!item} onOpenChange={(open) => { if (!open) onClose(); }} shouldScaleBackground={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="home-raised-overlay fixed z-[46] bg-black/55" />
      </Drawer.Portal>
      <Drawer.Portal container={raisedClip()}>
        <Drawer.Content className="home-raised-card sa-pro flex flex-col overflow-hidden bg-[color:var(--ch-surface)] outline-none" aria-describedby={undefined}>
          <Drawer.Title className="sr-only">{name}</Drawer.Title>
          {/* Header in the team's colour (orange for a league), the badge big on the right. */}
          <div
            className="relative min-h-[204px] overflow-hidden text-white"
            style={{ background: `linear-gradient(125deg, ${fill} 0%, ${fill} 45%, color-mix(in srgb, ${fill} 62%, #000) 100%)` }}
          >
            <div className="absolute left-1/2 top-2 h-1.5 w-11 -translate-x-1/2 rounded-full bg-white/45" aria-hidden="true" />
            <div className="absolute -right-14 -top-6 flex h-[232px] w-[232px] items-center justify-center rounded-full bg-white shadow-[0_0_0_6px_rgba(255,255,255,0.18)]" aria-hidden="true">
              {team ? (
                <span className="scale-[2.6]"><TeamLogo teamName={team.name} leagueId={team.league_id} size="md" /></span>
              ) : held && "logo_url" in held && held.logo_url ? (
                <img src={compactLogoUrl(held.logo_url)} alt="" className="h-[60%] w-[60%] object-contain" />
              ) : (
                <Trophy className="h-20 w-20 text-orange-500" />
              )}
            </div>
            <div className="relative z-10 flex min-h-[204px] w-[58%] flex-col justify-end px-5 pb-5 pt-9">
              <div className="text-[13px] font-bold uppercase tracking-[0.12em] text-white/80">{kind}</div>
              <div className="ch-display break-words text-[30px] font-bold leading-[0.98] mt-1">{name}</div>
            </div>
          </div>

          <div className="px-5 pt-1 pb-4">
            <PlaceRows rows={rows} />
          </div>

          <div className="home-raised-foot flex gap-2.5 border-t border-[color:var(--ch-border)] px-5 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="flex flex-1 items-center justify-center gap-1 rounded-full py-3 text-[15px] font-semibold text-[color:var(--ch-text)] ring-1 ring-inset ring-[color:var(--ch-border-strong)] active:scale-[0.98] transition-transform"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back
            </button>
            {href && (
              <button
                type="button"
                onClick={() => onOpen(href)}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[color:var(--ch-text)] py-3 text-[15px] font-semibold text-[color:var(--ch-bg)] active:scale-[0.98] transition-transform"
              >
                Open {kind.toLowerCase()} <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
