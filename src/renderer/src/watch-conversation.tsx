// An instructional's Conversation tab on the Watch page: the same chat as the Conversations page,
// kept for this instructional and reaching it alone. Its clips open as clip tabs in the player
// beside it instead of in players of their own.
import { useCallback, useContext, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Bot, Eraser } from "lucide-react";
import type { AnalysisModel } from "../../shared/models";
import type { Citation, Instructional, ReasoningEffort, Video, WatchContext } from "../../shared/types";
import { ChatMessages, Composer } from "./chat";
import { useChat } from "./use-chat";
import type { ChapterAccess } from "./chapter-maker-panel";
import { INSTRUCTIONAL_MAP_PROMPT } from "../../shared/instructional-map";
import type { ChatBlocker } from "./quizzes";
import { useResource } from "./feedback";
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
  /** What pays for making chapters and flow charts, and the way to set that up. */
  access: ChapterAccess;
};

/** Where a clip's video starts: a little before its citation, as the clip players do. */
const clipStartMs = (citation: Citation) => Math.max(0, citation.startMs - 3000);

export function WatchConversation({ instructional, videos, hidden, tools, settings, place, onOpenClip }: {
  instructional: Instructional;
  videos: Video[];
  hidden: boolean;
  /** The end of the tabs' row above, where the clear button goes: it would cover the messages here. */
  tools: HTMLElement | null;
  settings: WatchChatSettings;
  /** Where the clip in front is, sent with each question. */
  place: () => WatchContext | null;
  /** Open a place in this instructional as a clip tab. */
  /** `momentMs` is the moment of a chart the clip shows: it pauses where that moment's topic ends. */
  onOpenClip: (videoId: string, positionMs: number, momentMs?: number) => void;
}): ReactElement {
  const { model, effort, blocker, instructionals, onOpenInstructional } = settings;
  // The conversation this instructional already has, or a new one: the history carries on from last time.
  const session = useResource(() => window.rolla.sessions.forInstructional(instructional.id), [instructional.id]);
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
  // Earlier versions asked for a map by themselves. That question was the app's, not the reader's, so it isn't shown.
  const shown = useMemo(() => ({ ...chat, messages: chat.messages.filter((message) => !(message.role === "user" && message.text === INSTRUCTIONAL_MAP_PROMPT)) }), [chat]);
  const unanswered = chat.unanswered?.text === INSTRUCTIONAL_MAP_PROMPT ? null : chat.unanswered;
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
  const openChartClip = useCallback((citation: Citation) => {
    if (!own.has(citation.videoId)) return openCitation(citation);
    onOpenClip(citation.videoId, clipStartMs(citation), citation.startMs);
    return true;
  }, [onOpenClip, openCitation, own]);

  const empty = !!sessionId && !chat.loading && chat.error === null && !chat.messages.length && !busy;
  return (
    <WatchOpenerContext.Provider value={opener}>
      <ClipTabContext.Provider value={openChartClip}>
        <section className="chat watch-chat" aria-label={`Conversation about ${instructional.title}`} hidden={hidden}>
          {tools && !hidden && chat.messages.length > 0 && createPortal(
            <button type="button" className="chat-clear" onClick={() => void chat.clear(`the conversation about “${instructional.title}”`)} disabled={busy || chat.clearing} aria-label="Clear this conversation" title={busy ? "Wait for the answer before clearing" : "Clear this conversation"}>
              <Eraser size={14} />
            </button>,
            tools,
          )}
          {session.error !== null && !sessionId ? (
            <div className="messages">
              <ErrorNotice className="messages-error" title="Couldn’t open this instructional’s conversation" error={session.error} onRetry={() => void session.reload()} />
            </div>
          ) : (
            <ChatMessages
              chat={shown}
              sessionId={sessionId}
              onOpenEvidence={openCitation}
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
                    this conversation is kept for next time.
                  </p>
                </div>
              )}
            </ChatMessages>
          )}
          {blocker && !blocker.quiet && (
            <div className={`composer-blocker rise-in${blocker.tone === "wait" ? " credit-wait" : ""}`} role="status">
              <span>{blocker.message}</span>
              <button type="button" onClick={blocker.onAction}>{blocker.action}</button>
            </div>
          )}
          {!blocker && unanswered && (
            <div className="composer-blocker rise-in" role="status">
              <span>Your last question was not answered.</span>
              <button type="button" onClick={() => send(unanswered.text, true)}>Try again</button>
            </div>
          )}
          <Composer
            value={prompt}
            onChange={setPrompt}
            onSend={() => send(prompt)}
            placeholder={blocker ? (blocker.hint ?? blocker.message) : "Ask about this instructional…"}
            disabled={busy || locked}
            inputRef={field}
          />
        </section>
      </ClipTabContext.Provider>
    </WatchOpenerContext.Provider>
  );
}
