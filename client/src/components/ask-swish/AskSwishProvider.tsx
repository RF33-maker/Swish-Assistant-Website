import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import { fetchQuota, streamAsk, type AskQuota, type AskScope, type AskSurface, type AskTurn } from "@/lib/askSwish";
import { track } from "@/lib/usage";

/**
 * One conversation for the whole site.
 *
 * The panel can be opened from the rail, the floating pill or any page, and
 * the thread survives navigation: ask about a game, open the player's page,
 * ask a follow-up. Pages declare what they are showing with `useAskScope`,
 * and the latest declaration is what the assistant looks at by default.
 * The thread is kept in sessionStorage so a reload doesn't lose it.
 */

const STORAGE_KEY = "swish:ask:turns";
const MAX_TURNS = 30;

/**
 * Past conversations, kept on this device (localStorage) so the history
 * survives the app closing. The open conversation is saved into it as each
 * answer finishes, so "History" always includes it.
 *
 * Retention (docs/ai/ask-swish-responsible-ai.md): kept per account (another
 * account on the same phone sees none of it, and signing out hides it), and
 * a conversation is deleted 90 days after its last answer. The user can clear
 * it all at any time.
 */
const HISTORY_KEY = "swish:ask:history";
const HISTORY_DAYS = 90;
const historyKey = (userId: string) => `${HISTORY_KEY}:${userId}`;
const fresh = (list: AskConversation[]) => list.filter((c) => Date.now() - c.at < HISTORY_DAYS * 86400000);
const CURRENT_KEY = "swish:ask:current";
const MAX_CONVERSATIONS = 40;

export interface AskConversation {
  id: string;
  /** The first question. */
  title: string;
  /** Last answer, ms since epoch. */
  at: number;
  turns: AskTurn[];
}

