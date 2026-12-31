// A flow chart's printouts (src/renderer/src/agent-chart/print): what the window sends to be saved as
// PDFs, and the page each is printed from. Every page is one drawing the size of its paper.
import { escapeHtml } from './escape-html'

export type PageTurn = 'portrait' | 'landscape'
/** The two ways to print a chart that is larger than a page. */
export type PrintWay = 'linked' | 'tiled'
export interface ChartPage { turn: PageTurn; svg: string }
export interface ChartPrintout { way: PrintWay; pages: ChartPage[] }

/** What tells the two files of one chart apart. */
export const PRINT_ENDING: Record<PrintWay, string> = { linked: 'linked pages', tiled: 'one big sheet' }

/** A name for a chart's file, from a title that may hold what a file system does not allow. */
export const exportName = (title: string): string =>
  title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 120).trim() || 'Flow chart'
export const printoutName = (title: string, way: PrintWay): string => `${exportName(title)} - ${PRINT_ENDING[way]}`

/** The names with the same number after each, when one of them is taken already. */
export function freeNames(names: string[], taken: (name: string) => boolean): string[] {
  for (let count = 1; ; count++) {
    const numbered = names.map(name => (count > 1 ? `${name} ${count}` : name))
    if (!numbered.some(taken)) return numbered
  }
}

/** What the window sent, or an error when it is not pages of a chart. */
export function chartPrintouts(value: unknown): ChartPrintout[] {
  const given = (Array.isArray(value) ? value : []) as Array<Partial<ChartPrintout> | null>
  const printouts = given.flatMap((item): ChartPrintout[] => {
    const pages = Array.isArray(item?.pages) ? item.pages : []
    const sound = pages.length > 0 && pages.every(page => (page?.turn === 'portrait' || page?.turn === 'landscape') && typeof page.svg === 'string' && page.svg.startsWith('<svg'))
    return sound && (item?.way === 'linked' || item?.way === 'tiled') ? [{ way: item.way, pages }] : []
  })
  if (!printouts.length || printouts.length !== given.length || new Set(printouts.map(({ way }) => way)).size !== printouts.length) throw new Error('This flow chart can’t be printed.')
  return printouts
}

/** The page a PDF is printed from. `fonts` are the @font-face rules for the fonts its words were measured in. */
export function chartPagesHtml(title: string, pages: ChartPage[], fonts: string): string {
  // A hair shorter than the paper: at its full height a rounding error gives every page an empty one after it.
  const size = (turn: PageTurn, width: number, height: number) => `@page ${turn}{size:${width}mm ${height}mm;margin:0}.a4.${turn}{page:${turn};width:${width}mm;height:${height - 0.1}mm}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"><title>${escapeHtml(title)}</title><style>
${fonts}
body{margin:0;background:#fff}
${size('portrait', 210, 297)}
${size('landscape', 297, 210)}
.a4{display:block;break-after:page}
.a4:last-child{break-after:auto}
</style></head><body>${pages.map(page => page.svg).join('')}</body></html>`
}
