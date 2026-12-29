import type { ReactNode } from "react";
import { Link } from "wouter";
import {
  Bell, Camera, ChartNoAxesColumn, CircleUserRound, ChevronRight, Clock3, Cookie, Crosshair, CreditCard, FileText, Gauge, Instagram, Landmark, LayoutDashboard, Inbox, ListChecks, Mail,
  MessageSquareWarning, Newspaper, Share2, ShieldCheck, Signpost, SlidersHorizontal, Sparkles, Trophy, UserCheck, UserRound, Users,
} from "lucide-react";
import { usageConfigured } from "@/lib/usageConsent";
import { clubDisplayName } from "@shared/teamIdentity";
import { fixtureWhen, usePrep } from "@/lib/prep";
import { useInbox } from "@/lib/inbox";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useAuth } from "@/hooks/use-auth";
import { useNavLeagues } from "@/lib/navLeagues";
import { claimEntry, useMyClaim, usePendingClaimCount } from "@/lib/playerClaims";
import { useHeldCommentCount } from "@/lib/feedComments";
import { compactLogoUrl } from "@/lib/compactLogo";
import { isNativeApp } from "@/lib/nativeApp";
import { useGreeting } from "@/lib/greeting";
import { plusPath } from "@/lib/plusPlans";

/**
 * /explore — the app's fifth tab. Everything that isn't Home, Scores, Stats or
 * the Feed, laid out as a page rather than a slide-out menu: places to explore,
 * the leagues, your account, and (for admins) the back office.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="ch-section-title pb-2 border-b border-[color:var(--ch-border)]">{title}</h2>
      {children}
    </section>
  );
}

function Row({ href, icon, label, detail, badge }: { href: string; icon: ReactNode; label: string; detail?: string; badge?: ReactNode }) {
  return (
    <Link href={href} className="flex items-center gap-3 py-3 border-b border-[color:var(--ch-border)] last:border-b-0">
      <span className="h-9 w-9 shrink-0 rounded-full grid place-items-center bg-orange-500/10 text-[color:var(--ch-accent)]">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="flex items-center gap-2 text-[15px] font-semibold text-[color:var(--ch-text)]">
          {label}
          {badge}
        </span>
        {detail && <span className="block text-[13px] leading-snug text-[color:var(--ch-text-2)]">{detail}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
    </Link>
  );
}

/** A row that leaves the app, for Swish's own pages elsewhere (Instagram). iOS opens it in its own app or Safari. */
function ExternalRow({ href, icon, label, detail }: { href: string; icon: ReactNode; label: string; detail?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 py-3 border-b border-[color:var(--ch-border)] last:border-b-0">
      <span className="h-9 w-9 shrink-0 rounded-full grid place-items-center bg-orange-500/10 text-[color:var(--ch-accent)]">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block text-[15px] font-semibold text-[color:var(--ch-text)]">{label}</span>
        {detail && <span className="block text-[13px] leading-snug text-[color:var(--ch-text-2)]">{detail}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-[color:var(--ch-muted)]" aria-hidden="true" />
    </a>
  );
}

/** A block in the Around Swish grid, like the NBA app's "Around the League". Three across. */
function Tile({ href, icon, label, badge, detail }: { href: string; icon: ReactNode; label: string; badge?: ReactNode; detail?: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-[80px] min-w-0 flex-col justify-between gap-2 rounded-[12px] border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] p-3 active:scale-[0.98] transition-transform"
    >
      <span className="flex items-start justify-between gap-1 text-[color:var(--ch-accent)]">
        {icon}
        {badge}
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold leading-tight text-[color:var(--ch-text)]">{label}</span>
        {detail && <span className="block text-[11px] leading-tight text-[color:var(--ch-text-2)]">{detail}</span>}
      </span>
    </Link>
  );
}

/** Top right of the header: your initial when signed in, else a log-in silhouette. */
function AccountButton() {
  const { user } = useAuth();
  const { name } = useGreeting();
  const initial = name?.trim().charAt(0).toUpperCase();
  return (
    <Link
      href={user ? "/dashboard" : "/auth"}
      aria-label={user ? "Your account" : "Log in"}
      className={`h-9 w-9 rounded-full grid place-items-center text-[15px] font-bold ${
        user ? "bg-orange-500 text-white" : "border border-[color:var(--ch-border)] text-[color:var(--ch-text-2)]"
      }`}
    >
      {user && initial ? initial : <UserRound className="h-[18px] w-[18px]" aria-hidden="true" />}
    </Link>
  );
}

