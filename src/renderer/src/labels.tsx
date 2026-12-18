// Labels in the app: chips on instructional cards, the label filter in the
// library, the editor for one instructional's labels, and the Labels page
// for browsing the whole label library.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Pencil, Plus, RefreshCw, RotateCcw, Search, Sparkles, Tag, Trash2, X } from "lucide-react";
import type { LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary } from "../../shared/types";
import { LABEL_KINDS, matchesLabelFilter, normalizeLabelText } from "../../shared/labels";
import "./labels.css";

export interface LabelState {
  library: LabelLibrary | null;
  byId: Map<string, LabelDefinition>;
  /** Labels shown on each instructional: instructors, then academies, then strongest evidence first. */
  applied: Map<string, LabelAssignment[]>;
  /** Automatic labels someone removed, per instructional. */
  removed: Map<string, LabelAssignment[]>;
  error: string;
  set(instructionalId: string, labelId: string, applied: boolean): Promise<void>;
  create(input: LabelInput): Promise<LabelDefinition>;
  update(id: string, patch: { name?: string; description?: string }): Promise<void>;
  remove(id: string): Promise<void>;
  relabel(): Promise<void>;
  relabelling: boolean;
}

const KIND_ORDER: Record<LabelKind, number> = { instructor: 0, academy: 1, technique: 2, other: 3 };
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

export function useLabels(): LabelState {
  const [library, setLibrary] = useState<LabelLibrary | null>(null);
  const [error, setError] = useState("");
  const [relabelling, setRelabelling] = useState(false);
  const load = useCallback(async () => {
    try { setLibrary(await window.rolla.labels.library()); setError(""); }
    catch (cause) { setError(message(cause)); }
  }, []);
  useEffect(() => {
    void load();
    let timer: number | undefined;
    const unsubscribe = window.rolla.labels.onChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    });
    return () => { window.clearTimeout(timer); unsubscribe(); };
  }, [load]);
  const byId = useMemo(() => new Map((library?.labels ?? []).map((label) => [label.id, label])), [library]);
  const [applied, removed] = useMemo(() => {
    const shown = new Map<string, LabelAssignment[]>();
    const hidden = new Map<string, LabelAssignment[]>();
    for (const item of library?.assignments ?? []) {
      const target = item.status === "rejected" ? hidden : shown;
      const list = target.get(item.instructionalId) ?? [];
      list.push(item);
      target.set(item.instructionalId, list);
    }
    for (const list of shown.values())
      list.sort((a, b) => KIND_ORDER[byId.get(a.labelId)?.kind ?? "other"] - KIND_ORDER[byId.get(b.labelId)?.kind ?? "other"] || b.score - a.score);
    return [shown, hidden];
  }, [library, byId]);
  const guard = async <T,>(work: () => Promise<T>): Promise<T> => {
    try { const result = await work(); setError(""); return result; }
    catch (cause) { setError(message(cause)); throw cause; }
  };
  return {
    library, byId, applied, removed, error, relabelling,
    set: (instructionalId, labelId, on) => guard(async () => { setLibrary(await window.rolla.labels.set(instructionalId, labelId, on)); }),
    create: (input) => guard(async () => { const label = await window.rolla.labels.create(input); await load(); return label; }),
    update: (id, patch) => guard(async () => { await window.rolla.labels.update(id, patch); await load(); }),
    remove: (id) => guard(async () => { await window.rolla.labels.delete(id); await load(); }),
    relabel: () => guard(async () => {
      setRelabelling(true);
      try { setLibrary(await window.rolla.labels.relabel()); } finally { setRelabelling(false); }
    }),
  };
}

/** Which instructionals pass the selected labels; see matchesLabelFilter. */
export function useLabelFilter(state: LabelState, selected: string[]): (instructionalId: string) => boolean {
  return useMemo(() => {
    if (!selected.length) return () => true;
    const kindOf = (id: string) => state.byId.get(id)?.kind;
    return (instructionalId: string) =>
      matchesLabelFilter(new Set((state.applied.get(instructionalId) ?? []).map((item) => item.labelId)), selected, kindOf);
  }, [state.applied, state.byId, selected]);
}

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

