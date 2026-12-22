// The Instructionals page's browse rail: the library's views, then its
// instructors, academies and technique areas with how many instructionals each has.
// Its sections and the entries in them can be dragged into another order (or moved
// with Alt and the arrow keys), which is kept between launches.

import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { ChevronRight, GripVertical } from "lucide-react";
import type { LabelDefinition } from "../../shared/types";
import { arrange, EMPTY_RAIL_ORDER, isCustomRailOrder, parseRailOrder, RAIL_SECTIONS, reorder, type RailOrder } from "../../shared/rail-order";
import type { LabelState } from "./label-state";
import { Skeleton } from "./feedback-ui";
import "./library-browse.css";

/**
 * What the page lists: shelves for the person watching (home), everything, what was watched with the
 * latest first, what is like it, the newest first, the favourites, or those without videos.
 */
export type LibraryView = "home" | "all" | "watched" | "suggested" | "recent" | "favourites" | "empty";

const RAIL_ORDER_KEY = "rolla-library-rail";
const SECTIONS = "sections";
const REORDER_HINT = "Drag to reorder, or press Alt with the up or down arrow";

/** What makes an element one of a list that can be dragged into another order. */
interface Sortable {
  className: string;
  draggable: true;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}
/** `ids` is the list in its automatic order; `list` names it in the saved order. */
type MakeSortable = (list: string, id: string, ids: string[]) => Sortable;

function Row({ name, count, selected, nested, appear, title, icon, sortable, onClick }: {
  name: string;
  count?: number;
  selected: boolean;
  nested?: boolean;
  /** Slides in when it mounts: a row a "Show all" or an opened area just revealed. */
  appear?: boolean;
  title?: string;
  icon?: ReactNode;
  sortable?: Sortable;
  onClick: () => void;
}): ReactElement {
  const { className, ...drag } = sortable ?? { className: "" };
  return (
    <button type="button" className={`rail-row${selected ? " selected" : ""}${nested ? " nested" : ""}${appear ? " appear" : ""}${className}`} aria-pressed={selected} title={title} onClick={onClick} {...drag}>
      {icon}
      <span>{name}</span>
      {count !== undefined && <b>{count}</b>}
    </button>
  );
}

/** A list of labels: the first few, then the rest behind "Show all". */
function LabelRows({ list, labels, pinned, counts, selected, onToggle, limit, nested, sortable }: {
  /** The list's name in the saved order. */
  list: string;
  /** In the automatic order: the most used first. */
  labels: LabelDefinition[];
  pinned: string[];
  counts: Map<string, number>;
  selected: string[];
  onToggle: (labelId: string) => void;
  limit: number;
  nested?: boolean;
  sortable: MakeSortable;
}): ReactElement {
  const [all, setAll] = useState(false);
  const ids = labels.map((label) => label.id);
  const byId = new Map(labels.map((label) => [label.id, label]));
  const arranged = arrange(ids, pinned).map((id) => byId.get(id)!);
  const shown = all ? arranged : arranged.filter((label, index) => index < limit || selected.includes(label.id));
  return (
    <>
      {shown.map((label, index) => (
        <Row
          key={label.id}
          name={label.name}
          count={counts.get(label.id) ?? 0}
          selected={selected.includes(label.id)}
          nested={nested}
          appear={nested || index >= limit}
          title={[label.description, REORDER_HINT].filter(Boolean).join("\n")}
          sortable={sortable(list, label.id, ids)}
          onClick={() => onToggle(label.id)}
        />
      ))}
      {labels.length > limit && (
        <button type="button" className={`rail-more${nested ? " nested" : ""}`} onClick={() => setAll((value) => !value)}>
          {all ? "Show fewer" : `Show all ${labels.length}`}
        </button>
      )}
    </>
  );
}

