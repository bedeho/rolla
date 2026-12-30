// The pictures the chart agent asks for: single moments, and sheets of small ones over a stretch. Each
// is stamped with its video and second, which is how the agent names a moment.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { ffmpegPath } from '../ffmpeg'
import type { AgentVideos, Seen } from './checks'

export type AgentPart = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string; detail: 'high' }

const MOST_MOMENTS = 24
const MOST_STRETCHES = 12
const MOMENT = { width: 768, height: 432, letters: 3 }
const SMALL = { width: 384, height: 216, letters: 2 }
const SHEET_SIZES = [6, 12, 20]
/** ffmpegs running at once. */
const AT_ONCE = 4
const TIMEOUT_MS = 60_000

/** Raw pixels, three bytes each. */
interface Picture { width: number; height: number; pixels: Buffer }

function ffmpeg(args: string[], input?: Buffer, signal?: AbortSignal): Promise<Buffer | null> {
  return new Promise(resolve => {
    if (!ffmpegPath) { resolve(null); return }
    const child = spawn(ffmpegPath, ['-nostdin', '-v', 'error', ...args], { stdio: ['pipe', 'pipe', 'ignore'], timeout: TIMEOUT_MS, signal })
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => resolve(null))
    child.on('close', () => resolve(chunks.length ? Buffer.concat(chunks) : null))
    child.stdin.on('error', () => undefined)
    child.stdin.end(input)
  })
}

