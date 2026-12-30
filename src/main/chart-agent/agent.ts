// The chart agent: reads one instructional, looks at pictures from its videos, hands in notes, and
// returns the chart. What it is told is in prompt.md; what a program can find wrong with its work is in
// checks.ts, and goes back to it. The chart is the model's own: nothing here adds to it or mends it.
//
// The whole conversation is kept in the run's state, which is saved after every reply, so a run goes on
// where it was after Rolla has been closed, or after waiting for a connection or for credit.
import type { AgentChart, ChartStep } from '../../shared/agent-chart'
import { checkAgainstNotes, checkChart, checkNotes, type AgentNotes, type AgentTranscripts, type AgentVideos, type Seen } from './checks'
import { stretchesSeen, type AgentPart } from './pictures'
import prompt from './prompt.md?raw'
import tools from './tools.json'

/** One item of the conversation, as OpenAI's Responses API has it. */
interface Item { type?: string; role?: string; name?: string; arguments?: string; call_id?: string; content?: Array<{ type: string; text?: string; refusal?: string }>; [field: string]: unknown }
export interface AgentReply {
  status: string
  output: Item[]
  incomplete_details?: { reason?: string } | null
  usage?: { input_tokens: number; output_tokens: number; input_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } }
}
export interface AgentRequest { model: string; store: false; max_output_tokens: number; reasoning: { effort: string }; tools: unknown; parallel_tool_calls: true; input: Item[] }

export interface AgentRun {
  model: string; effort: string
  input: Item[]
  turns: number
  /** What it has cost so far, in micro-dollars. */
  micros: number
  notes: AgentNotes | null
  chart: AgentChart | null
  /** Times the chart was sent back. */
  fixes: number
  done: boolean
}

/** The run ended without a chart, for a reason that asking again as it stands would not change. */
export class ChartNotMade extends Error {}

const MAX_TURNS = 16
const MAX_FIXES = 3
/** The most one reply may write, thinking included. The credits server allows no more (MAX_OUTPUT_TOKENS). The longest seen took 19,000. */
const MAX_OUTPUT_TOKENS = 32_000
/** Sol's price in dollars per million tokens, as published in December 2026: fresh, read from the cache, put into the cache, written. */
const PRICE = { input: 2, cached: 0.1, cacheWrite: 2.5, output: 10 }

/** Everything before a mark is kept by OpenAI, and read again at a twentieth of the price. */
const marked = (text: string) => ({ type: 'input_text', text, prompt_cache_breakpoint: { mode: 'explicit' } })

export const newRun = (instructional: string, model: string, effort: string): AgentRun => ({
  model, effort, turns: 0, micros: 0, notes: null, chart: null, fixes: 0, done: false,
  input: [{ role: 'developer', content: [marked(prompt)] }, { role: 'user', content: [marked(instructional)] }],
})

/** The instructional as the agent reads it. Its layout is described in the prompt. */
export function instructionalText({ name, description, videos, transcripts }: { name: string; description: string; videos: AgentVideos; transcripts: AgentTranscripts }): string {
  return [
    `<instructional>\n<name>${name}</name>\n<description>\n${description}\n</description>`,
    ...Object.entries(videos).map(([id, { title, duration }]) => `<video id="${id}" title="${title}" duration="${duration}">\n${(transcripts[id] ?? []).map(([at, words]) => `${at} ${words}`).join('\n')}\n</video>`),
    '</instructional>',
  ].join('\n')
}

export function replyMicros(usage: AgentReply['usage']): number {
  if (!usage) return 0
  const { cached_tokens: cached = 0, cache_write_tokens: written = 0 } = usage.input_tokens_details ?? {}
  return (usage.input_tokens - cached - written) * PRICE.input + cached * PRICE.cached + written * PRICE.cacheWrite + usage.output_tokens * PRICE.output
}

/** New items take the place of old ones with the same ID. */
function put<T extends { id: string }>(old: T[], changed: T[], gone: ReadonlySet<string>): T[] {
  const fresh = new Map(changed.map(item => [item.id, item]))
  const kept = old.filter(item => !gone.has(item.id) || fresh.has(item.id)).map(item => { const next = fresh.get(item.id) ?? item; fresh.delete(item.id); return next })
  return [...kept, ...fresh.values()]
}

