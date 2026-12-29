// Reporting a quiz question to the Rolla team. An AI writes the questions, and Google Play asks that
// what an AI writes can be reported without leaving the app (mobile/STORE.md). It goes the way of the
// desktop app's Feedback: to the credits server, which emails it to the owner (server/src/feedback.ts).
import type { WatchQuizQuestion } from '../../src/shared/watch-quiz'

export type ReportReason = 'offensive' | 'wrong'

/** What is sent: the question as it was asked. Not the video, its title or anything else of the library. */
export function questionReport({ prompt, choices, correctIndex, explanation }: Pick<WatchQuizQuestion, 'prompt' | 'choices' | 'correctIndex' | 'explanation'>, reason: ReportReason, sample: boolean): string {
  return [
    `Reported quiz question: ${reason}`,
    ...(sample ? ['(from the sample library in the app)'] : []),
    '',
    prompt,
    ...choices.map((choice, index) => `${index === correctIndex ? '[right]' : '-'} ${choice}`),
    '',
    explanation,
  ].join('\n')
}
