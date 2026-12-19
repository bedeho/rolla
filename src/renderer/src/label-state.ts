// The label library as the app holds it: loaded from the main process, kept up to date
// as it changes, and the filter the library's chosen labels apply. Kept out of labels.tsx
// so that file exports only components and Fast Refresh can update it in place.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LabelAssignment, LabelDefinition, LabelInput, LabelKind, LabelLibrary } from "../../shared/types";
import { matchesLabelFilter } from "../../shared/labels";
import { notifyError } from "./feedback";

export interface LabelState {
  library: LabelLibrary | null;
  byId: Map<string, LabelDefinition>;
  /** Labels shown on each instructional: instructors, then academies, then strongest evidence first. */
  applied: Map<string, LabelAssignment[]>;
  /** Automatic labels someone removed, per instructional. */
  removed: Map<string, LabelAssignment[]>;
  /** Why the library could not be read, when it could not; empty otherwise. */
  error: string;
  /** True while the library is being read for the first time or after a failure. */
  loading: boolean;
  /** Reads the library again, as after a failure. */
  reload(): Promise<void>;
  /**
   * Adds or removes a label on one instructional. Shown at once; if saving fails, the change is
   * undone and a note says so. Never rejects.
   */
  set(instructionalId: string, labelId: string, applied: boolean): Promise<void>;
  create(input: LabelInput): Promise<LabelDefinition>;
  update(id: string, patch: { name?: string; description?: string }): Promise<void>;
  remove(id: string): Promise<void>;
  relabel(): Promise<void>;
  relabelling: boolean;
}

const KIND_ORDER: Record<LabelKind, number> = { instructor: 0, academy: 1, technique: 2, other: 3 };
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error));

/** The library with one label set on or off, as the main process will store it (see Database.setLabel). */
function withLabel(library: LabelLibrary, instructionalId: string, labelId: string, on: boolean): LabelLibrary {
  const status = on ? "user" : "rejected";
  const index = library.assignments.findIndex((item) => item.instructionalId === instructionalId && item.labelId === labelId);
  const assignments = [...library.assignments];
  if (index === -1) assignments.push({ instructionalId, labelId, status, evidence: null, score: on ? 1000 : 0 });
  else {
    const current = assignments[index];
    assignments[index] = { ...current, status, score: on ? Math.max(current.score, 1000) : current.score };
  }
  return { ...library, assignments };
}

/** The library with one instructional's label put back as it was before an optimistic change. */
function restoreLabel(library: LabelLibrary, instructionalId: string, labelId: string, before: LabelAssignment | undefined): LabelLibrary {
  const others = library.assignments.filter((item) => !(item.instructionalId === instructionalId && item.labelId === labelId));
  return { ...library, assignments: before ? [...others, before] : others };
}

export function useLabels(): LabelState {
  const [library, setLibrary] = useState<LabelLibrary | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [relabelling, setRelabelling] = useState(false);
  // Label changes still being saved. A read of the library that lands meanwhile would undo
  // them on screen, so it is dropped: the save's own answer brings the library up to date.
  const pendingWrites = useRef(0);
  const latestWrite = useRef(0);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await window.rolla.labels.library();
      if (pendingWrites.current === 0) setLibrary(next);
      setError("");
    } catch (cause) {
      setError(message(cause));
    } finally {
      setLoading(false);
    }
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
  const set = async (instructionalId: string, labelId: string, on: boolean): Promise<void> => {
    const before = library?.assignments.find((item) => item.instructionalId === instructionalId && item.labelId === labelId);
    const write = ++latestWrite.current;
    pendingWrites.current += 1;
    setLibrary((current) => (current ? withLabel(current, instructionalId, labelId, on) : current));
    try {
      const next = await window.rolla.labels.set(instructionalId, labelId, on);
      // A later change's answer carries this one too; applying this older answer would flicker.
      if (write === latestWrite.current) setLibrary(next);
    } catch (cause) {
      setLibrary((current) => (current ? restoreLabel(current, instructionalId, labelId, before) : current));
      const name = byId.get(labelId)?.name;
      notifyError(on ? `${name ? `“${name}”` : "The label"} wasn’t added` : `${name ? `“${name}”` : "The label"} wasn’t removed`, cause, {
        label: "Try again",
        onAction: () => void set(instructionalId, labelId, on),
      });
    } finally {
      pendingWrites.current -= 1;
    }
  };
  return {
    library, byId, applied, removed, error, loading, relabelling,
    reload: load,
    set,
    create: async (input) => { const label = await window.rolla.labels.create(input); await load(); return label; },
    update: async (id, patch) => { await window.rolla.labels.update(id, patch); await load(); },
    remove: async (id) => { await window.rolla.labels.delete(id); await load(); },
    relabel: async () => {
      setRelabelling(true);
      try { setLibrary(await window.rolla.labels.relabel()); } finally { setRelabelling(false); }
    },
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
