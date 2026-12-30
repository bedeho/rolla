// Labels in the app: chips, the labels chosen as the library's filter, the
// editor for one instructional's labels, and the manager for browsing the
// whole label library. The library's browse rail is in library-browse.tsx, and the
// label state these share is in label-state.ts.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ImageOff, Pencil, Plus, RefreshCw, RotateCcw, Search, Sparkles, Trash2, X } from "lucide-react";
import type { Instructional, LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary, Video } from "../../shared/types";
import { LABEL_KINDS, normalizeLabelText } from "../../shared/labels";
import { displayTitle } from "../../shared/instructional-title";
import { mediaUrl } from "../../shared/media-url";
import { watchedPercent } from "../../shared/watch-ranges";
import type { LabelState } from "./label-state";
import { notifyError, usePresence, type PresenceState } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import { askPerson } from "./question";
import { useWatched } from "./watch-progress";
import "./labels.css";

/** How long a chip or dialog takes to animate out before it goes (see labels.css and feedback.css). */
const EXIT_MS = 160;

function categoryName(label: LabelDefinition, library: LabelLibrary | null): string {
  if (!label.builtin) return label.kind === "other" ? "Your label" : label.kind === "academy" ? "Your academy label" : `Your ${label.kind} label`;
  if (label.kind === "instructor") return "Instructor";
  if (label.kind === "academy") return "Academy or platform";
  return library?.categories.find((item) => item.id === label.category)?.name ?? "Technique";
}

function labelSearch(label: LabelDefinition, query: string): boolean {
  if (!query) return true;
  const needle = normalizeLabelText(query);
  return [label.name, ...label.aliases, ...label.titleAliases].some((name) => normalizeLabelText(name).includes(needle));
}

/** Groups for lists of labels: instructors, academies, each technique category, then other labels. */
function groupLabels(labels: LabelDefinition[], library: LabelLibrary | null): Array<{ id: string; name: string; labels: LabelDefinition[] }> {
  const groups = [
    { id: "instructor", name: "Instructors", labels: [] as LabelDefinition[] },
    { id: "academy", name: "Academies & platforms", labels: [] as LabelDefinition[] },
    ...(library?.categories ?? []).map((category) => ({ id: `technique:${category.id}`, name: category.name, labels: [] as LabelDefinition[] })),
    { id: "technique:", name: "Your techniques", labels: [] as LabelDefinition[] },
    { id: "other", name: "Other labels", labels: [] as LabelDefinition[] },
  ];
  const byGroup = new Map(groups.map((group) => [group.id, group]));
  for (const label of labels) {
    const key = label.kind === "technique" ? `technique:${label.category ?? ""}` : label.kind;
    (byGroup.get(key) ?? byGroup.get("other")!).labels.push(label);
  }
  for (const group of groups) group.labels.sort((a, b) => a.name.localeCompare(b.name));
  return groups.filter((group) => group.labels.length);
}

export function LabelChip({ label, assignment, selected, compact, className, onClick, onRemove }: {
  label: LabelDefinition;
  assignment?: LabelAssignment;
  selected?: boolean;
  /** On cards: no mark for automatic labels. */
  compact?: boolean;
  /** Extra classes, such as the enter and exit animations. */
  className?: string;
  onClick?: () => void;
  onRemove?: () => void;
}): ReactElement {
  const why = assignment?.status === "user" ? `Added by you${assignment.evidence ? ` · Rolla also found it: ${assignment.evidence}` : ""}` : assignment?.evidence;
  const title = [label.name, why, label.description].filter(Boolean).join("\n");
  const content = (
    <>
      {label.name}
      {assignment?.status === "auto" && !compact && <Sparkles aria-label="Applied automatically" />}
    </>
  );
  return (
    <span className={`label-chip kind-${label.kind}${selected ? " selected" : ""}${className ? ` ${className}` : ""}`} title={title}>
      {onClick ? <button type="button" onClick={onClick}>{content}</button> : <span>{content}</span>}
      {onRemove && (
        <button type="button" className="label-chip-remove" aria-label={`Remove ${label.name}`} onClick={onRemove}>
          <X />
        </button>
      )}
    </span>
  );
}

