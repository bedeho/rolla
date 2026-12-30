// What the viewer remembers between launches: how charts are drawn, and where boxes were dragged to.
import type { AgentChart } from "../../../shared/agent-chart";
import type { Direction, Engine, Moves } from "./layout";

function read<T>(key: string, otherwise: T): T {
  try { return (JSON.parse(window.localStorage.getItem(key) ?? "null") as T | null) ?? otherwise; } catch { return otherwise; }
}
function write(key: string, value: unknown): void {
  try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* Remembering is a convenience. */ }
}

export interface Preferences { engine: Engine; direction: Direction; closed: boolean; loops: boolean }
const LOOK = "rolla.chartLook";
export const storedLook = (): Preferences => ({ engine: "elk", direction: "DOWN", closed: true, loops: true, ...read<Partial<Preferences>>(LOOK, {}) });
export const storeLook = (look: Preferences): void => write(LOOK, look);

/** The two settings older charts have as well, kept as they keep them. */
export const storedSwitch = (key: string, otherwise: boolean): boolean => {
  try { const value = window.localStorage.getItem(key); return value ? value === "on" : otherwise; } catch { return otherwise; }
};
export const storeSwitch = (key: string, on: boolean): void => {
  try { window.localStorage.setItem(key, on ? "on" : "off"); } catch { /* As above. */ }
};

/** By chart, and in it by view: the boxes that were dragged. */
const MOVES = "rolla.chartMoves";
const MOST_CHARTS = 40;
type ByView = Record<string, Moves>;
/** A chart made again is another chart, even under the same name. */
export function chartKey(chart: AgentChart): string {
  let hash = 0;
  for (const letter of JSON.stringify([chart.title, chart.states, chart.actions])) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(36);
}
export const storedMoves = (chart: string): ByView => read<Array<[string, ByView]>>(MOVES, []).find(([key]) => key === chart)?.[1] ?? {};
export function storeMoves(chart: string, moves: ByView): void {
  const others = read<Array<[string, ByView]>>(MOVES, []).filter(([key]) => key !== chart);
  write(MOVES, Object.values(moves).some((view) => Object.keys(view).length) ? [[chart, moves], ...others].slice(0, MOST_CHARTS) : others);
}
