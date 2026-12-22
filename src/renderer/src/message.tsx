import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MoreHorizontal } from "lucide-react";
import type { ChatMessage, Citation, Instructional } from "../../shared/types";
import { canonicalizeCitationLinks, consolidateCitations, PENDING_CLIP, streamingAnswerText } from "../../shared/citations";
import { Skeleton } from "./feedback-ui";
import { LibraryInstructionalCard, StoreCard } from "./entity-cards";
import { useStoreProducts } from "./store-products";
import { askLink, entityLink, storeKeysIn } from "../../shared/entity-links";
import { ChartOwnerContext } from "./chart-owner";
import { MarkdownPre } from "./mermaid-diagram";
import { CitationChip } from "./video-players";

function AssistantMessageMenu({
  message,
}: {
  message: ChatMessage;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"content" | "id" | null>(null);
  const copy = async (value: string, kind: "content" | "id") => {
    await navigator.clipboard.writeText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1400);
  };
  return (
    <div className="message-menu">
      <button
        className="message-menu-trigger"
        type="button"
        aria-label="Message options"
        title="Message options"
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <div className="message-menu-popover" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => void copy(message.text, "content")}
          >
            {copied === "content" ? "Response copied" : "Copy response"}
          </button>
          <button
            type="button"
            role="menuitem"
            className="message-id"
            title={message.id}
            onClick={() => void copy(message.id, "id")}
          >
            <span>
              {copied === "id" ? "Message ID copied" : "Copy message ID"}
            </span>
            <code>{message.id}</code>
          </button>
        </div>
      )}
    </div>
  );
}

function addLegacyCitationLinks(text: string, citations: Citation[]): string {
  const parts = text.split(/(\n\s*\n)/);
  const contentIndexes = parts
    .map((part, index) => ({ part, index }))
    .filter(({ part }) => part.trim() && !/^\n\s*\n$/.test(part));
  for (const [citationIndex, citation] of citations.entries()) {
    const terms = new Set(
      (citation.excerpt.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter(
        (term) =>
          ![
            "that",
            "this",
            "with",
            "from",
            "some",
            "were",
            "have",
            "into",
            "they",
          ].includes(term),
      ),
    );
    const target = contentIndexes.reduce<{
      index: number;
      score: number;
    } | null>((best, candidate) => {
      const lower = candidate.part.toLowerCase();
      const score = [...terms].reduce(
        (total, term) => total + (lower.includes(term) ? 1 : 0),
        0,
      );
      return !best || score > best.score
        ? { index: candidate.index, score }
        : best;
    }, null) ?? { index: parts.length - 1, score: 0 };
    parts[target.index] +=
      ` [▶](citation:${citation.id ?? `legacy-${citationIndex}`})`;
  }
  return parts.join("");
}

/** The plain text of a rendered Markdown node, such as a link's text. */
function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  return "";
}