/** The chosen labels under the library's search, each removable. */
export function SelectedLabels({ state, selected, onChange }: { state: LabelState; selected: string[]; onChange: (next: string[]) => void }): ReactElement | null {
  // Chips on their way out: they animate away first, then leave the filter.
  const [leaving, setLeaving] = useState<string[]>([]);
  // The filter as it is when a chip finishes leaving, which may be after another was removed.
  const latest = useRef(selected);
  latest.current = selected;
  const labels = selected.map((id) => state.byId.get(id)).filter((label): label is LabelDefinition => Boolean(label));
  if (!labels.length) return null;
  const drop = (ids: string[]) => {
    setLeaving((current) => [...current, ...ids]);
    window.setTimeout(() => {
      setLeaving((current) => current.filter((id) => !ids.includes(id)));
      onChange(latest.current.filter((id) => !ids.includes(id)));
    }, EXIT_MS);
  };
  return (
    <div className="selected-labels" aria-label="Label filter">
      {labels.map((label) => (
        <LabelChip key={label.id} label={label} selected className={leaving.includes(label.id) ? "label-chip-leaving" : undefined} onRemove={() => drop([label.id])} />
      ))}
      <button type="button" className="selected-labels-clear" onClick={() => drop(selected)}>Clear labels</button>
    </div>
  );
}

function KindPicker({ value, onChange }: { value: LabelKind; onChange: (kind: LabelKind) => void }): ReactElement {
  return (
    <select className="label-kind-select" value={value} onChange={(event) => onChange(event.target.value as LabelKind)} aria-label="Kind of label">
      {LABEL_KINDS.map((kind) => <option key={kind.id} value={kind.id}>{kind.name}</option>)}
    </select>
  );
}

