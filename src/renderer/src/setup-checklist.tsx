import { useState, type ReactElement, type ReactNode } from "react";
import {
  Check,
  KeyRound,
  Sparkles,
  MessageSquare,
  Smartphone,
  Upload,
} from "lucide-react";
import { type ApiKeyFix } from "../../shared/api-key";
import { phonesServed, type PhoneApps } from "../../shared/phone-apps";
import { currentSetupStep } from "../../shared/setup-steps";
import { PhoneShot, QrCode, StoreButtons } from "./phone-app";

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
  /** The step for the phone app; null leaves it out, while the app is in no store. */
  phone: PhoneSetup | null;
};

export type PhoneSetup = {
  /** The page that sends a phone to its store. */
  page: string;
  apps: PhoneApps;
  /** The name of a phone that is paired. */
  paired: string | null;
  /** "Not now" was chosen. */
  putOff: boolean;
};

export function SetupChecklist({
  setup,
  onAddInstructional,
  onShowLibrary,
  keyAction,
  onManageAccess,
  onPairPhone,
  onPutOffPhone,
  onFinish,
  onSkip,
}: {
  setup: SetupState;
  onAddInstructional: () => void;
  onShowLibrary: () => void;
  keyAction: { label: string; fix: ApiKeyFix; onAction: () => void };
  /** Opens the AI access dialog. */
  onManageAccess: () => void;
  onPairPhone: () => void;
  onPutOffPhone: (putOff: boolean) => void;
  onFinish: () => void;
  onSkip: () => void;
}): ReactElement {
  // The phone step was opened with its own button, ahead of its turn.
  const [phoneOpen, setPhoneOpen] = useState(false);
  const { phone } = setup;
  const videosLabel = (count: number) =>
    `${count.toLocaleString("en-US")} ${count === 1 ? "video" : "videos"}`;
  const readyLabel =
    setup.ready === setup.total
      ? `${videosLabel(setup.ready)} ready`
      : `${setup.ready.toLocaleString("en-US")} of ${videosLabel(setup.total)} ready`;
  // A daily limit kept free credit back; it comes by itself (see creditWait).
  const creditOnItsWay = keyAction.fix === "wait-for-credit" && setup.keyProblem !== null;
  const steps: Array<{
    id?: "phone";
    done: boolean;
    /** It goes on by itself, so another step can be the one to do. */
    running?: boolean;
    /** "Not now" was chosen: still undone, but not in the way. */
    putOff?: boolean;
    title: string;
    detail: string;
    progress?: ReactNode;
    error?: string;
    action?: { label: string; icon?: ReactNode; onClick: () => void };
    /** Shown while this is the step to do, with a second, quieter button. */
    more?: ReactNode;
    dismiss?: { label: string; onClick: () => void };
    /** The button while this is not the step to do, when it differs. */
    asideAction?: { label: string; onClick: () => void };
  }> = [
    {
      done: setup.total > 0,
      title: "Add an instructional",
      detail:
        setup.total > 0
          ? `${videosLabel(setup.total)} added`
          : "Choose a folder of videos you own, which Rolla reads where they are, or add a playlist or video from YouTube. Nothing is uploaded.",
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
      running: setup.processing > 0,
      title: "Let Rolla transcribe it",
      detail: !setup.total
        ? "Rolla makes a timestamped transcript on this computer, from the video’s subtitles or by listening to it. This is free and nothing is uploaded."
        : setup.ready
          ? readyLabel
          : setup.processing
            ? `${readyLabel}. This runs by itself and can take a few minutes per video, so ${setup.hasKey && (!phone || phone.paired || phone.putOff) ? "you can leave it running" : "carry on below"}.`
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
    ...(phone
      ? [
          {
            id: "phone" as const,
            done: phone.paired !== null,
            putOff: phone.putOff,
            title: "Get Rolla on your phone",
            detail: phone.paired !== null
              ? `${phone.paired} is paired`
              : phone.putOff
                ? "Whenever you like. It is also under Phone at the top."
                : "Watch your instructionals at the gym or on the sofa. They play straight from this computer, and nothing is uploaded.",
            more: (
              <div className="setup-phone-app">
                <QrCode text={phone.page} label="QR code that gets the Rolla app on your phone" />
                <div>
                  <p>Scan with your phone’s camera to get the app, for {phonesServed(phone.apps)}.</p>
                  <StoreButtons apps={phone.apps} compact />
                </div>
              </div>
            ),
            action: phone.paired !== null ? undefined : { label: "Pair your phone", icon: <Smartphone />, onClick: onPairPhone },
            asideAction: { label: "Set up", onClick: () => { setPhoneOpen(true); onPutOffPhone(false); } },
            dismiss: { label: "Not now", onClick: () => { setPhoneOpen(false); onPutOffPhone(true); } },
          },
        ]
      : []),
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
  const opened = phoneOpen ? steps.findIndex((step) => step.id === "phone" && !step.done) : -1;
  const current = opened >= 0 ? opened : currentSetupStep(steps);
  const finished = current === -1;
  const doneCount = steps.filter((step) => step.done).length;
  const heading = finished
    ? "You’re all set"
    : doneCount === 0
      ? `Set up Rolla in ${steps.length === 4 ? "four" : "three"} steps`
      : ["One step to go", "Two steps to go", "Three steps to go"][steps.length - doneCount - 1];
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
              {index === current && step.more}
            </div>
            {step.action && (
              <div className="setup-actions">
                {index !== current && step.asideAction ? (
                  <button type="button" className="setup-secondary" onClick={step.asideAction.onClick}>
                    {step.asideAction.label}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={index === current ? "new" : "setup-secondary"}
                    onClick={step.action.onClick}
                  >
                    {step.action.icon} {step.action.label}
                  </button>
                )}
                {index === current && step.dismiss && (
                  <button type="button" className="setup-secondary" onClick={step.dismiss.onClick}>
                    {step.dismiss.label}
                  </button>
                )}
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
      {steps[current]?.id === "phone" && <PhoneShot screen="player" className="setup-phone-shot" />}
    </section>
  );
}
