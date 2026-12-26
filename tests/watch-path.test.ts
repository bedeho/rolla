import { describe, expect, it } from 'vitest'
import type { QuizSegmentResult } from '../src/shared/watch-quiz'
import {
  endsIn, finishLine, groupOf, hasPath, isEnding, lengthLabel, partAfter, partAt, partIdea, partKey, partResults, pathBlocks, pathCaption, pathFinish, pathLine, resumeIn, rightSoFar, stillAt, watchPath, wholeCaption,
  type PathPart, type PathVideo,
} from '../src/shared/watch-path'

const minutes = (count: number) => count * 60_000
const video = (id: string, patch: Partial<PathVideo> = {}): PathVideo => ({ id, name: id, label: null, durationMs: minutes(5), chapters: [], ...patch })
const withChapters = (id: string, label: string, count: number): PathVideo =>
  video(id, { label, durationMs: minutes(4 * count), chapters: Array.from({ length: count }, (_, index) => ({ title: `${label} chapter ${index + 1}`, startMs: minutes(4 * index) })) })
const volumes = watchPath([withChapters('a', 'Volume 1', 13), withChapters('b', 'Volume 2', 18)])
const all = volumes.flatMap(group => group.parts)
const upTo = (last: PathPart) => (part: PathPart) => all.findIndex(item => partKey(item) === partKey(part)) < all.findIndex(item => partKey(item) === partKey(last))
const segment = (videoId: string, startMs: number, last: QuizSegmentResult['last'], rewatchMs = startMs): QuizSegmentResult =>
  ({ videoId, videoLabel: '', startMs, title: '', chapter: true, asked: 1, correct: 0, wrong: 0, skipped: 0, last, lastAt: 1, concept: '', rewatchMs })

describe('where a part carries on', () => {
  const [first, second] = volumes[0].parts
  const at = (videoId: string, positionMs: number, updatedAt = 1) => ({ videoId, positionMs, updatedAt })
  it('is where it was last left off, whatever was watched elsewhere since', () => {
    const places = [at('a', minutes(5), 2), at('a', minutes(6), 1), at('a', minutes(1), 3), at('b', minutes(5), 4)]
    expect(resumeIn(volumes, second, places)).toBe(minutes(5))
    expect(resumeIn(volumes, first, places)).toBe(minutes(1))
  })
  it('is its start when it was never played, only passed by, or played to its end', () => {
    expect(resumeIn(volumes, second, [])).toBe(minutes(4))
    expect(resumeIn(volumes, second, [at('a', minutes(4) + 2000)])).toBe(minutes(4))
    // Passed by again later: where it was left before still holds.
    expect(resumeIn(volumes, second, [at('a', minutes(6), 1), at('a', minutes(4) + 2000, 2)])).toBe(minutes(6))
    expect(resumeIn(volumes, second, [at('a', minutes(8) - 5000)])).toBe(minutes(4))
    expect(resumeIn(volumes, second, [at('a', minutes(8) - 20_000)])).toBe(minutes(8) - 20_000)
  })
  it('goes by the half of a very short chapter, and not by the end of a video whose length is unknown', () => {
    const short = watchPath([video('a', { durationMs: 40_000, chapters: [{ title: 'One', startMs: 0 }, { title: 'Two', startMs: 20_000 }] })])
    expect(resumeIn(short, short[0].parts[0], [at('a', 8000)])).toBe(8000)
    expect(resumeIn(short, short[0].parts[0], [at('a', 15_000)])).toBe(0)
    const unknown = watchPath([video('a', { durationMs: null }), video('b')])
    expect(resumeIn(unknown, unknown[0].parts[0], [at('a', minutes(50))])).toBe(minutes(50))
  })
  it('works for whole videos without chapters', () => {
    const plain = watchPath([video('1'), video('2')])
    expect(resumeIn(plain, plain[0].parts[1], [at('1', minutes(1)), at('2', minutes(3))])).toBe(minutes(3))
  })
})

