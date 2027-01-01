// Rolla's own dialog for a question or a short notice (question.ts), in place of the system's.
import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type ReactElement } from "react";
import type { PendingQuestion } from "../../shared/question";
import { notifyError, useLastDefined, usePresence, type PresenceState } from "./feedback";
import { addQuestion, answerQuestion, currentQuestion, subscribeQuestions, type Asked } from "./question";
import "./question.css";

/**
 * A modal <dialog>, so it is above everything, also a video in full screen, keeps the focus inside it
 * and gives it back when it closes.
 */
function QuestionDialog({ question, presence }: { question: Asked; presence: PresenceState }): ReactElement {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const answer = (yes: boolean) => answerQuestion(question.id, yes);
  const leave = () => answer(question.yesWhenLeft === true);
  const cancel = question.cancel === undefined ? "Cancel" : question.cancel;
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    (question.danger && cancelButton.current ? cancelButton : confirmButton).current?.focus();
    return () => element?.close();
  }, [question.danger]);
  return (
    <dialog
      ref={dialog}
      className="modal-backdrop question-backdrop"
      data-presence={presence}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={question.detail ? `${id}-detail` : undefined}
      onCancel={(event) => { event.preventDefault(); leave(); }}
      onClose={leave}
      onMouseDown={(event) => { if (event.target === event.currentTarget) leave(); }}
    >
      <div className="modal question-modal">
        <h2 id={`${id}-title`}>{question.title}</h2>
        {question.detail && <p id={`${id}-detail`}>{question.detail}</p>}
        <div className="question-actions">
          {cancel !== null && <button ref={cancelButton} type="button" className="key-test" onClick={() => answer(false)}>{cancel}</button>}
          <button ref={confirmButton} type="button" className={`new${question.danger ? " danger" : ""}`} onClick={() => answer(true)}>{question.confirm}</button>
        </div>
      </div>
    </dialog>
  );
}

/** Shows the questions asked in the page and by the main process, one at a time. Mounted once, in main.tsx. */
export function QuestionHost(): ReactElement | null {
  const current = useSyncExternalStore(subscribeQuestions, currentQuestion);
  const presence = usePresence(current !== null);
  const shown = useLastDefined(current);
  useEffect(() => {
    const show = (question: PendingQuestion) =>
      addQuestion({
        ...question,
        resolve: (yes) => void window.rolla.questions.answer(question.id, yes).catch((error: unknown) => notifyError("Your answer didn’t reach Rolla", error)),
      });
    const stop = window.rolla.questions.onAsk(show);
    // Asked before this page was listening.
    window.rolla.questions.waiting().then((questions) => questions.forEach(show), () => undefined);
    return stop;
  }, []);
  useEffect(() => {
    // The keys belong to the question while it is open, not to the player or the dialog under it. This
    // runs before their listeners, and leaves alone what the browser does with a key by itself: Enter
    // and Space press the button, Tab moves between them, Escape closes.
    const keep = (event: KeyboardEvent) => { if (currentQuestion()) event.stopImmediatePropagation(); };
    window.addEventListener("keydown", keep, true);
    return () => window.removeEventListener("keydown", keep, true);
  }, []);
  return presence.mounted && shown ? <QuestionDialog key={shown.id} question={shown} presence={presence.state} /> : null;
}
