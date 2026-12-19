import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { validateQuizOutput } from '../src/shared/quiz'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))

const question = (overrides: Record<string, unknown> = {}) => ({
  prompt: 'When should the top player switch to the back step?',
  choices: ['When the knee line is clear', 'Before making any contact', 'Only after losing the underhook'],
  correctChoiceIndex: 0,
  explanation: 'The cleared knee line creates the angle for the switch.',
  evidenceId: 'E1',
  clipLabel: 'Knee line clears',
  ...overrides
})

describe('quiz generation validation', () => {
  it('accepts strict feasible and infeasible results', () => {
    expect(validateQuizOutput({ feasible: false, reason: 'No matching instructional.', suggestedGoals: ['Recognize knee-cut reactions'] }, 5, new Set())).toMatchObject({ feasible: false })
    const questions = Array.from({ length: 5 }, (_, index) => question({ prompt: `Question ${index + 1}?` }))
    expect(validateQuizOutput({ feasible: true, title: 'Knee-cut reactions', questions }, 5, new Set(['E1']))).toMatchObject({ feasible: true, questions: expect.any(Array) })
  })

  it('rejects wrong counts, duplicate choices, invalid answers, duplicate questions, and invented evidence', () => {
    const valid = Array.from({ length: 5 }, (_, index) => question({ prompt: `Question ${index + 1}?` }))
    expect(() => validateQuizOutput({ feasible: true, title: 'Quiz', questions: valid.slice(0, 4) }, 5, new Set(['E1']))).toThrow('exactly 5')
    expect(() => validateQuizOutput({ feasible: true, title: 'Quiz', questions: valid.map((item, index) => index ? item : question({ choices: ['Same', 'same', 'Different'] })) }, 5, new Set(['E1']))).toThrow('duplicate choices')
    expect(() => validateQuizOutput({ feasible: true, title: 'Quiz', questions: valid.map((item, index) => index ? item : question({ correctChoiceIndex: 3 })) }, 5, new Set(['E1']))).toThrow('invalid correctChoiceIndex')
    expect(() => validateQuizOutput({ feasible: true, title: 'Quiz', questions: valid.map((item, index) => index === 1 ? question({ prompt: 'Question 1?' }) : item) }, 5, new Set(['E1']))).toThrow('duplicates')
    expect(() => validateQuizOutput({ feasible: true, title: 'Quiz', questions: valid.map((item, index) => index ? item : question({ evidenceId: 'E99' })) }, 5, new Set(['E1']))).toThrow('not retrieved')
  })
})

describe('quiz persistence and attempts', () => {
  it('creates an immutable quiz, hides answers, resumes attempts, and scores completion', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-quiz-')); roots.push(root)
    const db = new AppDatabase(join(root, 'library.sqlite'))
    const instructional = db.createInstructional('Passing')
    const video = db.createVideo({ instructionalId: instructional.id, title: 'Knee cut', sourcePath: '/tmp/knee-cut.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const draftQuestion = (ordinal: number) => ({
      prompt: `Question ${ordinal}?`,
      explanation: `Explanation ${ordinal}`,
      choices: [{ text: 'Correct', correct: true }, { text: 'Wrong one', correct: false }, { text: 'Wrong two', correct: false }],
      citation: { videoId: video.id, startMs: ordinal * 1000, endMs: ordinal * 1000 + 900, excerpt: 'Clear the knee line.', label: 'Watch the knee line' }
    })
    const detail = db.createQuiz({ title: 'Knee cut', topic: 'Passing', learningGoal: 'Recognize the correct passing reaction.', questionCount: 2, model: 'gpt-5.6-terra', promptVersion: 'test', questions: [draftQuestion(1), draftQuestion(2)] })
    expect(detail.questions[0]).not.toHaveProperty('explanation')
    expect(detail.questions[0].options[0]).not.toHaveProperty('correct')
    const attempt = db.startQuizAttempt(detail.quiz.id)
    expect(db.startQuizAttempt(detail.quiz.id).id).toBe(attempt.id)
    const firstQuestion = detail.questions[0]; const firstCorrect = firstQuestion.options[0]
    const feedback = db.submitQuizAnswer(attempt.id, firstQuestion.id, firstCorrect.id)
    expect(feedback).toMatchObject({ correct: true, explanation: 'Explanation 1', citation: { videoId: video.id } })
    expect(db.submitQuizAnswer(attempt.id, firstQuestion.id, firstCorrect.id)).toEqual(feedback)
    expect(() => db.submitQuizAnswer(attempt.id, firstQuestion.id, firstQuestion.options[1].id)).toThrow('cannot be changed')
    const secondQuestion = detail.questions[1]
    db.submitQuizAnswer(attempt.id, secondQuestion.id, secondQuestion.options[1].id)
    expect(db.getQuizAttempt(attempt.id)).toMatchObject({ status: 'completed', score: 1, total: 2, answers: expect.any(Array) })
    expect(db.listQuizzes()).toMatchObject([{ attemptCount: 1, bestScore: 1, latestScore: 1, inProgressAttemptId: null }])
    expect(db.startQuizAttempt(detail.quiz.id).id).not.toBe(attempt.id)
  })

  it('rejects answers from another question or attempt', () => {
    const root = mkdtempSync(join(tmpdir(), 'rolla-quiz-')); roots.push(root)
    const db = new AppDatabase(join(root, 'library.sqlite'))
    const video = db.createVideo({ instructionalId: db.createInstructional('Passing').id, title: 'Part', sourcePath: '/tmp/part.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    const makeQuiz = (title: string) => db.createQuiz({ title, topic: 'Passing', learningGoal: 'Choose the correct passing control.', questionCount: 1, model: 'test', promptVersion: 'test', questions: [{ prompt: 'Which control?', explanation: 'Use hip control.', choices: [{ text: 'Hip', correct: true }, { text: 'None', correct: false }, { text: 'Wait', correct: false }], citation: { videoId: video.id, startMs: 0, endMs: 1000, excerpt: 'Control the hip.' } }] })
    const first = makeQuiz('First'); const second = makeQuiz('Second'); const attempt = db.startQuizAttempt(first.quiz.id)
    expect(() => db.submitQuizAnswer(attempt.id, second.questions[0].id, second.questions[0].options[0].id)).toThrow('does not belong')
    expect(() => db.submitQuizAnswer(attempt.id, first.questions[0].id, second.questions[0].options[0].id)).toThrow('does not belong')
  })
})
