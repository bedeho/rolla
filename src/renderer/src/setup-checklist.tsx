import { useState, type ReactElement, type ReactNode } from "react";
import { Check, MessageSquare, Smartphone, Upload } from "lucide-react";
import { previewUrl, stillUrl } from "../../shared/media-url";
import { phonesServed, type PhoneApps } from "../../shared/phone-apps";
import type { PayAction, PayRow, PayStep } from "../../shared/setup-pay";
import { currentSetupStep } from "../../shared/setup-steps";
import { ROUGH_STEP_MS } from "../../shared/timeline-preview";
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

const PAY_LABELS: Record<PayAction, string> = {
  "try-again": "Try again",
  "add-credit": "Add credit",
  "sign-up": "Sign up",
  "add-key": "Add key",
  "replace-key": "Replace key",
};

/** The two ways to pay for answers, each with where it stands and the button that moves it on. */
function PayChoices({ pay, trying, onAction }: {
  pay: Extract<PayStep, { state: "choose" }>;
  /** What "Try again" started is still running. */
  trying: boolean;
  onAction: (action: PayAction) => void;
}): ReactElement {
  const row = ({ name, state, action }: PayRow, main: boolean) => {
    const busy = action === "try-again" && trying;
    return (
      <li key={name}>
        <div>
          <h4>{name}</h4>
          <p role="status">{state}</p>
        </div>
        {action && (
          <button type="button" className={main ? "new" : "setup-secondary"} disabled={busy} aria-busy={busy || undefined} onClick={() => onAction(action)}>
            {busy ? "Trying…" : PAY_LABELS[action]}
          </button>
        )}
      </li>
    );
  };
  return (
    <ul className="setup-pay">
      {pay.credit && row(pay.credit, pay.main === "credit")}
      {row(pay.key, pay.main === "key")}
    </ul>
  );
}

const ACCOUNT_STEP = "Create your Rolla account";

/** A question to start with, about one of the person's own instructionals. */
export type SetupQuestion = { text: string; video: { id: string; durationMs: number } | null };

/** The frames taken when a video was added cover this much of it (see timeline-preview.ts). */
const ROUGH_SPAN_MS = 30 * 60_000;
const STILL_SHARES = [0.25, 0.5, 0.75];

