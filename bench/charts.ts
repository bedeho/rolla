// The flow-chart side of the benchmark: which charts exist, and drawing them for the review page.
// Every chart is one <id>.chart.json file in a round's folder under runs/ (see ChartRecord). The
// folder `saved` holds the charts imported from Rolla's own chats.
import { BrowserWindow } from 'electron'
import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AppDatabase } from '../src/main/database'
import { extractAnalysisFrame } from '../src/main/media'
import { INSTRUCTIONAL_MAP_PROMPT, areaAsked, mainArea, type InstructionalMap } from '../src/shared/instructional-map'
import type { Citation } from '../src/shared/types'

export interface ChartRecord {
  /** The same for every version of one chart: the instructional, and the area unless it is the main one. */
  id: string
  instructionalId: string | null
  instructional: string
  area: string | null
  at: string
  /** What this version is, for the reader: the round's note, or when it was saved. */
  label: string
  text: string
  citations: Citation[]
  /** What an older version of Rolla found in the instructional before drawing. */
  map: InstructionalMap | null
  /** What making it cost, for one made by the benchmark. */
  costUsd?: number
  /** Where each cited video is on this machine. Stays in the benchmark folder: never put on the page. */
  sources: Record<string, string>
}

const slug = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
const CHART = '.chart.json'

/**
 * Copies Rolla's library. While Rolla runs, SQLite makes a consistent copy. While it is closed the
 * database is one complete file, which a read-only connection cannot open (it may not create the
 * log's helper files), so the file itself is copied.
 */
export async function copyLibrary(library: string, target: string): Promise<void> {
  for (const suffix of ['', '-wal', '-shm']) rmSync(target + suffix, { force: true })
  if (!existsSync(`${library}-wal`)) { copyFileSync(library, target); return }
  const source = new Database(library, { readonly: true, fileMustExist: true })
  try { await source.backup(target) } finally { source.close() }
}

/** Every chart so far, oldest first. */
export function chartRecords(dataDir: string): ChartRecord[] {
  const runs = join(dataDir, 'runs')
  if (!existsSync(runs)) return []
  return readdirSync(runs).filter(name => !name.endsWith('-dry')).flatMap(name => readdirSync(join(runs, name)).filter(file => file.endsWith(CHART)).map(file => JSON.parse(readFileSync(join(runs, name, file), 'utf8')) as ChartRecord))
    .sort((a, b) => a.at.localeCompare(b.at))
}

export function saveChart(dir: string, db: AppDatabase, input: { instructionalId: string | null; title?: string; question: string; text: string; citations: Citation[]; at: string; label: string; costUsd?: number }): ChartRecord {
  const map = (input.instructionalId && db.instructionalMap(input.instructionalId)?.map) || null
  const main = map && mainArea(map)
  const area = (map && areaAsked(input.question, map)?.area) || main
  const instructional = db.listInstructionals().find(item => item.id === input.instructionalId)?.title ?? input.title ?? 'Untitled'
  const sources = Object.fromEntries(input.citations.flatMap(citation => { const path = db.getVideo(citation.videoId)?.sourcePath; return path ? [[citation.videoId, path]] : [] }))
  const id = `${slug(instructional)}-${area && area !== main ? slug(area.name) : 'main'}`
  const record: ChartRecord = { id, instructionalId: input.instructionalId, instructional, area: area?.name ?? null, at: input.at, label: input.label, text: input.text, citations: input.citations, map, costUsd: input.costUsd, sources }
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}-${input.at.replace(/[:.]/g, '-')}${CHART}`), JSON.stringify(record, null, 2))
  return record
}

/** Copies the charts in Rolla's chats into runs/saved, or runs/saved-<name>, replacing the ones imported there before. */
export async function importSavedCharts(library: string, dataDir: string, name = ''): Promise<void> {
  mkdirSync(dataDir, { recursive: true })
  const copy = join(dataDir, 'import.sqlite'); const dir = join(dataDir, 'runs', name ? `saved-${slug(name)}` : 'saved')
  await copyLibrary(library, copy)
  rmSync(dir, { recursive: true, force: true })
  const db = new AppDatabase(copy)
  try {
    let count = 0
    for (const session of db.listSessions()) {
      const messages = db.messages(session.id)
      for (const [index, message] of messages.entries()) {
        if (message.role !== 'assistant' || !message.text.includes('```mermaid')) continue
        const asked = messages.slice(0, index).findLast(item => item.role === 'user')?.text ?? ''
        const label = name || (asked === INSTRUCTIONAL_MAP_PROMPT || asked.startsWith('Draw the flow chart of “') ? 'Drawn by Rolla' : 'Asked for in chat')
        saveChart(dir, db, { instructionalId: session.instructionalId, title: session.title, question: asked, text: message.text, citations: message.citations, at: message.createdAt, label }); count++
      }
    }
    console.log(`[bench] Imported ${count} charts from Rolla's chats.`)
  } finally {
    db.close()
    for (const suffix of ['', '-wal', '-shm']) rmSync(copy + suffix, { force: true })
  }
}

