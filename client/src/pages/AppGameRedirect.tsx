import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { supabase } from "@/lib/supabase";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * The app's /game/<key>. Widgets, alerts and old links all use this short form.
 * The app has one game view, the one inside a competition's page (what Scores
 * opens), so this only looks up the game's competition and goes there. The
 * website's older standalone game page is never shown in the app.
 */
export default function AppGameRedirect() {
  const params = useParams<{ gameKey: string }>();
  const gameKey = params.gameKey ? decodeURIComponent(params.gameKey) : "";
  const [, navigate] = useLocation();
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: game } = await supabase.from("game_schedule").select("league_id").eq("game_key", gameKey).maybeSingle();
      const leagueId = (game as { league_id: string | null } | null)?.league_id;
      const { data: comp } = leagueId
        ? await supabase.from("competitions").select("slug").eq("league_id", leagueId).maybeSingle()
        : { data: null };
      const slug = (comp as { slug: string | null } | null)?.slug;
      if (cancelled) return;
      if (!slug) {
        setMissing(true);
        return;
      }
      // Keep ?tab= and ?player= so a tapped alert still opens the right tab.
      navigate(`/competition/${slug}/game/${encodeURIComponent(gameKey)}${window.location.search}`, { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [gameKey, navigate]);

  if (missing) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-base font-semibold text-[color:var(--ch-text)]">We couldn't find this game.</p>
        <Link href="/scores" className="ch-btn ch-btn-primary h-10 px-5 inline-flex items-center">Go to Scores</Link>
      </div>
    );
  }
  return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <SwishLoader label="Opening game" />
    </div>
  );
}