/** Finds, makes, adds and removes labels: on an instructional, or on a chart someone made their own. */
export function LabelFields({ state, applied, removed = [], autoFocus, onSet }: {
  state: LabelState;
  applied: LabelAssignment[];
  /** Automatic labels someone removed. */
  removed?: LabelAssignment[];
  autoFocus?: boolean;
  onSet: (labelId: string, on: boolean) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LabelKind>("technique");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);
  // Chips added while the editor is open pop in; chips being removed animate out first.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
  const appliedIds = new Set(applied.map((item) => item.labelId));
  const results = useMemo(() => {
    if (!query.trim()) return [];
    return (state.library?.labels ?? [])
      .filter((label) => !appliedIds.has(label.id) && labelSearch(label, query))
      .sort((a, b) => Number(normalizeLabelText(b.name).startsWith(normalizeLabelText(query))) - Number(normalizeLabelText(a.name).startsWith(normalizeLabelText(query))) || a.name.localeCompare(b.name))
      .slice(0, 30);
  }, [query, state.library, applied]);
  const exact = (state.library?.labels ?? []).some((label) => normalizeLabelText(label.name) === normalizeLabelText(query));
  const add = (labelId: string) => {
    setFresh((current) => new Set(current).add(labelId));
    setQuery("");
    onSet(labelId, true);
  };
  const take = (labelId: string) => {
    setLeaving((current) => new Set(current).add(labelId));
    window.setTimeout(() => {
      setLeaving((current) => { const next = new Set(current); next.delete(labelId); return next; });
      setFresh((current) => { const next = new Set(current); next.delete(labelId); return next; });
      onSet(labelId, false);
    }, EXIT_MS);
  };
  const create = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      const label = await state.create({ kind, name: query.trim() });
      add(label.id);
    } catch (cause) {
      setCreateError(cause);
    } finally {
      setCreating(false);
    }
  };
  const groups = groupLabels(applied.map((item) => state.byId.get(item.labelId)).filter((label): label is LabelDefinition => Boolean(label)), state.library);
  const byLabel = new Map(applied.map((item) => [item.labelId, item]));
  return (
    <>
        <div className="label-editor-add">
          <label className="label-search">
            <Search size={15} />
            <input autoFocus={autoFocus} value={query} onChange={(event) => { setQuery(event.target.value); setCreateError(null); }} placeholder="Add an instructor, academy, technique or your own label" aria-label="Add a label" />
          </label>
          {query.trim() && (
            <div className="label-editor-results">
              {results.map((label) => (
                <button type="button" key={label.id} disabled={creating} onClick={() => add(label.id)}>
                  <strong>{label.name}</strong>
                  <small>{categoryName(label, state.library)}{removed.some((item) => item.labelId === label.id) ? " · removed earlier" : ""}</small>
                  <span>{label.description}</span>
                </button>
              ))}
              {!exact && (
                <div className="label-editor-create">
                  <span>Create <strong>“{query.trim()}”</strong> as</span>
                  <KindPicker value={kind} onChange={setKind} />
                  <button type="button" className="new" disabled={creating} onClick={() => void create()}>
                    {creating ? <RefreshCw size={15} className="spin" /> : <Plus size={15} />} {creating ? "Creating…" : "Create and add"}
                  </button>
                  {createError !== null && <ErrorNotice compact className="label-create-error" title="The label wasn’t created" error={createError} />}
                </div>
              )}
            </div>
          )}
        </div>
        {state.error && <ErrorNotice compact title="Labels didn’t load" error={state.error} onRetry={() => void state.reload()} retrying={state.loading} />}
        <div className="label-editor-applied">
          {!state.library && !state.error ? (
            <LoadingRegion label="Loading labels" className="label-chip-skeletons">
              {[72, 96, 64, 110].map((width, index) => <Skeleton key={index} width={width} height={24} radius={999} />)}
            </LoadingRegion>
          ) : (
            <>
              {groups.map((group) => (
                <section key={group.id}>
                  <h4>{group.name}</h4>
                  <div>
                    {group.labels.map((label) => (
                      <LabelChip
                        key={label.id}
                        label={label}
                        assignment={byLabel.get(label.id)}
                        className={leaving.has(label.id) ? "label-chip-leaving" : fresh.has(label.id) ? "label-chip-new" : undefined}
                        onRemove={() => take(label.id)}
                      />
                    ))}
                  </div>
                </section>
              ))}
              {!groups.length && state.library && <p className="label-empty fade-in">No labels yet. Search above to add one.</p>}
            </>
          )}
        </div>
        {removed.length > 0 && (
          <details className="label-editor-removed">
            <summary>{removed.length} automatic label{removed.length === 1 ? "" : "s"} you removed</summary>
            <div>
              {removed.map((item) => {
                const label = state.byId.get(item.labelId);
                return label ? (
                  <button type="button" key={item.labelId} onClick={() => add(item.labelId)} title="Put this label back">
                    <RotateCcw size={13} /> {label.name}
                  </button>
                ) : null;
              })}
            </div>
          </details>
        )}
    </>
  );
}

