// What is drawn of a chart: all of it, what follows from one position, or one position with the ways
// in and out of it; with some groups closed into one box each. Nothing here changes the chart itself.
import type { AgentChart, ChartAction, ChartPlayer } from "../../../shared/agent-chart";

export type Mark = "start" | "won" | "lost" | "open";
export interface DrawnNode {
  id: string;
  kind: "state" | "junction" | "group";
  name: string;
  mark: Mark | null;
  /** Other ways to get here, in the coach's words. */
  ways: string[];
  /** The positions a closed group stands for. */
  members: string[];
  /** Has a clip. */
  plays: boolean;
  /** Has a moment of video to show. */
  pictured: boolean;
}
export interface DrawnAction {
  id: string;
  from: string;
  to: string;
  /** "many": several actions of a closed group, drawn as one. */
  by: ChartPlayer | "many";
  when: ChartAction["condition"];
  does: string;
  /** What stands where the condition would, for an action without one. */
  calm: string | null;
  /** The actions of the chart it stands for. */
  items: string[];
  /** Has a clip. */
  plays: boolean;
}
/** What is done unless something else calls for another action, and so drawn apart from those. */
export const isDefault = ({ calm }: Pick<DrawnAction, "calm">): boolean => calm === "By default" || calm === "Otherwise";
export interface DrawnGroup { id: string; name: string; members: string[] }
export interface Graph {
  nodes: DrawnNode[];
  actions: DrawnAction[];
  /** Open groups, drawn as a frame around their positions. */
  frames: DrawnGroup[];
  /** What stands for a position or an action that is folded away. */
  stands: Map<string, string>;
}

/** What of the chart to draw: all of it, all that follows from a position, or the position with what leads to it and what it leads to. */
export type Part = { of: "all" } | { of: "after" | "around"; id: string };
export interface Look {
  part: Part;
  closed: boolean;
  /** Groups turned the other way than `closed` says. */
  turned: ReadonlySet<string>;
  loops: boolean;
}

export const isLoop = (action: Pick<ChartAction, "from" | "to">): boolean => action.from === action.to;

/** The chart's groups as they can be drawn: positions only, each in one group, and never a group of one. */
export function groupsOf(chart: AgentChart): DrawnGroup[] {
  const states = new Set(chart.states.map((state) => state.id));
  const byId = new Map(chart.groups.map((group) => [group.id, group]));
  const inside = (id: string, seen: ReadonlySet<string>): string[] => {
    const group = byId.get(id);
    if (states.has(id)) return [id];
    return group && !seen.has(id) ? group.members.flatMap((member) => inside(member, new Set([...seen, id]))) : [];
  };
  const taken = new Set<string>();
  return chart.groups.flatMap(({ id, name }) => {
    const members = [...new Set(inside(id, new Set()))].filter((member) => !taken.has(member));
    if (members.length < 2) return [];
    members.forEach((member) => taken.add(member));
    return [{ id, name, members }];
  });
}

/** The positions the chart starts in. */
export const startsOf = (chart: AgentChart): AgentChart["states"] => chart.states.filter((state) => state.kind === "initial");

/** An arrow with an end that does not exist cannot be drawn. */
export function drawableActions(chart: AgentChart): ChartAction[] {
  const ids = new Set([...chart.states, ...chart.junctions].map((node) => node.id));
  return chart.actions.filter((action) => ids.has(action.from) && ids.has(action.to));
}

function partOf(chart: AgentChart, all: ChartAction[], { part, loops }: Look): { ids: Set<string>; actions: ChartAction[] } {
  const actions = loops ? all : all.filter((action) => !isLoop(action));
  if (part.of === "all") return { ids: new Set([...chart.states, ...chart.junctions].map((node) => node.id)), actions };
  const junctions = new Set(chart.junctions.map((junction) => junction.id));
  const ids = new Set([part.id]);
  // Around one position, only a question is gone on from: its answers are part of the choice.
  const passed = new Set([part.id]);
  for (const id of ids) {
    if (part.of === "around" && id !== part.id && !junctions.has(id)) continue;
    passed.add(id);
    for (const action of actions) if (action.from === id) ids.add(action.to);
  }
  const kept = new Set(actions.filter((action) => passed.has(action.from)));
  if (part.of === "around") {
    // The same the other way: a question that leads here comes with how it is reached.
    const reached = new Set([part.id]);
    for (const id of reached) for (const action of actions) {
      if (action.to !== id) continue;
      kept.add(action);
      ids.add(action.from);
      if (junctions.has(action.from)) reached.add(action.from);
    }
  }
  return { ids, actions: actions.filter((action) => kept.has(action)) };
}

