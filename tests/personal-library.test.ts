import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { LabelService } from '../src/main/labels'
import { PersonalLibraryReader } from '../src/main/personal-library'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => { vi.useRealTimers(); roots.splice(0).forEach(root => removeTemp(root)) })
async function setUp() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-personal-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  const add = (title: string) => {
    const course = db.createInstructional(title)
    const video = db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: `/tmp/${title}/1.mp4`, sourceSize: 1, sourceMtimeMs: 1 })
    db.updateVideo(video.id, { durationMs: 600_000 })
    return { id: course.id, videoId: video.id }
  }
  const labels = new LabelService(db, () => undefined)
  const library = vi.fn(() => labels.library())
  const courses = { first: add('Heel Hooks One'), second: add('Heel Hooks Two'), passing: add('Knee Cut Passing') }
  const empty = db.createInstructional('Heel Hooks Empty')
  await labels.refresh()
  return { db, labels, library, add, empty, ...courses, reader: new PersonalLibraryReader(db, library) }
}

describe('the library as the person watching it sees it', () => {
  it('has nothing to say before anything was watched', async () => {
    const { reader } = await setUp()
    expect(reader.read()).toEqual({ watched: [], suggested: [] })
  })
  it('lists what was watched with where to carry on, and suggests what is like it and has videos', async () => {
    const { db, reader, first, second } = await setUp()
    db.setWatchPlace(first.id, first.videoId, 120_000, 77)
    const { watched, suggested } = reader.read()
    expect(watched).toEqual([{ id: first.id, videoCount: 1, durationMs: 600_000, watchedMs: 0, place: { videoId: first.videoId, positionMs: 120_000, updatedAt: 77 }, resume: { videoId: first.videoId, positionMs: 120_000, durationMs: 600_000, number: 1, chapter: null }, still: null, lastWatchedAt: null }])
    expect(suggested.map(item => item.id)).toEqual([second.id])
    expect(suggested[0]).toMatchObject({ because: first.id, themes: expect.arrayContaining(['Heel hook']) })
  })
  it('shows what was on screen where something was left, but not from the start of a video', async () => {
    const { db, reader, first } = await setUp()
    const frame = (timestampMs: number) => ({ timestampMs, path: `/frames/${timestampMs}.jpg`, width: 640, height: 360, fingerprint: '', version: 1, sceneScore: null })
    db.replaceVisualFrames(first.videoId, [0, 45_000, 90_000, 135_000].map(frame))
    const stillAt = (positionMs: number) => { db.setWatchPlace(first.id, first.videoId, positionMs); return reader.read().watched[0].still }
    expect(stillAt(120_000)).toBe('/frames/90000.jpg')
    expect(stillAt(135_000)).toBe('/frames/135000.jpg')
    // Without a cover to show, one from a little further in.
    expect(stillAt(50_000)).toBe('/frames/45000.jpg')
    db.updateInstructionalCoverThumbnail(first.id, '/covers/first.jpg')
    expect(stillAt(50_000)).toBeNull()
    expect(stillAt(120_000)).toBe('/frames/90000.jpg')
    // Finished: nowhere to carry on.
    expect(stillAt(600_000)).toBeNull()
  })
  it('goes by what was played, not by how far in something was left', async () => {
    const { db, labels, reader, first, second, passing, add } = await setUp()
    add('Knee Cut Passing Two')
    await labels.refresh()
    db.recordWatched(first.videoId, 0, 400_000)
    // Skipped nearly to the end, and played for two seconds.
    db.recordWatched(passing.videoId, 580_000, 582_000)
    db.setWatchPlace(passing.id, passing.videoId, 582_000)
    const suggested = reader.read().suggested.map(item => item.id)
    expect(suggested[0]).toBe(second.id)
  })
  it('reads the labels again only when they or the library changed', async () => {
    const { db, labels, library, reader, first, second, add } = await setUp()
    db.recordWatched(first.videoId, 0, 300_000)
    reader.read()
    db.recordWatched(first.videoId, 300_000, 400_000)
    reader.read()
    expect(library).toHaveBeenCalledTimes(1)
    const third = add('Heel Hooks Three')
    await labels.refresh()
    expect(reader.read().suggested.map(item => item.id).sort()).toEqual([second.id, third.id].sort())
    for (const label of ['technique:heel-hook', 'technique:leg-locks']) labels.set(third.id, label, false)
    expect(reader.read().suggested[0].id).toBe(second.id)
    expect(library).toHaveBeenCalledTimes(3)
  })
  it('notices labels changed in the same millisecond as it last read them', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 })
    const { db, labels, library, reader, first, second } = await setUp()
    db.recordWatched(first.videoId, 0, 300_000)
    expect(reader.read().suggested.map(item => item.id)).toEqual([second.id])
    const applied = labels.library().assignments.filter(item => item.instructionalId === second.id)
    for (const { labelId } of applied) labels.set(second.id, labelId, false)
    reader.read()
    expect(library).toHaveBeenCalledTimes(2)
    // The same label, put back and removed again.
    labels.set(second.id, applied[0].labelId, true)
    reader.read()
    labels.set(second.id, applied[0].labelId, false)
    reader.read()
    expect(library).toHaveBeenCalledTimes(4)
  })
  it('forgets an instructional marked as unwatched, and may suggest it again', async () => {
    const { db, reader, first, second } = await setUp()
    db.recordWatched(first.videoId, 0, 300_000)
    db.setWatchPlace(first.id, first.videoId, 300_000)
    db.setWatchPlace(second.id, second.videoId, 300_000)
    expect(reader.read().suggested).toEqual([])
    db.clearWatched(first.id)
    const { watched, suggested } = reader.read()
    expect(watched.map(item => item.id)).toEqual([second.id])
    expect(suggested.map(item => item.id)).toEqual([first.id])
  })
})
