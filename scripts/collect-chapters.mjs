#!/usr/bin/env node
// Collects chapter outlines for the instructionals in a Rolla library from BJJ Fanatics
// product pages, matches each volume to a local video, and (with --apply) stores them.
//
//   npm run chapters -- --out <folder> [--db <library.sqlite>] [--hints <folder>] [--apply [--links-only]]
//
// --out    where raw pages, extracted chapters and the report go (keep it outside the repo)
// --db     the library database (default: ~/Library/Application Support/Rolla/library.sqlite)
// --hints  a folder of <instructional-id>.json files with a `page_url` (from the cover search)
// --apply  write the matched chapters into the database, and link every instructional matched to a
//          product, which gives it the BJJ Fanatics label (quit Rolla first)
// --links-only  with --apply, only link products; leave stored chapters as they are
//
// Edit <out>/handles.json to fix products: { "<instructional-id>": "<product-handle>" | null }.
// Products found in an earlier run (<out>/summary.json) are reused, so a rerun asks the store only
// about instructionals it has not matched yet.
// Pages already saved under <out>/raw are reused. The store rate-limits, so requests go one at
// a time with a pause between them, and the script stops at the first refusal.
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { VIDEO_CHAPTERS_SQL, matchVolumes, parseCourseContent, productIdFromPage, sameProduct, titleSimilarity, titleWords } from '../src/main/chapters.ts'

const args = process.argv.slice(2)
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined }
if (!option('--out')) { console.error('Usage: npm run chapters -- --out <folder> [--db <file>] [--hints <folder>] [--apply [--links-only]]'); process.exit(1) }
const out = resolve(option('--out'))
const dbPath = resolve(option('--db') ?? join(homedir(), 'Library', 'Application Support', 'Rolla', 'library.sqlite'))
const hints = option('--hints') && resolve(option('--hints'))
const apply = args.includes('--apply')
const linksOnly = args.includes('--links-only')
const STORE = 'https://bjjfanatics.com'
const PAUSE_MS = 3000
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
// Instructionals sold elsewhere. Searching BJJ Fanatics for them only invites false matches.
const OTHER_PUBLISHER = /\b(aoj|art of jiu ?jitsu|submeta|keenan|gracie (bullyproof|university)|atos|jiujitsux|sbg university|atlas martial|seminar|curated|movement mastery|purple belt essentials|lapel encyclopedia|spider guard and lasso guard)\b|^sparring$|^crabride$|^reverse kimura$|^headquarters passing$/i

for (const folder of ['raw/pages', 'raw/search', 'extracted']) mkdirSync(join(out, folder), { recursive: true })
const handlesFile = join(out, 'handles.json')
const handles = existsSync(handlesFile) ? JSON.parse(readFileSync(handlesFile, 'utf8')) : {}
const summaryFile = join(out, 'summary.json')
const earlier = new Map((existsSync(summaryFile) ? JSON.parse(readFileSync(summaryFile, 'utf8')) : []).filter(result => result.handle).map(result => [result.id, result]))

let lastRequest = 0
async function get(url) {
  const wait = lastRequest + PAUSE_MS - Date.now()
  if (wait > 0) await new Promise(done => setTimeout(done, wait))
  lastRequest = Date.now()
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/json' } })
  const text = await response.text()
  if (response.status === 429 || response.status === 403 || /cf-chl|challenge-platform|Just a moment\.\.\./.test(text.slice(0, 5000))) {
    throw Object.assign(new Error(`BJJ Fanatics refused ${url} (HTTP ${response.status}). Stopping; try again later.`), { blocked: true })
  }
  return { status: response.status, text }
}

const library = new DatabaseSync(dbPath, { readOnly: true })
const instructionals = library.prepare('SELECT id, title FROM instructionals ORDER BY title').all()
const allVideos = library.prepare('SELECT id, instructional_id AS instructionalId, title, duration_ms AS durationMs FROM videos').all()
library.close()
const videosOf = id => allVideos.filter(video => video.instructionalId === id).map(({ id, title, durationMs }) => ({ id, title, durationMs }))

