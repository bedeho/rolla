// "Generate chapters", at the top of an instructional's outline: the offer for long videos that have
// none, how far it is, and why it stands still (src/shared/chapter-maker.ts has the rules and wording).
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { LoaderCircle, Sparkles } from "lucide-react";
import { untilRetry } from "../../shared/activity";
import {
  chaptersDone, chaptersFailed, creditQuestion, heldText, makingTitle, needsAccess, offerText, PAUSE_ACTION, type ChapterMaking, type ChapterPayer,
} from "../../shared/chapter-maker";
import { notifyError, usePresence, type PresenceState } from "./feedback";
import { askPerson } from "./question";
import { useNow } from "./youtube-imports";
import "./question.css";
import "./chapter-maker-panel.css";

export interface ChapterAccess {
  /** False when AI has to be set up, or paid for, before anything can be made. */
  ready: boolean;
  payer: ChapterPayer;
  /** Opens the AI access dialog. */
  onSetUp: () => void;
}

/** Instructionals whose button has had its moment: it glows once for each while Rolla is open. */
const greeted = new Set<string>();

export function ChapterMakerPanel({ making, access }: { making: ChapterMaking; access: ChapterAccess }): ReactElement {
  const { instructionalId, state } = making;
  const [busy, setBusy] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [greeting, setGreeting] = useState(() => !greeted.has(instructionalId));
  const explainer = usePresence(explaining);
  const now = useNow(state === "waiting");
  const greet = () => { greeted.add(instructionalId); setGreeting(false); };
  const run = (work: Promise<unknown>, failure: string) => {
    setBusy(true);
    void work.catch((error: unknown) => notifyError(failure, error)).finally(() => setBusy(false));
  };
  const make = () => window.rolla.chapters.make(instructionalId);
  const start = () => {
    greet();
    if (!access.ready) { setExplaining(true); return; }
    const question = creditQuestion(making.offer, access.payer);
    run((question ? askPerson({ title: question.title, detail: question.message, confirm: "Generate chapters" }) : Promise.resolve(true)).then((yes) => (yes ? make() : undefined)), "Couldn’t start making chapters");
  };
  const resume = () => run(window.rolla.chapters.resume(instructionalId), "Couldn’t continue");
  const stop = () => run(window.rolla.chapters.stop(instructionalId), "Couldn’t stop it");

  const dialog = explainer.mounted && (
    <ChapterExplainer
      presence={explainer.state}
      onClose={() => setExplaining(false)}
      onSetUp={() => {
        setExplaining(false);
        // Asked for now, so it begins by itself once AI is set up, also if Rolla is closed in between.
        run(make(), "Couldn’t start making chapters");
        access.onSetUp();
      }}
    />
  );

  // The dialog keeps one place beside the panel: moved with it, it would open again while it closes.
  if (state === "idle") {
    return (
      <>
        {making.offer.videos > 0 && <button
          type="button"
          className={`make-chapters${greeting ? " greeting" : ""}`}
          disabled={busy}
          title="Rolla reads the transcripts and marks where each technique starts"
          onClick={start}
          // The glow has done its work once it is noticed, or over.
          onPointerEnter={greeting ? greet : undefined}
          onAnimationEnd={(event) => { if (event.animationName === "make-chapters-glow") greet(); }}
        >
          <Sparkles size={17} aria-hidden="true" />
          <span>
            <strong>Generate chapters</strong>
            <small>{offerText(making.offer, access.payer)}</small>
          </span>
        </button>}
        {dialog}
      </>
    );
  }

  const failed = chaptersFailed(making);
  const text = state === "waiting" && making.retryAt !== null ? `${making.message} Rolla tries again ${untilRetry(making.retryAt, now)}.`
    : state === "failed" ? failed[0]?.detail ?? "It didn’t work."
      : state === "working" ? "You can keep watching, or close Rolla: it carries on next time."
        : heldText(making);
  const done = chaptersDone(making);
  return (
    <>
    <section className={`making-chapters ${state}`} aria-label="Generating chapters">
      <p className="making-chapters-title" role="status">
        {state === "working" ? <LoaderCircle className="spin" size={15} aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
        <strong>{makingTitle(making)}</strong>
        {(state === "working" || state === "waiting") && !making.stopping && (
          <button type="button" disabled={busy} title="Stop after the videos being read now. Finished chapters stay." onClick={stop}>Stop</button>
        )}
      </p>
      {making.videos.length > 1 && (
        <div className="making-chapters-bar" role="progressbar" aria-label="Videos done" aria-valuemin={0} aria-valuemax={making.videos.length} aria-valuenow={done}>
          {making.videos.map((video) => <i key={video.videoId} className={video.status} />)}
        </div>
      )}
      {text && <p className="making-chapters-text">{text}</p>}
      {(state === "paused" || state === "failed" || state === "waiting") && (
        <div className="making-chapters-actions">
          {state === "paused" && making.pause
            ? <button type="button" className="primary" disabled={busy} onClick={needsAccess(making) ? access.onSetUp : resume}>{PAUSE_ACTION[making.pause]}</button>
            : <button type="button" disabled={busy} onClick={resume}>{state === "waiting" ? "Try now" : "Try again"}</button>}
          {state !== "waiting" && <button type="button" className="quiet" disabled={busy} title="Finished chapters stay." onClick={stop}>{state === "failed" ? "Dismiss" : "Stop"}</button>}
        </div>
      )}
    </section>
    {dialog}
    </>
  );
}

const EXAMPLE = [["0:00", "Knee Shield Grips"], ["6:12", "Underhook Escape"], ["14:40", "Old School Sweep"], ["23:05", "Back Take from Deep Half"], ["31:18", "Countering the Crossface"]];

/** What the button does, for someone who has to set up AI before it can: the outline before and after. */
function ChapterExplainer({ presence, onClose, onSetUp }: { presence: PresenceState; onClose: () => void; onSetUp: () => void }): ReactElement {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    main.current?.focus();
    return () => element?.close();
  }, []);
  const chapters = useMemo(() => EXAMPLE.map(([time, title], index) => <li key={title} style={{ animationDelay: `${350 + index * 110}ms` }}><time>{time}</time> {title}</li>), []);
  return (
    <dialog
      ref={dialog}
      className="modal-backdrop question-backdrop"
      data-presence={presence}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      // The player under it would take Space and the arrows.
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="modal question-modal chapter-explainer">
        <h2 id={`${id}-title`}>Turn long videos into chapters</h2>
        <p>Rolla reads the transcript and marks where each technique starts, so you can jump straight to it.</p>
        <div className="chapter-explainer-example" aria-hidden="true">
          <figure>
            <figcaption>Before</figcaption>
            <div className="chapter-explainer-video"><strong>Half Guard, Volume 2</strong><time>38:24</time></div>
          </figure>
          <figure>
            <figcaption>After</figcaption>
            <div className="chapter-explainer-video"><strong>Half Guard, Volume 2</strong><time>38:24</time></div>
            <ol>{chapters}</ol>
          </figure>
        </div>
        <p className="chapter-explainer-terms">Uses AI credit once per video. Saved chapters never cost again. Only the transcript is sent, never your video.</p>
        <div className="question-actions">
          <button type="button" className="key-test" onClick={onClose}>Not now</button>
          <button ref={main} type="button" className="new" onClick={onSetUp}>Set up AI</button>
        </div>
      </div>
    </dialog>
  );
}
