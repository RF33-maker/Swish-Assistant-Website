import { useState } from "react";
import { ChevronRight, Ticket } from "lucide-react";
import { Link } from "wouter";
import { gamePath } from "@shared/seo";
import { clubDisplayName } from "@shared/teamIdentity";
import { fixturesByMonth, type TeamFixture } from "@shared/teamSchedule";
import { cleanTicketUrl } from "@shared/ticketLinks";
import { TeamLogo } from "@/components/TeamLogo";
import { LiveDot } from "@/components/ui/live-dot";
import { SwishLoader } from "@/components/ui/swish-loader";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { dayLabel, formatTipOff } from "@/lib/scores";
import { useSaveTicketLink, useTicketLinks } from "@/lib/ticketLinks";
import { track } from "@/lib/usage";

const part = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(iso));

/** "Today", "Tomorrow" or "Sat 9 Jan". */
export function fixtureDay(iso: string): string {
  const label = dayLabel(iso.slice(0, 10));
  return label === "Tomorrow" ? label
    : iso.slice(0, 10) === new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) ? "Today"
    : part(iso, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

function TipOff({ fixture }: { fixture: TeamFixture }) {
  return fixture.live ? (
    <span className="flex items-center justify-end gap-1.5 text-[15px] font-semibold text-red-600 dark:text-red-400"><LiveDot />Live</span>
  ) : (
    <span className="block text-[15px] font-semibold tabular-nums text-[color:var(--ch-text)]">{formatTipOff(fixture.matchtime)}</span>
  );
}

/**
 * To the home club's own ticket page, lying above the row's link to the game.
 * Orange, not the team's colour: some are greys that read as switched off.
 */
function TicketLink({ fixture, url, className }: { fixture: TeamFixture; url: string; className: string }) {
  return (
    <a
      href={url}
      onClick={() => track("ticket_link_opened", { where: "schedule" })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Get tickets, ${fixture.isHome ? "vs" : "at"} ${clubDisplayName(fixture.opponent)}, ${fixtureDay(fixture.matchtime)}`}
      data-testid={`schedule-tickets-${fixture.gameKey}`}
      className={`relative z-10 items-center gap-1.5 text-sm font-semibold text-orange-600 dark:text-orange-400 hover:underline underline-offset-2 ${className}`}
    >
      <Ticket className="h-4 w-4" />
      Get tickets
    </a>
  );
}

function FixtureRow({ fixture, ticketUrl }: { fixture: TeamFixture; ticketUrl: string | null }) {
  const tickets = fixture.live ? null : ticketUrl;
  return (
    <div className="relative flex items-center gap-3 md:gap-5 py-3 border-b border-[color:var(--ch-border)] hover:bg-[color:var(--ch-surface-2)] transition-colors">
      {/* The whole row opens the game; the ticket link lies on top of it. */}
      <Link
        href={gamePath(fixture.competitionSlug, fixture.gameKey)}
        aria-label={`${fixture.isHome ? "vs" : "at"} ${clubDisplayName(fixture.opponent)}, ${fixtureDay(fixture.matchtime)}`}
        data-testid={`schedule-game-${fixture.gameKey}`}
        className="absolute inset-0"
      />
      <span className="w-10 shrink-0 text-center">
        <span className="block text-xs text-[color:var(--ch-text-2)]">{part(fixture.matchtime, { weekday: "short" })}</span>
        <span className="block text-xl font-bold leading-tight tabular-nums text-[color:var(--ch-text)]">{part(fixture.matchtime, { day: "numeric" })}</span>
      </span>
      <TeamLogo teamName={fixture.opponent} leagueId={fixture.leagueId} size="md" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[15px] leading-snug md:text-base font-medium text-[color:var(--ch-text)]">
          <span className="text-[color:var(--ch-text-2)]">{fixture.isHome ? "vs" : "@"}</span> {clubDisplayName(fixture.opponent)}
        </span>
        <span className="mt-0.5 block truncate text-xs text-[color:var(--ch-text-2)] md:hidden">{fixture.competition}</span>
        {tickets && <TicketLink fixture={fixture} url={tickets} className="-mb-2 inline-flex h-9 pr-3 md:hidden" />}
      </span>
      {/* Wide screens have room for the competition in a column of its own. */}
      <span className="hidden md:block w-[26%] shrink-0 truncate text-sm text-[color:var(--ch-text-2)]">{fixture.competition}</span>
      <span className="hidden md:block w-28 shrink-0">
        {tickets && <TicketLink fixture={fixture} url={tickets} className="inline-flex h-9" />}
      </span>
      <span className="w-16 shrink-0 text-right">
        <TipOff fixture={fixture} />
        <span className="mt-0.5 block text-xs md:text-sm text-[color:var(--ch-text-2)]">{fixture.isHome ? "Home" : "Away"}</span>
      </span>
    </div>
  );
}

/** Admins only: where this club sells its tickets. Shown on its home games, here and on the away club's schedule. */
function TicketLinkEditor({ sideKey, team, url }: { sideKey: string; team: string; url: string | null }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = useSaveTicketLink();

  const submit = (text: string) => {
    const clean = text.trim() ? cleanTicketUrl(text) : null;
    if (text.trim() && !clean) {
      toast({ title: "That isn't a web address", description: "Paste the ticket page's full link, such as https://club.com/tickets.", variant: "destructive" });
      return;
    }
    save.mutate({ clubKey: sideKey, clubName: team, url: clean }, {
      onSuccess: () => {
        setDraft(null);
        toast({ title: clean ? "Ticket link saved" : "Ticket link removed" });
      },
      onError: (error) => {
        console.error("Saving the ticket link failed:", error);
        toast({ title: "The ticket link wasn't saved", description: "Please try again.", variant: "destructive" });
      },
    });
  };

  if (draft === null) {
    return (
      <div className="flex min-w-0 items-center gap-3 text-sm text-[color:var(--ch-text-2)]" data-testid="ticket-link-admin">
        <span className="min-w-0 truncate">{url ? `Ticket link: ${url.replace(/^https:\/\//, "")}` : `No ticket link for ${team} home games`}</span>
        <button type="button" onClick={() => setDraft(url ?? "")} className="ch-btn ch-btn-ghost shrink-0">{url ? "Change" : "Add link"}</button>
      </div>
    );
  }
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); submit(draft); }}
      className="flex flex-wrap items-center gap-2"
      data-testid="ticket-link-admin"
    >
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        autoFocus
        aria-label={`Ticket page for ${team} home games`}
        placeholder="https://club.com/tickets"
        className="ch-input h-9 w-full px-3 text-base md:w-96 md:text-sm"
      />
      <button type="submit" disabled={save.isPending || (!url && !draft.trim())} className="ch-btn ch-btn-ghost disabled:opacity-50">{save.isPending ? "Saving" : "Save"}</button>
      {url && <button type="button" disabled={save.isPending} onClick={() => submit("")} className="ch-btn ch-btn-ghost">Remove</button>}
      <button type="button" onClick={() => setDraft(null)} className="px-2 text-sm font-medium text-[color:var(--ch-text-2)]">Cancel</button>
    </form>
  );
}

