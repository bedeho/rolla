import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileState } from '../src/main/cloud-files'
import { KEYFRAMES_ONLY, PreviewMaker, keyframesTooSparse, missingSheets, previewOutput, previewSheetArgs, previewSheetPath, runQuietly, type PreviewRun } from '../src/main/preview-sheets'
import { PREVIEW_SHEET_MS, PREVIEW_SIDE } from '../src/shared/timeline-preview'
import { removeTemp } from './helpers/temp'

let directory = ''
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'rolla-previews-')) })
afterEach(() => { vi.useRealTimers(); removeTemp(directory) })

/** A video as bright as it is far in, one step a second, with a keyframe every `keyframe` seconds. */
function video(name: string, seconds: number, keyframe: number, size = '96x54'): string {
  const path = join(directory, name)
  execFileSync(ffmpegPath!, ['-v', 'error', '-f', 'lavfi', '-i', `color=gray:size=${size}:rate=5,geq=lum='16+T':cb=128:cr=128`, '-t', String(seconds),
    '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', '-g', String(keyframe * 5), '-keyint_min', String(keyframe * 5), '-sc_threshold', '0', path])
  return path
}
/** The second each of a sheet's pictures is from. */
function seconds(sheet: string): number[] {
  // Read dot by dot: ffmpeg's own scaling is off by several seconds here on Intel processors, where it rounds more coarsely.
  const dots = execFileSync(ffmpegPath!, ['-v', 'error', '-i', sheet, '-vf', 'extractplanes=y', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 4_000_000 })
  const width = PREVIEW_SIDE * 5, height = dots.length / width
  expect(height).toBe(670)
  return Array.from({ length: 25 }, (_, index) => {
    const left = (index % 5) * (width / 5), top = Math.floor(index / 5) * (height / 5)
    let sum = 0
    for (let y = 0; y < height / 5; y++) for (let x = 0; x < width / 5; x++) sum += dots[(top + y) * width + left + x]
    // JPEG brightness goes from 0 to 255, video's from 16 to 235.
    return Math.round((sum / (width / 5) / (height / 5) * 219) / 255)
  })
}
const closeTo = (actual: number[], wanted: number[]) => {
  expect(actual).toHaveLength(25)
  wanted.forEach((value, index) => expect(Math.abs(actual[index] - value), `picture ${index}: ${actual[index]}, not ${value}`).toBeLessThanOrEqual(1))
  // Past the end of the video, the last picture goes on: no black ones.
  for (const value of actual.slice(wanted.length)) expect(value).toBeGreaterThanOrEqual(wanted.at(-1)! - 1)
}
/** The last keyframe before the middle of each picture's 5 seconds, for the pictures that are within the video. */
const expected = (sheet: number, length: number, keyframe: number) => Array.from({ length: Math.min(25, Math.ceil(length / 5) - sheet * 25) }, (_, index) => {
  const until = (sheet * 25 + index) * 5 + 2.5
  return Math.min(Math.ceil(until / keyframe) - 1, Math.ceil(length / keyframe) - 1) * keyframe
})

describe('a sheet of pictures', () => {
  it('has the right moment in every place, however it was made', () => {
    const source = video('lesson.mp4', 200, 4)
    const alone = join(directory, 'alone'), together = join(directory, 'together')
    mkdirSync(alone); mkdirSync(together)
    for (const sheet of [0, 1]) execFileSync(ffmpegPath!, previewSheetArgs(source, alone, sheet), { stdio: 'ignore' })
    execFileSync(ffmpegPath!, ['-v', 'error', ...KEYFRAMES_ONLY, '-i', source, ...previewOutput(together, 0, 2)])
    for (const made of [alone, together]) for (const sheet of [0, 1]) closeTo(seconds(previewSheetPath(made, sheet)), expected(sheet, 200, 4))
    // Nothing half written is left behind.
    expect(readdirSync(together)).toEqual(['previews-v1-0000.jpg', 'previews-v1-0001.jpg'])
  }, 60_000)

  it('is no larger than it needs to be, upright or wide', () => {
    for (const [size, shape] of [['192x108', '1200x680'], ['108x192', '680x1200']] as const) {
      const made = join(directory, size)
      mkdirSync(made)
      execFileSync(ffmpegPath!, previewSheetArgs(video(`${size}.mp4`, 6, 2, size), made, 0), { stdio: 'ignore' })
      const described = (() => { try { return execFileSync(ffmpegPath!, ['-hide_banner', '-i', previewSheetPath(made, 0)], { stdio: ['ignore', 'pipe', 'pipe'] }).toString() } catch (error) { return String((error as { stderr: Buffer }).stderr) } })()
      const [, width, height] = /, (\d+)x(\d+)/.exec(described)!
      const [w, h] = shape.split('x').map(Number)
      expect(Math.abs(Number(width) - w)).toBeLessThanOrEqual(10)
      expect(Math.abs(Number(height) - h)).toBeLessThanOrEqual(10)
    }
  }, 60_000)

  it('is looked for nearest the moment first, going on before going back', () => {
    writeFileSync(previewSheetPath(directory, 3), '')
    expect(missingSheets(directory, PREVIEW_SHEET_MS * 6, PREVIEW_SHEET_MS * 2 + 1)).toEqual([2, 1, 4, 0, 5])
    expect(missingSheets(directory, null)).toEqual([])
  })

  it('needs keyframes often enough', () => {
    const report = (frames: number) => `[in#0] Input stream #0:0 (video): 900 packets read (9 bytes); ${frames} frames decoded; 0 decode errors;`
    expect(keyframesTooSparse(report(1), 125_000)).toBe(true)
    expect(keyframesTooSparse(report(13), 125_000)).toBe(false)
    // The end of a video, and a report that doesn't say.
    expect(keyframesTooSparse(report(1), 9_000)).toBe(false)
    expect(keyframesTooSparse('', 125_000)).toBe(false)
  })
})

