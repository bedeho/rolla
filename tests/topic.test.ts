import { describe, expect, it } from 'vitest'
import { reachedTopicEnd, topicAt } from '../src/shared/topic'

const chapters = [{ title: 'Intro', startMs: 5_000 }, { title: 'Hook', startMs: 60_000 }, { title: 'Sweep', startMs: 120_000 }]

describe('the topic of a moment', () => {
  it('is its chapter, up to where the next one starts', () => {
    expect(topicAt(chapters, 75_000, 200_000)).toEqual({ title: 'Hook', startMs: 60_000, endMs: 120_000, next: 'Sweep' })
    expect(topicAt(chapters, 59_800, 200_000)?.title).toBe('Hook')
  })
  it('ends with the video for the last chapter, or nowhere when its length is unknown', () => {
    expect(topicAt(chapters, 150_000, 200_000)).toMatchObject({ endMs: 200_000, next: null })
    expect(topicAt(chapters, 150_000, null)?.endMs).toBeNull()
  })
  it('is unknown without chapters, and before the first', () => {
    expect(topicAt([], 75_000, 200_000)).toBeNull()
    expect(topicAt(chapters, 1_000, 200_000)).toBeNull()
  })
})

describe('reaching the end of a topic', () => {
  const hook = topicAt(chapters, 75_000, 200_000)
  it('happens when playback passes it', () => {
    expect(reachedTopicEnd(hook, 119_900, 120_150)).toBe(true)
    expect(reachedTopicEnd(hook, 119_000, 119_250)).toBe(false)
  })
  it('happens once: carrying on from there plays on', () => {
    expect(reachedTopicEnd(hook, 120_150, 120_400)).toBe(false)
    expect(reachedTopicEnd(hook, 179_900, 180_150)).toBe(false)
  })
  it('does not happen when jumping over it', () => {
    expect(reachedTopicEnd(hook, 80_000, 130_000)).toBe(false)
  })
  it('does not happen without a topic, or in the last one', () => {
    expect(reachedTopicEnd(null, 119_900, 120_150)).toBe(false)
    expect(reachedTopicEnd(topicAt(chapters, 150_000, 200_000), 199_900, 200_000)).toBe(false)
  })
})