/** Draws every chart into review/, as the files the review page loads. */
export async function drawCharts(dataDir: string, drawPage: string, order: Array<{ id: string; why: string; noChart?: boolean }>): Promise<void> {
  const out = join(dataDir, 'review')
  rmSync(out, { recursive: true, force: true })
  for (const name of ['stills', 'drawings']) mkdirSync(join(out, name), { recursive: true })
  const window = new BrowserWindow({ show: false, width: 1400, height: 1000, webPreferences: { sandbox: true, partition: 'rolla-chart-draw' } })
  const charts = new Map<string, { id: string; instructional: string; area: string | null; why: string; noChart: boolean; place: number; versions: object[] }>()
  let missing = 0
  try {
    await window.loadFile(drawPage)
    for (const [index, record] of chartRecords(dataDir).entries()) {
      const sources = [...record.text.matchAll(/```mermaid\s*\n([\s\S]*?)```/g)].map(match => match[1])
      const frames: Record<string, string> = {}
      for (const citation of record.citations) {
        const path = record.sources[citation.videoId]
        if (!citation.id || !path || !sources.some(source => source.includes(`citation:${citation.id})`))) continue
        const name = `${createHash('sha256').update(`${citation.videoId}:${citation.startMs}`).digest('hex').slice(0, 16)}.jpg`
        if (!existsSync(join(out, 'stills', name))) {
          const jpeg = await extractAnalysisFrame(path, citation.startMs, 480)
          if (!jpeg) { missing++; continue }
          writeFileSync(join(out, 'stills', name), jpeg)
        }
        frames[citation.id] = `stills/${name}`
      }
      const key = `v${createHash('sha256').update(`${record.id}:${record.at}`).digest('hex').slice(0, 10)}`
      // Each chart as the views the app shows of it: the whole, inside each system, and all of it open.
      const drawings: Array<Array<{ name: string; file: string }>> = []; let error: string | null = null
      for (const [part, source] of sources.entries()) try {
        const views = await window.webContents.executeJavaScript(`drawChart(${JSON.stringify(`chart-${key}-${part}`)},${JSON.stringify(source)},${JSON.stringify(record.citations)},${JSON.stringify(frames)})`) as Array<{ name: string; svg: string }>
        drawings.push(views.map(({ name, svg }, index) => { const file = `drawings/${key}-${part}-${index}.svg`; writeFileSync(join(out, file), svg); return { name, file } }))
      } catch (caught) { error = caught instanceof Error ? caught.message : String(caught) }
      const place = order.findIndex(item => item.id === record.instructionalId)
      const chart = charts.get(record.id) ?? { id: record.id, instructional: record.instructional, area: null, why: order[place]?.why ?? '', noChart: Boolean(order[place]?.noChart), place: place < 0 ? order.length + index : place, versions: [] }
      chart.area = record.area
      // The words around the chart, without the drawing, clip links and the app's buttons.
      const words = record.text.replace(/```mermaid[\s\S]*?```/g, '').replace(/\[[^\]]*\]\((?:citation|ask):[^)]*\)/g, '').trim()
      chart.versions.push({ key, at: record.at, label: record.label, drawings, error, words, map: record.map, costUsd: record.costUsd })
      charts.set(record.id, chart)
      console.log(`[bench] ${record.id} (${record.at.slice(0, 16)}): ${error ? `not drawn: ${error}` : drawings.length ? `${drawings.length > 1 ? `${drawings.length} charts, ` : ''}${Object.keys(frames).length} stills` : 'no chart'}`)
    }
  } finally { window.destroy() }
  const list = [...charts.values()].sort((a, b) => a.place - b.place)
  writeFileSync(join(out, 'charts.json'), `[\n${list.map(chart => JSON.stringify(chart)).join(',\n')}\n]\n`)
  console.log(`[bench] ${list.length} charts drawn into ${out}${missing ? `; ${missing} stills could not be made` : ''}.`)
}
