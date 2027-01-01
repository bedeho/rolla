// Components for loading, failure and change: skeleton placeholders, error notices with a
// retry, the toast stack, and a boundary that keeps one broken view from blanking the window.
// Helpers and hooks are in feedback.ts; styles in feedback.css.
import { Component, useSyncExternalStore, type CSSProperties, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, RefreshCw, Smartphone, X } from "lucide-react";
import { captureException } from "@sentry/electron/renderer";
import { currentToasts, dismissToast, errorText, scheduleDismiss, subscribeToasts, toastTimers } from "./feedback";

/* ---------- Skeletons ---------- */

type SkeletonProps = {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  circle?: boolean;
  className?: string;
  style?: CSSProperties;
};

/** A gray placeholder block with a soft shimmer, shown where content is still on its way. */
export function Skeleton({ width, height = 14, radius, circle, className, style }: SkeletonProps): ReactElement {
  return (
    <span
      aria-hidden="true"
      className={`skeleton${circle ? " skeleton-circle" : ""}${className ? ` ${className}` : ""}`}
      style={{ width, height, borderRadius: circle ? "50%" : radius, ...style }}
    />
  );
}

/** A few lines of placeholder text; the last one is shorter, like the end of a paragraph. */
export function SkeletonText({ lines = 3, lineHeight = 12, gap = 8, lastWidth = "62%" }: {
  lines?: number;
  lineHeight?: number;
  gap?: number;
  lastWidth?: string;
}): ReactElement {
  return (
    <span className="skeleton-text" style={{ gap }} aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} height={lineHeight} width={index === lines - 1 && lines > 1 ? lastWidth : "100%"} />
      ))}
    </span>
  );
}

/**
 * Wraps placeholders so assistive technology hears what is loading, once. Fades in after a short
 * delay, so a lookup that answers at once never flashes gray boxes.
 */
export function LoadingRegion({ label, children, className, delay = 120 }: {
  label: string;
  children: ReactNode;
  className?: string;
  delay?: number;
}): ReactElement {
  return (
    <div
      className={`loading-region${className ? ` ${className}` : ""}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
      style={{ animationDelay: `${delay}ms` }}
    >
      <span className="visually-hidden">{label}</span>
      {children}
    </div>
  );
}

/* ---------- Errors ---------- */

/** Something failed: what, why, and a way to try again when there is one. */
export function ErrorNotice({ title, error, onRetry, retrying = false, compact = false, className, children }: {
  title: string;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  className?: string;
  children?: ReactNode;
}): ReactElement {
  const detail = error === undefined || error === null || error === "" ? "" : errorText(error);
  return (
    <div className={`error-notice${compact ? " compact" : ""}${className ? ` ${className}` : ""}`} role="alert">
      <AlertTriangle className="error-notice-icon" size={compact ? 16 : 20} aria-hidden="true" />
      <div className="error-notice-body">
        <strong>{title}</strong>
        {detail && <span className="error-notice-detail">{detail}</span>}
        {children}
      </div>
      {onRetry && (
        <button type="button" className="error-notice-retry" onClick={onRetry} disabled={retrying}>
          <RefreshCw size={14} className={retrying ? "spin" : undefined} aria-hidden="true" />
          {retrying ? "Trying…" : "Try again"}
        </button>
      )}
    </div>
  );
}

/**
 * Why a dialog couldn't do what was asked: a line of text by the field or button it is about. Work
 * in the background shows its problems in the Processing drawer, and anything else in a toast.
 */
export function FormError({ children, id }: { children: ReactNode; id?: string }): ReactElement {
  return <p className="form-error" id={id} role="alert">{children}</p>;
}

export function Toaster(): ReactElement {
  const items = useSyncExternalStore(subscribeToasts, currentToasts);
  return (
    <div className="toaster" aria-live="polite" aria-relevant="additions">
      {items.map((toast) => {
        const Icon = toast.tone === "error" ? AlertTriangle : toast.tone === "success" ? CheckCircle2 : toast.tone === "progress" ? LoaderCircle : toast.tone === "phone" ? Smartphone : Info;
        return (
          <div
            key={toast.id}
            className={`toast ${toast.tone}${toast.leaving ? " leaving" : ""}`}
            role={toast.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => window.clearTimeout(toastTimers.get(toast.id))}
            onMouseLeave={() => scheduleDismiss(toast)}
          >
            <Icon size={17} className={`toast-icon${toast.tone === "progress" ? " spin" : ""}`} aria-hidden="true" />
            <div className="toast-body">
              <strong>
                {toast.title}
                {toast.count > 1 && <span className="toast-count">×{toast.count}</span>}
              </strong>
              {toast.detail && <span>{toast.detail}</span>}
              {toast.actions && (
                <div className="toast-actions">
                  {toast.actions.map((action) => (
                    <button
                      key={action.label}
                      type="button"
                      className="toast-action"
                      onClick={() => {
                        action.onAction();
                        dismissToast(toast.id);
                      }}
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => { toast.onClose?.(); dismissToast(toast.id); }}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ---------- Error boundary ---------- */

type BoundaryProps = { children: ReactNode; label: string; resetKey?: unknown; fullScreen?: boolean; /** Hide the failure while its part is not in front, like a background tab. */ hidden?: boolean };
type BoundaryState = { error: Error | null };

/** Keeps one failing part of the window from taking the rest with it. */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };
  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`${this.props.label} crashed`, error, info.componentStack);
    // The boundary catches the error, so crash reports would never see it otherwise.
    captureException(error, { contexts: { react: { componentStack: info.componentStack ?? "" } }, tags: { boundary: this.props.label } });
  }
  componentDidUpdate(previous: BoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className={`crash-panel${this.props.fullScreen ? " full" : ""}`} hidden={this.props.hidden}>
        <ErrorNotice
          title={`${this.props.label} ran into a problem`}
          error={this.state.error}
          onRetry={() => this.setState({ error: null })}
        >
          <button type="button" className="crash-reload" onClick={() => window.location.reload()}>
            Reload the window
          </button>
        </ErrorNotice>
      </div>
    );
  }
}

