// Chapter outlines for instructionals, taken from BJJ Fanatics product pages.
//
// A product page lists each volume as an accordion: an <h3 class="product__course-title">
// heading ("Volume 1") followed by a table of start time and chapter title rows. The
// page repeats the accordion for mobile, so only the first copy is read.
//
// This module has no imports so scripts/collect-chapters.mjs can load it with
// `node --experimental-strip-types` as well as the app.

export interface CourseRow { time: string; title: string }
export interface CourseSection { label: string; rows: CourseRow[] }
export interface ResolvedChapter { title: string; startMs: number }
export interface ChapterVideo { id: string; title: string; durationMs: number | null }
export interface VolumeMatch { volume: number; label: string; videoId: string; videoTitle: string; chapters: ResolvedChapter[]; warnings: string[] }
export interface UnsureVolume { volume: number | null; label: string; videoId: string | null; videoTitle: string | null; reason: string }
export interface VolumeMatchResult { matches: VolumeMatch[]; unsure: UnsureVolume[]; unusedVideos: ChapterVideo[]; strategy: string | null }

/** Kept here so the app's migration and the collection script create the same table. */
export const VIDEO_CHAPTERS_SQL = `
  CREATE TABLE IF NOT EXISTS video_chapters (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, ordinal INTEGER NOT NULL, title TEXT NOT NULL, start_ms INTEGER NOT NULL, source TEXT NOT NULL, source_url TEXT, volume_label TEXT, created_at TEXT NOT NULL, UNIQUE(video_id, ordinal));
  CREATE INDEX IF NOT EXISTS video_chapters_video_idx ON video_chapters(video_id, start_ms);
`

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' }
export function decodeHtml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(value) ? String.fromCodePoint(value) : whole
    }
    return ENTITIES[code.toLowerCase()] ?? whole
  })
}
const cellText = (html: string) => decodeHtml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
const TIME = /^\d{1,3}(?::\d{1,2}){1,2}$/
/**
 * The start time in a time cell, or null if the cell holds no time. Cells come as
 * "4:08", "18:39:00", a range ":11 - 5:46" or "0 - :11", "12:45 - (3:20)", and with
 * typos such as "1::05".
 */
