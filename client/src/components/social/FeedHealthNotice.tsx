import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { supabase } from "@/lib/supabase";

/** A warning when the Basketball England scores or cup results have fallen behind. Silent otherwise. */
export default function FeedHealthNotice() {
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) return;
      const res = await fetch("/api/admin/feed-health", { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const json = await res.json();
      if (live) setProblems(json.problems ?? []);
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (problems.length === 0) return null;
  return (
    <div role="alert" className="mb-4 flex items-start gap-2.5 text-[13px] text-[color:var(--ch-text)]" data-testid="feed-health-notice">
      <TriangleAlert className="mt-0.5 h-4 w-4 flex-none text-[color:var(--ch-accent)]" aria-hidden="true" />
      <p>
        <span className="font-semibold">Basketball England data is behind.</span>{" "}
        <span className="text-[color:var(--ch-text-2)]">{problems.join(" ")}</span>
      </p>
    </div>
  );
}
