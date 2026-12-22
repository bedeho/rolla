// Changing the chart in an answer or a saved diagram, and taking a change back. The chart is read
// from the text it is shown in, so any chart made from data can be changed, whenever it was made.
import type { AppDatabase } from './database'
import type { FlowChartService } from './flow-chart-service'
import type { Citation, ChartOwner, ChartUpdate } from '../shared/types'
import { chartFromSource, flowChartMermaid, type FlowChart } from '../shared/flow-chart'

const DRAWING = /```mermaid[^\S\n]*\n([\s\S]*?)\n?```/g

export interface ChartInText { source: string; at: number; length: number; chart: FlowChart }

/** The chart at a place in a text, counted from 0 among its drawings. */
export function chartInText(text: string, index: number): ChartInText | null {
  const found = [...text.matchAll(DRAWING)][index]
  if (!found) return null
  const scope = text.slice(0, found.index).trimEnd().split(/\n\s*\n/).at(-1) ?? ''
  const chart = chartFromSource(found[1], scope)
  return chart && { source: found[1], at: found.index, length: found[0].length, chart }
}

const withSource = (text: string, { at, length }: ChartInText, source: string): string => `${text.slice(0, at)}\`\`\`mermaid\n${source}\n\`\`\`${text.slice(at + length)}`

export const clipsOf = (citations: Citation[]): Record<string, { videoId: string; atMs: number; text: string; chapter?: string }> =>
  Object.fromEntries(citations.flatMap(citation => citation.id ? [[citation.id, { videoId: citation.videoId, atMs: citation.startMs, text: citation.excerpt, chapter: citation.label }]] : []))

export class ChartChanges {
  private busy = new Set<string>()
  constructor(private database: AppDatabase, private charts: Pick<FlowChartService, 'change'>) {}

  async change(owner: ChartOwner, index: number, request: string, inside: string | null, onStatus?: (status: string) => void): Promise<ChartUpdate> {
    if (this.busy.has(owner.id)) throw new Error('The last change to this chart is still being made.')
    this.busy.add(owner.id)
    try {
      const before = this.read(owner, index)
      const result = await this.charts.change({ chart: before.found.chart, clips: clipsOf(before.citations), request, inside, prefix: `change${index}x${Date.now().toString(36)}x`, onStatus })
      // The answer may have gone while the model worked, but nothing else writes to it.
      const now = this.read(owner, index)
      const citations = [...now.citations, ...Object.entries(result.clips).filter(([id]) => !now.citations.some(citation => citation.id === id)).map(([id, clip]): Citation => ({
        id, kind: 'visual', videoId: clip.videoId, startMs: clip.atMs, endMs: clip.atMs, excerpt: clip.text.slice(0, 280), label: clip.chapter?.slice(0, 90),
      }))]
      this.database.keepChart(owner.id, index, now.found.source)
      return this.write(owner, withSource(now.text, now.found, flowChartMermaid(result.chart)), citations, { did: result.did, system: result.system, touched: result.touched })
    } finally { this.busy.delete(owner.id) }
  }

  /** Puts back the chart as it was before the last change. */
  undo(owner: ChartOwner, index: number): ChartUpdate {
    if (this.busy.has(owner.id)) throw new Error('A change to this chart is still being made.')
    const now = this.read(owner, index)
    const source = this.database.takeKeptChart(owner.id, index)
    if (!source) throw new Error('There is no change to take back.')
    return this.write(owner, withSource(now.text, now.found, source), now.citations, { did: 'Took the last change back.', system: null, touched: [] })
  }

  private read(owner: ChartOwner, index: number): { text: string; citations: Citation[]; found: ChartInText } {
    const shown = owner.kind === 'message' ? this.database.message(owner.id) : this.database.getDiagram(owner.id)?.answer
    if (!shown) throw new Error('This chart is no longer there.')
    const found = chartInText(shown.text, index)
    if (!found) throw new Error('This chart was drawn by an earlier version of Rolla and can’t be changed. Draw it again first.')
    return { text: shown.text, citations: shown.citations, found }
  }

  private write(owner: ChartOwner, text: string, citations: Citation[], said: Pick<ChartUpdate, 'did' | 'system' | 'touched'>): ChartUpdate {
    if (owner.kind === 'message') this.database.rewriteMessage(owner.id, text, citations)
    else this.database.updateDiagram(owner.id, { answer: { text, citations } })
    return { owner, text, citations, ...said }
  }
}
