import { spawnSync } from 'node:child_process'
import ffmpegPath from 'ffmpeg-static'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playbackArgs } from '../src/main/playback-stream'
import { streamType, VideoFeed } from '../src/renderer/src/video-feed'

/** The start of a stream as Rolla makes them, of a test picture with or without sound. */
function streamOf(sound: boolean): Buffer {
  const lavfi = `testsrc2=size=320x180:rate=25:duration=2${sound ? '[out0];sine=duration=2[out1]' : ''}`
  const args = playbackArgs(lavfi, 0)
  args.splice(args.indexOf('-i'), 0, '-f', 'lavfi')
  return spawnSync(ffmpegPath!, args).stdout
}

describe('what a stream holds', () => {
  it('names its picture, and its sound only when it has some', () => {
    expect(streamType(streamOf(true))).toMatch(/^video\/mp4; codecs="avc1\.[0-9a-f]{6}, mp4a\.40\.2"$/)
    expect(streamType(streamOf(false))).toMatch(/^video\/mp4; codecs="avc1\.[0-9a-f]{6}"$/)
  })

  it('waits for the whole header', () => {
    const stream = streamOf(true)
    expect(streamType(stream.subarray(0, 0))).toBeNull()
    expect(streamType(stream.subarray(0, 20))).toBeNull()
    expect(streamType(stream.subarray(0, 200))).toBeNull()
  })
})

// ---------- The player's side, with stand-ins that keep only what the feed relies on ----------

/** Seconds loaded, as the element and its buffer share them. */
type Loaded = { ranges: Array<[number, number]> }
const HEAD = streamOf(false).subarray(0, 2000)
/** One piece of a stream: its header first, and then a second of video each. */
const pieces = (seconds: number) => [HEAD, ...Array.from({ length: seconds }, () => new Uint8Array(1))]

class FakeBuffer extends EventTarget {
  updating = false
  timestampOffset = 0
  private second = 0
  constructor(private loaded: Loaded, private source: FakeSource) { super() }
  private update(change: () => void) {
    if (this.updating) throw new DOMException('Still updating', 'InvalidStateError')
    this.source.readyState = 'open'
    this.updating = true
    queueMicrotask(() => { change(); this.updating = false; this.dispatchEvent(new Event('updateend')) })
  }
  appendBuffer(piece: Uint8Array) {
    this.update(() => {
      if (piece.length > 1) { this.second = 0; return }
      const start = this.timestampOffset + this.second++
      const last = this.loaded.ranges.at(-1)
      if (last && Math.abs(last[1] - start) < 0.01) last[1] = start + 1
      else this.loaded.ranges.push([start, start + 1])
    })
  }
  remove(from: number, to: number) {
    this.update(() => { this.loaded.ranges = this.loaded.ranges.map(([a, b]): [number, number] => (from <= a ? [Math.max(a, Math.min(b, to)), b] : [a, b])).filter(([a, b]) => b > a) })
  }
  abort() { if (this.updating) throw new DOMException('Still removing', 'InvalidStateError') }
}

class FakeSource extends EventTarget {
  static loaded: Loaded
  static last: FakeSource
  readyState = 'closed'
  duration = NaN
  constructor() { super(); FakeSource.last = this; queueMicrotask(() => { this.readyState = 'open'; this.dispatchEvent(new Event('sourceopen')) }) }
  addSourceBuffer() { return new FakeBuffer(FakeSource.loaded, this) }
  /** As in a browser: the length becomes that of what has loaded. */
  endOfStream(problem?: string) { this.readyState = 'ended'; if (!problem) this.duration = FakeSource.loaded.ranges.at(-1)?.[1] ?? 0 }
}

class FakeVideo extends EventTarget {
  src = ''
  error = null
  readyState = 4
  private at = 0
  play = vi.fn()
  pause = vi.fn()
  get currentTime() { return this.at }
  set currentTime(to: number) { this.at = Math.min(to, FakeSource.last.duration || Infinity); this.dispatchEvent(new Event('seeking')) }
  /** Plays on without a jump. */
  playTo(at: number) { this.at = at; this.dispatchEvent(new Event('timeupdate')) }
  get buffered() { const { ranges } = FakeSource.loaded; return { length: ranges.length, start: (i: number) => ranges[i][0], end: (i: number) => ranges[i][1] } }
}