export function Message({
  message,
  streaming = false,
  entering = false,
  onOpenEvidence,
  askingDisabled,
  instructionals,
  onOpenInstructional,
  onAsk,
  chartsOf = "message",
}: {
  message: ChatMessage;
  streaming?: boolean;
  /** Just added to an open chat (a question sent, or a failure note): rises into place. */
  entering?: boolean;
  onOpenEvidence: (citation: Citation) => void;
  /** An answer is on its way, or nothing can pay for one: the follow-up buttons wait. */
  askingDisabled: boolean;
  /** The library, for instructional cards. */
  instructionals: Instructional[];
  onOpenInstructional: (instructionalId: string) => void;
  /** Ask a follow-up question the answer offers as a button. Without it the buttons are shown but can't be used. */
  onAsk?: (question: string) => void;
  /** What the text is kept as, for changing the charts in it. */
  chartsOf?: "message" | "diagram";
}): ReactElement {
  const hasInlineCitations = /\]\(citation:[^)]+\)/.test(message.text);
  const consolidated = useMemo(
    () => consolidateCitations(message.citations),
    [message.citations],
  );
  const citationsById = useMemo(() => {
    const map = new Map(consolidated.citationById);
    for (const [index, citation] of consolidated.citations.entries())
      if (!citation.id) map.set(`legacy-${index}`, citation);
    return map;
  }, [consolidated]);
  // Older saved answers predate positional citation links. Place each control by
  // the paragraph with the strongest overlap with its saved transcript excerpt.
  const text = canonicalizeCitationLinks(
    addLegacyCitationLinks(
      // While streaming, markers are still raw: they become links when the answer is saved.
      (streaming ? streamingAnswerText(message.text) : message.text)
        .replace(/\[source:[^\]]+\]/g, ""),
      hasInlineCitations ? [] : consolidated.citations,
    ),
    citationsById,
  );
  const storeProducts = useStoreProducts(useMemo(() => storeKeysIn(text), [text]), !streaming);
  const instructionalsById = useMemo(
    () => new Map(instructionals.map((item) => [item.id, item])),
    [instructionals],
  );
  // Kept as it is while the clips change, so that a chart that was changed stays the same chart on
  // screen: open where it was, full screen or not.
  const clips = useRef(citationsById);
  clips.current = citationsById;
  const pre = useMemo(
    () => (props: { children?: ReactNode }) => <MarkdownPre {...props} streaming={streaming} citationsById={clips.current} />,
    [streaming],
  );
  const charts = useMemo(
    () => (streaming || message.role !== "assistant" ? null : { owner: { kind: chartsOf, id: message.id }, sources: [...text.matchAll(/```mermaid[^\S\n]*\n([\s\S]*?)\n?```/g)].map((found) => found[1]) }),
    [chartsOf, message.id, message.role, streaming, text],
  );
  const markdownComponents = useMemo(
    () => ({
      pre,
      a: ({ href, children }: { href?: string; children?: ReactNode }) => {
        const entity = entityLink(href);
        if (entity?.kind === "instructional")
          return (
            <LibraryInstructionalCard
              instructional={instructionalsById.get(entity.id)}
              fallback={nodeText(children)}
              onOpen={onOpenInstructional}
            />
          );
        if (entity?.kind === "store")
          return (
            <StoreCard
              product={storeProducts ? storeProducts.get(entity.id) : undefined}
              fallback={nodeText(children)}
              onOpenInstructional={onOpenInstructional}
            />
          );
        // A clip in an answer still being written: its card's shape, with the caption it will have.
        if (href === PENDING_CLIP)
          return (
            <span className="clip-card clip-card-pending" aria-busy="true">
              <span className="clip-card-frame">
                <Skeleton className="clip-card-skeleton" width="100%" height="100%" radius={0} />
              </span>
              <span className="clip-card-pending-text">
                <strong>{children}</strong>
                <Skeleton width="70%" height={10} />
                <Skeleton width="45%" height={10} />
              </span>
            </span>
          );
        const question = askLink(href);
        if (question)
          return (
            <button type="button" className="ask-chip" disabled={!onAsk || askingDisabled} title={question} onClick={() => onAsk?.(question)}>
              {children}
            </button>
          );
        const citation = href?.startsWith("citation:")
          ? citationsById.get(href.slice("citation:".length))
          : undefined;
        return citation ? (
          <CitationChip citation={citation} onOpen={onOpenEvidence} />
        ) : (
          <a href={href} target="_blank" rel="noreferrer">
            Link
          </a>
        );
      },
    }),
    [
      pre,
      citationsById,
      onOpenEvidence,
      askingDisabled,
      instructionalsById,
      storeProducts,
      onOpenInstructional,
      onAsk,
    ],
  );
  return (
    <article className={`message ${message.role}${entering ? " rise-in" : ""}${streaming ? " streaming" : ""}`}>
      {message.role === "assistant" && !streaming && (
        <AssistantMessageMenu message={message} />
      )}
      <div className="bubble">
        {message.role === "assistant" ? (
          <div className="markdown">
            <ChartOwnerContext.Provider value={charts}>
            <ReactMarkdown
              components={markdownComponents}
              remarkPlugins={[remarkGfm]}
              // react-markdown removes unknown URI schemes by default. Citations
              // are internal UI actions, not navigable URLs, so retain only this
              // one additional scheme and keep its normal URL sanitisation for
              // everything else.
              urlTransform={(url) =>
                url.startsWith("citation:") || url === PENDING_CLIP || entityLink(url) || askLink(url) !== null
                  ? url
                  : defaultUrlTransform(url)
              }
            >
              {text}
            </ReactMarkdown>
            </ChartOwnerContext.Provider>
          </div>
        ) : (
          <p>{text}</p>
        )}
      </div>
      {message.legacyUnverified && (
        <small className="legacy-warning">
          Unverified legacy answer — no preserved evidence trace.
        </small>
      )}
    </article>
  );
}
