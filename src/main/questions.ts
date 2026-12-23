// Questions the main process asks in Rolla's window, in the app's own dialog instead of the system's.
import { randomUUID } from 'node:crypto'
import type { PendingQuestion, Question } from '../shared/question'

/**
 * The questions waiting for an answer. Each is sent to the page as it is asked, and the page also reads
 * the list when it opens, so a question asked before the page was ready, or before a reload, still shows.
 */
export class Questions {
  private readonly waiting = new Map<string, { question: PendingQuestion; resolve: (yes: boolean) => void }>()
  constructor(private readonly send: (question: PendingQuestion) => void) {}

  /** Resolves to true when the person says yes, and to false when they say no or close the window. */
  ask(question: Question): Promise<boolean> {
    const pending = { ...question, id: randomUUID() }
    return new Promise(resolve => { this.waiting.set(pending.id, { question: pending, resolve }); this.send(pending) })
  }

  list(): PendingQuestion[] { return [...this.waiting.values()].map(item => item.question) }

  answer(id: string, yes: boolean): void {
    const item = this.waiting.get(id)
    this.waiting.delete(id)
    item?.resolve(yes)
  }

  /** The window closed, so nobody can answer: that is a no to everything. */
  dismissAll(): void { for (const id of [...this.waiting.keys()]) this.answer(id, false) }
}
