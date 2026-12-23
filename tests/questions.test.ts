import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Questions } from '../src/main/questions'
import type { PendingQuestion } from '../src/shared/question'

describe('Questions', () => {
  it('sends a question to the page and gives back its answer', async () => {
    const sent: PendingQuestion[] = []
    const questions = new Questions(question => sent.push(question))
    const first = questions.ask({ title: 'Delete it?', confirm: 'Delete' })
    const second = questions.ask({ title: 'Restart?', confirm: 'Restart' })
    // A page that opens or reloads now finds both.
    expect(questions.list()).toEqual(sent)
    questions.answer(sent[1].id, true)
    questions.answer(sent[0].id, false)
    expect(await Promise.all([first, second])).toEqual([false, true])
    expect(questions.list()).toEqual([])
  })
  it('takes a closed window as a no, and ignores an answer that comes twice', async () => {
    const questions = new Questions(() => undefined)
    const answer = questions.ask({ title: 'Delete it?', confirm: 'Delete' })
    const { id } = questions.list()[0]
    questions.dismissAll()
    questions.answer(id, true)
    expect(await answer).toBe(false)
  })
})

describe('the system’s own question boxes', () => {
  it('are never used: askPerson() shows Rolla’s dialog', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file))
    const found = files.filter(file => /showMessageBox|window\.(confirm|alert|prompt)\(/.test(readFileSync(join('src', file), 'utf8')))
    expect(found).toEqual([])
  })
})
