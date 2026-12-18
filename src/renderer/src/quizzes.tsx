import { useCallback, useEffect, useState, type ReactElement } from "react";
import { AlertTriangle, CircleCheck, CircleHelp, LoaderCircle, Plus } from "lucide-react";
import type { Citation, QuizAnswerFeedback, QuizAttempt, QuizDetail, QuizSummary } from "../../shared/types";
import { date, ipcErrorMessage } from "./ui-helpers";
import { CitationChip } from "./video-players";

export type ChatBlocker = { message: string; action: string; onAction: () => void };
type QuizPage = "library" | "create" | "detail" | "take" | "review";

function QuizBlocker({ blocker }: { blocker: ChatBlocker }): ReactElement {
  return (
    <div className="composer-blocker quiz-blocker" role="status">
      <span>{blocker.message}</span>
      <button type="button" onClick={blocker.onAction}>
        {blocker.action}
      </button>
    </div>
  );
}

export function Quizzes({
  onOpenClip,
  blocker,
  onCount,
}: {
  onOpenClip: (citation: Citation) => void;
  /** Why quizzes cannot be created now, if they cannot. */
  blocker: ChatBlocker | null;
  /** Told how many quizzes there are each time they load. */
  onCount?: (count: number) => void;
}): ReactElement {
  const [page, setPage] = useState<QuizPage>("library");
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [detail, setDetail] = useState<QuizDetail | null>(null);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [questionId, setQuestionId] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<QuizAnswerFeedback | null>(null);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);
  const [topic, setTopic] = useState("");
  const [learningGoal, setLearningGoal] = useState("");
  const [questionCount, setQuestionCount] = useState(10);
  const [generating, setGenerating] = useState(false);
  const [generationStatus, setGenerationStatus] = useState("");
  const [error, setError] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const load = useCallback(async () => {
    const list = await window.rolla.quizzes.list();
    setQuizzes(list);
    onCount?.(list.length);
  }, [onCount]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => window.rolla.quizzes.onGenerationEvent(event => setGenerationStatus(event.status)), []);

  const openQuiz = async (id: string) => {
    const [nextDetail, nextAttempts] = await Promise.all([
      window.rolla.quizzes.get(id),
      window.rolla.quizzes.attempts(id),
    ]);
    if (!nextDetail) return;
    setDetail(nextDetail);
    setAttempts(nextAttempts);
    setAttempt(null);
    setFeedback(null);
    setPage("detail");
  };
  const begin = async () => {
    if (!detail) return;
    const next = await window.rolla.quizzes.startAttempt(detail.quiz.id);
    setAttempt(next);
    const answered = new Set(next.answers.map(answer => answer.questionId));
    setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
    setSelectedOption(null);
    setFeedback(null);
    setPage(next.status === "completed" ? "review" : "take");
    await load();
  };
  const generate = async () => {
    if (blocker) return;
    setGenerating(true); setError(""); setSuggestions([]); setGenerationStatus("Preparing quiz request");
    try {
      const result = await window.rolla.quizzes.generate({ topic: topic.trim(), learningGoal: learningGoal.trim(), questionCount });
      if (!result.feasible) {
        setError(result.reason); setSuggestions(result.suggestedGoals); setWizardStep(1); return;
      }
      setDetail(result.quiz); setAttempts([]); setPage("detail"); await load();
    } catch (nextError) {
      setError(ipcErrorMessage(nextError));
    } finally { setGenerating(false); setGenerationStatus(""); }
  };
  const submit = async (optionId: string) => {
    if (!attempt || !questionId || submittingAnswer) return;
    setSelectedOption(optionId);
    setSubmittingAnswer(true);
    try {
      const nextFeedback = await window.rolla.quizzes.submitAnswer(attempt.id, questionId, optionId);
      setFeedback(nextFeedback);
      setAttempt(await window.rolla.quizzes.getAttempt(attempt.id));
    } catch (nextError) { setError(nextError instanceof Error ? nextError.message : String(nextError)); }
    finally { setSubmittingAnswer(false); }
  };
  const nextQuestion = async () => {
    if (!attempt || !detail) return;
    const refreshed = await window.rolla.quizzes.getAttempt(attempt.id);
    if (!refreshed) return;
    setAttempt(refreshed);
    if (refreshed.status === "completed") {
      setPage("review"); setFeedback(null); await load(); return;
    }
    const answered = new Set(refreshed.answers.map(answer => answer.questionId));
    setQuestionId(detail.questions.find(question => !answered.has(question.id))?.id ?? null);
    setSelectedOption(null); setFeedback(null); setSubmittingAnswer(false);
  };
  const review = (selectedAttempt: QuizAttempt) => { setAttempt(selectedAttempt); setFeedback(null); setPage("review"); };
  const currentQuestion = detail?.questions.find(question => question.id === questionId) ?? null;
  const answeredCount = attempt?.answers.length ?? 0;

  if (page === "create") return (
    <section className="quiz-workspace">
      <header className="quiz-header">
        <div><p className="eyebrow">QUIZ WIZARD</p><h1>Create an evidence-backed quiz</h1><p>The quiz agent will check your ready instructionals before creating anything.</p></div>
        <button className="quiz-secondary" type="button" onClick={() => setPage("library")} disabled={generating}>Cancel</button>
      </header>
      <div className="quiz-wizard">
        <div className="quiz-steps"><span className={wizardStep === 1 ? "active" : "done"}>1 · Goal</span><span className={wizardStep === 2 ? "active" : ""}>2 · Review</span></div>
        {wizardStep === 1 ? (
          <form onSubmit={event => { event.preventDefault(); setError(""); setSuggestions([]); setWizardStep(2); }}>
            <label>Topic<input value={topic} onChange={event => setTopic(event.target.value)} minLength={3} maxLength={160} required placeholder="Example: knee-cut passing" /></label>
            <label>Narrow learning goal<textarea value={learningGoal} onChange={event => setLearningGoal(event.target.value)} minLength={10} maxLength={500} required placeholder="Example: Recognize when to switch from the knee cut to a back step based on the bottom player's knee position." /></label>
            <label>Number of questions<input type="number" value={questionCount} onChange={event => setQuestionCount(Number(event.target.value))} min={5} max={20} step={1} required /></label>
            {blocker && <QuizBlocker blocker={blocker} />}
            {error && <div className="quiz-error"><AlertTriangle size={18} /><div><strong>That quiz cannot be created yet.</strong><p>{error}</p></div></div>}
            {suggestions.length > 0 && <div className="quiz-suggestions"><strong>Try a supported, narrower goal</strong>{suggestions.map(suggestion => <button type="button" key={suggestion} onClick={() => { setLearningGoal(suggestion); setError(""); setSuggestions([]); }}>{suggestion}</button>)}</div>}
            <button className="new" type="submit">Review request</button>
          </form>
        ) : (
          <div className="quiz-review-request">
            <p className="eyebrow">TOPIC</p><h2>{topic.trim()}</h2>
            <p className="eyebrow">LEARNING GOAL</p><p>{learningGoal.trim()}</p>
            <p className="eyebrow">LENGTH</p><p>{questionCount} multiple-choice questions</p>
            {blocker && !generating && <QuizBlocker blocker={blocker} />}
            {generating ? <div className="quiz-generating"><LoaderCircle className="spin" /><strong>{generationStatus || "Researching your instructionals"}</strong><span>This may take a few minutes for a well-grounded quiz.</span></div> : <div className="quiz-actions"><button className="quiz-secondary" type="button" onClick={() => setWizardStep(1)}>Edit</button><button className="new" type="button" disabled={Boolean(blocker)} onClick={() => void generate()}>Create quiz</button></div>}
          </div>
        )}
      </div>
    </section>
  );

  if (page === "take" && detail && attempt && currentQuestion) {
    const ordinal = detail.questions.findIndex(question => question.id === currentQuestion.id);
    return <section className="quiz-workspace quiz-taking">
      <header className="quiz-header"><div><p className="eyebrow">{detail.quiz.title}</p><h1>Question {ordinal + 1} of {detail.questions.length}</h1></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Save and leave</button></header>
      <div className="quiz-progress"><span style={{ width: `${((answeredCount + (feedback ? 0 : 0)) / detail.questions.length) * 100}%` }} /></div>
      <article className="quiz-question-card">
        <h2>{currentQuestion.prompt}</h2>
        <div className="quiz-options">{currentQuestion.options.map(option => {
          const isSelected = selectedOption === option.id;
          const isCorrect = feedback?.correctOptionId === option.id;
          const isWrong = Boolean(feedback && isSelected && !feedback.correct);
          return <button type="button" key={option.id} disabled={Boolean(feedback) || submittingAnswer} className={`${isSelected ? "selected" : ""}${isCorrect ? " correct" : ""}${isWrong ? " wrong" : ""}`} onClick={() => void submit(option.id)}><span>{String.fromCharCode(65 + option.ordinal)}</span>{option.text}{isCorrect && <CircleCheck size={20} />}</button>;
        })}</div>
        {feedback ? <div className={`quiz-feedback ${feedback.correct ? "correct" : "wrong"}`}><h3>{feedback.correct ? "Correct" : "Not quite"}</h3><p>{feedback.explanation}</p><CitationChip citation={feedback.citation} onOpen={onOpenClip} /><button className="new" type="button" onClick={() => void nextQuestion()}>{attempt.status === "completed" ? "View results" : "Next question"}</button></div> : submittingAnswer ? <p className="quiz-answering"><LoaderCircle className="spin" size={16} /> Checking your answer…</p> : null}
        {error && <p className="start-error">{error}</p>}
      </article>
    </section>;
  }

  if (page === "review" && detail && attempt) return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">RESULTS</p><h1>{detail.quiz.title}</h1><p>{attempt.completedAt ? date(attempt.completedAt) : "In progress"}</p></div><button className="quiz-secondary" type="button" onClick={() => void openQuiz(detail.quiz.id)}>Back to quiz</button></header>
      <div className="quiz-score"><strong>{attempt.score ?? attempt.answers.filter(answer => answer.correct).length}/{attempt.total}</strong><span>{Math.round(((attempt.score ?? 0) / attempt.total) * 100)}% correct</span></div>
      <div className="quiz-result-list">{detail.questions.map((question, index) => {
        const answer = attempt.answers.find(item => item.questionId === question.id); if (!answer) return null;
        const selected = question.options.find(option => option.id === answer.selectedOptionId)?.text;
        const correct = question.options.find(option => option.id === answer.correctOptionId)?.text;
        return <article key={question.id} className="quiz-result"><h3><span>{index + 1}</span>{question.prompt}</h3><p className={answer.correct ? "result-correct" : "result-wrong"}>{answer.correct ? "Correct" : `Your answer: ${selected}`}</p>{!answer.correct && <p><strong>Correct answer:</strong> {correct}</p>}<p>{answer.explanation}</p><CitationChip citation={answer.citation} onOpen={onOpenClip} /></article>;
      })}</div>
      {attempt.status === "completed" && <button className="new" type="button" onClick={() => void begin()}>Take again</button>}
    </section>
  );

  if (page === "detail" && detail) return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">{detail.quiz.topic}</p><h1>{detail.quiz.title}</h1><p>{detail.quiz.learningGoal}</p></div><button className="quiz-secondary" type="button" onClick={() => setPage("library")}>All quizzes</button></header>
      <div className="quiz-detail-grid"><article className="quiz-overview"><h2>{detail.quiz.questionCount} questions</h2><p>Each answer includes immediate teaching feedback and a clip from your instructionals.</p><button className="new" type="button" onClick={() => void begin()}>{detail.quiz.inProgressAttemptId ? "Resume quiz" : attempts.some(item => item.status === "completed") ? "Take again" : "Start quiz"}</button></article><section><p className="eyebrow">ATTEMPT HISTORY</p>{attempts.length ? <div className="quiz-attempts">{attempts.map(item => <button type="button" key={item.id} onClick={() => item.status === "in_progress" ? void begin() : review(item)}><span>{item.status === "completed" ? `${item.score}/${item.total}` : `${item.answers.length}/${item.total} answered`}</span><small>{item.status === "completed" ? date(item.completedAt!) : "Ready to resume"}</small></button>)}</div> : <p className="quiz-muted">No attempts yet.</p>}</section></div>
    </section>
  );

  return (
    <section className="quiz-workspace">
      <header className="quiz-header"><div><p className="eyebrow">QUIZZES</p><h1>Practice what your instructionals teach</h1><p>Create focused, evidence-backed quizzes and track each attempt.</p></div><button className="new" type="button" disabled={Boolean(blocker)} onClick={() => { setTopic(""); setLearningGoal(""); setQuestionCount(10); setError(""); setSuggestions([]); setWizardStep(1); setPage("create"); }}><Plus /> Create quiz</button></header>
      {blocker && <QuizBlocker blocker={blocker} />}
      {quizzes.length ? <div className="quiz-library">{quizzes.map(quiz => <button type="button" key={quiz.id} className="quiz-card" onClick={() => void openQuiz(quiz.id)}><div><p className="eyebrow">{quiz.topic}</p><h2>{quiz.title}</h2><p>{quiz.learningGoal}</p></div><footer><span>{quiz.questionCount} questions · {quiz.attemptCount ? `${quiz.attemptCount} ${quiz.attemptCount === 1 ? "attempt" : "attempts"} · Best ${quiz.bestScore}/${quiz.questionCount}` : "Not started"}</span>{quiz.inProgressAttemptId ? <strong>Resume</strong> : quiz.latestScore !== null ? <strong>Latest {quiz.latestScore}/{quiz.questionCount}</strong> : <strong>Start</strong>}</footer></button>)}</div> : <div className="quiz-empty"><CircleHelp size={44} /><h2>No quizzes yet</h2><p>Choose a narrow BJJ learning goal and the quiz agent will check it against your ready instructionals.</p></div>}
    </section>
  );
}
