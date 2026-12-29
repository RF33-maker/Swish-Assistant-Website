import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cleanTicketUrl } from "@shared/ticketLinks";
import AdminPageShell from "@/components/layout/AdminPageShell";
import { BTN_GHOST, BTN_PRIMARY, ERROR, Field, FIELD, HINT, Panel } from "@/components/layout/proUi";
import { SwishLoader } from "@/components/ui/swish-loader";
import { supabase } from "@/lib/supabase";
import { useLeagueDirectory } from "@/lib/leagueDirectory";

/**
 * Admin: the finals that league followers are reminded to get tickets for
 * (public.ticket_finals, sent by server/ticketReminders.ts). Times are typed
 * and stored as the UK clock reads, like every game time on the site.
 */

interface Final {
  id: string;
  league_key: string;
  name: string;
  matchtime: string;
  venue: string | null;
  url: string;
}

const FINALS = ["ticket-finals"];
const EMPTY = { league: "", name: "", when: "", venue: "", url: "" };

const when = (matchtime: string) =>
  new Date(matchtime).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

export default function FinalsAdminPage() {
  const queryClient = useQueryClient();
  const { data: directory } = useLeagueDirectory();
  const [form, setForm] = useState(EMPTY);
  const [problem, setProblem] = useState("");
  const set = (field: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: FINALS });

  const { data: finals, error, isLoading } = useQuery({
    queryKey: FINALS,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ticket_finals")
        .select("id, league_key, name, matchtime, venue, url")
        .gte("matchtime", new Date(Date.now() - 24 * 3_600_000).toISOString())
        .order("matchtime");
      if (error) throw error;
      return data as Final[];
    },
  });

  const add = useMutation({
    mutationFn: async (row: Omit<Final, "id">) => {
      const { error } = await supabase.from("ticket_finals").insert(row);
      if (error) throw error;
    },
    onSuccess: () => { setForm(EMPTY); void refresh(); },
    onError: () => setProblem("The final wasn't saved. Please try again."),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("ticket_finals").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: refresh,
    onError: () => setProblem("The final wasn't removed. Please try again."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const url = cleanTicketUrl(form.url);
    if (!url) return setProblem("The ticket link isn't a web address. Paste the page's full link.");
    setProblem("");
    add.mutate({
      league_key: form.league,
      name: form.name.trim(),
      matchtime: `${form.when}:00Z`,
      venue: form.venue.trim() || null,
      url,
    });
  };

  const labelOf = (key: string) => directory?.options.find((o) => o.key === key)?.label ?? key;

  return (
    <AdminPageShell
      title="Finals"
      description="Add a final and everyone who follows that league, and has ticket reminders on, is told three days before and again the night before."
      width="max-w-3xl"
    >
      {problem && <p className={`mb-4 ${ERROR}`} role="alert">{problem}</p>}

      <Panel title="Add a final">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Field label="League">
            <select required value={form.league} onChange={set("league")} aria-label="League" className={FIELD} data-testid="final-league">
              <option value="">Choose a league</option>
              {directory?.options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </Field>
          <Field label="Name" hint={`The alert is titled "${form.name.trim() || "SLB Cup final"} tickets".`}>
            <input required minLength={3} maxLength={40} value={form.name} onChange={set("name")} aria-label="Name" placeholder="SLB Cup final" className={FIELD} data-testid="final-name" />
          </Field>
          <Field label="Tip-off (UK time)">
            <input required type="datetime-local" value={form.when} onChange={set("when")} aria-label="Tip-off, UK time" className={FIELD} data-testid="final-when" />
          </Field>
          <Field label="Venue (optional)">
            <input minLength={2} maxLength={80} value={form.venue} onChange={set("venue")} aria-label="Venue" className={FIELD} data-testid="final-venue" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Ticket page">
              <input required inputMode="url" autoCapitalize="none" value={form.url} onChange={set("url")} aria-label="Ticket page" placeholder="https://" className={FIELD} data-testid="final-url" />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <button type="submit" disabled={add.isPending} className={BTN_PRIMARY} data-testid="final-add">{add.isPending ? "Adding" : "Add final"}</button>
          </div>
        </form>
      </Panel>

      <div className="h-8" />

      <Panel title="Coming up">
        {isLoading ? (
          <SwishLoader label="Loading finals" className="min-h-[120px]" />
        ) : error ? (
          <p className={ERROR}>The finals list couldn't be loaded. If this is new, the migration 20261230_ticket_finals.sql still needs applying.</p>
        ) : !finals?.length ? (
          <p className={HINT}>No finals added yet.</p>
        ) : (
          <ul className="-mt-4 divide-y divide-[color:var(--ch-border)]">
            {finals.map((f) => (
              <li key={f.id} className="flex items-center gap-4 py-3" data-testid={`final-${f.id}`}>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-[color:var(--ch-text)]">{f.name}</p>
                  <p className="mt-0.5 text-[13px] text-[color:var(--ch-text-2)]">{[when(f.matchtime), f.venue, labelOf(f.league_key)].filter(Boolean).join(" · ")}</p>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 block truncate text-[13px] text-[color:var(--ch-accent)] hover:underline">{f.url.replace(/^https:\/\//, "")}</a>
                </div>
                <button type="button" disabled={remove.isPending} onClick={() => { setProblem(""); remove.mutate(f.id); }} className={BTN_GHOST} aria-label={`Remove ${f.name}`}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </AdminPageShell>
  );
}
