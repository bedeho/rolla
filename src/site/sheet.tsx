// Draws the sheet in the website's "Take it to the mat" band: one page of the live chart's printout, as
// the app prints it, and the same moves as the app draws them on screen. Run by scripts/site-sheet.mjs,
// never on the page itself.
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "@fontsource/manrope/latin-800.css";
import ELK from "elkjs/lib/elk.bundled.js";
import { renderToStaticMarkup } from "react-dom/server";
import watermark from "../../resources/brand/rolla-watermark-chart.svg?raw";
import { contentsOf } from "../renderer/src/agent-chart/boxes";
import { sceneStyle } from "../renderer/src/agent-chart/colours";
import { firstOf, graphOf, type Part } from "../renderer/src/agent-chart/graph";
import { extent, layOut } from "../renderer/src/agent-chart/layout";
import { A4 } from "../renderer/src/agent-chart/print/paper";
import { layPages, pagesOf, printable } from "../renderer/src/agent-chart/print/pages";
import { Scene } from "../renderer/src/agent-chart/scene";
import { spread } from "../renderer/src/agent-chart/spread";
import { fontsReady } from "../renderer/src/agent-chart/words";
import { chartPagesHtml } from "../shared/chart-pages";
import { CHART, SHEET_BEGINS_WITH, stillOf } from "./double-guard-chart";

const CREDIT = "From The Double Guard Pull System by Tommi Pulkkanen";
const ALL: Part = { of: "all" };
/** White around the drawing on screen. */
const ROOM = { top: 54, side: 40 };

/** Both pages as HTML, and where on the screen's the position is that the page begins with. `stills` are the pictures as data: URLs, by where the page keeps them. */
async function drawSheet(stills: Record<string, string>): Promise<{ print: string; screen: string; pick: string }> {
  await fontsReady();
  const elk = new ELK();
  const pictures = new Map(CHART.states.map(({ id }) => [id, stills[stillOf(id)]]));

  // The whole chart is printed, and this is the page with that position on it.
  const printed = await layPages(elk, { ...printable({ version: 1, chart: CHART, videos: {} }), title: CHART.title, heading: null, credit: CREDIT, pictures });
  const index = printed.linked.pages.findIndex(({ pieces }) => pieces[0].id === SHEET_BEGINS_WITH);
  const { turn, page } = pagesOf(printed, "linked")[index + 1];
  if (turn !== "portrait") throw new Error("The sheet has to be an upright page. Choose another SHEET_BEGINS_WITH.");
  const print = chartPagesHtml(CHART.title, [{ turn, svg: renderToStaticMarkup(page) }], "");

  // On screen the positions that the page sends you to elsewhere for are simply there.
  const moves = new Set(printed.linked.pages[index].actions.map(({ id }) => id));
  const actions = CHART.actions.filter(({ id }) => moves.has(id));
  const met = new Set(actions.flatMap(({ from, to }) => [from, to]));
  const some = { ...CHART, groups: [], actions, states: CHART.states.filter(({ id }) => met.has(id)), junctions: CHART.junctions.filter(({ id }) => met.has(id)) };
  const graph = graphOf(some, { part: ALL, closed: false, turned: new Set(), loops: true });
  const contents = contentsOf(graph, true);
  const [w, h] = A4.portrait;
  const room = { w: w - 2 * ROOM.side, h: h - 2 * ROOM.top };
  const placed = spread(await layOut(elk, graph, contents, "DOWN", firstOf(graph, ALL)), graph, room);
  const box = extent(placed);
  const scale = Math.min(room.w / box.w, room.h / box.h);
  const at = { x: (w - box.w * scale) / 2 - box.x * scale, y: (h - box.h * scale) / 2 - box.y * scale };
  const screen = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:#435246 url("data:image/svg+xml,${encodeURIComponent(watermark)}") 0 26px}
svg{display:block}</style>${renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" className="ac" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <style>{sceneStyle("screen")}</style>
      <g transform={`translate(${at.x} ${at.y}) scale(${scale})`}><Scene graph={graph} contents={contents} placed={placed} pictures={pictures} live={false} /></g>
    </svg>,
  )}`;
  const start = placed.boxes.get(SHEET_BEGINS_WITH)!;
  const percent = (part: number, of: number) => `${((part / of) * 100).toFixed(1)}%`;
  const pick = `left: ${percent(at.x + start.x * scale, w)}; top: ${percent(at.y + start.y * scale, h)}; width: ${percent(start.w * scale, w)}; height: ${percent(start.h * scale, h)}`;
  return { print, screen, pick };
}

Object.assign(window, { drawSheet });
