// The drawing's source and the clips its positions link to, from a chart kept as data.
import type { Citation } from '../../shared/types'
import { flowChartMermaid, type FlowChart } from './flow-chart'

export interface SiteChart {
  chart: FlowChart
  /** Where each clip named on the chart is, and the chapter it is from. */
  clips: Record<string, { videoId: string; atMs: number; chapter?: string }>
}

export function drawingOf({ chart, clips }: SiteChart): { source: string; citationsById: Map<string, Citation> } {
  const citationsById = new Map(chart.positions.flatMap(({ clip, name }): Array<[string, Citation]> => {
    const at = clip ? clips[clip] : undefined
    // The still is captioned with its chapter: the box below it already says what it shows.
    return clip && at ? [[clip, { id: clip, kind: 'visual', videoId: at.videoId, startMs: at.atMs, endMs: at.atMs, excerpt: '', label: (at.chapter ?? name).slice(0, 90) }]] : []
  }))
  return { source: flowChartMermaid(chart), citationsById }
}
