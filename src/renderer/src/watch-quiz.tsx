import { useEffect, useRef, useState, type ReactElement } from "react";
import { Check, CircleCheck, CircleX, RotateCcw, SkipForward, X } from "lucide-react";
import {
  quizClock, WATCH_QUIZ_MODE_LABELS, WATCH_QUIZ_MODES,
  type QuizSegmentResult, type WatchQuizMode, type WatchQuizOverview, type WatchQuizResult, type WatchQuizResults, type WatchQuizSetting,
} from "../../shared/watch-quiz";
import { useResource } from "./feedback";
import { answerQuiz, quizPictureUrl, type AskedQuestion } from "./watch-quiz-store";
import { ErrorNotice } from "./feedback-ui";
import "./watch-quiz.css";

/**
 * The question over the paused video: three choices and Skip. Once answered it says whether that
 * was right and why, and offers the part again. Keys: 1 to 3 answer, S or Esc skips, then Enter
 * or Space carries on and R goes back to the part.
 * `full`: in full screen, where the outline is out of view, the card also says how far this is
 * and, once answered, what comes next.
 */
export function QuizCard({ asked, onContinue, onRewatch, full }: {
  asked: AskedQuestion; onContinue: () => void; onRewatch: () => void;
  full?: { progress: (won: boolean) => ReactElement; next: ReactElement | null };
}): ReactElement {
  const { question, choices } = asked;
  const [chosen, setChosen] = useState<number | null>(null);
  const answered = chosen !== null;
  const correct = chosen === question.correctIndex;
  const act = useRef<(event: KeyboardEvent) => void>(() => undefined);
  const answer = (index: number) => { if (!answered) { setChosen(index); answerQuiz(question, index); } };
  const skip = () => { answerQuiz(question, null); onContinue(); };
  act.current = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    if (!answered) {
      const number = Number(key);
      if (Number.isInteger(number) && number >= 1 && number <= choices.length) { handled(); answer(choices[number - 1].index); }
      else if (key === "s" || key === "Escape") { handled(); skip(); }
    } else if (key === "Enter" || key === " " || key === "Escape") { handled(); onContinue(); }
    else if (key === "r") { handled(); onRewatch(); }
  };
  useEffect(() => {
    // Before the player's own shortcuts, which must not move the video under the question.
    const listener = (event: KeyboardEvent) => act.current(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);
  const head = (
    <>
      <header>
        <span className="wq-kicker">Quick check</span>
        <span className="wq-where" title={question.segmentTitle}>{question.segmentTitle}</span>
      </header>
      <h3>{question.prompt}</h3>
    </>
  );
  const url = quizPictureUrl(question);
  // With a picture or what comes next beside it, only what was right and what was picked still matter.
  const listed = (full || url) && answered ? choices.filter((choice) => choice.index === question.correctIndex || choice.index === chosen) : choices;
  const list = (
    <ol>
      {listed.map((choice, position) => {
        const isCorrect = choice.index === question.correctIndex;
        const state = !answered ? "" : isCorrect ? " correct" : choice.index === chosen ? " wrong" : " dim";
        return (
          <li key={choice.index}>
            <button className={`wq-choice${state}`} disabled={answered} onClick={() => answer(choice.index)}>
              <kbd>{answered && isCorrect ? <Check size={13} /> : answered && choice.index === chosen ? <X size={13} /> : position + 1}</kbd>
              <span>{choice.text}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
  const still = url && <img className="wq-still" src={url} alt="The moment in the video the question is about" draggable={false} />;
  const verdict = <><strong>{correct ? "That’s it." : "Not quite."}</strong> {question.explanation}</>;
  const buttons = answered ? (
    <footer>
      <button className={correct ? "" : "primary"} onClick={onRewatch} title={`Back to ${quizClock(question.evidenceMs)}, where this is taught`}>
        <RotateCcw size={14} /> Watch that part again <kbd>R</kbd>
      </button>
      <button className={correct ? "primary" : ""} onClick={onContinue}>{full?.next ? "Play next" : "Continue"} <kbd>↵</kbd></button>
    </footer>
  ) : (
    <footer>
      <button className="wq-skip" onClick={skip}><SkipForward size={14} /> Skip <kbd>S</kbd></button>
    </footer>
  );
  return (
    <div className="wq-overlay" role="dialog" aria-modal="true" aria-label="A question about what you just watched">
      {full ? (
        <div className={`wq-card path${answered && full.next ? " with-next" : ""}${still ? " pictured" : ""}`}>
          {full.progress(answered && correct)}
          {still}
          <div className="wq-body">
            {!answered && head}
            {list}
            {answered && <p className={`wq-plain${correct ? "" : " wrong"}`} role="status">{verdict}</p>}
          </div>
          {answered && full.next}
          {buttons}
        </div>
      ) : (
        <div className={`wq-card${still ? " pictured" : ""}`}>
          {still}
          <div className="wq-body">
            {head}
            {list}
            {answered && (
              <div className={`wq-verdict${correct ? " correct" : " wrong"}`} role="status">
                {correct ? <CircleCheck size={17} /> : <CircleX size={17} />}
                <p>{verdict}</p>
              </div>
            )}
          </div>
          {buttons}
        </div>
      )}
    </div>
  );
}

/** The Quiz menu's rows: off, or one of the two modes, for this instructional. */
export function QuizOptions({ setting, onChange }: { setting: WatchQuizSetting | null; onChange: (patch: Partial<WatchQuizSetting>) => void }): ReactElement {
  const rows: Array<[key: "off" | WatchQuizMode, label: string, on: boolean, patch: Partial<WatchQuizSetting>]> = [
    ["off", "Off", setting?.enabled === false, { enabled: false }],
    ...WATCH_QUIZ_MODES.map((mode): [WatchQuizMode, string, boolean, Partial<WatchQuizSetting>] => [mode, WATCH_QUIZ_MODE_LABELS[mode], setting?.enabled === true && setting.mode === mode, { enabled: true, mode }]),
  ];
  return (
    <div className="wq-options" role="group" aria-label="Questions while you watch this instructional">
      {rows.map(([key, label, on, patch]) => (
        <button key={key} className={on ? "on" : ""} role="menuitemradio" aria-checked={on} disabled={!setting} onClick={() => onChange(patch)}>
          <span className="wq-option-mark">{on && <Check size={13} />}</span>{label}
        </button>
      ))}
    </div>
  );
}

/** Under them, for every instructional: questions about stills too, and where this video's stand. */
export function QuizPicturesOption({ on, status, onChange }: { on: boolean; status: string; onChange: (on: boolean) => void }): ReactElement {
  return (
    <div className="wq-options wq-pictures">
      <button className={on ? "on" : ""} role="menuitemcheckbox" aria-checked={on} onClick={() => onChange(!on)}>
        <span className="wq-option-mark">{on && <Check size={13} />}</span>Picture questions
      </button>
      <p className="wq-status">{status}</p>
    </div>
  );
}

const RESULT_LABEL: Record<WatchQuizResult, string> = { correct: "Right", wrong: "Missed", skipped: "Skipped" };

/**
 * How the questions on this instructional went: the score, the parts to watch again (those last
 * answered wrong, then those skipped), and every part asked about. Each row plays its part.
 */
export function QuizResultsPanel({ instructionalId, onPlay, onClose, page = false }: { instructionalId: string; onPlay: (videoId: string, positionMs: number) => void; onClose: () => void; /** Over the whole window instead of a player. */ page?: boolean }): ReactElement {
  const results = useResource<WatchQuizResults>(() => window.rolla.watchQuiz.results(instructionalId), [instructionalId]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [onClose]);
  const data = results.data;
  const decided = data ? data.correct + data.wrong : 0;
  const row = (entry: QuizSegmentResult, review: boolean) => (
    <li key={`${entry.videoId}:${entry.startMs}`}>
      <button onClick={() => onPlay(entry.videoId, review ? entry.rewatchMs : entry.startMs)} title={review ? `Play from ${quizClock(entry.rewatchMs)}, where this is taught` : "Play this part"}>
        <span className={`wq-mark ${entry.last}`}>{RESULT_LABEL[entry.last]}</span>
        <span className="wq-row-text">
          <strong>{entry.title}</strong>
          <small>{[entry.videoLabel, review ? entry.concept : `${entry.correct} of ${entry.asked} right`].filter(Boolean).join(" · ")}</small>
        </span>
        <RotateCcw size={14} aria-hidden="true" />
      </button>
    </li>
  );
  return (
    <div className={`wq-results${page ? " page" : ""}`} role="dialog" aria-label="Quiz results" onClick={onClose}>
      <div onClick={(event) => event.stopPropagation()}>
        <header><strong>Quiz results</strong><button onClick={onClose} aria-label="Close"><X size={16} /></button></header>
        {results.error && !data ? <ErrorNotice compact title="Couldn’t load the results" error={results.error} onRetry={() => void results.reload()} /> : !data ? <p className="wq-advice">Loading…</p> : (
          <>
            {data.asked > 0 && (
              <p className="wq-score">
                <b>{data.correct}</b> of {decided} right{data.skipped ? <span> · {data.skipped} skipped</span> : null}
              </p>
            )}
            <p className="wq-advice">{data.advice}</p>
            {data.review.length > 0 && (
              <section>
                <h4>Watch again</h4>
                <ul>{data.review.map((entry) => row(entry, true))}</ul>
              </section>
            )}
            {data.segments.length > 0 && (
              <section>
                <h4>Every part you were asked about</h4>
                <ul>{data.segments.map((entry) => row(entry, false))}</ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * On the Quizzes page: how the questions asked while watching went, one card for each
 * instructional. A card opens the results, whose rows play their part in Watch. Shows nothing
 * until a question has been answered.
 */
export function WatchQuizOverviewSection({ onPlay }: { onPlay: (videoId: string, positionMs: number) => void }): ReactElement | null {
  const overview = useResource<WatchQuizOverview[]>(() => window.rolla.watchQuiz.overview(), []);
  const [open, setOpen] = useState<string | null>(null);
  const reload = overview.reload;
  useEffect(() => window.rolla.watch.onChanged((change) => { if (change.what === "quiz" || change.what === "library") void reload(); }), [reload]);
  if (!overview.data?.length) return null;
  return (
    <section className="wq-watching" aria-label="Questions answered while watching">
      <h2>From watching</h2>
      <p>How the questions that come up while you watch have gone, and what to watch again.</p>
      <ul>
        {overview.data.map((entry) => (
          <li key={entry.instructionalId}>
            <button type="button" onClick={() => setOpen(entry.instructionalId)}>
              <strong>{entry.title}</strong>
              <span>{entry.correct} of {entry.correct + entry.wrong} right{entry.skipped ? ` · ${entry.skipped} skipped` : ""}</span>
              <em className={entry.review ? "" : "none"}>{entry.review ? `${entry.review} part${entry.review === 1 ? "" : "s"} to watch again` : "Nothing to watch again"}</em>
            </button>
          </li>
        ))}
      </ul>
      {open && <QuizResultsPanel page instructionalId={open} onClose={() => setOpen(null)} onPlay={(videoId, positionMs) => { setOpen(null); onPlay(videoId, positionMs); }} />}
    </section>
  );
}
