// Applies labels to instructionals automatically, in the background.
//
// Each instructional is labelled again only when something labelling reads
// has changed: its title, its videos, their chapters, how much transcript
// there is, or the labels themselves (built-in or custom).
// Reading transcripts is the slow part, so the work yields between
// instructionals and never holds up the main process for long.

import { createHash } from 'node:crypto'
import { basename, dirname } from 'node:path'
import type { AppDatabase } from './database'
import { autoLabels, BUILTIN_LABELS, LABEL_CATEGORIES, LABEL_LIBRARY_VERSION, LabelMatcher, normalizeLabelText, type LabelDefinition, type LabelInput, type LabelKind, type LabelLibrary } from '../shared/labels'

const KINDS: LabelKind[] = ['instructor', 'academy', 'technique', 'other']

export class LabelService {
  private running: Promise<void> | null = null
  private again = false
  private timer: NodeJS.Timeout | undefined

  constructor(private readonly db: AppDatabase, private readonly changed: () => void) {}

  labels(): LabelDefinition[] { return [...BUILTIN_LABELS, ...this.db.customLabels()] }

  library(): LabelLibrary {
    const labels = this.labels()
    const known = new Set(labels.map(label => label.id))
    // Built-in labels dropped from a later library leave their assignments behind: hide them.
    return { labels, assignments: this.db.labelAssignments().filter(item => known.has(item.labelId)), categories: LABEL_CATEGORIES }
  }

  set(instructionalId: string, labelId: string, applied: boolean): LabelLibrary {
    if (!this.labels().some(label => label.id === labelId)) throw new Error('That label no longer exists.')
    this.db.setLabel(instructionalId, labelId, applied)
    return this.library()
  }

  create(input: LabelInput): LabelDefinition {
    const name = input.name?.trim()
    if (!name) throw new Error('Give the label a name.')
    if (!KINDS.includes(input.kind)) throw new Error('Unknown kind of label.')
    this.requireUniqueName(input.kind, name)
    const label = this.db.createLabel({ ...input, name })
    this.relabelSoon()
    return label
  }

  update(id: string, patch: { name?: string; description?: string }): LabelDefinition {
    const current = this.db.customLabels().find(label => label.id === id)
    if (!current) throw new Error('Only labels you made can be changed.')
    if (patch.name?.trim() && normalizeLabelText(patch.name) !== normalizeLabelText(current.name)) this.requireUniqueName(current.kind, patch.name.trim(), id)
    const label = this.db.updateLabel(id, patch)!
    if (label.name !== current.name) this.relabelSoon()
    return label
  }

  delete(id: string): boolean {
    if (!id.startsWith('custom:')) throw new Error('Built-in labels cannot be deleted.')
    const deleted = this.db.deleteLabel(id)
    if (deleted) this.relabelSoon()
    return deleted
  }

  /** Label everything again from scratch, keeping labels added or removed by hand. */
  relabelAll(): Promise<void> { this.db.clearLabelRuns(); return this.refresh() }

  /** Look for instructionals whose labels may be out of date, after a short pause to let changes settle. */
  schedule(delayMs = 1500): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.refresh(), delayMs)
    this.timer.unref?.()
  }

  private relabelSoon(): void { this.schedule(300) }

  private requireUniqueName(kind: LabelKind, name: string, except?: string): void {
    const key = normalizeLabelText(name)
    const clash = this.labels().find(label => label.kind === kind && label.id !== except && [label.name, ...label.aliases].some(other => normalizeLabelText(other) === key))
    if (clash) throw new Error(`There is already a ${kind === 'other' ? '' : `${kind} `}label called “${clash.name}”.`)
  }

  /** Labels every instructional that changed since it was last labelled. Calls made while it runs start one more pass. */
  refresh(): Promise<void> {
    if (this.running) { this.again = true; return this.running }
    this.running = (async () => {
      try {
        do { this.again = false; await this.pass() } while (this.again)
      } catch (error) {
        console.error('[labels] Automatic labelling failed:', error instanceof Error ? error.stack ?? error.message : error)
      } finally { this.running = null }
    })()
    return this.running
  }

  private async pass(): Promise<void> {
    const labels = this.labels()
    const matcher = new LabelMatcher(labels)
    // Any change to the labels themselves (a new built-in alias, a custom label) labels everything again.
    const library = createHash('sha1').update(JSON.stringify([LABEL_LIBRARY_VERSION, labels])).digest('hex')
    const runs = this.db.labelRuns()
    let updated = 0
    for (const source of this.db.labelSources()) {
      const folders = source.videos.map(video => basename(dirname(video.sourcePath)))
      const fingerprint = createHash('sha1').update(JSON.stringify([library, source.title, source.videos, source.chapterTitles, source.fromFanatics])).digest('hex')
      if (runs.get(source.instructionalId) === fingerprint) continue
      const hasTranscript = source.videos.some(video => video.transcriptLines > 0)
      const result = autoLabels({
        title: source.title, folders, videoTitles: source.videos.map(video => video.title), chapterTitles: source.chapterTitles,
        transcript: hasTranscript ? this.db.transcriptLines(source.instructionalId) : undefined,
        known: source.fromFanatics ? [{ labelId: 'academy:bjj-fanatics', evidence: 'Imported from BJJ Fanatics', score: 95 }] : [],
      }, labels, matcher)
      this.db.saveAutoLabels(source.instructionalId, fingerprint, result)
      updated += 1
      // Let IPC and playback through between instructionals, and show progress on a large library.
      if (updated % 10 === 0) this.changed()
      await new Promise(resolve => setImmediate(resolve))
    }
    if (updated) {
      console.info(`[labels] Labelled ${updated} instructional${updated === 1 ? '' : 's'}.`)
      this.changed()
    }
  }
}