/** Add and remove the labels on one instructional. */
export function LabelEditor({ instructionalId, title, state, onClose }: { instructionalId: string; title: string; state: LabelState; onClose: () => void }): ReactElement {
  // The editor animates out before the parent closes it.
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const presence = usePresence(!closing);
  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    window.setTimeout(onClose, EXIT_MS);
  }, [onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  return createPortal(
    <div className="modal-backdrop label-editor-backdrop" data-presence={presence.state} onMouseDown={close}>
      <div className="modal label-editor" role="dialog" aria-label={`Labels for ${title}`} onMouseDown={(event) => event.stopPropagation()}>
        <header className="label-editor-header">
          <div>
            <h2>Labels</h2>
            <p>{title}</p>
          </div>
          <button type="button" className="label-icon-button" aria-label="Close" onClick={close}><X size={16} /></button>
        </header>
        {/* A change shows at once; state.set undoes it and says so if saving fails. */}
        <LabelFields state={state} applied={state.applied.get(instructionalId) ?? []} removed={state.removed.get(instructionalId) ?? []} autoFocus onSet={(labelId, on) => void state.set(instructionalId, labelId, on)} />
        <p className="label-editor-footnote"><Sparkles size={13} /> marks labels Rolla applied from the title, folder, video and chapter titles, or transcripts. Hover one to see why. Labels you remove stay removed.</p>
      </div>
    </div>,
    document.body,
  );
}

function LabelForm({ initial, onSave, onCancel }: {
  initial?: LabelDefinition;
  onSave: (input: LabelInput) => Promise<void>;
  onCancel: () => void;
}): ReactElement {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [kind, setKind] = useState<LabelKind>(initial?.kind ?? "technique");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <form
      className="label-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        setError(null);
        onSave({ kind, name, description })
          .catch((cause: unknown) => setError(cause))
          .finally(() => setBusy(false));
      }}
    >
      <div className="label-form-row">
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, such as “Coach Ana” or “Comp prep”" aria-label="Label name" />
        {!initial && <KindPicker value={kind} onChange={setKind} />}
      </div>
      <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Description (optional)" aria-label="Label description" rows={2} />
      {error !== null && <ErrorNotice compact title={initial ? "The label wasn’t saved" : "The label wasn’t created"} error={error} />}
      <div className="label-form-actions">
        <span>Rolla applies your labels automatically where the name appears in a title.</span>
        <button type="button" className="label-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="new" disabled={busy || !name.trim()}>{busy ? "Saving…" : initial ? "Save" : "Create label"}</button>
      </div>
    </form>
  );
}

/** Placeholder list and covers while the library is read. */
function LabelsSkeleton(): ReactElement {
  return (
    <LoadingRegion label="Loading labels" className="labels-panes">
      <div className="labels-list">
        {[58, 44, 66, 50, 38, 62, 47, 55, 41, 60].map((width, index) => (
          <div key={index} className="labels-skeleton-row"><Skeleton width={`${width}%`} height={13} /><Skeleton width={18} height={11} /></div>
        ))}
      </div>
      <div className="labels-detail">
        <Skeleton width={220} height={28} style={{ marginBottom: 16 }} />
        <SkeletonText lines={2} lineHeight={12} lastWidth="48%" />
        <div className="labels-covers">
          {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} width="100%" style={{ aspectRatio: "3 / 4" }} radius={10} />)}
        </div>
      </div>
    </LoadingRegion>
  );
}

/** Other names worth showing: not just the name in the plural or without spaces, or a part of it. */
function otherNames(label: LabelDefinition): string[] {
  const squashed = (text: string) => normalizeLabelText(text).replace(/ /g, "");
  const name = squashed(label.name);
  return label.aliases.filter((alias) => {
    const key = squashed(alias);
    return !name.includes(key) && key !== `${name}s` && key !== `${name}es`;
  });
}

