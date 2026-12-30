// The right end of the top bar: watch on your phone, send feedback to the Rolla team, or join Rolla's Discord.
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, MessageCircleHeart } from "lucide-react";
import { DISCORD_INVITE_URL } from "../../shared/community";
import type { CrashReportsStatus, SharingStatus } from "../../shared/types";
import { errorText, notifyError, usePresence, type PresenceState } from "./feedback";
import { PhoneButton } from "./phone-viewer";
import { LegalLink } from "./legal";
import { useAppUpdate } from "./youtube-imports";
import "./community.css";

/** Discord's mark, which lucide does not ship. */
function DiscordMark(): ReactElement {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.6 1.25a18.27 18.27 0 0 0-5.49 0 12.64 12.64 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-1.99a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.9.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1 0 .13c-.6.35-1.22.65-1.88.9a.08.08 0 0 0-.04.11c.36.7.78 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.84 19.84 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.67-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z" />
    </svg>
  );
}

function FeedbackDialog({ presence, onClose }: { presence: PresenceState; onClose: () => void }): ReactElement {
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  // From the updater, so it ends as the answer is shown, and also covers a check Rolla makes by itself or from its menu.
  const checkingForUpdates = useAppUpdate()?.state === "checking";
  const [crashReports, setCrashReports] = useState<CrashReportsStatus | null>(null);
  useEffect(() => { window.rolla.community.crashReports.status().then(setCrashReports, () => undefined); }, []);
  const toggleCrashReports = (enabled: boolean) => {
    window.rolla.community.crashReports
      .setEnabled(enabled)
      .then(setCrashReports, (nextError: unknown) => notifyError("Couldn’t change crash reports", nextError));
  };
  const [sharing, setSharing] = useState<SharingStatus | null>(null);
  useEffect(() => { window.rolla.community.sharing.status().then(setSharing, () => undefined); }, []);
  const toggleSharing = (share: boolean) => {
    window.rolla.community.sharing
      .answer(share)
      .then(setSharing, (nextError: unknown) => notifyError("Couldn’t change what you share", nextError));
  };
  useEffect(() => {
    field.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const send = async () => {
    setSending(true);
    setError("");
    try {
      await window.rolla.community.sendFeedback(message, email);
      setSent(true);
    } catch (nextError) {
      setError(errorText(nextError));
    } finally {
      setSending(false);
    }
  };
  return createPortal(
    <div className="modal-backdrop feedback-backdrop" data-presence={presence} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal feedback-modal" role="dialog" aria-modal="true" aria-labelledby="feedback-title">
        <button type="button" className="close" aria-label="Close" onClick={onClose}>×</button>
        <h2 id="feedback-title">Send feedback</h2>
        {sent ? (
          <div className="feedback-sent">
            <CheckCircle2 className="feedback-sent-icon" aria-hidden="true" />
            <p role="status">Thanks, it&apos;s on its way to the Rolla team.{email.trim() ? ` We may reply to ${email.trim()}.` : ""}</p>
            <button type="button" className="new" onClick={onClose}>Done</button>
          </div>
        ) : (
          <>
            <p>What&apos;s working, what isn&apos;t, what you&apos;d like next. It goes straight to the people building Rolla.</p>
            <textarea
              ref={field}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && message.trim() && !sending) void send(); }}
              placeholder="Your feedback"
              maxLength={5000}
              rows={7}
            />
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="Your email, if you'd like a reply (optional)"
            />
            {crashReports?.available && (
              <label className="feedback-crash-reports">
                <input type="checkbox" checked={crashReports.enabled} onChange={(event) => toggleCrashReports(event.target.checked)} />
                <span>
                  Send crash reports automatically
                  <small>
                    When something breaks, Rolla sends the technical details to the Rolla team, never your videos, questions, keys or email.
                    {crashReports.enabled && !crashReports.active ? " Starts the next time you open Rolla." : ""}
                  </small>
                </span>
              </label>
            )}
            {sharing?.available && (
              <label className="feedback-crash-reports">
                <input type="checkbox" checked={sharing.share === true} onChange={(event) => toggleSharing(event.target.checked)} />
                <span>
                  Share which days I open Rolla
                  <small>
                    With your Rolla version and type of computer, under a random number. Never your videos, questions or name.
                    Turning it off deletes what you shared.
                  </small>
                </span>
              </label>
            )}
            {error && <p key={error} className="feedback-error" role="alert">{error}</p>}
            <div className="feedback-actions">
              <div className="feedback-legal">
                <LegalLink>Licence and disclaimer</LegalLink>
                {/* Windows shows no menu bar, so this is its way to Check for Updates. */}
                <button type="button" className="legal-link" disabled={checkingForUpdates} aria-busy={checkingForUpdates || undefined} onClick={() => void window.rolla.app.checkForUpdates()}>
                  {checkingForUpdates ? "Checking…" : "Check for updates"}
                </button>
              </div>
              <button type="button" className="key-test" onClick={onClose}>Cancel</button>
              <button type="button" className="new" disabled={!message.trim() || sending} onClick={() => void send()}>
                {sending ? "Sending…" : "Send feedback"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** The Phone, Feedback and Discord buttons at the right of the top bar, after whatever is given to stand before them. */
export function CommunityButtons({ children }: { children?: ReactNode }): ReactElement {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // The dialog stays mounted while it animates out.
  const feedback = usePresence(feedbackOpen);
  // Stable, so the dialog's focus and Escape handling are set up once rather than on each render.
  const closeFeedback = useCallback(() => setFeedbackOpen(false), []);
  const [openingDiscord, setOpeningDiscord] = useState(false);
  const openDiscord = () => {
    setOpeningDiscord(true);
    window.rolla.community
      .openDiscord()
      .catch((error: unknown) => notifyError("Discord didn’t open", error, { label: "Try again", onAction: openDiscord }))
      .finally(() => setOpeningDiscord(false));
  };
  return (
    <div className="community-buttons">
      {children}
      <PhoneButton />
      <button type="button" className="nav" title="Send feedback" onClick={() => setFeedbackOpen(true)}>
        <MessageCircleHeart /> <span className="community-label">Feedback</span>
      </button>
      {DISCORD_INVITE_URL && (
        <button type="button" className="nav" title="Join the Rolla Discord" disabled={openingDiscord} aria-busy={openingDiscord || undefined} onClick={openDiscord}>
          <DiscordMark /> <span className="community-label">Discord</span>
        </button>
      )}
      {feedback.mounted && <FeedbackDialog presence={feedback.state} onClose={closeFeedback} />}
    </div>
  );
}
