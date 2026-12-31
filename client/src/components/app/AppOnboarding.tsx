import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Bell, Check, ChevronLeft, Radio, Search, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/components/ThemeProvider";
import { toast } from "@/hooks/use-toast";
import { findFollow, useFollows, useToggleFollow, type NewFollow } from "@/lib/follows";
import { useLeagueDirectory } from "@/lib/leagueDirectory";
import type { LeagueOption } from "@/lib/leagueKeys";
import { playerFollowFor, searchPlayers, suggestedPlayers, type PlayerChoice } from "@/lib/playerChoices";
import { appOnboardingQueued, finishAppOnboarding } from "@/lib/appOnboarding";
import { getPushPermission, enablePush, openAppSettings, type PushPermission } from "@/lib/push";
import { useNotificationSettings, useSaveNotificationSettings } from "@/lib/notificationSettings";
import { track } from "@/lib/usage";
import { storeChoice, usageConfigured } from "@/lib/usageConsent";
import { USAGE_TEXT, USAGE_TITLE, UsageAnswers, UsagePoints } from "@/components/app/AppUsagePrompt";
import { SwishLoader } from "@/components/ui/swish-loader";
import { clubDisplayName } from "@shared/teamIdentity";
import SwishMark from "@/assets/swish-mark-512.png";

/**
 * The app's first-run setup, over Home after a first sign-in (lib/appOnboarding.ts):
 *
 *   welcome → light or dark → leagues → players → usage → notifications
 *
 * Usage ("may we count how you use Swish?") shows only once usage analytics
 * is in the build (lib/usageConsent.ts).
 *
 * Each pick is saved as it's made (follows, theme), so leaving half way keeps
 * what was chosen. The last screen plays example alerts built from the picks,
 * then asks iOS for permission; saying yes also turns on full-time scores for
 * the leagues picked. When it closes, the Home walkthrough (AppTour) starts.
 *
 * `?welcome` on Home runs it again (Explore › More › Set up again). App only:
 * the website never mounts it.
 */

type Step = "welcome" | "theme" | "leagues" | "players" | "usage" | "alerts";
const STEPS: Step[] = ["welcome", "theme", "leagues", "players", ...(usageConfigured ? (["usage"] as const) : []), "alerts"];

export default function AppOnboarding() {
  const { user } = useAuth();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open || location !== "/") return;
    const asked = new URLSearchParams(window.location.search).has("welcome");
    if (!asked && (!user || !appOnboardingQueued())) return;
    if (asked) window.history.replaceState(window.history.state, "", "/");
    // Waits for the opening to hand over to Home.
    const root = document.documentElement;
    const start = () => {
      if (root.classList.contains("app-intro-open")) return;
      observer.disconnect();
      setOpen(true);
    };
    const observer = new MutationObserver(start);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    start();
    return () => observer.disconnect();
  }, [open, user, location]);

  if (!open) return null;
  return (
    <Onboarding
      onDone={() => {
        finishAppOnboarding({ signedIn: !!user });
        setOpen(false);
        window.scrollTo({ top: 0 });
      }}
    />
  );
}

