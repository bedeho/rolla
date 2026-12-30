// How the analyst answers a request for a flow chart. It draws nothing: it names the instructional, and the
// app shows that one's chart in the answer, or the button that makes it (chart-maker.ts), since making one
// takes minutes and most of a dollar.
import { z } from 'zod'
import { defineTool, type AgentTool } from './agent-tools'
import type { ShownChart } from '../shared/agent-chart'

const MARKER = /\[chart:([\w-]+)(?:\|[^\]]*)?\]/g

export function drawFlowChartTool(options: {
  /** Turns the short ids the analyst uses into real ones; null for one it may not use. */
  resolve: (id: string) => string | null
  /** The instructional a conversation is about, charted when none is named. */
  only: string | null
  /** The latest chart of an instructional. */
  latest: (instructionalId: string) => ShownChart | null
  /** Notes that the answer shows this one, and gives the id its marker carries. */
  add: (instructionalId: string) => string
  trace: <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>
}): AgentTool {
  return defineTool({
    name: 'draw_flow_chart',
    description: `Puts an instructional's flow chart in the answer: every position it teaches, what each player can do there and where that leads, with clips. If none was made yet, the reader gets a button there that makes it. A chart always covers one whole instructional. ${options.only ? 'It is about this instructional; leave instructionalIds empty.' : 'Name one to three instructionals by ID.'} Returns a marker for each to put on its own line in the answer.`,
    parameters: z.object({ instructionalIds: z.array(z.string()).max(3).optional() }),
    execute: input => options.trace('draw_flow_chart', input, () => {
      const ids = options.only ? [options.only] : [...new Set((input.instructionalIds ?? []).flatMap(id => options.resolve(id) ?? []))]
      if (!ids.length) return 'Name the instructionals to chart by their ID, from list_instructionals.'
      return ids.map(id => {
        const marker = `[chart:${options.add(id)}]`; const chart = options.latest(id)?.chart
        return chart ? `${marker} shows the flow chart “${chart.title}”.` : `${marker} shows a button: this one has no flow chart yet, and the reader can make it there. Say so in one sentence.`
      }).join('\n')
    }),
  })
}

/**
 * The analyst's words with a marker for every chart it asked for. One it forgot to place goes at the end,
 * and a drawing it wrote itself is taken out.
 */
export function placeCharts(text: string, asked: ReadonlySet<string>): string {
  const words = text.replace(/```mermaid\s*\n[\s\S]*?(?:```|$)/g, '')
  // One place for each: the same chart twice in an answer says nothing new.
  const placed = new Set<string>()
  const once = words.replace(MARKER, (_, id: string) => { if (!asked.has(id) || placed.has(id)) return ''; placed.add(id); return `[chart:${id}]` })
  return [once.trimEnd(), ...[...asked].filter(id => !placed.has(id)).map(id => `[chart:${id}]`)].join('\n\n').trim()
}

/** Puts something else where each marker is, in a paragraph of its own. */
export const replaceChartMarkers = (text: string, by: (id: string) => string): string =>
  text.replace(MARKER, (_, id: string) => `\n\n${by(id)}\n\n`).replace(/\n{3,}/g, '\n\n').trim()