describe('what an instructional is made of', () => {
  it('has a group of chapters for each volume', () => {
    expect(volumes.map(group => [group.title, group.unit, group.parts.length])).toEqual([['Volume 1', 'chapter', 13], ['Volume 2', 'chapter', 18]])
    expect(volumes[0].parts[12]).toMatchObject({ startMs: minutes(48), endMs: minutes(52) })
  })
  it('has short videos in the sections they come in', () => {
    const groups = watchPath([video('1', { section: 'Crab Ride' }), video('2', { section: 'Crab Ride' }), video('3', { section: 'X Hook' })])
    expect(groups.map(group => [group.title, group.unit, group.parts.length])).toEqual([['Crab Ride', 'video', 2], ['X Hook', 'video', 1]])
  })
  it('is one plain list without either, and calls numbered volumes volumes', () => {
    expect(watchPath([video('1'), video('2')])).toMatchObject([{ title: null, unit: 'video', parts: [{}, {}] }])
    expect(watchPath([video('1', { name: 'Volume 1' }), video('2', { name: 'Volume 2' })])[0].unit).toBe('volume')
    expect(watchPath([video('1', { name: 'Part 1' }), video('2', { name: 'Part 2' })])[0].unit).toBe('part')
  })
  it('keeps a volume without chapters as one part among those that have them', () => {
    const groups = watchPath([withChapters('a', 'Volume 1', 3), video('b', { label: 'Volume 2' })])
    expect(groups[1]).toMatchObject({ title: 'Volume 2', unit: 'video', parts: [{ videoId: 'b', chapter: false }] })
  })
  it('has nothing to show for a single video without chapters', () => {
    expect(hasPath(watchPath([video('only')]))).toBe(false)
    expect(hasPath(watchPath([withChapters('only', 'Volume 1', 2)]))).toBe(true)
    expect(hasPath([])).toBe(false)
  })
})

describe('where someone is, and what follows', () => {
  it('finds the part playing and the one after it, into the next volume', () => {
    const last = partAt(volumes, 'a', minutes(51))!
    expect(last.title).toBe('Volume 1 chapter 13')
    expect(partAfter(volumes, last)?.title).toBe('Volume 2 chapter 1')
    expect(partAfter(volumes, all[all.length - 1])).toBeNull()
    expect(partAt(volumes, 'gone', 0)).toBeNull()
    expect(groupOf(volumes, null)).toBe(-1)
  })
  it('says so in words that fit what the instructional has', () => {
    const now = volumes[1].parts[8]
    expect(pathCaption(volumes, 1, upTo(now))).toEqual({ where: 'Volume 2 of 2', progress: '8 of 18 chapters done' })
    expect(pathLine(volumes, 1, upTo(now))).toBe('Volume 2, 8 of 18 chapters')
    const sections = watchPath([video('1', { section: 'Crab Ride' }), video('2', { section: 'X Hook' }), video('3', { section: 'X Hook' })])
    expect(pathCaption(sections, 1, part => part.videoId === '2')).toEqual({ where: 'X Hook', progress: '1 of 2 videos done' })
    // A section of one video would only repeat that video's name.
    expect(pathCaption(sections, 0, part => part.videoId === '2')).toEqual({ where: '1 of 3 videos done', progress: '' })
    expect(pathLine(sections, 0, part => part.videoId === '2')).toBe('1 of 3 videos done')
    const plain = watchPath([video('1'), video('2')])
    expect(pathCaption(plain, 0, part => part.videoId === '1')).toEqual({ where: '1 of 2 videos done', progress: '' })
    expect(pathCaption(plain, -1, () => false)).toEqual({ where: '', progress: '' })
  })
  it('sums up everything, and knows when a part is ending and what it is about', () => {
    expect(wholeCaption(volumes, upTo(volumes[1].parts[8]))).toBe('21 of 31 chapters done')
    expect(wholeCaption(watchPath([video('1'), video('2')]), () => true)).toBe('2 of 2 videos done')
    const part = volumes[0].parts[1]
    expect([minutes(8) - 1500, minutes(8) + 300, minutes(7)].map(at => isEnding(part, at))).toEqual([true, true, false])
    const known = [{ videoId: 'a', startMs: minutes(4), concept: 'Hips close' }]
    expect(partIdea(part, known)).toBe('Hips close')
    expect(partIdea(volumes[0].parts[2], known)).toBe('')
    // A whole video has many ideas: none of them stands for it.
    expect(partIdea({ ...part, chapter: false }, known)).toBe('')
  })
  it('counts down only at the end of a part long enough for it, at the speed it plays', () => {
    const part = volumes[0].parts[0]
    expect(endsIn(part, minutes(4) - 11_000, 1)).toBeNull()
    expect(endsIn(part, minutes(4) - 7500, 1)).toBe(8)
    expect(endsIn(part, minutes(4) - 16_000, 2)).toBe(8)
    expect(endsIn(part, minutes(4), 1)).toBeNull()
    expect(endsIn({ ...part, endMs: 20_000 }, 15_000, 1)).toBeNull()
    expect(endsIn({ ...part, endMs: null }, 15_000, 1)).toBeNull()
  })
  it('names lengths, and pictures a part from inside it', () => {
    expect([lengthLabel(minutes(4)), lengthLabel(20_000), lengthLabel(minutes(87)), lengthLabel(minutes(120)), lengthLabel(null)]).toEqual(['4 min', '1 min', '1 h 27 min', '2 h', ''])
    expect(stillAt(volumes[0].parts[1])).toBe(minutes(4) + 60_000)
    expect(stillAt({ ...volumes[0].parts[0], endMs: 20_000 })).toBe(7000)
  })
})

