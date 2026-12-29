import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Check, Loader2, RefreshCw } from "lucide-react";
import { authHeaders } from "@/lib/billingApi";
import { BTN_GHOST, ERROR, HINT, Panel } from "@/components/layout/proUi";
import { showWallClock, type FixtureFinding, type FixtureFindingKind } from "@shared/fixtureCheck";

/**
 * Fixtures that no longer match the league's official schedule (server/fixtureCheck.ts).
 * The check runs every morning; nothing changes until one is approved here.
 */

type Finding = Pick<FixtureFinding, "kind" | "ours" | "official"> & { id: string; competitionname: string; game_key: string };

const ACTION: Record<FixtureFindingKind, string> = {
  moved: "Use official time",
  teams: "Use official teams",
  missing: "Add game",
  dropped: "Mark postponed",
};

async function call(path: string, method: "GET" | "POST" = "GET") {
  const res = await fetch(`/api/admin/fixture-check${path}`, { method, headers: await authHeaders() });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json;
}

/** What each side says, one line per fact. */
function ours(f: Finding): string[] {
  if (!f.ours) return ["Not in our list"];
  const time = showWallClock(f.ours.time);
  return f.ours.status === "postponed" ? ["Postponed", `was ${time}`] : [time];
}

function official(f: Finding): string[] {
  if (!f.official) return ["No longer listed"];
  const time = showWallClock(f.official.time);
  return f.kind === "teams" ? [f.official.home, `v ${f.official.away}`, time] : [time];
}

const lines = (text: string[]) => text.map((line) => <span key={line} className="block">{line}</span>);

export function FixtureFindingList({ findings, working, onDecide }: { findings: Finding[]; working: string | null; onDecide: (f: Finding, action: "apply" | "ignore") => void }) {
  const competitions = Array.from(new Set(findings.map((f) => f.competitionname)));
  return (
    <div className="space-y-6" data-testid="fixture-findings">
      {competitions.map((name) => (
        <section key={name}>
          <h3 className="text-[13px] font-semibold text-[color:var(--ch-text-2)]">{name}</h3>
          <ul className="mt-1 divide-y divide-[color:var(--ch-border)]">
            {findings.filter((f) => f.competitionname === name).map((f) => {
              const game = f.ours ?? f.official!;
              return (
                <li key={f.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-3" data-testid={`fixture-${f.game_key}`}>
                  <p className="min-w-0 flex-1 basis-64 text-sm font-semibold text-[color:var(--ch-text)]">{game.home} v {game.away}</p>
                  <dl className="grid flex-1 basis-72 grid-cols-2 gap-x-4 text-[13px] tabular-nums">
                    <div><dt className={HINT}>Ours</dt><dd className="text-[color:var(--ch-text-2)]">{lines(ours(f))}</dd></div>
                    <div><dt className={HINT}>Official</dt><dd className="font-semibold text-[color:var(--ch-text)]">{lines(official(f))}</dd></div>
                  </dl>
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={working !== null} onClick={() => onDecide(f, "apply")} className={`${BTN_GHOST} !h-9 !w-36 !px-3 text-xs !text-[color:var(--ch-accent)]`} data-testid={`fixture-apply-${f.game_key}`}>
                      {working === f.id ? "Saving…" : ACTION[f.kind]}
                    </button>
                    <button type="button" disabled={working !== null} onClick={() => onDecide(f, "ignore")} className="h-9 px-3 text-xs font-semibold text-[color:var(--ch-muted)] hover:text-[color:var(--ch-text)] disabled:opacity-50" data-testid={`fixture-ignore-${f.game_key}`}>
                      Ignore
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default function FixtureCheckPanel() {
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setFindings((await call("")).findings);
    } catch (err: any) {
      setError(err.message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const checkNow = async () => {
    setChecking(true);
    setError("");
    try {
      const result = await call("/run", "POST");
      if (result.checked.length) setFindings(result.findings);
      if (result.failed.length) setError(result.failed.map((f: any) => `Couldn't check ${f.competition}: ${f.reason}`).join(" "));
    } catch (err: any) {
      setError(err.message);
    } finally {
      setChecking(false);
    }
  };

  const decide = async (f: Finding, action: "apply" | "ignore") => {
    setWorking(f.id);
    setError("");
    try {
      await call(`/${f.id}/${action}`, "POST");
      setFindings((list) => list?.filter((x) => x.id !== f.id) ?? null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setWorking(null);
    }
  };

  const n = findings?.length ?? 0;
  return (
    <Panel
      title={!findings ? "Official schedule" : n === 0 ? "Fixtures match the official schedule" : `${n} ${n === 1 ? "fixture doesn't" : "fixtures don't"} match the official schedule`}
      description="The SLB and women's SLB league and cup fixtures are checked every morning. Nothing changes until you approve it."
      action={
        <button type="button" onClick={() => void checkNow()} disabled={checking || working !== null} className={`${BTN_GHOST} !h-10 flex-none !px-3 text-xs`} data-testid="fixture-check-now">
          <RefreshCw className={`mr-1.5 h-4 w-4 ${checking ? "animate-spin" : ""}`} aria-hidden="true" /> {checking ? "Checking…" : "Check now"}
        </button>
      }
    >
      {error && <div role="alert" className={`mb-4 flex items-start gap-2 ${ERROR}`}><AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" /><p>{error}</p></div>}
      {!findings && !error && <Loader2 className="mx-auto my-8 h-6 w-6 animate-spin text-[color:var(--ch-accent)]" />}
      {findings && n === 0 && (
        <p className={`${HINT} flex items-center justify-center gap-2 py-8`}><Check className="h-4 w-4 text-[color:var(--ch-win)]" /> Nothing needs a decision.</p>
      )}
      {findings && n > 0 && <FixtureFindingList findings={findings} working={working} onDecide={(f, action) => void decide(f, action)} />}
    </Panel>
  );
}
