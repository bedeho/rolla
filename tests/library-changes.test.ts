import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import Database from 'better-sqlite3'
import { AppDatabase } from '../src/main/database'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
// Written the way this system writes paths, which is how the app stores them.
const OLD = join(sep, 'old'), NEW = join(sep, 'new')
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))
const told = () => new Promise(resolve => setImmediate(resolve))

function library() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-changes-')); roots.push(root)
  const file = join(root, 'library.sqlite')
  const changed = vi.fn()
  const db = new AppDatabase(file, changed)
  /** How often the library was said to have changed because of this. */
  const during = async (work: () => unknown) => { await told(); changed.mockClear(); work(); await told(); return changed.mock.calls.length }
  return { db, file, during }
}
const video = (instructionalId: string, name: string) => ({ instructionalId, title: name, sourcePath: join(OLD, `${name}.mp4`), sourceSize: 1, sourceMtimeMs: 1 })

describe('saying that the library changed', () => {
  it('does so for everything the window shows of it', async () => {
    const { db, during } = library()
    const course = db.createInstructional('Half guard', join(OLD, 'cover.jpg'))
    const part = db.createVideo(video(course.id, 'one'))
    expect(await during(() => db.createInstructional('Leg locks'))).toBe(1)
    expect(await during(() => db.createVideo(video(course.id, 'two')))).toBe(1)
    expect(await during(() => db.updateVideo(part.id, { stage: 'transcribing', progress: 40 }))).toBe(1)
    expect(await during(() => db.updateInstructionalCover(course.id, join(OLD, 'other.jpg')))).toBe(1)
    expect(await during(() => db.updateInstructionalCoverThumbnail(course.id, join(OLD, 'thumb.jpg')))).toBe(1)
    expect(await during(() => db.rebaseDataPaths(OLD, NEW))).toBe(1)
    expect(await during(() => db.deleteInstructional(course.id))).toBe(1)
  })

  it('does so once for many changes together, when they are all there to read', async () => {
    const { db, during } = library()
    const course = db.createInstructional('Half guard')
    expect(await during(() => { for (let part = 0; part < 200; part++) db.createVideo(video(course.id, `part ${part}`)) })).toBe(1)
  })

  it('stays quiet about reading, and about what the window loads by itself', async () => {
    const { db, during } = library()
    const course = db.createInstructional('Half guard')
    db.createVideo(video(course.id, 'one'))
    expect(await during(() => { db.listInstructionals(); db.listVideosInChapterOrder(); db.createSession('A question') })).toBe(0)
  })

  it('leaves nothing of this in the library file', async () => {
    const { db, file } = library()
    db.createInstructional('Half guard')
    const other = new Database(file)
    try {
      expect(other.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE '%_told'").all()).toEqual([])
      other.prepare("UPDATE instructionals SET title='Written by another program'").run()
      expect(db.listInstructionals()[0].title).toBe('Written by another program')
    } finally { other.close() }
  })
})
