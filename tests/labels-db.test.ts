import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { LabelService } from '../src/main/labels'
import { removeTemp } from './helpers/temp'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => removeTemp(root)))
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'rolla-labels-')); roots.push(root)
  const db = new AppDatabase(join(root, 'library.sqlite'))
  let changes = 0
  const service = new LabelService(db, () => { changes += 1 })
  return { db, service, changes: () => changes }
}
const statusOf = (service: LabelService, instructionalId: string, labelId: string) =>
  service.library().assignments.find(item => item.instructionalId === instructionalId && item.labelId === labelId)?.status

describe('labels in the library', () => {
  it('labels instructionals automatically, and again only when they change', async () => {
    const { db, service, changes } = setup()
    const course = db.createInstructional('Heel Hooks by Craig Jones')
    db.createVideo({ instructionalId: course.id, title: 'Part 1', sourcePath: '/Library/Craig Jones - Heel Hooks/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    await service.refresh()
    expect(statusOf(service, course.id, 'instructor:craig-jones')).toBe('auto')
    expect(statusOf(service, course.id, 'technique:heel-hook')).toBe('auto')
    expect(statusOf(service, course.id, 'technique:leg-locks')).toBe('auto')
    const before = changes()
    await service.refresh()
    expect(changes()).toBe(before)
    db.replaceVideoChapters(db.listVideos()[0].id, 'test', [{ title: 'Saddle entry', startMs: 0 }, { title: 'Saddle finish', startMs: 10 }])
    await service.refresh()
    expect(statusOf(service, course.id, 'technique:saddle')).toBe('auto')
  })

  it('keeps labels added and removed by hand when labelling again', async () => {
    const { db, service } = setup()
    const course = db.createInstructional('Closed Guard Fundamentals')
    await service.refresh()
    expect(statusOf(service, course.id, 'technique:closed-guard')).toBe('auto')
    service.set(course.id, 'technique:closed-guard', false)
    service.set(course.id, 'technique:armbar', true)
    await service.relabelAll()
    expect(statusOf(service, course.id, 'technique:closed-guard')).toBe('rejected')
    expect(statusOf(service, course.id, 'technique:armbar')).toBe('user')
    service.set(course.id, 'technique:closed-guard', true)
    expect(statusOf(service, course.id, 'technique:closed-guard')).toBe('user')
  })

  it('makes, renames and deletes labels of your own, and applies them by name', async () => {
    const { db, service } = setup()
    const course = db.createInstructional('Coach Ana open mat notes')
    const label = service.create({ kind: 'instructor', name: 'Coach Ana', description: 'My coach' })
    expect(() => service.create({ kind: 'instructor', name: 'coach ana' })).toThrow(/already/)
    expect(() => service.create({ kind: 'instructor', name: 'Danaher' })).toThrow(/John Danaher/)
    await service.refresh()
    expect(statusOf(service, course.id, label.id)).toBe('auto')
    expect(service.update(label.id, { description: 'Head coach' }).description).toBe('Head coach')
    expect(() => service.update('technique:armbar', { name: 'x' })).toThrow()
    expect(service.delete(label.id)).toBe(true)
    expect(statusOf(service, course.id, label.id)).toBeUndefined()
  })

  it('labels instructionals imported from BJJ Fanatics as such', async () => {
    const { db, service } = setup()
    const course = db.createInstructional('Systematically Attacking From Top Pins')
    await service.refresh()
    expect(statusOf(service, course.id, 'academy:bjj-fanatics')).toBeUndefined()
    db.saveFanaticsLink({ productId: 'p1', instructionalId: course.id, title: 'Top Pins', status: 'imported', error: null })
    await service.refresh()
    expect(statusOf(service, course.id, 'academy:bjj-fanatics')).toBe('auto')
  })

  it('knows an instructional is on BJJ Fanatics from chapters taken from its product page', async () => {
    const { db, service } = setup()
    const course = db.createInstructional('Gordon Ryan - Systematizing Closed Guard')
    const video = db.createVideo({ instructionalId: course.id, title: 'Volume 1', sourcePath: '/Library/Closed Guard/1.mp4', sourceSize: 1, sourceMtimeMs: 1 })
    await service.refresh()
    expect(statusOf(service, course.id, 'academy:bjj-fanatics')).toBeUndefined()
    db.replaceVideoChapters(video.id, 'bjjfanatics', [{ title: 'Introduction', startMs: 0 }], { sourceUrl: 'https://bjjfanatics.com/products/systemizing-closed-guard-by-gordon-ryan' })
    await service.refresh()
    const label = service.library().assignments.find(item => item.instructionalId === course.id && item.labelId === 'academy:bjj-fanatics')
    expect(label?.evidence).toBe('Chapters from its BJJ Fanatics page')
  })

  it('forgets labels with their instructional', async () => {
    const { db, service } = setup()
    const course = db.createInstructional('Kimura trap')
    await service.refresh()
    expect(service.library().assignments.length).toBeGreaterThan(0)
    db.deleteInstructional(course.id)
    expect(service.library().assignments).toEqual([])
    expect(db.labelRuns().size).toBe(0)
  })
})
