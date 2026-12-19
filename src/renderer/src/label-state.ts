// The label library as the app holds it: loaded from the main process, kept up to date
// as it changes, and the filter the library's chosen labels apply. Kept out of labels.tsx
// so that file exports only components and Fast Refresh can update it in place.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary } from "../../shared/types";
import { matchesLabelFilter } from "../../shared/labels";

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
