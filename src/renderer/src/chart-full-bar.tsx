// The bar over a chart that has all of Rolla's window: its name, what can be done with it, and the way back.
// It takes the place of the top bar, so it moves the window and keeps clear of the window's own buttons.
import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { X } from "lucide-react";
import "./chart-full.css";

export function ChartFullBar({ title, children, onClose }: { title: string; /** Buttons. */ children: ReactNode; onClose: () => void }): ReactElement {
  const bar = useRef<HTMLDivElement>(null);
  // Keys belong to the chart while it covers the window, and to what was in use before it after that.
  useEffect(() => {
    const before = document.activeElement;
    bar.current?.closest<HTMLElement>("[role='dialog']")?.focus({ preventScroll: true });
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  return (
    <div className="chart-full-bar" ref={bar}>
      <strong title={title}>{title}</strong>
      <div className="diagram-modal-actions">
        {children}
        <button type="button" className="chart-full-close" onClick={onClose} title="Close the chart (Esc)"><X /> Close</button>
      </div>
    </div>
  );
}
