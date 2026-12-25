// Reading a model's reply into quiz questions (src/main/watch-quiz-service.ts). Kept apart from
// watch-quiz.ts so the phone page, which shares that file, doesn't carry the checking code.
import { z } from 'zod'
import { QUIZ_CHOICES, type QuizSegment } from './watch-quiz'

// ---------- What the model returns ----------

const generatedQuestion = z.object({
  concept: z.string().trim().min(2).max(120),
  prompt: z.string().trim().min(8).max(400),
  choices: z.array(z.string().trim().min(1).max(220)).length(QUIZ_CHOICES),
  correctChoiceIndex: z.number().int().min(0).max(QUIZ_CHOICES - 1),
  explanation: z.string().trim().min(4).max(700),
  answeredAtSeconds: z.number().nonnegative(),
})
export type GeneratedQuestion = z.infer<typeof generatedQuestion>
/** A question as stored: one the model wrote, placed in its part of the video. */
export interface WatchQuizDraft { segment: QuizSegment; concept: string; prompt: string; choices: string[]; correctIndex: number; explanation: string; evidenceMs: number; /** For a question about a still (src/main/picture-quiz.ts): its place in the video. */ stillMs?: number }

/** At most this many questions are kept for a part, so the one asked can change from time to time. */
export const QUESTIONS_PER_SEGMENT = 3
const same = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

/**
 * The usable questions in a model's reply for `segments` (numbered from 1 in the request). The
 * reply is checked piece by piece: a question that is malformed, repeats another or has two equal
 * choices is left out rather than failing the rest. Throws only when the reply isn't the JSON asked for.
 */
export function readGeneratedQuiz(raw: string, segments: QuizSegment[]): WatchQuizDraft[] {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const value: unknown = JSON.parse((fenced?.[1] ?? raw).trim())
  const list = (value as { segments?: unknown } | null)?.segments
  if (!Array.isArray(list)) throw new Error('The reply has no list of segments.')
  const drafts: WatchQuizDraft[] = []
  const seen = new Set<string>()
  for (const entry of list as Array<{ segment?: unknown; questions?: unknown }>) {
    const segment = typeof entry?.segment === 'number' ? segments[entry.segment - 1] : undefined
    if (!segment || !Array.isArray(entry.questions)) continue
    let kept = 0
    for (const item of entry.questions) {
      const parsed = generatedQuestion.safeParse(item)
      if (!parsed.success || kept >= QUESTIONS_PER_SEGMENT) continue
      const question = parsed.data
      const key = `${segment.startMs}|${same(question.prompt)}`
      if (seen.has(key) || new Set(question.choices.map(same)).size !== QUIZ_CHOICES) continue
      seen.add(key)
      kept++
      // A time outside the part can't be where it is taught: fall back to the part's start.
      const at = Math.round(question.answeredAtSeconds * 1000)
      drafts.push({
        segment, concept: question.concept, prompt: question.prompt, choices: question.choices, correctIndex: question.correctChoiceIndex,
        explanation: question.explanation, evidenceMs: at >= segment.startMs && at < segment.endMs ? at : segment.startMs,
      })
    }
  }
  return drafts
}