function Onboarding({ onDone }: { onDone: () => void }) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const step: Step = STEPS[index];
  // What was picked on the leagues screen, for the players and alerts screens.
  const [leagueKeys, setLeagueKeys] = useState<string[]>([]);
  const [players, setPlayers] = useState<PlayerChoice[]>([]);
  const scroller = useRef<HTMLDivElement>(null);

  const go = (to: number) => {
    setDirection(to > index ? 1 : -1);
    setIndex(to);
    scroller.current?.scrollTo({ top: 0 });
  };
  const next = () => (index < STEPS.length - 1 ? go(index + 1) : finish(true));
  const back = () => index > 0 && go(index - 1);
  const finish = (completed: boolean) => {
    track("setup_finished", { completed, last_step: step });
    onDone();
  };
  const skip = () => {
    // Skipping past the question is a no.
    if (step === "usage") storeChoice("essential");
    finish(false);
  };

  useEffect(() => {
    document.documentElement.classList.add("onboarding-open");
    return () => document.documentElement.classList.remove("onboarding-open");
  }, []);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Set up Swish Assistant"
      className="sa-pro onb fixed inset-0 z-[92] flex flex-col bg-[color:var(--ch-bg)] text-[color:var(--ch-text)]"
    >
      {step !== "welcome" && (
        <div className="clear-clock [--pad:16px] relative z-10 shrink-0 px-4" style={{ paddingTop: "calc(env(safe-area-inset-top) + 10px)" }}>
          <div className="flex h-10 items-center gap-3">
            <button type="button" onClick={back} aria-label="Back" className="-ml-1.5 grid h-10 w-10 place-items-center rounded-full text-[color:var(--ch-text)]">
              <ChevronLeft className="h-6 w-6" />
            </button>
            <div className="flex flex-1 gap-1.5" role="img" aria-label={`Step ${index} of ${STEPS.length - 1}`}>
              {STEPS.slice(1).map((s, i) => (
                <span key={s} className="h-1 flex-1 overflow-hidden rounded-full bg-[color:var(--ch-border)]">
                  <span className="onb-progress block h-full rounded-full bg-[color:var(--ch-accent)]" style={{ transform: `scaleX(${i < index ? 1 : 0})` }} />
                </span>
              ))}
            </div>
            <button type="button" onClick={skip} className="h-10 px-1 text-[14px] font-medium text-[color:var(--ch-muted)]">
              Skip
            </button>
          </div>
        </div>
      )}

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div key={step} className={`onb-step ${direction === 1 ? "onb-step--fwd" : "onb-step--back"} mx-auto flex min-h-full w-full max-w-[480px] flex-col px-6`}>
          {step === "welcome" && <Welcome onNext={next} />}
          {step === "theme" && <ThemeStep onNext={next} />}
          {step === "leagues" && <LeaguesStep picked={leagueKeys} onPicked={setLeagueKeys} onNext={next} />}
          {step === "players" && <PlayersStep leagueKeys={leagueKeys} onPicked={setPlayers} onNext={next} />}
          {step === "usage" && <UsageStep onNext={next} />}
          {step === "alerts" && <AlertsStep leagueKeys={leagueKeys} players={players} onDone={() => finish(true)} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// ── Shared bits ───────────────────────────────────────────────────────────

function Title({ title, text }: { title: string; text: ReactNode }) {
  return (
    <div className="pt-6">
      <h1 className="ch-display text-[30px] font-bold leading-[1.05] tracking-tight">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[color:var(--ch-text-2)]">{text}</p>
    </div>
  );
}

/** The button pinned to the bottom, over a fade so content scrolls under it. */
function Footer({ children }: { children: ReactNode }) {
  return (
    <div
      className="onb-footer sticky bottom-0 z-10 -mx-6 mt-auto px-6 pt-8"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
    >
      {children}
    </div>
  );
}

function Primary({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="ch-btn ch-btn-primary h-[52px] w-full justify-center rounded-2xl text-[16px] font-semibold disabled:opacity-60">
      {children}
    </button>
  );
}

function Secondary({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="mt-2 h-11 w-full text-[15px] font-medium text-[color:var(--ch-text-2)]">
      {children}
    </button>
  );
}

function Picked({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`onb-check absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-[color:var(--ch-accent)] ring-2 ring-[color:var(--ch-bg)] ${on ? "is-on" : ""}`}
    >
      <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />
    </span>
  );
}

// ── 1. Welcome ────────────────────────────────────────────────────────────

const PROMISES = [
  { icon: Radio, title: "Live scores", text: "Every game as it happens, with box scores and play-by-play." },
  { icon: BarChart3, title: "Stats that go deeper", text: "Players, teams and lineups across every league we cover." },
  { icon: Bell, title: "Alerts that matter", text: "Know the moment your team wins or your player goes off." },
];

