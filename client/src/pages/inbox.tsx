import type { ReactNode } from "react";
import { Link, useRoute } from "wouter";
import { Helmet } from "react-helmet-async";
import { ChevronLeft } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { TeamLogo } from "@/components/TeamLogo";
import { Tips, TopFive } from "@/components/prep/TopFive";
import { PlayerScoutView } from "@/components/prep/PlayerScoutView";
import { useAuth } from "@/hooks/use-auth";
import { useTeamBranding } from "@/hooks/useTeamBranding";
import { useReadableTeamColor } from "@/hooks/useReadableColor";
import { useScoutRoster } from "@/hooks/useScoutRoster";
import { useAfterGame, useInbox, useInboxItem, useTipVotes, useVoteTip, type InboxItem, type InboxListItem } from "@/lib/inbox";
import { AI_TIPS_NOTE, fixtureWhen, tipList } from "@/lib/prep";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * /inbox: the inbox in the app. Swish+ Pro for players' Wednesday prep (the
 * next opponent's top five) and their individual scouting report (the day
 * before each game) land here (server/prep, server/inbox.ts), kept as they were
 * sent. /inbox/:id opens one, which marks it read.
 */

const sentOn = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>{title} | Swish Assistant</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <SiteHeader />
      <main className="max-w-3xl mx-auto px-4 md:px-6 pt-8 md:pt-12 pb-20">{children}</main>
    </div>
  );
}

function SignInFirst() {
  return (
    <p className="mt-8 text-[14px] text-[color:var(--ch-text-2)]">
      <Link href={`/auth?next=${encodeURIComponent("/inbox")}`} className="font-semibold text-[color:var(--ch-accent)] underline-offset-2 hover:underline">Sign in</Link> to see your inbox.
    </p>
  );
}

function Row({ item }: { item: InboxListItem }) {
  const unread = !item.read_at;
  return (
    <li className="border-b border-[color:var(--ch-border)]">
      <Link href={`/inbox/${item.id}`} className="flex gap-3 py-3.5 group" data-testid="inbox-row">
        <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: unread ? "var(--ch-accent)" : "transparent" }} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className={`text-[15px] leading-snug text-[color:var(--ch-text)] group-hover:underline underline-offset-2 ${unread ? "font-semibold" : ""}`}>{item.title}</span>
            <span className="shrink-0 text-[12px] tabular-nums text-[color:var(--ch-text-2)]">{sentOn(item.created_at)}</span>
          </span>
          {item.summary && <span className="mt-0.5 block text-[13.5px] text-[color:var(--ch-text-2)]">{item.summary}</span>}
          {unread && <span className="sr-only">Unread</span>}
        </span>
      </Link>
    </li>
  );
}

export default function InboxPage() {
  const { user, isLoading: authLoading } = useAuth();
  const inbox = useInbox();
  let body: ReactNode;
  if (authLoading || (user && inbox.isLoading)) {
    body = <div className="mt-8 space-y-3" aria-label="Loading your inbox">{[0, 1, 2].map((i) => <div key={i} className="h-14 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" />)}</div>;
  } else if (!user) {
    body = <SignInFirst />;
  } else if (inbox.isError || !inbox.data) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-loss)]" role="alert">Your inbox couldn't load. Try again in a minute.</p>;
  } else if (!inbox.data.items.length) {
    body = (
      <div className="mt-8" data-testid="inbox-empty">
        <p className="text-[15px] font-semibold text-[color:var(--ch-text)]">Nothing here yet</p>
        <p className="mt-1 text-[14px] text-[color:var(--ch-text-2)]">
          With Swish+ Pro on your claimed player profile, your individual scouting report lands here the day before every game: who you'll likely match up with and where you have the edge.
        </p>
      </div>
    );
  } else {
    body = <ul className="mt-6 border-t border-[color:var(--ch-border-strong)]" data-testid="inbox-list">{inbox.data.items.map((i) => <Row key={i.id} item={i} />)}</ul>;
  }
  return (
    <Shell title="Inbox">
      <header className="ch-rise">
        <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)]">Inbox</h1>
        {!!inbox.data?.unread && <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">{inbox.data.unread} unread</p>}
      </header>
      {body}
    </Shell>
  );
}