/** Opens the Swish+ page. */
function SwishPlusBanner() {
  return (
    <Link href={plusPath()} className="relative mt-4 block overflow-hidden rounded-[14px] bg-gradient-to-br from-orange-500 via-orange-600 to-orange-800 p-5 text-white active:scale-[0.99] transition-transform" data-testid="explore-plus">
      <span aria-hidden="true" className="pointer-events-none absolute -right-3 -top-10 select-none text-[150px] font-black leading-none text-white/10">+</span>
      <div className="clear-clock-sm [--edge:36px] relative">
        <div className="flex items-center gap-2">
          <span className="ch-display uppercase font-bold tracking-tight leading-none text-[1.75rem]">Swish+</span>
          <ChevronRight className="ml-auto h-5 w-5 text-white/90" aria-hidden="true" />
        </div>
        <p className="mt-2 max-w-[19rem] text-[14px] leading-snug text-white/90">
          Unlock the full experience: more data and live alerts for all the leagues you love.
        </p>
      </div>
    </Link>
  );
}

function Count({ n, label }: { n: number; label: string }) {
  if (n <= 0) return null;
  return (
    <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-orange-500 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={`${n} ${label}`}>
      {n}
    </span>
  );
}

const NEW = (
  <span className="whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">New</span>
);

