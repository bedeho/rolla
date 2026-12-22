// Flow charts for the app: which chapters to read, the model that reads them, and the finished
// result kept in the library, so a chart is paid for once and shown again for free. How a chart is
// made is in flow-chart-maker.ts.
import { generateText } from 'ai'
import { z } from 'zod'
import type { AppDatabase } from './database'
import type { OpenAIAccess } from './openai-access'
import { providerOptions } from './provider-options'
import { defineTool, type AgentTool } from './agent-tools'
import { makeFlowCharts, METHOD, type AskModel, type TeachingUnit } from './flow-chart-maker'
import { teachingUnits } from './teaching-units'
import { changeFlowChart, ChangeRefused, type ChartChange } from './flow-chart-changer'
import { FLOW_CHART_EFFORT, FLOW_CHART_MODEL } from '../shared/models'
import { systemsOf, type FlowChart } from '../shared/flow-chart'
import type { FlowChartResult } from '../shared/flow-chart-answer'

/** Part of what a saved chart was made from: raise it when the method changes enough to make charts again. */
const METHOD_VERSION = 'flow-chart-1'
/** More teaching than this is too much for one chart, and for one request's price. */
const MAX_CHARACTERS = 700_000

export const PICK_PROMPT = `${METHOD}

Your task: a reader wants a flow chart of one topic. From the numbered chapters below, pick those that teach something about it, including the ways into it and what it leads to. When the titles do not say, include the chapter rather than miss it. When no chapter has to do with the topic, answer with an empty list.

Answer in this shape:
{"chapters":[1,2,7]}`

export interface FlowChartUsage { inputTokens: number; outputTokens: number; totalTokens: number }
export interface FlowChartRequest {
  instructionalIds: string[]
  /** What the reader wants charted, or empty for everything the instructionals teach. */
  topic?: string | null
  onStatus?: (status: string) => void
  /** Told what each request to the model used. */
  onUsage?: (usage: FlowChartUsage) => void
}

export class FlowChartService {
  /** Charts being made, so that asking twice waits for the same one. */
  private making = new Map<string, Promise<FlowChartResult>>()

  constructor(private database: AppDatabase, private openai: OpenAIAccess) {}

  private place(ids: string[], topic: string): { key: string; fingerprint: string } {
    return { key: `${[...ids].sort().join(',')}#${topic.toLowerCase()}`, fingerprint: `${METHOD_VERSION}|${[...ids].sort().map(id => this.database.transcriptFingerprint(id)).join('|')}` }
  }

  /** The chart already made of all that an instructional teaches, if its transcripts are still the same. */
  saved(instructionalId: string): FlowChartResult | null {
    const { key, fingerprint } = this.place([instructionalId], '')
    return this.database.flowCharts(key, fingerprint)
  }

  async draw({ instructionalIds, topic, onStatus, onUsage }: FlowChartRequest): Promise<FlowChartResult> {
    const ids = [...new Set(instructionalIds)]; const about = (topic ?? '').replace(/\s+/g, ' ').trim()
    const { key, fingerprint } = this.place(ids, about)
    const saved = this.database.flowCharts(key, fingerprint)
    if (saved) return saved
    const under = `${key}@${fingerprint}`
    let job = this.making.get(under)
    if (!job) {
      job = this.make(ids, about, onStatus, onUsage).then(result => { this.database.saveFlowCharts(key, fingerprint, result); return result }).finally(() => this.making.delete(under))
      this.making.set(under, job)
    }
    return await job
  }

  /** Changes a chart the way its reader asks. The instructionals its clips are from are read again as far as the change needs. */
  async change({ onStatus, onUsage, ...request }: { chart: FlowChart; clips: Record<string, { videoId: string; atMs: number }>; request: string; inside: string | null; prefix: string } & Pick<FlowChartRequest, 'onStatus' | 'onUsage'>): Promise<ChartChange> {
    const used = new Set(request.chart.positions.flatMap(position => position.clip ? request.clips[position.clip]?.videoId ?? [] : []))
    const ids = [...new Set(this.database.listVideosInChapterOrder().filter(video => used.has(video.id)).map(video => video.instructionalId))]
    return changeFlowChart({ ...request, units: this.units(ids), ask: this.asker(onStatus, onUsage), onStatus })
  }

  private asker(onStatus: FlowChartRequest['onStatus'], onUsage: FlowChartRequest['onUsage']): AskModel {
    return ({ system, prompt }) => this.openai.runWith(FLOW_CHART_MODEL, async model => {
      const { text, usage } = await generateText({ model, system, prompt, providerOptions: providerOptions(FLOW_CHART_EFFORT), maxRetries: 0 })
      onUsage?.({ inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, totalTokens: usage.totalTokens ?? 0 })
      return text
    }, onStatus)
  }

  private async make(ids: string[], topic: string, onStatus: FlowChartRequest['onStatus'], onUsage: FlowChartRequest['onUsage']): Promise<FlowChartResult> {
    const ask = this.asker(onStatus, onUsage)
    let units = this.units(ids)
    if (!units.length) throw new Error('A flow chart is read from the transcript, and there is none here yet.')
    if (topic) units = await this.about(topic, units, ask, onStatus)
    if (units.reduce((sum, unit) => sum + unit.lines.reduce((size, line) => size + line.text.length, 0), 0) > MAX_CHARACTERS) throw new Error('That is too much teaching for one flow chart. Ask for one instructional, or one topic in it.')
    return units.length ? makeFlowCharts({ units, ask, onStatus }) : { charts: [], inOrder: [], leftOut: [], clips: {} }
  }

