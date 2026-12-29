import { Eye } from "lucide-react";
import { formatViewers } from "@/lib/gameViewers";

/** An eye and a number: how many people have this live game open. `label` spells out "watching" where there's room. */
export function ViewerCount({ count, label = false, className = "" }: { count: number; label?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold ${className}`} data-testid="viewer-count">
      <Eye className="h-[1.15em] w-[1.15em]" strokeWidth={2.2} aria-hidden="true" />
      <span aria-hidden="true"><span className="tabular-nums">{formatViewers(count)}</span>{label ? " watching" : ""}</span>
      <span className="sr-only">{count} people watching</span>
    </span>
  );
}
