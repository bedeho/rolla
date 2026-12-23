// One conversation with the analyst: its messages, the answer on its way, and asking a question.
// The Conversations page and an instructional's Conversation tab both hold theirs with this.
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisModel } from "../../shared/models";
import type { ChatMessage, ReasoningEffort, WatchContext } from "../../shared/types";
import { ipcErrorMessage } from "./ui-helpers";
import { notifyError } from "./feedback";
import { askPerson } from "./question";

/** Told to every view of a conversation when it is cleared, so each shows it empty. */
const CLEARED = "rolla-chat-cleared";

export const RESEARCHING = "Researching your instructional library…";

const note = (sessionId: string, role: ChatMessage["role"], text: string): ChatMessage => ({
  id: crypto.randomUUID(),
  sessionId,
  role,
  text,
  citations: [],
  createdAt: new Date().toISOString(),
});

export type AskOptions = {
  /** The question is already in the chat and got no answer: ask it again without adding it. */
  retry?: boolean;
  /** The conversation was made a moment ago for this question, so it has no history to read. */
  fresh?: boolean;
  /** Where the viewer is, for a conversation about the instructional they are watching. */
  context?: WatchContext | null;
};

export type Chat = {
  messages: ChatMessage[];
  loading: boolean;
  error: unknown;
  reload: () => void;
  /** An answer is on its way, in this conversation or one left a moment ago. */
  busy: boolean;
  /** The answer on its way belongs to the conversation shown. */
  answering: boolean;
  draft: string;
  /** What the analyst has done so far on the question in hand, newest last. */
  trail: string[];
  /** The last question when it has no answer: the request failed, or the app closed while it ran. */
  unanswered: ChatMessage | null;
  ask: (sessionId: string, text: string, options?: AskOptions) => Promise<void>;
  /** Empty the conversation shown, once the reader confirms: its history goes for good. `name` is what the question calls it. */
  clear: (name: string) => Promise<void>;
  clearing: boolean;
  /** Show the wait before the conversation exists, while it is being made. */
  prepare: () => void;
  /** Making the conversation failed: stop waiting. */
  abandon: () => void;
  /** Was `id` already in the conversation when it opened? Newer messages animate in. */
  isHistory: (id: string) => boolean;
  /** Goes up each time the conversation's history is read, and each time a question is asked. */
  loadCount: number;
  askCount: number;
};

/**
 * One conversation with the analyst. Answers are streamed to every window listener, tagged with
 * their conversation, so several of these can be mounted at once without showing each other's.
 */
