// The chapters of a store product, read from its description. Most BJJ Fanatics descriptions end
// in a list of chapters under "PART 1", "PART 2", … headings; store-catalog.ts searches them so the
// analyst can suggest the instructional that spends chapters on a topic, and say which ones.
//
// It runs in the app, on the description the catalogue already has, so a better reading of the
// lists needs no new catalogue file.

export interface StoreChapter {
  /** The heading it is under, as "Part 3" or "Part 3: Half Guard", or null when the list has none. */
  volume: string | null
  title: string
}

const NUMBER = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)`
const heading = (kinds: string) => new RegExp(String.raw`^(${kinds})\.?\s*#?\s*${NUMBER}\b\s*[:.\-–—]*\s*(.*)$`, 'i')
const VOLUME = heading('volume|vol|part|disc|dvd')
// Some lists number their parts as chapters or sections. Under a volume, those are chapters.
const SECTION = heading('chapter|section')
const NAMES: Record<string, string> = { vol: 'Volume', dvd: 'DVD' }
/** What opens a list that has no volume headings. */
const LIST_START = /^(so,? )?what exactly do (you|i) get\b|^(full |complete )?(technique|chapter) list\b|^table of contents\b/i
/** What follows a list: the price, or another block of marketing. */
const LIST_END = /^\$?\s?\d+(\.\d\d)?\s?\$?$|what does it (all )?cost|^(check out|here's what|what will you learn|what you['’]ll learn|courses included|about the|order now|buy now|get (it|yours|this) (now|today))\b/i
// Longer lines are prose, or a whole list run together.
const MAX_TITLE = 110

/** A line without its bullet, numbering and running time. */
const clean = (line: string) => line
  .replace(/^[-–—•*·\s]+/, '')
  .replace(/^\d{1,3}[.)]\s+/, '')
  .replace(/[\s\-–—(]*\b\d{1,2}(:\d\d){1,2}\)?(\s*[-–—]\s*\d{1,2}(:\d\d){1,2}\)?)?$/, '')
  .trim()

/** The chapters a description lists, in order. Empty when it has no list. */
export function storeChapters(description: string): StoreChapter[] {
  const lines = description.split('\n').map(clean).filter(line => /[\p{L}\p{N}]/u.test(line))
  for (const pattern of [VOLUME, SECTION]) {
    if (!lines.some(line => line.length <= MAX_TITLE && pattern.test(line))) continue
    const chapters = collect(lines, pattern)
    if (chapters.length) return chapters
  }
  const start = lines.findIndex(line => LIST_START.test(line))
  if (start < 0) return []
  // Without headings, a line or two is more likely a sentence about the product than a list.
  const chapters = collect(lines.slice(start + 1), null)
  return chapters.length >= 3 ? chapters : []
}

function collect(lines: string[], pattern: RegExp | null): StoreChapter[] {
  const chapters: StoreChapter[] = []
  let listing = !pattern
  let volume: string | null = null
  for (const line of lines) {
    if (line.length > MAX_TITLE) { if (!pattern) break; continue }
    const match = pattern?.exec(line)
    if (match) {
      const kind = match[1].toLowerCase()
      const name = `${NAMES[kind] ?? kind[0].toUpperCase() + kind.slice(1)} ${match[2].toLowerCase()}`
      volume = match[3] ? `${name}: ${match[3]}` : name
      listing = true
    } else if (LIST_END.test(line)) {
      if (!pattern) break
      listing = false
    } else if (listing) chapters.push({ volume, title: line })
  }
  return chapters
}

/** Words that say nothing about a chapter's topic. "De la" would otherwise count De La Riva three times. */
export const COMMON_WORDS = new Set('a an the and or not near of from to in on with for by at as is are be it its my your you i me when how what why do does can vs into against de la'.split(' '))
