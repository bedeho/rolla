import { useEffect, useRef, useState, type ReactElement } from "react";
import { WatchQuizOverviewSection } from "./watch-quiz";
import { AlertTriangle, CircleCheck, CircleHelp, LoaderCircle, Plus } from "lucide-react";
import type { Citation, QuizAnswerFeedback, QuizAttempt, QuizDetail } from "../../shared/types";
import { date } from "./ui-helpers";
import { CitationChip } from "./video-players";
import { useResource } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";

/** Why a feature is locked. `quiet` locks it without a bar, when the top bar already asks for the fix. */
/**
 * Why a chat can't be used yet, shown above its box. wait: nothing is wrong, something is on its
 * way (free credit), shown in a calmer color. hint: a shorter text for the box itself.
 */
export type ChatBlocker = { message: string; action: string; onAction: () => void; quiet?: boolean; tone?: "wait"; hint?: string };
type QuizPage = "library" | "create" | "detail" | "take" | "review";
/** A step that failed on the page it was started from, with a way to try it again. */
type StepError = { title: string; error: unknown; retry: () => void };

function QuizBlocker({ blocker }: { blocker: ChatBlocker }): ReactElement | null {
  if (blocker.quiet) return null;
  return (
    <div className="composer-blocker quiz-blocker" role="status">
      <span>{blocker.message}</span>
      <button type="button" onClick={blocker.onAction}>
        {blocker.action}
      </button>
    </div>
  );
}

/** Placeholder quiz cards, shaped like the real ones, while the list loads. */
function QuizLibrarySkeleton(): ReactElement {
  return (
    <LoadingRegion label="Loading your quizzes" className="quiz-library">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="quiz-card quiz-card-skeleton">
          <div>
            <Skeleton width={90} height={10} />
            <Skeleton width="68%" height={20} style={{ margin: "14px 0 12px" }} />
            <SkeletonText lines={2} lineHeight={12} />
          </div>
          <footer>
            <Skeleton width={170} height={12} />
            <Skeleton width={56} height={12} />
          </footer>
        </div>
      ))}
    </LoadingRegion>
  );
}

/** Placeholder for a quiz's page: its title, the start card and the attempt history. */
function QuizDetailSkeleton({ onBack }: { onBack: () => void }): ReactElement {
  return (
    <>
      <header className="quiz-header">
        <LoadingRegion label="Loading the quiz" className="quiz-skeleton-heading">
          <Skeleton width={110} height={10} />
          <Skeleton width="min(420px, 80%)" height={28} style={{ margin: "12px 0 12px" }} />
          <Skeleton width="min(560px, 100%)" height={14} />
        </LoadingRegion>
        <button className="quiz-secondary" type="button" onClick={onBack}>All quizzes</button>
      </header>
      <LoadingRegion label="Loading attempts" className="quiz-detail-grid">
        <div className="quiz-overview">
          <Skeleton width={140} height={22} style={{ marginBottom: 14 }} />
          <SkeletonText lines={2} />
          <Skeleton width={120} height={38} radius={9} style={{ marginTop: 22 }} />
        </div>
        <section>
          <p className="eyebrow">ATTEMPT HISTORY</p>
          <div className="quiz-attempts">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="quiz-attempt-skeleton">
                <Skeleton width={70} height={14} />
                <Skeleton width={96} height={12} />
              </div>
            ))}
          </div>
        </section>
      </LoadingRegion>
    </>
  );
}

/** How long quiz creation has been running, so a long model call still shows it is moving. */
function Elapsed({ since }: { since: number }): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <small className="quiz-generating-elapsed">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} so far</small>;
}

