import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Helmet } from "react-helmet-async";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { RotationTimeline } from "@/components/rotation/RotationTimeline";
import { StintCard } from "@/components/rotation/StintCard";
import { useRotationScout, type RotationScout, type RotationScoutParams } from "@/lib/rotationScout";

/**
 * /rotation-scout?player=<player id>&opponent=<team id>&league=<competition id>[&n=15]
 *
 * First pass of rotation-based scouting: when the player usually plays, which
 * opposing group is usually out there at those times, how that group defends,
 * and the player's likely matchup inside it. Swish+ Pro and admins
 * (server/rotationScoutService.ts).
 */

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <Helmet>
        <title>Rotation scout | Swish Assistant</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <SiteHeader />
      <main className="max-w-4xl mx-auto px-4 md:px-6 pt-8 md:pt-12 pb-20">{children}</main>
    </div>
  );
}

function readParams(): RotationScoutParams | null {
  if (typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  const player = q.get("player"), opponent = q.get("opponent"), league = q.get("league");
  return player && opponent && league ? { player, opponent, league, n: Number(q.get("n")) || 15 } : null;
}

function Picker() {
  const [v, setV] = useState({ player: "", opponent: "", league: "" });
  const go = () => {
    const q = new URLSearchParams(v);
    window.location.search = q.toString();
  };
  return (
    <form className="mt-6 grid gap-3 max-w-lg" onSubmit={(e) => (e.preventDefault(), go())}>
      {(["player", "opponent", "league"] as const).map((k) => (
        <label key={k} className="grid gap-1 text-[13px] text-[color:var(--ch-text-2)]">
          {k === "player" ? "Player id" : k === "opponent" ? "Opponent team id" : "Competition id (comma-separate several)"}
          <input
            className="h-10 rounded-lg border border-[color:var(--ch-border-strong)] bg-[color:var(--ch-surface)] px-3 text-[14px] text-[color:var(--ch-text)]"
            value={v[k]}
            onChange={(e) => setV({ ...v, [k]: e.target.value.trim() })}
          />
        </label>
      ))}
      <button type="submit" className="ch-btn ch-btn-primary h-10 px-5 w-fit">Build the scout</button>
    </form>
  );
}

export function RotationScoutView({ data }: { data: RotationScout }) {
  return (
    <div>
      <p className="text-[12px] font-bold uppercase tracking-wide text-[color:var(--ch-accent)]">Rotation scout</p>
      <h1 className="mt-1 ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2.1rem] md:text-[3rem] text-[color:var(--ch-text)]">
        {data.player.name} <span className="text-[color:var(--ch-muted)]">v</span> {data.opponent.name}
      </h1>
      <p className="mt-3 text-[14px] text-[color:var(--ch-text-2)] max-w-2xl">
        When you usually play, who {data.opponent.name} usually has on court at those times, and how that group defends. From your last{" "}
        {data.games.mine} games (you played {data.games.myPlayed}) and their last {data.games.theirs}.
      </p>

      <section className="mt-8" aria-labelledby="rot-timeline">
        <h2 id="rot-timeline" className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--ch-text)]">Who's on with you</h2>
        <p className="mt-0.5 mb-4 text-[12.5px] text-[color:var(--ch-text-2)]">One square a minute. Their players are ordered by how much they overlap your usual minutes.</p>
        <RotationTimeline data={data} />
      </section>

      <section className="mt-10" aria-labelledby="rot-stints">
        <h2 id="rot-stints" className="text-[13px] font-bold uppercase tracking-wide text-[color:var(--ch-text)]">Your stints</h2>
        {data.windows.length ? (
          <div className="mt-4 space-y-5">
            {data.windows.map((c) => (
              <StintCard key={c.window.fromSlot} card={c} data={data} />
            ))}
          </div>
        ) : (
          <p className="mt-2 text-[14px] text-[color:var(--ch-text-2)]">You don't have a minute of the game you're on court for at least half the time yet, so there's no usual stint to scout.</p>
        )}
      </section>

      {data.caveats.length > 0 && (
        <section className="mt-10 text-[12px] text-[color:var(--ch-text-2)]">
          <h2 className="font-semibold text-[color:var(--ch-text)]">About these numbers</h2>
          <ul className="mt-1 list-disc pl-5 space-y-0.5">
            {data.caveats.map((c) => <li key={c}>{c}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function RotationScoutPage() {
  const { user, isLoading } = useAuth();
  const params = readParams();
  const q = useRotationScout(params);
  let body: ReactNode;
  if (isLoading || (user && params && q.isLoading)) {
    body = <div className="space-y-3" aria-label="Loading"><div className="h-10 w-2/3 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /><div className="h-64 rounded-xl bg-[color:var(--ch-surface-2)] animate-pulse" /></div>;
  } else if (!user) {
    body = <p className="text-[14px]"><Link href={`/auth?next=${encodeURIComponent("/rotation-scout" + window.location.search)}`} className="font-semibold text-[color:var(--ch-accent)] hover:underline">Sign in</Link> to see the rotation scout.</p>;
  } else if (!params) {
    body = (<><h1 className="ch-display uppercase font-bold text-[2.1rem] text-[color:var(--ch-text)]">Rotation scout</h1><Picker /></>);
  } else if (q.isError || !q.data) {
    body = <p className="text-[14px] text-[color:var(--ch-loss)]" role="alert">{(q.error as Error)?.message || "The scout couldn't load."}</p>;
  } else {
    body = <RotationScoutView data={q.data} />;
  }
  return <Shell>{body}</Shell>;
}
