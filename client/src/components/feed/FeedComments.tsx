import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, Flag, MessageCircle, Trash2 } from "lucide-react";
import { SendIcon } from "@/components/ui/animated-state-icons";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { REPORT_REASONS, useBlockedUsers, useComments, usePostComment, useRemoveComment, useReportComment, useSetBlocked, type FeedComment } from "@/lib/feedComments";
import { SwishLoader } from "@/components/ui/swish-loader";

const MAX = 500;

/** The speech-bubble button under a post, beside the like. */
export function CommentButton({ count, onOpen }: { count: number | undefined; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={count ? `${count} comments` : "Comment"}
      className="inline-flex items-center gap-1.5 text-[13px] tabular-nums py-1 pr-2 text-[color:var(--ch-muted)]"
    >
      <MessageCircle className="h-[18px] w-[18px]" aria-hidden="true" />
      {count ? count : ""}
    </button>
  );
}

function ago(at: string) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

function Comment({ c, mine, postKey, signedIn }: { c: FeedComment; mine: boolean; postKey: string; signedIn: boolean }) {
  const remove = useRemoveComment(postKey);
  const report = useReportComment(postKey);
  const block = useSetBlocked();
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const held = c.status === "held";
  return (
    <li className="py-3">
      <div className="flex items-baseline gap-2 text-[13px]">
        <span className="font-semibold text-[color:var(--ch-text)] [overflow-wrap:anywhere]">{c.author_name}</span>
        <span className="text-[color:var(--ch-muted)]">{ago(c.created_at)}</span>
        <span className="ml-auto flex shrink-0 items-center">
          {mine ? (
            <button
              type="button"
              onClick={() => remove.mutate(c.id)}
              disabled={remove.isPending}
              aria-label="Delete your comment"
              className="p-1 text-[color:var(--ch-muted)]"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            !reported && (
              <button type="button" onClick={() => setReporting((v) => !v)} aria-label="Report or block" aria-expanded={reporting} className="p-1 text-[color:var(--ch-muted)]">
                <Flag className="h-4 w-4" aria-hidden="true" />
              </button>
            )
          )}
        </span>
      </div>
      <p className={`mt-0.5 whitespace-pre-line text-[15px] leading-snug [overflow-wrap:anywhere] ${held ? "text-[color:var(--ch-muted)]" : "text-[color:var(--ch-text)]"}`}>{c.body}</p>
      {held && <p className="mt-1 text-[12px] text-[color:var(--ch-muted)]">Only you can see this. It's waiting for a moderator.</p>}
      {reported && <p className="mt-1 text-[12px] text-[color:var(--ch-muted)]">Thanks. A moderator will take a look.</p>}
      {reporting && !reported && (
        <div className="mt-2">
          <p className="text-[12px] text-[color:var(--ch-muted)]">What's wrong with it?</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {REPORT_REASONS.map((r) => (
              <button
                key={r.value}
                type="button"
                disabled={report.isPending}
                onClick={() =>
                  report.mutate({ id: c.id, reason: r.value }, { onSuccess: () => { setReported(true); setReporting(false); } })
                }
                className="rounded-full border border-[color:var(--ch-border)] px-3 py-1 text-[12px] font-medium text-[color:var(--ch-text)]"
              >
                {r.label}
              </button>
            ))}
          </div>
          {report.error && <p className="mt-1 text-[12px] text-rose-500">{report.error.message}</p>}
          {signedIn && (
            <p className="mt-2.5 text-[12px] text-[color:var(--ch-muted)]">
              <button
                type="button"
                disabled={block.isPending}
                onClick={() => block.mutate({ ids: [c.user_id], blocked: true })}
                className="font-semibold text-rose-500 disabled:opacity-50"
              >
                Block {c.author_name}
              </button>
              {" "}and you won't see their comments.
            </p>
          )}
          {block.error && <p className="mt-1 text-[12px] text-rose-500">{block.error.message}</p>}
        </div>
      )}
    </li>
  );
}

/**
 * A post's comments in a sheet from the bottom: the conversation, oldest
 * first, and a box to add to it. Comments are checked before anyone else sees
 * them, and the sheet says so up front.
 */