export function takeNotes(before: AgentNotes | null, call: Partial<AgentNotes> & { remove?: string[] }): AgentNotes {
  const gone = new Set(call.remove)
  return { places: put(before?.places ?? [], call.places ?? [], gone), notes: put(before?.notes ?? [], call.notes ?? [], gone) }
}

const LISTS = ['states', 'junctions', 'actions', 'groups'] as const
interface Correction { replace?: Partial<AgentChart>; remove?: string[] }

/** The chart with the agent's own corrections in it. */
export function correct(chart: AgentChart, { replace = {}, remove = [] }: Correction): AgentChart {
  const gone = new Set(remove); const next = { ...chart, ...replace }
  const lists = next as unknown as Record<string, Array<{ id: string }>>
  for (const list of LISTS) lists[list] = put(chart[list] as Array<{ id: string }>, (replace[list] ?? []) as Array<{ id: string }>, new Set()).filter(item => !gone.has(item.id))
  return next
}

function parsed(text: string): AgentChart | Correction {
  return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as AgentChart | Correction
}

/** Why there is no chart, when the model turned the job down: outright, in plain words, or with an empty chart. */
function refusal(reply: AgentReply, text: string): string | null {
  const said = reply.output.flatMap(item => item.type === 'message' ? item.content ?? [] : []).flatMap(part => part.refusal ?? []).join(' ')
  if (said) return said
  if (!text.includes('{')) return text.trim().slice(0, 600) || 'It answered nothing.'
  try {
    const chart = parsed(text) as AgentChart
    return !chart.states?.length && !chart.actions?.length ? ['It returned an empty chart.', ...(Array.isArray(chart.doubts) ? chart.doubts : []).map(doubt => doubt.text)].join(' ').slice(0, 600) : null
  } catch { return null }
}

const seenIn = (run: AgentRun): Seen[] => run.input.flatMap(item => {
  if (item.type !== 'function_call' || item.name === 'save_notes') return []
  try { return stretchesSeen(JSON.parse(item.arguments ?? '')) } catch { return [] }
})
const bullets = (lines: string[]) => lines.map(line => `- ${line}`).join('\n')

export interface AgentOptions {
  run: AgentRun
  videos: AgentVideos
  transcripts: AgentTranscripts
  /** Puts one request to the model. */
  ask(request: AgentRequest): Promise<AgentReply>
  pictures(tool: string, input: Parameters<typeof stretchesSeen>[0]): Promise<AgentPart[]>
  save(run: AgentRun): void
  /** The run stops, without a chart, once it has cost this much. */
  maxMicros: number
  onStep?(step: ChartStep): void
  log?(message: string): void
  signal?: AbortSignal
}