function Welcome({ onNext }: { onNext: () => void }) {
  return (
    <>
      <div aria-hidden="true" className="onb-welcome-glow pointer-events-none absolute inset-x-0 top-0 h-[55vh]" />
      <div className="relative flex flex-1 flex-col" style={{ paddingTop: "calc(env(safe-area-inset-top) + 13vh)" }}>
        <img src={SwishMark} alt="" width={84} height={84} draggable={false} className="onb-welcome-mark h-[84px] w-[84px] select-none" />
        <h1 className="onb-rise ch-display mt-6 text-[38px] font-bold leading-[1] tracking-tight" style={{ animationDelay: "120ms" }}>
          Welcome to
          <br />
          Swish Assistant
        </h1>
        <p className="onb-rise mt-3 text-[16px] leading-relaxed text-[color:var(--ch-text-2)]" style={{ animationDelay: "220ms" }}>
          British basketball, all in one place. Let's set it up around the leagues and players you care about.
        </p>
        <ul className="mt-9 space-y-5">
          {PROMISES.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="onb-rise flex items-start gap-4" style={{ animationDelay: `${380 + i * 110}ms` }}>
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[color:var(--ch-accent-soft)] text-[color:var(--ch-accent)]">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-[16px] font-semibold">{title}</span>
                <span className="block text-[14px] leading-snug text-[color:var(--ch-text-2)]">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <Footer>
          <div className="onb-rise" style={{ animationDelay: "760ms" }}>
            <Primary onClick={onNext}>Get started</Primary>
          </div>
        </Footer>
      </div>
    </>
  );
}

// ── 2. Light or dark ──────────────────────────────────────────────────────

function ThemeStep({ onNext }: { onNext: () => void }) {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <Title title="Light or dark?" text="Pick the look you like. You can switch any time in Explore." />
      <div className="mt-8 grid grid-cols-2 gap-4" role="radiogroup" aria-label="Appearance">
        {(["light", "dark"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={theme === t}
            onClick={() => setTheme(t)}
            className="group flex flex-col items-center gap-3"
          >
            <span className={`onb-theme-frame relative block w-full rounded-[26px] p-1.5 transition-shadow ${theme === t ? "is-on" : ""}`}>
              <ThemePreview dark={t === "dark"} />
            </span>
            <span className="flex items-center gap-2 text-[15px] font-semibold">
              <span
                aria-hidden="true"
                className={`grid h-5 w-5 place-items-center rounded-full border-2 transition-colors ${
                  theme === t ? "border-[color:var(--ch-accent)] bg-[color:var(--ch-accent)]" : "border-[color:var(--ch-border-strong)]"
                }`}
              >
                {theme === t && <Check className="h-3 w-3 text-white" strokeWidth={3.5} />}
              </span>
              {t === "light" ? "Light" : "Dark"}
            </span>
          </button>
        ))}
      </div>
      <Footer>
        <Primary onClick={onNext}>Continue</Primary>
      </Footer>
    </>
  );
}

