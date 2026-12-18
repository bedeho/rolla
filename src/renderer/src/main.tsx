// Entry point: load the stylesheets in a fixed order, then mount the app.
// The UI lives in app.tsx and the modules it imports, so editing it keeps
// React state through Fast Refresh instead of reloading the window.
import { createRoot } from "react-dom/client";
import "./watch-view.css";
import "./labels.css";
import "./library-browse.css";
import "./fanatics-panel.css";
import "./entity-cards.css";
import "./styles.css";
import "./ai-access.css";
import "./rolla-account.css";
import "./community.css";
import { App } from "./app";

createRoot(document.getElementById("root")!).render(<App />);