/** The store's product number on a product page, the id Rolla's BJJ Fanatics links are kept under. */
export function productIdFromPage(html: string): string | null {
  return (html.match(/"product":\{"id":(\d+)/) ?? [])[1] ?? null
}

export function startTime(cell: string): string | null {
  if (!/\d/.test(cell) || !/:|^\s*\d+\s*[-–—]/.test(cell)) return null
  let start = cell.split(/\s*[-–—]\s*/)[0].replace(/[()\s]/g, '').replace(/:{2,}/g, ':')
  if (/^\d{1,2}$/.test(start)) start = `0:${start.padStart(2, '0')}`
  if (start.startsWith(':')) start = `0${start}`
  return TIME.test(start) ? start : null
}

/** Read the "Course Content" accordion of a BJJ Fanatics product page. */
export function parseCourseContent(html: string): CourseSection[] {
  // Match the class attribute: the page's stylesheet names the same classes earlier on.
  const start = html.search(/class="product__course-content-accordion"/)
  if (start < 0) return []
  // The mobile copy of the accordion starts with another "Course Content" heading.
  const next = html.indexOf('class="product__course-content-title"', start)
  const body = html.slice(start, next < 0 ? undefined : next)
  const sections: CourseSection[] = []
  const heading = /<h3[^>]*product__course-title[^>]*>([\s\S]*?)<\/h3>/g
  const headings = [...body.matchAll(heading)]
  headings.forEach((match, index) => {
    const label = cellText(match[1].replace(/<svg[\s\S]*?<\/svg>/g, ''))
    const content = body.slice(match.index! + match[0].length, headings[index + 1]?.index ?? body.length)
    const rows: CourseRow[] = []
    for (const row of content.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
      const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(cell => cellText(cell[1]))
      const timeIndex = cells.findIndex(cell => startTime(cell) !== null)
      if (timeIndex < 0) continue
      const title = cells.filter((cell, i) => i !== timeIndex && cell).join(' – ')
      if (title) rows.push({ time: startTime(cells[timeIndex])!, title })
    }
    sections.push({ label, rows })
  })
  return sections
}

/**
 * Possible readings of a start time, in seconds. "4:08" is minutes. Three parts
 * are usually hours, but the store's tables often turn "18:39" into "18:39:00",
 * so a three-part time ending in ":00" may also be minutes:seconds.
 */
export function timeReadings(text: string): number[] {
  const parts = text.trim().split(':').map(Number)
  if (parts.some(part => !Number.isFinite(part))) return []
  if (parts.length === 2) return [parts[0] * 60 + parts[1]]
  if (parts.length !== 3) return []
  const hours = parts[0] * 3600 + parts[1] * 60 + parts[2]
  return parts[2] === 0 ? [parts[0] * 60 + parts[1], hours] : [hours]
}

const MAX_VOLUME_SECONDS = 6 * 3600
/**
 * Turn a volume's rows into chapters with start times in milliseconds. Times must
 * not go backwards and must fall inside the video; where a time can be read two
 * ways, the first reading that satisfies both wins (minutes before hours). A row
 * that breaks the order is a typo on the page, and is left out rather than guessed.
 */
export function resolveChapters(rows: CourseRow[], durationMs: number | null): { chapters: ResolvedChapter[]; warnings: string[] } {
  const limit = durationMs && durationMs > 0 ? durationMs / 1000 : MAX_VOLUME_SECONDS
  const chapters: ResolvedChapter[] = []
  const warnings: string[] = []
  let previous = 0
  for (const row of rows) {
    const readings = timeReadings(row.time)
    if (!readings.length) { warnings.push(`Unreadable time "${row.time}" for "${row.title}"`); continue }
    const fits = readings.filter(seconds => seconds < limit)
    const ordered = fits.filter(seconds => seconds >= previous)
    const seconds = ordered[0]
    if (!fits.length) { warnings.push(`Left out "${row.title}": starts at ${row.time}, past the end of the video`); continue }
    if (seconds === undefined) { warnings.push(`Left out "${row.title}": ${row.time} is before the chapter above it`); continue }
    previous = seconds
    chapters.push({ title: row.title, startMs: seconds * 1000 })
  }
  return { chapters, warnings }
}

/** The volume number in a heading such as "Volume 3", "Vol. 3", "Part 3" or "3". */
export function volumeNumberFromLabel(label: string): number | null {
  const marked = label.match(/\b(?:volume|vol|part|disc|dvd|chapter)\.?\s*(\d{1,2})\b/i)
  if (marked) return Number(marked[1])
  const bare = label.match(/^\s*(\d{1,2})\b/) ?? label.match(/\b(\d{1,2})\s*$/)
  return bare ? Number(bare[1]) : null
}

// Words in file names that carry numbers but say nothing about the volume.
const NOISE = /\b(?:\d{3,4}p|[xh]\.?26[45]|xvid|web-?dl|dvdrip|aac|ac3|mp4|mkv|m4v|avi|bk201|scum|zed|hevc)\b/gi
function cleanVideoTitle(title: string): string {
  return title.replace(/\.(mp4|mkv|m4v|avi|mov|wmv|webm)$/i, '').replace(NOISE, ' ').replace(/\(\d+\)\s*$/, '').replace(/\s+/g, ' ').trim()
}
function commonPrefix(values: string[]): string {
  if (!values.length) return ''
  let prefix = values[0]
  for (const value of values) while (!value.startsWith(prefix)) prefix = prefix.slice(0, -1)
  // Never end inside a number: "Vol1", "Vol10" and "Vol11" share "Vol1".
  while (/\d$/.test(prefix)) prefix = prefix.slice(0, -1)
  return prefix
}
const firstNumber = (text: string) => { const match = text.match(/\d+/); return match ? Number(match[0]) : null }
const lastNumber = (text: string) => { const all = text.match(/\d+/g); return all ? Number(all[all.length - 1]) : null }
const lastMarked = (text: string) => { const all = [...text.matchAll(/(?:vol(?:ume)?|part|disc|dvd|title|v|d)[\s._-]*(\d{1,2})(?!\d)/gi)]; return all.length ? Number(all[all.length - 1][1]) : null }

/**
 * Volume numbers read from local file names, by several strategies. File names
 * differ between releases ("MikeyMusumeciDeLaRivaVol7", "De La Riva Part 5 Vol 3",
 * "Pistol Grip 2 on 1 Volume 1, Closed Guard 3"), so the part that changes between
 * the files of one instructional is the best guide; the others are fallbacks.
 */
export function videoNumberings(titles: string[]): Array<{ strategy: string; numbers: Array<number | null> }> {
  const cleaned = titles.map(cleanVideoTitle)
  const prefix = cleaned.length > 1 ? commonPrefix(cleaned) : ''
  return [
    { strategy: 'varying part', numbers: cleaned.map(title => firstNumber(title.slice(prefix.length))) },
    { strategy: 'marked number', numbers: cleaned.map(lastMarked) },
    { strategy: 'last number', numbers: cleaned.map(lastNumber) },
  ]
}

/**
 * Pair each volume of a product with a local video. A pairing is kept only if the
 * video's number is unique and every chapter starts inside the video; anything
 * doubtful is reported in `unsure` instead of guessed.
 */
export function matchVolumes(sections: CourseSection[], videos: ChapterVideo[]): VolumeMatchResult {
  const volumes = sections.filter(section => section.rows.length).map((section, index) => ({ section, number: volumeNumberFromLabel(section.label) ?? index + 1 }))
  const unsure: UnsureVolume[] = []
  if (!volumes.length) return { matches: [], unsure, unusedVideos: videos, strategy: null }
  if (new Set(volumes.map(volume => volume.number)).size !== volumes.length) {
    return { matches: [], unsure: volumes.map(volume => ({ volume: volume.number, label: volume.section.label, videoId: null, videoTitle: null, reason: 'The product page numbers two volumes the same way' })), unusedVideos: videos, strategy: null }
  }
  // A local copy split into many more files than the product has volumes is a
  // different release (or a different course of the same name): its files cannot be paired.
  if (videos.length > volumes.length * 2 + 2) {
    return { matches: [], unsure: volumes.map(volume => ({ volume: volume.number, label: volume.section.label, videoId: null, videoTitle: null, reason: `The local copy has ${videos.length} files for ${volumes.length} volumes` })), unusedVideos: videos, strategy: null }
  }
  // Pick the first numbering that gives distinct numbers and covers the most volumes.
  let best: { strategy: string; byNumber: Map<number, ChapterVideo>; covered: number } | null = null
  for (const { strategy, numbers } of videoNumberings(videos.map(video => video.title))) {
    const byNumber = new Map<number, ChapterVideo>()
    const duplicate = new Set<number>()
    numbers.forEach((number, index) => {
      if (number === null) return
      if (byNumber.has(number)) duplicate.add(number)
      byNumber.set(number, videos[index])
    })
    for (const number of duplicate) byNumber.delete(number)
    if (duplicate.size) continue
    const covered = volumes.filter(volume => byNumber.has(volume.number)).length
    if (!best || covered > best.covered) best = { strategy, byNumber, covered }
  }
  // A single video and a single volume need no numbers.
  if ((!best || !best.covered) && videos.length === 1 && volumes.length === 1) best = { strategy: 'single video', byNumber: new Map([[volumes[0].number, videos[0]]]), covered: 1 }
  const matches: VolumeMatch[] = []
  const used = new Set<string>()
  for (const { section, number } of volumes) {
    const video = best?.byNumber.get(number)
    if (!video) { unsure.push({ volume: number, label: section.label, videoId: null, videoTitle: null, reason: best ? 'No local file has this volume number' : 'Local file names do not show distinct volume numbers' }); continue }
    const { chapters, warnings } = resolveChapters(section.rows, video.durationMs)
    const lastRow = section.rows.length && Math.min(...timeReadings(section.rows[section.rows.length - 1].time))
    if (video.durationMs && lastRow && lastRow * 1000 >= video.durationMs) {
      unsure.push({ volume: number, label: section.label, videoId: video.id, videoTitle: video.title, reason: `The last chapter starts at ${section.rows[section.rows.length - 1].time}, after the local file ends` })
      continue
    }
    if (chapters.length < section.rows.length / 2) {
      unsure.push({ volume: number, label: section.label, videoId: video.id, videoTitle: video.title, reason: `Only ${chapters.length} of ${section.rows.length} chapter times fit the local file` })
      continue
    }
    used.add(video.id)
    matches.push({ volume: number, label: section.label, videoId: video.id, videoTitle: video.title, chapters, warnings })
  }
  return { matches, unsure, unusedVideos: videos.filter(video => !used.has(video.id)), strategy: best?.strategy ?? null }
}

/** Words that identify a product, for comparing a folder name with a store title. */
export function titleWords(title: string): Set<string> {
  const stop = new Set(['by', 'the', 'and', 'of', 'a', 'to', 'in', 'on', 'for', 'from', 'with', 'vs', 'gi', 'nogi', 'jr', 'bjj', 'fanatics', 'vol', 'volume', 'part'])
  return new Set(cleanVideoTitle(title).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').split(/[^a-z0-9]+/).filter(word => word && !stop.has(word) && !/^\d+h\d+m$/.test(word)))
}
/**
 * Whether a store product is plainly the instructional in a folder: nearly all of the
 * product's words are in the folder name, most of the folder's words are in the
 * product's title, both name the same numbers ("Part 5" is not the unnumbered one),
 * and the product is not a bundle of several instructionals.
 */
export function sameProduct(folderTitle: string, productTitle: string): boolean {
  const numbers = (title: string) => [...titleWords(title)].filter(word => /^\d+$/.test(word)).sort().join(' ')
  // A bundle sells several instructionals; a folder holds one.
  if (/\bbundle\b/i.test(productTitle) && !/\bbundle\b/i.test(folderTitle)) return false
  return titleSimilarity(folderTitle, productTitle) >= 0.8 && titleSimilarity(productTitle, folderTitle) >= 0.6 && numbers(folderTitle) === numbers(productTitle)
}
/** Share of the folder title's words found in the store title (0–1). */
export function titleSimilarity(folderTitle: string, productTitle: string): number {
  const folder = titleWords(folderTitle)
  const product = titleWords(productTitle)
  if (!folder.size || !product.size) return 0
  const shared = [...product].filter(word => folder.has(word)).length
  return shared / product.size
}
