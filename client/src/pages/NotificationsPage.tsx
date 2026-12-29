import { Fragment, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Check, ChevronRight, Lock } from "lucide-react";
import SiteHeader, { SITE_RAIL_OFFSET } from "@/components/layout/SiteHeader";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { useFollows } from "@/lib/follows";
import { usePlusAccess } from "@/lib/plus";
import { plusPath } from "@/lib/plusPlans";
import { useLeagueDirectory } from "@/lib/leagueDirectory";
import type { LeagueOption } from "@/lib/leagueKeys";
import { openAppSettings, usePushPermission } from "@/lib/push";
import { DEFAULT_NOTIFICATION_SETTINGS, useNotificationSettings, useSaveNotificationSettings } from "@/lib/notificationSettings";
import { ALERT_GROUPS, NOTIFICATION_ALERTS, type AlertScope, type AlertType } from "@shared/notificationAlerts";
import { SwishLoader } from "@/components/ui/swish-loader";

/**
 * /notifications — which alerts a signed-in user gets, each switched on
 * separately for who they follow and for whole leagues they pick. Reached
 * from the app's Explore tab, under You. The alerts are listed in
 * shared/notificationAlerts.ts.
 *
 * Scores (full time, half time, top performer, double-doubles) are free. The
 * rest are Swish+: without it they show, switched off and locked, and a tap on
 * any of them opens the Swish+ page (never a web link: App Store rules).
 */

const onError = () => toast({ title: "Couldn't save that", description: "Try again in a moment." });

function Section({ title, tag, right, children }: { title: string; tag?: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="flex items-end gap-2 pb-2 border-b border-[color:var(--ch-border)]">
        <h2 className="ch-section-title flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {title}
          {tag}
        </h2>
        {right}
      </div>
      {children}
    </section>
  );
}

const PLUS_TAG = (
  <Link href={plusPath()} className="whitespace-nowrap rounded-full bg-[color:var(--ch-accent-soft)] px-2 py-0.5 font-sans normal-case tracking-normal text-[11px] font-semibold text-[color:var(--ch-accent)]">
    Swish+
  </Link>
);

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
      className={`relative h-7 w-[46px] shrink-0 rounded-full border-2 transition-colors disabled:opacity-40 ${
        on ? "bg-[color:var(--ch-accent)] border-[color:var(--ch-accent)]" : "bg-transparent border-[color:var(--ch-border-strong)]"
      }`}
    >
      <span
        className={`absolute top-[2px] left-[2px] h-5 w-5 rounded-full shadow-sm transition-transform ${
          on ? "translate-x-[18px] bg-white" : "translate-x-0 bg-[color:var(--ch-text-2)]"
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

/** The two switch columns: who you follow, and the leagues you picked. */
const COL = "w-16 shrink-0 flex justify-center";

function ColumnHeads({ leaguesOff }: { leaguesOff: boolean }) {
  const head = "w-16 shrink-0 text-center text-[11px] font-semibold leading-tight text-[color:var(--ch-muted)]";
  return (
    <div className="flex shrink-0 pb-0.5" aria-hidden="true">
      <span className={head}>Following</span>
      <span className={`${head} ${leaguesOff ? "opacity-50" : ""}`}>Leagues</span>
    </div>
  );
}

function AlertRow({
  alert,
  following,
  leagues,
  locked,
  showPlus,
  leaguesOff,
  disabled,
  onChange,
}: {
  alert: AlertType;
  following: boolean;
  leagues: boolean;
  locked: boolean;
  /** Without Swish+, the whole row opens the Swish+ page. */
  showPlus: boolean;
  leaguesOff: boolean;
  disabled: boolean;
  onChange: (scope: AlertScope, on: boolean) => void;
}) {
  return (
    <div className="relative flex items-center gap-2 py-3 border-b border-[color:var(--ch-border)] last:border-b-0">
      {showPlus && <Link href={plusPath()} aria-label={`${alert.label}: part of Swish+`} className="absolute inset-0 z-10" />}
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{alert.label}</div>
        {alert.detail && <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{alert.detail}</div>}
      </div>
      <span className={COL}>
        <Toggle on={!locked && following} disabled={locked || disabled} label={`${alert.label}, for who you follow`} onChange={(v) => onChange("following", v)} />
      </span>
      <span className={COL}>
        <Toggle
          on={!locked && !leaguesOff && leagues}
          disabled={locked || disabled || leaguesOff}
          label={`${alert.label}, for your leagues`}
          onChange={(v) => onChange("leagues", v)}
        />
      </span>
    </div>
  );
}

/** The ticket reminders: one switch for both teams and finals, off until it's turned on. */
const TICKETS = NOTIFICATION_ALERTS.find((a) => a.key === "ticket_reminders")!;

/** "2 teams and 5 players", "1 player", or null for none. */
function whoLine(teams: number, players: number): string | null {
  const parts = [
    teams ? `${teams} ${teams === 1 ? "team" : "teams"}` : null,
    players ? `${players} ${players === 1 ? "player" : "players"}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" and ") : null;
}

