import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { inspectMediaFile, mediaDimensions } from './library-import'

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

async function files(folder: string): Promise<Array<{ path: string; size: number; mtimeMs: number }>> {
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
          try { const info = await stat(path); if (info.size > 0) result.push({ path, size: info.size, mtimeMs: info.mtimeMs }) } catch { /* file disappeared while scanning */ }
        }
      }
    } catch { return }
  }
  await visit(folder)
  return result
}

async function run(command: Start): Promise<void> {
  const { importId, folder } = command
  const known = new Map(command.known.map(item => [item.path, item]))
  send({ type: 'stage', importId, stage: 'scanning' })
  const candidates = await files(folder)
  if (cancelled) return
  for (let index = 0; index < candidates.length; index += 100) send({ type: 'discovered', importId, candidates: candidates.slice(index, index + 100) })
  send({ type: 'stage', importId, stage: 'validating', total: candidates.length })
  for (const candidate of candidates) {
    if (cancelled) return
    const previous = known.get(candidate.path)
    if (previous && previous.size === candidate.size && previous.mtimeMs === candidate.mtimeMs && previous.kind !== 'pending') continue
    const kind = await inspectMediaFile(candidate.path)
    if (cancelled) return
    if (kind === 'image') {
      const { width, height } = await mediaDimensions(candidate.path)
      send({ type: 'validated', importId, ...candidate, kind, width, height })
    } else send({ type: 'validated', importId, ...candidate, kind: kind ?? 'ignored' })
  }
  if (!cancelled) send({ type: 'completed', importId })
}

receive(event => {
  const command = event.data as Command
  if (command.type === 'cancel') { cancelled = true; return }
  if (command.type === 'start') { cancelled = false; void run(command).catch(error => send({ type: 'failed', importId: command.importId, message: error instanceof Error ? error.message : String(error) })) }
})
