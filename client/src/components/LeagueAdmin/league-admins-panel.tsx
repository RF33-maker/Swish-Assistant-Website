import { useEffect, useState, type FormEvent } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { BTN_GHOST, BTN_PRIMARY, ERROR, FIELD, HINT, Panel, TALL } from "@/components/layout/proUi";

type LeagueAdminRow = {
  user_id: string;
  email: string;
  role: "creator" | "admin" | "season";
};

const ROLE_LABEL: Record<LeagueAdminRow["role"], string> = {
  creator: "Creator",
  admin: "Admin",
  season: "Admin of the whole season",
};

/** Who can run this league: the creator first, then anyone they or another admin added. */
export default function LeagueAdminsPanel({ leagueId, currentUserId }: { leagueId: string; currentUserId?: string }) {
  const [admins, setAdmins] = useState<LeagueAdminRow[] | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    const { data, error: loadError } = await supabase.rpc("competition_admins", { p_league_id: leagueId });
    if (loadError) {
      console.error("Error loading league admins:", loadError.message);
      setError("Couldn't load the admins. Reload the page to try again.");
      return;
    }
    setAdmins((data || []) as LeagueAdminRow[]);
  };

  useEffect(() => {
    setAdmins(null);
    setError("");
    setNotice("");
    load();
  }, [leagueId]);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const address = email.trim();
    if (!address) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { data, error: addError } = await supabase.rpc("add_competition_admin", {
      p_league_id: leagueId,
      p_email: address,
    });
    if (addError) {
      console.error("Error adding league admin:", addError.message);
      setError("Couldn't add that admin. Try again.");
    } else if (data === "no_account") {
      setError("No confirmed account uses that email. Ask them to sign up first, then add them.");
    } else {
      setNotice(data === "already" ? `${address} is already an admin.` : `${address} is now an admin.`);
      setEmail("");
      await load();
    }
    setBusy(false);
  };

  const remove = async (admin: LeagueAdminRow) => {
    const own = admin.user_id === currentUserId;
    const question = own
      ? "Remove yourself as an admin? You will lose access to this page."
      : `Remove ${admin.email} as an admin?`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setError("");
    setNotice("");
    const { error: removeError } = await supabase
      .from("competition_managers")
      .delete()
      .eq("league_id", leagueId)
      .eq("user_id", admin.user_id);
    if (removeError) {
      console.error("Error removing league admin:", removeError.message);
      setError("Couldn't remove that admin. Try again.");
    } else if (own) {
      window.location.reload();
      return;
    } else {
      await load();
    }
    setBusy(false);
  };

  return (
    <Panel
      title="League admins"
      icon={ShieldCheck}
      description="Admins can edit this league and add other admins. The creator can't be removed."
      className="md:col-span-2"
    >
      {admins === null ? (
        !error && <Loader2 className="h-5 w-5 animate-spin text-[color:var(--ch-accent)]" aria-label="Loading admins" />
      ) : (
        <ul className="divide-y divide-[color:var(--ch-border)]">
          {admins.map((admin) => (
            <li key={admin.user_id} className="flex min-h-14 items-center justify-between gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-all text-sm font-medium text-[color:var(--ch-text)]">
                  {admin.email}
                  {admin.user_id === currentUserId && <span className="text-[color:var(--ch-muted)]"> (you)</span>}
                </p>
                <p className={HINT}>{ROLE_LABEL[admin.role]}</p>
              </div>
              {admin.role === "admin" && (
                <button
                  type="button"
                  onClick={() => remove(admin)}
                  disabled={busy}
                  className={`${BTN_GHOST} flex-none hover:!text-[color:var(--ch-loss)]`}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="mt-4 flex flex-col gap-2.5 md:flex-row">
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Their account email"
          aria-label="Email of the new admin"
          className={`${FIELD} !h-11`}
        />
        <button type="submit" disabled={busy || !email.trim()} className={`${BTN_PRIMARY} ${TALL} flex-none`}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Add admin
        </button>
      </form>
      {error && <p role="alert" className={`${ERROR} mt-2`}>{error}</p>}
      {notice && <p role="status" className="mt-2 text-[13px] text-[color:var(--ch-text-2)]">{notice}</p>}
    </Panel>
  );
}
