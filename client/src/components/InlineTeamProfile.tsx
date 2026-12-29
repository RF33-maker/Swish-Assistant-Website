import { StatScope } from "@/components/StatScope";
import { isSeasonRate, seasonRate } from "@shared/seasonRates";
import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { TeamLogo } from "@/components/TeamLogo";
import { normalizeTeamName } from "@/lib/teamUtils";
import { ArrowLeft, Loader2, LayoutDashboard, BarChart3, Crosshair, Users, Timer } from "lucide-react";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { Link, useLocation } from "wouter";
import ShotChart, { type ShotData } from "@/components/ShotChart";
import { useReadableTeamColor } from "@/hooks/useReadableColor";
import { namesMatch } from "@/lib/fuzzyMatch";
import {
  buildUnambiguousFullNameAliases,
  expandUnambiguousPlayerName,
  getImportedPlayerName,
  resolvePlayerDisplayName,
} from "@/lib/playerName";
import { buildTeamSeasonOptions, type TeamSeasonCompetition } from "@/lib/teamSeasons";
import { AccoladeBadges } from "@/components/AccoladeBadges";
import { computeClubAccolades, computeTeamAccolades, topAccolades } from "@/lib/accolades";
import { useTeamCompetitions } from "@/hooks/useTeamCompetitions";
import { fetchTeamRecordMaxes, type RecordMaxes } from "@/lib/recordMaxes";
import { TeamLineupsPanel } from "@/components/TeamLineupsPanel";
import { TeamClutchPanel } from "@/components/TeamClutchPanel";
import { usePlusAccess } from "@/lib/plus";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PlayerHeadshot } from "@/components/PlayerHeadshot";
import { FlatStat, StatBar } from "@/components/FlatStat";
import { parseMinutesPlayed, playedInGame } from "@/lib/gamesPlayed";
import { SwishLoader } from "@/components/ui/swish-loader";

interface InlineTeamProfileProps {
  teamName: string;
  brandColor: string;
  leagueSlug: string;
  leagueId: string;
  childLeagueIds?: string[];
  seasonCompetitions?: TeamSeasonCompetition[];
  onBack: () => void;
  onPlayerClick?: (slug: string) => void;
}

function getTeamRosterPlayerName(stat: any): string {
  if (stat._resolvedPlayerName) return stat._resolvedPlayerName;
  const canonicalName = stat.players?.full_name || null;
  const canonicalLeagueId = stat.players?.league_id || null;
  const importedName = getImportedPlayerName(stat);
  const canUseCanonical =
    !!canonicalName &&
    (canonicalLeagueId === stat.league_id || (!!importedName && namesMatch(importedName, canonicalName)));

  return resolvePlayerDisplayName(stat, canUseCanonical ? canonicalName : null);
}

const PLAYER_STAT_COLUMNS: Record<string, { key: string; label: string }[]> = {
  Traditional: [
    { key: "spoints", label: "PTS" },
    { key: "sminutes", label: "MIN" },
    { key: "sfieldgoalsmade", label: "FGM" },
    { key: "sfieldgoalsattempted", label: "FGA" },
    { key: "sfieldgoalspercentage", label: "FG%" },
    { key: "sthreepointersmade", label: "3PM" },
    { key: "sthreepointersattempted", label: "3PA" },
    { key: "sthreepointerspercentage", label: "3P%" },
    { key: "sfreethrowsmade", label: "FTM" },
    { key: "sfreethrowsattempted", label: "FTA" },
    { key: "sfreethrowspercentage", label: "FT%" },
    { key: "sreboundstotal", label: "REB" },
    { key: "sassists", label: "AST" },
    { key: "sturnovers", label: "TO" },
    { key: "ssteals", label: "STL" },
    { key: "sblocks", label: "BLK" },
    { key: "sfoulspersonal", label: "PF" },
  ],
  Advanced: [
    { key: "efg_percent", label: "EFG%" },
    { key: "ts_percent", label: "TS%" },
    { key: "usage_percent", label: "USG%" },
    { key: "ast_percent", label: "AST%" },
    { key: "ast_to_ratio", label: "AST/TO" },
    { key: "oreb_percent", label: "OREB%" },
    { key: "dreb_percent", label: "DREB%" },
    { key: "reb_percent", label: "REB%" },
    { key: "tov_percent", label: "TOV%" },
    { key: "off_rating", label: "OFFRTG" },
    { key: "def_rating", label: "DEFRTG" },
    { key: "net_rating", label: "NETRTG" },
  ],
  Scoring: [
    { key: "pts_percent_2pt", label: "%PTS 2PT" },
    { key: "pts_percent_3pt", label: "%PTS 3PT" },
    { key: "pts_percent_ft", label: "%PTS FT" },
    { key: "pts_percent_pitp", label: "%PTS PITP" },
    { key: "pts_percent_fastbreak", label: "%PTS FBPS" },
  ],
};

const RATE_STATS = [
  'efg_percent', 'ts_percent', 'three_point_rate',
  'ast_percent', 'ast_to_ratio', 'oreb_percent', 'dreb_percent', 'reb_percent',
  'tov_percent', 'usage_percent', 'pie', 'off_rating', 'def_rating', 'net_rating',
  'pts_percent_2pt', 'pts_percent_3pt', 'pts_percent_ft',
  'pts_percent_midrange', 'pts_percent_pitp', 'pts_percent_fastbreak',
  'pts_percent_second_chance', 'pts_percent_off_turnovers',
  'sfieldgoalspercentage', 'sthreepointerspercentage', 'sfreethrowspercentage'
];

const EMPTY_RECORD_MAXES: RecordMaxes = { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tpm: 0 };

const applyPlayerMode = (
  statKey: string, value: number, gamesPlayed: number, totalMinutes: number,
  playerMode: 'Total' | 'Per Game' | 'Per 40'
): number => {
  if (RATE_STATS.includes(statKey)) return value;
  if (statKey === 'sminutes') {
    if (playerMode === 'Total') return value;
    return gamesPlayed > 0 ? value / gamesPlayed : 0;
  }
  if (playerMode === 'Total') return value;
  if (playerMode === 'Per Game') return gamesPlayed > 0 ? value / gamesPlayed : 0;
  if (playerMode === 'Per 40') return totalMinutes > 0 ? (value / totalMinutes) * 40 : 0;
  return value;
};

