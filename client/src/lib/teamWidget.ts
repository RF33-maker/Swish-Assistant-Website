import { useEffect, useState } from "react";
import { registerPlugin } from "@capacitor/core";
import { useAuth } from "@/hooks/use-auth";
import { useFollows } from "@/lib/follows";
import { isNativeApp, SITE_ORIGIN } from "@/lib/nativeApp";
import { extractTeamColors } from "@/lib/colorExtractor";
import { ensureContrast } from "@/lib/colorContrast";
import { clubDisplayName } from "@shared/teamIdentity";

/**
 * The home-screen Team widget (ios/App/GameActivity/TeamWidget.swift) offers
 * the teams you follow. This hands it that list, with each team's colour as
 * the game page draws it, whenever your follows load or change. The widget
 * fetches the numbers itself from /api/public/widget/team.
 */

interface WidgetTeam {
  key: string;
  label: string;
  /** The picker's name: the club's name, with "Women" for a women's side. */
  title: string;
  leagueId?: string;
  color?: string;
}

const TeamWidget = registerPlugin<{
  setTeams(options: { teams: WidgetTeam[]; apiBase?: string }): Promise<{ count: number }>;
}>("TeamWidget");

const PRODUCTION = "https://swishassistant.com";

/** The team's colour, made dark enough for white text on top (as the game page's banner). */
async function colourFor(label: string, leagueId: string | null): Promise<string | undefined> {
  if (!leagueId) return undefined;
  try {
    const c = await extractTeamColors(label, leagueId);
    return c?.primary ? ensureContrast(c.primary, "#ffffff", 3) : undefined;
  } catch {
    return undefined;
  }
}

/** "Gloucester City Kings Senior Men" → "Gloucester City Kings"; a "-women" follow → "Valur Women". */
function pickerTitle(label: string, key: string): string {
  const name = clubDisplayName(label).replace(/\s+Senior\s+Men(?=\s+I{2,3}\b)/i, "");
  return /-women$/.test(key) && !/\bwomen\b/i.test(name) ? `${name} Women` : name;
}

export function TeamWidgetSync() {
  const { user, isLoading: loading } = useAuth();
  const { data: follows } = useFollows();
  const [lastSent, setLastSent] = useState<string | null>(null);

  useEffect(() => {
    if (!isNativeApp || loading) return;
    let cancelled = false;
    const teams = user ? (follows ?? []).filter((f) => f.kind === "team") : [];
    if (user && !follows) return;
    (async () => {
      const list: WidgetTeam[] = await Promise.all(
        teams.map(async (f) => ({
          key: f.key,
          label: f.label,
          title: pickerTitle(f.label, f.key),
          ...(f.league_id ? { leagueId: f.league_id } : {}),
          ...(await colourFor(f.label, f.league_id).then((color) => (color ? { color } : {}))),
        })),
      );
      const signature = JSON.stringify(list);
      if (cancelled || signature === lastSent) return;
      await TeamWidget.setTeams({ teams: list, ...(SITE_ORIGIN !== PRODUCTION ? { apiBase: SITE_ORIGIN } : {}) }).catch(() => undefined);
      if (!cancelled) setLastSent(signature);
    })();
    return () => {
      cancelled = true;
    };
  }, [user, loading, follows, lastSent]);

  return null;
}
