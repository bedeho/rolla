// Entry point: load the stylesheets in a fixed order, then mount the app.
// The UI lives in app.tsx and the modules it imports, so editing it keeps
// React state through Fast Refresh instead of reloading the window.
import { createRoot } from "react-dom/client";
import { init as initCrashReports } from "@sentry/electron/renderer";
import "./feedback.css";
import "./watch-view.css";
import "./labels.css";
import "./library-browse.css";
import "./fanatics-panel.css";
import "./youtube-panel.css";
import "./entity-cards.css";
import "./styles.css";
import "./answers.css";
import "./ai-access.css";
import "./rolla-account.css";
import "./community.css";
import "./quizzes.css";
import "./app-shell.css";
import "./patterns.css";
import { App } from "./app";
import { ErrorBoundary } from "./feedback-ui";
import { DisclaimerGate, LegalDialogHost } from "./legal";
import { QuestionHost } from "./question-host";
import { SharingGate } from "./sharing-question";

// Errors in the page go to the main process, which scrubs them and sends them on, when crash
// reports are on (src/main/crash-reports.ts).
if (window.rolla.community.crashReports.active) initCrashReports();

// A middle click over something that scrolls starts the browser's autoscroll on Windows and Linux.
window.addEventListener("mousedown", (event) => { if (event.button === 1) event.preventDefault(); });

// A crash anywhere in the UI shows what failed and a way back, not a blank window. The app opens only
// once the disclaimer is agreed to (legal.tsx). Questions, such as the answer to "Check for Updates…",
// can be shown before that and after a crash.
createRoot(document.getElementById("root")!).render(
  <>
    <ErrorBoundary label="Rolla" fullScreen>
      <DisclaimerGate>
        <SharingGate>
          <App />
          <LegalDialogHost />
        </SharingGate>
      </DisclaimerGate>
    </ErrorBoundary>
    <QuestionHost />
  </>,
);
