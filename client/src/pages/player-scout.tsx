import type { ReactNode } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { PlayerScoutView } from "@/components/prep/PlayerScoutView";
import { useAuth } from "@/hooks/use-auth";
import { isNativeShell } from "@/lib/plus";
import { usePlayerScout } from "@/lib/playerScout";

/**
 * /scout: Swish+ Pro for players. The signed-in player's individual scouting
 * report for their next game: likely matchups by position and minutes, where
 * their strengths meet each matchup's weaknesses and the other way round, and a
 * few cues. The same report goes into their inbox the day before the game.
 *
 * Admins can add ?player=<profile slug> to see what a claimed player sees.
 */

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Your scouting report | Swish Assistant</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <SiteHeader />
      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-8 md:pt-12 pb-20">{children}</main>
    </div>
  );
}

const Note = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mt-8" data-testid="scout-note">
    <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)]">Your scouting report</h1>
    <p className="mt-4 text-[15px] font-semibold text-[color:var(--ch-text)]">{title}</p>
    <div className="mt-1 text-[14px] text-[color:var(--ch-text-2)]">{children}</div>
  </div>
);

export default function PlayerScoutPage() {
  const { user, isLoading: authLoading } = useAuth();
  const asPlayer = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("player");
  const q = usePlayerScout(asPlayer);
  const d = q.data;
  let body: ReactNode;
  if (authLoading || (user && q.isLoading)) {
    body = <div className="mt-8 space-y-3" aria-label="Loading your report"><div className="h-10 w-2/3 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /><div className="h-48 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /></div>;
  } else if (!user) {
    body = <Note title="Sign in first"><Link href={`/auth?next=${encodeURIComponent("/scout")}`} className="font-semibold text-[color:var(--ch-accent)] hover:underline">Sign in</Link> to see your report.</Note>;
  } else if (q.isError || !d) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-loss)]" role="alert">Your report couldn't load. Try again in a minute.</p>;
  } else if (!d.claim) {
    body = <Note title="Claim your player profile">The report is built around your own numbers, so it needs a claimed player profile. Find yourself on the site and claim your profile.</Note>;
  } else if (!d.pro) {
    body = (
      <Note title="Part of Swish+ Pro for players">
        Before every game: who you'll likely match up with, where your strengths meet theirs, and what to watch, every point backed by your numbers and theirs.
        {!isNativeShell() && <div><Link href="/plus/pro-player" className="ch-btn ch-btn-primary h-10 px-5 mt-4 inline-flex">See Swish+ Pro for players</Link></div>}
      </Note>
    );
  } else if (!d.fixture || !d.report) {
    body = <Note title="No game coming up">Your team has no game in the next three weeks. Your report appears here, and in your inbox, the day before the next one.</Note>;
  } else {
    body = <PlayerScoutView report={d.report} />;
  }
  return <Shell>{body}</Shell>;
}
