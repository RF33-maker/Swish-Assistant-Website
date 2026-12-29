import { useState } from "react";
import { Award, BarChart3, CalendarClock, Circle, ClipboardList, Flag, Flame, Ghost, ImagePlus, Layers, Clapperboard, Medal, TrendingUp, ScatterChart, Shield, Star, Trophy, Users, type LucideIcon } from "lucide-react";
import AdminPageShell from "@/components/layout/AdminPageShell";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import TopPerformancesStudio from "@/components/social/TopPerformancesStudio";
import WeeklyAwardsStudio from "@/components/social/WeeklyAwardsStudio";
import LeadersStudio from "@/components/social/LeadersStudio";
import RecordsStudio from "@/components/social/RecordsStudio";
import LineupsStudio from "@/components/social/LineupsStudio";
import LandscapeStudio from "@/components/social/LandscapeStudio";
import VennStudio from "@/components/social/VennStudio";
import RankedBarsStudio from "@/components/social/RankedBarsStudio";
import MvpRankingsStudio from "@/components/social/MvpRankingsStudio";
import ReelStudio from "@/components/social/ReelStudio";
import ScoresStudio from "@/components/social/ScoresStudio";
import FeedHealthNotice from "@/components/social/FeedHealthNotice";
import { DuoTrioStudio, FinalScoreStudio, MilestoneStudio, PreGameStudio } from "@/components/social/SituationStudios";
import { PlayerPhotoUploader } from "@/components/social/PlayerPhotoUploader";
import { PlayerIdentityManager } from "@/components/social/PlayerIdentityManager";
import { FIELD, SELECT_MENU } from "@/components/social/studioUi";
import { setSharedCardStyle, useCardStyle } from "@/components/social/CardStylePicker";
import { isHalloweenSeason } from "@/lib/cardStyle";

type SectionId = "performances" | "duo-trio" | "final-score" | "pre-game" | "milestone" | "d2-results" | "team-of-the-week" | "player-of-the-week" | "player-leaders" | "mvp-rankings" | "team-leaders" | "team-landscape" | "team-venn" | "ranked-bars" | "reels" | "game-records" | "best-lineup" | "photos";

type Group = "Game cards" | "Weekly awards" | "League leaders" | "Lineups" | "Tools";

type Section = {
  id: SectionId;
  group: Group;
  label: string;
  icon: LucideIcon;
};

// Add a template here (under an existing group, or a new one in GROUPS) and it appears in the menu.
const GROUPS: Group[] = ["Game cards", "Weekly awards", "League leaders", "Lineups", "Tools"];

const SECTIONS: Section[] = [
  { id: "performances", group: "Game cards", label: "Top performances", icon: Trophy },
  { id: "duo-trio", group: "Game cards", label: "Duo / trio", icon: Users },
  { id: "final-score", group: "Game cards", label: "Final score", icon: Flag },
  { id: "pre-game", group: "Game cards", label: "Pre-game", icon: CalendarClock },
  { id: "milestone", group: "Game cards", label: "Milestone", icon: Award },
  { id: "d2-results", group: "Game cards", label: "Division Two results", icon: ClipboardList },
  { id: "team-of-the-week", group: "Weekly awards", label: "Team of the Week", icon: Users },
  { id: "player-of-the-week", group: "Weekly awards", label: "Player of the Week", icon: Star },
  { id: "player-leaders", group: "League leaders", label: "Player leaders", icon: Medal },
  { id: "mvp-rankings", group: "League leaders", label: "MVP rankings", icon: TrendingUp },
  { id: "team-leaders", group: "League leaders", label: "Team leaders", icon: Shield },
  { id: "team-landscape", group: "League leaders", label: "Team landscape", icon: ScatterChart },
  { id: "team-venn", group: "League leaders", label: "Team Venn", icon: Circle },
  { id: "ranked-bars", group: "League leaders", label: "Ranked bars", icon: BarChart3 },
  { id: "reels", group: "League leaders", label: "Reels", icon: Clapperboard },
  { id: "game-records", group: "League leaders", label: "Single-game records", icon: Flame },
  { id: "best-lineup", group: "Lineups", label: "Best lineup", icon: Layers },
  { id: "photos", group: "Tools", label: "Player photos", icon: ImagePlus },
];

const SCORE_KEY = "weekly-awards-show-game-score";

function readShowGameScore(): boolean {
  try {
    return localStorage.getItem(SCORE_KEY) !== "off";
  } catch {
    return true;
  }
}

function initialSection(): SectionId {
  const tab = new URLSearchParams(window.location.search).get("tab");
  return SECTIONS.some((s) => s.id === tab) ? (tab as SectionId) : "performances";
}

