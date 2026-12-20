import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectMediaFile, mediaDimensions } from './library-import'

// When the main process sends crash reports, this worker's uncaught errors go to it as well. Loaded
// only then, so the worker (and its tests) start as fast as before otherwise.
if (process.env.ROLLA_CRASH_REPORTS === '1') void import('@sentry/electron/utility').then(sentry => sentry.init())

type KnownItem = { path: string; size: number; mtimeMs: number; kind: 'pending' | 'video' | 'image' | 'ignored' }
type Start = { type: 'start'; importId: string; folder: string; known: KnownItem[] }
type Command = Start | { type: 'cancel'; importId: string }

let cancelled = false
const send = (value: Record<string, unknown>) => {
  if (process.parentPort) process.parentPort.postMessage(value)
  else process.send?.(value)
}
const receive = (listener: (event: { data: Command }) => void) => {
  if (process.parentPort) process.parentPort.on('message', listener)
  else process.on('message', command => listener({ data: command as Command }))
}

async function files(folder: string, unavailable: string[]): Promise<Array<{ path: string; size: number; mtimeMs: number }>> {
  const result: Array<{ path: string; size: number; mtimeMs: number }> = []
  const visit = async (directory: string): Promise<void> => {
    if (cancelled) return
    try {
      const entries = await readdir(directory, { withFileTypes: true, encoding: 'utf8' })
      for (const entry of entries) {
        if (cancelled) return
        if (entry.name.startsWith('.')) continue
        const path = join(directory, entry.name)
        if (entry.isDirectory()) await visit(path)
        else if (entry.isFile()) {
          try {
            const info = await stat(path)
            if (info.size > 0) result.push({ path, size: info.size, mtimeMs: info.mtimeMs })
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unavailable.push(String(error))
          }
        }
      }
    } catch (error) { unavailable.push(String(error)) }
  }
  await visit(folder)
  return result
}

async function run(command: Start): Promise<void> {
  const { importId, folder } = command
  const known = new Map(command.known.map(item => [item.path, item]))
  send({ type: 'stage', importId, stage: 'scanning' })
  const unavailable: string[] = []
  const candidates = await files(folder, unavailable)
  if (cancelled) return
  for (let index = 0; index < candidates.length; index += 100) send({ type: 'discovered', importId, candidates: candidates.slice(index, index + 100) })
  send({ type: 'stage', importId, stage: 'validating', total: candidates.length })
  for (const candidate of candidates) {
    if (cancelled) return
    const previous = known.get(candidate.path)
    if (previous && previous.size === candidate.size && previous.mtimeMs === candidate.mtimeMs && (previous.kind === 'video' || previous.kind === 'image')) continue
    try {
      const kind = await inspectMediaFile(candidate.path)
      if (cancelled) return
      if (kind === 'image') {
        const { width, height } = await mediaDimensions(candidate.path)
        send({ type: 'validated', importId, ...candidate, kind, width, height })
      } else send({ type: 'validated', importId, ...candidate, kind: kind ?? 'ignored' })
    } catch (error) {
      unavailable.push(`${candidate.path} (${error instanceof Error ? error.message : String(error)})`)
      send({ type: 'deferred', importId, ...candidate })
    }
  }
  if (cancelled) return
  if (unavailable.length) {
    const sources = unavailable.length === 1 ? 'source' : 'sources'
    send({ type: 'paused', importId, message: `Could not read ${unavailable.length} ${sources}. Retry the import when the files are available. ${unavailable[0]}` })
  } else send({ type: 'completed', importId })
}

receive(event => {
  const command = event.data as Command
  if (command.type === 'cancel') { cancelled = true; return }
  if (command.type === 'start') { cancelled = false; void run(command).catch(error => send({ type: 'failed', importId: command.importId, message: error instanceof Error ? error.message : String(error) })) }
})