describe('the blocks', () => {
  const now = volumes[1].parts[8]
  it('show each chapter, with the one playing apart', () => {
    const row = pathBlocks(volumes, now, upTo(now), 358)
    expect(row.groups.map(group => group.blocks.map(block => block.state[0]).join(''))).toEqual(['d'.repeat(13), `${'d'.repeat(8)}n${'l'.repeat(9)}`])
    expect(row).toMatchObject({ gap: 2, groupGap: 8, foldedWidth: 0 })
  })
  it('fold the other volumes when there is no room, showing how much of each is done', () => {
    const eight = watchPath(Array.from({ length: 8 }, (_, index) => withChapters(`v${index}`, `Volume ${index + 1}`, 12)))
    const row = pathBlocks(eight, eight[4].parts[4], part => ['v0', 'v1'].includes(part.videoId) || (part.videoId === 'v2' && part.startMs < minutes(24)), 358)
    expect(row.groups.map(group => group.folded)).toEqual([true, true, true, true, false, true, true, true])
    expect(row.groups.map(group => group.blocks[0].share).slice(0, 4)).toEqual([1, 1, 0.5, 0])
    expect(row.foldedWidth).toBe(17)
    // With more room they all show.
    expect(pathBlocks(eight, eight[4].parts[4], () => false, 1000).groups.every(group => !group.folded)).toBe(true)
  })
  it.each([[66, 358], [159, 358], [159, 296], [20, 268]])('always fit: %i videos in %i pixels', (count, width) => {
    const plain = watchPath(Array.from({ length: count }, (_, index) => video(String(index))))
    const { gap } = pathBlocks(plain, plain[0].parts[0], () => false, width)
    expect(width - (count - 1) * gap).toBeGreaterThanOrEqual(count)
  })
  it('do not make a section of one video look like half of everything', () => {
    const uneven = watchPath([video('intro', { section: 'Introduction' }), ...Array.from({ length: 94 }, (_, index) => video(String(index), { section: `Section ${Math.floor(index / 9)}` }))])
    const row = pathBlocks(uneven, uneven[0].parts[0], () => false, 430)
    const others = row.groups.length - 1
    const playing = 430 - others * (row.foldedWidth + row.groupGap)
    expect(playing).toBeLessThan(row.foldedWidth * 1.5)
  })
  it('still fit with many sections', () => {
    const many = watchPath(Array.from({ length: 159 }, (_, index) => video(String(index), { section: `Section ${Math.floor(index / 11)}` })))
    const { foldedWidth, groupGap, gap, groups } = pathBlocks(many, many[3].parts[2], () => false, 296)
    const others = groups.length - 1
    expect(others * (foldedWidth + groupGap) + 11 * 4 + 10 * gap).toBeLessThanOrEqual(296)
  })
})