/** Runs the agent to the end of its work, and returns the chart. */
export async function runChartAgent(options: AgentOptions): Promise<AgentChart> {
  const { run, videos, transcripts, ask, pictures, save, signal, onStep = () => undefined, log = () => undefined } = options
  const answer = (call: Item, output: AgentPart[]) => run.input.push({ type: 'function_call_output', call_id: call.call_id, output })

  const takeCall = async (call: Item): Promise<void> => {
    try {
      const input = JSON.parse(call.arguments ?? '') as never
      if (call.name !== 'save_notes') { answer(call, await pictures(call.name ?? '', input)); return }
      run.notes = takeNotes(run.notes, input)
      const { notes, places } = run.notes
      const wrong = checkNotes(run.notes, videos, transcripts, seenIn(run))
      log(`${notes.length} notes, ${places.length} places, ${wrong.length} mistakes`)
      answer(call, [{ type: 'input_text', text: `Saved: ${notes.length} notes, ${places.length} places. ${wrong.length ? `Correct these, with only what changes:\n${bullets(wrong)}` : 'Nothing wrong was found. Now build the chart from them.'}` }])
    } catch (error) {
      // Stopped or closed, rather than something the agent asked for wrongly.
      signal?.throwIfAborted()
      answer(call, [{ type: 'input_text', text: `That did not work: ${error instanceof Error ? `${error.name} ${error.message}`.slice(0, 200) : 'unknown'}` }])
    }
  }

  /** The chart the model answered with, and what is wrong with it. */
  const takeChart = (text: string): { mistakes: string[]; questions: string[] } => {
    try {
      const value = parsed(text)
      run.chart = run.chart && ('replace' in value || 'remove' in value) ? correct(run.chart, value as Correction) : value as AgentChart
      const { mistakes, questions } = checkChart(run.chart, videos)
      // With its shape wrong, that has been said, and the notes can't be held against it.
      try { mistakes.push(...run.notes ? checkAgainstNotes(run.chart, run.notes) : ['There are no notes. Hand them in with save_notes first, then build the chart from them.']) } catch { /* as above */ }
      return { mistakes, questions }
    } catch (error) { return { mistakes: [`This could not be read as the JSON asked for: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`], questions: [] } }
  }

  onStep(!run.turns ? 'reading' : run.fixes ? 'checking' : run.notes ? 'drawing' : 'looking')
  while (!run.done) {
    signal?.throwIfAborted()
    if (run.turns >= MAX_TURNS || run.micros >= options.maxMicros) throw new ChartNotMade('It took more work than it should, so Rolla stopped it to save your credit.')
    const reply = await ask({ model: run.model, store: false, max_output_tokens: MAX_OUTPUT_TOKENS, reasoning: { effort: run.effort }, tools, parallel_tool_calls: true, input: run.input })
    run.turns++; run.micros += replyMicros(reply.usage)
    log(`Turn ${run.turns}: ${reply.usage?.input_tokens ?? '?'} tokens in, ${reply.usage?.output_tokens ?? '?'} out, $${(run.micros / 1e6).toFixed(3)} so far`)
    if (reply.status !== 'completed') throw new ChartNotMade(reply.incomplete_details?.reason === 'max_output_tokens' ? 'The answer was longer than allowed.' : 'OpenAI ended the answer before it was finished.')
    run.input.push(...reply.output)

    const calls = reply.output.filter(item => item.type === 'function_call')
    if (calls.length) {
      onStep(calls.some(call => call.name === 'save_notes') ? 'noting' : 'looking')
      for (const call of calls) await takeCall(call)
      save(run)
      if (run.notes) onStep('drawing')
      continue
    }
    const text = reply.output.flatMap(item => item.type === 'message' ? item.content ?? [] : []).map(part => part.text ?? '').join('')
    const no = run.chart ? null : refusal(reply, text)
    // Asking again for corrections would only cost money.
    if (no) throw new ChartNotMade(`The AI made no chart of this. ${no}`)
    onStep('checking')
    const { mistakes, questions } = takeChart(text)
    log(`Chart: ${mistakes.length} mistakes, ${questions.length} questions`)
    // Questions are put to it once: it may have good reasons. Mistakes go back each time.
    const asked = run.fixes ? [] : questions
    if ((mistakes.length || asked.length) && run.fixes < MAX_FIXES) {
      run.fixes++
      run.input.push({ role: 'user', content: [{ type: 'input_text', text: [
        'The program checked your chart.\n',
        mistakes.length ? `\nMISTAKES. These must be corrected:\n${bullets(mistakes)}\n` : '',
        asked.length ? `\nQUESTIONS. These may be right as they are. Look again, and change them only if they are not:\n${bullets(asked)}` : '',
        '\n\nReturn only what changes, as described under "If your chart comes back". If nothing changes, return {"replace": {}, "remove": []}.',
      ].join('') }] })
    } else run.done = true
    save(run)
  }
  if (!run.chart || !Array.isArray(run.chart.states) || !Array.isArray(run.chart.actions) || !Array.isArray(run.chart.junctions) || !Array.isArray(run.chart.groups)) throw new ChartNotMade('The AI’s answer was not a chart.')
  return run.chart
}
