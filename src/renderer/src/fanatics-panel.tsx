import { useCallback, useEffect, useState, type ReactElement } from "react";
import { AlertTriangle, Bug, CircleCheck, Download, Film, Link2, LoaderCircle, LogOut, RefreshCw, X } from "lucide-react";
import type { FanaticsDownload, FanaticsFailure, FanaticsImportStart, FanaticsLibrary, FanaticsMatch, FanaticsProduct, FanaticsResult } from "../../shared/bjjfanatics";
import { errorText, notifyError, type PresenceState } from "./feedback";
import { LoadingRegion, Skeleton } from "./feedback-ui";
import "./fanatics-panel.css";

type Phase = "loading" | "ready" | "signed-out" | "failed";
interface Confirm { product: FanaticsProduct; matches: FanaticsMatch[]; volumes: number; durationMs: number }

const minutes = (ms: number) => (ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min` : `${Math.round(ms / 60_000)} min`);
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// Problems with our integration (not the user's connection or account) are worth a bug report.
const reportable = (failure: FanaticsFailure) => Boolean(failure.report) && ["integration", "unsupported", "download"].includes(failure.kind);
// The main process answers with a failure value; a call that throws instead (the app's own
// side broke) is shown the same way, without a bug report, since there's no diagnosis to send.
const thrown = (error: unknown): FanaticsFailure => ({ kind: "integration", message: errorText(error), report: "" });

/** A problem, what it means for the user, and what they can do about it. */
function Problem({ failure, onRetry, compact = false }: { failure: FanaticsFailure; onRetry?: () => void; compact?: boolean }): ReactElement {
  const [sent, setSent] = useState(false);
  const [opening, setOpening] = useState(false);
  const report = async () => {
    setOpening(true);
    try {
      await window.rolla.fanatics.reportBug(failure.report);
      setSent(true);
    } catch (error) {
      notifyError("Couldn’t open the bug report", error);
    } finally {
      setOpening(false);
    }
  };
  return (
    <div className={`fanatics-problem${compact ? " compact" : ""}`} role="alert">
      <AlertTriangle size={compact ? 15 : 18} />
      <p>{failure.message}</p>
      <div className="fanatics-problem-actions">
        {onRetry && <button type="button" onClick={onRetry}><RefreshCw size={14} /> Try again</button>}
        {reportable(failure) && (
          <button type="button" onClick={() => void report()} disabled={opening} title="Opens a pre-filled bug report on GitHub. It includes no account details.">
            {opening ? <LoaderCircle className="spin" size={14} /> : <Bug size={14} />} {sent ? "Bug report opened" : "Send bug report"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Adds instructionals bought on BJJ Fanatics: sign in, pick one from the account's library
 * (or paste its product link), and Rolla downloads and imports it with its chapters.
 * Before downloading, Rolla checks the library for a copy under a similar name.
 */
export function FanaticsPanel({ onClose, onLibraryChanged, presence }: {
  onClose: () => void;
  onLibraryChanged: () => void;
  /** From usePresence in the page that opens it, so it can animate out. */
  presence?: PresenceState;
}): ReactElement {
  const [phase, setPhase] = useState<Phase>("loading");
  const [library, setLibrary] = useState<FanaticsLibrary | null>(null);
  const [failure, setFailure] = useState<FanaticsFailure | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [link, setLink] = useState("");
  const [linkFailure, setLinkFailure] = useState<FanaticsFailure | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowFailures, setRowFailures] = useState<Record<string, FanaticsFailure>>({});

  const load = useCallback(async (sync: boolean) => {
    setRefreshing(true);
    let result: FanaticsResult<FanaticsLibrary>;
    try {
      result = await window.rolla.fanatics.library(sync);
    } catch (error) {
      result = { ok: false, error: thrown(error) };
    } finally {
      setRefreshing(false);
    }
    if (result.ok) {
      setLibrary(result.value);
      setFailure(null);
      setPhase("ready");
    } else if (result.error.kind === "signed-out") {
      setPhase("signed-out");
    } else {
      setFailure(result.error);
      // Keep showing the last list if there is one; the problem shows above it.
      setPhase((current) => (current === "ready" ? "ready" : "failed"));
    }
  }, []);
  useEffect(() => { void load(false); }, [load]);

  // Download progress, and a fresh list once something lands in the library.
  useEffect(() => window.rolla.fanatics.onDownload((download: FanaticsDownload) => {
    setLibrary((current) => current && { ...current, products: current.products.map((product) => (product.id === download.productId ? { ...product, download } : product)) });
    if (download.status === "completed") { onLibraryChanged(); void load(false); }
  }), [load, onLibraryChanged]);

  const signIn = async () => {
    setSigningIn(true);
    let result: FanaticsResult<{ signedIn: true }>;
    try {
      result = await window.rolla.fanatics.signIn();
    } catch (error) {
      result = { ok: false, error: thrown(error) };
    } finally {
      setSigningIn(false);
    }
    if (result.ok) { setPhase("loading"); await load(true); }
    else if (result.error.kind !== "signed-out") { setFailure(result.error); setPhase("failed"); }
  };
  const signOut = async () => {
    setSigningOut(true);
    try {
      await window.rolla.fanatics.signOut();
    } catch (error) {
      notifyError("Couldn’t sign out of BJJ Fanatics", error);
      return;
    } finally {
      setSigningOut(false);
    }
    setLibrary(null);
    setPhase("signed-out");
  };

  const handle = <T,>(productId: string, result: FanaticsResult<T>): T | null => {
    if (result.ok) { setRowFailures((current) => { const next = { ...current }; delete next[productId]; return next; }); return result.value; }
    if (result.error.kind === "signed-out") setPhase("signed-out");
    else setRowFailures((current) => ({ ...current, [productId]: result.error }));
    return null;
  };
  const add = async (product: FanaticsProduct, force = false) => {
    setBusy(product.id);
    let start: FanaticsImportStart | null;
    try {
      start = handle(product.id, await window.rolla.fanatics.startImport(product.id, force));
    } catch (error) {
      start = handle(product.id, { ok: false, error: thrown(error) });
    } finally {
      setBusy(null);
    }
    if (!start) return;
    if (start.state === "confirm") setConfirm({ product, matches: start.matches, volumes: start.volumes, durationMs: start.durationMs });
    else if (start.state === "already-linked") void load(false);
    else setLibrary((current) => current && { ...current, products: current.products.map((item) => (item.id === product.id ? { ...item, download: start.download } : item)) });
  };
  const linkTo = async (product: FanaticsProduct, match: FanaticsMatch) => {
    setConfirm(null);
    setBusy(product.id);
    let linked: FanaticsMatch | null;
    try {
      linked = handle(product.id, await window.rolla.fanatics.link(product.id, match.instructionalId));
    } catch (error) {
      linked = handle(product.id, { ok: false, error: thrown(error) });
    } finally {
      setBusy(null);
    }
    if (linked) void load(false);
  };
  const cancel = async (productId: string) => {
    try {
      await window.rolla.fanatics.cancel(productId);
    } catch (error) {
      notifyError("Couldn’t stop the download", error);
    }
  };
  const openLink = async () => {
    if (!link.trim()) return;
    setLinkFailure(null);
    setBusy("link");
    let result: FanaticsResult<{ productId: string }>;
    try {
      result = await window.rolla.fanatics.resolveLink(link);
    } catch (error) {
      result = { ok: false, error: thrown(error) };
    } finally {
      setBusy(null);
    }
    if (!result.ok) {
      if (result.error.kind === "signed-out") setPhase("signed-out");
      else setLinkFailure(result.error);
      return;
    }
    setLink("");
    setHighlight(result.value.productId);
    // The list may predate the purchase: the link was resolved against a fresh one.
    if (!library?.products.some((product) => product.id === result.value.productId)) await load(false);
    document.getElementById(`fanatics-${result.value.productId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const products = library?.products ?? [];
  return (
    <div className="modal-backdrop fanatics-backdrop" role="presentation" data-presence={presence} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal fanatics-modal" role="dialog" aria-label="Synchronize Your BJJ Fanatics Account">
        <header className="fanatics-header">
          <div>
            <h2>Synchronize Your BJJ Fanatics Account</h2>
            <p>Instructionals you bought on BJJ Fanatics, downloaded and added to your library with their chapters.</p>
          </div>
          <button type="button" className="fanatics-icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        {phase === "loading" && (
          <LoadingRegion label="Loading your BJJ Fanatics library…" className="fanatics-loading">
            <div className="fanatics-toolbar">
              <Skeleton className="fanatics-skeleton-field" height={40} radius={9} />
              <Skeleton width={104} height={40} radius={8} />
            </div>
            <ul className="fanatics-list">
              {[78, 64, 84, 58].map((width, index) => (
                <li key={index} className="fanatics-row fanatics-skeleton-row">
                  <Skeleton width={64} height={64} radius={6} />
                  <span className="fanatics-row-main">
                    <Skeleton width={`${width}%`} height={14} />
                    <Skeleton width="38%" height={11} />
                  </span>
                  <Skeleton width={72} height={34} radius={9} />
                </li>
              ))}
            </ul>
          </LoadingRegion>
        )}

        {phase === "signed-out" && (
          <div className="fanatics-center fanatics-signin fade-in">
            <p>Sign in with your BJJ Fanatics account. Rolla opens their sign-in page; your password goes only to BJJ Fanatics.</p>
            <button type="button" className="new" onClick={() => void signIn()} disabled={signingIn}>
              {signingIn ? <><LoaderCircle className="spin" /> Waiting for sign-in…</> : "Sign in to BJJ Fanatics"}
            </button>
          </div>
        )}

        {phase === "failed" && failure && (
          <div className="fanatics-center fade-in"><Problem failure={failure} onRetry={() => { setPhase("loading"); void load(true); }} /></div>
        )}

        {phase === "ready" && (
          <>
            <div className="fanatics-toolbar fade-in">
              <form className="fanatics-link" onSubmit={(event) => { event.preventDefault(); void openLink(); }}>
                <Link2 size={16} />
                <input value={link} onChange={(event) => { setLink(event.target.value); setLinkFailure(null); }} placeholder="Paste a BJJ Fanatics product link" aria-label="BJJ Fanatics product link" />
                <button type="submit" disabled={!link.trim() || busy === "link"} aria-busy={busy === "link"}>{busy === "link" ? <LoaderCircle className="spin" size={14} /> : "Find"}</button>
              </form>
              <button type="button" className="fanatics-refresh" onClick={() => void load(true)} disabled={refreshing} title="Check BJJ Fanatics for instructionals you bought recently">
                <RefreshCw size={15} className={refreshing ? "spin" : ""} /> {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            {linkFailure && <Problem failure={linkFailure} compact onRetry={linkFailure.kind === "not-owned" ? () => void load(true) : undefined} />}
            {failure && <Problem failure={failure} compact onRetry={() => void load(true)} />}

            {confirm ? (
              <div className="fanatics-confirm rise-in">
                <h3>You may already have this instructional</h3>
                <p><strong>{confirm.product.title}</strong> has {confirm.volumes} {confirm.volumes === 1 ? "volume" : "volumes"}{confirm.durationMs ? `, ${minutes(confirm.durationMs)} in all` : ""}. These are in your library already:</p>
                <ul>
                  {confirm.matches.slice(0, 4).map((match) => (
                    <li key={match.instructionalId}>
                      <span><strong>{match.title}</strong><small>{match.reason}</small></span>
                      <button type="button" onClick={() => void linkTo(confirm.product, match)}>It’s this one</button>
                    </li>
                  ))}
                </ul>
                <p className="fanatics-hint">“It’s this one” remembers the match without downloading, so Rolla won’t ask again.</p>
                <div className="fanatics-confirm-actions">
                  <button type="button" onClick={() => setConfirm(null)}>Cancel</button>
                  <button type="button" className="new" onClick={() => { const product = confirm.product; setConfirm(null); void add(product, true); }}><Download size={15} /> Download anyway</button>
                </div>
              </div>
            ) : (
              <ul className={`fanatics-list stagger-in${refreshing ? " refreshing" : ""}`} aria-busy={refreshing}>
                {!products.length && <li className="fanatics-empty">No instructionals in this BJJ Fanatics account yet. Bought one just now? Press Refresh.</li>}
                {products.map((product) => (
                  <ProductRow key={product.id} product={product} highlighted={highlight === product.id} busy={busy === product.id} failure={rowFailures[product.id] ?? null} onAdd={() => void add(product)} onCancel={() => cancel(product.id)} />
                ))}
              </ul>
            )}

            <footer className="fanatics-footer">
              <span>{library ? `${products.length} ${products.length === 1 ? "instructional" : "instructionals"} · updated ${time(library.fetchedAt)}` : ""}</span>
              <button type="button" onClick={() => void signOut()} disabled={signingOut}>
                {signingOut ? <LoaderCircle className="spin" size={13} /> : <LogOut size={13} />} {signingOut ? "Signing out…" : "Sign out of BJJ Fanatics"}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

function ProductRow({ product, highlighted, busy, failure, onAdd, onCancel }: { product: FanaticsProduct; highlighted: boolean; busy: boolean; failure: FanaticsFailure | null; onAdd: () => void; onCancel: () => Promise<void> }): ReactElement {
  const download = product.download;
  const downloading = download?.status === "downloading";
  const linked = product.match?.kind === "linked" || download?.status === "completed";
  const problem = failure ?? (download?.status === "failed" ? download.error : null);
  // The cover comes from BJJ Fanatics: it shimmers until it arrives, and a broken one falls back to the film icon.
  const [image, setImage] = useState<"loading" | "loaded" | "failed">("loading");
  const [cancelling, setCancelling] = useState(false);
  const cancel = () => {
    setCancelling(true);
    void onCancel().finally(() => setCancelling(false));
  };
  return (
    <li id={`fanatics-${product.id}`} className={`fanatics-row${highlighted ? " highlighted" : ""}`}>
      {product.imageUrl && image !== "failed" ? (
        <img
          className={image === "loaded" ? "loaded" : "skeleton"}
          src={product.imageUrl}
          alt=""
          loading="lazy"
          onLoad={() => setImage("loaded")}
          onError={() => setImage("failed")}
        />
      ) : (
        <div className="fanatics-cover"><Film size={18} /></div>
      )}
      <div className="fanatics-row-main">
        <strong>{product.title}</strong>
        {linked ? (
          <small className="fanatics-in-library"><CircleCheck size={13} /> In your library{product.match && product.match.title !== product.title ? ` as “${product.match.title}”` : ""}</small>
        ) : product.match ? (
          <small className="fanatics-maybe">{product.match.kind === "likely" ? "Probably" : "Maybe"} in your library as “{product.match.title}”</small>
        ) : null}
        {downloading && (
          <div className="fanatics-progress">
            <div><span style={{ width: `${Math.round(download.progress * 100)}%` }} /></div>
            <small>{download.step} · {Math.round(download.progress * 100)}%</small>
          </div>
        )}
        {problem && !downloading && <Problem failure={problem} compact />}
      </div>
      <div className="fanatics-row-action">
        {downloading ? (
          <button type="button" onClick={cancel} disabled={cancelling}>{cancelling ? "Cancelling…" : "Cancel"}</button>
        ) : linked ? null : (
          <button type="button" className="new" onClick={onAdd} disabled={busy} aria-busy={busy}>
            {busy ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />} {problem ? "Retry" : "Add"}
          </button>
        )}
      </div>
    </li>
  );
}