export default function ExplorePage() {
  const { user, isAdmin } = useAuth();
  const { data: leagues = [] } = useNavLeagues();
  const { data: myClaim } = useMyClaim(user?.id);
  const profile = claimEntry(myClaim);
  const { data: pendingClaims = 0 } = usePendingClaimCount(!!user && isAdmin);
  const { data: heldComments = 0 } = useHeldCommentCount(!!user && isAdmin);
  // Signed out: log in. Claimed: your player page. Otherwise: the claim page.
  const profileTile = !user
    ? { href: "/auth", detail: "Log in" }
    : { href: profile.href, detail: profile.state === "approved" ? undefined : profile.state === "pending" ? "Pending" : "Claim yours" };
  const tileIcon = "h-5 w-5";
  const icon = (Icon: typeof Users) => <Icon className="h-[18px] w-[18px]" aria-hidden="true" />;
  // Swish+ Pro players: the scout on their next opponent, and the inbox it's delivered to.
  const { data: prep } = usePrep({ lite: true });
  const { data: inbox } = useInbox();
  const scout = prep?.pro ? prep.fixture : null;
  const showInbox = !!prep?.pro || (inbox?.items.length ?? 0) > 0;

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader right={<AccountButton />} />
      <main className={`max-w-2xl padw:max-w-[1080px] mx-auto px-4 ${isNativeApp ? "pt-0" : "pt-5"} pb-28`}>
        <h1 className="sr-only">Explore</h1>

        {/* Side by side on an iPad turned sideways: places on the left, yours on the right. */}
        <div className="padw:grid padw:grid-cols-2 padw:gap-x-12">
        <div>
        <SwishPlusBanner />

        <Section title="Around Swish">
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Tile href="/players" icon={<Users className={tileIcon} aria-hidden="true" />} label="Players" />
            <Tile href="/feed?view=news" icon={<Newspaper className={tileIcon} aria-hidden="true" />} label="News" />
            <Tile href="/media" icon={<Camera className={tileIcon} aria-hidden="true" />} label="Media Spotlight" />
            <Tile href="/british-basketball-history" icon={<Landmark className={tileIcon} aria-hidden="true" />} label="History" badge={NEW} />
            <Tile href="/pickem" icon={<ListChecks className={tileIcon} aria-hidden="true" />} label="Pick'em" badge={NEW} />
            <Tile href={profileTile.href} icon={<CircleUserRound className={tileIcon} aria-hidden="true" />} label="Profile" detail={profileTile.detail} />
          </div>
        </Section>

        {leagues.length > 0 && (
          <Section title="Leagues">
            <div className="grid grid-cols-2 gap-x-4">
              {leagues.map((l) => (
                <Link key={l.key} href={l.href} className="flex items-center gap-3 py-3 border-b border-[color:var(--ch-border)] min-w-0">
                  <span className="h-9 w-9 shrink-0 rounded-full bg-white overflow-hidden grid place-items-center p-1 ring-1 ring-[color:var(--ch-border)]">
                    {l.logoUrl ? (
                      <img src={compactLogoUrl(l.logoUrl)} alt="" className="h-full w-full object-contain" />
                    ) : (
                      <Trophy className="h-4 w-4 text-orange-500" aria-hidden="true" />
                    )}
                  </span>
                  <span className="text-[14px] font-semibold leading-tight text-[color:var(--ch-text)]">{l.label}</span>
                </Link>
              ))}
            </div>
          </Section>
        )}

        </div>
        <div className="padw:[&>section:first-child]:mt-4">
        <Section title="You">
          {user ? (
            <>
              <Row href="/preferences" icon={icon(SlidersHorizontal)} label="Your preferences" detail="The players, teams and leagues you follow." />
              <Row href="/notifications" icon={icon(Bell)} label="Notifications" detail="Scores and alerts for who you follow, or whole leagues." />
              {scout && (
                <Row
                  href="/scout"
                  icon={icon(Crosshair)}
                  label="Your scouting report"
                  detail={`${scout.home ? "v" : "at"} ${clubDisplayName(scout.opponent)} · ${fixtureWhen(scout.matchtime)}`}
                />
              )}
              {showInbox && (
                <Row href="/inbox" icon={icon(Inbox)} label="Inbox" detail="Your scouting reports, kept as they were sent." badge={<Count n={inbox?.unread ?? 0} label="unread" />} />
              )}
              <Row href="/dashboard" icon={icon(LayoutDashboard)} label="Dashboard" detail="Your account, plans and tools." />
            </>
          ) : (
            <div className="py-4">
              <p className="text-sm text-[color:var(--ch-text-2)]">Log in to follow players, teams and leagues, like and comment in the Feed, and claim your player page.</p>
              <div className="mt-3 flex gap-2">
                <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
                <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between py-3 border-t border-[color:var(--ch-border)]">
            <span className="text-[15px] font-semibold text-[color:var(--ch-text)]">Theme</span>
            <ThemeToggle />
          </div>
        </Section>

        {isAdmin && (
          <Section title="Admin">
            <Row href="/social-tools" icon={icon(Share2)} label="Swish Social" />
            <Row href="/admin/player-claims" icon={icon(UserCheck)} label="Player claims" badge={<Count n={pendingClaims} label="pending" />} />
            <Row href="/admin/feed-comments" icon={icon(MessageSquareWarning)} label="Comments" badge={<Count n={heldComments} label="waiting" />} />
            <Row href="/admin/coach-access" icon={icon(CreditCard)} label="Coach access" />
            <Row href="/admin/game-times" icon={icon(Clock3)} label="Game times" />
          </Section>
        )}

        {/* What the website keeps in its footer. Apps don't have footers, so it lives here. */}
        <Section title="More">
          {isNativeApp && <Row href="/?welcome" icon={icon(Sparkles)} label="Set up again" detail="Look, leagues, players and notifications." />}
          {isNativeApp && <Row href="/?tour" icon={icon(Signpost)} label="App tour" detail="A quick look at where everything is." />}
          <Row href="/swish-score" icon={icon(Gauge)} label="How Swish Score works" />
          <Row href="/contact-sales" icon={icon(Mail)} label="Contact us" />
          <ExternalRow href="https://www.instagram.com/swishassistant" icon={icon(Instagram)} label="Instagram" detail="@swishassistant" />
          <Row href="/privacy" icon={icon(ShieldCheck)} label="Privacy policy" />
          <Row href="/terms" icon={icon(FileText)} label="Terms of service" />
          <Row href="/cookies" icon={icon(Cookie)} label="Cookie policy" />
          {isNativeApp && usageConfigured && <Row href="/cookies#choices" icon={icon(ChartNoAxesColumn)} label="Share how I use Swish" detail="Turn this on or off." />}
        </Section>
        </div>
        </div>
      </main>
    </div>
  );
}