/** The team page's Schedule tab: every game still to play, month by month. */
export function TeamSchedule({ fixtures, sideKey, loading, failed, team }: {
  fixtures: TeamFixture[];
  /** This page's club side, for its ticket link; null until the schedule has loaded. */
  sideKey: string | null;
  loading: boolean;
  failed: boolean;
  team: string;
}) {
  const { isRealAdmin } = useAuth();
  const { data: ticketLinks } = useTicketLinks();
  // Only once the links have loaded, so an admin never sees "no link" for one that exists.
  const editor = isRealAdmin && sideKey && ticketLinks
    ? <TicketLinkEditor key={sideKey} sideKey={sideKey} team={team} url={ticketLinks.get(sideKey) ?? null} />
    : null;
  if (loading) return <SwishLoader label="Loading schedule" className="min-h-[30vh]" />;
  if (!fixtures.length) {
    return (
      <section>
        <h2 className="ch-section-title mb-2">Schedule</h2>
        <p className="text-sm text-[color:var(--ch-text-2)]">
          {failed ? "The schedule didn't load. Please try again in a moment." : `No upcoming games are listed for ${team} yet.`}
        </p>
        {editor && <div className="mt-6">{editor}</div>}
      </section>
    );
  }
  return (
    <div className="space-y-8" data-testid="team-schedule">
      {editor}
      {fixturesByMonth(fixtures).map((group) => (
        <section key={group.month}>
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="ch-section-title">{group.label}</h2>
            <span className="text-sm text-[color:var(--ch-text-2)] tabular-nums">{group.fixtures.length} {group.fixtures.length === 1 ? "game" : "games"}</span>
          </div>
          <div className="border-t border-[color:var(--ch-border-strong)]">
            {group.fixtures.map((f) => <FixtureRow key={f.gameKey} fixture={f} ticketUrl={ticketLinks?.get(f.homeKey) ?? null} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

/** The app's Overview opens with the next game; tapping it opens the full schedule. */
export function NextGameRow({ fixture, count, onOpen }: { fixture: TeamFixture; count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="team-next-game"
      className="mb-6 flex w-full items-center gap-3 border-b border-[color:var(--ch-border)] pb-4 text-left"
    >
      <TeamLogo teamName={fixture.opponent} leagueId={fixture.leagueId} size="md" />
      <span className="min-w-0 flex-1">
        <span className="block text-xs text-[color:var(--ch-text-2)]">{fixture.live ? "Playing now" : `Next game, ${fixtureDay(fixture.matchtime)} at ${formatTipOff(fixture.matchtime)}`}</span>
        <span className="mt-0.5 block truncate text-[15px] font-semibold text-[color:var(--ch-text)]">
          {fixture.isHome ? "vs" : "@"} {clubDisplayName(fixture.opponent)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-sm font-medium text-[color:var(--ch-text-2)]">
        {count > 1 ? `All ${count}` : "Schedule"}<ChevronRight className="h-4 w-4" />
      </span>
    </button>
  );
}
