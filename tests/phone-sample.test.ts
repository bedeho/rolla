import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromPosition, sampleLibrary } from '../mobile/src/sample'
import type { PhoneRpc, PhoneRpcMethod } from '../src/renderer/src/phone-link'

/** Asks as the screens do (phone/src/connection.ts), with the answer's type. */
const ask = <M extends PhoneRpcMethod>(library: ReturnType<typeof sampleLibrary>, method: M, params: PhoneRpc[M]['params']) => library.rpc(method, params) as Promise<PhoneRpc[M]['result']>

const box = (type: string, body: number[]) => {
  const bytes = new Uint8Array(8 + body.length)
  new DataView(bytes.buffer).setUint32(0, bytes.length)
  bytes.set([...type].map(letter => letter.charCodeAt(0)), 4)
  bytes.set(body, 8)
  return bytes
}
const file = (...boxes: Uint8Array[]) => {
  const bytes = new Uint8Array(boxes.reduce((sum, item) => sum + item.length, 0))
  let at = 0
  for (const item of boxes) { bytes.set(item, at); at += item.length }
  return bytes.buffer
}
const header = [box('ftyp', [1]), box('moov', [2, 2])]
const second = (index: number) => [box('moof', [index]), box('mdat', [index, index, index])]
const video = file(...header, ...second(0), ...second(1), ...second(2), box('mfra', [9]))

afterEach(() => vi.unstubAllGlobals())

describe('the sample library', () => {
  it('starts a video from the piece its position is in, after the header', () => {
    expect(new Uint8Array(fromPosition(video, 0))).toEqual(new Uint8Array(video))
    expect(new Uint8Array(fromPosition(video, 1999))).toEqual(new Uint8Array(file(...header, ...second(1), ...second(2), box('mfra', [9]))))
    // Past the end: the last piece, so the player still gets a picture.
    expect(new Uint8Array(fromPosition(video, 60_000))).toEqual(new Uint8Array(file(...header, ...second(2), box('mfra', [9]))))
  })

  it('sends no more than the player granted', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(200 * 1024) }))
    let received = 0
    let ended = false
    const channel = sampleLibrary().openMedia({ kind: 'cover', instructionalId: 'sample-guard' }, {
      initialCredit: 64 * 1024, onBytes: bytes => { received += bytes.byteLength }, onEnd: () => { ended = true }, onError: message => { throw new Error(message) },
    })
    await vi.waitFor(() => expect(received).toBe(64 * 1024))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect([received, ended]).toEqual([64 * 1024, false])
    channel.grant(1024 * 1024)
    await vi.waitFor(() => expect(ended).toBe(true))
    expect(received).toBe(200 * 1024)
    expect(channel.received()).toBe(received)
  })

  it('remembers what was watched, starred and answered, and tells the screens', async () => {
    const library = sampleLibrary()
    const events: string[] = []
    library.onEvent(event => events.push(event.what))
    await ask(library, 'record', { videoId: 'sample-guard-1', startMs: 0, endMs: 5000 })
    await ask(library, 'record', { videoId: 'sample-guard-1', startMs: 4000, endMs: 9000 })
    await ask(library, 'place', { instructionalId: 'sample-guard', videoId: 'sample-guard-1', positionMs: 9000 })
    await ask(library, 'setFavourite', { instructionalId: 'sample-guard', favourite: true })
    const guard = (await ask(library, 'library', {})).instructionals.find(item => item.id === 'sample-guard')!
    expect(guard).toMatchObject({ favourite: true, watchedMs: 9000, videoCount: 2, resume: { videoId: 'sample-guard-1', positionMs: 9000, chapter: 'Break the posture' } })
    expect(events).toEqual(['watch', 'watch', 'place', 'favourites'])

    const { questions } = await ask(library, 'quiz', { videoId: 'sample-guard-1' })
    expect(questions[0].evidenceMs).toBeGreaterThanOrEqual(questions[0].segmentStartMs)
    expect(questions[0].evidenceMs).toBeLessThan(questions[0].segmentEndMs)
    expect(await ask(library, 'quizAnswer', { questionId: questions[0].id, choice: questions[0].correctIndex })).toEqual({ result: 'correct' })
  })

  it('has every label it applies', async () => {
    const { labels, areas, applied } = await ask(sampleLibrary(), 'catalogue', {})
    for (const item of applied) for (const [index] of item.labels) expect(labels[index]).toBeDefined()
    for (const label of labels) expect(areas.map(area => area.id)).toContain(label.category)
  })
})
