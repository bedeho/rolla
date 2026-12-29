// What can be done to a chart someone is editing. Each gives back a new chart and leaves the old one as
// it was, which is what undoing goes back to. Where things then go is worked out in arrange.ts.
import type { AgentChart, ChartAction, ChartGroup, ChartJunction, ChartState, ShownChart } from "../../../shared/agent-chart";
import { normalizeLabelText } from "../../../shared/labels";
import type { Point } from "./layout";

const fresh = (kind: "s" | "q" | "a" | "g") => `${kind}-${crypto.randomUUID().slice(0, 8)}`;
const change = (shown: ShownChart, patch: Partial<AgentChart>): ShownChart => ({ ...shown, chart: { ...shown.chart, ...patch } });
const put = (shown: ShownChart, boxes: Record<string, Point>): ShownChart => ({ ...shown, drawing: { direction: "DOWN", lines: {}, ...shown.drawing, boxes: { ...shown.drawing?.boxes, ...boxes } } });

/** A chart with one position to begin from. */
export const blankChart = (): ShownChart => ({
  version: 1, videos: {},
  chart: { title: "", summary: "", players: { you: "", they: "" }, states: [{ id: "s-1", name: "Starting position", description: "", kind: "initial", you: "", they: "", places: [] }], junctions: [], actions: [], groups: [], left_out: [], doubts: [] },
  drawing: { direction: "DOWN", boxes: { "s-1": [0, 0] }, lines: {} },
});

export const NEW_NAME = { state: "New position", junction: "New question", action: "New move" };

/** `at` is its top left corner. */
export function addNode(shown: ShownChart, kind: "state" | "junction", at: Point): { shown: ShownChart; id: string } {
  const { chart } = shown;
  if (kind === "junction") {
    const junction: ChartJunction = { id: fresh("q"), name: NEW_NAME.junction, decided_by: "they", places: [] };
    return { shown: put(change(shown, { junctions: [...chart.junctions, junction] }), { [junction.id]: at }), id: junction.id };
  }
  const state: ChartState = { id: fresh("s"), name: NEW_NAME.state, description: "", kind: chart.states.length ? "middle" : "initial", you: "", they: "", places: [] };
  return { shown: put(change(shown, { states: [...chart.states, state] }), { [state.id]: at }), id: state.id };
}

export function connect(shown: ShownChart, from: string, to: string): { shown: ShownChart; id: string } {
  const action: ChartAction = { id: fresh("a"), name: NEW_NAME.action, actor: "you", from, to, condition: null, notes: [] };
  return { shown: change(shown, { actions: [...shown.chart.actions, action] }), id: action.id };
}

export const setState = (shown: ShownChart, id: string, patch: Partial<ChartState>): ShownChart => change(shown, { states: shown.chart.states.map((state) => (state.id === id ? { ...state, ...patch } : state)) });
export const setJunction = (shown: ShownChart, id: string, patch: Partial<ChartJunction>): ShownChart => change(shown, { junctions: shown.chart.junctions.map((junction) => (junction.id === id ? { ...junction, ...patch } : junction)) });
export function setAction(shown: ShownChart, id: string, patch: Partial<ChartAction>): ShownChart {
  const next = change(shown, { actions: shown.chart.actions.map((action) => (action.id === id ? { ...action, ...patch } : action)) });
  if (!next.drawing || !(patch.from || patch.to)) return next;
  // Between other boxes, its words belong somewhere else.
  const boxes = { ...next.drawing.boxes };
  delete boxes[id];
  return { ...next, drawing: { ...next.drawing, boxes } };
}

/** What marks the beginning, and an end with who has won there. */
export const setKind = (shown: ShownChart, id: string, kind: ChartState["kind"], winner: "you" | "they" | "open" = "you"): ShownChart =>
  change(shown, { states: shown.chart.states.map((state) => {
    if (state.id !== id) return state;
    const { outcome, ...rest } = state;
    return kind === "terminal" ? { ...rest, kind, outcome: { type: outcome?.type ?? "position", winner } } : { ...rest, kind };
  }) });

