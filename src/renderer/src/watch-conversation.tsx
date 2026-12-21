// An instructional's Conversation tab on the Watch page: the same chat as the Conversations page,
// kept for this instructional and reaching it alone. Its clips open as clip tabs in the player
// beside it instead of in players of their own.
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Bot, Eraser, Map as MapIcon } from "lucide-react";
import type { AnalysisModel } from "../../shared/models";
import type { Citation, Instructional, ReasoningEffort, Video, WatchContext } from "../../shared/types";
import { ChatMessages, Composer } from "./chat";
import { COMPACTIFY_PROMPT, useChat } from "./use-chat";
import { INSTRUCTIONAL_MAP_PROMPT } from "../../shared/instructional-map";
import type { ChatBlocker } from "./quizzes";
import { notifyError, useResource } from "./feedback";
import { ErrorNotice } from "./feedback-ui";
import { ClipTabContext, WatchOpenerContext, type WatchOpener } from "./watch-opener";

/** What the app shell hands every instructional's conversation. */
export type WatchChatSettings = {
  model: AnalysisModel;
  effort: ReasoningEffort;
  /** Why questions can't be asked now, if they can't. */
  blocker: ChatBlocker | null;
  instructionals: Instructional[];
  onOpenInstructional: (instructionalId: string) => void;
};

/** Stages a video stays in: one in any other stage is still being worked on. */
const SETTLED = new Set(["ready", "warning", "failed", "cancelled"]);

/** Where a clip's video starts: a little before its citation, as the clip players do. */
const clipStartMs = (citation: Citation) => Math.max(0, citation.startMs - 3000);

