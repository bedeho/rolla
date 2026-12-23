// Labels in the app: chips, the labels chosen as the library's filter, the
// editor for one instructional's labels, and the Labels page for browsing the
// whole label library. The library's browse rail is in library-browse.tsx, and the
// label state these share is in label-state.ts.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { Pencil, Plus, RefreshCw, RotateCcw, Search, Sparkles, Tag, Trash2, X } from "lucide-react";
import type { LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary } from "../../shared/types";
import { LABEL_KINDS, normalizeLabelText } from "../../shared/labels";
import type { LabelState } from "./label-state";
import { notifyError, usePresence, type PresenceState } from "./feedback";
import { ErrorNotice, LoadingRegion, Skeleton, SkeletonText } from "./feedback-ui";
import { askPerson } from "./question";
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

/** Add and remove the labels on one instructional. */
export function LabelEditor({ instructionalId, title, state, onClose }: { instructionalId: string; title: string; state: LabelState; onClose: () => void }): ReactElement {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<LabelKind>("technique");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);
  // Chips added while the editor is open pop in; chips being removed animate out first.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState<Set<string>>(() => new Set());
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
  const applied = state.applied.get(instructionalId) ?? [];
  const removed = state.removed.get(instructionalId) ?? [];
  const appliedIds = new Set(applied.map((item) => item.labelId));
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);
  const results = useMemo(() => {
    if (!query.trim()) return [];
    return (state.library?.labels ?? [])
      .filter((label) => !appliedIds.has(label.id) && labelSearch(label, query))
      .sort((a, b) => Number(normalizeLabelText(b.name).startsWith(normalizeLabelText(query))) - Number(normalizeLabelText(a.name).startsWith(normalizeLabelText(query))) || a.name.localeCompare(b.name))
      .slice(0, 30);
  }, [query, state.library, applied]);
  const exact = (state.library?.labels ?? []).some((label) => normalizeLabelText(label.name) === normalizeLabelText(query));
  // Adding shows at once; state.set undoes it and says so if saving fails.
  const add = (labelId: string) => {
    setFresh((current) => new Set(current).add(labelId));
    setQuery("");
    void state.set(instructionalId, labelId, true);
  };
  const take = (labelId: string) => {
    setLeaving((current) => new Set(current).add(labelId));
    window.setTimeout(() => {
      setLeaving((current) => { const next = new Set(current); next.delete(labelId); return next; });
      setFresh((current) => { const next = new Set(current); next.delete(labelId); return next; });
      void state.set(instructionalId, labelId, false);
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
        <div className="label-editor-add">
          <label className="label-search">
            <Search size={15} />
            <input autoFocus value={query} onChange={(event) => { setQuery(event.target.value); setCreateError(null); }} placeholder="Add an instructor, academy, technique or your own label" aria-label="Add a label" />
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
        <p className="label-editor-footnote"><Sparkles size={13} /> marks labels Rolla applied from the title, folder, video and chapter titles, or transcripts. Hover one to see why. Labels you remove stay removed.</p>
      </div>
    </div>,
    document.body,
  );
}

function LabelForm({ initial, presence, onSave, onCancel }: {
  initial?: LabelDefinition;
  /** Set while the form animates in or out (see usePresence). */
  presence?: PresenceState;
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
      data-presence={presence}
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

/** Placeholder groups of label cards while the library is read. */
function LabelsSkeleton(): ReactElement {
  return (
    <LoadingRegion label="Loading labels" className="labels-groups">
      {[6, 3].map((count, group) => (
        <section key={group} className="labels-group">
          <Skeleton width={140} height={15} style={{ marginBottom: 12 }} />
          <div className="labels-grid">
            {Array.from({ length: count }, (_, index) => (
              <div key={index} className="label-card label-card-skeleton">
                <div className="label-card-head">
                  <Skeleton width="55%" height={14} />
                  <Skeleton width={64} height={10} />
                </div>
                <SkeletonText lines={2} lineHeight={10} gap={6} />
                <Skeleton width={110} height={12} style={{ marginTop: 6 }} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </LoadingRegion>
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

/** The Labels page: browse the whole library, filter it, make and edit your own labels. `embedded`
    draws it as a tab of the Instructionals page, under that page's own header. */
export function LabelsPage({ state, onShowInstructionals, embedded = false }: { state: LabelState; onShowInstructionals: (labelId: string) => void; embedded?: boolean }): ReactElement {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<KindTab>("all");
  const [category, setCategory] = useState<string | null>(null);
  const [usedOnly, setUsedOnly] = useState(true);
  const [creating, setCreating] = useState(false);
  // A fresh form each time it opens, while the last one can still animate out.
  const [createKey, setCreateKey] = useState(0);
  const createForm = usePresence(creating);
  const [editing, setEditing] = useState<string | null>(null);
  // Labels being deleted, shown faded until they go.
  const [deleting, setDeleting] = useState<Set<string>>(() => new Set());
  // The label just made or edited, highlighted for a moment so the eye finds it.
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const highlightTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(highlightTimer.current), []);
  const highlight = (id: string) => {
    setHighlighted(id);
    window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => setHighlighted(null), 1600);
  };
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
  const relabel = () => {
    state.relabel().catch((cause: unknown) => notifyError("Labelling again didn’t finish", cause, { label: "Try again", onAction: relabel }));
  };
  const remove = async (label: LabelDefinition) => {
    if (!(await askPerson({ title: `Delete the label “${label.name}”?`, detail: "It is removed from every instructional.", confirm: "Delete label", danger: true }))) return;
    setDeleting((current) => new Set(current).add(label.id));
    state
      .remove(label.id)
      .catch((cause: unknown) => notifyError(`“${label.name}” wasn’t deleted`, cause))
      .finally(() => setDeleting((current) => { const next = new Set(current); next.delete(label.id); return next; }));
  };
  const actions = (
    <div className="labels-header-actions">
      <button type="button" className="label-secondary" disabled={state.relabelling || !state.library} onClick={relabel} title="Apply labels again to every instructional. Labels you added or removed stay as they are.">
        <RefreshCw size={15} className={state.relabelling ? "spin" : ""} /> {state.relabelling ? "Labelling…" : "Label again"}
      </button>
      <button type="button" className="new" onClick={() => { if (!creating) setCreateKey((key) => key + 1); setCreating(true); setEditing(null); }}>
        <Plus size={16} /> New label
      </button>
    </div>
  );
  return (
    <section className={`labels-page${embedded ? " embedded" : ""}`}>
      {!embedded && <header className="labels-header">
        <div>
          <p className="eyebrow">LIBRARY</p>
          <h1>Labels</h1>
          {state.library ? (
            <p className="fade-in">
              Rolla ships with {labels.filter((label) => label.builtin && label.kind === "instructor").length} instructors,{" "}
              {labels.filter((label) => label.builtin && label.kind === "academy").length} academies and platforms, and{" "}
              {labels.filter((label) => label.builtin && label.kind === "technique").length} techniques, and applies them from titles, chapters and
              transcripts. {used} label{used === 1 ? " is" : "s are"} in use across your instructionals.
            </p>
          ) : (
            <div className="labels-header-skeleton" aria-hidden="true"><SkeletonText lines={2} lineHeight={12} lastWidth="48%" /></div>
          )}
        </div>
        {actions}
      </header>}
      {createForm.mounted && (
        <LabelForm
          key={createKey}
          presence={createForm.state}
          onCancel={() => setCreating(false)}
          onSave={async (input) => { const label = await state.create(input); setCreating(false); setTab("yours"); highlight(label.id); }}
        />
      )}
      {state.error && state.library && <ErrorNotice compact className="labels-refresh-error" title="Labels didn’t refresh" error={state.error} onRetry={() => void state.reload()} retrying={state.loading} />}
      <div className="labels-controls">
        <label className="label-search labels-page-search">
          <Search size={16} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search labels" aria-label="Search labels" />
        </label>
        <div className="phase-filters" aria-label="Filter labels by kind">
          {(["all", "instructor", "academy", "technique", "other", "yours"] as const).map((value) => (
            <button type="button" key={value} className={tab === value ? "selected" : ""} onClick={() => { setTab(value); setCategory(null); }}>
              {{ all: "All", instructor: "Instructors", academy: "Academies", technique: "Techniques", other: "Other", yours: "Made by you" }[value]}
              {state.library ? ` (${tabCount(value)})` : ""}
            </button>
          ))}
        </div>
        <label className="labels-used-toggle">
          <input type="checkbox" checked={usedOnly} onChange={(event) => setUsedOnly(event.target.checked)} /> Only labels in my library
        </label>
        {embedded && actions}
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
      {!state.library ? (
        state.error ? (
          <div className="labels-groups">
            <ErrorNotice title="Labels didn’t load" error={state.error} onRetry={() => void state.reload()} retrying={state.loading} />
          </div>
        ) : <LabelsSkeleton />
      ) : (
        <div className="labels-groups">
          {groups.map((group) => (
            <section key={group.id} className="labels-group">
              <h3>{group.name} <span>{group.labels.length}</span></h3>
              <div className="labels-grid">
                {group.labels.map((label) => {
                  const count = counts.get(label.id) ?? 0;
                  const busy = deleting.has(label.id);
                  return editing === label.id ? (
                    <LabelForm key={label.id} initial={label} presence="entering" onCancel={() => { setEditing(null); highlight(label.id); }} onSave={async (input) => { await state.update(label.id, input); setEditing(null); highlight(label.id); }} />
                  ) : (
                    <article key={label.id} className={`label-card kind-${label.kind}${highlighted === label.id ? " label-card-new" : ""}${busy ? " label-card-deleting" : ""}`} aria-busy={busy || undefined}>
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
                            <button type="button" className="label-icon-button" aria-label={`Edit ${label.name}`} disabled={busy} onClick={() => { setEditing(label.id); setCreating(false); }}><Pencil size={14} /></button>
                            <button type="button" className="label-icon-button danger" aria-label={`Delete ${label.name}`} disabled={busy} onClick={() => void remove(label)}>
                              {busy ? <RefreshCw size={14} className="spin" /> : <Trash2 size={14} />}
                            </button>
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
            <div className="drop-empty search-empty fade-in">
              <Tag size={42} />
              <h2>No matching labels</h2>
              <p>{usedOnly ? "Try another search, or include labels that aren’t in your library yet." : "Try another search or filter."}</p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