export default function SocialToolsPage() {
  const [active, setActive] = useState<SectionId>(initialSection);
  // Shared by Team and Player of the Week so the two cards always agree.
  const [showGameScore, setShowGameScore] = useState(readShowGameScore);
  const changeShowGameScore = (on: boolean) => {
    setShowGameScore(on);
    try {
      localStorage.setItem(SCORE_KEY, on ? "on" : "off");
    } catch {
      // remembering the choice is a convenience only
    }
  };
  // Sections stay mounted once opened so switching tabs doesn't lose state or refetch.
  const [visited, setVisited] = useState<Set<SectionId>>(() => new Set([initialSection()]));

  const select = (id: SectionId) => {
    setActive(id);
    setVisited((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    window.history.replaceState(null, "", url);
  };

  // Seasonal: a small nudge towards the Halloween card style while it's on offer.
  const halloween = isHalloweenSeason();
  const [cardStyle] = useCardStyle();

  const show = (id: SectionId) => (active === id ? "" : "hidden");
  const current = SECTIONS.find((s) => s.id === active) ?? SECTIONS[0];
  const CurrentIcon = current.icon;

  return (
    <AdminPageShell
      title="Swish Social"
      description={halloween ? "Create share-ready graphics from your competition stats. 🎃" : "Create share-ready graphics from your competition stats."}
      width="max-w-[1500px]"
    >
      <FeedHealthNotice />
      {halloween && (
        <div
          className="ch-rise mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-[#6d28d9]/40 bg-[linear-gradient(100deg,rgba(109,40,217,0.16),rgba(249,115,22,0.10))] px-3.5 py-2.5 text-[13px] text-[color:var(--ch-text)]"
          data-testid="halloween-banner"
        >
          <Ghost className="h-4 w-4 flex-none text-[#fb923c]" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="font-semibold">Halloween special</span>
            <span className="text-[color:var(--ch-text-2)]"> · a moonlit purple-and-pumpkin card style, here until 7 November.</span>
          </span>
          {cardStyle === "halloween" ? (
            <button
              type="button"
              onClick={() => setSharedCardStyle("league")}
              className="ch-chip inline-flex h-8 items-center px-3 text-[12px]"
              data-testid="halloween-off"
            >
              Back to league colour
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSharedCardStyle("halloween")}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#f97316] px-3.5 text-[12px] font-semibold text-[#140b22] transition hover:bg-[#fb923c]"
              data-testid="halloween-on"
            >
              🎃 Use Halloween style
            </button>
          )}
        </div>
      )}
      {/* Phones: one compact menu */}
      <div className="mb-4 md:hidden">
        <Select value={active} onValueChange={(v) => select(v as SectionId)}>
          <SelectTrigger className={`${FIELD} !h-11`} data-testid="select-template">
            <span className="!flex items-center gap-2">
              <CurrentIcon className="h-4 w-4 flex-none text-[color:var(--ch-accent)]" />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent className={SELECT_MENU}>
            {GROUPS.map((group) => (
              <SelectGroup key={group}>
                <SelectLabel className="text-[10px] font-semibold uppercase tracking-wider text-[color:var(--ch-accent)]">{group}</SelectLabel>
                {SECTIONS.filter((s) => s.group === group).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Wider screens: every template in one row, grouped */}
      <nav aria-label="Swish Social templates" className="ch-rise mb-5 hidden flex-wrap items-center gap-2 md:flex">
        {GROUPS.map((group, index) => (
          <div key={group} role="group" aria-label={group} className="flex items-center gap-2">
            {index > 0 && <span aria-hidden="true" className="mx-1 h-5 w-px bg-[color:var(--ch-border-strong)]" />}
            {SECTIONS.filter((s) => s.group === group).map((s) => {
              const Icon = s.icon;
              const on = s.id === active;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => select(s.id)}
                  data-active={on}
                  aria-pressed={on}
                  data-testid={`tab-${s.id}`}
                  className="ch-chip inline-flex h-9 items-center gap-1.5 px-3.5 text-[13px]"
                >
                  <Icon className="h-4 w-4 flex-none" />
                  {s.label}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="min-w-0">
        {visited.has("performances") && (
          <div className={show("performances")}>
            <TopPerformancesStudio />
          </div>
        )}
        {visited.has("duo-trio") && (
          <div className={show("duo-trio")}>
            <DuoTrioStudio />
          </div>
        )}
        {visited.has("final-score") && (
          <div className={show("final-score")}>
            <FinalScoreStudio />
          </div>
        )}
        {visited.has("pre-game") && (
          <div className={show("pre-game")}>
            <PreGameStudio />
          </div>
        )}
        {visited.has("milestone") && (
          <div className={show("milestone")}>
            <MilestoneStudio />
          </div>
        )}
        {visited.has("d2-results") && (
          <div className={show("d2-results")}>
            <ScoresStudio />
          </div>
        )}
        {visited.has("team-of-the-week") && (
          <div className={show("team-of-the-week")}>
            <WeeklyAwardsStudio kind="team" showGameScore={showGameScore} onShowGameScoreChange={changeShowGameScore} />
          </div>
        )}
        {visited.has("player-of-the-week") && (
          <div className={show("player-of-the-week")}>
            <WeeklyAwardsStudio kind="player" showGameScore={showGameScore} onShowGameScoreChange={changeShowGameScore} />
          </div>
        )}
        {visited.has("player-leaders") && (
          <div className={show("player-leaders")}>
            <LeadersStudio kind="player" />
          </div>
        )}
        {visited.has("mvp-rankings") && (
          <div className={show("mvp-rankings")}>
            <MvpRankingsStudio />
          </div>
        )}
        {visited.has("team-leaders") && (
          <div className={show("team-leaders")}>
            <LeadersStudio kind="team" />
          </div>
        )}
        {visited.has("team-landscape") && (
          <div className={show("team-landscape")}>
            <LandscapeStudio />
          </div>
        )}
        {visited.has("team-venn") && (
          <div className={show("team-venn")}>
            <VennStudio />
          </div>
        )}
        {visited.has("ranked-bars") && (
          <div className={show("ranked-bars")}>
            <RankedBarsStudio />
          </div>
        )}
        {visited.has("reels") && (
          <div className={show("reels")}>
            <ReelStudio />
          </div>
        )}
        {visited.has("game-records") && (
          <div className={show("game-records")}>
            <RecordsStudio />
          </div>
        )}
        {visited.has("best-lineup") && (
          <div className={show("best-lineup")}>
            <LineupsStudio />
          </div>
        )}
        {visited.has("photos") && (
          <div className={`${show("photos")} grid grid-cols-1 items-start gap-5 xl:grid-cols-2`}>
            <PlayerPhotoUploader />
            <PlayerIdentityManager />
          </div>
        )}
      </div>
    </AdminPageShell>
  );
}
