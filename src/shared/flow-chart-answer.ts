// What the reader gets for a flow chart: the drawings, and in words what no drawing shows. The same
// text is an answer in a conversation and a saved diagram, so both look alike.
import type { Citation } from './types'
import { flowChartMermaid, OPEN_SYSTEMS, systemsIn, type FlowChart } from './flow-chart'

/** A stretch taught as one way through, or with nothing deciding between its options: told in words. */
export interface TaughtInOrder { title: string; chapters: string[]; steps: Array<{ text: string; clip: string }> }
export interface FlowChartResult {
  charts: FlowChart[]
  inOrder: TaughtInOrder[]
  /** Chapters on no chart, each with the reason. Pieces of videos without chapters are not named here. */
  leftOut: Array<{ chapter: string; why: string }>
  /** Where each clip named on the charts and steps is, and the chapter it is from. */
  clips: Record<string, { videoId: string; atMs: number; text: string; chapter?: string }>
}

/** Sequences written out in full; the rest are offered as buttons. */
const SEQUENCES_SHOWN = 2
const STEPS_SHOWN = 12
const BUTTONS = 4

export const stepsButton = (sequence: TaughtInOrder): string => {
  const plain = (value: string) => value.replace(/[[\]|“”"]/g, ' ').replace(/\s+/g, ' ').trim()
  const from = sequence.chapters.slice(0, 3).map(chapter => `“${plain(chapter)}”`).join(', ')
  return `[ask:Steps: ${plain(sequence.chapters[0] ?? sequence.title).slice(0, 48)}|Walk me through ${from || `“${plain(sequence.title)}”`} as numbered steps, with a clip for each.]`
}

/**
 * The answer's text, with [ask:…] buttons still as markers, and the clips it links to. `prefix`
 * keeps the clips of two results in one answer apart; `open` names the system to show the inside of at first.
 */
export function flowChartAnswer(result: FlowChartResult, options: { prefix?: string; open?: string[] } = {}): { text: string; citations: Citation[] } {
  const { prefix = '', open = [] } = options
  const citations = new Map<string, Citation>()
  const cite = (clip: string, label: string): string => {
    const id = `${prefix}${clip}`; const at = result.clips[clip]
    // The still is captioned with its chapter: the box below it already says what it shows.
    // One moment of the video, so that clips close together stay apart (see consolidateCitations).
    if (at && !citations.has(id)) citations.set(id, { id, kind: 'visual', videoId: at.videoId, startMs: at.atMs, endMs: at.atMs, excerpt: at.text.slice(0, 280), label: (at.chapter ?? label).slice(0, 90) })
    return id
  }
  const blocks = result.charts.map(chart => {
    const source = flowChartMermaid({ ...chart, positions: chart.positions.map(position => ({ ...position, ...(position.clip ? { clip: cite(position.clip, position.name) } : {}) })) })
    const wanted = systemsIn(source).filter(system => open.some(title => title.trim().toLowerCase() === system.title.toLowerCase())).map(system => system.id)
    return `${chart.scope}\n\n\`\`\`mermaid\n${wanted.length ? source.replace('\n', `\n  %% ${OPEN_SYSTEMS} ${wanted.join(' ')}\n`) : source}\n\`\`\``
  })
  const steps = (sequence: TaughtInOrder) => `**${sequence.title}**\n\n${sequence.steps.slice(0, STEPS_SHOWN).map((step, index) => `${index + 1}. ${step.text} [▶](citation:${cite(step.clip, step.text)})`).join('\n')}`
  if (!blocks.length) {
    if (!result.inOrder.length) return { text: 'There is nothing here to chart: no position with a move from it is taught.', citations: [] }
    blocks.push('A flow chart shows how what the opponent does decides what you do. This is taught as sequences instead, so here are the steps.')
    blocks.push(...result.inOrder.slice(0, SEQUENCES_SHOWN).map(steps))
  }
  const rest = result.charts.length ? result.inOrder : result.inOrder.slice(SEQUENCES_SHOWN)
  const separate = new Set(rest.flatMap(sequence => sequence.chapters))
  const others = result.leftOut.filter(item => !separate.has(item.chapter))
  if (result.charts.length && others.length) blocks.push(`Not on the chart: ${others.map(item => `“${item.chapter}” (${item.why.charAt(0).toLowerCase()}${item.why.slice(1)})`).join(', ')}.`)
  const buttons = rest.filter(sequence => sequence.steps.length > 1 && sequence.chapters.length).slice(0, BUTTONS)
  if (buttons.length) blocks.push(`Taught as separate sequences:\n\n${[...new Set(buttons.map(stepsButton))].join('\n')}`)
  return { text: blocks.join('\n\n'), citations: [...citations.values()] }
}