/** One of a label's instructionals: its cover, title, and who teaches it. */
function LabelInstructional({ item, sub, onWatch }: { item: LabelledInstructional; sub: string; onWatch: () => void }): ReactElement {
  // A cover whose file can't be loaded falls back to the placeholder.
  const [failed, setFailed] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const title = displayTitle(item.title).title;
  const src = item.coverThumbnailPath && !failed ? mediaUrl(item.coverThumbnailPath) : null;
  const watched = watchedPercent(item.videos, useWatched());
  return (
    <button type="button" className="labels-instructional" title={item.title} disabled={!item.videos.length} onClick={onWatch}>
      <span className={`instructional-cover-frame${landscape ? " landscape" : ""}${src && !loaded ? " cover-loading" : ""}`}>
        {src && landscape && loaded && <img className="instructional-cover-fill" src={src} alt="" aria-hidden="true" decoding="async" />}
        {src ? (
          <img
            className={`instructional-cover${loaded ? " loaded" : ""}`}
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            onLoad={(event) => { setLandscape(event.currentTarget.naturalWidth > event.currentTarget.naturalHeight); setLoaded(true); }}
            onError={() => setFailed(true)}
          />
        ) : <span className="labels-no-cover" aria-hidden="true"><ImageOff size={20} /></span>}
        {watched > 0 && <span className="instructional-watched" title={`${watched}% watched`}><i style={{ width: `${watched}%` }} /></span>}
      </span>
      <strong>{title}</strong>
      {sub && <small>{sub}</small>}
    </button>
  );
}

type LabelledInstructional = Instructional & { videos: Video[] };
type LabelScope = "used" | "all" | "yours";
type LabelSort = "count" | "name";
interface LabelsView { scope: LabelScope; sort: LabelSort; selected: string | null }

const LABELS_VIEW_KEY = "rolla-labels-view";
/** What the manager showed last, so opening it again finds the same label. */
function savedLabelsView(): LabelsView {
  try {
    const saved = JSON.parse(window.localStorage.getItem(LABELS_VIEW_KEY) ?? "{}") as Partial<LabelsView>;
    return {
      scope: saved.scope === "all" || saved.scope === "yours" ? saved.scope : "used",
      sort: saved.sort === "name" ? "name" : "count",
      selected: typeof saved.selected === "string" ? saved.selected : null,
    };
  } catch {
    return { scope: "used", sort: "count", selected: null };
  }
}

/** The label manager, over the Instructionals page: every label in a list, and beside it the chosen one with
    what it means and the instructionals that have it. Your own labels are made and edited there too. */
