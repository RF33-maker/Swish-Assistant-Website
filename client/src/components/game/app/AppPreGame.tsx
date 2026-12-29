import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Ticket } from "lucide-react";
import AppGameView, { type AppGameTab } from "./AppGameView";
import PlayerQuickView, { type QuickViewPlayer } from "./PlayerQuickView";
import AppStorylines from "./AppStorylines";
import { StatCompareRow } from "@/components/game/GameScoreHero";
import { GameSection } from "@/components/game/GameOverview";
import { TeamLogo } from "@/components/TeamLogo";
import { useGamePreview, type PreviewGame } from "@/components/UpcomingGamePreview";
import { supabase } from "@/lib/supabase";
import { useGameTicketUrl } from "@/lib/ticketLinks";
import { relativeLuminance } from "@/lib/colorContrast";
import { clubDisplayName } from "@shared/teamIdentity";
import { playerPath, teamPath } from "@shared/seo";
import type { Storyline } from "@/lib/gameStorylines";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's game screen before tip-off: the same team-colour banner and tabs
 * as a game in progress, with a countdown where the score will be.
 *   Preview  – the storylines and each side's form.
 *   Players  – who to watch on each side; a name opens the player sheet.
 *   Matchup  – the season numbers side by side, and the head-to-head.
 */

type Side = "home" | "away";
type Leader = { name: string; points: number; rebounds?: number; assists?: number; games: number; playerId: string | null; slug?: string | null };
type FormResult = { won: boolean; teamScore: number; opponentScore: number };

/** The part of the league page a storyline about both sides opens. */
const LEAGUE_SECTION: Partial<Record<Storyline["kind"], string>> = { standings: "?section=standings" };

// The tab last open on each fixture, so coming back from a profile lands where you were.
const lastTab = new Map<string, string>();

const perGame = (total: number | undefined, games: number) => (games > 0 ? ((total ?? 0) / games).toFixed(1) : "0.0");

function TeamHeading({ team, leagueId, leagueSlug, right }: { team: string; leagueId: string; leagueSlug?: string; right?: ReactNode }) {
  const href = teamPath(team, leagueSlug);
  const name = <span className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{clubDisplayName(team)}</span>;
  return (
    <div className="flex items-center gap-2.5">
      <TeamLogo teamName={team} leagueId={leagueId} size="sm" />
      <div className="min-w-0 flex-1">{href ? <Link href={href}>{name}</Link> : name}</div>
      {right}
    </div>
  );
}

