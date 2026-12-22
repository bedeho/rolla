// Scores one benchmark answer against its answer key. Every check is mechanical, so two runs of
// the same answer always get the same score. They test what a reader would notice: the answer
// shows the right part at the right moment, says the things that matter, shows a still or an
// annotated still when asked to, admits what is not in the library, and draws a valid diagram.

export interface Moment {
  /** The part, by its id in the benchmark library snapshot, and its title for people reading the key. */
  videoId: string
  videoTitle: string
  startMs: number
  endMs: number
}

export interface AnswerKey {
  /** At least one shown clip or still must overlap each of these groups (any moment in a group). */
  moments?: Moment[][]
  /** Slack added on both sides of every moment, in ms. Default 10 s. */
  toleranceMs?: number
  /** Every cited part must belong to one of these instructionals (ids). Catches answers padded with unrelated sources. */
  onlyInstructionals?: string[]
  /** Each inner list is a group of alternatives; the answer must contain at least one of each group (case and accents ignored). */
  mentions?: string[][]
  /** The answer must show at least one still frame. */
  still?: boolean
  /** The answer must show at least one annotated still. */
  annotated?: boolean
  /** The answer must contain a Mermaid diagram that passed the app's clip validation. */
  diagram?: boolean
  /** The instructional is taught as sequences, so the answer must say so instead of drawing a chart. */
  noDiagram?: boolean
  /** The question asks about something not in the library: the answer must say so and cite nothing. */
  absent?: { phrases: string[] }
}

export interface Question {
  id: string
  /** A rough grouping, for reading results: locate, still, annotate, compare, absent, diagram. */
  kind: string
  question: string
  key: AnswerKey
  /** Asked in this instructional's own conversation, as on the Watch page, instead of about the whole library. */
  instructionalId?: string
  /** Why the key says what it says, so it can be checked and corrected. */
  basis: string
}

export interface CitedClip { kind: string; videoId: string; startMs: number; endMs: number; annotated: boolean }

export interface AnswerForScoring {
  text: string
  citations: CitedClip[]
  /** The instructional each cited part belongs to. */
  instructionalOf: (videoId: string) => string | undefined
  /** Whether the answer's diagram, if any, passed validation; null when it has none. */
  diagramValid: boolean | null
}

export interface Check { name: string; pass: boolean; detail: string }

const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function scoreAnswer(question: Question, answer: AnswerForScoring): { checks: Check[]; score: number } {
  const key = question.key
  const checks: Check[] = []
  const text = fold(answer.text)
  const tolerance = key.toleranceMs ?? 10_000
  const overlaps = (clip: CitedClip, moment: Moment) => clip.videoId === moment.videoId && clip.startMs <= moment.endMs + tolerance && clip.endMs >= moment.startMs - tolerance

  for (const [index, group] of (key.moments ?? []).entries()) {
    const hit = answer.citations.find(clip => group.some(moment => overlaps(clip, moment)))
    const wanted = group.map(moment => `${moment.videoTitle} ${Math.round(moment.startMs / 1000)}–${Math.round(moment.endMs / 1000)} s`).join(' or ')
    checks.push({ name: `moment ${index + 1}`, pass: Boolean(hit), detail: hit ? `showed ${Math.round(hit.startMs / 1000)} s` : `wanted ${wanted}` })
  }
  if (key.onlyInstructionals) {
    const stray = answer.citations.filter(clip => !key.onlyInstructionals!.includes(answer.instructionalOf(clip.videoId) ?? ''))
    checks.push({ name: 'stays on source', pass: stray.length === 0, detail: stray.length ? `${stray.length} of ${answer.citations.length} clips from other instructionals` : `${answer.citations.length} clips, all on source` })
  }
  for (const group of key.mentions ?? []) {
    const found = group.find(term => text.includes(fold(term)))
    checks.push({ name: `mentions ${group[0]}`, pass: Boolean(found), detail: found ? `said "${found}"` : `none of: ${group.join(', ')}` })
  }
  if (key.still) {
    const stills = answer.citations.filter(clip => clip.kind === 'visual').length
    checks.push({ name: 'shows a still', pass: stills > 0, detail: `${stills} stills` })
  }
  if (key.annotated) {
    const marked = answer.citations.filter(clip => clip.annotated).length
    checks.push({ name: 'annotates a still', pass: marked > 0, detail: `${marked} annotated stills` })
  }
  if (key.diagram) {
    checks.push({ name: 'valid diagram', pass: answer.diagramValid === true, detail: answer.diagramValid === null ? 'no diagram' : answer.diagramValid ? 'passed validation' : 'failed validation' })
  }
  if (key.noDiagram) {
    checks.push({ name: 'draws no diagram', pass: answer.diagramValid === null, detail: answer.diagramValid === null ? 'no diagram' : 'drew a diagram' })
  }
  if (key.absent) {
    const said = key.absent.phrases.find(phrase => text.includes(fold(phrase)))
    checks.push({ name: 'says it is not in the library', pass: Boolean(said), detail: said ? `said "${said}"` : `none of: ${key.absent.phrases.join(', ')}` })
    checks.push({ name: 'cites nothing for it', pass: answer.citations.length === 0, detail: `${answer.citations.length} clips` })
  }
  const passed = checks.filter(check => check.pass).length
  return { checks, score: checks.length ? passed / checks.length : 0 }
}
