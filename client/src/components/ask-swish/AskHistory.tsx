import { useState } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import { useAskSwish, type AskConversation } from "./AskSwishProvider";

/** "Today", "Yesterday", "Monday" this week, else "3 Dec". */
function when(at: number) {
  const d = new Date(at);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(d)) / 86400000);
  if (days <= 0) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString("en-GB", { weekday: "long" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** Groups for the list: Today, This week, Earlier. */
function group(at: number) {
  const days = (Date.now() - at) / 86400000;
  const today = new Date().toDateString() === new Date(at).toDateString();
  return today ? "Today" : days < 7 ? "This week" : "Earlier";
}

/**
 * Past Ask conversations on this device, newest first. Tapping one opens it
 * in place of the current conversation (which is already saved here).
 */
export default function AskHistory({ onClose, onOpened }: { onClose: () => void; onOpened?: () => void }) {
  const { history, conversationId, openConversation, deleteConversation, clearHistory } = useAskSwish();
  // Clearing everything asks once more, in place.
  const [confirming, setConfirming] = useState(false);
  const groups: [string, AskConversation[]][] = [];
  for (const c of history) {
    const g = group(c.at);
    const last = groups[groups.length - 1];
    if (last && last[0] === g) last[1].push(c);
    else groups.push([g, [c]]);
  }

  return createPortal(
    <div className="sa-pro fixed inset-0 z-[60] flex flex-col bg-[color:var(--ch-bg)] ask-history-in" role="dialog" aria-label="Ask history">
      <div className="clear-clock [--pad:20px] flex items-center justify-between gap-3 px-5 pt-[calc(env(safe-area-inset-top)+12px)] pb-3">
        <h2 className="ch-display text-[26px] font-bold tracking-tight text-[color:var(--ch-text)]">History</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close history"
          className="h-9 w-9 rounded-full grid place-items-center bg-[color:var(--ch-surface-3)] text-[color:var(--ch-text-2)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+24px)]">
        {history.length === 0 ? (
          <p className="px-2 pt-16 text-center text-[15px] text-[color:var(--ch-muted)]">
            Your questions to Swish will show here.
          </p>
        ) : (
          groups.map(([label, list]) => (
            <section key={label} className="mt-3">
              <h3 className="px-2 pb-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-[color:var(--ch-muted)]">{label}</h3>
              <ul className="flex flex-col">
                {list.map((c) => (
                  <li key={c.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        openConversation(c.id);
                        onClose();
                        onOpened?.();
                      }}
                      className="flex-1 min-w-0 text-left rounded-2xl px-3 py-3 active:bg-[color:var(--ch-surface-3)]"
                    >
                      <span className="block text-[15.5px] leading-snug font-medium text-[color:var(--ch-text)] line-clamp-2">{c.title}</span>
                      <span className="mt-0.5 block text-[12.5px] text-[color:var(--ch-muted)]">
                        {when(c.at)}
                        {c.turns.length > 1 && ` · ${c.turns.length} questions`}
                        {c.id === conversationId && " · Open now"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteConversation(c.id)}
                      aria-label={`Delete "${c.title}"`}
                      className="h-10 w-10 shrink-0 rounded-full grid place-items-center text-[color:var(--ch-muted)] active:bg-[color:var(--ch-surface-3)]"
                    >
                      <Trash2 className="h-[17px] w-[17px]" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
        <div className="mt-8 px-2 text-center">
          <p className="text-[12px] leading-snug text-[color:var(--ch-muted)]">
            Kept only on this device, for your account, and deleted after 90 days.
          </p>
          {history.length > 0 && (
            confirming ? (
              <div className="mt-3 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => { clearHistory(); setConfirming(false); }}
                  className="rounded-full bg-red-600 px-4 py-2 text-[13px] font-semibold text-white"
                >
                  Delete all conversations
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="rounded-full px-4 py-2 text-[13px] font-semibold text-[color:var(--ch-text-2)] bg-[color:var(--ch-surface-3)]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="mt-3 rounded-full px-4 py-2 text-[13px] font-semibold text-red-600 dark:text-red-400 bg-[color:var(--ch-surface-3)]"
              >
                Clear history
              </button>
            )
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
