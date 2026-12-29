import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { questionReport } from '../phone/src/report'

const question = { prompt: 'What breaks the posture first?', choices: ['The hips', 'The grips', 'The head'], correctIndex: 1, explanation: 'He grips before he moves.' }

describe('reporting a quiz question', () => {
  it('sends the question as it was asked, and which answer was right', () => {
    expect(questionReport(question, 'offensive', false)).toBe('Reported quiz question: offensive\n\nWhat breaks the posture first?\n- The hips\n[right] The grips\n- The head\n\nHe grips before he moves.')
  })

  it('leaves out where in the library it came from', () => {
    const whole = { ...question, id: 'q1', videoId: 'video-1', segmentTitle: 'Volume 2: Breaking posture', concept: 'Grips first', stillMs: 4000 }
    expect(questionReport(whole, 'wrong', false)).toBe(questionReport(question, 'wrong', false))
  })

  it('says when it came from the sample library', () => {
    expect(questionReport(question, 'wrong', true)).toContain('sample library')
    expect(questionReport(question, 'wrong', false)).not.toContain('sample library')
  })

  it('fits what the server takes, for every question of the sample library', () => {
    const max = Number(/FEEDBACK_MAX_CHARS = "(\d+)"/.exec(readFileSync(join(__dirname, '../server/wrangler.toml'), 'utf8'))![1])
    const { instructionals } = JSON.parse(readFileSync(join(__dirname, '../mobile/demo/library.json'), 'utf8')) as { instructionals: Array<{ chapters: Array<{ question: { prompt: string; choices: string[]; explanation: string } }> }> }
    for (const { chapters } of instructionals) for (const { question: asked } of chapters) expect(questionReport({ ...asked, correctIndex: 0 }, 'offensive', true).length).toBeLessThan(max)
  })
})