export const moveBoxes = (shown: ShownChart, boxes: Record<string, Point>): ShownChart => put(shown, boxes);

// ---------- Clips ----------

/** The short name a video goes by in this chart, and the videos with it among them. */
function named(videos: ShownChart["videos"], video: { id: string; title: string }): [name: string, videos: ShownChart["videos"]] {
  const known = Object.keys(videos).find((key) => videos[key].id === video.id);
  if (known) return [known, videos];
  let number = Object.keys(videos).length + 1;
  while (videos[`v${number}`]) number++;
  return [`v${number}`, { ...videos, [`v${number}`]: video }];
}
/** Without the videos nothing in the chart is from any more: a PDF names the ones it has. */
function usedVideos(shown: ShownChart): ShownChart {
  const { states, junctions, actions, left_out } = shown.chart;
  const used = new Set([...states.flatMap((state) => [state.introduced, state.picture]), ...junctions.map((junction) => junction.picture), ...actions.flatMap((action) => [action.shown, action.preview]), ...left_out.map((item) => item.where)].flatMap((clip) => clip?.video ?? []));
  return { ...shown, videos: Object.fromEntries(Object.entries(shown.videos).filter(([name]) => used.has(name))) };
}

/** What a clip that was picked by its first moment lasts, in seconds. */
const CLIP_LENGTH = 10;
/** Gives a position or an action another clip, or none. A position's picture goes with it. */
export function setClip(shown: ShownChart, id: string, moment: { videoId: string; title: string; at: number } | null): ShownChart {
  const [video, videos] = moment ? named(shown.videos, { id: moment.videoId, title: moment.title }) : ["", shown.videos];
  const clip = moment ? { video, start: moment.at, duration: CLIP_LENGTH } : undefined;
  return usedVideos(change({ ...shown, videos }, {
    states: shown.chart.states.map((state) => (state.id === id ? without({ ...state, introduced: clip, picture: moment ? { video, at: moment.at } : undefined }) : state)),
    actions: shown.chart.actions.map((action) => (action.id === id ? without({ ...action, shown: clip, preview: clip }) : action)),
  }));
}
/** Another picture of the same position. */
export function setPicture(shown: ShownChart, id: string, moment: { videoId: string; title: string; at: number }): ShownChart {
  const [video, videos] = named(shown.videos, { id: moment.videoId, title: moment.title });
  return usedVideos(setState({ ...shown, videos }, id, { picture: { video, at: moment.at } }));
}
/** Without what is undefined, as it is once it has been kept. */
const without = <T extends object>(item: T): T => Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as T;

// ---------- Groups ----------

/** Puts positions in a group, or in none, and takes them out of the ones they were in. */
export function setGroup(shown: ShownChart, ids: ReadonlySet<string>, group: string | null): ShownChart {
  const { states, groups } = shown.chart;
  const moved = states.filter((state) => ids.has(state.id)).map((state) => state.id);
  return change(shown, { groups: withoutEmpty(groups.map((item) => {
    const members = item.members.filter((member) => !moved.includes(member));
    return { ...item, members: item.id === group ? [...members, ...moved] : members };
  })) });
}
export function addGroup(shown: ShownChart, ids: ReadonlySet<string>): { shown: ShownChart; id: string } {
  const group: ChartGroup = { id: fresh("g"), name: "New group", members: [] };
  // First, so that its positions are its own and not an older group's around it.
  return { shown: setGroup(change(shown, { groups: [group, ...shown.chart.groups] }), ids, group.id), id: group.id };
}
export const nameGroup = (shown: ShownChart, id: string, name: string): ShownChart => change(shown, { groups: shown.chart.groups.map((group) => (group.id === id ? { ...group, name } : group)) });

// ---------- Deleting ----------

