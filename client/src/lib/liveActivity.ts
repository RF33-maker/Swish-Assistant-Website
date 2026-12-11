import { useCallback, useEffect, useState } from "react";
import { registerPlugin } from "@capacitor/core";
import { supabase } from "@/lib/supabase";
import { isNativeApp } from "@/lib/nativeApp";
import { clubDisplayName } from "@shared/teamIdentity";
import { competitionTag, teamCode } from "@shared/gameAlerts";

/**
 * "Follow live": one game's score on the lock screen and in the Dynamic Island.
 *
 * The app starts the Live Activity (ios/App/App/LiveActivityPlugin.swift) and
 * saves its push token with register_live_activity; the server
 * (server/liveActivities.ts) then sends each score change through Apple's push
 * service, and ends it a while after full time.
 */

type StartOptions = {
  gameKey: string;
  homeName: string;
  awayName: string;
  homeCode: string;
  awayCode: string;
  league?: string | null;
  /** A logo as PNG base64 (the cut-out drawn here) or, failing that, its https address. */
  homeLogo?: string;
  awayLogo?: string;
  homeLogoUrl?: string;
  awayLogoUrl?: string;
  /** The game page's banner colours, as "#rrggbb". */
  homeColor?: string;
  awayColor?: string;
  homeScore?: number;
  awayScore?: number;
  period?: string;
  status?: string;
};

const LiveActivity = registerPlugin<{
  isAvailable(): Promise<{ available: boolean }>;
  active(): Promise<{ gameKeys: string[] }>;
  start(o: StartOptions): Promise<{ token: string; gameKey: string }>;
  end(o: { gameKey?: string }): Promise<void>;
  addListener(event: "token", cb: (e: { token: string; gameKey: string }) => void): Promise<{ remove: () => void }>;
}>("LiveActivity");

const Device = registerPlugin<{ pushEnvironment(): Promise<{ environment: "development" | "production" }> }>("Device");

async function saveToken(gameKey: string, token: string) {
  const { environment } = await Device.pushEnvironment().catch(() => ({ environment: "production" as const }));
  const { error } = await supabase.rpc("register_live_activity", { p_token: token, p_game_key: gameKey, p_environment: environment });
  if (error) console.error("[live activity] saving the token failed", error);
}

let listening = false;
function listenForNewTokens() {
  if (listening) return;
  listening = true;
  void LiveActivity.addListener("token", ({ token, gameKey }) => void saveToken(gameKey, token));
}

export type LiveGame = {
  gameKey: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  state: "live" | "final" | "upcoming";
  competitionName?: string | null;
  /** The logos the game screen shows: a data: URL (white backdrop cut out) or an address. */
  homeLogo?: string | null;
  awayLogo?: string | null;
  /** The game page's banner colours (team primaries darkened for white text). */
  homeColor?: string | null;
  awayColor?: string | null;
};

/** The plugin takes a logo as base64 PNG or as an https address. */
function logoFields(side: "home" | "away", logo: string | null | undefined): Partial<StartOptions> {
  if (!logo) return {};
  const png = /^data:image\/png;base64,/.exec(logo);
  if (png) return { [`${side}Logo`]: logo.slice(png[0].length) };
  if (logo.startsWith("https://")) return { [`${side}LogoUrl`]: logo };
  return {};
}

/** Whether this game can be followed live here, whether it is, and a switch. */
export function useLiveActivity(game: LiveGame) {
  const [available, setAvailable] = useState(false);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isNativeApp || game.state === "final") return;
    let cancelled = false;
    void (async () => {
      const [{ available }, { gameKeys }] = await Promise.all([
        LiveActivity.isAvailable().catch(() => ({ available: false })),
        LiveActivity.active().catch(() => ({ gameKeys: [] as string[] })),
      ]);
      if (cancelled) return;
      setAvailable(available);
      setOn(gameKeys.includes(game.gameKey));
    })();
    return () => {
      cancelled = true;
    };
  }, [game.gameKey, game.state]);

  const toggle = useCallback(async () => {
    setBusy(true);
    try {
      if (on) {
        await LiveActivity.end({ gameKey: game.gameKey });
        setOn(false);
        return;
      }
      listenForNewTokens();
      // The feed's short codes, as the alerts use them.
      const { data: sides } = await supabase.from("team_stats").select("side, code").eq("game_key", game.gameKey);
      const codeOf = (side: string) => (sides ?? []).find((r: { side: string | number }) => String(r.side) === side)?.code ?? null;
      const live = game.state === "live";
      const { token } = await LiveActivity.start({
        gameKey: game.gameKey,
        homeName: clubDisplayName(game.homeTeam),
        awayName: clubDisplayName(game.awayTeam),
        homeCode: teamCode(game.homeTeam, codeOf("1")),
        awayCode: teamCode(game.awayTeam, codeOf("2")),
        league: competitionTag(game.competitionName),
        ...logoFields("home", game.homeLogo),
        ...logoFields("away", game.awayLogo),
        ...(game.homeColor ? { homeColor: game.homeColor } : {}),
        ...(game.awayColor ? { awayColor: game.awayColor } : {}),
        homeScore: live ? game.homeScore ?? 0 : 0,
        awayScore: live ? game.awayScore ?? 0 : 0,
        period: live ? "Live" : "Tip-off soon",
        status: live ? "live" : "scheduled",
      });
      await saveToken(game.gameKey, token);
      setOn(true);
    } catch (e) {
      console.error("[live activity]", e);
    } finally {
      setBusy(false);
    }
  }, [on, game]);

  return { available: available && game.state !== "final", on, busy, toggle };
}
