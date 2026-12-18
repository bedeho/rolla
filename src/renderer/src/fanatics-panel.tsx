import { useCallback, useEffect, useState, type ReactElement } from "react";
import { AlertTriangle, Bug, CircleCheck, Download, Film, Link2, LoaderCircle, LogOut, RefreshCw, X } from "lucide-react";
import type { FanaticsDownload, FanaticsFailure, FanaticsLibrary, FanaticsMatch, FanaticsProduct, FanaticsResult } from "../../shared/bjjfanatics";
import "./fanatics-panel.css";

type Phase = "loading" | "ready" | "signed-out" | "failed";
interface Confirm { product: FanaticsProduct; matches: FanaticsMatch[]; volumes: number; durationMs: number }

const minutes = (ms: number) => (ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min` : `${Math.round(ms / 60_000)} min`);
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
// Problems with our integration (not the user's connection or account) are worth a bug report.
const reportable = (failure: FanaticsFailure) => Boolean(failure.report) && ["integration", "unsupported", "download"].includes(failure.kind);

/** A problem, what it means for the user, and what they can do about it. */
function Problem({ failure, onRetry, compact = false }: { failure: FanaticsFailure; onRetry?: () => void; compact?: boolean }): ReactElement {
  const [sent, setSent] = useState(false);
  return (
    <div className={`fanatics-problem${compact ? " compact" : ""}`} role="alert">
      <AlertTriangle size={compact ? 15 : 18} />
      <p>{failure.message}</p>
      <div className="fanatics-problem-actions">
        {onRetry && <button type="button" onClick={onRetry}><RefreshCw size={14} /> Try again</button>}
        {reportable(failure) && (
          <button type="button" onClick={() => void window.rolla.fanatics.reportBug(failure.report).then(() => setSent(true))} title="Opens a pre-filled bug report on GitHub. It includes no account details.">
            <Bug size={14} /> {sent ? "Bug report opened" : "Send bug report"}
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
export function FanaticsPanel({ onClose, onLibraryChanged }: { onClose: () => void; onLibraryChanged: () => void }): ReactElement {
  const [phase, setPhase] = useState<Phase>("loading");
  const [library, setLibrary] = useState<FanaticsLibrary | null>(null);
  const [failure, setFailure] = useState<FanaticsFailure | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [link, setLink] = useState("");
  const [linkFailure, setLinkFailure] = useState<FanaticsFailure | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowFailures, setRowFailures] = useState<Record<string, FanaticsFailure>>({});

  const load = useCallback(async (sync: boolean) => {
    setRefreshing(true);
    const result = await window.rolla.fanatics.library(sync);
    setRefreshing(false);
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
    const result = await window.rolla.fanatics.signIn();
    setSigningIn(false);
    if (result.ok) { setPhase("loading"); await load(true); }
    else if (result.error.kind !== "signed-out") { setFailure(result.error); setPhase("failed"); }
  };
  const signOut = async () => {
    await window.rolla.fanatics.signOut();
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
    const start = handle(product.id, await window.rolla.fanatics.startImport(product.id, force));
    setBusy(null);
    if (!start) return;
    if (start.state === "confirm") setConfirm({ product, matches: start.matches, volumes: start.volumes, durationMs: start.durationMs });
    else if (start.state === "already-linked") void load(false);
    else setLibrary((current) => current && { ...current, products: current.products.map((item) => (item.id === product.id ? { ...item, download: start.download } : item)) });
  };
  const linkTo = async (product: FanaticsProduct, match: FanaticsMatch) => {
    setConfirm(null);
    if (handle(product.id, await window.rolla.fanatics.link(product.id, match.instructionalId))) void load(false);
  };
  const openLink = async () => {
    if (!link.trim()) return;
    setLinkFailure(null);
    setBusy("link");
    const result = await window.rolla.fanatics.resolveLink(link);
    setBusy(null);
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
    <div className="modal-backdrop fanatics-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal fanatics-modal" role="dialog" aria-label="Synchronize Your BJJ Fanatics Account">
        <header className="fanatics-header">
          <div>
            <h2>Synchronize Your BJJ Fanatics Account</h2>
            <p>Instructionals you bought on BJJ Fanatics, downloaded and added to your library with their chapters.</p>
          </div>
          <button type="button" className="fanatics-icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </header>

        {phase === "loading" && <div className="fanatics-center"><LoaderCircle className="spin" /> Loading your BJJ Fanatics library…</div>}

        {phase === "signed-out" && (
          <div className="fanatics-center fanatics-signin">
            <p>Sign in with your BJJ Fanatics account. Rolla opens their sign-in page; your password goes only to BJJ Fanatics.</p>
            <button type="button" className="new" onClick={() => void signIn()} disabled={signingIn}>
              {signingIn ? <><LoaderCircle className="spin" /> Waiting for sign-in…</> : "Sign in to BJJ Fanatics"}
            </button>
          </div>
        )}

        {phase === "failed" && failure && (
          <div className="fanatics-center"><Problem failure={failure} onRetry={() => { setPhase("loading"); void load(true); }} /></div>
        )}

        {phase === "ready" && (
          <>
            <div className="fanatics-toolbar">
              <form className="fanatics-link" onSubmit={(event) => { event.preventDefault(); void openLink(); }}>
                <Link2 size={16} />
                <input value={link} onChange={(event) => { setLink(event.target.value); setLinkFailure(null); }} placeholder="Paste a BJJ Fanatics product link" aria-label="BJJ Fanatics product link" />
                <button type="submit" disabled={!link.trim() || busy === "link"}>{busy === "link" ? <LoaderCircle className="spin" size={14} /> : "Find"}</button>
              </form>
              <button type="button" className="fanatics-refresh" onClick={() => void load(true)} disabled={refreshing} title="Check BJJ Fanatics for instructionals you bought recently">
                <RefreshCw size={15} className={refreshing ? "spin" : ""} /> {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            {linkFailure && <Problem failure={linkFailure} compact onRetry={linkFailure.kind === "not-owned" ? () => void load(true) : undefined} />}
            {failure && <Problem failure={failure} compact onRetry={() => void load(true)} />}

            {confirm ? (
              <div className="fanatics-confirm">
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
              <ul className="fanatics-list">
                {!products.length && <li className="fanatics-empty">No instructionals in this BJJ Fanatics account yet. Bought one just now? Press Refresh.</li>}
                {products.map((product) => (
                  <ProductRow key={product.id} product={product} highlighted={highlight === product.id} busy={busy === product.id} failure={rowFailures[product.id] ?? null} onAdd={() => void add(product)} onCancel={() => void window.rolla.fanatics.cancel(product.id)} />
                ))}
              </ul>
            )}

            <footer className="fanatics-footer">
              <span>{library ? `${products.length} ${products.length === 1 ? "instructional" : "instructionals"} · updated ${time(library.fetchedAt)}` : ""}</span>
              <button type="button" onClick={() => void signOut()}><LogOut size={13} /> Sign out of BJJ Fanatics</button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

function ProductRow({ product, highlighted, busy, failure, onAdd, onCancel }: { product: FanaticsProduct; highlighted: boolean; busy: boolean; failure: FanaticsFailure | null; onAdd: () => void; onCancel: () => void }): ReactElement {
  const download = product.download;
  const downloading = download?.status === "downloading";
  const linked = product.match?.kind === "linked" || download?.status === "completed";
  const problem = failure ?? (download?.status === "failed" ? download.error : null);
  return (
    <li id={`fanatics-${product.id}`} className={`fanatics-row${highlighted ? " highlighted" : ""}`}>
      {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <div className="fanatics-cover"><Film size={18} /></div>}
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
          <button type="button" onClick={onCancel}>Cancel</button>
        ) : linked ? null : (
          <button type="button" className="new" onClick={onAdd} disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={15} /> : <Download size={15} />} {problem ? "Retry" : "Add"}
          </button>
        )}
      </div>
    </li>
  );
}