describe('making them while a video is watched', () => {
  const sheetOf = (args: string[]) => Number(args[args.indexOf('-start_number') + 1])
  function setUp({ state = () => 'local' as FileState, sheets = 3, run }: { state?: () => FileState; sheets?: number; run?: (args: string[], signal: AbortSignal) => Promise<PreviewRun> } = {}) {
    vi.useFakeTimers()
    const player = { waiting: false }
    const ran: Array<{ videoId: string; sheet: number; everyFrame: boolean }> = []
    const maker = new PreviewMaker({
      assetsRoot: directory, playerWaiting: () => player.waiting, fileState: async () => state(),
      video: id => (id === 'gone' ? undefined : { id: id === 'old-id' ? 'a' : id, sourcePath: `/videos/${id}.mp4`, durationMs: PREVIEW_SHEET_MS * sheets }),
      run: async (args, signal) => {
        const out = args.at(-1)!
        ran.push({ videoId: out.split(/[\\/]/).at(-2)!, sheet: sheetOf(args), everyFrame: !args.includes('nokey') })
        const result = run ? await run(args, signal) : { ok: true, report: '' }
        if (result.ok) writeFileSync(out.replace('%04d', String(sheetOf(args)).padStart(4, '0')), 'jpeg')
        return result
      },
    })
    return { maker, player, ran, sheets: () => ran.map(item => item.sheet) }
  }

  it('starts where it is being watched and finishes the video, by any of its ids', async () => {
    const { maker, ran, sheets } = setUp()
    maker.want('old-id', PREVIEW_SHEET_MS + 5)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(sheets()).toEqual([1, 2, 0])
    expect(ran.every(item => item.videoId === 'a')).toBe(true)
    expect((await maker.sheet('old-id', 2))?.toString()).toBe('jpeg')
    expect(await maker.sheet('a', 9)).toBeNull()
    // It has them all now: opened again, there is nothing to do.
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran).toHaveLength(3)
  })

  it('waits while the player is waiting for video', async () => {
    const { maker, player, ran } = setUp()
    player.waiting = true
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ran).toHaveLength(0)
    player.waiting = false
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran).toHaveLength(3)
  })

  it('gives a sheet up when the player runs short, and waits longer each time before trying again', async () => {
    let slow = true
    const { maker, player, sheets } = setUp({ sheets: 1, run: (_args, signal) => new Promise(resolve => {
      if (!slow) { resolve({ ok: true, report: '' }); return }
      player.waiting = true
      signal.addEventListener('abort', () => { player.waiting = false; resolve({ ok: false, report: '' }) })
    }) })
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(sheets()).toEqual([0])
    await vi.advanceTimersByTimeAsync(8_000)
    expect(sheets()).toEqual([0])
    await vi.advanceTimersByTimeAsync(4_000)
    expect(sheets()).toEqual([0, 0])
    slow = false
    await vi.advanceTimersByTimeAsync(15_000)
    expect(sheets()).toEqual([0, 0])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sheets()).toEqual([0, 0, 0])
    expect(existsSync(previewSheetPath(join(directory, 'a'), 0))).toBe(true)
  })

  it('never reads a file that is in the cloud or away', async () => {
    for (const state of ['cloud', 'missing'] as const) {
      const { maker, ran } = setUp({ state: () => state })
      maker.want('a', 0)
      maker.want('gone', 0)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(ran).toHaveLength(0)
      vi.useRealTimers()
    }
  })

  it('goes to the video opened last, then back to the one before', async () => {
    const { maker, ran } = setUp({ sheets: 2 })
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(1_600)
    maker.want('b', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran.map(item => `${item.videoId}${item.sheet}`)).toEqual(['a0', 'b0', 'b1', 'a1'])
  })

  it('decodes every frame when there are too few keyframes, and passes by a sheet that fails', async () => {
    const { maker, ran } = setUp({ sheets: 2, run: async args => {
      if (sheetOf(args) === 1) return { ok: false, report: '' }
      return { ok: true, report: '#0:0 (video): 900 packets read (9 bytes); 1 frames decoded' }
    } })
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran.map(item => [item.sheet, item.everyFrame])).toEqual([[0, false], [0, true], [1, false]])
  })

  it('stops for a video being deleted, and when Rolla quits', async () => {
    const hang = (_args: string[], signal: AbortSignal) => new Promise<PreviewRun>(resolve => { signal.addEventListener('abort', () => resolve({ ok: false, report: '' })) })
    const { maker, ran } = setUp({ run: hang })
    maker.want('a', 0)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(ran).toHaveLength(1)
    const forgotten = maker.forget(['a'])
    await vi.advanceTimersByTimeAsync(100)
    await forgotten
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran).toHaveLength(1)
    maker.stop()
    maker.want('b', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(ran).toHaveLength(1)
  })

  it('makes real ones', async () => {
    const source = video('watched.mp4', 130, 2)
    const maker = new PreviewMaker({ assetsRoot: directory, playerWaiting: () => false, fileState: async () => 'local', run: runQuietly(ffmpegPath), video: id => ({ id, sourcePath: source, durationMs: 130_000 }) })
    maker.want('v', 126_000)
    await vi.waitFor(async () => expect(await maker.sheet('v', 0)).not.toBeNull(), { timeout: 20_000, interval: 100 })
    closeTo(seconds(previewSheetPath(join(directory, 'v'), 1)), expected(1, 130, 2))
  }, 60_000)
})
