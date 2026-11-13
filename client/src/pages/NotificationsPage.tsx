import type { ReactNode } from "react";
import { Link } from "wouter";
import { Lock } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFollows } from "@/lib/follows";
import { usePlusAccess } from "@/lib/plus";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  useNotificationSettings,
  useSaveNotificationSettings,
  type NotificationLevel,
} from "@/lib/notificationSettings";

/**
 * /notifications — how much a signed-in user hears about the teams and
 * players they follow: Off, Scores (free) or In-depth (Swish+). Reached from
 * the app's Explore tab, under You.
 *
 * Without Swish+, In-depth shows but is locked. It names Swish+ and nothing
 * more: no price, no buy link, no web link (App Store rules).
 */

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="ch-section-title pb-2 border-b border-[color:var(--ch-border)]">{title}</h2>
      {hint && <p className="mt-2 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{hint}</p>}
      {children}
    </section>
  );
}

/** A radio dot, or a lock when the option needs Swish+. */
function Dot({ on, locked }: { on: boolean; locked?: boolean }) {
  if (locked) {
    return (
      <span className="h-6 w-6 shrink-0 rounded-full grid place-items-center bg-[color:var(--ch-accent-soft)] text-[color:var(--ch-accent)]">
        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      className={`h-6 w-6 shrink-0 rounded-full grid place-items-center border-2 transition-colors ${
        on ? "border-[color:var(--ch-accent)]" : "border-[color:var(--ch-border-strong)]"
      }`}
      aria-hidden="true"
    >
      {on && <span className="h-3 w-3 rounded-full bg-[color:var(--ch-accent)]" />}
    </span>
  );
}

const PLUS_TAG = (
  <span className="whitespace-nowrap rounded-full bg-[color:var(--ch-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[color:var(--ch-accent)]">Swish+</span>
);

function LevelOption({
  label,
  detail,
  on,
  locked,
  disabled,
  tag,
  onPick,
}: {
  label: string;
  detail: ReactNode;
  on: boolean;
  locked?: boolean;
  disabled?: boolean;
  tag?: ReactNode;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={locked || disabled}
      onClick={() => !locked && !disabled && onPick()}
      className="w-full flex items-start gap-3 py-3.5 text-left border-b border-[color:var(--ch-border)] last:border-b-0"
    >
      <span className="flex-1 min-w-0">
        <span className="flex flex-wrap items-center gap-2 text-[16px] font-semibold text-[color:var(--ch-text)]">
          {label}
          {tag}
        </span>
        <span className="mt-0.5 block text-[13.5px] leading-snug text-[color:var(--ch-text-2)]">{detail}</span>
      </span>
      <span className="pt-0.5">
        <Dot on={on} locked={locked} />
      </span>
    </button>
  );
}

/** An on/off switch drawn with the site's colours, so it reads the same in light and dark. */
function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-[30px] w-[50px] shrink-0 rounded-full border-2 transition-colors disabled:opacity-50 ${
        on ? "bg-[color:var(--ch-accent)] border-[color:var(--ch-accent)]" : "bg-transparent border-[color:var(--ch-border-strong)]"
      }`}
    >
      <span
        className={`absolute top-[3px] left-[3px] h-5 w-5 rounded-full shadow-sm transition-transform ${
          on ? "translate-x-5 bg-white" : "translate-x-0 bg-[color:var(--ch-muted)]"
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

function ToggleRow({ label, detail, on, onChange, disabled }: { label: string; detail: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-3 py-3.5 border-b border-[color:var(--ch-border)] last:border-b-0">
      <div className="flex-1 min-w-0">
        <div className="text-[16px] font-semibold text-[color:var(--ch-text)]">{label}</div>
        <div className="mt-0.5 text-[13.5px] leading-snug text-[color:var(--ch-text-2)]">{detail}</div>
      </div>
      <Toggle on={on} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}

/** "2 teams and 5 players", "1 player", or null for none. */
function whoLine(teams: number, players: number): string | null {
  const parts = [
    teams ? `${teams} ${teams === 1 ? "team" : "teams"}` : null,
    players ? `${players} ${players === 1 ? "player" : "players"}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" and ") : null;
}

export default function NotificationsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const { data: settings = DEFAULT_NOTIFICATION_SETTINGS, isLoading } = useNotificationSettings();
  const { save } = useSaveNotificationSettings();
  const { data: follows = [] } = useFollows();
  const { hasPlus, pending } = usePlusAccess();

  // Swish+ is unknown for a moment while the plan loads; In-depth waits rather than flashing a lock.
  const inDepthLocked = !hasPlus && !pending;
  // A lapsed Swish+ plan is sent Scores, so show Scores; their In-depth pick comes back if they rejoin.
  const level: NotificationLevel = settings.level === "in_depth" && !hasPlus ? "scores" : settings.level;

  const teams = follows.filter((f) => f.kind === "team").length;
  const players = follows.filter((f) => f.kind === "player").length;
  const leagues = follows.filter((f) => f.kind === "league").length;
  const who = whoLine(teams, players);

  const onError = () => toast({ title: "Couldn't save that", description: "Try again in a moment." });
  const pick = (next: NotificationLevel) => save({ level: next }, { onError });

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader hideSearch />
      <main className="max-w-2xl mx-auto px-4 pt-5 pb-16">
        <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] text-[color:var(--ch-text)]">Notifications</h1>
        <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">Choose how much you hear about the teams and players you follow.</p>

        {!authLoading && !user ? (
          <div className="mt-6">
            <p className="text-sm text-[color:var(--ch-text-2)]">Log in or create a free account to get scores for the teams and players you follow.</p>
            <div className="mt-4 flex gap-2">
              <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
              <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
            </div>
          </div>
        ) : authLoading || isLoading ? (
          <p className="py-10 text-center text-sm text-[color:var(--ch-muted)]">Loading…</p>
        ) : (
          <>
            <Section title="How much">
              <div role="radiogroup" aria-label="How much you're notified">
                <LevelOption label="Off" detail="No notifications." on={level === "off"} onPick={() => pick("off")} />
                <LevelOption
                  label="Scores"
                  detail="Final scores for the teams and players you follow."
                  on={level === "scores"}
                  onPick={() => pick("scores")}
                />
                <LevelOption
                  label="In-depth"
                  tag={PLUS_TAG}
                  detail={inDepthLocked ? "More from every game you follow. Part of Swish+." : "Everything in Scores, plus more from every game you follow."}
                  on={level === "in_depth"}
                  locked={inDepthLocked}
                  disabled={pending}
                  onPick={() => pick("in_depth")}
                />
              </div>
            </Section>

            {level !== "off" && (
              <Section title="With your scores">
                <ToggleRow
                  label="Tip-off"
                  detail="When a game you follow starts."
                  on={settings.tip_off}
                  onChange={(v) => save({ tip_off: v }, { onError })}
                />
                <ToggleRow
                  label="Whole leagues"
                  detail={
                    leagues
                      ? "Every final score in the leagues you follow, not only your teams and players."
                      : "Every final score in the leagues you follow. You don't follow a league yet."
                  }
                  on={settings.leagues}
                  onChange={(v) => save({ leagues: v }, { onError })}
                />
              </Section>
            )}

            <Section title="Who you hear about">
              <p className="mt-3 text-[15px] leading-snug text-[color:var(--ch-text)]">
                {who ? `The ${who} you follow.` : "You don't follow any teams or players yet, so there's nothing to send."}
              </p>
              <Link href="/preferences" className="mt-3 inline-flex rounded-full border border-[color:var(--ch-border-strong)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">
                {who ? "Change who you follow" : "Pick who you follow"}
              </Link>
            </Section>
          </>
        )}
      </main>
    </div>
  );
}