/** One moment of a video, with black bars where its shape is another. Black when it can't be read. */
async function cut(path: string, second: number, { width, height }: { width: number; height: number }, signal?: AbortSignal): Promise<Picture> {
  const read = existsSync(path) ? await ffmpeg(['-threads', '1', '-ss', String(second), '-i', path, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:-1:-1`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], undefined, signal) : null
  const size = width * height * 3
  return { width, height, pixels: read && read.length >= size ? read.subarray(0, size) : Buffer.alloc(size) }
}

/** Letters for the stamp, five dots across and seven down: one number for each row. The app's ffmpeg can't write text. */
const LETTERS: Record<string, number[]> = {
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31], 3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2],
  5: [31, 16, 30, 1, 1, 17, 14], 6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14], 9: [14, 17, 17, 15, 1, 2, 12],
  v: [0, 0, 17, 17, 17, 10, 4], ' ': [0, 0, 0, 0, 0, 0, 0],
}

/** Writes white on black in the top left corner. */
function stamp({ width, height, pixels }: Picture, text: string, dot: number): void {
  const [wide, high] = [Math.min(width, (text.length * 6 + 2) * dot), Math.min(height, 10 * dot)]
  for (let y = 0; y < high; y++) pixels.fill(0, y * width * 3, (y * width + wide) * 3)
  for (const [index, letter] of [...text].entries()) for (const [row, bits] of (LETTERS[letter] ?? LETTERS[' ']).entries()) for (let column = 0; column < 5; column++) {
    if (!(bits >> (4 - column) & 1)) continue
    const x = (index * 6 + 1 + column) * dot
    if (x + dot > width) continue
    for (let y = 0; y < dot; y++) { const from = (((row + 1.5) * dot + y | 0) * width + x) * 3; pixels.fill(255, from, from + dot * 3) }
  }
}

function sheetOf(pictures: Picture[], columns: number): Picture {
  const { width, height } = pictures[0]; const rows = Math.ceil(pictures.length / columns)
  const sheet = { width: columns * width, height: rows * height, pixels: Buffer.alloc(columns * width * rows * height * 3) }
  for (const [index, picture] of pictures.entries()) for (let y = 0; y < height; y++)
    picture.pixels.copy(sheet.pixels, ((Math.floor(index / columns) * height + y) * sheet.width + index % columns * width) * 3, y * width * 3, (y + 1) * width * 3)
  return sheet
}

async function jpegUrl({ width, height, pixels }: Picture, signal?: AbortSignal): Promise<string | null> {
  const jpeg = await ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1'], pixels, signal)
  return jpeg && `data:image/jpeg;base64,${jpeg.toString('base64')}`
}

interface Wanted { text: string; video?: string; seconds: number[]; columns: number }
/** Halves go to the even number, so a sheet's moments are the ones the agent's prompt was tried with. */
const round = (value: number) => { const low = Math.floor(value); const rest = value - low; return rest === 0.5 ? low + low % 2 : Math.round(value) }

/** What a call asks for, one entry for each picture or sheet. A mistake in one does not spoil the rest. */
export function wantedPictures(tool: string, input: { moments?: Array<{ video: string; at: number }>; stretches?: Array<{ video: string; start: number; end: number; pictures?: number }> }, videos: AgentVideos): Wanted[] {
  const nothing = (text: string): Wanted => ({ text, seconds: [], columns: 1 })
  if (tool === 'view_frames') return (input.moments ?? []).slice(0, MOST_MOMENTS).map(({ video, at }) => {
    const known = videos[video]
    if (!known) return nothing(`There is no video "${video}".`)
    const second = Math.max(0, Math.min(known.duration - 1, Math.trunc(at)))
    return { text: `${video} at ${second}`, video, seconds: [second], columns: 1 }
  })
  return (input.stretches ?? []).slice(0, MOST_STRETCHES).map(stretch => {
    const known = videos[stretch.video]
    if (!known) return nothing(`There is no video "${stretch.video}".`)
    const from = Math.max(0, Math.trunc(stretch.start)); const to = Math.min(known.duration - 1, Math.trunc(stretch.end))
    if (!(to > from)) return nothing(`${JSON.stringify(stretch)}: the end must come after the start.`)
    const count = Math.min(SHEET_SIZES.includes(stretch.pictures ?? 0) ? stretch.pictures! : 12, to - from + 1)
    const seconds = Array.from({ length: count }, (_, index) => round(from + (to - from) * index / Math.max(1, count - 1)))
    return { text: `${stretch.video} from ${from} to ${to}, at ${seconds.join(', ')}`, video: stretch.video, seconds, columns: count <= 6 ? 3 : count <= 12 ? 4 : 5 }
  })
}

/** Every stretch of video a call asks to see. */
export const stretchesSeen = (input: { moments?: Array<{ video: string; at: number }>; stretches?: Array<{ video: string; start: number; end: number }> }): Seen[] =>
  [...(input.stretches ?? []).map(({ video, start, end }): Seen => [video, start, end]), ...(input.moments ?? []).map(({ video, at }): Seen => [video, at, at])]

/** The answer to a call: words and pictures in turn. */
export async function pictureAnswer(tool: string, input: Parameters<typeof wantedPictures>[1], videos: AgentVideos, signal?: AbortSignal): Promise<AgentPart[]> {
  const wanted = wantedPictures(tool, input, videos)
  if (!wanted.length) return [{ type: 'input_text', text: 'Nothing was asked for.' }]
  const cuts = wanted.flatMap(({ video, seconds }, index) => seconds.map((second, place) => ({ index, place, video: video!, second })))
  const pictures: Picture[][] = wanted.map(() => [])
  let next = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < cuts.length && !signal?.aborted) {
      const { index, place, video, second } = cuts[next++]
      const size = wanted[index].seconds.length === 1 ? MOMENT : SMALL
      const picture = await cut(videos[video].path, second, size, signal)
      stamp(picture, `${video} ${second}`, size.letters)
      pictures[index][place] = picture
    }
  }))
  signal?.throwIfAborted()
  const answer: AgentPart[] = []
  for (const [index, { text, columns }] of wanted.entries()) {
    answer.push({ type: 'input_text', text })
    const mine = pictures[index]
    if (!mine.length) continue
    const url = await jpegUrl(mine.length === 1 ? mine[0] : sheetOf(mine, columns), signal)
    answer.push(url ? { type: 'input_image', image_url: url, detail: 'high' } : { type: 'input_text', text: 'This picture could not be made.' })
  }
  signal?.throwIfAborted()
  return answer
}
