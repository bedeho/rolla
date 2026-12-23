import { describe, expect, it } from 'vitest'
import { candidates, cleanTitle, judgeRequest, pickStarts, realStarts, scoreStarts, scoreTitle, titleRequest, total, trainSplitter, windowRequests, wordTitle, type BenchVideo } from '../bench/chapters'

/** A lesson of five-minute chapters, each opened with the same kind of words. */
function lesson(id: string, topics: string[], split: BenchVideo['split'] = 'practice'): BenchVideo {
  const lines = topics.flatMap((topic, chapter) => Array.from({ length: 60 }, (_, i) => {
    const startMs = chapter * 300_000 + i * 5000
    return { startMs, endMs: startMs + 4500, text: i === 0 ? `Now let's look at the ${topic}.` : `I keep the ${topic} tight and move my hip number ${i % 7}.` }
  }))
  return { id, instructional: 'Course', instructor: 'someone', title: id, durationMs: topics.length * 300_000, lines, split, chapters: topics.map((title, i) => ({ title, startMs: i * 300_000 })) }
}

describe('chapter benchmark scoring', () => {
  it('counts each real start once and each proposal once', () => {
    expect(scoreStarts([100_000, 104_000, 400_000], [102_000, 300_000], 15_000)).toEqual({ found: 1, proposed: 3, real: 2 })
    expect(scoreStarts([110_000, 100_000], [100_000, 111_000], 15_000).found).toBe(2)
  })
  it('scores nothing proposed as nothing found', () => {
    expect(total([scoreStarts([], [60_000], 15_000)])).toEqual({ recall: 0, precision: 0, f1: 0 })
    expect(total([{ found: 1, proposed: 2, real: 1 }])).toEqual({ recall: 1, precision: 0.5, f1: 2 / 3 })
  })
  it('leaves the chapter that opens the video out of the starts to find', () => {
    expect(realStarts(lesson('a', ['armbar', 'triangle']))).toEqual([300_000])
  })
  it('compares titles by their words, and says how many were really said', () => {
    expect(scoreTitle('Finishing the Armbars', 'Armbar finish', 'here is the armbar').overlap).toBe(1)
    expect(scoreTitle('Kimura Armbar', 'Triangle', 'here is the armbar')).toEqual({ overlap: 0, grounded: 0.5 })
    expect(scoreTitle('', 'Triangle', 'triangle')).toEqual({ overlap: 0, grounded: 0 })
  })
})

describe('finding chapter starts', () => {
  it('learns how chapters open and finds them in a lesson on other topics', () => {
    const splitter = trainSplitter([lesson('a', ['armbar', 'triangle', 'omoplata', 'kimura']), lesson('b', ['berimbolo', 'backtake', 'crucifix'])])
    const unseen = lesson('c', ['toreando', 'headquarters', 'smash', 'longstep'], 'test')
    expect(pickStarts(candidates(unseen, splitter), 0).map(item => item.startMs)).toEqual([300_000, 600_000, 900_000])
  })
  it('keeps starts a chapter apart, the better one first', () => {
    const items = [{ startMs: 100_000, score: 1 }, { startMs: 130_000, score: 3 }, { startMs: 400_000, score: 2 }, { startMs: 700_000, score: -1 }]
    expect(pickStarts(items, 0).map(item => item.startMs)).toEqual([130_000, 400_000])
    expect(pickStarts(items, 0, 1).map(item => item.startMs)).toEqual([130_000])
  })
})

describe('what the model is asked', () => {
  const video = lesson('a', ['armbar', 'triangle'])
  it('never shows the model the real chapter titles', () => {
    const marked = { ...video, chapters: video.chapters.map(chapter => ({ ...chapter, title: 'SECRET' })) }
    const asked = [...windowRequests(marked), judgeRequest(marked, 300_000), titleRequest(marked, 0, 300_000)]
    expect(JSON.stringify(asked)).not.toContain('SECRET')
  })
  it('numbers every line it offers as a start', () => {
    for (const request of windowRequests(video)) expect(request.user.split('\n')).toHaveLength(request.starts.length)
  })
  it('reads only the chapter it names', () => {
    expect(titleRequest(video, 300_000, 600_000).user).not.toContain('armbar')
    expect(wordTitle(video, 300_000, 600_000)).toContain('Triangle')
  })
  it('tidies a reply into a title', () => {
    expect(cleanTitle('Title: "Knee Slide From Headquarters."\nBecause…')).toBe('Knee Slide From Headquarters')
  })
})