export function Quizzes({
  onOpenClip,
  onWatchAt,
  blocker,
  onCount,
}: {
  onOpenClip: (citation: Citation) => void;
  /** Plays a video from a position in Watch. */
  onWatchAt: (videoId: string, positionMs: number) => void;
  /** Why quizzes cannot be created now, if they cannot. */
  blocker: ChatBlocker | null;
  /** Told how many quizzes there are each time they load. */
  onCount?: (count: number) => void;
}): ReactElement {
  const [page, setPage] = useState<QuizPage>("library");
  const quizList = useResource(() => window.rolla.quizzes.list(), []);
  const quizzes = quizList.data ?? [];
  const [detail, setDetail] = useState<QuizDetail | null>(null);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  // The quiz being opened: loading while `error` is null. Its page keeps the quiz from before on
  // screen when the same quiz is opened again, so a refresh never blanks it.
  const [opening, setOpening] = useState<{ id: string; error: unknown } | null>(null);
  const openRequest = useRef(0);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<QuizAnswerFeedback | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [starting, setStarting] = useState(false);
  // A failed start, answer or step to the next question, shown where it was asked for.
  const [stepError, setStepError] = useState<StepError | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);
  const [topic, setTopic] = useState("");
  const [learningGoal, setLearningGoal] = useState("");
  const [questionCount, setQuestionCount] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [generationStarted, setGenerationStarted] = useState(0);
  const [generationStatus, setGenerationStatus] = useState("");
  // Why the quiz agent turned the goal down: shown with the goal, to change it.
  const [error, setError] = useState("");
  // Creation that failed outright (network, server, model): shown with the request, to try again.
  const [generateError, setGenerateError] = useState<unknown>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (quizList.data) onCount?.(quizList.data.length);
  }, [quizList.data, onCount]);
  useEffect(() => window.rolla.quizzes.onGenerationEvent(event => setGenerationStatus(event.status)), []);
  // The list is read again after a change; a failure shows on the library page, not here.
  const refreshList = () => void quizList.reload();

  const showLibrary = () => {
    openRequest.current += 1;
    setOpening(null);
    setPage("library");
  };
  const openQuiz = async (id: string) => {
    const request = ++openRequest.current;
    if (detail?.quiz.id !== id) {
      setDetail(null);
      setAttempts([]);
    }
    setOpening({ id, error: null });
    setAttempt(null);
    setFeedback(null);
    setStepError(null);
    setPage("detail");
    try {
      const [nextDetail, nextAttempts] = await Promise.all([
        window.rolla.quizzes.get(id),
        window.rolla.quizzes.attempts(id),
      ]);
      if (request !== openRequest.current) return;
      if (!nextDetail) {
        refreshList();
        throw new Error("This quiz is no longer here. It may have been deleted.");
      }
      setDetail(nextDetail);
      setAttempts(nextAttempts);
      setOpening(null);
    } catch (caught) {
      if (request === openRequest.current) setOpening({ id, error: caught });
    }
  };
  const begin = async () => {
    if (!detail || starting) return;
    setStarting(true);
    setStepError(null);
    try {
      const next = await window.rolla.quizzes.startAttempt(detail.quiz.id);
      setAttempt(next);
      const answered = new Set(next.answers.map(answer => answer.questionId));
      setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
      setSelectedOption(null);
      setFeedback(null);
      setPage(next.status === "completed" ? "review" : "take");
      refreshList();
    } catch (caught) {
      setStepError({ title: "The quiz didn’t start", error: caught, retry: () => void begin() });
    } finally {
      setStarting(false);
    }
  };
  const generate = async () => {
    if (blocker) return;
    setGenerating(true); setError(""); setGenerateError(null); setSuggestions([]);
    setGenerationStatus("Preparing quiz request"); setGenerationStarted(Date.now());
    try {
      const result = await window.rolla.quizzes.generate({ topic: topic.trim(), learningGoal: learningGoal.trim(), questionCount });
      if (!result.feasible) {
        setError(result.reason); setSuggestions(result.suggestedGoals); setWizardStep(1); return;
      }
      openRequest.current += 1;
      setOpening(null);
      setDetail(result.quiz); setAttempts([]); setPage("detail");
      refreshList();
    } catch (nextError) {
      setGenerateError(nextError);
    } finally { setGenerating(false); setGenerationStatus(""); }
  };
  const submit = async (optionId: string) => {
    if (!attempt || !questionId || submittingAnswer) return;
    setSelectedOption(optionId);
    setSubmittingAnswer(true);
    setStepError(null);
    try {
      setFeedback(await window.rolla.quizzes.submitAnswer(attempt.id, questionId, optionId));
    } catch (caught) {
      setStepError({ title: "Your answer wasn’t saved", error: caught, retry: () => void submit(optionId) });
      setSubmittingAnswer(false);
      return;
    }
    // The answer is saved. The attempt is read again only to know whether that was the last
    // question; if this read fails, the next step reads it again and shows any failure there.
    try {
      const refreshed = await window.rolla.quizzes.getAttempt(attempt.id);
      if (refreshed) setAttempt(refreshed);
    } catch (caught) {
      console.warn("Could not refresh the quiz attempt", caught);
    } finally {
      setSubmittingAnswer(false);
    }
  };
  const nextQuestion = async () => {
    if (!attempt || !detail || advancing) return;
    setAdvancing(true);
    setStepError(null);
    try {
      const refreshed = await window.rolla.quizzes.getAttempt(attempt.id);
      if (!refreshed) throw new Error("This attempt is no longer here.");
      setAttempt(refreshed);
      if (refreshed.status === "completed") {
        setPage("review"); setFeedback(null); refreshList(); return;
      }
      const answered = new Set(refreshed.answers.map(answer => answer.questionId));
      setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
      setSelectedOption(null); setFeedback(null); setSubmittingAnswer(false);
    } catch (caught) {
      setStepError({ title: "The next question didn’t load", error: caught, retry: () => void nextQuestion() });
    } finally {
      setAdvancing(false);
    }
  };
  const review = (selectedAttempt: QuizAttempt) => { setAttempt(selectedAttempt); setFeedback(null); setStepError(null); setPage("review"); };
  const currentQuestion = detail?.questions.find(question => question.id === questionId) ?? null;
  const answeredCount = attempt?.answers.length ?? 0;
  const stepNotice = stepError && (
    <ErrorNotice compact className="quiz-step-error" title={stepError.title} error={stepError.error} onRetry={stepError.retry} retrying={starting || submittingAnswer || advancing} />
  );

  const topicReady = topic.trim().length >= 3;
  const learningGoalReady = learningGoal.trim().length >= 10;
  const countReady = Number.isInteger(questionCount) && questionCount >= 5 && questionCount <= 20;
  const goalReady = topicReady && learningGoalReady && countReady;
  // What still needs changing, once something has been typed there.
  const goalHint = topic && !topicReady ? "Use at least 3 characters for the topic."
    : learningGoal && !learningGoalReady ? "Describe the learning goal in at least 10 characters."
    : !countReady ? "Choose between 5 and 20 questions." : null;

  if (page === "create") return (
    <section key="create" className="quiz-workspace view-enter">
      <header className="quiz-header">
        <div><p className="eyebrow">QUIZ WIZARD</p><h1>Create an evidence-backed quiz</h1><p>The quiz agent will check your ready instructionals before creating anything.</p></div>
        <button className="quiz-secondary" type="button" onClick={() => setPage("library")} disabled={generating}>Cancel</button>
      </header>
      <div className="quiz-wizard">
        <div className="quiz-steps"><span className={wizardStep === 1 ? "active" : "done"}>1 · Goal</span><span className={wizardStep === 2 ? "active" : ""}>2 · Review</span></div>
        {wizardStep === 1 ? (
          <form key="goal" noValidate className="quiz-wizard-step" onSubmit={event => { event.preventDefault(); setError(""); setGenerateError(null); setSuggestions([]); setWizardStep(2); }}>
            <label>Topic<input value={topic} onChange={event => setTopic(event.target.value)} maxLength={160} placeholder="Example: knee-cut passing" /></label>
            <label>Narrow learning goal<textarea value={learningGoal} onChange={event => setLearningGoal(event.target.value)} maxLength={500} placeholder="Example: Recognize when to switch from the knee cut to a back step based on the bottom player's knee position." /></label>
            <label>Number of questions<input type="number" value={questionCount} onChange={event => setQuestionCount(Number(event.target.value))} min={5} max={20} step={1} /></label>
            {blocker && <QuizBlocker blocker={blocker} />}
            {error && <div className="quiz-error" role="alert"><AlertTriangle size={18} /><div><strong>That quiz cannot be created yet.</strong><p>{error}</p></div></div>}
            {suggestions.length > 0 && <div className="quiz-suggestions"><strong>Try a supported, narrower goal</strong>{suggestions.map(suggestion => <button type="button" key={suggestion} onClick={() => { setLearningGoal(suggestion); setError(""); setSuggestions([]); }}>{suggestion}</button>)}</div>}
            {goalHint && <p className="quiz-goal-hint" role="status">{goalHint}</p>}
            <button className="new" type="submit" disabled={!goalReady}>Review request</button>
          </form>
        ) : (
          <div key="review" className="quiz-review-request quiz-wizard-step">
            <p className="eyebrow">TOPIC</p><h2>{topic.trim()}</h2>
            <p className="eyebrow">LEARNING GOAL</p><p>{learningGoal.trim()}</p>
            <p className="eyebrow">LENGTH</p><p>{questionCount} multiple-choice questions</p>
            {blocker && !generating && <QuizBlocker blocker={blocker} />}
            {generating ? (
              <div className="quiz-generating" role="status" aria-live="polite">
                <LoaderCircle className="spin" />
                <strong key={generationStatus} className="quiz-generating-status">{generationStatus || "Researching your instructionals"}</strong>
                <span>This may take a few minutes for a well-grounded quiz.</span>
                <span className="quiz-generating-bar" aria-hidden="true"><span /></span>
                <Elapsed since={generationStarted} />
              </div>
            ) : (
              <>
                {generateError !== null && <ErrorNotice className="quiz-generate-error" title="The quiz wasn’t created" error={generateError} />}
                <div className="quiz-actions"><button className="quiz-secondary" type="button" onClick={() => setWizardStep(1)}>Edit</button><button className="new" type="button" disabled={Boolean(blocker)} title={blocker?.message} onClick={() => void generate()}>{generateError !== null ? "Try again" : "Create quiz"}</button></div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );

  if (page === "take" && detail && attempt && currentQuestion) {
    const ordinal = detail.questions.findIndex(question => question.id === currentQuestion.id);
    return <section key="take" className="quiz-workspace quiz-taking view-enter">
      <header className="quiz-header quiz-taking-header"><div><p className="eyebrow">{detail.quiz.topic}</p><h1>{detail.quiz.title}</h1></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Save and leave</button></header>
      <article className="quiz-question-card">
        <div className="quiz-question-top">
          <span>Question {ordinal + 1} of {detail.questions.length}</span>
          <div className="quiz-progress" role="progressbar" aria-label="Questions answered" aria-valuemin={0} aria-valuemax={detail.questions.length} aria-valuenow={answeredCount}><span style={{ width: `${(answeredCount / detail.questions.length) * 100}%` }} /></div>
        </div>
        {/* Keyed by question, so each new question slides in rather than swapping in place. */}
        <div key={currentQuestion.id} className="quiz-question-body">
          <h2>{currentQuestion.prompt}</h2>
          <div className="quiz-options">{currentQuestion.options.map(option => {
            const isSelected = selectedOption === option.id;
            const isCorrect = feedback?.correctOptionId === option.id;
            const isWrong = Boolean(feedback && isSelected && !feedback.correct);
            return <button type="button" key={option.id} disabled={Boolean(feedback) || submittingAnswer} className={`${isSelected ? "selected" : ""}${isCorrect ? " correct" : ""}${isWrong ? " wrong" : ""}`} onClick={() => void submit(option.id)}>
              <span>{String.fromCharCode(65 + option.ordinal)}</span>
              {option.text}
              {isCorrect ? <em><CircleCheck size={14} /> Right answer</em> : isWrong ? <em>Your answer</em> : null}
            </button>;
          })}</div>
          {feedback ? (
            <div className={`quiz-feedback ${feedback.correct ? "correct" : "wrong"}`}>
              <div className="quiz-feedback-text">
                <h3>{feedback.correct ? "Correct" : "Not quite"}</h3>
                <p>{feedback.explanation}</p>
              </div>
              <CitationChip quoted citation={feedback.citation} onOpen={onOpenClip} />
              <footer>
                <button className="new" type="button" disabled={advancing} onClick={() => void nextQuestion()}>
                  {advancing ? <><LoaderCircle className="spin" size={16} /> Loading…</> : attempt.status === "completed" ? "View results" : "Next question"}
                </button>
              </footer>
            </div>
          ) : submittingAnswer ? <p className="quiz-answering" role="status"><LoaderCircle className="spin" size={16} /> Checking your answer…</p> : null}
          {stepNotice}
        </div>
      </article>
    </section>;
  }

  if (page === "review" && detail && attempt) return (
    <section key="review" className="quiz-workspace view-enter">
      <header className="quiz-header"><div><p className="eyebrow">RESULTS</p><h1>{detail.quiz.title}</h1><p>{attempt.completedAt ? date(attempt.completedAt) : "In progress"}</p></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Back to quiz</button></header>
      {(() => {
        const right = attempt.score ?? attempt.answers.filter(answer => answer.correct).length;
        return (
          <div className="quiz-score">
            <strong>{right}<small>/{attempt.total}</small></strong>
            <div>
              <span>{Math.round((right / attempt.total) * 100)}% correct</span>
              {/* One mark a question, in order: filled where the answer was right. */}
              <div className="quiz-score-marks" aria-hidden="true">{detail.questions.map(question => {
                const answer = attempt.answers.find(item => item.questionId === question.id);
                return <i key={question.id} className={answer ? (answer.correct ? "right" : "missed") : ""} />;
              })}</div>
            </div>
          </div>
        );
      })()}
      <div className="quiz-result-list stagger-in">{detail.questions.map((question, index) => {
        const answer = attempt.answers.find(item => item.questionId === question.id); if (!answer) return null;
        const selected = question.options.find(option => option.id === answer.selectedOptionId)?.text;
        const correct = question.options.find(option => option.id === answer.correctOptionId)?.text;
        return <article key={question.id} className={`quiz-result ${answer.correct ? "right" : "missed"}`}>
          <h3><span>{index + 1}</span>{question.prompt}</h3>
          <dl>
            {!answer.correct && <div className="missed"><dt>Your answer</dt><dd>{selected}</dd></div>}
            <div className="right"><dt>{answer.correct ? <><CircleCheck size={13} /> Your answer</> : "Right answer"}</dt><dd>{correct}</dd></div>
          </dl>
          <p>{answer.explanation}</p>
          <CitationChip quoted citation={answer.citation} onOpen={onOpenClip} />
        </article>;
      })}</div>
      {stepNotice && <div className="quiz-review-error">{stepNotice}</div>}
      {attempt.status === "completed" && <div className="quiz-review-actions"><button className="new" type="button" disabled={starting} onClick={() => void begin()}>{starting ? "Starting…" : "Take again"}</button></div>}
    </section>
  );

  if (page === "detail") {
    if (!detail) return (
      <section key="detail" className="quiz-workspace view-enter">
        {opening?.error ? (
          <>
            <header className="quiz-header"><div><p className="eyebrow">QUIZ</p></div><button className="quiz-secondary" type="button" onClick={showLibrary}>All quizzes</button></header>
            <div className="quiz-detail-error"><ErrorNotice title="This quiz didn’t open" error={opening.error} onRetry={() => void openQuiz(opening.id)} /></div>
          </>
        ) : <QuizDetailSkeleton onBack={showLibrary} />}
      </section>
    );
    const startLabel = detail.quiz.inProgressAttemptId ? "Resume quiz" : attempts.some(item => item.status === "completed") ? "Take again" : "Start quiz";
    return (
      <section key="detail" className="quiz-workspace view-enter">
        <header className="quiz-header"><div><p className="eyebrow">{detail.quiz.topic}</p><h1>{detail.quiz.title}</h1><p>{detail.quiz.learningGoal}</p></div><button className="quiz-secondary" type="button" onClick={showLibrary}>All quizzes</button></header>
        {opening?.error ? <div className="quiz-detail-error"><ErrorNotice compact title="This quiz didn’t refresh" error={opening.error} onRetry={() => void openQuiz(opening.id)} /></div> : null}
        <div className="quiz-detail-grid">
          <article className="quiz-overview">
            <h2>{detail.quiz.questionCount} questions</h2>
            <p>Each answer includes immediate teaching feedback and a clip from your instructionals.</p>
            <button className="new" type="button" disabled={starting} onClick={() => void begin()}>{starting ? "Starting…" : startLabel}</button>
            {stepNotice}
          </article>
          <section>
            <p className="eyebrow">ATTEMPT HISTORY</p>
            {attempts.length ? (
              <div className="quiz-attempts stagger-in">{attempts.map(item => <button type="button" key={item.id} disabled={starting} onClick={() => item.status === "in_progress" ? void begin() : review(item)}><span>{item.status === "completed" ? `${item.score}/${item.total}` : `${item.answers.length}/${item.total} answered`}</span><small>{item.status === "completed" ? date(item.completedAt!) : "Ready to resume"}</small></button>)}</div>
            ) : opening && !opening.error ? (
              <LoadingRegion label="Loading attempts" className="quiz-attempts">
                {Array.from({ length: 2 }, (_, index) => <div key={index} className="quiz-attempt-skeleton"><Skeleton width={70} height={14} /><Skeleton width={96} height={12} /></div>)}
              </LoadingRegion>
            ) : <p className="quiz-muted fade-in">No attempts yet.</p>}
          </section>
        </div>
      </section>
    );
  }

  return (
    <section key="library" className="quiz-workspace view-enter">
      <header className="quiz-header"><div><p className="eyebrow">QUIZZES</p><h1>Practice what your instructionals teach</h1><p>Create focused, evidence-backed quizzes and track each attempt.</p></div><button className="new" type="button" disabled={Boolean(blocker)} title={blocker?.message} onClick={() => { setTopic(""); setLearningGoal(""); setQuestionCount(10); setError(""); setGenerateError(null); setSuggestions([]); setWizardStep(1); setPage("create"); }}><Plus /> Create quiz</button></header>
      {blocker && <QuizBlocker blocker={blocker} />}
      <WatchQuizOverviewSection onPlay={onWatchAt} />
      {quizList.error && quizList.data ? (
        <div className="quiz-library-error"><ErrorNotice compact title="Your quizzes didn’t refresh" error={quizList.error} onRetry={refreshList} retrying={quizList.loading} /></div>
      ) : null}
      {!quizList.data ? (
        quizList.error ? (
          <div className="quiz-library-error"><ErrorNotice title="Your quizzes didn’t load" error={quizList.error} onRetry={refreshList} retrying={quizList.loading} /></div>
        ) : <QuizLibrarySkeleton />
      ) : quizzes.length ? <div className="quiz-library stagger-in">{quizzes.map(quiz => <button type="button" key={quiz.id} className="quiz-card" onClick={() => void openQuiz(quiz.id)}><div><p className="eyebrow">{quiz.topic}</p><h2>{quiz.title}</h2><p>{quiz.learningGoal}</p></div><footer><span>{quiz.questionCount} questions · {quiz.attemptCount ? `${quiz.attemptCount} ${quiz.attemptCount === 1 ? "attempt" : "attempts"} · Best ${quiz.bestScore}/${quiz.questionCount}` : quiz.inProgressAttemptId ? "In progress" : "Not started"}</span>{quiz.inProgressAttemptId ? <strong>Resume</strong> : quiz.latestScore !== null ? <strong>Latest {quiz.latestScore}/{quiz.questionCount}</strong> : <strong>Start</strong>}</footer></button>)}</div> : <div className="quiz-empty fade-in"><CircleHelp size={44} /><h2>No quizzes yet</h2><p>Choose a narrow BJJ learning goal and the quiz agent will check it against your ready instructionals.</p></div>}
    </section>
  );
}