/** Last five results, newest first: a filled chip in the team's colour for a win. */
function FormRow({ form, color }: { form: FormResult[]; color: string }) {
  // The colour is the page-readable team colour, so it can be light on the dark theme.
  const ink = relativeLuminance(color) > 0.35 ? "#0b0d10" : "#ffffff";
  if (!form.length) return <span className="text-[13px] text-[color:var(--ch-text-2)]">No results yet</span>;
  return (
    <div className="flex gap-1.5">
      {form.map((r, i) => (
        <span
          key={`${r.teamScore}-${r.opponentScore}-${i}`}
          title={`${r.won ? "Won" : "Lost"} ${r.teamScore} to ${r.opponentScore}`}
          className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold ${r.won ? "" : "text-[color:var(--ch-text-2)] ring-1 ring-inset ring-[color:var(--ch-border-strong)]"}`}
          style={r.won ? { background: color, color: ink } : undefined}
        >
          {r.won ? "W" : "L"}
        </span>
      ))}
    </div>
  );
}

export default function AppPreGame({
  gameKey, game, leagueSlug, competitionName,
}: {
  gameKey: string;
  game: PreviewGame;
  leagueSlug?: string;
  competitionName?: string | null;
}) {
  const [, navigate] = useLocation();
  const p = useGamePreview(game, { leaderCount: 6 });
  const { colors } = p;
  const ticketUrl = useGameTicketUrl(game.hometeam, game.league_id);
  const [tab, setTab] = useState(() => lastTab.get(gameKey) ?? "preview");
  const [quick, setQuick] = useState<QuickViewPlayer | null>(null);
  const [quickSlug, setQuickSlug] = useState<string | null>(null);

  // The banner names the competition, and the league storylines link to it; a fixture doesn't always carry either.
  const { data: lookedUp } = useQuery({
    queryKey: ["competition-name-slug", game.league_id],
    queryFn: async () => {
      const { data } = await supabase.from("competitions").select("name, slug").eq("league_id", game.league_id).limit(1);
      return (data?.[0] as { name?: string | null; slug?: string | null } | undefined) ?? null;
    },
    enabled: (!leagueSlug || (!competitionName && !game.competitionname)) && !!game.league_id,
    staleTime: 30 * 60_000,
  });
  const compName = competitionName || game.competitionname || lookedUp?.name || null;
  const competitionSlug = leagueSlug || lookedUp?.slug || undefined;

  const teamOf = (side: Side) => (side === "home" ? game.hometeam : game.awayteam);
  const openPlayer = (side: Side, name: string, playerId: string | null, slug?: string | null) => {
    setQuickSlug(slug ?? null);
    setQuick({ playerId, name, team: teamOf(side), side, line: null });
  };
  const profileHref = quick && (quickSlug || quick.playerId)
    ? playerPath({ slug: quickSlug, full_name: quick.name, id: quick.playerId })
    : null;
  // Let the sheet slide away before the page changes under it.
  const openProfile = profileHref ? () => { setQuick(null); window.setTimeout(() => navigate(profileHref), 260); } : null;

  const sides: Array<{ side: Side; team: string; color: string; summary: typeof p.summaries.home; leaders: Leader[] }> = [
    { side: "home", team: game.hometeam, color: colors.home, summary: p.summaries.home, leaders: p.leaders.home as Leader[] },
    { side: "away", team: game.awayteam, color: colors.away, summary: p.summaries.away, leaders: p.leaders.away as Leader[] },
  ];
  // A storyline opens what it is about: the player, the team, or the league for one about both sides.
  const storyHref = (s: Storyline): string | null => {
    if (s.player) {
      const ids = s.player.playerIds;
      const slug = ids.map((id) => p.storySlugs?.get(id)).find(Boolean) ?? null;
      return playerPath({ slug, full_name: s.player.name, id: ids[0] });
    }
    if (s.side !== "both") return teamPath(teamOf(s.side), competitionSlug);
    return competitionSlug ? `/competition/${encodeURIComponent(competitionSlug)}${LEAGUE_SECTION[s.kind] ?? ""}` : null;
  };
  const contextNote = p.context?.rows.length ? p.contextLabel : null;
  const empty = (text: string) => <p className="pb-4 text-[14px] leading-relaxed text-[color:var(--ch-text-2)]">{text}</p>;

  const previewTab = (
    <div className="space-y-10">
      {ticketUrl && (
        <a
          href={ticketUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="-mb-4 flex h-11 pad:mx-auto pad:max-w-[420px] items-center justify-center gap-2 rounded-full bg-orange-500 text-[15px] font-semibold text-white"
          data-testid="pregame-tickets"
        >
          <Ticket className="h-[18px] w-[18px]" aria-hidden="true" />
          Get tickets
        </a>
      )}
      <AppStorylines
        storylines={p.storylines}
        loading={p.storylinesLoading}
        colors={colors}
        teams={{ home: game.hometeam, away: game.awayteam }}
        leagueId={game.league_id}
        note={p.isCup ? null : p.storylineNote}
        hrefFor={storyHref}
      />

      <GameSection title="Form">
        {p.contextLoading ? (
          <SwishLoader label="Loading form" className="min-h-[140px]" />
        ) : (
          <div className="pad:grid pad:grid-cols-2 pad:gap-x-10">
            {sides.map(({ side, team, color, summary }) => {
              const record = summary.wins + summary.losses > 0 ? `${summary.wins}–${summary.losses}` : null;
              return (
                <div key={side} className="border-b border-[color:var(--ch-border)] py-3.5 first:pt-0 last:border-b-0 pad:border-b-0 pad:pt-0">
                  <TeamHeading
                    team={team}
                    leagueId={game.league_id}
                    leagueSlug={leagueSlug}
                    right={record ? (
                      <div className="text-right leading-tight">
                        <div className="ch-num text-[17px] font-semibold text-[color:var(--ch-text)]">{record}</div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">Won–lost</div>
                      </div>
                    ) : null}
                  />
                  <div className="mt-3 pl-[42px]">
                    <FormRow form={summary.form} color={color} />
                  </div>
                </div>
              );
            })}
            <p className="mt-3 text-[12px] text-[color:var(--ch-text-2)] pad:col-span-2 pad:mt-1">
              {p.summaries.home.form.length || p.summaries.away.form.length
                ? `Last five, newest first${contextNote ? ` · ${contextNote}` : ""}`
                : "No previous results for these teams yet."}
            </p>
          </div>
        )}
      </GameSection>
    </div>
  );

  const playersTab = (
    <div className="space-y-10 pad:grid pad:grid-cols-2 pad:gap-x-10 pad:gap-y-8 pad:space-y-0">
      {sides.map(({ side, team, leaders }) => (
        <section key={side} className="min-w-0">
          <TeamHeading team={team} leagueId={game.league_id} leagueSlug={leagueSlug} />
          {p.contextLoading ? (
            <SwishLoader label="Loading players" className="min-h-[160px]" />
          ) : leaders.length ? (
            <table className="mt-2 w-full text-[14px]">
              <thead>
                <tr className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-text-2)]">
                  <th className="py-2 text-left font-semibold">Player</th>
                  <th className="w-11 py-2 text-right font-semibold">GP</th>
                  <th className="w-12 py-2 text-right font-semibold">Pts</th>
                  <th className="w-12 py-2 text-right font-semibold">Reb</th>
                  <th className="w-12 py-2 text-right font-semibold">Ast</th>
                </tr>
              </thead>
              <tbody>
                {leaders.map((l) => (
                  <tr key={l.name} className="border-t border-[color:var(--ch-border)]">
                    <td className="py-3 pr-2">
                      <button
                        type="button"
                        onClick={() => openPlayer(side, l.name, l.playerId, l.slug)}
                        className="text-left text-[15px] font-semibold leading-snug text-[color:var(--ch-text)] active:opacity-60"
                      >
                        {l.name}
                      </button>
                    </td>
                    <td className="ch-num py-3 text-right text-[color:var(--ch-text-2)]">{l.games}</td>
                    <td className="ch-num py-3 text-right font-semibold text-[color:var(--ch-text)]">{perGame(l.points, l.games)}</td>
                    <td className="ch-num py-3 text-right text-[color:var(--ch-text)]">{perGame(l.rebounds, l.games)}</td>
                    <td className="ch-num py-3 text-right text-[color:var(--ch-text)]">{perGame(l.assists, l.games)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            empty("No player numbers for this side yet.")
          )}
        </section>
      ))}
      {contextNote && <p className="pad:col-span-2 text-[12px] text-[color:var(--ch-text-2)]">Per game, top scorers first · {contextNote}</p>}
    </div>
  );

  const { meetings, homeWins, awayWins } = p.headToHead;
  const matchupTab = (
    <div className="space-y-10">
      <GameSection title="Season snapshot">
        {p.contextLoading ? (
          <SwishLoader label="Loading season snapshot" className="min-h-[180px]" />
        ) : p.snapshotRows.length ? (
          <>
            <div className="mb-4 flex items-center justify-between">
              <TeamLogo teamName={game.hometeam} leagueId={game.league_id} size="sm" />
              {contextNote && <span className="text-[12px] font-medium text-[color:var(--ch-text-2)]">{contextNote}</span>}
              <TeamLogo teamName={game.awayteam} leagueId={game.league_id} size="sm" />
            </div>
            <div className="space-y-4">
              {p.snapshotRows.map((row) => (
                <StatCompareRow
                  key={row.label}
                  label={row.label}
                  home={row.a}
                  away={row.b}
                  homeDisplay={`${row.a.toFixed(row.decimals)}${row.suffix || ""}`}
                  awayDisplay={`${row.b.toFixed(row.decimals)}${row.suffix || ""}`}
                  lowerIsBetter={row.lowerIsBetter}
                  colors={colors}
                />
              ))}
            </div>
          </>
        ) : (
          empty("No season numbers for both teams yet.")
        )}
      </GameSection>

      {!p.contextLoading && (
        <GameSection title="Head-to-head">
          {meetings.length ? (
            <>
              <p className="text-[14px] leading-relaxed text-[color:var(--ch-text-2)]">
                {homeWins === awayWins
                  ? `Level at ${homeWins} each`
                  : `${clubDisplayName(homeWins > awayWins ? game.hometeam : game.awayteam)} lead ${Math.max(homeWins, awayWins)}–${Math.min(homeWins, awayWins)}`}
                {contextNote ? ` · ${contextNote.toLowerCase()}` : ""}
              </p>
              <div className="mt-2">
                {meetings.slice(0, 5).map((m) => (
                  <div key={m.gameKey} className="flex items-center justify-between gap-3 border-b border-[color:var(--ch-border)] py-3 last:border-b-0">
                    <TeamLogo teamName={game.hometeam} leagueId={game.league_id} size="xs" />
                    <span className="ch-score text-[22px] leading-none tabular-nums text-[color:var(--ch-text)]">
                      <span style={{ opacity: m.homeWon ? 1 : 0.55 }}>{m.homeScore}</span>
                      <span className="mx-2 text-[color:var(--ch-text-2)]">–</span>
                      <span style={{ opacity: m.homeWon ? 0.55 : 1 }}>{m.awayScore}</span>
                    </span>
                    <TeamLogo teamName={game.awayteam} leagueId={game.league_id} size="xs" />
                  </div>
                ))}
              </div>
            </>
          ) : (
            empty("These two haven't met yet.")
          )}
        </GameSection>
      )}
    </div>
  );

  const tabs: AppGameTab[] = [
    { id: "preview", label: "Preview", content: previewTab },
    { id: "players", label: "Players", content: playersTab },
    { id: "matchup", label: "Matchup", content: matchupTab },
  ];
  const shownTab = tabs.some((t) => t.id === tab) ? tab : "preview";

  return (
    <AppGameView
      gameKey={gameKey}
      leagueId={game.league_id}
      leagueSlug={leagueSlug}
      competitionName={compName}
      homeTeam={game.hometeam}
      awayTeam={game.awayteam}
      homeScore={null}
      awayScore={null}
      state="upcoming"
      date={game.matchtime}
      colors={colors}
      tabs={tabs}
      tab={shownTab}
      onTab={(t) => { lastTab.set(gameKey, t); setTab(t); }}
    >
      <PlayerQuickView
        player={quick}
        game={{ homeTeam: game.hometeam, awayTeam: game.awayteam, homeScore: null, awayScore: null, isLive: false, upcoming: true, date: game.matchtime, leagueId: game.league_id }}
        fills={{ home: colors.homeFill, away: colors.awayFill }}
        onClose={() => setQuick(null)}
        onOpenProfile={openProfile}
      />
    </AppGameView>
  );
}