/** A small drawing of the app's Home in one theme: header, a score, two stat rows, the tab bar. */
function ThemePreview({ dark }: { dark: boolean }) {
  const c = dark
    ? { bg: "#08090b", surface: "#111317", line: "#23272f", text: "#e8eaee", soft: "#3a404b" }
    : { bg: "#f5f6f8", surface: "#ffffff", line: "#e5e7eb", text: "#0b1220", soft: "#cfd4dc" };
  const bar = (w: string, color = c.soft, h = 5) => <span className="block rounded-full" style={{ width: w, height: h, background: color }} />;
  return (
    <span className="flex aspect-[9/16] w-full flex-col overflow-hidden rounded-[20px] text-left" style={{ background: c.bg, border: `1px solid ${c.line}` }}>
      <span className="flex items-center gap-1.5 px-3 pt-3">
        <img src={SwishMark} alt="" className="h-4 w-4" />
        {bar("40%", c.text, 5)}
      </span>
      <span className="mx-3 mt-3 block rounded-xl p-2.5" style={{ background: c.surface, border: `1px solid ${c.line}` }}>
        <span className="flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: "#f97316" }} />
            {bar("28px", c.text, 4)}
          </span>
          <span className="text-[11px] font-bold" style={{ color: c.text }}>88</span>
        </span>
        <span className="mt-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <span className="h-3.5 w-3.5 rounded-full" style={{ background: dark ? "#60a5fa" : "#2563eb" }} />
            {bar("24px", c.soft, 4)}
          </span>
          <span className="text-[11px] font-bold" style={{ color: c.soft }}>81</span>
        </span>
      </span>
      <span className="mx-3 mt-3 space-y-2">
        {[70, 52, 61].map((w) => (
          <span key={w} className="flex items-center gap-2">
            <span className="h-5 w-5 shrink-0 rounded-full" style={{ background: c.soft }} />
            {bar(`${w}%`)}
          </span>
        ))}
      </span>
      <span className="mt-auto flex justify-around px-3 pb-2.5 pt-2" style={{ borderTop: `1px solid ${c.line}` }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i === 0 ? "#f97316" : c.soft }} />
        ))}
      </span>
    </span>
  );
}

// ── 3. Leagues ────────────────────────────────────────────────────────────

/** Picks shown at once and saved to the account as they're made. */
function useFollowPicker(kind: "league" | "player") {
  const { user } = useAuth();
  const { data: follows = [], isFetched } = useFollows();
  const toggle = useToggleFollow();
  const [local, setLocal] = useState<Map<string, NewFollow>>(new Map());
  const [seeded, setSeeded] = useState(!user);

  // Starts from what the account already follows (a second phone, or a replay).
  useEffect(() => {
    if (seeded || !isFetched) return;
    setLocal(new Map(follows.filter((f) => f.kind === kind).map((f) => [f.key, f])));
    setSeeded(true);
  }, [seeded, isFetched, follows, kind]);

  const isOn = (key: string, ids: string[] = []) =>
    local.has(key) || (kind === "player" && ids.length > 0 && Array.from(local.values()).some((f) => f.player_ids?.some((id) => ids.includes(id))));

  const set = (key: string, follow: NewFollow | null) =>
    setLocal((m) => {
      const n = new Map(m);
      if (follow) n.set(key, follow);
      else n.delete(key);
      return n;
    });

  const flip = async (key: string, make: () => NewFollow | Promise<NewFollow>, ids: string[] = []) => {
    if (isOn(key, ids)) {
      const existing = local.get(key) ?? Array.from(local.values()).find((f) => f.player_ids?.some((id) => ids.includes(id)));
      const saved = findFollow(follows, kind, existing?.key ?? key, ids) ?? existing;
      set(existing?.key ?? key, null);
      if (user && saved) toggle.mutate({ following: true, follow: saved });
      return;
    }
    const pending: NewFollow = { kind, key, label: "", subtitle: null, image_url: null, league_id: null, player_ids: ids };
    set(key, pending);
    try {
      const follow = await make();
      set(key, follow);
      if (user) {
        toggle.mutate(
          { following: false, follow },
          {
            onError: () => {
              set(key, null);
              toast({ title: "Couldn't save that", description: "Try again in a moment." });
            },
          },
        );
      }
    } catch {
      set(key, null);
    }
  };

  return { picked: Array.from(local.values()), isOn, flip, ready: seeded };
}