export function InlineTeamProfile({ teamName, brandColor, leagueSlug, leagueId, childLeagueIds, seasonCompetitions, onBack, onPlayerClick }: InlineTeamProfileProps) {
  const [, navigate] = useLocation();
  // The team's own colour leads (hero, accents), with the league's as the
  // fallback, as on player profiles.
  const { colors: teamColors, primaryColor: teamPrimary } = useTeamBranding({
    teamName,
    leagueId,
    enabled: !!teamName && !!leagueId,
  });
  const readableBrand = useReadableTeamColor(teamColors?.primary || brandColor);
  const [activeTab, setActiveTab] = useState<'overview' | 'playerStats' | 'shotChart' | 'lineups' | 'clutch'>('overview');
  const plus = usePlusAccess();
  const [playerStatsCategory, setPlayerStatsCategory] = useState<'Traditional' | 'Advanced' | 'Scoring'>('Traditional');
  const [playerStatsView, setPlayerStatsView] = useState<'Total' | 'Per Game' | 'Per 40'>('Per Game');
  // Advanced and scoring figures are rates for the season, so Per Game / Total / Per 40 doesn't apply to them.
  const playerRatesOnly = playerStatsCategory === 'Advanced' || playerStatsCategory === 'Scoring';
  const playerStatsMode = playerRatesOnly ? 'Total' : playerStatsView;
  const [statsSortColumn, setStatsSortColumn] = useState<string>('PTS');
  const [statsSortDirection, setStatsSortDirection] = useState<'asc' | 'desc'>('desc');
  const [shotChartRange, setShotChartRange] = useState<string>("season");
  const [selectedSeason, setSelectedSeason] = useState("");

  const normalizedTeamName = useMemo(() => normalizeTeamName(decodeURIComponent(teamName)), [teamName]);

  const allLeagueIds = childLeagueIds && childLeagueIds.length > 0 ? childLeagueIds : [leagueId];
  const seasonOptions = useMemo(
    () => buildTeamSeasonOptions(
      seasonCompetitions && seasonCompetitions.length > 0
        ? seasonCompetitions
        : allLeagueIds.map(id => ({ league_id: id, name: leagueSlug })),
    ),
    [seasonCompetitions, allLeagueIds.join(","), leagueSlug],
  );
  const activeSeason = seasonOptions.find(option => option.key === selectedSeason) || seasonOptions[0];
  const effectiveLeagueIds = activeSeason?.leagueIds || allLeagueIds;
  // Competition whose lineups the "Lineups" tab reads: the one being viewed, if it is in the chosen season.
  const lineupsSlug = useMemo(() => {
    const inSeason = (seasonCompetitions || []).filter(c => c.slug && effectiveLeagueIds.includes(c.league_id));
    return (inSeason.find(c => c.slug === leagueSlug) ?? inSeason[0])?.slug || leagueSlug || "";
  }, [seasonCompetitions, effectiveLeagueIds.join(","), leagueSlug]);
  const brandRgb = useMemo(() => {
    const m = /^#?([0-9a-f]{6})$/i.exec((brandColor || "").trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }, [brandColor]);

  const [teamRecordMaxes, setTeamRecordMaxes] = useState<RecordMaxes>(EMPTY_RECORD_MAXES);
  useEffect(() => {
    let cancelled = false;
    if (effectiveLeagueIds.length === 0) {
      setTeamRecordMaxes(EMPTY_RECORD_MAXES);
      return;
    }
    fetchTeamRecordMaxes(effectiveLeagueIds).then(m => { if (!cancelled) setTeamRecordMaxes(m); });
    return () => { cancelled = true; };
  }, [effectiveLeagueIds.join(",")]);

  const { data: teamData, isLoading } = useQuery({
    queryKey: ['inline-team-profile', normalizedTeamName, activeSeason?.key, effectiveLeagueIds.join(',')],
    queryFn: async () => {
      const { data: identityGames } = await supabase
        .from("game_schedule")
        .select("hometeam, awayteam, home_team_id, away_team_id")
        .in("league_id", effectiveLeagueIds);
      const identityGame = (identityGames || []).find((game: any) => {
        const homeMatches = normalizeTeamName(game.hometeam || "") === normalizedTeamName;
        const awayMatches = normalizeTeamName(game.awayteam || "") === normalizedTeamName;
        return (homeMatches && game.home_team_id) || (awayMatches && game.away_team_id);
      });
      let resolvedTeamId = identityGame
        ? normalizeTeamName(identityGame.hometeam || "") === normalizedTeamName
          ? identityGame.home_team_id
          : identityGame.away_team_id
        : null;
      // Schedule rows can still point at the team's id from an earlier season
      // (fixtures are created before a game is played); only trust the id if it
      // is a team in the season being viewed, else the profile reads as empty
      // and falls back to last season's squad.
      if (resolvedTeamId) {
        const { data: seasonTeam } = await supabase
          .from("teams")
          .select("team_id")
          .eq("team_id", resolvedTeamId)
          .in("league_id", effectiveLeagueIds)
          .limit(1);
        if (!seasonTeam || seasonTeam.length === 0) resolvedTeamId = null;
      }
      if (!resolvedTeamId) {
        const { data: linkedStats } = await supabase
          .from("player_stats")
          .select("team_id, team_name")
          .in("league_id", effectiveLeagueIds)
          .not("team_id", "is", null)
          .ilike("team_name", `%${normalizedTeamName}%`);
        resolvedTeamId = (linkedStats || []).find((stat: any) =>
          normalizeTeamName(stat.team_name || "") === normalizedTeamName
        )?.team_id || null;
      }
      if (!resolvedTeamId) {
        const { data: teamsRows } = await supabase
          .from("teams")
          .select("team_id, name")
          .in("league_id", effectiveLeagueIds);
        resolvedTeamId = (teamsRows || []).find((team: any) =>
          normalizeTeamName(team.name || "") === normalizedTeamName
        )?.team_id || null;
      }

      let statsQuery = supabase
        .from("player_stats")
        .select("*, players:player_id(slug, full_name, league_id)");
      if (resolvedTeamId && effectiveLeagueIds.length === 1) {
        statsQuery = statsQuery.eq("team_id", resolvedTeamId).in("league_id", effectiveLeagueIds);
      } else {
        statsQuery = statsQuery
          .in("league_id", effectiveLeagueIds)
          .ilike("team_name", `%${normalizedTeamName}%`);
      }
      const { data: allTeamStats, error } = await statsQuery;

      if (error) throw error;

      const rawStats = resolvedTeamId && effectiveLeagueIds.length === 1
        ? (allTeamStats || [])
        : (allTeamStats || []).filter((stat: any) =>
            normalizeTeamName(stat.team_name || stat.team || '') === normalizedTeamName
          );

      const { data: rosterNameRows } = await supabase
        .from("players")
        .select("full_name, team_name")
        .ilike("team_name", `%${normalizedTeamName}%`);
      const rosterNameAliases = buildUnambiguousFullNameAliases(
        (rosterNameRows || [])
          .filter((player: any) => normalizeTeamName(player.team_name || '') === normalizedTeamName)
          .map((player: any) => player.full_name),
      );
      const allStats = rawStats.map((stat: any) => {
        const baseName = getTeamRosterPlayerName(stat);
        return { ...stat, _resolvedPlayerName: expandUnambiguousPlayerName(baseName, rosterNameAliases) };
      });

      // Pre-season fallback: if no player_stats exist yet, pull roster from the players table
      if (allStats.length === 0) {
        // Step 1: resolve team_id from the teams table
        let rosterTeamId: string | null = resolvedTeamId;
        if (!rosterTeamId) {
          const { data: teamsRows } = await supabase
            .from("teams")
            .select("team_id, name")
            .in("league_id", effectiveLeagueIds);
          const match = (teamsRows || []).find(
            (t: any) => normalizeTeamName(t.name || '') === normalizedTeamName
          );
          rosterTeamId = match?.team_id ?? null;
        }

        // Step 2: query players by team_id (direct), or fall back to league+team_name match
        let preSeasonPlayers: any[] = [];
        if (rosterTeamId && effectiveLeagueIds.length === 1) {
          const { data: playersById } = await supabase
            .from("players")
            .select("id, full_name, slug, photo_path_bg_removed, position, team_id")
            .eq("team_id", rosterTeamId);
          preSeasonPlayers = playersById || [];
        } else {
          const { data: playersByName } = await supabase
            .from("players")
            .select("id, full_name, slug, photo_path_bg_removed, position, team_name")
            .in("league_id", effectiveLeagueIds)
            .ilike("team_name", `%${normalizedTeamName}%`);
          preSeasonPlayers = (playersByName || []).filter(
            (p: any) => normalizeTeamName(p.team_name || '') === normalizedTeamName
          );
        }

        const preSeasonRoster = preSeasonPlayers.map((p: any) => ({
          id: p.id,
          name: p.full_name || 'Unknown',
          slug: p.slug || null,
          position: p.position || '',
          photoPath: p.photo_path_bg_removed || null,
        }));

        return {
          name: decodeURIComponent(teamName),
          roster: [],
          preSeasonRoster,
          games: [],
          totalGames: 0,
          avgTeamPoints: 0,
          wins: 0,
          losses: 0,
          totals: {},
          perGame: {},
          allStats: [],
        };
      }

      const gamesByGameKey = allStats.reduce((acc: Record<string, any>, stat: any) => {
        if (!acc[stat.game_key]) {
          acc[stat.game_key] = {
            game_key: stat.game_key,
            created_at: stat.created_at,
            home_team: stat.home_team,
            away_team: stat.away_team,
            playerStats: []
          };
        }
        acc[stat.game_key].playerStats.push(stat);
        return acc;
      }, {});

      const playerIds = Array.from(new Set(allStats.map((s: any) => s.player_id).filter(Boolean)));
      const gameKeys = Object.keys(gamesByGameKey);

      const [{ data: teamStatsRows }, { data: allGamesStats }] = await Promise.all([
        supabase.from("team_stats").select("*").in("game_key", gameKeys),
        supabase.from("player_stats").select("spoints, player_id, game_key").in("game_key", gameKeys),
      ]);

      if (teamStatsRows) {
        const statsByGame: Record<string, any[]> = {};
        teamStatsRows.forEach((stat: any) => {
          if (!statsByGame[stat.game_key]) statsByGame[stat.game_key] = [];
          statsByGame[stat.game_key].push(stat);
        });
        Object.keys(statsByGame).forEach((gameKey: string) => {
          const teamsInGame = statsByGame[gameKey];
          const ourTeam = teamsInGame.find((t: any) => normalizeTeamName(t.name) === normalizedTeamName);
          const opponent = teamsInGame.find((t: any) => normalizeTeamName(t.name) !== normalizedTeamName);
          if (gamesByGameKey[gameKey] && opponent) {
            gamesByGameKey[gameKey].opponent_name = opponent.name;
            gamesByGameKey[gameKey].is_home_game = ourTeam?.side === "1";
          }
        });
      }

      const opponentStatsByGame = (allGamesStats || []).reduce((acc: Record<string, any[]>, stat: any) => {
        if (!playerIds.includes(stat.player_id)) {
          if (!acc[stat.game_key]) acc[stat.game_key] = [];
          acc[stat.game_key].push(stat);
        }
        return acc;
      }, {});

      let wins = 0, losses = 0;
      const games = Object.values(gamesByGameKey).map((gameData: any) => {
        const ourScore = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.spoints || 0), 0);
        const ourReb = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.sreboundstotal || 0), 0);
        const ourAst = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.sassists || 0), 0);
        const ourStl = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.ssteals || 0), 0);
        const ourBlk = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.sblocks || 0), 0);
        const ourTpm = gameData.playerStats.reduce((sum: number, stat: any) => sum + (stat.sthreepointersmade || 0), 0);
        const opponent = gameData.opponent_name || 'Unknown';
        const isHome = gameData.is_home_game || false;
        const opponentStats = opponentStatsByGame[gameData.game_key] || [];
        const opponentScore = opponentStats.reduce((sum: number, stat: any) => sum + (stat.spoints || 0), 0);
        const isWin = ourScore > opponentScore;
        if (isWin) wins++; else losses++;
        return {
          totalPoints: ourScore, reb: ourReb, ast: ourAst, stl: ourStl, blk: ourBlk, tpm: ourTpm,
          date: gameData.created_at, opponent, opponentScore, isWin, isHome, game_key: gameData.game_key,
        };
      }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      const playerStatsMap = new Map<string, any>();
      allStats.forEach((stat: any) => {
        const playerId = stat.player_id || stat.id;
        if (!playerId) return;
        const playerName = getTeamRosterPlayerName(stat);
        const playerSlug = stat.players?.slug || null;
        if (!playerStatsMap.has(playerId)) {
          playerStatsMap.set(playerId, {
            id: playerId, name: playerName, slug: playerSlug,
            position: stat.position || '', games: 0, totalMinutes: 0, rawStats: [],
            totalPoints: 0, totalRebounds: 0, totalAssists: 0, totalSteals: 0, totalBlocks: 0, totalTurnovers: 0
          });
        }
        const p = playerStatsMap.get(playerId)!;
        if (playedInGame(stat)) {
          p.games += 1;
          p.totalMinutes += parseMinutesPlayed(stat);
          p.rawStats.push(stat);
          p.totalPoints += stat.spoints || 0;
          p.totalRebounds += stat.sreboundstotal || 0;
          p.totalAssists += stat.sassists || 0;
          p.totalSteals += stat.ssteals || 0;
          p.totalBlocks += stat.sblocks || 0;
          p.totalTurnovers += stat.sturnovers || 0;
        }
        if (playerName.length > p.name.length) p.name = playerName;
      });

      // Second pass: merge same-named players who have different player_id rows in the DB
      const normName = (n: string) => n.toLowerCase().trim().replace(/\s+/g, ' ');
      const mergedByName = new Map<string, any>();
      for (const p of playerStatsMap.values()) {
        const key = normName(p.name);
        if (mergedByName.has(key)) {
          const existing = mergedByName.get(key)!;
          existing.games += p.games;
          existing.totalMinutes += p.totalMinutes;
          existing.rawStats = existing.rawStats.concat(p.rawStats);
          existing.totalPoints += p.totalPoints;
          existing.totalRebounds += p.totalRebounds;
          existing.totalAssists += p.totalAssists;
          existing.totalSteals += p.totalSteals;
          existing.totalBlocks += p.totalBlocks;
          existing.totalTurnovers += p.totalTurnovers;
          if (p.name.length > existing.name.length) existing.name = p.name;
          if (!existing.slug && p.slug) existing.slug = p.slug;
        } else {
          mergedByName.set(key, { ...p, rawStats: [...p.rawStats] });
        }
      }

      const roster = Array.from(mergedByName.values())
        .filter(p => p.games > 0)
        .sort((a, b) => (b.totalPoints / b.games) - (a.totalPoints / a.games));

      const totalGames = games.length;
      const avgTeamPoints = totalGames > 0
        ? Math.round((games.reduce((s, g) => s + g.totalPoints, 0) / totalGames) * 10) / 10
        : 0;

      const statFields = [
        'spoints', 'sfieldgoalsmade', 'sfieldgoalsattempted',
        'sthreepointersmade', 'sthreepointersattempted',
        'sfreethrowsmade', 'sfreethrowsattempted',
        'sreboundsoffensive', 'sreboundsdefensive', 'sreboundstotal',
        'sassists', 'sturnovers', 'ssteals', 'sblocks', 'sfoulspersonal'
      ];
      const totals: Record<string, number> = {};
      statFields.forEach(f => { totals[f] = 0; });
      allStats.forEach((stat: any) => { statFields.forEach(f => { totals[f] += (stat[f] || 0); }); });
      const perGame = Object.fromEntries(statFields.map(f => [f, totalGames > 0 ? totals[f] / totalGames : 0]));

      return {
        name: decodeURIComponent(teamName),
        roster,
        games,
        totalGames,
        avgTeamPoints,
        wins,
        losses,
        totals,
        perGame,
        allStats,
      };
    },
    enabled: !!normalizedTeamName && !!leagueId,
  });

  const activePlayerStatColumns = useMemo(() =>
    PLAYER_STAT_COLUMNS[playerStatsCategory] || PLAYER_STAT_COLUMNS['Traditional'],
    [playerStatsCategory]
  );

  const sortedRoster = useMemo(() => {
    if (!teamData?.roster) return [];
    return [...teamData.roster].sort((a: any, b: any) => {
      let valueA: number, valueB: number;
      if (statsSortColumn === 'GP') {
        valueA = a.games || 0; valueB = b.games || 0;
      } else {
        const column = activePlayerStatColumns.find((col: any) => col.label === statsSortColumn);
        if (column) {
          const isRateStat = RATE_STATS.includes(column.key);
          const aggA = a.rawStats.reduce((acc: number, stat: any) => {
            const v = stat[column.key];
            return acc + (typeof v === 'number' ? v : (typeof v === 'string' && !isNaN(parseFloat(v)) ? parseFloat(v) : 0));
          }, 0);
          const aggB = b.rawStats.reduce((acc: number, stat: any) => {
            const v = stat[column.key];
            return acc + (typeof v === 'number' ? v : (typeof v === 'string' && !isNaN(parseFloat(v)) ? parseFloat(v) : 0));
          }, 0);
          const baseA = isSeasonRate(column.key) ? seasonRate(column.key, a.rawStats) ?? 0 : isRateStat && a.rawStats.length > 0 ? aggA / a.rawStats.length : aggA;
          const baseB = isSeasonRate(column.key) ? seasonRate(column.key, b.rawStats) ?? 0 : isRateStat && b.rawStats.length > 0 ? aggB / b.rawStats.length : aggB;
          valueA = applyPlayerMode(column.key, baseA, a.games, a.totalMinutes || 0, playerStatsMode);
          valueB = applyPlayerMode(column.key, baseB, b.games, b.totalMinutes || 0, playerStatsMode);
        } else { valueA = 0; valueB = 0; }
      }
      return statsSortDirection === 'desc' ? valueB - valueA : valueA - valueB;
    });
  }, [teamData?.roster, statsSortColumn, statsSortDirection, playerStatsMode, activePlayerStatColumns]);

  const selectedGames = useMemo(() => {
    if (!teamData?.games) return [];
    const sorted = teamData.games.filter((g: any) => g.game_key);
    if (shotChartRange === "last5") return sorted.slice(0, 5);
    if (shotChartRange === "last10") return sorted.slice(0, 10);
    if (shotChartRange.startsWith("game:")) {
      const gk = shotChartRange.replace("game:", "");
      return sorted.filter((g: any) => g.game_key === gk);
    }
    return sorted;
  }, [teamData?.games, shotChartRange]);

  const gameKeys = useMemo(() => selectedGames.map((g: any) => g.game_key).filter(Boolean) as string[], [selectedGames]);
  const teamNoByGameKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of selectedGames) { if (g.game_key) map.set(g.game_key, g.isHome ? 1 : 2); }
    return map;
  }, [selectedGames]);

  const { data: shotEvents, isLoading: shotsLoading } = useQuery({
    queryKey: ['inline-team-shot-chart', normalizedTeamName, leagueId, gameKeys],
    queryFn: async () => {
      if (gameKeys.length === 0) return [];
      const { data, error } = await supabase
        .from('shot_chart')
        .select('id, x, y, success, player_name, player_id, period, team_no, shot_type, sub_type, game_key')
        .in('game_key', gameKeys);
      if (error) return [];
      return ((data || []) as ShotData[]).filter(e => {
        if (!e.game_key || e.team_no == null) return false;
        const expectedTeamNo = teamNoByGameKey.get(e.game_key);
        return expectedTeamNo != null && e.team_no === expectedTeamNo;
      });
    },
    enabled: gameKeys.length > 0 && activeTab === 'shotChart',
  });

  // Club-wide (every competition the club has played in), matching the full
  // team profile — falls back to this competition's games when unmatched.
  const { data: clubCompetitions = [] } = useTeamCompetitions(normalizedTeamName, leagueSlug);
  const teamAccolades = useMemo(() => {
    if (clubCompetitions.length > 0) return computeClubAccolades(clubCompetitions);
    return teamData?.games ? computeTeamAccolades(teamData.games, teamRecordMaxes, activeSeason?.label) : [];
  }, [clubCompetitions, teamData?.games, teamRecordMaxes, activeSeason?.label]);

  const cTd = "px-2 py-1.5 text-center text-xs whitespace-nowrap";
  const isPreSeason = !!(teamData?.preSeasonRoster && teamData.preSeasonRoster.length > 0 && teamData.roster.length === 0);

  if (isLoading) {
    return (
      <SwishLoader size="lg" label="Loading team" className="min-h-[50vh]" />
    );
  }

  if (!teamData) {
    return (
      <div className="text-center py-12">
        <p className="text-[color:var(--ch-muted)]">Team not found</p>
        <button onClick={onBack} className="mt-3 text-sm font-medium hover:underline" style={{ color: readableBrand.body }}>
          <ArrowLeft className="h-4 w-4 inline mr-1" /> Go back
        </button>
      </div>
    );
  }

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  return (
    <div className="space-y-4 md:space-y-5 animate-fade-in-up">
      <button onClick={onBack} className="ch-btn ch-btn-ghost">
        <ArrowLeft className="h-4 w-4" />
        Back
      </button>

      {(() => {
        const heroColor = teamColors?.primary || teamPrimary || brandColor || "#f97316";
        const heroText = teamColors?.textContrast || "#ffffff";
        const onLight = heroText.toLowerCase() === "#000000";
        const glass = onLight ? "bg-black/[0.07] border-black/10" : "bg-white/[0.12] border-white/20";
        const pill = `inline-flex items-baseline gap-1.5 h-7 px-2.5 rounded-lg border text-xs ${glass}`;
        return (
          <section
            className="ch-hero ch-rise"
            style={{
              background: `radial-gradient(120% 140% at 85% 0%, color-mix(in srgb, ${heroColor} 80%, #fff) 0%, ${heroColor} 45%, color-mix(in srgb, ${heroColor} 50%, #000) 100%)`,
              color: heroText,
            }}
            aria-label={`${teamData.name} profile`}
          >
            <svg aria-hidden="true" viewBox="0 0 200 80" preserveAspectRatio="xMaxYMid slice" className="absolute inset-0 h-full w-full pointer-events-none" fill="none" stroke={onLight ? "black" : "white"} strokeWidth="0.5" style={{ opacity: onLight ? 0.08 : 0.12 }}>
              <circle cx="150" cy="-4" r="30" />
              <path d="M 118 0 V 22 A 32 32 0 0 0 182 22 V 0" />
              <rect x="138" y="0" width="24" height="30" />
            </svg>
            <div className="relative p-5 md:p-8 flex flex-col md:flex-row md:items-end gap-5 md:gap-7">
              <div className="h-24 w-24 md:h-28 md:w-28 rounded-2xl bg-white ring-1 ring-black/5 shadow-[0_10px_28px_-10px_rgba(0,0,0,0.55)] flex items-center justify-center shrink-0 overflow-hidden">
                <TeamLogo teamName={teamData.name} leagueId={leagueId} size="xl" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="ch-display uppercase font-bold leading-[0.92] tracking-tight break-words text-[2rem] sm:text-[2.6rem] md:text-[3.2rem]">
                  {teamData.name}
                </h1>
                <div className="flex flex-wrap gap-2 mt-4">
                  <span className={pill}>
                    <span className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ opacity: 0.7 }}>Players</span>
                    <span className="font-bold tabular-nums">{isPreSeason ? teamData.preSeasonRoster.length : teamData.roster.length}</span>
                  </span>
                  {isPreSeason ? (
                    <span className={pill}><span className="font-bold">Pre-season</span></span>
                  ) : (
                    <>
                      <span className={pill}>
                        <span className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ opacity: 0.7 }}>Record</span>
                        <span className="font-bold tabular-nums">{teamData.wins}-{teamData.losses}</span>
                      </span>
                      <span className={pill}>
                        <span className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ opacity: 0.7 }}>PPG</span>
                        <span className="font-bold tabular-nums">{teamData.avgTeamPoints}</span>
                      </span>
                    </>
                  )}
                </div>
              </div>
              {seasonOptions.length > 1 && (
                <div className="w-full md:w-[240px] shrink-0">
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ opacity: 0.75 }}>
                    Season
                  </label>
                  <Select value={activeSeason?.key} onValueChange={setSelectedSeason}>
                    <SelectTrigger className="h-10 rounded-lg bg-white/95 border-white/40 text-slate-900">
                      <SelectValue placeholder="Select season" />
                    </SelectTrigger>
                    <SelectContent>
                      {seasonOptions.map(option => (
                        <SelectItem key={option.key} value={option.key}>{option.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {teamAccolades.length > 0 && (
        <AccoladeBadges accolades={topAccolades(teamAccolades, 4)} accentColor={readableBrand.body} />
      )}

      <div className="border-b border-[color:var(--ch-border)]">
        <nav className="flex items-stretch gap-1 overflow-x-auto scrollbar-hide -mx-1" aria-label="Team sections">
          {(["overview", "playerStats", "shotChart", "lineups", "clutch"] as const)
            .filter(tab => (isPreSeason ? tab === 'overview' : true) && (tab !== 'lineups' || !!lineupsSlug) && (tab !== 'clutch' || (!!lineupsSlug && plus.visible)))
            .map(tab => {
              const active = activeTab === tab;
              const Icon = tab === 'playerStats' ? BarChart3 : tab === 'shotChart' ? Crosshair : tab === 'lineups' ? Users : tab === 'clutch' ? Timer : LayoutDashboard;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex items-center gap-2 h-12 px-3 text-[13.5px] font-medium whitespace-nowrap transition-colors ${
                    active ? 'text-[color:var(--ch-text)]' : 'text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)]'
                  }`}
                >
                  <Icon className="w-4 h-4" style={active ? { color: readableBrand.body } : undefined} />
                  {tab === 'playerStats' ? 'Player Stats' : tab === 'shotChart' ? 'Shot Chart' : tab === 'lineups' ? 'Lineups' : tab === 'clutch' ? 'Clutch' : 'Overview'}
                  <span
                    className="absolute left-2 right-2 -bottom-px h-[2px] rounded-full transition-opacity"
                    style={{ backgroundColor: readableBrand.accent, opacity: active ? 1 : 0 }}
                  />
                </button>
              );
            })}
        </nav>
      </div>

      {activeTab === 'overview' && isPreSeason && (
        <div className="pt-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="ch-section-title">Squad</h2>
            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium bg-amber-50 dark:bg-amber-900/30 px-2.5 py-1 rounded-full">
              No games played yet — showing registered squad
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {teamData.preSeasonRoster.map((player: any) => (
              <div
                key={player.id}
                className={`flex flex-col items-center gap-2 p-3 rounded-lg border border-[color:var(--ch-border)] bg-[color:var(--ch-surface-2)] text-center ${player.slug ? 'cursor-pointer hover:bg-gray-100 dark:hover:bg-neutral-700 transition-colors' : ''}`}
                onClick={() => {
                  if (player.slug && onPlayerClick) onPlayerClick(player.slug);
                  else if (player.slug) navigate(`/player/${player.slug}`);
                }}
              >
                {player.photoPath ? (
                  <PlayerHeadshot
                    src={player.photoPath}
                    alt={player.name}
                    loading="lazy"
                    className="w-12 h-12 rounded-full object-cover border-2 border-white dark:border-neutral-700 shadow-sm bg-slate-200 dark:bg-neutral-700"
                    fallbackClassName="object-top"
                  />
                ) : (
                  <div
                    className="w-12 h-12 rounded-full flex items-center justify-center text-white text-base font-bold shadow-sm flex-shrink-0"
                    style={{ backgroundColor: readableBrand.accent }}
                  >
                    {player.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <div className="text-xs font-semibold text-[color:var(--ch-text)] leading-tight">{player.name}</div>
                  {player.position && (
                    <div className="text-[10px] text-[color:var(--ch-muted)] mt-0.5 uppercase tracking-wide">{player.position}</div>
                  )}
                </div>
              </div>
            ))}
          </div>
          {teamData.preSeasonRoster.length === 0 && (
            <div className="text-sm text-[color:var(--ch-text-2)]">No registered players found.</div>
          )}
        </div>
      )}

      {activeTab === 'overview' && !isPreSeason && (
        <div className="space-y-10 pt-2">
          <section>
            <h2 className="ch-section-title mb-4">Team Averages</h2>
            <div className="grid grid-cols-3 md:grid-cols-6 gap-x-6 gap-y-5">
              {[
                { value: teamData.perGame.spoints || 0, label: "PTS" },
                { value: teamData.perGame.sreboundstotal || 0, label: "REB" },
                { value: teamData.perGame.sassists || 0, label: "AST" },
                { value: teamData.perGame.ssteals || 0, label: "STL" },
                { value: teamData.perGame.sblocks || 0, label: "BLK" },
                { value: teamData.perGame.sturnovers || 0, label: "TO" },
              ].map((stat) => (
                <FlatStat key={stat.label} label={stat.label} value={stat.value.toFixed(1)} />
              ))}
            </div>
          </section>

          {/* One gap at both levels, so these six columns sit under the six above */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-10">
            <section>
              <h2 className="ch-section-title mb-4">Shooting</h2>
              <div className="grid grid-cols-3 gap-x-6">
                {[
                  { value: teamData.totals.sfieldgoalsattempted > 0 ? (teamData.totals.sfieldgoalsmade / teamData.totals.sfieldgoalsattempted) * 100 : 0, label: "FG%" },
                  { value: teamData.totals.sthreepointersattempted > 0 ? (teamData.totals.sthreepointersmade / teamData.totals.sthreepointersattempted) * 100 : 0, label: "3PT%" },
                  { value: teamData.totals.sfreethrowsattempted > 0 ? (teamData.totals.sfreethrowsmade / teamData.totals.sfreethrowsattempted) * 100 : 0, label: "FT%" },
                ].map((stat) => (
                  <FlatStat key={stat.label} label={stat.label} value={`${stat.value.toFixed(1)}%`}>
                    <StatBar percent={stat.value} color={readableBrand.accent} />
                  </FlatStat>
                ))}
              </div>
            </section>

            <section>
              <h2 className="ch-section-title mb-4">Record</h2>
              <div className="grid grid-cols-3 gap-x-6">
                {[
                  { label: "Overall", games: teamData.games },
                  { label: "Home", games: teamData.games.filter((g: any) => g.isHome) },
                  { label: "Away", games: teamData.games.filter((g: any) => !g.isHome) },
                ].map(({ label, games }) => {
                  const wins = games.filter((g: any) => g.isWin).length;
                  const losses = games.length - wins;
                  return (
                    <FlatStat key={label} label={label} value={`${wins}-${losses}`}>
                      <StatBar percent={games.length > 0 ? (wins / games.length) * 100 : 0} color={readableBrand.accent} />
                    </FlatStat>
                  );
                })}
              </div>
            </section>
          </div>


          <section>
            <h2 className="ch-section-title mb-4">Roster</h2>
            <div className="overflow-x-auto">
              <table className="ch-table ch-table-flat w-full text-xs">
                <thead>
                  <tr className="border-b border-[color:var(--ch-border-strong)]">
                    <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap sticky left-0 bg-[color:var(--ch-bg)] z-10">Player</th>
                    <th className="px-2 py-1.5 text-center font-semibold">GP</th>
                    <th className="px-2 py-1.5 text-center font-semibold">PTS</th>
                    <th className="px-2 py-1.5 text-center font-semibold">REB</th>
                    <th className="px-2 py-1.5 text-center font-semibold">AST</th>
                    <th className="px-2 py-1.5 text-center font-semibold">STL</th>
                    <th className="px-2 py-1.5 text-center font-semibold">BLK</th>
                    <th className="px-2 py-1.5 text-center font-semibold">TO</th>
                  </tr>
                </thead>
                <tbody>
                  {teamData.roster.map((player: any) => (
                    <tr
                      key={player.id}
                      className={`group border-b border-[color:var(--ch-border)] text-[color:var(--ch-text)] ${player.slug ? 'cursor-pointer' : ''}`}
                      onClick={() => {
                        if (player.slug && onPlayerClick) onPlayerClick(player.slug);
                        else if (player.slug) navigate(`/player/${player.slug}`);
                      }}
                    >
                      <td className="px-2 py-1.5 text-xs font-medium whitespace-nowrap sticky left-0 bg-[color:var(--ch-bg)] group-hover:bg-[color:var(--ch-surface-2)] transition-colors z-10">
                        {player.slug ? (
                          <Link
                            href={`/competition/${leagueSlug}/player/${encodeURIComponent(player.slug)}`}
                            className="hover:underline"
                          >
                            {player.name}
                          </Link>
                        ) : player.name}
                      </td>
                      <td className={cTd}>{player.games}</td>
                      <td className={cTd}>{(player.totalPoints / player.games).toFixed(1)}</td>
                      <td className={cTd}>{(player.totalRebounds / player.games).toFixed(1)}</td>
                      <td className={cTd}>{(player.totalAssists / player.games).toFixed(1)}</td>
                      <td className={cTd}>{(player.totalSteals / player.games).toFixed(1)}</td>
                      <td className={cTd}>{(player.totalBlocks / player.games).toFixed(1)}</td>
                      <td className={cTd}>{(player.totalTurnovers / player.games).toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="ch-section-title mb-4">Recent Games</h2>
            {teamData.games.length === 0 ? (
              <div className="text-sm text-[color:var(--ch-text-2)]">No games found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ch-table ch-table-flat w-full text-xs">
                  <thead>
                    <tr className="border-b border-[color:var(--ch-border-strong)]">
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">Date</th>
                      <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap">OPP</th>
                      <th className="px-2 py-1.5 text-center font-semibold">W/L</th>
                      <th className="px-2 py-1.5 text-center font-semibold">PTS</th>
                      <th className="px-2 py-1.5 text-center font-semibold">OPP PTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teamData.games.map((game: any, idx: number) => (
                      <tr key={idx} className="border-b border-[color:var(--ch-border)] text-[color:var(--ch-text)]">
                        <td className="px-2 py-1.5 text-xs text-[color:var(--ch-text-2)] whitespace-nowrap">{formatDate(game.date)}</td>
                        <td className="px-2 py-1.5 text-xs font-medium whitespace-nowrap">{game.isHome ? 'vs' : '@'} {game.opponent}</td>
                        <td className={`px-2 py-1.5 text-xs text-center font-bold ${game.isWin ? 'text-[color:var(--ch-win)]' : 'text-[color:var(--ch-loss)]'}`}>
                          {game.isWin ? 'W' : 'L'}
                        </td>
                        <td className="px-2 py-1.5 text-xs text-center font-bold text-[color:var(--ch-text)]">{game.totalPoints}</td>
                        <td className="px-2 py-1.5 text-xs text-center">{game.opponentScore}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === 'playerStats' && (
        <div className="pt-2">
          <div>
            <h2 className="ch-section-title">Player Statistics</h2>
            <div className="flex flex-col md:flex-row gap-3 mt-4">
              <div className="flex-1">
                <label className="block text-[10px] font-medium text-[color:var(--ch-text-2)] mb-1 uppercase tracking-wider">Category</label>
                <Select value={playerStatsCategory} onValueChange={(v) => setPlayerStatsCategory(v as any)}>
                  <SelectTrigger className="w-full h-8 text-xs bg-[color:var(--ch-surface)] border-gray-200 dark:border-neutral-600">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="dark:bg-neutral-800 dark:border-neutral-700">
                    <SelectItem value="Traditional">Traditional</SelectItem>
                    <SelectItem value="Advanced">Advanced</SelectItem>
                    <SelectItem value="Scoring">Scoring</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex-1">
                {!playerRatesOnly && <label className="block text-[10px] font-medium text-[color:var(--ch-text-2)] mb-1 uppercase tracking-wider">Mode</label>}
                {playerRatesOnly ? <StatScope scope="season" className="flex flex-wrap items-center min-h-8" /> : (
                <Select value={playerStatsView} onValueChange={(v) => setPlayerStatsView(v as any)}>
                  <SelectTrigger className="w-full h-8 text-xs bg-[color:var(--ch-surface)] border-gray-200 dark:border-neutral-600">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="dark:bg-neutral-800 dark:border-neutral-700">
                    <SelectItem value="Per Game">Per Game</SelectItem>
                    <SelectItem value="Total">Total</SelectItem>
                    <SelectItem value="Per 40">Per 40</SelectItem>
                  </SelectContent>
                </Select>
                )}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto mt-5">
            <table className="ch-table ch-table-flat w-full text-xs">
              <thead>
                <tr className="border-b border-[color:var(--ch-border-strong)]">
                  <th className="px-2 py-1.5 text-left font-semibold whitespace-nowrap sticky left-0 bg-[color:var(--ch-bg)] z-10">Player</th>
                  <th
                    className={`px-2 py-1.5 text-center font-semibold cursor-pointer hover:bg-[color:var(--ch-surface-2)] ${statsSortColumn === 'GP' ? '' : ''}`}
                    style={statsSortColumn === 'GP' ? { color: readableBrand.body } : {}}
                    onClick={() => { if (statsSortColumn === 'GP') setStatsSortDirection(d => d === 'desc' ? 'asc' : 'desc'); else { setStatsSortColumn('GP'); setStatsSortDirection('desc'); } }}
                  >
                    GP {statsSortColumn === 'GP' && <span className="text-[8px]">{statsSortDirection === 'desc' ? '▼' : '▲'}</span>}
                  </th>
                  {activePlayerStatColumns.map((col) => (
                    <th
                      key={col.key}
                      className="px-2 py-1.5 text-center font-semibold cursor-pointer hover:bg-[color:var(--ch-surface-2)]"
                      style={statsSortColumn === col.label ? { color: readableBrand.body } : {}}
                      onClick={() => { if (statsSortColumn === col.label) setStatsSortDirection(d => d === 'desc' ? 'asc' : 'desc'); else { setStatsSortColumn(col.label); setStatsSortDirection('desc'); } }}
                    >
                      {col.label} {statsSortColumn === col.label && <span className="text-[8px]">{statsSortDirection === 'desc' ? '▼' : '▲'}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedRoster.map((player: any) => (
                  <tr
                    key={player.id}
                    className={`group border-b border-[color:var(--ch-border)] text-[color:var(--ch-text)] ${player.slug ? 'cursor-pointer' : ''}`}
                    onClick={() => {
                      if (player.slug && onPlayerClick) onPlayerClick(player.slug);
                      else if (player.slug) navigate(`/player/${player.slug}`);
                    }}
                  >
                    <td className="px-2 py-1.5 text-xs font-medium whitespace-nowrap sticky left-0 bg-[color:var(--ch-bg)] group-hover:bg-[color:var(--ch-surface-2)] transition-colors z-10">
                      {player.slug ? (
                        <Link
                          href={`/competition/${leagueSlug}/player/${encodeURIComponent(player.slug)}`}
                          className="hover:underline"
                        >
                          {player.name}
                        </Link>
                      ) : player.name}
                    </td>
                    <td className={cTd}>{player.games}</td>
                    {activePlayerStatColumns.map((column) => {
                      const isRateStat = RATE_STATS.includes(column.key);
                      const aggregatedValue = player.rawStats.reduce((acc: number, stat: any) => {
                        const v = stat[column.key];
                        return acc + (typeof v === 'number' ? v : (typeof v === 'string' && !isNaN(parseFloat(v)) ? parseFloat(v) : 0));
                      }, 0);
                      const baseValue = isSeasonRate(column.key) ? seasonRate(column.key, player.rawStats) ?? 0 : isRateStat && player.rawStats.length > 0 ? aggregatedValue / player.rawStats.length : aggregatedValue;
                      const value = applyPlayerMode(column.key, baseValue, player.games, player.totalMinutes || 0, playerStatsMode);
                      return (
                        <td key={column.key} className={cTd}>{value === 0 ? '0.0' : value.toFixed(1)}</td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'lineups' && lineupsSlug && (
        <TeamLineupsPanel slug={lineupsSlug} teamName={teamData.name || teamName} accentColor={readableBrand.body} teamRgb={brandRgb} />
      )}

      {activeTab === 'clutch' && lineupsSlug && (
        <TeamClutchPanel slug={lineupsSlug} teamName={teamData.name || teamName} accentColor={readableBrand.body} />
      )}

      {activeTab === 'shotChart' && (
        <div className="pt-2">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
            <h2 className="ch-section-title">Shot Chart</h2>
            <Select value={shotChartRange} onValueChange={setShotChartRange}>
              <SelectTrigger className="w-full md:w-48 h-8 text-sm border-gray-200 dark:border-neutral-600 dark:bg-neutral-800 dark:text-white">
                <SelectValue placeholder="Select range" />
              </SelectTrigger>
              <SelectContent className="dark:bg-neutral-800 dark:border-neutral-700">
                <SelectItem value="season">Full Season</SelectItem>
                <SelectItem value="last10">Last 10 Games</SelectItem>
                <SelectItem value="last5">Last 5 Games</SelectItem>
                {teamData.games.filter((g: any) => g.game_key).map((g: any) => (
                  <SelectItem key={g.game_key} value={`game:${g.game_key}`}>
                    vs {g.opponent} ({formatDate(g.date)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <ShotChart
            shots={shotEvents || []}
            loading={shotsLoading}
            compact
            flat
            emptyMessage="No shot data available."
            filters={{ showPlayerFilter: true, showQuarterFilter: true, showResultFilter: true }}
          />
        </div>
      )}
    </div>
  );
}