export function LabelChip({ label, assignment, selected, compact, onClick, onRemove }: {
  label: LabelDefinition;
  assignment?: LabelAssignment;
  selected?: boolean;
  /** On cards: no mark for automatic labels. */
  compact?: boolean;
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
    <span className={`label-chip kind-${label.kind}${selected ? " selected" : ""}`} title={title}>
      {onClick ? <button type="button" onClick={onClick}>{content}</button> : <span>{content}</span>}
      {onRemove && (
        <button type="button" className="label-chip-remove" aria-label={`Remove ${label.name}`} onClick={onRemove}>
          <X />
        </button>
      )}
    </span>
  );
}

/** The few labels shown on an instructional card. */
export function CardLabels({ assignments, state, selected, hideInstructor, onSelect, onMore }: {
  assignments: LabelAssignment[];
  state: LabelState;
  selected: string[];
  /** The card already names this instructor. */
  hideInstructor: string | null;
  onSelect: (labelId: string) => void;
  onMore: () => void;
}): ReactElement | null {
  const shown = assignments.filter((item) => {
    const label = state.byId.get(item.labelId);
    return label && !(label.kind === "instructor" && hideInstructor && normalizeLabelText(hideInstructor).includes(normalizeLabelText(label.name)));
  });
  if (!shown.length) return null;
  const visible = shown.slice(0, 3);
  return (
    <div className="card-labels">
      {visible.map((item) => (
        <LabelChip key={item.labelId} compact label={state.byId.get(item.labelId)!} assignment={item} selected={selected.includes(item.labelId)} onClick={() => onSelect(item.labelId)} />
      ))}
      {shown.length > visible.length && (
        <button type="button" className="card-labels-more" onClick={onMore} title="See and edit all labels">+{shown.length - visible.length}</button>
      )}
    </div>
  );
}