/** "BCB", "BCB and NBL", "BCB, NBL and ENBL". */
const listNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function WhoRow({ label, value, action }: { label: string; value: string; action: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-3 border-b border-[color:var(--ch-border)]">
      <div className="flex-1 min-w-0">
        <div className="text-[15px] font-semibold text-[color:var(--ch-text)]">{label}</div>
        <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{value}</div>
      </div>
      {action}
    </div>
  );
}

const pill = "shrink-0 rounded-full border border-[color:var(--ch-border-strong)] px-3.5 py-1.5 text-[13px] font-semibold text-[color:var(--ch-text)]";

/** Leagues to cover game by game, as tiles like the ones on /preferences. */
function LeagueGrid({ options, picked, onToggle }: { options: LeagueOption[]; picked: string[]; onToggle: (key: string, on: boolean) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 py-3">
      {options.map((o) => {
        const on = picked.includes(o.key);
        return (
          <button
            key={o.key}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(o.key, !on)}
            className={`relative flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors ${
              on ? "border-[color:var(--ch-accent)] bg-[color:var(--ch-accent-soft)]" : "border-[color:var(--ch-border)]"
            }`}
          >
            <span className="h-9 w-9 shrink-0 rounded-lg bg-white grid place-items-center overflow-hidden">
              {o.logoUrl ? <img src={o.logoUrl} alt="" className="h-8 w-8 object-contain" /> : <span className="text-[11px] font-bold text-slate-500">{o.label.slice(0, 3)}</span>}
            </span>
            <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-[color:var(--ch-text)]">{o.label}</span>
            {on && (
              <span className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-[color:var(--ch-accent)] grid place-items-center">
                <Check className="h-3 w-3 text-white" aria-hidden="true" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default function NotificationsPage() {
  const { user, isAdmin, isLoading: authLoading } = useAuth();
  const { data: settings = DEFAULT_NOTIFICATION_SETTINGS, isLoading } = useNotificationSettings();
  const { save, setAlert, setLeague } = useSaveNotificationSettings();
  const { data: follows = [] } = useFollows();
  const { hasPlus, pending } = usePlusAccess();
  const [pickingLeagues, setPickingLeagues] = useState(false);
  const { data: directory } = useLeagueDirectory();
  const { permission, enable } = usePushPermission();
  // Switching something on is the moment to ask iOS for permission (never at launch).
  const phoneOff = permission === "prompt" || permission === "denied";
  const askIfNeeded = (on: boolean) => {
    if (on && permission === "prompt") void enable();
  };

  const who = whoLine(follows.filter((f) => f.kind === "team").length, follows.filter((f) => f.kind === "player").length);

  // Leagues by key, from the directory and from league follows, so a picked league that has
  // stopped playing still shows by name (and can be taken off).
  // Youth leagues (EABL, WEABL, …) only for admins, as on the follow screen, to test alerts.
  const leagueOptions: LeagueOption[] = [...(directory?.options ?? []), ...(isAdmin ? directory?.youthOptions ?? [] : [])];
  const labelOf = (key: string) =>
    leagueOptions.find((o) => o.key === key)?.label ?? follows.find((f) => f.kind === "league" && f.key === key)?.label ?? key.split(":")[1] ?? key;
  const extra = settings.league_keys
    .filter((k) => !leagueOptions.some((o) => o.key === k))
    .map((k): LeagueOption => ({ key: k, label: labelOf(k), logoUrl: null, leagueId: "", href: "" }));
  const leaguesOff = settings.league_keys.length === 0;

  return (
    <div className={`${SITE_RAIL_OFFSET} sa-pro min-h-screen`}>
      <SiteHeader hideSearch />
      <main className="max-w-2xl mx-auto px-4 pt-5 pb-16">
        <h1 className="ch-display uppercase font-bold tracking-tight leading-[0.95] text-[2rem] text-[color:var(--ch-text)]">Notifications</h1>
        <p className="mt-1 text-sm text-[color:var(--ch-text-2)]">Pick each alert for the teams and players you follow, for whole leagues, or both.</p>

        {!authLoading && !user ? (
          <div className="mt-6">
            <p className="text-sm text-[color:var(--ch-text-2)]">Log in or create a free account to get scores for the teams and players you follow.</p>
            <div className="mt-4 flex gap-2">
              <Link href="/auth?tab=register" className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white">Register free</Link>
              <Link href="/auth" className="rounded-full border border-[color:var(--ch-border)] px-4 py-2 text-sm font-semibold text-[color:var(--ch-text)]">Log in</Link>
            </div>
          </div>
        ) : authLoading || isLoading ? (
          <SwishLoader size="lg" label="Loading your alerts" className="min-h-[40vh]" />
        ) : (
          <>
            {phoneOff && (
              <div className="mt-6 flex items-center gap-3 py-3 border-t border-[color:var(--ch-border)]">
                <div className="flex-1 min-w-0">
                  <div className="text-[15px] font-semibold text-[color:var(--ch-text)]">
                    {permission === "prompt" ? "Allow notifications on this phone" : "Notifications are off on this phone"}
                  </div>
                  <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">
                    {permission === "prompt"
                      ? "Your picks below are saved, but alerts can't reach this phone until you allow them."
                      : "Turn on Allow Notifications in Settings for Swish Assistant to get your alerts here."}
                  </div>
                </div>
                <button
                  type="button"
                  className="shrink-0 rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white"
                  onClick={() => (permission === "prompt" ? void enable() : openAppSettings())}
                >
                  {permission === "prompt" ? "Allow" : "Settings"}
                </button>
              </div>
            )}

            <div className={`${phoneOff ? "" : "mt-6 "}flex items-center gap-3 py-3 border-y border-[color:var(--ch-border)]`}>
              <div className="flex-1 min-w-0">
                <div className="text-[16px] font-semibold text-[color:var(--ch-text)]">Notifications</div>
                <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">
                  {settings.enabled ? "On. Turn off to pause everything; your picks stay." : "Paused. Your picks are kept for when you turn them back on."}
                </div>
              </div>
              <Toggle on={settings.enabled} label="Notifications" onChange={(v) => { askIfNeeded(v); save({ enabled: v }, { onError }); }} />
            </div>

            <Section title="Who">
              <WhoRow
                label="Following"
                value={who ? `The ${who} you follow, and everyone on your teams.` : "You don't follow any teams or players yet."}
                action={<Link href="/preferences" className={pill}>{who ? "Change" : "Pick"}</Link>}
              />
              <WhoRow
                label="Leagues"
                value={leaguesOff ? "Every game in the leagues you pick. None picked yet." : `Every game in ${listNames(settings.league_keys.map(labelOf))}.`}
                action={
                  <button type="button" className={pill} aria-expanded={pickingLeagues} onClick={() => setPickingLeagues((v) => !v)}>
                    {pickingLeagues ? "Done" : leaguesOff ? "Pick" : "Change"}
                  </button>
                }
              />
              {pickingLeagues &&
                (directory ? (
                  <LeagueGrid options={[...leagueOptions, ...extra]} picked={settings.league_keys} onToggle={(k, on) => setLeague(k, on, { onError })} />
                ) : (
                  <SwishLoader label="Loading leagues" />
                ))}
            </Section>

            {ALERT_GROUPS.map(({ group, title }) => {
              const alerts = NOTIFICATION_ALERTS.filter((a) => a.group === group);
              const plus = alerts.some((a) => a.tier === "plus");
              // While the plan loads Swish+ is unknown: hold the switches rather than flash a lock.
              const locked = plus && !hasPlus && !pending;
              return (
                <Fragment key={group}>
                <Section title={title} tag={plus ? PLUS_TAG : undefined} right={<ColumnHeads leaguesOff={leaguesOff} />}>
                  {locked && (
                    <Link href={plusPath()} className="flex items-center gap-2 py-3 border-b border-[color:var(--ch-border)] text-[14px] font-semibold text-[color:var(--ch-text)]" data-testid={`alerts-plus-${group}`}>
                      <span className="h-6 w-6 shrink-0 rounded-full grid place-items-center bg-[color:var(--ch-accent-soft)] text-[color:var(--ch-accent)]">
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <span className="flex-1">These are part of Swish+</span>
                      <ChevronRight className="h-4 w-4 text-[color:var(--ch-muted)]" aria-hidden="true" />
                    </Link>
                  )}
                  <div className={settings.enabled ? "" : "opacity-50"}>
                    {alerts.map((a) => (
                      <AlertRow
                        key={a.key}
                        alert={a}
                        following={settings.following.includes(a.key)}
                        leagues={settings.leagues.includes(a.key)}
                        locked={a.tier === "plus" && (locked || pending)}
                        showPlus={a.tier === "plus" && locked}
                        leaguesOff={leaguesOff}
                        disabled={!settings.enabled}
                        onChange={(scope, on) => { askIfNeeded(on); setAlert(scope, a.key, on, { onError }); }}
                      />
                    ))}
                  </div>
                </Section>
                {group === "scores" && (
                  <Section title="Tickets">
                    <div className={`flex items-center gap-4 py-3 ${settings.enabled ? "" : "opacity-50"}`}>
                      <div className="flex-1 min-w-0">
                        <div className="text-[15px] font-semibold leading-snug text-[color:var(--ch-text)]">{TICKETS.label}</div>
                        <div className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">{TICKETS.detail}</div>
                      </div>
                      <span className={COL}>
                        <Toggle
                          on={settings.following.includes(TICKETS.key)}
                          disabled={!settings.enabled}
                          label={TICKETS.label}
                          onChange={(on) => { askIfNeeded(on); setAlert("following", TICKETS.key, on, { onError }); }}
                        />
                      </span>
                    </div>
                  </Section>
                )}
                </Fragment>
              );
            })}
          </>
        )}
      </main>
    </div>
  );
}