function loadHistory(userId: string | null): AskConversation[] {
  if (!userId) return [];
  try {
    // The first version kept one unlabelled list (15 Dec 2026, testers only):
    // it moves to whoever signs in first, then is gone.
    const legacy = window.localStorage.getItem(HISTORY_KEY);
    if (legacy) {
      if (!window.localStorage.getItem(historyKey(userId))) window.localStorage.setItem(historyKey(userId), legacy);
      window.localStorage.removeItem(HISTORY_KEY);
    }
    const raw = window.localStorage.getItem(historyKey(userId));
    return raw ? fresh(JSON.parse(raw) as AskConversation[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(userId: string | null, list: AskConversation[]) {
  if (!userId) return;
  try {
    if (list.length) window.localStorage.setItem(historyKey(userId), JSON.stringify(fresh(list).slice(0, MAX_CONVERSATIONS)));
    else window.localStorage.removeItem(historyKey(userId));
  } catch { /* storage full or blocked */ }
}

const newConversationId = () => `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

interface AskSwishContextValue {
  isOpen: boolean;
  open: (question?: string) => void;
  close: () => void;
  toggle: () => void;
  scope: AskScope | null;
  setScope: (scope: AskScope | null) => void;
  /** Ask about everything rather than the page you came from (until a page sets a scope again). */
  clearScope: () => void;
  surface: AskSurface;
  setSurface: (surface: AskSurface) => void;
  turns: AskTurn[];
  busy: boolean;
  ask: (question: string) => void;
  stop: () => void;
  reset: () => void;
  /** Past conversations on this device, newest first (the open one included). */
  history: AskConversation[];
  /** The open conversation's id, to mark it in the history. */
  conversationId: string;
  /** Deletes every past conversation on this device for this account, and the open one. */
  clearHistory: () => void;
  /** Opens a past conversation in place of the current one. */
  openConversation: (id: string) => void;
  deleteConversation: (id: string) => void;
  /** The account's allowance, refreshed on open and after every answer. */
  quota: AskQuota | null;
  refreshQuota: () => void;
  /** Called with the finished answer of each turn (the scout editor inserts it). */
  onAnswer: React.MutableRefObject<((text: string) => void) | null>;
}

const AskSwishContext = createContext<AskSwishContextValue | null>(null);

function loadTurns(): AskTurn[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const turns = raw ? (JSON.parse(raw) as AskTurn[]) : [];
    // A turn cut off by a reload should not look like it is still streaming.
    return turns.map((t) => (t.done ? t : { ...t, done: true, status: null, error: t.answer ? null : { message: "That answer was interrupted." } }));
  } catch {
    return [];
  }
}

function saveTurns(turns: AskTurn[]) {
  try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-MAX_TURNS))); } catch { /* storage full or blocked */ }
}

export function AskSwishProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [scope, setScopeState] = useState<AskScope | null>(null);
  const [surface, setSurface] = useState<AskSurface>("site");
  const [turns, setTurns] = useState<AskTurn[]>(() => (typeof window === "undefined" ? [] : loadTurns()));
  const [busy, setBusy] = useState(false);
  const { user, isLoading: authLoading } = useAuth() as { user: { id: string } | null; isLoading?: boolean };
  const userId: string | null = user?.id ?? null;
  const [history, setHistory] = useState<AskConversation[]>([]);
  // Whose history is loaded: saving waits until it matches, so one account's
  // list is never written under another's name.
  const [historyOwner, setHistoryOwner] = useState<string | null | undefined>(undefined);
  const [conversationId, setConversationId] = useState<string>(() => {
    try { return window.sessionStorage.getItem(CURRENT_KEY) || newConversationId(); } catch { return newConversationId(); }
  });
  useEffect(() => { try { window.sessionStorage.setItem(CURRENT_KEY, conversationId); } catch { /* blocked */ } }, [conversationId]);
  useEffect(() => {
    if (authLoading) return;
    if (historyOwner !== undefined && historyOwner !== userId) {
      // Signed out or a different account: the open conversation goes too.
      abortRef.current?.abort();
      setTurns([]);
      setConversationId(newConversationId());
    }
    setHistory(loadHistory(userId));
    setHistoryOwner(userId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, authLoading]);
  useEffect(() => { if (historyOwner === userId) saveHistory(userId, history); }, [history, historyOwner, userId]);
  // Save the open conversation into the history once its answers are in.
  useEffect(() => {
    const finished = turns.filter((t) => t.done && !t.error);
    if (finished.length === 0 || turns.some((t) => !t.done)) return;
    setHistory((prev) => {
      // Opening an old conversation changes nothing: only a new answer moves it to the top.
      const had = prev.find((c) => c.id === conversationId);
      if (had && had.turns.length === finished.length) return prev;
      return [
        { id: conversationId, title: finished[0].question, at: Date.now(), turns: finished.slice(-MAX_TURNS) },
        ...prev.filter((c) => c.id !== conversationId),
      ];
    });
  }, [turns, conversationId]);
  const [quota, setQuota] = useState<AskQuota | null>(null);
  const refreshQuota = useCallback(() => { fetchQuota().then(setQuota).catch(() => {}); }, []);
  useEffect(() => { if (isOpen) refreshQuota(); }, [isOpen, refreshQuota]);
  const abortRef = useRef<AbortController | null>(null);
  const onAnswer = useRef<((text: string) => void) | null>(null);
  const [location] = useLocation();

  useEffect(() => { saveTurns(turns); }, [turns]);
  // The scope follows the page; a change of page outside the panel's own
  // route also closes nothing — the user may well be reading an answer.
  useEffect(() => { if (location.startsWith("/ask")) setIsOpen(false); }, [location]);

  const setScope = useCallback((next: AskScope | null) => {
    setScopeState((prev) => {
      if (!next) return prev;
      const same = prev && JSON.stringify(prev) === JSON.stringify(next);
      return same ? prev : next;
    });
  }, []);

  const clearScope = useCallback(() => setScopeState(null), []);

  const stop = useCallback(() => { abortRef.current?.abort(); abortRef.current = null; setBusy(false); }, []);

  const ask = useCallback((question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const turn: AskTurn = { id, question: q, answer: "", cards: [], nav: [], followUps: [], status: "Thinking…", error: null, done: false };
    const history = turns.filter((t) => t.done && !t.error).slice(-6).flatMap((t) => [
      { role: "user" as const, content: t.question },
      { role: "assistant" as const, content: t.answer || "(answered with a card)" },
    ]);
    setTurns((prev) => [...prev, turn]);
    setBusy(true);
    track("question_asked", { from: surface, about: scope ? "one_page" : "everything" });
    const controller = new AbortController();
    abortRef.current = controller;
    const update = (patch: (t: AskTurn) => AskTurn) => setTurns((prev) => prev.map((t) => (t.id === id ? patch(t) : t)));
    let answer = "";
    streamAsk({ messages: [...history, { role: "user", content: q }], scope: scope ?? undefined, surface }, (event) => {
      switch (event.type) {
        case "status": update((t) => ({ ...t, status: event.text })); break;
        case "card": update((t) => ({ ...t, cards: [...t.cards, event.card], status: null })); break;
        case "text": answer += event.delta; update((t) => ({ ...t, answer: t.answer + event.delta, status: null })); break;
        case "nav": update((t) => ({ ...t, nav: event.buttons })); break;
        case "followups": update((t) => ({ ...t, followUps: event.questions })); break;
        case "error": update((t) => ({ ...t, error: { message: event.message, code: event.code }, status: null })); if (event.quota) setQuota(event.quota); break;
        case "done": if (event.quota) setQuota(event.quota); break;
      }
    }, controller.signal)
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        update((t) => ({ ...t, error: { message: err instanceof Error ? err.message : "Ask Swish is unreachable right now." } }));
      })
      .finally(() => {
        update((t) => ({ ...t, done: true, status: null }));
        if (abortRef.current === controller) { abortRef.current = null; setBusy(false); }
        if (answer && onAnswer.current) onAnswer.current(answer);
      });
  }, [busy, turns, scope, surface]);

  const open = useCallback((question?: string) => {
    setIsOpen(true);
    if (question) setTimeout(() => ask(question), 0);
  }, [ask]);
  const close = useCallback(() => setIsOpen(false), []);
  const toggle = useCallback(() => setIsOpen((v) => !v), []);
  // A new chat: the old one is already in the history.
  const reset = useCallback(() => { stop(); setTurns([]); setConversationId(newConversationId()); }, [stop]);
  const openConversation = useCallback((id: string) => {
    const found = history.find((c) => c.id === id);
    if (!found) return;
    stop();
    setConversationId(id);
    setTurns(found.turns);
  }, [history, stop]);
  const clearHistory = useCallback(() => {
    stop();
    setHistory([]);
    setTurns([]);
    setConversationId(newConversationId());
  }, [stop]);
  const deleteConversation = useCallback((id: string) => {
    setHistory((prev) => prev.filter((c) => c.id !== id));
    if (id === conversationId) { stop(); setTurns([]); setConversationId(newConversationId()); }
  }, [conversationId, stop]);

  const value = useMemo<AskSwishContextValue>(() => ({ isOpen, open, close, toggle, scope, setScope, clearScope, surface, setSurface, turns, busy, ask, stop, reset, history, conversationId, openConversation, deleteConversation, clearHistory, quota, refreshQuota, onAnswer }), [isOpen, open, close, toggle, scope, setScope, clearScope, surface, turns, busy, ask, stop, reset, history, conversationId, openConversation, deleteConversation, clearHistory, quota, refreshQuota]);
  return <AskSwishContext.Provider value={value}>{children}</AskSwishContext.Provider>;
}

export function useAskSwish(): AskSwishContextValue {
  const ctx = useContext(AskSwishContext);
  if (!ctx) throw new Error("useAskSwish must be used within AskSwishProvider");
  return ctx;
}

/**
 * Pages call this with what they are showing. The scope sticks after the
 * page unmounts (so a follow-up asked from the next page still refers to it)
 * until another page declares its own.
 */
export function useAskScope(scope: AskScope | null, surface: AskSurface = "site") {
  const { setScope, setSurface } = useAskSwish();
  const key = JSON.stringify(scope);
  useEffect(() => {
    if (scope && (scope.leagueId || scope.gameKey || scope.teamName || scope.playerName)) setScope(scope);
    setSurface(surface);
    return () => { setSurface("site"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, surface, setScope, setSurface]);
}
