import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

const mediaTypes: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
}

export async function mediaResponse(path: string, range: string | null): Promise<Response> {
  const { size } = await stat(path)
  const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Type': mediaTypes[extname(path).toLowerCase()] ?? 'application/octet-stream' })
  let start = 0
  let end = size - 1
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    const invalid = () => new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    if (!match) return invalid()
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2] || 0))
    end = match[1] && match[2] ? Math.min(end, Number(match[2])) : end
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return invalid()
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  headers.set('Content-Length', String(end - start + 1))
  if (!size) return new Response(null, { headers })
  // A browser may request bytes=0- for a multi-gigabyte original. Apply
  // backpressure as it reads, and let cancelling the response close the file.
  const stream = createReadStream(path, { start, end })
  const body = Readable.toWeb(stream, { strategy: { highWaterMark: stream.readableHighWaterMark, size: chunk => chunk.byteLength } })
  return new Response(body as ReadableStream<Uint8Array>, { status: range ? 206 : 200, headers })
}
