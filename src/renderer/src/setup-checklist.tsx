import { type ReactElement, type ReactNode } from "react";
import {
  Check,
  KeyRound,
  Sparkles,
  LoaderCircle,
  MessageSquare,
  PlayCircle,
  Upload,
} from "lucide-react";
import { type ApiKeyFix } from "../../shared/api-key";

function ProgressBar({
  value,
  state = "active",
  label,
  indeterminate = false,
}: {
  value: number;
  state?: "active" | "ready" | "attention" | "muted";
  label: string;
  indeterminate?: boolean;
}): ReactElement {
  const progress = Math.max(0, Math.min(100, value));
  return (
    <div
      className={`progress-bar ${state}${indeterminate ? " indeterminate" : ""}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(progress)}
    >
      <span style={indeterminate ? undefined : { width: `${progress}%` }} />
    </div>
  );
}

export type SetupState = {
  known: boolean;
  total: number;
  ready: number;
  attention: number;
  processing: number;
  /** Answers can be paid for: a key is saved and works (or is being checked), or free credit is left. */
  hasKey: boolean;
  /** Free Rolla credit pays for answers, because no key is saved. */
  usingCredit: boolean;
  /** Why answers cannot be paid for; null when they can, or when only a key is missing. */
  keyProblem: string | null;
};

export function SetupChecklist({
  setup,
  onAddInstructional,
  onTrySample,
  samplePending,
  sampleError,
  onShowLibrary,
  keyAction,
  onManageAccess,
  onFinish,
  onSkip,
}: {
  setup: SetupState;
  onAddInstructional: () => void;
  onTrySample: () => void;
  samplePending: boolean;
  sampleError: string;
  onShowLibrary: () => void;
  keyAction: { label: string; fix: ApiKeyFix; onAction: () => void };
  /** Opens the AI access dialog. */
  onManageAccess: () => void;
  onFinish: () => void;
  onSkip: () => void;
}): ReactElement {
  const videosLabel = (count: number) =>
    `${count.toLocaleString("en-US")} ${count === 1 ? "video" : "videos"}`;
  const readyLabel =
    setup.ready === setup.total
      ? `${videosLabel(setup.ready)} ready`
      : `${setup.ready.toLocaleString("en-US")} of ${videosLabel(setup.total)} ready`;
  // A daily limit kept free credit back; it comes by itself (see creditWait).
  const creditOnItsWay = keyAction.fix === "wait-for-credit" && setup.keyProblem !== null;
  const steps: Array<{
    done: boolean;
    title: string;
    detail: string;
    progress?: ReactNode;
    error?: string;
    action?: { label: string; icon?: ReactNode; onClick: () => void };
    secondary?: ReactNode;
  }> = [
    {
      done: setup.total > 0,
      title: "Add an instructional",
      detail:
        setup.total > 0
          ? `${videosLabel(setup.total)} added`
          : samplePending
            ? "Creating a short sample instructional…"
            : "Choose a folder of videos you own, which Rolla reads where they are, or add a playlist or video from YouTube. Nothing is uploaded. No videos to hand? Try the sample.",
      error: setup.total > 0 ? undefined : sampleError || undefined,
      secondary:
        setup.total > 0 ? undefined : (
          <SampleButton pending={samplePending} onClick={onTrySample} />
        ),
      action:
        setup.total > 0
          ? undefined
          : {
              label: "Add instructional",
              icon: <Upload />,
              onClick: onAddInstructional,
            },
    },
    {
      done: setup.ready > 0,
      title: "Let Rolla transcribe it",
      detail: !setup.total
        ? "Rolla makes a timestamped transcript on this Mac, from the video’s subtitles or by listening to it. This is free and nothing is uploaded."
        : setup.ready
          ? readyLabel
          : setup.processing
            ? `${readyLabel}. This runs on your Mac and can take a few minutes per video, so ${setup.hasKey ? "you can leave it running" : "turn on AI answers meanwhile"}.`
            : `${videosLabel(setup.attention)} could not be transcribed.`,
      progress:
        setup.processing > 0 ? (
          <ProgressBar
            value={(setup.ready / setup.total) * 100}
            label="Videos transcribed"
            indeterminate={!setup.ready}
          />
        ) : undefined,
      action:
        setup.total > 0 && !setup.ready
          ? {
              label: setup.processing ? "View progress" : "See what went wrong",
              onClick: onShowLibrary,
            }
          : undefined,
    },
    {
      done: setup.hasKey,
      title:
        creditOnItsWay
          ? "Free credit is on its way"
          : setup.usingCredit && setup.hasKey
          ? "Start with free credit"
          : setup.keyProblem && !setup.usingCredit
            ? "Fix your API key"
            : "Turn on AI answers",
      detail:
        creditOnItsWay
          ? `${setup.keyProblem} Or use your own API key to start now.`
          : setup.usingCredit && setup.hasKey
          ? "Rolla gives you free credit to ask questions, make quizzes and draw diagrams. When it runs low, you can switch to your own API key."
          : setup.hasKey
            ? "Your API key is saved and working"
            : "Questions, quizzes and diagrams use an AI model. Add your own API key and the AI company bills you for what you use, a little per answer. A Rolla plan with no key to manage is coming soon.",
      // Credit on its way is not a problem: it is told in the step's own words.
      error: creditOnItsWay ? undefined : (setup.keyProblem ?? undefined),
      // Once it works, the same dialog is where the key or the credit is looked after.
      action: setup.hasKey
        ? { label: "Manage", onClick: onManageAccess }
        : {
            label: keyAction.label,
            icon: keyAction.fix === "set-up-access" ? <Sparkles /> : <KeyRound />,
            onClick: keyAction.onAction,
          },
    },
  ];
  const current = steps.findIndex((step) => !step.done);
  const finished = current === -1;
  const doneCount = steps.filter((step) => step.done).length;
  const heading = finished
    ? "You’re all set"
    : doneCount === 0
      ? "Set up Rolla in three steps"
      : doneCount === 1
        ? "Two steps to go"
        : "One step to go";
  return (
    <section className="setup" aria-labelledby="setup-title">
      <p className="eyebrow">GET STARTED</p>
      <h2 id="setup-title">
        {heading}
      </h2>
      <p className="setup-intro">
        {finished ? "Now" : "Then"} ask anything about your instructionals.
        Every answer links to the exact moments in your videos.
      </p>
      <div className="setup-progress">
        <div
          className="setup-progress-track"
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-valuetext={`${doneCount} of ${steps.length} steps done`}
        >
          {/* Filled from the left, whichever steps were done first: it counts them. */}
          {steps.map((_, index) => (
            <span key={index} className={index < doneCount ? "filled" : undefined} />
          ))}
        </div>
        <span className="setup-progress-count" aria-hidden="true">
          <strong>{doneCount}</strong> of {steps.length} done
        </span>
      </div>
      <ol className="setup-steps">
        {steps.map((step, index) => (
          <li
            key={index}
            aria-current={index === current ? "step" : undefined}
            className={
              step.done ? "done" : index === current ? "current" : undefined
            }
          >
            <span className="setup-marker" aria-hidden="true">
              {step.done ? <Check size={16} strokeWidth={3} /> : index + 1}
            </span>
            <div className="setup-body">
              <h3>
                {step.title}
                {step.done && <span className="visually-hidden"> (done)</span>}
              </h3>
              <p>{step.detail}</p>
              {step.error && (
                <p className="setup-error" role="alert">
                  {step.error}
                </p>
              )}
              {step.progress}
            </div>
            {(step.action || step.secondary) && (
              <div className="setup-actions">
                {step.action && (
                  <button
                    type="button"
                    className={index === current ? "new" : "setup-secondary"}
                    onClick={step.action.onClick}
                  >
                    {step.action.icon} {step.action.label}
                  </button>
                )}
                {step.secondary}
              </div>
            )}
          </li>
        ))}
      </ol>
      {finished ? (
        <button type="button" className="new setup-finish" onClick={onFinish}>
          <MessageSquare /> Ask your first question
        </button>
      ) : (
        <button type="button" className="setup-skip" onClick={onSkip}>
          Skip for now
        </button>
      )}
    </section>
  );
}

// Adds the generated sample instructional (two short lessons) for people without videos to hand.
export function SampleButton({
  pending,
  onClick,
}: {
  pending: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      className="setup-secondary"
      onClick={onClick}
      disabled={pending}
      title="Two short closed guard lessons with test-pattern pictures and real narration. Ask about what is said, not what is shown."
    >
      {pending ? <LoaderCircle className="spin" /> : <PlayCircle />}{" "}
      {pending ? "Creating sample…" : "Try with a sample"}
    </button>
  );
}
