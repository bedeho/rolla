import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followLibrary, RETRY_MS } from '../src/renderer/src/library-feed'
import { libraryChanges } from '../src/renderer/src/ui-helpers'

const library = () => ({
  instructionals: [{ id: 'a', title: 'Half Guard' }, { id: 'b', title: 'Leg Locks' }],
  videos: [{ id: 'v1', instructionalId: 'a', stage: 'ready' }, { id: 'v2', instructionalId: 'b', stage: 'transcribing' }]
})

describe('what a newly read library changes', () => {
  // The window keeps whatever it is given until it next renders, so an idle one must be given nothing.
  it('is nothing when the library is as shown', () => {
    expect(libraryChanges(library(), library())).toEqual({})
  })

  it('is only the list that differs', () => {
    const progressed = library()
    progressed.videos[1].stage = 'ready'
    expect(libraryChanges(library(), progressed)).toEqual({ videos: progressed.videos })
    const covered = library()
    covered.instructionals[0].title = 'Deep Half Guard'
    expect(libraryChanges(library(), covered)).toEqual({ instructionals: covered.instructionals })
  })

  it('is a list that got longer, shorter or empty', () => {
    expect(libraryChanges({ instructionals: [], videos: [] }, library())).toEqual(library())
    expect(libraryChanges(library(), { ...library(), videos: [] })).toEqual({ videos: [] })
  })
})

describe('following the library', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** A feed whose reads end when told to. */
  function follow() {
    const reads: Array<{ done(): void; fail(error: Error): void }> = []
    const failures: unknown[] = []
    let change = () => {}
    const unsubscribe = vi.fn()
    const feed = followLibrary({
      read: () => new Promise<void>((done, fail) => { reads.push({ done, fail }) }),
      onChanged: listener => { change = listener; return unsubscribe },
      onFailure: error => failures.push(error)
    })
    const settle = () => vi.advanceTimersByTimeAsync(0)
    return { feed, reads, failures, unsubscribe, settle, change: () => change() }
  }

  it('reads once at first, then only when the library changed', async () => {
    const { reads, change, settle } = follow()
    expect(reads).toHaveLength(1)
    reads[0].done()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(reads).toHaveLength(1)
    change()
    expect(reads).toHaveLength(2)
    reads[1].done(); await settle()
    expect(reads).toHaveLength(2)
  })

  it('reads once more for any number of changes during a read', async () => {
    const { reads, change, settle } = follow()
    change(); change(); change()
    expect(reads).toHaveLength(1)
    reads[0].done(); await settle()
    expect(reads).toHaveLength(2)
    reads[1].done(); await settle()
    expect(reads).toHaveLength(2)
  })

  it('keeps trying after a failure, and passes on only the first in a row', async () => {
    const { reads, failures, settle } = follow()
    reads[0].fail(new Error('locked')); await settle()
    expect(failures).toEqual([new Error('locked')])
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    reads[1].fail(new Error('still locked')); await settle()
    expect(failures).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    reads[2].done()
    await vi.advanceTimersByTimeAsync(10 * RETRY_MS)
    expect(reads).toHaveLength(3)
  })

  it('passes on a failure that comes after it worked again', async () => {
    const { reads, failures, change, settle } = follow()
    reads[0].fail(new Error('first')); await vi.advanceTimersByTimeAsync(RETRY_MS)
    reads[1].done(); await settle()
    change(); reads[2].fail(new Error('second')); await settle()
    expect(failures).toEqual([new Error('first'), new Error('second')])
  })

  it('tries at once when asked to, and says when that is done', async () => {
    const { feed, reads, settle } = follow()
    reads[0].fail(new Error('locked')); await settle()
    let done = false
    void feed.refresh().then(() => { done = true })
    expect(reads).toHaveLength(2)
    await settle(); expect(done).toBe(false)
    reads[1].done(); await settle()
    expect(done).toBe(true)
    await vi.advanceTimersByTimeAsync(10 * RETRY_MS)
    expect(reads).toHaveLength(2)
  })

  it('stops for good', async () => {
    const { feed, reads, failures, unsubscribe } = follow()
    feed.stop()
    expect(unsubscribe).toHaveBeenCalledOnce()
    reads[0].fail(new Error('too late'))
    await vi.advanceTimersByTimeAsync(10 * RETRY_MS)
    expect(reads).toHaveLength(1)
    expect(failures).toEqual([])
  })
})