function LeaguesStep({ picked, onPicked, onNext }: { picked: string[]; onPicked: (keys: string[]) => void; onNext: () => void }) {
  const { data: directory, isLoading } = useLeagueDirectory();
  const leagues = useFollowPicker("league");
  const keys = leagues.picked.map((f) => f.key);
  const keySig = keys.join("|");
  useEffect(() => {
    if (keySig !== picked.join("|")) onPicked(keys);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keySig]);

  const follow = (o: LeagueOption): NewFollow => ({
    kind: "league",
    key: o.key,
    label: o.label,
    subtitle: null,
    image_url: o.logoUrl,
    league_id: o.leagueId || null,
    player_ids: [],
  });

  return (
    <>
      <Title title="Pick your leagues" text="Their scores, tables and stories lead your Home and Feed. Pick as many as you like." />
      {isLoading || !directory ? (
        <SwishLoader size="lg" label="Loading leagues" className="min-h-[40vh]" />
      ) : (
        <div className="mt-6 space-y-2.5">
          {directory.options.map((o, i) => {
            const on = leagues.isOn(o.key);
            return (
              <button
                key={o.key}
                type="button"
                aria-pressed={on}
                onClick={() => void leagues.flip(o.key, () => follow(o))}
                className={`onb-tile onb-rise flex w-full items-center gap-3.5 rounded-2xl border p-2.5 pr-4 text-left transition-[border-color,background-color,transform] active:scale-[.98] ${
                  on ? "is-on border-[color:var(--ch-accent)] bg-[color:var(--ch-accent-soft)]" : "border-[color:var(--ch-border)] bg-[color:var(--ch-surface)]"
                }`}
                style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}
              >
                <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-white">
                  {o.logoUrl ? (
                    <img src={o.logoUrl} alt="" className="h-10 w-10 object-contain" />
                  ) : (
                    <span className="text-[11px] font-bold text-slate-500">{o.label.slice(0, 3)}</span>
                  )}
                </span>
                <span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{o.label}</span>
                <span
                  aria-hidden="true"
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 transition-colors ${
                    on ? "border-[color:var(--ch-accent)] bg-[color:var(--ch-accent)]" : "border-[color:var(--ch-border-strong)]"
                  }`}
                >
                  <Check className={`h-4 w-4 text-white transition-transform ${on ? "scale-100" : "scale-0"}`} strokeWidth={3} />
                </span>
              </button>
            );
          })}
        </div>
      )}
      <Footer>
        <Primary onClick={onNext}>{keys.length ? `Continue with ${keys.length} ${keys.length === 1 ? "league" : "leagues"}` : "Continue"}</Primary>
      </Footer>
    </>
  );
}

// ── 4. Players ────────────────────────────────────────────────────────────

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

function PlayersStep({ leagueKeys, onPicked, onNext }: { leagueKeys: string[]; onPicked: (p: PlayerChoice[]) => void; onNext: () => void }) {
  const { data: directory } = useLeagueDirectory();
  const players = useFollowPicker("player");
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  // Nothing picked: suggest from the two busiest leagues.
  const suggestFrom = leagueKeys.length ? leagueKeys : (directory?.options.slice(0, 2).map((o) => o.key) ?? []);

  const { data: suggested = [], isLoading: loadingSuggested } = useQuery({
    queryKey: ["onboarding-suggested-players", suggestFrom.join("|")],
    enabled: !!directory && suggestFrom.length > 0,
    staleTime: 10 * 60 * 1000,
    queryFn: () => suggestedPlayers(suggestFrom, directory!, leagueKeys.length > 3 ? 3 : 6),
  });
  const { data: found = [], isFetching } = useQuery({
    queryKey: ["prefs-player-search", query],
    enabled: !!directory && query.length >= 2,
    staleTime: 60 * 1000,
    queryFn: () => searchPlayers(query, directory!),
  });

  // Keeps every choice seen, so the alerts screen can name who was picked.
  const seen = useRef(new Map<string, PlayerChoice>());
  for (const p of [...suggested, ...found]) seen.current.set(p.key, p);
  const pickedSig = players.picked.map((f) => f.key).join("|");
  useEffect(() => {
    onPicked(
      players.picked.map(
        (f) =>
          seen.current.get(f.key) ?? {
            key: f.key,
            name: f.label,
            members: [],
            team: f.subtitle,
            leagueId: f.league_id,
            ids: f.player_ids ?? [],
            photo: f.image_url,
          },
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedSig]);

  // Who they already follow (a replay, or a second phone) leads the suggestions.
  const followed = useMemo(
    () =>
      players.picked
        .filter((f) => f.label)
        .map((f): PlayerChoice => ({
          key: f.key,
          name: f.label,
          members: [],
          team: f.subtitle ? clubDisplayName(f.subtitle) : null,
          leagueId: f.league_id,
          ids: f.player_ids ?? [],
          photo: f.image_url,
        })),
    // Only the first time they're known, so a tap doesn't move the grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [players.ready],
  );
  const searching = query.length >= 2;
  const list = searching
    ? found
    : [...followed, ...suggested.filter((p) => !followed.some((f) => f.key === p.key || f.ids.some((id) => p.ids.includes(id))))];
  const count = players.picked.length;

  return (
    <>
      <Title title="Players to follow" text="Their big games come first in your Feed, and you'll hear when they have one." />
      <label className="relative mt-6 block">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--ch-muted)]" aria-hidden="true" />
        <input
          type="text"
          enterKeyHint="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search any player"
          autoCapitalize="words"
          autoCorrect="off"
          spellCheck={false}
          className="h-12 w-full rounded-2xl border border-[color:var(--ch-border)] bg-[color:var(--ch-surface)] pl-10 pr-10 text-[16px] text-[color:var(--ch-text)] outline-none placeholder:text-[color:var(--ch-muted)] focus:border-[color:var(--ch-accent)]"
        />
        {q && (
          <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute right-2 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center text-[color:var(--ch-muted)]">
            <X className="h-4 w-4" />
          </button>
        )}
      </label>

      <h2 className="mt-6 text-[13px] font-semibold uppercase tracking-[0.06em] text-[color:var(--ch-muted)]">
        {searching ? "Search results" : leagueKeys.length ? "Top scorers in your leagues" : "Top scorers right now"}
      </h2>

      {(searching ? isFetching && !found.length : loadingSuggested) ? (
        <SwishLoader size="md" label={searching ? "Searching players" : "Finding players"} className="min-h-[30vh]" />
      ) : list.length === 0 ? (
        <p className="mt-4 text-[15px] text-[color:var(--ch-text-2)]">
          {searching ? `No players match "${query}".` : "Search for a player above."}
        </p>
      ) : (
        <div className="mt-4 grid grid-cols-3 gap-x-3 gap-y-5">
          {list.map((p, i) => {
            const on = players.isOn(p.key, p.ids);
            return (
              <button
                key={p.key}
                type="button"
                aria-pressed={on}
                aria-label={`${p.name}${p.team ? `, ${p.team}` : ""}`}
                onClick={() => void players.flip(p.key, () => playerFollowFor(p), p.ids)}
                className="onb-rise flex min-w-0 flex-col items-center text-center"
                style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}
              >
                <span className={`onb-face relative block h-[84px] w-[84px] rounded-full ${on ? "is-on" : ""}`}>
                  <Face name={p.name} photo={p.photo} />
                  <Picked on={on} />
                </span>
                <span className="mt-2 line-clamp-2 w-full text-[13px] font-semibold leading-tight">{p.name}</span>
                {p.team && <span className="mt-0.5 line-clamp-1 w-full text-[12px] leading-tight text-[color:var(--ch-muted)]">{p.team}</span>}
              </button>
            );
          })}
        </div>
      )}
      <Footer>
        <Primary onClick={onNext}>{count ? `Continue with ${count} ${count === 1 ? "player" : "players"}` : "Continue"}</Primary>
      </Footer>
    </>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function Face({ name, photo }: { name: string; photo: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="block h-full w-full overflow-hidden rounded-full bg-[color:var(--ch-surface-3)]">
      {photo && !failed ? (
        <img src={photo} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover object-top" />
      ) : (
        <span className="grid h-full w-full place-items-center text-[22px] font-bold text-[color:var(--ch-muted)]">{initials(name)}</span>
      )}
    </span>
  );
}

// ── 5. Usage ──────────────────────────────────────────────────────────────

function UsageStep({ onNext }: { onNext: () => void }) {
  return (
    <>
      <Title title={USAGE_TITLE} text={USAGE_TEXT} />
      <div className="mt-8"><UsagePoints /></div>
      <Footer>
        <p className="mb-4 text-[13px] leading-snug text-[color:var(--ch-muted)]">You can change this any time in Explore.</p>
        <UsageAnswers onAnswer={onNext} />
      </Footer>
    </>
  );
}

// ── 6. Notifications ──────────────────────────────────────────────────────

interface Example {
  title: string;
  body: string;
  plus?: boolean;
  image?: string | null;
}

const surname = (name: string) => name.trim().split(/\s+/).slice(-1)[0] ?? name;

/** Example alerts, in the words the real ones use, about who was just picked where possible. */
function examples(players: PlayerChoice[], leagueLabels: string[], leagueOf: (p: PlayerChoice) => string | undefined): Example[] {
  // The first pick with a team leads, so the score and its league agree.
  const a = players.find((p) => p.team) ?? players[0];
  const b = players.find((p) => p !== a) ?? a;
  const teamA = a?.team ? clubDisplayName(a.team) : "Your team";
  const league = (a && leagueOf(a)) ?? leagueLabels[0] ?? "your league";
  const out: Example[] = [
    { title: `Full time · ${league}`, body: `${teamA} win 88–81. Tap for the box score.` },
    a
      ? { title: "Top performer", body: `${a.name}: 27 points, 8 rebounds and 5 assists.`, image: a.photo }
      : { title: "Top performer", body: "28 points, 9 rebounds and 4 assists in the win." },
    { title: "Close finish", body: `${teamA} lead by 2 with 1:12 to play.`, plus: true },
    b
      ? { title: "Double-double", body: `${surname(b.name)} has 14 points and 11 rebounds.`, image: b.photo }
      : { title: "Double-double", body: "14 points and 11 rebounds with a quarter to play." },
    { title: "Half time", body: `${teamA} lead 44–39 at the break.` },
  ];
  return out;
}

function AlertsStep({ leagueKeys, players, onDone }: { leagueKeys: string[]; players: PlayerChoice[]; onDone: () => void }) {
  const { user } = useAuth();
  const { data: directory } = useLeagueDirectory();
  const { data: settings } = useNotificationSettings();
  const { save } = useSaveNotificationSettings();
  const [permission, setPermission] = useState<PushPermission>("prompt");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getPushPermission().then(setPermission);
  }, []);

  const labels = useMemo(
    () => leagueKeys.map((k) => directory?.options.find((o) => o.key === k)?.label).filter((x): x is string => !!x),
    [leagueKeys, directory],
  );
  const list = useMemo(() => {
    const leagueOf = (p: PlayerChoice) => {
      const comp = p.leagueId ? directory?.compById.get(p.leagueId) : undefined;
      const key = comp ? directory?.lk.keyOf(comp) : undefined;
      return key ? directory?.options.find((o) => o.key === key)?.label : undefined;
    };
    return examples(players, labels, leagueOf);
  }, [players, labels, directory]);

  const turnOn = async () => {
    if (busy) return;
    setBusy(true);
    const result = await enablePush();
    setPermission(result);
    setBusy(false);
    if (result === "granted") {
      // Full-time scores from the leagues just picked, on top of the alerts for who they follow.
      if (user && leagueKeys.length) {
        const current = settings?.league_keys ?? [];
        save({ enabled: true, league_keys: Array.from(new Set([...current, ...leagueKeys])) });
      }
      onDone();
    }
  };

  return (
    <>
      <Title
        title="Never miss a big moment"
        text={
          players.length || leagueKeys.length
            ? "Scores and big performances from your picks, sent the moment they happen."
            : "Scores and big performances, sent the moment they happen."
        }
      />
      <AlertDemo list={list} />
      <ul className="mt-6 space-y-2.5 text-[14px] leading-snug text-[color:var(--ch-text-2)]">
        <li className="flex gap-2.5">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--ch-accent)]" strokeWidth={3} />
          <span>
            <span className="font-semibold text-[color:var(--ch-text)]">Free:</span> half time, full time, top performers and double-doubles.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--ch-accent)]" strokeWidth={3} />
          <span>
            <span className="font-semibold text-[color:var(--ch-text)]">Swish+:</span> tip-off, close finishes, comebacks, game-winners and milestones.
          </span>
        </li>
        <li className="flex gap-2.5">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--ch-accent)]" strokeWidth={3} />
          <span>Choose exactly which ones any time in Explore, under Notifications.</span>
        </li>
      </ul>
      <Footer>
        {permission === "granted" ? (
          <Primary onClick={onDone}>You're all set</Primary>
        ) : permission === "denied" ? (
          <>
            <Primary onClick={openAppSettings}>Turn on in Settings</Primary>
            <Secondary onClick={onDone}>Not now</Secondary>
          </>
        ) : (
          <>
            <Primary onClick={() => void turnOn()} disabled={busy}>
              {busy ? "Turning on…" : "Turn on notifications"}
            </Primary>
            <Secondary onClick={onDone}>Not now</Secondary>
          </>
        )}
      </Footer>
    </>
  );
}

/**
 * A phone's lock screen with the example alerts arriving one at a time, the
 * newest on top, the oldest falling away. Loops while the screen is open.
 */
function AlertDemo({ list }: { list: Example[] }) {
  const reduced = useRef(window.matchMedia("(prefers-reduced-motion: reduce)").matches).current;
  const [count, setCount] = useState(reduced ? 3 : 1);
  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => setCount((n) => n + 1), 2200);
    return () => window.clearInterval(t);
  }, [reduced]);

  const VISIBLE = 3;
  // The last few to arrive, newest first; each keeps its key so it slides, not re-mounts.
  const shown = Array.from({ length: Math.min(count, VISIBLE + 1) }, (_, i) => {
    const n = count - 1 - i;
    return { n, slot: i, example: list[n % list.length] };
  });

  return (
    <div className="onb-lock relative mt-7 overflow-hidden rounded-[28px]" aria-hidden="true">
      <span className="absolute left-3.5 top-3.5 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/80">
        Examples
      </span>
      <div className="relative px-4 pb-5 pt-5">
        <div className="text-center text-white/85">
          <div className="text-[13px] font-medium">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
          <div className="ch-display text-[52px] font-bold leading-none tracking-tight">19:42</div>
        </div>
        <div className="relative mt-5 h-[246px]">
          {shown.map(({ n, slot, example }) => (
            <div
              key={n}
              className="onb-alert absolute inset-x-0 top-0"
              data-slot={slot}
              style={{
                transform: `translateY(${slot * 82}px) scale(${1 - slot * 0.025})`,
                opacity: slot >= VISIBLE ? 0 : 1 - slot * 0.12,
                zIndex: 10 - slot,
              }}
            >
              <AlertBanner example={example} fresh={slot === 0 && !reduced} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AlertBanner({ example, fresh }: { example: Example; fresh: boolean }) {
  return (
    <div className={`onb-banner flex items-center gap-3 rounded-[20px] px-3 py-2.5 ${fresh ? "is-fresh" : ""}`}>
      <img src={SwishMark} alt="" className="h-9 w-9 shrink-0 rounded-[9px] bg-[#0b1220] p-1" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[#0b1220]">{example.title}</span>
          {example.plus && <span className="rounded-full bg-orange-500/15 px-1.5 text-[10px] font-semibold text-orange-600">Swish+</span>}
          <span className="shrink-0 text-[12px] text-black/45">now</span>
        </div>
        <div className="line-clamp-2 text-[13.5px] leading-snug text-black/75">{example.body}</div>
      </div>
      {example.image && <img src={example.image} alt="" className="h-9 w-9 shrink-0 rounded-[9px] bg-black/5 object-cover object-top" />}
    </div>
  );
}
