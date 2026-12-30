// What is written in each box, and so how large it is.
import type { DrawnAction, DrawnNode, Graph } from "./graph";
import { type Font, wrap } from "./words";

export interface Size { w: number; h: number }
export const FONTS = {
  state: { size: 20, weight: 700, line: 25 },
  foot: { size: 16, weight: 700, line: 22 },
  ways: { size: 15.5, weight: 500, line: 22 },
  junction: { size: 17, weight: 800, line: 22 },
  group: { size: 27, weight: 800, line: 36 },
  groupNote: { size: 17, weight: 600, line: 24 },
  frame: { size: 16, weight: 800, line: 22 },
  who: { size: 11.5, weight: 800, line: 16 },
  does: { size: 13.5, weight: 500, line: 17 },
  many: { size: 14, weight: 600, line: 18 },
} satisfies Record<string, Font>;

export const STATE_WIDTH = 318;
export const PICTURE = 179;
export const PLAY = 47;
export const ACTION_WIDTH = 268;
export const GROUP_WIDTH = 480;
export const GROUP_PICTURE = { w: 141, h: 80, gap: 9 };
const JUNCTION_WIDTH = 250;

export const FOOT = { start: "Starting position", won: "You win", lost: "They win", open: "The coach stops here" };

export interface NodeBox extends Size { name: string[]; foot: string | null; ways: string[] }
/** Where a position's words begin: clear of its play button, when that is beside them. */
export const wordsAt = ({ plays, pictured }: Pick<DrawnNode, "plays" | "pictured">, pictures: boolean): number => (plays && !(pictures && pictured) ? PLAY : 16);

export function nodeBox(node: DrawnNode, pictures: boolean): NodeBox {
  const { kind, name, mark, ways, members, pictured } = node;
  if (kind === "junction") {
    const lines = wrap(name, JUNCTION_WIDTH - 40, FONTS.junction);
    return { w: JUNCTION_WIDTH, h: Math.max(80, 44 + lines.length * FONTS.junction.line), name: lines, foot: null, ways: [] };
  }
  if (kind === "group") {
    const lines = wrap(name, GROUP_WIDTH - 66, FONTS.group);
    return { w: GROUP_WIDTH, h: (pictures ? GROUP_PICTURE.h + 10 : 0) + 32 + lines.length * FONTS.group.line + FONTS.groupNote.line, name: lines, foot: `${members.length} positions${mark === "start" ? ", one of them a start" : ""}`, ways: [] };
  }
  const width = STATE_WIDTH - 16 - wordsAt(node, pictures);
  const lines = wrap(name, width, FONTS.state);
  const others = ways.length ? wrap(`You also get here: ${ways.join(" · ")}`, width, FONTS.ways) : [];
  const foot = mark ? FOOT[mark] : null;
  return { w: STATE_WIDTH, h: (pictures && pictured ? PICTURE : 0) + 26 + lines.length * FONTS.state.line + (others.length ? 6 + others.length * FONTS.ways.line : 0) + (foot ? 4 + FONTS.foot.line : 0), name: lines, foot, ways: others };
}

export interface ActionBox extends Size {
  /** The condition, or what stands in its place. `they` is who a condition is about. */
  top: { who: string; lines: string[]; they: boolean } | null;
  who: string;
  does: string[];
}
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const cue = (text: string): [who: string, what: string] => /^they /i.test(text) ? ["They", upper(text.slice(5))] : ["If", upper(text.replace(/^if /i, ""))];

/** An action's words begin after its play button, when it has one. */
export const actionWordsAt = ({ plays }: Pick<DrawnAction, "plays">): number => (plays ? PLAY : 16);

export function actionBox({ by, when, does, calm, plays }: DrawnAction): ActionBox {
  if (by === "many") return { w: 120, h: 36, top: null, who: "", does: [does] };
  const width = ACTION_WIDTH - actionWordsAt({ plays }) - 20;
  const lines = wrap(does, width, FONTS.does);
  const [who, what] = when ? cue(when.text) : [calm ?? "", ""];
  const top = when || calm ? { who, lines: what ? wrap(what, width, FONTS.does) : [], they: when !== null && when.about !== "you" } : null;
  return { w: ACTION_WIDTH, h: Math.max(54, (top ? 9 + FONTS.who.line + top.lines.length * FONTS.does.line : 0) + 11 + FONTS.who.line + lines.length * FONTS.does.line), top, who: by === "you" ? "You" : "They", does: lines };
}

export interface Contents { nodes: Map<string, NodeBox>; actions: Map<string, ActionBox> }
export const contentsOf = (graph: Graph, pictures: boolean): Contents => ({
  nodes: new Map(graph.nodes.map((node) => [node.id, nodeBox(node, pictures)])),
  actions: new Map(graph.actions.map((action) => [action.id, actionBox(action)])),
});
