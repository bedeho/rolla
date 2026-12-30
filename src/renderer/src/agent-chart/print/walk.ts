// A chart as it is printed: what can happen from each position, and which positions there are to start from.
import type { DrawnAction, DrawnNode, Graph } from "../graph";

export interface Walk {
  nodes: ReadonlyMap<string, DrawnNode>;
  isQuestion: (id: string) => boolean;
  /** Everything that can happen from a position: its moves, and any question on the way with its answers. */
  choiceOf: (id: string) => DrawnAction[];
  /** The same, one way out at a time: each is a single path, from the position to where it ends. */
  waysOut: (id: string) => DrawnAction[][];
  /** The positions these lead to, themselves first, in the order they are met. */
  reachable: (starts: readonly string[]) => string[];
  /** Where a printout can start. Between them they lead to every box in the chart. */
  starts: string[];
}

/** Where moves end, questions left out: their answers go on from there. */
export const endsOf = (walk: Walk, actions: readonly DrawnAction[]): string[] => [...new Set(actions.map((action) => action.to).filter((id) => !walk.isQuestion(id)))];

export function walkOf(graph: Graph): Walk {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const isQuestion = (id: string) => nodes.get(id)?.kind === "junction";
  const leaving = new Map<string, DrawnAction[]>(graph.nodes.map((node) => [node.id, []]));
  for (const action of graph.actions) leaving.get(action.from)!.push(action);

  const choices = new Map<string, DrawnAction[]>();
  const choiceOf = (id: string): DrawnAction[] => {
    let actions = choices.get(id);
    if (!actions) {
      const passed = new Set([id]);
      const waiting = [id];
      actions = [];
      while (waiting.length) for (const action of leaving.get(waiting.pop()!)!) {
        actions.push(action);
        if (isQuestion(action.to) && !passed.has(action.to)) { passed.add(action.to); waiting.push(action.to); }
      }
      choices.set(id, actions);
    }
    return actions;
  };
  const waysOut = (id: string): DrawnAction[][] => {
    const actions = choiceOf(id);
    const goesOn = ({ to }: DrawnAction) => isQuestion(to) && leaving.get(to)!.length > 0;
    /** The shortest way to each question from here, and from each question the shortest way to an end. */
    const before = new Map<string, DrawnAction[]>([[id, []]]);
    for (const [at, way] of before) for (const action of leaving.get(at)!) if (goesOn(action) && !before.has(action.to)) before.set(action.to, [...way, action]);
    const after = new Map<string, DrawnAction[]>();
    for (const action of actions) if (!goesOn(action) && !after.has(action.from)) after.set(action.from, [action]);
    for (const [at, way] of after) for (const action of actions) if (action.to === at && !after.has(action.from)) after.set(action.from, [action, ...way]);
    const through = (action: DrawnAction): DrawnAction[] => [...new Set([...before.get(action.from)!, action, ...(goesOn(action) ? after.get(action.to) ?? [] : [])])];
    const ways = actions.filter((action) => !goesOn(action)).map(through);
    // A second move to a question comes with one of its answers. The furthest first: it may have others on its way.
    const covered = new Set(ways.flat());
    for (const action of actions.filter(goesOn).sort((a, b) => before.get(b.from)!.length - before.get(a.from)!.length)) {
      if (covered.has(action)) continue;
      const way = through(action);
      ways.push(way);
      for (const one of way) covered.add(one);
    }
    return ways;
  };
  const reachable = (starts: readonly string[]): string[] => {
    const met = new Set(starts);
    for (const id of met) for (const action of choiceOf(id)) if (!isQuestion(action.to)) met.add(action.to);
    return [...met];
  };

  // A chart someone made may have no start, or boxes that no start leads to. Those begin where nothing
  // leads to, and what is left then goes in a circle, which is entered at its first position.
  const starts = graph.nodes.filter((node) => node.mark === "start").map((node) => node.id);
  const met = new Set(starts);
  const follow = () => { for (const id of met) for (const { to } of leaving.get(id)!) met.add(to); };
  follow();
  const entered = new Set(graph.actions.filter((action) => action.from !== action.to).map((action) => action.to));
  for (const list of [graph.nodes.filter((node) => !entered.has(node.id)), graph.nodes]) for (const { id } of list) {
    if (met.has(id)) continue;
    starts.push(id);
    met.add(id);
    follow();
  }
  return { nodes, isQuestion, choiceOf, waysOut, reachable, starts };
}