describe('jumping in a playing video', () => {
  /** Where each stream asked for starts, in seconds, and whether it is still wanted. */
  let streams: Array<{ from: number; signal: AbortSignal; sent: number }>
  /** How much video there is, and what the main process answers. */
  let length: number, status: number
  let video: FakeVideo
  let feeds: VideoFeed[]
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
  const play = async (atMs: number, durationMs: number | null = 600_000) => { const feed = new VideoFeed(video as unknown as HTMLVideoElement, 'video 1', durationMs, atMs); feeds.push(feed); await settle(); return feed }

  beforeEach(() => {
    streams = []; feeds = []; length = 600; status = 200
    FakeSource.loaded = { ranges: [] }
    video = new FakeVideo()
    vi.stubGlobal('MediaSource', FakeSource)
    vi.stubGlobal('HTMLMediaElement', { HAVE_FUTURE_DATA: 3 })
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:feed')
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined)
    vi.stubGlobal('fetch', async (address: string, { signal }: { signal: AbortSignal }) => {
      const from = Number(new URL(address).searchParams.get('start')) / 1000
      const stream = { from, signal, sent: 0 }
      streams.push(stream)
      const parts = pieces(Math.max(0, Math.ceil(length - from)))
      return new Response(new ReadableStream<Uint8Array>({ pull: control => { if (stream.sent < parts.length) control.enqueue(new Uint8Array(parts[stream.sent++])); else control.close() } }, { highWaterMark: 0 }), { status })
    })
  })
  afterEach(async () => { for (const feed of feeds) feed.stop(); await settle(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('starts a little before the place asked for, and is at that place', async () => {
    await play(160_000)
    expect(streams.map(stream => stream.from)).toEqual([159.5])
    expect(video.currentTime).toBe(160)
  })

  it('moves within what has loaded, back and on, without a new stream', async () => {
    const feed = await play(160_000)
    video.playTo(170)
    for (const at of [165_000, 175_000, 160_000, 160_040]) {
      expect(feed.jump(at)).toBe(true)
      expect(video.currentTime).toBe(at / 1000)
    }
    await settle()
    expect(streams).toHaveLength(1)
  })

  it('starts a new stream anywhere else, and ends the one before', async () => {
    const feed = await play(160_000)
    for (const at of [400, 100]) {
      expect(feed.jump(at * 1000)).toBe(false)
      await settle()
      expect(video.currentTime).toBe(at)
      expect(FakeSource.loaded.ranges).toHaveLength(1)
      expect(FakeSource.loaded.ranges[0][0]).toBe(at - 0.5)
    }
    expect(streams.map(stream => [stream.from, stream.signal.aborted])).toEqual([[159.5, true], [399.5, true], [99.5, false]])
  })

  it('goes to the same place again after another, with a stream of its own', async () => {
    const feed = await play(160_000)
    feed.jump(400_000)
    await settle()
    feed.jump(160_000)
    await settle()
    expect(streams.map(stream => stream.from)).toEqual([159.5, 399.5, 159.5])
    expect(video.currentTime).toBe(160)
  })

  it('lands on the last of several quick jumps, and does not take what is about to go for loaded', async () => {
    const feed = await play(160_000)
    feed.jump(400_000)
    // Loaded a moment ago, but the jump before this one has given that up.
    expect(feed.jump(165_000)).toBe(false)
    await settle()
    expect(video.currentTime).toBe(165)
    expect(FakeSource.loaded.ranges[0][0]).toBe(164.5)
    expect(streams.filter(stream => !stream.signal.aborted)).toHaveLength(1)
  })

  it('leaves playing and pausing to the player', async () => {
    const feed = await play(160_000)
    feed.jump(165_000)
    feed.jump(400_000)
    await settle()
    expect(video.play).not.toHaveBeenCalled()
    expect(video.pause).not.toHaveBeenCalled()
  })

  it('loads 20 seconds ahead, and goes on as the video plays', async () => {
    await play(0)
    const ahead = FakeSource.loaded.ranges[0][1]
    expect(ahead).toBeGreaterThanOrEqual(20)
    expect(ahead).toBeLessThan(22)
    video.playTo(10)
    await settle()
    expect(FakeSource.loaded.ranges[0][1]).toBeGreaterThanOrEqual(30)
    expect(streams).toHaveLength(1)
  })

  it('jumps past the end of a stream that was cut short', async () => {
    length = 170
    const feed = await play(160_000)
    expect(FakeSource.last.duration).toBe(170.5)
    length = 600
    feed.jump(400_000)
    await settle()
    expect(video.currentTime).toBe(400)
  })

  it('plays on after a stretch without sound or picture', async () => {
    await play(0)
    FakeSource.loaded.ranges = [[0, 8], [14, 20]]
    video.playTo(7.98)
    video.dispatchEvent(new Event('waiting'))
    expect(video.currentTime).toBe(14)
  })

  it('ends as failed when the video can’t be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockReturnValue(undefined)
    const end = vi.spyOn(FakeSource.prototype, 'endOfStream')
    status = 404
    await play(0)
    expect(end).toHaveBeenCalledWith('network')
    expect(warn).toHaveBeenCalled()
  })

  it('stops its stream with the player', async () => {
    const feed = await play(0)
    feed.stop()
    expect(streams[0].signal.aborted).toBe(true)
  })
})