function PrepItem({ item }: { item: Extract<InboxItem, { kind: "prep" }> }) {
  const b = item.body;
  const roster = useScoutRoster(b.leagueId, b.opponent);
  const { primaryColor } = useTeamBranding({ teamName: b.teamName ?? "", leagueId: b.leagueId, enabled: !!b.teamName });
  const color = b.teamName ? primaryColor : "var(--ch-accent)";
  const readable = useReadableTeamColor(b.teamName ? primaryColor : null);
  const accent = b.teamName ? readable.body : "var(--ch-accent)";
  const played = new Date(b.matchtime).getTime() < Date.now() - 3 * 3_600_000;
  const day = new Date(b.matchtime).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

  // Votes on the cues (Useful / Not for me), once the votes table exists.
  const votes = useTipVotes(item.id);
  const vote = useVoteTip(item.id);
  const canVote = !!votes.data?.enabled && [...b.players.flatMap((p) => tipList(p.tips)), ...tipList(b.teamTips)].some((t) => t.key);
  const voting = canVote
    ? { votes: votes.data!.votes, onVote: (subject: string, tipKey: string, v: 1 | -1 | 0) => vote.mutate({ subject, tipKey, vote: v }) }
    : undefined;

  // After the game: each of the five in that game, against what the prep said.
  const afterGame = useAfterGame(item.id, played);
  const after = afterGame.data?.played ? new Map(afterGame.data.players.map((p) => [p.name, p])) : undefined;
  return (
    <article data-testid="inbox-prep">
      <header className="mt-5 ch-rise">
        <div className="text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ color: accent }}>
          Your prep for {day}{b.competition ? ` · ${b.competition}` : ""}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <TeamLogo teamName={b.opponent} leagueId={b.leagueId} size="lg" className="!w-14 !h-14 object-contain" />
          <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)] min-w-0">{clubDisplayName(b.opponent)}</h1>
        </div>
        <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">
          {b.home ? "Home" : "Away"} · {fixtureWhen(b.matchtime)} · They're {b.record}
        </p>
      </header>

      <section className="mt-8">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="ch-section-title">Their top five</h2>
          <span className="text-[12px] text-[color:var(--ch-text-2)]">{after ? "With how each did in the game" : "Top scorers on their roster that week"}</span>
        </div>
        <div className="mt-3">
          <TopFive players={b.players} roster={roster.data?.roster ?? []} color={color} voting={voting} after={after} />
        </div>
        {voting && (
          <p className="mt-3 text-[12.5px] text-[color:var(--ch-text-2)]" data-testid="prep-vote-hint">
            Mark each cue Useful or Not for me. We use your votes to make the cues better.
          </p>
        )}
        {vote.isError && <p className="mt-2 text-[12.5px] text-[color:var(--ch-loss)]" role="alert">That vote didn't save. Try again.</p>}
      </section>

      {b.teamTips?.length ? (
        <section className="mt-8">
          <h2 className="ch-section-title">Playing the team</h2>
          <div className="mt-3"><Tips tips={b.teamTips} subject="team" voting={voting} testId="inbox-team-tips" /></div>
        </section>
      ) : null}

      <div className="mt-6">
        {played ? (
          <Link href={`/game/${encodeURIComponent(b.gameKey)}`} className="ch-btn ch-btn-primary h-10 px-5 inline-flex">See how the game went</Link>
        ) : (
          <Link href="/prep" className="ch-btn ch-btn-primary h-10 px-5 inline-flex">Open the full report</Link>
        )}
      </div>

      <p className="mt-8 border-t border-[color:var(--ch-border)] pt-4 text-[12.5px] text-[color:var(--ch-text-2)]">
        Sent {sentOn(item.created_at)}, from {b.gamesAnalysed} game{b.gamesAnalysed === 1 ? "" : "s"}
        {b.dataThrough ? ` through ${new Date(b.dataThrough).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : ""}.
        {b.comparedWith ? ` ${b.comparedWith}` : ""}
        {b.tipsBy === "ai" ? ` ${AI_TIPS_NOTE}` : ""}
      </p>
    </article>
  );
}

export function InboxItemPage() {
  const [, params] = useRoute("/inbox/:id");
  const { user, isLoading: authLoading } = useAuth();
  const item = useInboxItem(params?.id ?? null);
  let body: ReactNode;
  if (authLoading || (user && item.isLoading)) {
    body = <div className="mt-8 space-y-3" aria-label="Loading"><div className="h-10 w-2/3 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /><div className="h-40 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /></div>;
  } else if (!user) {
    body = <SignInFirst />;
  } else if ((item.error as any)?.status === 404) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-text-2)]">That message isn't in your inbox.</p>;
  } else if (item.isError || !item.data) {
    body = <p className="mt-8 text-[14px] text-[color:var(--ch-loss)]" role="alert">That message couldn't load. Try again in a minute.</p>;
  } else {
    body = item.data.kind === "player_scout" ? <PlayerScoutView report={item.data.body} sentAt={item.data.created_at} /> : <PrepItem item={item.data} />;
  }
  return (
    <Shell title={item.data?.title ?? "Inbox"}>
      <Link href="/inbox" className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-[color:var(--ch-text-2)] hover:text-[color:var(--ch-text)]">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Inbox
      </Link>
      {body}
    </Shell>
  );
}
