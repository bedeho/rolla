// When chapters are made without anyone pressing Generate chapters: for an instructional added with the
// box ticked, as its transcripts get ready, or once it is first opened if many were added at once. What is
// still to come is saved, so a restart changes nothing. src/shared/auto-chapters.ts has the rules, and
// chapter-maker.ts makes them, without a word when it can't.
import type { ApiAvailability } from '../shared/api-key'
import { autoChapterChoice, autoCreditLeft, autoStart, type AutoChapterChoice, type AutoPayer } from '../shared/auto-chapters'
import type { CreditAccount } from '../shared/credit'
import type { AppDatabase } from './database'

/** What the chapter maker asks before, and tells after, paying for chapters nobody pressed the button for. */
export interface AutoSpending {
  /** later: it can't be known yet. no: not for this instructional any more; its button is there. */
  allows(costMicros: number, source: ApiAvailability['source'], payer: AutoPayer): 'yes' | 'later' | 'no'
  /** A request goes out on free credit. Negative when it turned out not to have been charged. */
  spend(costMicros: number): void
  /** No more of this instructional's are to be made by themselves. */
  ended(instructionalId: string): void
}

export interface AutoChaptersOptions {
  db: AppDatabase
  readSettings(): Record<string, unknown>
  writeSettings(patch: Record<string, unknown>): void
  /** What pays for AI now, as last heard. */
  availability(): ApiAvailability
  /** The account with the free credit; null while nobody is signed in or the server hasn't answered. */
  account(): CreditAccount | null
  /** Has the chapter maker take up an instructional's transcribed videos. */
  make(instructionalId: string, payer: AutoPayer): void
}

export class AutoChapters implements AutoSpending {
  constructor(private readonly options: AutoChaptersOptions) {}

  choice(): AutoChapterChoice {
    return autoChapterChoice({ on: this.options.readSettings().autoChapters !== false, availability: this.options.availability(), account: this.options.account(), spentMicros: this.spent() })
  }

  setOn(on: boolean): AutoChapterChoice {
    this.options.writeSettings({ autoChapters: on })
    return this.choice()
  }

  /** These were just added, where the box is shown. Called before their videos are queued. */
  added(instructionalIds: string[]): void {
    const { db } = this.options
    const { offered, on, payer } = this.choice()
    if (!offered || !on || !instructionalIds.length) return
    const adding = new Set(instructionalIds)
    const onTheirWay = db.autoChapters().filter(item => item.starts === 'ready' && !adding.has(item.instructionalId) && db.videosStillComing(item.instructionalId)).length
    db.addAutoChapters(instructionalIds, autoStart(adding.size, onTheirWay), payer ?? 'credit')
  }

  /** A video of it has its transcript. */
  transcribed(instructionalId: string): void {
    const { db } = this.options
    const wanted = db.autoChapters(instructionalId)[0]
    if (wanted?.starts !== 'ready') return
    this.options.make(instructionalId, wanted.payer)
    if (!db.videosStillComing(instructionalId)) db.removeAutoChapters(instructionalId)
  }

  /** It was opened in Rolla's window, or played on a phone that shares the person's progress. */
  opened(instructionalId: string): void {
    if (this.options.db.autoChapters(instructionalId)[0]?.starts !== 'opened') return
    this.options.db.startAutoChapters(instructionalId)
    this.transcribed(instructionalId)
  }

  /** After a start: transcripts that got ready just before Rolla closed. */
  recover(): void { for (const { instructionalId } of this.options.db.autoChapters()) this.transcribed(instructionalId) }

  allows(costMicros: number, source: ApiAvailability['source'], payer: AutoPayer): 'yes' | 'later' | 'no' {
    if (source === 'own-key') return payer === 'own-key' ? 'yes' : 'no'
    const account = this.options.account()
    if (!account) return 'later'
    return costMicros <= autoCreditLeft(account, this.spent()) ? 'yes' : 'no'
  }

  spend(costMicros: number): void { this.options.writeSettings({ autoChaptersSpentMicros: Math.max(0, this.spent() + costMicros) }) }

  ended(instructionalId: string): void { this.options.db.removeAutoChapters(instructionalId) }

  /** The free credit automatic chapters have used so far, as estimated before each: about twice what they really cost. */
  private spent(): number {
    const saved = this.options.readSettings().autoChaptersSpentMicros
    return typeof saved === 'number' && Number.isFinite(saved) ? saved : 0
  }
}
