// The Flowcharts tab at the top of the app: the charts people made their own, and every chart Rolla made
// that can be copied. A copy is whole: it stays when the answer or instructional it came from is deleted.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { chartKey, chartsIn, readChart, type ShownChart } from '../shared/agent-chart'
import type { ChartCover, ChartDetails, MyChart, RollaChart } from '../shared/my-chart'
import type { AppDatabase, MyChartRow } from './database'

const COVER = /^[0-9a-f-]{36}$/
const LONGEST_NAME = 120

function card({ chart, videos }: ShownChart): Pick<MyChart, 'positions' | 'actions' | 'still'> {
  const pictured = chart.states.filter(state => state.picture && videos[state.picture.video])
  const { picture } = pictured.find(state => state.kind === 'initial') ?? pictured[0] ?? {}
  return { positions: chart.states.length, actions: chart.actions.length, still: picture ? { videoId: videos[picture.video].id, atMs: picture.at * 1000 } : null }
}

export class MyCharts {
  /**
   * `covers` is the folder for the covers people choose, one file each, and `shrink` makes the picture
   * kept there (createCoverThumbnail). A cover that was chosen and never saved goes at the next start.
   */
  constructor(private db: AppDatabase, private covers: string, private shrink: (source: string, id: string, folder: string) => Promise<string | null>) {
    if (!existsSync(covers)) return
    const used = new Set(db.myCharts().map(chart => `${chart.cover}.jpg`))
    for (const file of readdirSync(covers)) if (!used.has(file)) rmSync(join(covers, file), { force: true })
  }

  /** One from a newer Rolla is left out. */
  list(): MyChart[] {
    return this.db.myCharts().flatMap(row => { const shown = readChart(row.chart); return shown ? [this.told(row, shown)] : [] })
  }

  get(id: string): ShownChart | null {
    const row = this.db.myCharts().find(chart => chart.id === id)
    const shown = row && readChart(row.chart)
    return shown ? { ...shown, chart: { ...shown.chart, title: row.name } } : null
  }

  create(shown: ShownChart, details: ChartDetails): MyChart {
    const chart = JSON.stringify(shown)
    if (!readChart(chart)) throw new Error('This chart can’t be copied.')
    return this.one(this.db.addMyChart({ ...this.checked(details), chart, origin: shown.chart.title || null }))
  }

  update(id: string, details: ChartDetails): MyChart {
    const before = this.db.myCharts().find(chart => chart.id === id)?.cover
    if (!this.db.updateMyChart(id, this.checked(details))) throw new Error('This chart is no longer there.')
    this.dropCover(before)
    return this.one(id)
  }

  save(id: string, shown: ShownChart): void {
    const chart = JSON.stringify(shown)
    if (!readChart(chart)) throw new Error('This chart can’t be saved.')
    if (!this.db.saveMyChart(id, chart)) throw new Error('This chart is no longer there.')
  }

  remove(id: string): void {
    const cover = this.db.myCharts().find(chart => chart.id === id)?.cover
    this.db.removeMyChart(id)
    this.dropCover(cover)
  }

  async addCover(source: string): Promise<ChartCover> {
    mkdirSync(this.covers, { recursive: true })
    const id = randomUUID()
    const path = await this.shrink(source, id, this.covers)
    if (!path) throw new Error('Rolla couldn’t read that picture. Try a JPG or PNG file.')
    return { id, path }
  }

  /** A chart that is in several places, such as an answer and its instructional's tab, is told once. */
  rollas(): RollaChart[] {
    const known = new Set<string>()
    const charts: RollaChart[] = []
    const add = (shown: ShownChart, rest: Pick<RollaChart, 'ref' | 'from' | 'createdAt'>) => {
      const key = chartKey(shown.chart)
      if (known.has(key)) return
      known.add(key)
      charts.push({ ...rest, title: shown.chart.title, ...card(shown) })
    }
    for (const { id, shown, from, createdAt } of this.db.allCharts()) add(shown, { ref: `made:${id}`, from: { kind: 'instructional', title: from }, createdAt })
    for (const { id, text, from, createdAt } of this.db.answersWithCharts()) chartsIn(text).forEach((shown, index) => add(shown, { ref: `message:${id}:${index}`, from: { kind: 'conversation', title: from }, createdAt }))
    return charts.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  rollaChart(ref: string): ShownChart | null {
    const [kind, id, index] = ref.split(':')
    if (kind === 'made') return this.db.allCharts().find(chart => chart.id === id)?.shown ?? null
    const answer = this.db.answersWithCharts().find(item => item.id === id)
    return (answer && chartsIn(answer.text)[Number(index)]) ?? null
  }

  private checked({ name, coverId, labelIds }: ChartDetails): Pick<MyChartRow, 'name' | 'cover' | 'labelIds'> {
    const words = name.replace(/\s+/g, ' ').trim().slice(0, LONGEST_NAME)
    if (!words) throw new Error('Give the flow chart a name.')
    return { name: words, cover: coverId && COVER.test(coverId) && existsSync(this.coverPath(coverId)) ? coverId : null, labelIds: [...new Set(labelIds)] }
  }

  private one(id: string): MyChart { return this.list().find(chart => chart.id === id)! }
  private told({ id, name, origin, labelIds, createdAt, updatedAt, cover }: MyChartRow, shown: ShownChart): MyChart {
    return { id, name, origin, labelIds, createdAt, updatedAt, ...card(shown), cover: cover ? { id: cover, path: this.coverPath(cover) } : null }
  }
  private coverPath(id: string): string { return join(this.covers, `${id}.jpg`) }
  /** Two copies can have the same cover. */
  private dropCover(id: string | null | undefined): void {
    if (id && !this.db.myCharts().some(chart => chart.cover === id)) rmSync(this.coverPath(id), { force: true })
  }
}