  private units(ids: string[]): TeachingUnit[] {
    // In the order they are taught, not the order they were added.
    const videos = this.database.listVideosInChapterOrder().filter(video => ids.includes(video.instructionalId) && video.transcriptOrigin)
    const chapters = ids.flatMap(id => this.database.instructionalChapters(id))
    return teachingUnits(ids.flatMap(id => videos.filter(video => video.instructionalId === id)).map(video => ({
      title: video.title, chapters: chapters.filter(chapter => chapter.videoId === video.id),
      segments: this.database.subtitles(video.id).map((line, index) => ({ ...line, id: `${video.id}:${index}`, videoId: video.id, language: null })),
    })))
  }

  /** The chapters that teach a topic. A video without chapters has only its opening words to go by. */
  private async about(topic: string, units: TeachingUnit[], ask: AskModel, onStatus: FlowChartRequest['onStatus']): Promise<TeachingUnit[]> {
    onStatus?.('Finding the chapters to chart')
    const list = units.map((unit, index) => `${index + 1}. ${unit.title} (${unit.video})${unit.chapter ? '' : `: ${unit.lines.slice(0, 3).map(line => line.text).join(' ').slice(0, 300)}`}`).join('\n')
    const raw = await ask({ stage: 'read', system: PICK_PROMPT, prompt: `Topic: ${topic}\n\nChapters:\n${list}` })
    let picked: number[]
    try { picked = z.object({ chapters: z.array(z.coerce.number()) }).parse(JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))).chapters } catch { return units }
    return units.filter((_, index) => picked.includes(index + 1))
  }
}

type Trace = <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>

/**
 * How the analyst draws: it asks for the chart, and puts the marker it gets back where the chart
 * goes. It never writes a drawing itself.
 */
export function drawFlowChartTool(options: {
  service: Pick<FlowChartService, 'draw'>
  /** Turns the short ids the analyst uses into real ones; null for one it may not use. */
  resolve: (id: string) => string | null
  /** The instructional a conversation is about, charted when none is named. */
  only: string | null
  add: (result: FlowChartResult) => string
  /** Changes the last chart in the conversation; null when there is none. */
  change: (request: string) => Promise<{ result: FlowChartResult; did: string; system: string | null } | null>
  trace: Trace; onStatus?: (status: string) => void; onUsage?: (usage: FlowChartUsage) => void
}): AgentTool {
  return defineTool({
    name: 'draw_flow_chart',
    description: `Draws the flow chart of what one or more instructionals teach: every position, what the opponent can do there and your answer to it, with a clip on each position. It reads the whole transcript itself, so do not research the chart first. ${options.only ? 'It charts this instructional; leave instructionalIds empty. ' : 'Name one to three instructionals by ID. '}Leave topic empty for everything taught. To change the chart already in this conversation, such as adding something the reader does themselves or going deeper on a part, give the reader's request in change and leave the rest empty. Returns a marker to put on its own line in the answer, the systems on the chart, and what was not charted.`,
    parameters: z.object({
      instructionalIds: z.array(z.string()).max(3).optional(),
      topic: z.string().max(200).nullable().optional().describe('The position or exchange to chart, when the reader asked for only a part.'),
      change: z.string().max(600).nullable().optional().describe('What the reader wants changed on the last chart in this conversation, in their own words and complete.'),
    }),
    execute: input => options.trace('draw_flow_chart', input, async () => {
      if (input.change?.trim()) {
        try {
          const changed = await options.change(input.change)
          if (!changed) return 'There is no chart in this conversation to change. Draw it first.'
          const marker = options.add(changed.result)
          return `Done: ${changed.did} Put ${changed.system ? marker.replace(']', `|${changed.system}]`) : marker} on its own line.`
        } catch (error) { if (error instanceof ChangeRefused) return `Nothing was changed: ${error.message} Tell the reader so.`; throw error }
      }
      const ids = options.only ? [options.only] : (input.instructionalIds ?? []).flatMap(id => options.resolve(id) ?? [])
      if (!ids.length) return 'Name the instructionals to chart by their ID, from list_instructionals.'
      const result = await options.service.draw({ instructionalIds: ids, topic: input.topic, onStatus: options.onStatus, onUsage: options.onUsage })
      const marker = options.add(result)
      if (!result.charts.length) return `No chart suits this: ${result.inOrder.length ? 'it is taught as sequences' : 'no positions with moves between them are taught'}. Put ${marker} on its own line and the app shows ${result.inOrder.length ? 'the steps' : 'a sentence saying so'} there.`
      const systems = [...new Set(result.charts.flatMap(chart => systemsOf(chart).map(system => system.name)))]
      return [`Done. Put ${marker} on its own line where the chart goes. The app writes what the chart covers and what it leaves out.`,
        systems.length ? `It opens on the whole chart, with each system folded into a card to go inside of: ${systems.join('; ')}. When the reader asked about one of them, open it there: ${marker.replace(']', '|System name]')}.` : ''].filter(Boolean).join(' ')
    }),
  })
}
