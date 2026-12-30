// The chat that the Conversations page and an instructional's Conversation tab both show: the
// message list and the composer. use-chat.ts holds the conversation itself.
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactElement, type ReactNode } from "react";
import { Check, LoaderCircle, Send } from "lucide-react";
import type { ChatMessage, Citation, Instructional } from "../../shared/types";
import { Message } from "./message";
import { ErrorNotice, LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import { useDelayedFlag } from "./feedback";
import { RESEARCHING, type Chat } from "./use-chat";

// Where each conversation was scrolled to, so coming back to one finds it as it was.
const scrollPositions = new Map<string, number>();

/**
 * A conversation's messages, the answer being written and the analyst's research trail. It keeps
 * the newest message in view while the reader is at the bottom, and leaves them alone otherwise.
 */
export function ChatMessages({
  chat,
  sessionId,
  children,
  waitingLabel,
  onOpenEvidence,
  locked,
  instructionals,
  onOpenInstructional,
  onAsk,
}: {
  chat: Chat;
  sessionId: string | null;
  /** Shown above the messages: the welcome of a conversation with none yet. */
  children?: ReactNode;
  /** The research trail's line before the analyst reports its first step. */
  waitingLabel?: string;
  onOpenEvidence: (citation: Citation) => void;
  /** Questions can't be asked right now, so a diagram can't be reworked either. */
  locked: boolean;
  instructionals: Instructional[];
  onOpenInstructional: (instructionalId: string) => void;
  /** Ask a follow-up question an answer offers as a button. */
  onAsk: (question: string) => void;
}): ReactElement {
  const { messages, draft, busy, answering, trail, loadCount, askCount } = chat;
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const restored = useRef(loadCount);
  const scrolledFor = useRef(askCount);
  // Placeholders only for a read that takes a moment, so switching between short chats stays calm.
  const showSkeleton = useDelayedFlag(chat.loading, 120);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const update = () => {
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      if (sessionId) scrollPositions.set(sessionId, element.scrollTop);
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      if (sessionId) scrollPositions.set(sessionId, element.scrollTop);
      element.removeEventListener("scroll", update);
    };
  }, [sessionId]);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    if (restored.current !== loadCount) {
      restored.current = loadCount;
      element.scrollTop = (sessionId ? scrollPositions.get(sessionId) : undefined) ?? element.scrollHeight;
      pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      return;
    }
    if (pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages, draft, trail, busy, loadCount, sessionId]);
  // A question just asked moves to the top, leaving the room below it for the answer.
  useEffect(() => {
    if (scrolledFor.current === askCount) return;
    scrolledFor.current = askCount;
    const element = box.current;
    const asked = element?.querySelectorAll<HTMLElement>(".message.user");
    const last = asked?.[asked.length - 1];
    if (element && last)
      element.scrollTo({
        top: element.scrollTop + last.getBoundingClientRect().top - element.getBoundingClientRect().top,
        behavior: "smooth",
      });
  }, [messages, askCount]);

  const draftMessage = useMemo(
    (): ChatMessage => ({ id: "draft", sessionId: sessionId || "", role: "assistant", text: draft, citations: [], createdAt: "" }),
    [draft, sessionId],
  );
  return (
    <div className="messages" ref={box}>
      {children}
      {sessionId && showSkeleton && (
        <LoadingRegion label="Loading this conversation…" className="message-skeletons" delay={0}>
          <div className="message-skeleton user">
            <Skeleton width="min(420px, 70%)" height={44} radius="14px 4px 14px 14px" />
          </div>
          <div className="message-skeleton assistant">
            <SkeletonText lines={4} lineHeight={12} gap={10} />
          </div>
          <div className="message-skeleton user">
            <Skeleton width="min(320px, 55%)" height={44} radius="14px 4px 14px 14px" />
          </div>
          <div className="message-skeleton assistant">
            <SkeletonText lines={3} lineHeight={12} gap={10} />
          </div>
        </LoadingRegion>
      )}
      {sessionId && chat.error !== null && (
        <ErrorNotice className="messages-error" title="Couldn’t open this conversation" error={chat.error} onRetry={chat.reload} />
      )}
      {messages.map((message) => (
        <Message
          key={message.id}
          entering={message.role !== "assistant" && !chat.isHistory(message.id)}
          message={message}
          onOpenEvidence={onOpenEvidence}
          askingDisabled={busy || locked}
          instructionals={instructionals}
          onOpenInstructional={onOpenInstructional}
          onAsk={onAsk}
        />
      ))}
      {/* The steps stay above the text they lead to. */}
      {(answering || (busy && !sessionId)) && (
        <div className="research-trail fade-in" role="status">
          {trail.slice(-5, -1).map((step, index) => (
            <span key={`${index}:${step}`} className="research-step done">
              <Check size={12} /> {step.replace(/…$/, "")}
            </span>
          ))}
          <span className="research-step current">
            <LoaderCircle className="spin" size={12} /> {trail[trail.length - 1] || waitingLabel || RESEARCHING}
          </span>
        </div>
      )}
      {draft && (
        <Message
          streaming
          message={draftMessage}
          onOpenEvidence={onOpenEvidence}
          askingDisabled
          instructionals={instructionals}
          onOpenInstructional={onOpenInstructional}
        />
      )}
    </div>
  );
}

/** The box a question is typed in. Enter sends it; Shift+Enter starts a new line. */
export function Composer({
  value,
  onChange,
  onSend,
  placeholder,
  disabled,
  tall,
  inputRef,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  placeholder: string;
  disabled: boolean;
  /** Room for a few lines from the start, as in the middle of an empty conversation. */
  tall?: boolean;
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  /** The model and effort settings, where they are offered. */
  children?: ReactNode;
}): ReactElement {
  const own = useRef<HTMLTextAreaElement>(null);
  const field = inputRef ?? own;
  // Grow with the question, up to the height the styles allow.
  useLayoutEffect(() => {
    const textarea = field.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [field, value, tall]);
  return (
    <form
      className={`composer${tall ? " tall" : ""}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSend();
      }}
    >
      <textarea
        ref={field}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={placeholder}
        disabled={disabled}
      />
      {children}
      <button type="submit" disabled={disabled || !value.trim()} aria-label="Send">
        <Send />
      </button>
    </form>
  );
}