export function CommentsSheet({ postKey, headline, onClose }: { postKey: string | null; headline: string; onClose: () => void }) {
  const { user } = useAuth();
  const { data: all = [], isLoading, isError } = useComments(postKey);
  // People you've blocked are left out, with a line saying so and a way back.
  const blockedIds = useBlockedUsers();
  const comments = all.filter((c) => !blockedIds.includes(c.user_id));
  const hiddenFrom = Array.from(new Set(all.filter((c) => blockedIds.includes(c.user_id)).map((c) => c.user_id)));
  const unblock = useSetBlocked();
  const post = usePostComment(postKey ?? "");
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  // The checks would hold this comment: ask the author to rethink it before
  // posting. Editing the text clears it; "Post anyway" sends it to a moderator.
  const [nudge, setNudge] = useState<string | null>(null);
  const listEnd = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setText("");
    setNotice(null);
    setNudge(null);
    post.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postKey]);

  useEffect(() => {
    listEnd.current?.scrollIntoView({ block: "end" });
  }, [comments.length]);

  const submit = (confirm = false) => {
    const body = text.trim();
    if (!body || post.isPending) return;
    setNotice(null);
    post.mutate(
      { body, headline, confirm },
      {
        onSuccess: (r) => {
          if (r.nudge) {
            setNudge(r.message);
            return;
          }
          setNudge(null);
          setText("");
          setNotice(r.held ? r.message ?? "Your comment is waiting for a moderator." : null);
        },
      },
    );
  };

  return (
    <Sheet open={!!postKey} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="sa-pro flex max-h-[85dvh] flex-col gap-0 rounded-t-2xl border-[color:var(--ch-border)] bg-[color:var(--ch-bg)] p-0 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="px-5 pt-4 pb-2 border-b border-[color:var(--ch-border)]">
          <SheetTitle className="text-[17px] font-bold text-[color:var(--ch-text)]">Comments</SheetTitle>
          <SheetDescription className="mt-0.5 pr-8 text-[12px] leading-snug text-[color:var(--ch-muted)]">
            Talk basketball: criticise the play, not the person. Every comment is checked before others see it.
          </SheetDescription>
        </div>

        <div className="min-h-[120px] flex-1 overflow-y-auto overscroll-contain px-5">
          {isLoading && <SwishLoader label="Loading comments" className="min-h-[120px]" />}
          {isError && <p className="py-8 text-center text-sm text-[color:var(--ch-muted)]">Comments didn't load. Try again in a moment.</p>}
          {!isLoading && !isError && !all.length && <p className="py-8 text-center text-sm text-[color:var(--ch-muted)]">No comments yet. Start the conversation.</p>}
          <ul className="divide-y divide-[color:var(--ch-border)]">
            {comments.map((c) => (
              <Comment key={c.id} c={c} mine={c.user_id === user?.id} postKey={postKey ?? ""} signedIn={!!user} />
            ))}
          </ul>
          {all.length > comments.length && (
            <p className="py-3 text-[12px] text-[color:var(--ch-muted)]">
              {all.length - comments.length === 1 ? "1 comment" : `${all.length - comments.length} comments`} from people you've blocked {all.length - comments.length === 1 ? "is" : "are"} hidden.{" "}
              <button
                type="button"
                disabled={unblock.isPending}
                onClick={() => unblock.mutate({ ids: hiddenFrom, blocked: false })}
                className="font-semibold text-[color:var(--ch-accent)] disabled:opacity-50"
              >
                Unblock {hiddenFrom.length === 1 ? "them" : `all ${hiddenFrom.length}`}
              </button>
            </p>
          )}
          <div ref={listEnd} />
        </div>

        <div className="border-t border-[color:var(--ch-border)] px-4 py-3">
          {!user ? (
            <p className="text-sm text-[color:var(--ch-text-2)]">
              <Link href="/auth" onClick={onClose} className="font-semibold text-[color:var(--ch-accent)]">Log in</Link> to join the conversation.
            </p>
          ) : (
            <>
              {(notice || post.error) && (
                <p className={`mb-2 text-[12px] ${post.error ? "text-rose-500" : "text-[color:var(--ch-muted)]"}`}>{post.error ? post.error.message : notice}</p>
              )}
              {nudge && (
                <div role="alert" className="mb-3">
                  <p className="flex items-center gap-1.5 text-[14px] font-semibold text-[color:var(--ch-text)]">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
                    Want to rethink this?
                  </p>
                  <p className="mt-0.5 text-[13px] leading-snug text-[color:var(--ch-text-2)]">
                    {nudge} If you post it anyway, a moderator checks it before anyone else sees it.
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setNudge(null);
                        box.current?.focus();
                      }}
                      className="h-9 rounded-full bg-orange-500 px-4 text-sm font-semibold text-white"
                    >
                      Edit it
                    </button>
                    <button
                      type="button"
                      onClick={() => submit(true)}
                      disabled={post.isPending}
                      className="h-9 rounded-full px-3 text-sm font-medium text-[color:var(--ch-text-2)] disabled:opacity-40"
                    >
                      {post.isPending ? "Posting…" : "Post anyway"}
                    </button>
                  </div>
                </div>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  ref={box}
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value.slice(0, MAX));
                    if (nudge) setNudge(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !nudge) submit();
                  }}
                  rows={1}
                  placeholder="Add a comment"
                  aria-label="Your comment"
                  className="max-h-32 min-h-[40px] flex-1 resize-none rounded-2xl border border-[color:var(--ch-border)] bg-transparent px-3.5 py-2 text-[15px] text-[color:var(--ch-text)] placeholder:text-[color:var(--ch-muted)] focus:outline-none focus:border-orange-500 [field-sizing:content]"
                />
                {!nudge && (
                  <button
                    type="button"
                    onClick={() => submit()}
                    disabled={!text.trim() || post.isPending}
                    className="h-10 shrink-0 inline-flex items-center gap-1.5 rounded-full bg-orange-500 pl-3.5 pr-4 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    <SendIcon active={post.isPending} size={16} weight={3.4} />
                    {post.isPending ? "Checking…" : "Post"}
                  </button>
                )}
              </div>
              {text.length > MAX - 80 && <p className="mt-1 text-right text-[11px] tabular-nums text-[color:var(--ch-muted)]">{MAX - text.length} left</p>}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