export function graphOf(chart: AgentChart, look: Look): Graph {
  const all = drawableActions(chart);
  const { ids, actions } = partOf(chart, all, look);
  const junctions = new Set(chart.junctions.map((junction) => junction.id));
  // One move of yours without a condition is the default. With several the coach gives no rule.
  const plain = (action: ChartAction) => action.actor === "you" && !action.condition && !junctions.has(action.from);
  const calm = (action: ChartAction) => action.condition ? null
    : junctions.has(action.from) ? "Otherwise"
      : !plain(action) ? null
        : all.filter((other) => plain(other) && other.from === action.from).length > 1 ? "Your choice" : "By default";

  const root = look.part.of === "all" ? null : look.part.id;
  const groups = look.part.of === "around" ? [] : groupsOf(chart)
    // The position it all starts from stands outside its group, or it would be hidden.
    .map((group) => ({ ...group, members: group.members.filter((member) => ids.has(member) && member !== root) }))
    .filter((group) => group.members.length > 1);
  const closed = groups.filter((group) => look.closed !== look.turned.has(group.id));
  const stands = new Map(closed.flatMap((group) => group.members.map((member) => [member, group.id] as const)));

  const markOf = (state: AgentChart["states"][number]): Mark | null =>
    state.kind === "initial" ? "start" : state.kind === "middle" ? null : state.outcome?.winner === "they" ? "lost" : state.outcome?.winner === "open" ? "open" : "won";
  const marks = new Map(chart.states.map((state) => [state.id, markOf(state)]));
  const nodes: DrawnNode[] = [
    ...closed.map((group): DrawnNode => ({ ...group, kind: "group", mark: group.members.some((member) => marks.get(member) === "start") ? "start" : null, ways: [], plays: false, pictured: false })),
    ...chart.states.filter((state) => ids.has(state.id) && !stands.has(state.id)).map((state): DrawnNode => ({ id: state.id, kind: "state", name: state.name, mark: marks.get(state.id)!, ways: state.entries ?? [], members: [], plays: !!state.introduced, pictured: !!state.picture })),
    ...chart.junctions.filter((junction) => ids.has(junction.id)).map((junction): DrawnNode => ({ id: junction.id, kind: "junction", name: junction.name, mark: null, ways: [], members: [], plays: false, pictured: false })),
  ];

  const drawn: DrawnAction[] = [];
  const several = new Map<string, DrawnAction[]>();
  for (const action of actions) {
    const [from, to] = [action.from, action.to].map((id) => stands.get(id) ?? id);
    // Inside a closed group, so out of sight with it.
    if (from !== action.from && from === to) { stands.set(action.id, from); continue; }
    const one: DrawnAction = { id: action.id, from, to, by: action.actor, when: action.condition, does: action.name, calm: calm(action), items: [action.id], plays: !!action.preview };
    if (from === action.from) { drawn.push(one); continue; }
    const key = `${from}~${to}`;
    several.set(key, [...(several.get(key) ?? []), one]);
  }
  for (const [id, list] of several) {
    if (list.length === 1) { drawn.push(list[0]); continue; }
    drawn.push({ id, from: list[0].from, to: list[0].to, by: "many", when: null, does: `${list.length} actions`, calm: null, items: list.map((action) => action.id), plays: false });
    for (const action of list) stands.set(action.id, id);
  }
  return { nodes, actions: drawn, frames: groups.filter((group) => !closed.includes(group)), stands };
}

/** What the drawing begins with. */
export function firstOf(graph: Graph, part: Part): Set<string> {
  if (part.of === "all") return new Set(graph.nodes.filter((node) => node.mark === "start").map((node) => node.id));
  // Around a position, what only leads to it comes before it.
  const entered = new Set(graph.actions.map((action) => action.to));
  const before = part.of === "around" ? graph.nodes.filter((node) => !entered.has(node.id)).map((node) => node.id) : [];
  return new Set(before.length ? before : [part.id]);
}

/** Everything that can follow from a position or a group, to the end; `next` is the first step. What is faded is not walked through. */
export function whatFollows(graph: Graph, from: string, faded: ReadonlySet<string>): { nodes: Set<string>; actions: Set<string>; next: Set<string> } {
  const nodes = new Set([from]);
  const actions = new Set<string>();
  const next = new Set<string>();
  for (const id of nodes) for (const action of graph.actions) {
    if (action.from !== id || faded.has(action.to)) continue;
    actions.add(action.id);
    if (id === from) next.add(action.id);
    nodes.add(action.to);
  }
  return { nodes, actions, next };
}

/** Whether a position, a group or an action is faded: an action fades with either of its ends. */
export function isFaded(graph: Graph, faded: ReadonlySet<string>, id: string): boolean {
  const node = graph.nodes.find((item) => item.id === id);
  if (node) return node.kind === "group" ? node.members.every((member) => faded.has(member)) : faded.has(id);
  const action = graph.actions.find((item) => item.id === id);
  return !!action && (isFaded(graph, faded, action.from) || isFaded(graph, faded, action.to));
}
