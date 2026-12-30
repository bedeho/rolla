// A chart's printouts, from what was chosen to the pages that are saved.
import { createElement, type ReactElement } from "react";
import type { ShownChart } from "../../../../shared/agent-chart";
import type { ChartPrintout, PageTurn, PrintWay } from "../../../../shared/chart-pages";
import { wholeGraph } from "../arrange";
import type { Graph } from "../graph";
import { layLinked, type LinkedLayout } from "./linked";
import { LinkedPage, MapPage } from "./linked-pages";
import { type Engine, overlines } from "./paper";
import { layTiled, type TiledLayout, turnOfPlan } from "./tiled";
import { PlanPage, TilePage } from "./tiled-pages";
import { type Walk, walkOf } from "./walk";

export interface Printed { linked: LinkedLayout; tiled: TiledLayout }
export interface PrintChoice {
  graph: Graph;
  walk: Walk;
  starts: readonly string[];
  /** The picture of each position that has one; null when they are left out. */
  pictures: ReadonlyMap<string, string> | null;
  title: string;
  /** The instructionals the chart is from, in words. */
  credit: string;
}

/** The chart as it is printed: all of it, however it is looked at. */
export function printable(shown: ShownChart): Pick<PrintChoice, "graph" | "walk"> {
  const graph = wholeGraph(shown);
  return { graph, walk: walkOf(graph) };
}

/** Both printouts, laid out. The boxes are made to fit their words, so the fonts have to be there first (fontsReady). */
export async function layPages(elk: Engine, { graph, walk, starts, pictures, title, credit }: PrintChoice): Promise<Printed> {
  const over = overlines(title, credit);
  const about = { walk, starts, pictures, title };
  const [linked, tiled] = await Promise.all([layLinked(elk, { ...about, over: over.join("  ·  "), groups: graph.frames }), layTiled(elk, { ...about, over })]);
  return { linked, tiled };
}

type Page = { turn: PageTurn; page: ReactElement };
/** One printout, page by page. A page that explains the others comes first, unless there is only one. */
export function pagesOf({ linked, tiled }: Printed, way: PrintWay): Page[] {
  if (way === "linked") {
    const { map, pages, over } = linked;
    const count = pages.length + (map ? 1 : 0);
    return [
      ...(map ? [{ turn: map.turn, page: createElement(MapPage, { map, count, over }) }] : []),
      ...pages.map((page, index) => ({ turn: page.turn, page: createElement(LinkedPage, { page, number: index + (map ? 2 : 1), count, about: linked }) })),
    ];
  }
  const { tiles, turn } = tiled;
  const count = tiles.length > 1 ? tiles.length + 1 : 1;
  return [
    ...(count > 1 ? [{ turn: turnOfPlan(tiled), page: createElement(PlanPage, { layout: tiled, count }) }] : []),
    ...tiles.map((tile, index) => ({ turn, page: createElement(TilePage, { tile, layout: tiled, number: index + (count > 1 ? 2 : 1), count }) })),
  ];
}

export async function drawPages(printed: Printed, ways: readonly PrintWay[]): Promise<ChartPrintout[]> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  return ways.map((way) => ({ way, pages: pagesOf(printed, way).map(({ turn, page }) => ({ turn, svg: renderToStaticMarkup(page) })) }));
}