/** Without these, the actions that began or ended in them, and the groups that leaves with fewer than two. */
export function remove(shown: ShownChart, ids: ReadonlySet<string>): ShownChart {
  const { chart } = shown;
  const left = <T extends { id: string }>(list: T[]) => list.filter((item) => !ids.has(item.id));
  return usedVideos(change(shown, {
    states: left(chart.states), junctions: left(chart.junctions),
    actions: left(chart.actions).filter((action) => !ids.has(action.from) && !ids.has(action.to)),
    groups: withoutEmpty(chart.groups.map((group) => ({ ...group, members: group.members.filter((member) => !ids.has(member)) }))),
  }));
}
function withoutEmpty(groups: ChartGroup[]): ChartGroup[] {
  const small = new Set(groups.filter((group) => !group.members.length || (group.members.length === 1 && !groups.some(({ id }) => id === group.members[0]))).map((group) => group.id));
  return small.size ? withoutEmpty(groups.filter((group) => !small.has(group.id)).map((group) => ({ ...group, members: group.members.filter((member) => !small.has(member)) }))) : groups;
}

// ---------- Copying ----------

/** Some of a chart, or all of it, to be put in this chart again or in another. */
export type Piece = Required<Pick<ShownChart, "videos" | "drawing">> & Pick<AgentChart, "states" | "junctions" | "actions" | "groups">;

/** The boxes picked, the actions between them, and the groups that are whole. Null when no box was picked. */
export function pieceOf({ chart, videos, drawing }: ShownChart, ids: ReadonlySet<string>): Piece | null {
  const [states, junctions] = [chart.states.filter((state) => ids.has(state.id)), chart.junctions.filter((junction) => ids.has(junction.id))];
  if (!states.length && !junctions.length) return null;
  const actions = chart.actions.filter((action) => ids.has(action.from) && ids.has(action.to));
  const kept = new Set([...states, ...junctions].map((node) => node.id));
  for (let more = true; more;) {
    more = false;
    for (const group of chart.groups) if (!kept.has(group.id) && group.members.length && group.members.every((member) => kept.has(member))) { kept.add(group.id); more = true; }
  }
  for (const action of actions) { kept.add(action.id); kept.add(`${action.id}:in`); kept.add(`${action.id}:out`); }
  const of = <T,>(record: Record<string, T> = {}) => Object.fromEntries(Object.entries(record).filter(([id]) => kept.has(id)));
  return { states, junctions, actions, groups: chart.groups.filter((group) => kept.has(group.id)), videos, drawing: { direction: drawing?.direction ?? "DOWN", boxes: of(drawing?.boxes), lines: of(drawing?.lines) } };
}

/** A box of a piece and the one with the same name in the chart it is put in. */
export interface Twin { id: string; here: string; name: string }
export function twinsOf({ chart }: ShownChart, piece: Piece): Twin[] {
  const twins = <T extends { id: string; name: string }>(theirs: T[], ours: T[]) => {
    const free = new Map(ours.filter(({ name }) => !Object.values(NEW_NAME).includes(name)).reverse().map((item) => [normalizeLabelText(item.name), item.id]));
    return theirs.flatMap(({ id, name }) => {
      const key = normalizeLabelText(name);
      const here = key && free.get(key);
      free.delete(key);
      return here ? [{ id, here, name }] : [];
    });
  };
  return [...twins(piece.states, chart.states), ...twins(piece.junctions, chart.junctions)];
}

/**
 * Puts a piece in a chart, moved by `by`. `ids` are what its boxes are called there. `joins`: boxes of the
 * piece that are a box of the chart instead, which stays as it is and gets their arrows.
 */