export function LabelManager({ state, instructionals, presence, onClose, onShowInstructionals, onWatch }: {
  state: LabelState;
  instructionals: LabelledInstructional[];
  presence: PresenceState;
  onClose: () => void;
  /** Shows the library with this label as its filter. */
  onShowInstructionals: (labelId: string) => void;
  onWatch: (instructionalId: string) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [view, setView] = useState(savedLabelsView);
  const change = (patch: Partial<LabelsView>) => setView((current) => ({ ...current, ...patch }));
  useEffect(() => {
    try { window.localStorage.setItem(LABELS_VIEW_KEY, JSON.stringify(view)); } catch { /* Only a preference. */ }
  }, [view]);
  // The form takes the place of the label's details: for a new label, or for the one open.
  const [form, setForm] = useState<"new" | "edit" | null>(null);
  const [deleting, setDeleting] = useState<Set<string>>(() => new Set());
  const listRef = useRef<HTMLDivElement>(null);
  // Escape goes back one step at a time: out of the form, then the search, then the manager.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (form) setForm(null);
      else if (query) setQuery("");
      else onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [form, query, onClose]);

  // Each label's instructionals, the ones it fits best first.
  const byLabel = useMemo(() => {
    const items = new Map(instructionals.map((item) => [item.id, item]));
    const result = new Map<string, Array<{ item: LabelledInstructional; score: number }>>();
    for (const [id, assignments] of state.applied) {
      const item = items.get(id);
      if (!item) continue;
      for (const { labelId, score } of assignments) {
        const list = result.get(labelId);
        if (list) list.push({ item, score }); else result.set(labelId, [{ item, score }]);
      }
    }
    for (const list of result.values()) list.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
    return result;
  }, [state.applied, instructionals]);
  const countOf = (label: LabelDefinition) => byLabel.get(label.id)?.length ?? 0;

  const visible = (state.library?.labels ?? []).filter((label) =>
    (view.scope === "all" || !label.builtin || (view.scope === "used" && countOf(label) > 0)) && labelSearch(label, query),
  );
  const groups = groupLabels(visible, state.library);
  if (view.sort === "count") for (const group of groups) group.labels.sort((a, b) => countOf(b) - countOf(a) || a.name.localeCompare(b.name));
  const ordered = groups.flatMap((group) => group.labels);
  // A search that leaves the chosen label out shows its first match, and clearing it goes back.
  const current = ordered.find((label) => label.id === view.selected) ?? ordered[0] ?? null;
  const currentId = current?.id;
  useEffect(() => {
    listRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [currentId]);

  const select = (id: string) => { change({ selected: id }); setForm(null); };
  const onListKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const next = step && ordered[ordered.findIndex((label) => label.id === currentId) + step];
    if (!step) return;
    event.preventDefault();
    if (!next) return;
    select(next.id);
    listRef.current?.querySelector<HTMLElement>(`[data-label="${CSS.escape(next.id)}"]`)?.focus();
  };
  const relabel = () => {
    state.relabel().catch((cause: unknown) => notifyError("Labelling again didn’t finish", cause, { label: "Try again", onAction: relabel }));
  };
  const remove = async (label: LabelDefinition) => {
    if (!(await askPerson({ title: `Delete the label “${label.name}”?`, detail: "It is removed from every instructional.", confirm: "Delete label", danger: true }))) return;
    setDeleting((ids) => new Set(ids).add(label.id));
    state
      .remove(label.id)
      .catch((cause: unknown) => notifyError(`“${label.name}” wasn’t deleted`, cause))
      .finally(() => setDeleting((ids) => { const next = new Set(ids); next.delete(label.id); return next; }));
  };
  /** Under an instructional's title: who teaches it or, on an instructor's own page, what it is about. */
  const subline = (item: LabelledInstructional, shown: LabelDefinition) => {
    const kind: LabelKind = shown.kind === "instructor" ? "technique" : "instructor";
    const names = (state.applied.get(item.id) ?? []).map((assignment) => state.byId.get(assignment.labelId)).filter((label) => label?.kind === kind).slice(0, 2).map((label) => label!.name);
    return kind === "technique" ? names.join(" · ") : names.join(" & ") || displayTitle(item.title).instructor || "";
  };

  const details = (label: LabelDefinition) => {
    const items = byLabel.get(label.id) ?? [];
    const aliases = otherNames(label);
    const busy = deleting.has(label.id);
    return (
      <div className="labels-detail" key={label.id} aria-busy={busy || undefined}>
        <div className="labels-detail-head">
          <div>
            <h3>{label.name}</h3>
            {label.description && <p>{label.description}</p>}
            {aliases.length > 0 && <p className="labels-aliases">Also called {aliases.join(", ")}</p>}
          </div>
          <div className="labels-detail-actions">
            {!label.builtin && (
              <>
                <button type="button" className="label-icon-button" aria-label={`Edit ${label.name}`} title="Edit" disabled={busy} onClick={() => setForm("edit")}><Pencil size={15} /></button>
                <button type="button" className="label-icon-button danger" aria-label={`Delete ${label.name}`} title="Delete" disabled={busy} onClick={() => void remove(label)}>
                  {busy ? <RefreshCw size={15} className="spin" /> : <Trash2 size={15} />}
                </button>
              </>
            )}
            {items.length > 0 && <button type="button" className="label-secondary" title="Show only these in the library" onClick={() => onShowInstructionals(label.id)}>Show in library</button>}
          </div>
        </div>
        <h4>{items.length ? `${items.length} instructional${items.length === 1 ? "" : "s"}` : "Not on any of your instructionals"}</h4>
        <div className="labels-covers">
          {items.map(({ item }) => <LabelInstructional key={item.id} item={item} sub={subline(item, label)} onWatch={() => onWatch(item.id)} />)}
        </div>
      </div>
    );
  };

  return (
    // A press beside it closes it, unless that would lose what is being written.
    <div className="modal-backdrop labels-backdrop" role="presentation" data-presence={presence} onMouseDown={(event) => { if (event.target === event.currentTarget && !form) onClose(); }}>
    <section className="labels-manager" role="dialog" aria-modal="true" aria-labelledby="labels-manager-title">
      <div className="labels-title">
        <h2 id="labels-manager-title">Manage labels</h2>
        <button type="button" className="label-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="labels-controls">
        <label className="label-search">
          <Search size={16} />
          <input autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setForm(null); }} placeholder="Search labels" aria-label="Search labels" />
        </label>
        <label className="library-pick">
          <span>Show</span>
          <select value={view.scope} onChange={(event) => { change({ scope: event.target.value as LabelScope }); setForm(null); }}>
            <option value="used">In my library</option>
            <option value="all">All labels</option>
            <option value="yours">Made by me</option>
          </select>
          <ChevronDown size={14} />
        </label>
        <label className="library-pick">
          <span>Sort</span>
          <select value={view.sort} onChange={(event) => change({ sort: event.target.value as LabelSort })}>
            <option value="count">Most used</option>
            <option value="name">A to Z</option>
          </select>
          <ChevronDown size={14} />
        </label>
        <div className="labels-actions">
          <button type="button" className="label-secondary" disabled={state.relabelling || !state.library} onClick={relabel} title="Apply labels again to every instructional. Labels you added or removed stay as they are.">
            <RefreshCw size={15} className={state.relabelling ? "spin" : ""} /> {state.relabelling ? "Labelling…" : "Label again"}
          </button>
          <button type="button" className="label-secondary" disabled={!state.library} onClick={() => setForm("new")}><Plus size={15} /> New label</button>
        </div>
      </div>
      {state.error && state.library && <ErrorNotice compact className="labels-refresh-error" title="Labels didn’t refresh" error={state.error} onRetry={() => void state.reload()} retrying={state.loading} />}
      {!state.library ? (
        state.error ? <ErrorNotice title="Labels didn’t load" error={state.error} onRetry={() => void state.reload()} retrying={state.loading} /> : <LabelsSkeleton />
      ) : (
        <div className="labels-panes">
          <nav className="labels-list" aria-label="Labels" ref={listRef} onKeyDown={onListKey}>
            {groups.map((group) => (
              <section key={group.id}>
                <h3>{group.name} <span>{group.labels.length}</span></h3>
                {group.labels.map((label) => (
                  <button type="button" key={label.id} data-label={label.id} className="labels-row" aria-current={label.id === currentId && form !== "new" ? "true" : undefined} onClick={() => select(label.id)}>
                    <span>{label.name}</span>
                    {countOf(label) > 0 && <b>{countOf(label)}</b>}
                  </button>
                ))}
              </section>
            ))}
            {!groups.length && <p className="labels-none">{view.scope === "yours" && !query ? "You haven’t made any labels." : "No labels match."}</p>}
          </nav>
          {form === "new" ? (
            <div className="labels-detail" key="new">
              <h3>New label</h3>
              <LabelForm onCancel={() => setForm(null)} onSave={async (input) => { const label = await state.create(input); setQuery(""); select(label.id); }} />
            </div>
          ) : form === "edit" && current ? (
            <div className="labels-detail" key={`edit:${current.id}`}>
              <h3>Edit label</h3>
              <LabelForm initial={current} onCancel={() => setForm(null)} onSave={async (input) => { await state.update(current.id, input); setForm(null); }} />
            </div>
          ) : current ? details(current) : (
            <div className="labels-detail labels-detail-empty">
              <p>{view.scope === "yours" && !query ? "Make one for anything you want to find again, such as a coach or “Comp prep”." : view.scope === "used" ? "Labels that aren’t in your library are under Show, All labels." : "Try another search."}</p>
            </div>
          )}
        </div>
      )}
    </section>
    </div>
  );
}
