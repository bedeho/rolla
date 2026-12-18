// Top-bar notices from the packaged app: the speech model downloading on first launch, and updates.
// From source neither runs, so this renders nothing.
import { useEffect, useState, type ReactElement } from "react";
import { AlertTriangle, Download, RefreshCw } from "lucide-react";
import type { AppStatus } from "../../shared/types";
import "./app-status.css";

const percent = (received: number, total: number) => (total ? Math.floor((received / total) * 100) : 0);

export function AppStatusPill(): ReactElement | null {
  const [status, setStatus] = useState<AppStatus | null>(null);
  useEffect(() => {
    void window.rolla.app.status().then(setStatus);
    return window.rolla.app.onStatus(setStatus);
  }, []);
  const model = status?.speechModel;
  const update = status?.update;
  if (update?.state === "ready")
    return (
      <button type="button" className="nav app-status ready" onClick={() => void window.rolla.app.installUpdate()} title={`Rolla ${update.version} has been downloaded. Restart to start using it.`}>
        <RefreshCw /> Restart to update
      </button>
    );
  if (update?.state === "available" && update.mode === "notify")
    return (
      <button type="button" className="nav app-status ready" onClick={() => void window.rolla.app.openUpdatePage()} title="Download the new version from GitHub">
        <Download /> Rolla {update.version} is out
      </button>
    );
  if (model?.state === "downloading")
    return (
      <span className="nav app-status" role="status" title="Rolla transcribes videos on this computer with a speech model it downloads once. Videos with subtitles do not need it.">
        <Download /> Speech model <span className="app-status-count">{percent(model.received, model.total)}%</span>
      </span>
    );
  if (model?.state === "failed")
    return (
      <button type="button" className="nav app-status failed" onClick={() => void window.rolla.app.retrySpeechModel()} title={`The speech model could not be downloaded: ${model.error ?? "unknown error"}. Rolla tries again by itself; click to try now.`}>
        <AlertTriangle /> Speech model download failed · Retry
      </button>
    );
  return null;
}
