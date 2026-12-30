// The charts in the Flowcharts tab at the top of the app: the ones people made their own, and the ones
// Rolla made, which can be copied. Kept by src/main/my-charts.ts.
import type { ShownChart } from './agent-chart'

/** The picture on a chart's card, chosen by the person. `path` is the file, for mediaUrl. */
export interface ChartCover { id: string; path: string }
/** What a person says about a chart of their own. */
export interface ChartDetails { name: string; coverId: string | null; labelIds: string[] }

interface ChartCard {
  positions: number; actions: number
  /** A moment of video that shows the first position, for a card without a cover. */
  still: { videoId: string; atMs: number } | null
  createdAt: string
}
export interface MyChart extends ChartCard {
  id: string; name: string
  cover: ChartCover | null
  labelIds: string[]
  /** The name of the chart it was copied from. */
  origin: string | null
  updatedAt: string
}
/** A chart in an answer or an instructional's Flowcharts tab. */
export interface RollaChart extends ChartCard {
  /** Where it is, for `rollaChart`. */
  ref: string
  title: string
  from: { kind: 'instructional' | 'conversation'; title: string }
}

export interface MyChartsApi {
  list(): Promise<MyChart[]>
  /** Under the name its owner gave it; null when it is no longer there. */
  get(id: string): Promise<ShownChart | null>
  create(shown: ShownChart, details: ChartDetails): Promise<MyChart>
  update(id: string, details: ChartDetails): Promise<MyChart>
  /** The chart itself, as it is after a change in the editor. */
  save(id: string, shown: ShownChart): Promise<void>
  remove(id: string): Promise<void>
  /** Asks for a picture file; null when none was chosen. */
  pickCover(): Promise<ChartCover | null>
  /** The newest first. */
  rollas(): Promise<RollaChart[]>
  rollaChart(ref: string): Promise<ShownChart | null>
}
