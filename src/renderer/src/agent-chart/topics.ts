// The topics of a chart: parts of it that no arrow joins, such as a guard and then passing. The chart does
// not name them, so each is called after the position it starts from.
import type { AgentChart } from "../../../shared/agent-chart";
import { drawableActions, groupsOf, type Part, startsOf } from "./graph";

export interface Topic {
  /** The position it starts from first. */
  id: string;
  name: string;
  /** All of the chart that belongs to it. */
  chart: AgentChart;
}
/** What of a chart is on show: a part of it, or one topic. */
export type View = Part | { of: "topic"; id: string };

/** A position's name says where the players are first, and after a comma what sets it apart. */
const short = (name: string) => name.split(",")[0].trim();

/** The chart's topics, in the order it lists their starts. All of a chart that hangs together is one. */
export function topicsOf(chart: AgentChart): Topic[] {
  const partOf = new Map([...chart.states, ...chart.junctions].map(({ id }) => [id, new Set([id])]));
  for (const { from, to } of drawableActions(chart)) {
    const [one, other] = [partOf.get(from)!, partOf.get(to)!];
    if (one !== other) for (const id of other) { one.add(id); partOf.set(id, one); }
  }
  const starts = startsOf(chart);
  const parts = new Map<ReadonlySet<string>, AgentChart["states"][number]>();
  for (const start of starts) { const part = partOf.get(start.id)!; if (!parts.has(part)) parts.set(part, start); }
  if (parts.size < 2) return [{ id: starts[0]?.id ?? "", name: chart.title, chart }];

  // In a chart someone made, boxes may hang on no start. They stay with the first topic, so that none go missing.
  const [main] = parts.keys();
  const has = (part: ReadonlySet<string>, id: string) => part.has(id) || (part === main && !parts.has(partOf.get(id)!));
  const names = [...parts.values()].map(({ name }) => short(name));
  const groups = groupsOf(chart);
  return [...parts].map(([part, start], index) => {
    const mine = <T extends { id: string }>(items: T[]) => items.filter(({ id }) => has(part, id));
    return {
      id: start.id,
      // Two that would be called the same have their whole names.
      name: (names.filter((name) => name === names[index]).length > 1 ? start.name : names[index]) || "Without a name",
      chart: {
        ...chart, states: mine(chart.states), junctions: mine(chart.junctions), actions: drawableActions(chart).filter(({ from }) => has(part, from)),
        // A group is about how the players are placed, so it can have positions in several topics. It is then one in each.
        groups: groups.flatMap(({ id, name, members }) => {
          const own = members.filter((member) => has(part, member));
          return own.length ? [{ id: own.length === members.length ? id : `${id}@${start.id}`, name, members: own }] : [];
        }),
      },
    };
  });
}

/** The topic a position or a question is in. */
export const topicOf = (topics: readonly Topic[], id: string): Topic | undefined => topics.find(({ chart }) => [...chart.states, ...chart.junctions].some((node) => node.id === id));

/** What to draw for a view: the chart it is in, and the part of that. What leads to or from a box is all in its own topic. */
export function scopeOf(chart: AgentChart, view: View, topics = topicsOf(chart)): { chart: AgentChart; part: Part } {
  if (view.of === "all") return { chart, part: view };
  const topic = view.of === "topic" ? topics.find((item) => item.id === view.id) : topicOf(topics, view.id);
  return { chart: topic?.chart ?? chart, part: view.of === "topic" ? { of: "all" } : view };
}

/** What a view that is not all of the chart is called, in two parts: what of it, and of what. */
export function viewName(chart: AgentChart, view: Exclude<View, { of: "all" }>, topics = topicsOf(chart)): [says: string, name: string] {
  if (view.of === "topic") return ["All of", topics.find((topic) => topic.id === view.id)?.name ?? ""];
  return [view.of === "after" ? "Everything from" : "In and out of", [...chart.states, ...chart.junctions].find((node) => node.id === view.id)?.name ?? ""];
}
