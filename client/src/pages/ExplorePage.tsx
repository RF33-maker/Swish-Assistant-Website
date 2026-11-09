import type { ReactNode } from "react";
import { Link } from "wouter";
import {
  BadgeCheck, Camera, ChevronRight, Clock3, CreditCard, Landmark, LayoutDashboard, MessageSquareWarning,
  Newspaper, Share2, SlidersHorizontal, Trophy, UserCheck, Users,
} from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useAuth } from "@/hooks/use-auth";
import { useNavLeagues } from "@/lib/navLeagues";
import { claimEntry, useMyClaim, usePendingClaimCount } from "@/lib/playerClaims";
import { useHeldCommentCount } from "@/lib/feedComments";
import { compactLogoUrl } from "@/lib/compactLogo";
import { isNativeApp } from "@/lib/nativeApp";

/**
 * /explore — the app's fifth tab. Everything that isn't Home, Scores, Ask or
 * the Feed, laid out as a page rather than a slide-out menu: places to explore,
 * the leagues, your account, and (for admins) the back office.
 */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 first:mt-5">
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

function Count({ n, label }: { n: number; label: string }) {
  if (n <= 0) return null;
  return (
    <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-orange-500 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={`${n} ${label}`}>
      {n}
    </span>
  );
}

const SOON = (
  <span className="whitespace-nowrap rounded-full border border-[color:var(--ch-border)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--ch-muted)]">Soon</span>
);

export default function ExplorePage() {
  const { user, isAdmin } = useAuth();
  const { data: leagues = [] } = useNavLeagues();
  const { data: myClaim } = useMyClaim(user?.id);
  const profile = claimEntry(myClaim);
  const { data: pendingClaims = 0 } = usePendingClaimCount(!!user && isAdmin);
  const { data: heldComments = 0 } = useHeldCommentCount(!!user && isAdmin);
  const icon = (Icon: typeof Users) => <Icon className="h-[18px] w-[18px]" aria-hidden="true" />;

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader />
      <main className={`max-w-2xl mx-auto px-4 ${isNativeApp ? "pt-1" : "pt-5"} pb-28`}>
        <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] text-[color:var(--ch-text)]">Explore</h1>

        <Section title="Around Swish">
          <Row href="/players" icon={icon(Users)} label="Players" detail="Find any player's stats, games and profile." />
          <Row href="/feed?view=news" icon={icon(Newspaper)} label="News" detail="Stories and weekend round-ups from the leagues." />
          <Row href="/media" icon={icon(Camera)} label="Media Spotlight" detail="Photos from the photographers who shoot our games." />
          <Row href="/british-basketball-history" icon={icon(Landmark)} label="History" detail="British basketball's past, season by season." badge={SOON} />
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

        <Section title="You">
          {user ? (
            <>
              <Row href="/preferences" icon={icon(SlidersHorizontal)} label="Your preferences" detail="The players, teams and leagues you follow." />
              <Row href={profile.href} icon={icon(BadgeCheck)} label={profile.label} detail="Your own player page, linked to your account." />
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
      </main>
    </div>
  );
}