export function useChat(
  sessionId: string | null,
  { model, effort, onAnswered }: { model: AnalysisModel; effort: ReasoningEffort; onAnswered?: () => void },
): Chat {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [trail, setTrail] = useState<string[]>([]);
  const [loadCount, setLoadCount] = useState(0);
  const [askCount, setAskCount] = useState(0);
  const history = useRef(new Set<string>());
  const shown = useRef(sessionId);
  shown.current = sessionId;
  const askingRef = useRef<string | null>(null);
  const fresh = useRef<string | null>(null);
  const answered = useRef(onAnswered);
  answered.current = onAnswered;
  const status = useCallback(
    (text: string) => setTrail((current) => (!text ? [] : current[current.length - 1] === text ? current : [...current, text])),
    [],
  );
  const finish = useCallback(() => {
    askingRef.current = null;
    setAsking(null);
    setDraft("");
    setBusy(false);
    status("");
  }, [status]);

  useEffect(() => {
    // A conversation made for the question being asked has nothing saved yet; reading it now
    // would only wipe the question off the screen.
    if (sessionId && fresh.current === sessionId) {
      fresh.current = null;
      return;
    }
    setMessages([]);
    setError(null);
    if (!sessionId) return;
    let cancelled = false;
    setLoading(true);
    window.rolla.sessions.messages(sessionId).then(
      (loaded) => {
        if (cancelled) return;
        history.current = new Set(loaded.map((message) => message.id));
        setMessages(loaded);
        setLoading(false);
        setLoadCount((count) => count + 1);
      },
      (reason) => {
        if (cancelled) return;
        setError(reason);
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sessionId, attempt]);

  useEffect(
    () =>
      window.rolla.sessions.onEvent((event) => {
        if (event.sessionId !== askingRef.current) {
          // Answered from another view of this conversation: read it again to show both sides.
          if (event.type === "complete" && event.sessionId === shown.current) setAttempt((count) => count + 1);
          return;
        }
        const visible = event.sessionId === shown.current;
        if (event.type === "tool") status(event.text || RESEARCHING);
        if (event.type === "delta") setDraft((current) => current + (event.text || ""));
        if (event.type === "replace") setDraft(event.text || "");
        if (event.type === "complete" && event.message) {
          if (visible) setMessages((current) => [...current, event.message!]);
          finish();
          answered.current?.();
        }
        if (event.type === "error") {
          if (visible) setMessages((current) => [...current, note(event.sessionId, "system", event.text || "Analysis failed")]);
          finish();
        }
      }),
    [finish, status],
  );

  // A chart in an answer was changed, here or in another view of the conversation.
  useEffect(
    () =>
      window.rolla.charts.onUpdate(({ owner, text, citations }) => {
        if (owner.kind === "message") setMessages((current) => current.some((message) => message.id === owner.id) ? current.map((message) => (message.id === owner.id ? { ...message, text, citations } : message)) : current);
      }),
    [],
  );

  const ask = useCallback(
    async (to: string, text: string, options: AskOptions = {}) => {
      askingRef.current = to;
      setAsking(to);
      if (options.fresh) fresh.current = to;
      setDraft("");
      setBusy(true);
      status(RESEARCHING);
      if (!options.retry) setMessages((current) => [...current, note(to, "user", text)]);
      setAskCount((count) => count + 1);
      try {
        await window.rolla.sessions.send(to, text, model, effort, options.retry ?? false, options.context ?? null);
      } catch (reason) {
        // The reason goes under the question, which stays there to ask again.
        if (shown.current === to) setMessages((current) => [...current, note(to, "system", ipcErrorMessage(reason))]);
      }
      // The answer or the failure has normally arrived as an event by now.
      if (askingRef.current === to) finish();
    },
    [effort, finish, model, status],
  );
  useEffect(() => {
    const cleared = (event: Event) => {
      if ((event as CustomEvent<string>).detail === shown.current) setAttempt((count) => count + 1);
    };
    window.addEventListener(CLEARED, cleared);
    return () => window.removeEventListener(CLEARED, cleared);
  }, []);
  const [clearing, setClearing] = useState(false);
  const clear = useCallback(
    async (name: string) => {
      if (!sessionId || busy) return;
      if (!(await askPerson({ title: `Clear ${name}?`, detail: "This permanently removes its history.", confirm: "Clear conversation", danger: true }))) return;
      setClearing(true);
      try {
        await window.rolla.sessions.clear(sessionId);
        window.dispatchEvent(new CustomEvent(CLEARED, { detail: sessionId }));
      } catch (reason) {
        notifyError("Couldn’t clear this conversation", reason);
      } finally {
        setClearing(false);
      }
    },
    [busy, sessionId],
  );
  const prepare = useCallback(() => {
    setDraft("");
    setBusy(true);
    status(RESEARCHING);
  }, [status]);

  const answering = busy && asking === sessionId;
  const lastExchange = messages.findLast((message) => message.role !== "system");
  const unanswered = !busy && lastExchange?.role === "user" && lastExchange.sessionId === sessionId ? lastExchange : null;
  return {
    messages,
    loading,
    error,
    reload: useCallback(() => setAttempt((count) => count + 1), []),
    busy,
    answering,
    draft: answering ? draft : "",
    trail,
    unanswered,
    ask,
    clear,
    clearing,
    prepare,
    abandon: finish,
    isHistory: useCallback((id: string) => history.current.has(id), []),
    loadCount,
    askCount,
  };
}