/** The library's label filter: a button with a searchable list of labels in use, and the chosen labels. */
export function LabelFilter({ state, scope, selected, onChange }: {
  state: LabelState;
  /** Instructionals the other filters leave, for the counts. */
  scope: string[];
  selected: string[];
  onChange: (next: string[]) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const id of scope) for (const item of state.applied.get(id) ?? []) result.set(item.labelId, (result.get(item.labelId) ?? 0) + 1);
    return result;
  }, [scope, state.applied]);
  const groups = useMemo(
    () => groupLabels((state.library?.labels ?? []).filter((label) => (counts.get(label.id) || selected.includes(label.id)) && labelSearch(label, query)), state.library),
    [state.library, counts, selected, query],
  );
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
  return (
    <div className="label-filter" ref={ref}>
      <button type="button" className={`label-filter-button${selected.length ? " active" : ""}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Tag size={15} /> Labels{selected.length ? ` (${selected.length})` : ""} <ChevronDown size={14} />
      </button>
      {open && (
        <div className="label-filter-popover" role="dialog" aria-label="Filter by label">
          <label className="label-search">
            <Search size={15} />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find an instructor, academy or technique" aria-label="Find a label" />
          </label>
          <p className="label-filter-hint">Any of the instructors you pick, any of the academies, and every other label.</p>
          <div className="label-filter-groups">
            {groups.map((group) => (
              <section key={group.id}>
                <h4>{group.name}</h4>
                {group.labels.map((label) => (
                  <button type="button" key={label.id} className={selected.includes(label.id) ? "selected" : ""} onClick={() => toggle(label.id)} title={label.description}>
                    <span className="label-filter-check">{selected.includes(label.id) && <Check size={13} />}</span>
                    <span className="label-filter-name">{label.name}</span>
                    <span className="label-filter-count">{counts.get(label.id) ?? 0}</span>
                  </button>
                ))}
              </section>
            ))}
            {!groups.length && <p className="label-empty">{state.library ? (query ? "No labels match." : "No labels yet. Rolla adds them as instructionals are imported and transcribed.") : "Loading labels…"}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/** The chosen labels under the library's search, each removable. */
export function SelectedLabels({ state, selected, onChange }: { state: LabelState; selected: string[]; onChange: (next: string[]) => void }): ReactElement | null {
  const labels = selected.map((id) => state.byId.get(id)).filter((label): label is LabelDefinition => Boolean(label));
  if (!labels.length) return null;
  return (
    <div className="selected-labels" aria-label="Label filter">
      {labels.map((label) => (
        <LabelChip key={label.id} label={label} selected onRemove={() => onChange(selected.filter((id) => id !== label.id))} />
      ))}
      <button type="button" className="selected-labels-clear" onClick={() => onChange([])}>Clear labels</button>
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

/** Add and remove the labels on one instructional. */
export function LabelEditor({ instructionalId, title, state, onClose }: { instructionalId: string; title: string; state: LabelState; onClose: () => void }): ReactElement {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LabelKind>("technique");
  const [busy, setBusy] = useState(false);
  const applied = state.applied.get(instructionalId) ?? [];
  const removed = state.removed.get(instructionalId) ?? [];
  const appliedIds = new Set(applied.map((item) => item.labelId));
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);
  const results = useMemo(() => {
    if (!query.trim()) return [];
    return (state.library?.labels ?? [])
      .filter((label) => !appliedIds.has(label.id) && labelSearch(label, query))
      .sort((a, b) => Number(normalizeLabelText(b.name).startsWith(normalizeLabelText(query))) - Number(normalizeLabelText(a.name).startsWith(normalizeLabelText(query))) || a.name.localeCompare(b.name))
      .slice(0, 30);
  }, [query, state.library, applied]);
  const exact = (state.library?.labels ?? []).some((label) => normalizeLabelText(label.name) === normalizeLabelText(query));
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); } catch { /* shown through state.error */ } finally { setBusy(false); }
  };
  const add = (labelId: string) => run(async () => { await state.set(instructionalId, labelId, true); setQuery(""); });
  const create = () => run(async () => { const label = await state.create({ kind, name: query.trim() }); await state.set(instructionalId, label.id, true); setQuery(""); });
  const groups = groupLabels(applied.map((item) => state.byId.get(item.labelId)).filter((label): label is LabelDefinition => Boolean(label)), state.library);
  const byLabel = new Map(applied.map((item) => [item.labelId, item]));
  return createPortal(
    <div className="modal-backdrop label-editor-backdrop" onMouseDown={onClose}>
      <div className="modal label-editor" role="dialog" aria-label={`Labels for ${title}`} onMouseDown={(event) => event.stopPropagation()}>
        <header className="label-editor-header">
          <div>
            <h2>Labels</h2>
            <p>{title}</p>
          </div>
          <button type="button" className="label-icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="label-editor-add">
          <label className="label-search">
            <Search size={15} />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Add an instructor, academy, technique or your own label" aria-label="Add a label" />
          </label>
          {query.trim() && (
            <div className="label-editor-results">
              {results.map((label) => (
                <button type="button" key={label.id} disabled={busy} onClick={() => void add(label.id)}>
                  <strong>{label.name}</strong>
                  <small>{categoryName(label, state.library)}{removed.some((item) => item.labelId === label.id) ? " · removed earlier" : ""}</small>
                  <span>{label.description}</span>
                </button>
              ))}
              {!exact && (
                <div className="label-editor-create">
                  <span>Create <strong>“{query.trim()}”</strong> as</span>
                  <KindPicker value={kind} onChange={setKind} />
                  <button type="button" className="new" disabled={busy} onClick={() => void create()}><Plus size={15} /> Create and add</button>
                </div>
              )}
            </div>
          )}
        </div>
        {state.error && <p className="label-error" role="alert">{state.error}</p>}
        <div className="label-editor-applied">
          {groups.map((group) => (
            <section key={group.id}>
              <h4>{group.name}</h4>
              <div>
                {group.labels.map((label) => (
                  <LabelChip key={label.id} label={label} assignment={byLabel.get(label.id)} onRemove={() => void run(() => state.set(instructionalId, label.id, false))} />
                ))}
              </div>
            </section>
          ))}
          {!groups.length && <p className="label-empty">No labels yet. Search above to add one.</p>}
        </div>
        {removed.length > 0 && (
          <details className="label-editor-removed">
            <summary>{removed.length} automatic label{removed.length === 1 ? "" : "s"} you removed</summary>
            <div>
              {removed.map((item) => {
                const label = state.byId.get(item.labelId);
                return label ? (
                  <button type="button" key={item.labelId} onClick={() => void run(() => state.set(instructionalId, item.labelId, true))} title="Put this label back">
                    <RotateCcw size={13} /> {label.name}
                  </button>
                ) : null;
              })}
            </div>
          </details>
        )}
        <p className="label-editor-footnote"><Sparkles size={13} /> marks labels Rolla applied from the title, folder, video and chapter titles, or transcripts. Hover one to see why. Labels you remove stay removed.</p>
      </div>
    </div>,
    document.body,
  );
}

function LabelForm({ initial, onSave, onCancel }: { initial?: LabelDefinition; onSave: (input: LabelInput) => Promise<void>; onCancel: () => void }): ReactElement {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [kind, setKind] = useState<LabelKind>(initial?.kind ?? "technique");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="label-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        void onSave({ kind, name, description }).catch(() => undefined).finally(() => setBusy(false));
      }}
    >
      <div className="label-form-row">
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Name, such as “Coach Ana” or “Comp prep”" aria-label="Label name" />
        {!initial && <KindPicker value={kind} onChange={setKind} />}
      </div>
      <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Description (optional)" aria-label="Label description" rows={2} />
      <div className="label-form-actions">
        <span>Rolla applies your labels automatically where the name appears in a title.</span>
        <button type="button" className="label-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="new" disabled={busy || !name.trim()}>{initial ? "Save" : "Create label"}</button>
      </div>
    </form>
  );
}

/** Other names worth showing: not just the name in the plural or without spaces. */
function otherNames(label: LabelDefinition): string[] {
  const name = normalizeLabelText(label.name);
  const squashed = (text: string) => text.replace(/ /g, "");
  return label.aliases.filter((alias) => {
    const key = normalizeLabelText(alias);
    return ![name, `${name}s`, `${name}es`].some((variant) => squashed(variant) === squashed(key));
  });
}

type KindTab = "all" | LabelKind | "yours";

/** The Labels page: browse the whole library, filter it, make and edit your own labels. */
export function LabelsPage({ state, onShowInstructionals }: { state: LabelState; onShowInstructionals: (labelId: string) => void }): ReactElement {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<KindTab>("all");
  const [category, setCategory] = useState<string | null>(null);
  const [usedOnly, setUsedOnly] = useState(true);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const labels = state.library?.labels ?? [];
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const list of state.applied.values()) for (const item of list) result.set(item.labelId, (result.get(item.labelId) ?? 0) + 1);
    return result;
  }, [state.applied]);
  const inTab = (label: LabelDefinition, which: KindTab) => (which === "all" ? true : which === "yours" ? !label.builtin : label.kind === which);
  const visible = labels.filter((label) =>
    inTab(label, tab) &&
    (!category || label.category === category) &&
    (!usedOnly || counts.get(label.id) || !label.builtin) &&
    labelSearch(label, query),
  );
  const tabCount = (which: KindTab) => labels.filter((label) => inTab(label, which) && (!usedOnly || counts.get(label.id) || !label.builtin)).length;
  const categoryCounts = useMemo(() => {
    const result = new Map<string, number>();
    for (const label of labels) if (label.kind === "technique" && label.category && (!usedOnly || counts.get(label.id))) result.set(label.category, (result.get(label.category) ?? 0) + 1);
    return result;
  }, [labels, usedOnly, counts]);
  const groups = groupLabels(visible, state.library);
  const used = labels.filter((label) => counts.get(label.id)).length;
  return (
    <section className="labels-page">
      <header className="labels-header">
        <div>
          <p className="eyebrow">LIBRARY</p>
          <h1>Labels</h1>
          <p>
            Rolla ships with {labels.filter((label) => label.builtin && label.kind === "instructor").length} instructors,{" "}
            {labels.filter((label) => label.builtin && label.kind === "academy").length} academies and platforms, and{" "}
            {labels.filter((label) => label.builtin && label.kind === "technique").length} techniques, and applies them from titles, chapters and
            transcripts. {used} label{used === 1 ? " is" : "s are"} in use across your instructionals.
          </p>
        </div>
        <div className="labels-header-actions">
          <button type="button" className="label-secondary" disabled={state.relabelling} onClick={() => void state.relabel().catch(() => undefined)} title="Apply labels again to every instructional. Labels you added or removed stay as they are.">
            <RefreshCw size={15} className={state.relabelling ? "spin" : ""} /> {state.relabelling ? "Labelling…" : "Label again"}
          </button>
          <button type="button" className="new" onClick={() => { setCreating(true); setEditing(null); }}>
            <Plus size={16} /> New label
          </button>
        </div>
      </header>
      {creating && (
        <LabelForm
          onCancel={() => setCreating(false)}
          onSave={async (input) => { await state.create(input); setCreating(false); setTab("yours"); }}
        />
      )}
      {state.error && <p className="label-error" role="alert">{state.error}</p>}
      <div className="labels-controls">
        <label className="label-search labels-page-search">
          <Search size={16} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search labels" aria-label="Search labels" />
        </label>
        <div className="phase-filters" aria-label="Filter labels by kind">
          {(["all", "instructor", "academy", "technique", "other", "yours"] as const).map((value) => (
            <button type="button" key={value} className={tab === value ? "selected" : ""} onClick={() => { setTab(value); setCategory(null); }}>
              {{ all: "All", instructor: "Instructors", academy: "Academies", technique: "Techniques", other: "Other", yours: "Made by you" }[value]} ({tabCount(value)})
            </button>
          ))}
        </div>
        <label className="labels-used-toggle">
          <input type="checkbox" checked={usedOnly} onChange={(event) => setUsedOnly(event.target.checked)} /> Only labels in my library
        </label>
      </div>
      {(tab === "technique" || tab === "all") && (
        <div className="phase-filters labels-categories" aria-label="Filter techniques by category">
          {(state.library?.categories ?? []).filter((item) => categoryCounts.get(item.id)).map((item) => (
            <button type="button" key={item.id} className={category === item.id ? "selected" : ""} onClick={() => setCategory(category === item.id ? null : item.id)}>
              {item.name} ({categoryCounts.get(item.id)})
            </button>
          ))}
        </div>
      )}
      <div className="labels-groups">
        {groups.map((group) => (
          <section key={group.id} className="labels-group">
            <h3>{group.name} <span>{group.labels.length}</span></h3>
            <div className="labels-grid">
              {group.labels.map((label) => {
                const count = counts.get(label.id) ?? 0;
                return editing === label.id ? (
                  <LabelForm key={label.id} initial={label} onCancel={() => setEditing(null)} onSave={async (input) => { await state.update(label.id, input); setEditing(null); }} />
                ) : (
                  <article key={label.id} className={`label-card kind-${label.kind}`}>
                    <div className="label-card-head">
                      <strong>{label.name}</strong>
                      <small>{categoryName(label, state.library)}</small>
                    </div>
                    <p title={label.description}>{label.description || <em>No description.</em>}</p>
                    {otherNames(label).length > 0 && <p className="label-card-aliases" title={otherNames(label).join(", ")}>Also: {otherNames(label).join(", ")}</p>}
                    <footer>
                      <button type="button" className="label-card-count" disabled={!count} onClick={() => onShowInstructionals(label.id)}>
                        {count ? `${count} instructional${count === 1 ? "" : "s"} →` : "Not in your library"}
                      </button>
                      {!label.builtin && (
                        <span className="label-card-actions">
                          <button type="button" className="label-icon-button" aria-label={`Edit ${label.name}`} onClick={() => { setEditing(label.id); setCreating(false); }}><Pencil size={14} /></button>
                          <button type="button" className="label-icon-button danger" aria-label={`Delete ${label.name}`} onClick={() => { if (window.confirm(`Delete the label “${label.name}”? It is removed from every instructional.`)) void state.remove(label.id).catch(() => undefined); }}><Trash2 size={14} /></button>
                        </span>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
        {!groups.length && (
          <div className="drop-empty search-empty">
            <Tag size={42} />
            <h2>{state.library ? "No matching labels" : "Loading labels…"}</h2>
            {state.library && <p>{usedOnly ? "Try another search, or include labels that aren’t in your library yet." : "Try another search or filter."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