export function putIn(shown: ShownChart, piece: Piece, by: Point, joins: ReadonlyMap<string, string> = new Map()): { shown: ShownChart; ids: string[] } {
  const { chart } = shown;
  let { videos } = shown;
  // The short names (v1, v2) mean other videos in another chart.
  const video = (name: string): string => {
    const [here, all] = named(videos, piece.videos[name] ?? { id: "", title: "" });
    videos = all;
    return here;
  };
  const moment = <T extends { video: string }>(clip: T): T => ({ ...clip, video: video(clip.video) });
  const names = new Map<string, string>([
    ...piece.states.map((state) => [state.id, fresh("s")] as const), ...piece.junctions.map((junction) => [junction.id, fresh("q")] as const),
    ...piece.actions.map((action) => [action.id, fresh("a")] as const), ...piece.groups.map((group) => [group.id, fresh("g")] as const),
  ]);
  const name = (id: string) => joins.get(id) ?? names.get(id)!;
  const own = <T extends { id: string }>(list: T[]) => list.filter((item) => !joins.has(item.id));
  // Between two joined boxes the same move can be there already.
  const known = new Set(chart.actions.map((action) => JSON.stringify([action.from, action.to, action.actor, normalizeLabelText(action.name)])));
  const added = piece.actions.filter((action) => !(joins.has(action.from) && joins.has(action.to) && known.has(JSON.stringify([name(action.from), name(action.to), action.actor, normalizeLabelText(action.name)]))));
  const states = own(piece.states).map((state): ChartState => ({ ...state, id: name(state.id), ...(state.introduced && { introduced: moment(state.introduced) }), ...(state.picture && { picture: moment(state.picture) }) }));
  const junctions = own(piece.junctions).map((junction): ChartJunction => ({ ...junction, id: name(junction.id), ...(junction.picture && { picture: moment(junction.picture) }) }));
  const actions = added.map((action): ChartAction => ({ ...action, id: name(action.id), from: name(action.from), to: name(action.to), ...(action.shown && { shown: moment(action.shown) }), ...(action.preview && { preview: moment(action.preview) }) }));
  const groups = withoutEmpty(piece.groups.map((group) => ({ ...group, id: name(group.id), members: group.members.filter((member) => !joins.has(member)).map(name) })));
  // The words of a move between two joined boxes belong between those, and not where they were.
  const stay = new Set([...own(piece.states), ...own(piece.junctions), ...added.filter((action) => !(joins.has(action.from) && joins.has(action.to)))].map((item) => item.id));
  const placed = <T,>(record: Record<string, T>) => Object.entries(record).filter(([id]) => stay.has(id.split(":")[0]));
  const shift = ([x, y]: Point): Point => [x + by[0], y + by[1]];
  const next = change({ ...shown, videos }, { states: [...chart.states, ...states], junctions: [...chart.junctions, ...junctions], actions: [...chart.actions, ...actions], groups: [...chart.groups, ...groups] });
  return {
    shown: { ...next, drawing: {
      direction: shown.drawing?.direction ?? "DOWN",
      boxes: { ...shown.drawing?.boxes, ...Object.fromEntries(placed(piece.drawing.boxes).map(([id, at]) => [name(id), shift(at)])) },
      lines: { ...shown.drawing?.lines, ...Object.fromEntries(placed(piece.drawing.lines).map(([id, line]) => { const [action, end] = id.split(":"); return [`${name(action)}:${end}`, line.map(shift)]; })) },
    } },
    ids: [...states, ...junctions].map((node) => node.id),
  };
}

// ---------- Undoing ----------

const MOST_STEPS = 200;
export interface History<T> { past: T[]; now: T; future: T[]; /** What the last step was, while more of the same still belongs to it. */ tag: string | null }
export const begun = <T,>(now: T): History<T> => ({ past: [], now, future: [], tag: null });
/** One more step. Steps with the same tag, such as the letters of a name, are undone together. */
export const step = <T,>(history: History<T>, now: T, tag: string | null = null): History<T> =>
  tag !== null && tag === history.tag ? { ...history, now, future: [] } : { past: [...history.past, history.now].slice(-MOST_STEPS), now, future: [], tag };
export const undone = <T,>({ past, now, future }: History<T>): History<T> | null => (past.length ? { past: past.slice(0, -1), now: past[past.length - 1], future: [now, ...future], tag: null } : null);
export const redone = <T,>({ past, now, future }: History<T>): History<T> | null => (future.length ? { past: [...past, now], now: future[0], future: future.slice(1), tag: null } : null);
