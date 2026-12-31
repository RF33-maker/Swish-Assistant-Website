import { ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import AdminPageShell, { AdminPageNotice } from "@/components/layout/AdminPageShell";
import { BTN_GHOST, BTN_PRIMARY, ERROR, HINT, Panel } from "@/components/layout/proUi";
import { Switch } from "@/components/ui/switch";
import { useAdminLeagueNews, useManageLeagueNews, type AdminNewsStory, type NewsSourceState } from "@/lib/leagueNews";
import { LEAGUE_NEWS_SOURCES, newsLeague, newsSourceName, withoutRepeats, type NewsSource } from "@shared/leagueNews";

const TITLE = "League news";

const when = (at: string) =>
  new Date(at).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function SourceRow({ source, state, busy, onSwitch }: { source: NewsSource; state: NewsSourceState | undefined; busy: boolean; onSwitch: (on: boolean) => void }) {
  const on = state?.enabled ?? true;
  return (
    <li className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-[color:var(--ch-text)]">{source.name}</div>
        <p className={HINT}>
          {!on ? "Off. Its stories are hidden from the site." : state?.last_ok_at ? `Last read ${when(state.last_ok_at)}` : "Not read yet"}
        </p>
        {on && state?.last_error && <p className={`mt-0.5 ${ERROR}`}>Last try failed: {state.last_error}</p>}
      </div>
      <Switch className="data-[state=checked]:bg-orange-500" checked={on} disabled={busy || !state} onCheckedChange={onSwitch} aria-label={`Show news from ${source.name}`} />
    </li>
  );
}

function StoryRow({ story, repeat, busy, onHide }: { story: AdminNewsStory; repeat: boolean; busy: boolean; onHide: (hidden: boolean) => void }) {
  const league = newsLeague(story.league_key);
  return (
    <li className="flex items-start gap-4 py-3">
      <div className={`min-w-0 flex-1 ${story.hidden ? "opacity-60" : ""}`}>
        <a href={story.url} target="_blank" rel="noopener noreferrer" className="text-[14px] font-semibold leading-snug text-[color:var(--ch-text)] underline-offset-2 hover:underline">
          {story.title} <ExternalLink className="inline h-3 w-3 align-baseline text-[color:var(--ch-muted)]" aria-label="Opens their site" />
        </a>
        <p className={`mt-0.5 ${HINT}`}>
          {[newsSourceName(story.source), when(story.published_at), league?.label ?? "No league", story.teams.length > 3 ? `${story.teams.length} clubs` : story.teams.join(", ")].filter(Boolean).join(" · ")}
        </p>
        {(story.hidden || repeat) && (
          <p className={`mt-0.5 ${HINT}`}>{story.hidden ? "Hidden by an admin." : "Not shown: another source has the same story."}</p>
        )}
      </div>
      <button type="button" className={BTN_GHOST} disabled={busy} onClick={() => onHide(!story.hidden)}>
        {story.hidden ? "Show" : "Hide"}
      </button>
    </li>
  );
}

/** Outside headlines: which sources we read and whether they're answering, and every story they've brought in. */
export default function LeagueNewsAdminPage() {
  const { isAdmin, isLoading } = useAuth();
  const { data, isLoading: loading, error } = useAdminLeagueNews(isAdmin);
  const { refresh, setSource, setHidden } = useManageLeagueNews();

  if (isLoading) return <AdminPageShell title={TITLE} width="max-w-4xl"><AdminPageNotice><Loader2 className="mx-auto h-7 w-7 animate-spin text-[color:var(--ch-accent)]" /></AdminPageNotice></AdminPageShell>;
  if (!isAdmin) return <AdminPageShell title={TITLE} width="max-w-4xl"><AdminPageNotice><p className="font-semibold text-[color:var(--ch-text)]">Access Denied</p></AdminPageNotice></AdminPageShell>;

  const failure = (error ?? refresh.error ?? setSource.error ?? setHidden.error) as Error | null;
  const states = new Map((data?.sources ?? []).map((s) => [s.source, s]));
  const stories = data?.stories ?? [];
  // The same grouping readers get, so a story that isn't showing says why.
  const showing = new Set(withoutRepeats(stories.filter((s) => !s.hidden && states.get(s.source)?.enabled !== false)).map((s) => s.id));

  return (
    <AdminPageShell
      title={TITLE}
      description="Headlines from the leagues and Hoopsfix, read every half hour and linked back to their sites. They show in the News tab and the Feed without needing approval."
      width="max-w-4xl"
      actions={
        <button type="button" className={BTN_PRIMARY} disabled={refresh.isPending || !data} onClick={() => refresh.mutate()}>
          {refresh.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Check now
        </button>
      }
    >
      {loading && <Loader2 className="mx-auto h-6 w-6 animate-spin text-[color:var(--ch-accent)]" />}
      {failure && <p className={`mb-3 ${ERROR}`}>{failure.message}</p>}
      {data && (
        <div className="space-y-8">
          <Panel title="Sources" description="Switching one off hides its stories straight away and stops us reading it.">
            <ul className="divide-y divide-[color:var(--ch-border)]">
              {LEAGUE_NEWS_SOURCES.map((s) => (
                <SourceRow key={s.key} source={s} state={states.get(s.key)} busy={setSource.isPending} onSwitch={(enabled) => setSource.mutate({ source: s.key, enabled })} />
              ))}
            </ul>
          </Panel>
          <Panel title={`Latest stories (${stories.length})`}>
            {stories.length ? (
              <ul className="divide-y divide-[color:var(--ch-border)]">
                {stories.map((s) => (
                  <StoryRow
                    key={s.id}
                    story={s}
                    repeat={!s.hidden && states.get(s.source)?.enabled !== false && !showing.has(s.id)}
                    busy={setHidden.isPending}
                    onHide={(hidden) => setHidden.mutate({ id: s.id, hidden })}
                  />
                ))}
              </ul>
            ) : (
              <p className={`py-3 ${HINT}`}>Nothing yet. "Check now" reads every source.</p>
            )}
          </Panel>
        </div>
      )}
    </AdminPageShell>
  );
}