function hintedHandle(id) {
  const file = hints && join(hints, `${id}.json`)
  if (!file || !existsSync(file)) return undefined
  const url = JSON.parse(readFileSync(file, 'utf8')).page_url ?? ''
  const match = url.match(/bjjfanatics\.com\/products\/([^/?#]+)/)
  return match ? match[1] : undefined
}

async function findHandle(item) {
  if (item.id in handles) return { handle: handles[item.id], how: 'handles.json' }
  const hinted = hintedHandle(item.id)
  if (hinted) return { handle: hinted, how: 'cover search' }
  const before = earlier.get(item.id)
  if (before) return { handle: before.handle, how: before.how, candidates: before.candidates }
  if (OTHER_PUBLISHER.test(item.title)) return { handle: null, how: 'other publisher' }
  const file = join(out, 'raw', 'search', `${item.id}.json`)
  if (!existsSync(file)) {
    const query = [...titleWords(item.title)].slice(0, 8).join(' ')
    const { text } = await get(`${STORE}/search/suggest.json?q=${encodeURIComponent(query)}&resources%5Btype%5D=product&resources%5Blimit%5D=8`)
    writeFileSync(file, text)
  }
  const products = JSON.parse(readFileSync(file, 'utf8')).resources?.results?.products ?? []
  const scored = products.map(product => ({ title: product.title, handle: product.handle, score: titleSimilarity(item.title, product.title), same: sameProduct(item.title, product.title) })).sort((a, b) => b.score - a.score)
  const accepted = scored.filter(product => product.same)
  // Accept only a single clear match; anything else goes to the report for a person to decide.
  if (accepted.length === 1) return { handle: accepted[0].handle, how: `search (${accepted[0].title})`, candidates: scored.slice(0, 3) }
  return { handle: null, how: 'search found no clear match', candidates: scored.slice(0, 3) }
}

const results = []
let blocked = null
for (const item of instructionals) {
  const videos = videosOf(item.id)
  const result = { id: item.id, title: item.title, videos: videos.length, handle: null, how: '', productId: null, productTitle: null, url: null, volumes: 0, matches: [], unsure: [], unusedVideos: [] }
  results.push(result)
  if (blocked) { result.how = 'not tried (blocked)'; continue }
  try {
    const found = await findHandle(item)
    Object.assign(result, { handle: found.handle, how: found.how, candidates: found.candidates })
    if (!found.handle) continue
    result.url = `${STORE}/products/${found.handle}`
    const page = join(out, 'raw', 'pages', `${found.handle}.html`)
    if (!existsSync(page)) {
      const { status, text } = await get(result.url)
      if (status !== 200) { result.how += `; product page HTTP ${status}`; continue }
      writeFileSync(page, text)
    }
    const html = readFileSync(page, 'utf8')
    result.productTitle = (html.match(/<meta property="og:title" content="([^"]*)"/) ?? [])[1] ?? null
    result.productId = productIdFromPage(html)
    const sections = parseCourseContent(html)
    result.volumes = sections.filter(section => section.rows.length).length
    const matched = matchVolumes(sections, videos)
    Object.assign(result, { matches: matched.matches, unsure: matched.unsure, unusedVideos: matched.unusedVideos.map(video => video.title), strategy: matched.strategy })
    writeFileSync(join(out, 'extracted', `${item.id}.json`), JSON.stringify({ ...result, sections }, null, 2))
  } catch (error) {
    result.how += `; ${error.message}`
    if (error.blocked) blocked = error
  }
}
writeFileSync(summaryFile, JSON.stringify(results, null, 2))

const withChapters = results.filter(result => result.matches.length)
const lines = [`# Chapter collection, ${new Date().toISOString().slice(0, 10)}`, '',
  `- Instructionals in the library: ${results.length}`,
  `- Found on BJJ Fanatics: ${results.filter(result => result.handle).length}`,
  `- With a chapter outline on the page: ${results.filter(result => result.volumes).length}`,
  `- Got chapters (at least one volume matched): ${withChapters.length}`,
  `- Volumes matched: ${withChapters.reduce((sum, result) => sum + result.matches.length, 0)}, chapters: ${withChapters.reduce((sum, result) => sum + result.matches.reduce((n, match) => n + match.chapters.length, 0), 0)}`,
  '', '## Matched', '']
for (const result of withChapters) lines.push(`- ${result.title}: ${result.matches.length}/${result.volumes} volumes (${result.strategy}) → ${result.url}`)
lines.push('', '## Volumes left out (unsure)', '')
for (const result of results) for (const unsure of result.unsure) lines.push(`- ${result.title} — ${unsure.label}${unsure.videoTitle ? ` ↔ ${unsure.videoTitle}` : ''}: ${unsure.reason}`)
lines.push('', '## Product found but no chapters on the page', '')
for (const result of results.filter(result => result.handle && !result.volumes)) lines.push(`- ${result.title} → ${result.url ?? result.handle} (${result.how})`)
lines.push('', '## No product matched', '')
for (const result of results.filter(result => !result.handle)) lines.push(`- ${result.title} (${result.how})${result.candidates?.length ? ` — nearest: ${result.candidates.map(candidate => `${candidate.title} [${candidate.handle}] ${candidate.score.toFixed(2)}`).join('; ')}` : ''}`)
writeFileSync(join(out, 'report.md'), lines.join('\n') + '\n')
console.log(lines.slice(0, 8).join('\n'))
console.log(`Report: ${join(out, 'report.md')}`)
if (blocked) { console.error(blocked.message); process.exitCode = 2 }

if (apply) {
  const backup = join(out, 'library-before-chapters.sqlite')
  if (!existsSync(backup)) { const db = new DatabaseSync(dbPath); db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`); db.close() }
  const db = new DatabaseSync(dbPath)
  db.exec(VIDEO_CHAPTERS_SQL)
  const remove = db.prepare("DELETE FROM video_chapters WHERE video_id=? AND source IN ('bjjfanatics','ai')")
  const insert = db.prepare('INSERT INTO video_chapters (id, video_id, ordinal, title, start_ms, source, source_url, volume_label, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
  // A link marks the instructional as that product, as the BJJ Fanatics panel does when you link one
  // by hand. Links the panel made (imported, linked, or downloading) are left as they are.
  const linkedAlready = new Set(db.prepare("SELECT instructional_id FROM fanatics_links WHERE status IN ('imported','linked') AND instructional_id IS NOT NULL").all().map(row => row.instructional_id))
  const link = db.prepare(`INSERT INTO fanatics_links (product_id, instructional_id, title, status, error, created_at, updated_at) VALUES (?,?,?,'linked',NULL,?,?)
    ON CONFLICT(product_id) DO UPDATE SET instructional_id=excluded.instructional_id, title=excluded.title, status='linked', error=NULL, updated_at=excluded.updated_at
    WHERE fanatics_links.status NOT IN ('imported','linked','downloading')`)
  const now = new Date().toISOString()
  let rows = 0, links = 0
  db.exec('BEGIN')
  try {
    if (!linksOnly) for (const result of withChapters) for (const match of result.matches) {
      remove.run(match.videoId)
      match.chapters.forEach((chapter, ordinal) => { insert.run(randomUUID(), match.videoId, ordinal, chapter.title, chapter.startMs, 'bjjfanatics', result.url, match.label, now); rows++ })
    }
    for (const result of results) {
      if (!result.productId || linkedAlready.has(result.id)) continue
      links += Number(link.run(result.productId, result.id, result.productTitle ?? result.title, now, now).changes)
    }
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  db.close()
  console.log(`${linksOnly ? 'Left stored chapters as they are' : `Stored ${rows} chapters`}, linked ${links} instructionals to their BJJ Fanatics product. Backup of the database before this: ${backup}`)
}