export function LibraryRail({ labels, scope, total, watchedCount, suggestions, favouriteCount, emptyCount, view, onView, selected, onToggleLabel, area, onArea, onReset }: {
  labels: LabelState;
  /** Instructionals the search and view leave, for the counts. */
  scope: string[];
  total: number;
  /** Instructionals opened or watched; with none there is no Home. */
  watchedCount: number;
  /** Whether there is anything to suggest. */
  suggestions: boolean;
  favouriteCount: number;
  /** Instructionals without videos. */
  emptyCount: number;
  view: LibraryView;
  onView: (view: LibraryView) => void;
  /** The label filter. */
  selected: string[];
  onToggleLabel: (labelId: string) => void;
  /** The technique area filter: a category id. */
  area: string | null;
  onArea: (area: string | null) => void;
  /** Back to the whole library: no view, labels or area. */
  onReset: () => void;
}): ReactElement {
  const [order, setOrder] = useState<RailOrder>(() => parseRailOrder(window.localStorage.getItem(RAIL_ORDER_KEY)));
  const save = (next: RailOrder) => {
    if (isCustomRailOrder(next)) window.localStorage.setItem(RAIL_ORDER_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(RAIL_ORDER_KEY);
    setOrder(next);
  };
  // What is being dragged, and where it would land. The ref is for the handlers, which
  // must not wait for a render; the state is for showing it.
  const dragged = useRef<{ list: string; id: string } | null>(null);
  const [dragging, setDragging] = useState<{ list: string; id: string } | null>(null);
  const [target, setTarget] = useState<{ list: string; id: string; place: "before" | "after" } | null>(null);
  const sectionIds = [...RAIL_SECTIONS] as string[];
  const pinnedIn = (list: string) => (list === SECTIONS ? arrange(sectionIds, order.sections) : order.pinned[list] ?? []);
  const move = (list: string, ids: string[], id: string, to: string, place: "before" | "after") => {
    const next = reorder(ids, pinnedIn(list), id, to, place);
    save(list === SECTIONS ? { ...order, sections: next } : { ...order, pinned: { ...order.pinned, [list]: next } });
  };
  const endDrag = () => {
    dragged.current = null;
    setDragging(null);
    setTarget(null);
  };
  const placeOf = (event: DragEvent<HTMLElement>): "before" | "after" => {
    const box = event.currentTarget.getBoundingClientRect();
    return event.clientY < box.top + box.height / 2 ? "before" : "after";
  };
  const sortable: MakeSortable = (list, id, ids) => ({
    className: `${dragging?.list === list && dragging.id === id ? " dragging" : ""}${target?.list === list && target.id === id ? ` drop-${target.place}` : ""}`,
    draggable: true,
    onDragStart: (event) => {
      event.stopPropagation();
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-rolla-rail", id);
      dragged.current = { list, id };
      setDragging({ list, id });
    },
    onDragEnd: endDrag,
    // Entries take entries of their own list and sections take sections; anything else passes through.
    onDragOver: (event) => {
      if (dragged.current?.list !== list) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "move";
      const place = placeOf(event);
      setTarget((current) => (current?.list === list && current.id === id && current.place === place ? current : { list, id, place }));
    },
    onDrop: (event) => {
      const from = dragged.current;
      if (from?.list !== list) return;
      event.preventDefault();
      event.stopPropagation();
      move(list, ids, from.id, id, placeOf(event));
      endDrag();
    },
    onKeyDown: (event) => {
      if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      const shown = arrange(ids, pinnedIn(list));
      const neighbour = shown[shown.indexOf(id) + (event.key === "ArrowUp" ? -1 : 1)];
      if (neighbour) move(list, ids, id, neighbour, event.key === "ArrowUp" ? "before" : "after");
    },
  });

  const { counts, areaCounts } = useMemo(() => {
    const byLabel = new Map<string, number>();
    const byArea = new Map<string, number>();
    for (const id of scope) {
      const areas = new Set<string>();
      for (const item of labels.applied.get(id) ?? []) {
        byLabel.set(item.labelId, (byLabel.get(item.labelId) ?? 0) + 1);
        const label = labels.byId.get(item.labelId);
        if (label?.kind === "technique" && label.category) areas.add(label.category);
      }
      for (const category of areas) byArea.set(category, (byArea.get(category) ?? 0) + 1);
    }
    return { counts: byLabel, areaCounts: byArea };
  }, [scope, labels.applied, labels.byId]);
  const used = useMemo(
    () =>
      (labels.library?.labels ?? [])
        .filter((label) => counts.get(label.id) || selected.includes(label.id))
        .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.name.localeCompare(b.name)),
    [labels.library, counts, selected],
  );
  const instructors = used.filter((label) => label.kind === "instructor");
  const academies = used.filter((label) => label.kind === "academy");
  const own = used.filter((label) => label.kind === "other" || (label.kind === "technique" && !label.category));
  const areas = (labels.library?.categories ?? []).filter((category) => areaCounts.get(category.id) || category.id === area);
  const areaIds = areas.map((category) => category.id);
  const areaById = new Map(areas.map((category) => [category.id, category]));
  const unfiltered = view === "all" && !selected.length && !area;
  // Sections with nothing in them are not shown, and keep their place for when they are.
  const shownSections = arrange(sectionIds, order.sections).filter((id) => ({ instructor: instructors, academy: academies, area: areas, own })[id]?.length);

  const heading = (id: string, name: string, count?: number) => {
    const { className, ...drag } = sortable(SECTIONS, id, shownSections);
    // The whole section is where a dragged section lands; its heading is what is dragged.
    return {
      section: { className: `rail-section${className}`, onDragOver: drag.onDragOver, onDrop: drag.onDrop },
      title: (
        <h4 tabIndex={0} title={REORDER_HINT} draggable onDragStart={drag.onDragStart} onDragEnd={drag.onDragEnd} onKeyDown={drag.onKeyDown}>
          <GripVertical size={12} aria-hidden="true" />
          <span>{name}</span>
          {count !== undefined && <span>{count}</span>}
        </h4>
      ),
    };
  };
  const labelSection = (id: string, name: string, list: LabelDefinition[], limit: number) => {
    if (!list.length) return null;
    const { section, title } = heading(id, name, list.length);
    return (
      <div key={id} {...section}>
        {title}
        <LabelRows list={id} labels={list} pinned={order.pinned[id] ?? []} counts={counts} selected={selected} onToggle={onToggleLabel} limit={limit} sortable={sortable} />
      </div>
    );
  };
  const areaSection = () => {
    if (!areas.length) return null;
    const { section, title } = heading("area", "Technique areas");
    return (
      <div key="area" {...section}>
        {title}
        {arrange(areaIds, order.pinned.areas ?? []).map((id) => {
          const category = areaById.get(id)!;
          const open = id === area;
          return (
            <div key={id} className="rail-area">
              <Row
                name={category.name}
                count={areaCounts.get(id) ?? 0}
                selected={open}
                icon={<ChevronRight size={13} className={`rail-chevron${open ? " open" : ""}`} />}
                title={`${open ? "" : `Show instructionals on ${category.name.toLocaleLowerCase()}, and the techniques in it\n`}${REORDER_HINT}`}
                sortable={sortable("areas", id, areaIds)}
                onClick={() => onArea(open ? null : id)}
              />
              {open && (
                <LabelRows
                  list={`area:${id}`}
                  labels={used.filter((label) => label.kind === "technique" && label.category === id)}
                  pinned={order.pinned[`area:${id}`] ?? []}
                  counts={counts}
                  selected={selected}
                  onToggle={onToggleLabel}
                  limit={8}
                  nested
                  sortable={sortable}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  };
  const sections: Record<string, () => ReactElement | null> = {
    instructor: () => labelSection("instructor", "Instructors", instructors, 6),
    academy: () => labelSection("academy", "Academies", academies, 4),
    area: areaSection,
    own: () => labelSection("own", "Your labels", own, 6),
  };
  return (
    <nav className="library-rail" aria-label="Browse instructionals">
      <h4>Library</h4>
      {watchedCount > 0 && <Row name="Home" selected={view === "home"} title="What you’re watching, and what to watch next" onClick={() => onView("home")} />}
      <Row name="All instructionals" count={total} selected={unfiltered} onClick={onReset} />
      {watchedCount > 0 && <Row name="Recently watched" count={watchedCount} selected={view === "watched"} onClick={() => onView(view === "watched" ? "all" : "watched")} />}
      {suggestions && <Row name="Suggested" selected={view === "suggested"} title="Like what you’ve been watching" onClick={() => onView(view === "suggested" ? "all" : "suggested")} />}
      <Row name="Recently added" selected={view === "recent"} onClick={() => onView(view === "recent" ? "all" : "recent")} />
      <Row name="Favourites" count={favouriteCount} selected={view === "favourites"} title="The instructionals you starred" onClick={() => onView(view === "favourites" ? "all" : "favourites")} />
      {(emptyCount > 0 || view === "empty") && <Row name="Empty" count={emptyCount} selected={view === "empty"} onClick={() => onView(view === "empty" ? "all" : "empty")} />}
      {shownSections.map((id) => sections[id]())}
      {isCustomRailOrder(order) && (
        <button type="button" className="rail-reset" title="Put the sections and their entries back in the automatic order: most instructionals first" onClick={() => save(EMPTY_RAIL_ORDER)}>
          Reset order
        </button>
      )}
    </nav>
  );
}

/** The rail's shape while the library is first read: a few gray rows under its headings. */
export function LibraryRailSkeleton(): ReactElement {
  const rows = (widths: number[]) =>
    widths.map((width, index) => (
      <span key={index} className="rail-skeleton-row">
        <Skeleton width={`${width}%`} height={12} />
        <Skeleton width={18} height={10} />
      </span>
    ));
  return (
    <nav className="library-rail library-rail-skeleton" aria-hidden="true">
      <h4>Library</h4>
      {rows([62, 48])}
      <Skeleton className="rail-skeleton-heading" width={84} height={10} />
      {rows([70, 54, 66, 46, 58])}
      <Skeleton className="rail-skeleton-heading" width={110} height={10} />
      {rows([52, 64, 44])}
    </nav>
  );
}