/** The first question, under three stills from the video it is about. */
function FirstQuestion({ question: { text, video } }: { question: SetupQuestion }): ReactElement {
  // From the video itself; for one that isn't on this computer, from the frames taken when it was added.
  const [source, setSource] = useState<"video" | "added" | "none">("video");
  const still = (share: number) => {
    if (!video) return undefined;
    if (source === "video") return stillUrl(video.id, video.durationMs * share);
    const atMs = Math.min(video.durationMs, ROUGH_SPAN_MS) * share;
    return previewUrl(video.id, { atMs: Math.floor(atMs / ROUGH_STEP_MS) * ROUGH_STEP_MS });
  };
  return (
    <div className="setup-question">
      {video && source !== "none" && (
        <div className="setup-stills" aria-hidden="true">
          {STILL_SHARES.map((share) => (
            <img key={`${source} ${share}`} src={still(share)} alt="" onError={() => setSource(source === "video" ? "added" : "none")} />
          ))}
        </div>
      )}
      <p>{text}</p>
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
  /** Why answers cannot be paid for; null when they can, or when only a key is missing. */
  keyProblem: string | null;
  /** What pays for answers, or what there is to choose from. */
  pay: PayStep;
  /** The last step: a question was asked, or the step was skipped. */
  firstQuestion: "asked" | "skipped" | null;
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
  question,
  trying,
  onAddInstructional,
  onShowLibrary,
  onPayAction,
  onManageAccess,
  onPairPhone,
  onPutOffPhone,
  onAsk,
  onFinish,
  onSkip,
}: {
  setup: SetupState;
  /** The question the last step offers to ask. */
  question: SetupQuestion;
  /** The credit or the key is being checked again. */
  trying: boolean;
  onAddInstructional: () => void;
  onShowLibrary: () => void;
  onPayAction: (action: PayAction) => void;
  /** Opens the AI access dialog. */
  onManageAccess: () => void;
  onPairPhone: () => void;
  onPutOffPhone: (putOff: boolean) => void;
  onAsk: (question: string) => void;
  /** Opens Conversations, to ask something else. */
  onFinish: () => void;
  /** lastStep: only the question was left, so setup is over. */
  onSkip: (lastStep: boolean) => void;
}): ReactElement {
  // The phone step was opened with its own button, ahead of its turn.
  const [phoneOpen, setPhoneOpen] = useState(false);
  const { phone, pay } = setup;
  const videosLabel = (count: number) =>
    `${count.toLocaleString("en-US")} ${count === 1 ? "video" : "videos"}`;
  const readyLabel =
    setup.ready === setup.total
      ? `${videosLabel(setup.ready)} ready`
      : `${setup.ready.toLocaleString("en-US")} of ${videosLabel(setup.total)} ready`;
  const steps: Array<{
    id?: "phone" | "question";
    done: boolean;
    /** It goes on by itself, so another step can be the one to do. */
    running?: boolean;
    /** "Not now" was chosen: still undone, but not in the way. */
    putOff?: boolean;
    /** The steps above it come first. */
    locked?: boolean;
    title: string;
    detail?: string;
    progress?: ReactNode;
    /** The step's number is a spinner: Rolla is on it. */
    spinning?: boolean;
    /** quiet: not the thing to do, even while this is the step to do. */
    action?: { label: string; icon?: ReactNode; quiet?: boolean; onClick: () => void };
    /** Shown while this is the step to do, with a second, quieter button. */
    more?: ReactNode;
    dismiss?: { label: string; onClick: () => void };
    /** The button while this is not the step to do, when it differs; null for none. */
    asideAction?: { label: string; onClick: () => void } | null;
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
    pay.state === "sign-up"
      ? {
          done: false,
          title: ACCOUNT_STEP,
          detail: phone ? "It gives you free credit and Rolla on your phone. No password." : "It gives you free credit to ask with. No password.",
          action: { label: "Sign up", onClick: () => onPayAction("sign-up") },
          dismiss: { label: "Use my own OpenAI key", onClick: onManageAccess },
        }
      : pay.state === "getting"
      ? {
          done: false,
          running: true,
          spinning: true,
          title: "Getting your free credit",
          detail: pay.waiting ? "Waiting for a connection" : undefined,
          action: { label: "Use my own key", quiet: true, onClick: onManageAccess },
          asideAction: null,
        }
      : pay.state === "paid"
        ? {
            done: true,
            title: pay.by === "credit" ? ACCOUNT_STEP : "Add your OpenAI key",
            detail: pay.detail,
            action: { label: "Manage", onClick: onManageAccess },
          }
        : {
            done: false,
            title: pay.credit ? "Choose how to pay for answers" : pay.key.action === "add-key" ? "Add your OpenAI key" : "Fix your OpenAI key",
            more: <PayChoices pay={pay} trying={trying} onAction={onPayAction} />,
            asideAction: { label: "Set up", onClick: onManageAccess },
          },
    ...(phone
      ? [
          {
            id: "phone" as const,
            done: phone.paired !== null,
            putOff: phone.putOff,
            // Connecting one needs the account that is offered just above.
            locked: pay.state === "sign-up",
            title: "Get Rolla on your phone",
            detail: phone.paired !== null
              ? `${phone.paired} is paired`
              : phone.putOff
                ? "Whenever you like. It is also under Phone at the top."
                : "Watch at the gym or on the sofa. Nothing is uploaded.",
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
            asideAction: pay.state === "sign-up" ? null : { label: "Set up", onClick: () => { setPhoneOpen(true); onPutOffPhone(false); } },
            dismiss: { label: "Not now", onClick: () => { setPhoneOpen(false); onPutOffPhone(true); } },
          },
        ]
      : []),
    {
      id: "question",
      done: setup.firstQuestion === "asked",
      putOff: setup.firstQuestion === "skipped",
      locked: !setup.ready || pay.state !== "paid",
      title: "Ask your first question",
      more: <FirstQuestion key={question.video?.id} question={question} />,
      action: { label: "Ask", onClick: () => onAsk(question.text) },
      dismiss: { label: "Ask something else", onClick: onFinish },
      asideAction: null,
    },
  ];
  const opened = phoneOpen ? steps.findIndex((step) => step.id === "phone" && !step.done) : -1;
  const current = opened >= 0 ? opened : currentSetupStep(steps);
  const finished = current === -1;
  const doneCount = steps.filter((step) => step.done).length;
  const heading = finished
    ? "You’re all set"
    : doneCount === 0
      ? `Set up Rolla in ${steps.length === 5 ? "five" : "four"} steps`
      : ["One step to go", "Two steps to go", "Three steps to go", "Four steps to go"][steps.length - doneCount - 1];
  const currentId = steps[current]?.id;
  const skip = (
    <button type="button" className="setup-skip" onClick={() => onSkip(currentId === "question")}>
      Skip for now
    </button>
  );
  return (
    <section className="setup" aria-labelledby="setup-title">
      <p className="eyebrow">GET STARTED</p>
      <h2 id="setup-title">
        {heading}
      </h2>
      <p className="setup-intro">
        Ask anything about your instructionals. Every answer links to the exact
        moments in your videos.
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
            <span className={step.spinning ? "setup-marker spinning" : "setup-marker"} aria-hidden="true">
              {step.done ? <Check size={16} strokeWidth={3} /> : step.spinning ? null : index + 1}
            </span>
            <div className="setup-body">
              <h3>
                {step.title}
                {step.done && <span className="visually-hidden"> (done)</span>}
              </h3>
              {step.detail && <p role={step.spinning ? "status" : undefined}>{step.detail}</p>}
              {step.progress}
              {index === current && step.more}
            </div>
            {index === current ? (
              <div className="setup-actions">
                {step.action && (
                  <button
                    type="button"
                    className={step.action.quiet ? "setup-secondary" : "new"}
                    onClick={step.action.onClick}
                  >
                    {step.action.icon} {step.action.label}
                  </button>
                )}
                {step.dismiss && (
                  <button type="button" className="setup-secondary" onClick={step.dismiss.onClick}>
                    {step.dismiss.label}
                  </button>
                )}
                {/* The phone step has a "Not now" of its own, so skipping the rest stands apart from it. */}
                {step.id !== "phone" && skip}
              </div>
            ) : (
              step.asideAction !== null && (step.asideAction ?? step.action) && (
                <div className="setup-actions">
                  <button type="button" className="setup-secondary" onClick={(step.asideAction ?? step.action)!.onClick}>
                    {(step.asideAction ?? step.action)!.label}
                  </button>
                </div>
              )
            )}
          </li>
        ))}
      </ol>
      {currentId === "phone" && skip}
      {finished && (
        <button type="button" className="new setup-finish" onClick={onFinish}>
          <MessageSquare /> Ask a question
        </button>
      )}
      {currentId === "phone" && <PhoneShot screen="player" className="setup-phone-shot" />}
    </section>
  );
}
