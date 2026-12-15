import { useEffect } from "react";
import { Link } from "wouter";
import { quotaMeter } from "@/lib/askSwish";
import { plusPath } from "@/lib/plusPlans";
import { useAskSwish } from "./AskSwishProvider";

/**
 * The usage meter: how many questions are left in the tightest window, with a
 * short bar that fills as they're used. Free accounts can tap through to
 * Swish+ for more; Swish+ accounts see the same meter, just for their larger
 * allowance.
 */
export default function AskUsage({ className = "" }: { className?: string }) {
  const { quota, refreshQuota } = useAskSwish();
  // Fetched when the meter first shows; answers keep it current after that.
  useEffect(() => { refreshQuota(); }, [refreshQuota]);
  const meter = quotaMeter(quota);
  if (!meter) return null;
  const empty = meter.left === 0;
  const low = !empty && meter.left / meter.max <= 0.2;
  const text = empty
    ? meter.resetAt
      ? `None left · more ${meter.resetAt.toLocaleString("en-GB", { weekday: "short", hour: "numeric", minute: "2-digit" })}`
      : "None left " + meter.label
    : `${meter.left} of ${meter.max} left ${meter.label}`;
  const body = (
    <>
      <span className="relative h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-slate-300/60 dark:bg-white/15" aria-hidden="true">
        <span
          className={`absolute inset-y-0 left-0 rounded-full ${empty || low ? "bg-red-500" : "bg-orange-500"}`}
          style={{ width: `${Math.round((1 - meter.used) * 100)}%` }}
        />
      </span>
      <span className="whitespace-nowrap">{text}</span>
    </>
  );
  const cls = `inline-flex items-center gap-2 h-8 rounded-full px-3 text-[12px] font-semibold text-slate-600 dark:text-neutral-300 ${className}`;
  return meter.free ? (
    <Link href={plusPath()} className={cls} aria-label={`${text}. Get more with Swish+`}>{body}</Link>
  ) : (
    <span className={cls} aria-label={text}>{body}</span>
  );
}