describe('questions answered', () => {
  const [first, second, third] = volumes[1].parts
  const results = partResults(volumes, [segment('b', first.startMs, 'correct'), segment('b', second.startMs, 'wrong', second.startMs + 5000), segment('b', third.startMs, 'skipped')])
  it('mark a part right or missed by its last answer, and leave out what was skipped', () => {
    expect(results.get(partKey(first))?.result).toBe('right')
    expect(results.get(partKey(second))).toEqual({ result: 'missed', fromMs: second.startMs + 5000 })
    expect(results.has(partKey(third))).toBe(false)
    expect(rightSoFar(volumes, 1, results)).toBe(1)
    expect(rightSoFar(volumes, 0, results)).toBe(0)
  })
  it('count for the video they are in when it has no chapters', () => {
    const plain = watchPath([video('1'), video('2')])
    const own = partResults(plain, [segment('1', 0, 'correct'), segment('1', minutes(2), 'wrong', minutes(3)), segment('2', 0, 'correct')])
    expect(own.get('1:0')).toEqual({ result: 'missed', fromMs: minutes(3) })
    expect(rightSoFar(plain, 0, own)).toBe(1)
  })
})

describe('finishing', () => {
  const last = volumes[1].parts[17]
  const everything = () => true
  const none = new Map()
  it('says a volume is done, with what was missed to watch again', () => {
    const missed = volumes[1].parts[5]
    const results = partResults(volumes, volumes[1].parts.map(part => segment('b', part.startMs, part === missed ? 'wrong' : 'correct', part.startMs + minutes(3))))
    const finish = pathFinish(volumes, last, everything, results)!
    expect(finish).toMatchObject({ title: 'Volume 2 done', score: '17 of 18 right', againLabel: 'Watch the one you missed', next: null, nextLabel: null })
    expect(finish.states.filter(state => state === 'missed')).toHaveLength(1)
    // Early enough in the chapter for its question to come up again.
    expect(finish.again).toEqual([{ part: missed, fromMs: missed.startMs + minutes(4) * 0.45 }])
  })
  it('offers the next volume, and says how long it was when nothing was asked', () => {
    const finish = pathFinish(volumes, volumes[0].parts[12], everything, none)!
    expect(finish).toMatchObject({ title: 'Volume 1 done', score: '13 chapters, 52 min', againLabel: null, nextLabel: 'Play Volume 2' })
    expect(finish.next?.videoId).toBe('b')
  })
  it('stays away in the middle of a volume, or when much of it was skipped', () => {
    expect(pathFinish(volumes, volumes[1].parts[3], everything, none)).toBeNull()
    expect(pathFinish(volumes, last, part => part === last, none)).toBeNull()
    // One chapter of eighteen passed over is still done.
    expect(pathFinish(volumes, last, part => part !== volumes[1].parts[0], none)?.states[0]).toBe('later')
  })
  it('does not stop at sections of short videos, only at the end of them all', () => {
    const sections = watchPath([video('1', { section: 'Crab Ride' }), video('2', { section: 'X Hook' }), video('3', { section: 'X Hook' })])
    expect(pathFinish(sections, sections[0].parts[0], everything, none)).toBeNull()
    expect(pathFinish(sections, sections[1].parts[1], everything, none)).toMatchObject({ title: 'All 3 videos done', score: '3 videos, 15 min' })
  })
  it('has nothing to say about a single video', () => {
    const only = watchPath([video('only')])
    expect(pathFinish(only, only[0].parts[0], everything, none)).toBeNull()
  })
  it.each([[18, 358, 300, false], [66, 358, 300, false], [18, 392, 200, false], [18, 640, 420, true], [2, 358, 300, false], [5, 358, 300, false]])('draws a line of %i stops that stays inside %i by %i', (parts, width, height, big) => {
    const line = finishLine(parts, width, height, big)
    expect(line.points).toHaveLength(parts)
    expect(line.height).toBeLessThanOrEqual(height)
    for (const [x, y] of line.points) {
      expect(x).toBeGreaterThanOrEqual(line.radius); expect(x).toBeLessThanOrEqual(width - line.radius)
      expect(y).toBeGreaterThanOrEqual(line.radius); expect(y).toBeLessThanOrEqual(line.height - line.radius)
    }
    expect(line.path).not.toMatch(/NaN|undefined/)
  })
})