export function WatchConversation({ instructional, videos, hidden, settings, place, onOpenClip }: {
  instructional: Instructional;
  videos: Video[];
  hidden: boolean;
  settings: WatchChatSettings;
  /** Where the clip in front is, sent with each question. */
  place: () => WatchContext | null;
  /** Open a place in this instructional as a clip tab. */
  onOpenClip: (videoId: string, positionMs: number) => void;
}): ReactElement {
  const { model, effort, blocker, instructionals, onOpenInstructional } = settings;
  // The conversation this instructional already has, or a new one: the history carries on from last time.
  // Read again when its transcripts change, to learn whether its map is out of date.
  const transcribed = videos.filter((video) => video.transcriptOrigin).map((video) => video.id).join(",");
  const session = useResource(() => window.rolla.sessions.forInstructional(instructional.id), [instructional.id, transcribed]);
  const sessionId = session.data?.id ?? null;
  const chat = useChat(sessionId, { model, effort });
  const [prompt, setPrompt] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const locked = blocker !== null || !sessionId;
  const { ask, busy } = chat;
  const send = useCallback(
    (text: string, retry = false) => {
      const question = text.trim();
      if (!question || busy || locked || !sessionId) return;
      if (question === prompt.trim()) setPrompt("");
      void ask(sessionId, question, { retry, context: place() });
    },
    [ask, busy, locked, place, prompt, sessionId],
  );
  // The map of the instructional is asked for without anyone asking: when this conversation is
  // first opened, and again once new transcripts have come in. It waits until every video has
  // finished processing, so an import in progress is mapped once and not after each video, and it
  // is asked once per set of transcripts, so a map that failed is retried by hand, not in a loop.
  const settled = videos.every((video) => SETTLED.has(video.stage));
  const mappedFor = useRef<string | null>(null);
  const failedMap = chat.unanswered?.text === INSTRUCTIONAL_MAP_PROMPT;
  useEffect(() => {
    if (!session.data?.mapDue || session.loading || !sessionId || locked || busy || chat.loading || chat.error !== null || !settled || failedMap) return;
    if (mappedFor.current === transcribed) return;
    mappedFor.current = transcribed;
    void ask(sessionId, INSTRUCTIONAL_MAP_PROMPT, { context: place() });
  }, [ask, busy, chat.error, chat.loading, failedMap, locked, place, session.data?.mapDue, session.loading, sessionId, settled, transcribed]);
  // The map's question is the app's, not the reader's, so it isn't shown as something they said.
  const shown = useMemo(() => ({ ...chat, messages: chat.messages.filter((message) => !(message.role === "user" && message.text === INSTRUCTIONAL_MAP_PROMPT)) }), [chat]);
  const mapping = chat.answering && chat.messages.findLast((message) => message.role === "user")?.text === INSTRUCTIONAL_MAP_PROMPT;
  const compactify = useCallback((source: string) => send(COMPACTIFY_PROMPT(source)), [send]);
  // Clearing empties the conversation and keeps the instructional's map, so nothing is asked again
  // unless the reader asks for it.
  const [clearing, setClearing] = useState(false);
  const { reload } = chat;
  const clear = useCallback(async () => {
    if (!sessionId || busy || !window.confirm(`Clear the conversation about “${instructional.title}”? This permanently removes its history.`)) return;
    setClearing(true);
    try {
      await window.rolla.sessions.clear(sessionId);
      reload();
    } catch (error) {
      notifyError("Couldn’t clear this conversation", error);
    } finally {
      setClearing(false);
    }
  }, [busy, instructional.title, reload, sessionId]);

  // Clips of this instructional open as clip tabs; anything else goes where it would from any chat.
  const outer = useContext(WatchOpenerContext);
  const own = useMemo(() => new Set(videos.map((video) => video.id)), [videos]);
  const opener = useMemo((): WatchOpener => ({
    canOpen: (videoId) => own.has(videoId) || outer?.canOpen(videoId) === true,
    open: (videoId, positionMs) => (own.has(videoId) ? onOpenClip(videoId, positionMs) : outer?.open(videoId, positionMs)),
  }), [onOpenClip, outer, own]);
  const openCitation = useCallback((citation: Citation) => {
    if (!opener.canOpen(citation.videoId)) return false;
    opener.open(citation.videoId, clipStartMs(citation));
    return true;
  }, [opener]);

  const empty = !!sessionId && !chat.loading && chat.error === null && !chat.messages.length && !busy;
  // An emptied conversation offers the chart it began with: drawn from the map already recorded.
  const canMapAgain = empty && !locked && !!transcribed && settled && !session.loading && session.data?.mapDue === false;
  return (
    <WatchOpenerContext.Provider value={opener}>
      <ClipTabContext.Provider value={openCitation}>
        <section className="chat watch-chat" aria-label={`Conversation about ${instructional.title}`} hidden={hidden}>
          {chat.messages.length > 0 && (
            <button type="button" className="watch-chat-clear" onClick={() => void clear()} disabled={busy || clearing} aria-label="Clear this conversation" title={busy ? "Wait for the answer before clearing" : "Clear this conversation"}>
              <Eraser size={14} />
            </button>
          )}
          {session.error !== null && !sessionId ? (
            <div className="messages">
              <ErrorNotice className="messages-error" title="Couldn’t open this instructional’s conversation" error={session.error} onRetry={() => void session.reload()} />
            </div>
          ) : (
            <ChatMessages
              chat={shown}
              waitingLabel={mapping ? "Mapping this instructional…" : undefined}
              sessionId={sessionId}
              onOpenEvidence={openCitation}
              onCompactifyDiagram={compactify}
              onAsk={send}
              locked={locked}
              instructionals={instructionals}
              onOpenInstructional={onOpenInstructional}
            >
              {empty && (
                <div className="empty">
                  <Bot size={36} />
                  <h2>Ask about this instructional</h2>
                  <p>
                    Questions here are answered from “{instructional.title}” alone. Clips open as tabs in the player, and
                    this conversation is kept for next time. It starts with a map of the instructional’s positions and the
                    options from each, once a video has a transcript.
                  </p>
                  {canMapAgain && (
                    <button type="button" className="watch-chat-map" onClick={() => send(INSTRUCTIONAL_MAP_PROMPT)}>
                      <MapIcon size={14} /> Draw its map
                    </button>
                  )}
                </div>
              )}
            </ChatMessages>
          )}
          {blocker && !blocker.quiet && (
            <div className="composer-blocker rise-in" role="status">
              <span>{blocker.message}</span>
              <button type="button" onClick={blocker.onAction}>{blocker.action}</button>
            </div>
          )}
          {!blocker && chat.unanswered && (
            <div className="composer-blocker rise-in" role="status">
              <span>{failedMap ? "The map of this instructional was not finished." : "Your last question was not answered."}</span>
              <button type="button" onClick={() => send(chat.unanswered!.text, true)}>Try again</button>
            </div>
          )}
          <Composer
            value={prompt}
            onChange={setPrompt}
            onSend={() => send(prompt)}
            placeholder={blocker ? blocker.message : "Ask about this instructional…"}
            disabled={busy || locked}
            inputRef={field}
          />
        </section>
      </ClipTabContext.Provider>
    </WatchOpenerContext.Provider>
  );
}
