// Top-bar notices from the packaged app's updater. From source it doesn't run, so this renders nothing.
import { useEffect, useState, type ReactElement } from "react";
import { Download, LoaderCircle, RefreshCw } from "lucide-react";
import type { AppStatus } from "../../shared/types";
import "./app-status.css";

export function AppStatusPill(): ReactElement | null {
  const [status, setStatus] = useState<AppStatus | null>(null);
  useEffect(() => {
    void window.rolla.app.status().then(setStatus);
    return window.rolla.app.onStatus(setStatus);
  }, []);
  const update = status?.update;
  if (update?.state === "downloading")
    return (
      <span className="nav app-status downloading" title={`Rolla ${update.version} is downloading. You can keep using Rolla.`}>
        <LoaderCircle className="spin" /> Getting Rolla {update.version} <span className="app-status-percent">{update.percent ?? 0}%</span>
      </span>
    );
  if (update?.state === "installing")
    return (
      <span className="nav app-status" role="status">
        <LoaderCircle className="spin" /> Restarting…
      </span>
    );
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
  return null;
}
