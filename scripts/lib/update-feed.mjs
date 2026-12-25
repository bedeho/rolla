// Serves folders of update files over HTTP the way GitHub's release downloads do, byte ranges
// included, for scripts/update-test.mjs. Counts the bytes it sends of each file, so a test can
// tell whether the updater downloaded only what changed.
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve, sep } from 'node:path'

/** A server (not yet listening) for the files in `folders`, the first that has a file, and the bytes it has sent of each. */
export function serveUpdates(...folders) {
  const served = new Map()
  const roots = folders.map(folder => resolve(folder))
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url, 'http://localhost').pathname.slice(1))
    const path = roots.map(root => ({ root, path: resolve(root, name) })).find(({ root, path }) => path.startsWith(root + sep) && existsSync(path) && statSync(path).isFile())?.path
    if (!path) { response.writeHead(404).end(); return }
    const total = statSync(path).size
    const count = bytes => served.set(name, (served.get(name) ?? 0) + bytes)
    const ranges = /^bytes=(.+)$/.exec(request.headers.range ?? '')?.[1].split(',').map(part => {
      const [start, end] = part.trim().split('-')
      return start === '' ? [total - Number(end), total - 1] : [Number(start), end === '' ? total - 1 : Math.min(Number(end), total - 1)]
    })
    if (!ranges) { response.writeHead(200, { 'Content-Length': total, 'Accept-Ranges': 'bytes' }); count(total); createReadStream(path).pipe(response); return }
    if (ranges.length === 1) {
      const [start, end] = ranges[0]
      response.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Accept-Ranges': 'bytes' })
      count(end - start + 1); createReadStream(path, { start, end }).pipe(response); return
    }
    const boundary = 'rolla-update-test'
    response.writeHead(206, { 'Content-Type': `multipart/byteranges; boundary=${boundary}`, 'Accept-Ranges': 'bytes' })
    const next = index => {
      if (index === ranges.length) { response.end(`\r\n--${boundary}--\r\n`); return }
      const [start, end] = ranges[index]
      // The first part starts straight away; the others after the line ending that closes the last.
      response.write(`${index ? '\r\n' : ''}--${boundary}\r\nContent-Type: application/octet-stream\r\nContent-Range: bytes ${start}-${end}/${total}\r\n\r\n`)
      count(end - start + 1)
      createReadStream(path, { start, end }).on('end', () => next(index + 1)).pipe(response, { end: false })
    }
    next(0)
  })
  return { server, served }
}
