// Names and sections for an instructional's videos, worked out from their file names and folders.
// Files that come one per technique have names like "04 - Breaking_the_Grip.mp4-688167722", and
// their course's sections survive only as folder names or as a prefix the names share. Everything
// here is for showing: files, and the titles kept in the library, stay as they are.

export interface NamedVideo { id: string; title: string; sourcePath: string }
export interface VideoSection {
  /** Null for videos outside every section, and for an instructional that has none. */
  title: string | null
  videoIds: string[]
}
export interface VideoNames {
  /** What to call each video. "Video 3" when its file name says nothing. */
  names: Map<string, string>
  sections: VideoSection[]
}

/** With fewer videos than this, a plain list is easier to read than sections. */
const MIN_FOR_SECTIONS = 9
/** A pattern in the names counts when at least this share of the videos have it. */
const MOST = 0.6
/** Words at the front are often part of the name ("Closed Guard Bottom – Posture"), so nearly all must share them to lose them. */
const NEARLY_ALL = 0.8

const EXTENSION = /\.(?:mp4|mkv|m4v|avi|mov|webm)\b(?:-\d+)?/gi
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}$/i
/** Written in capitals even in a title: positions and organisations. */
const CAPITALS = new Set(['dlr', 'rdlr', 'slx', 'aoj', 'bjj', 'ibjjf', 'adcc', 'rnc', 'ii', 'iii', 'iv', 'jj', 'k', 'x', 'z', 's', 'c&s', 'q&a'])
const SMALL = new Set('a an and as at by for from in into of off on or the to vs with when your you their his is'.split(' '))
/** "2 on 1", "3 ways to finish", "50/50": the number belongs to the name. */
const REAL_NUMBER = /^(?:\d+(?:[\s-]*on[\s-]+\d|\s*\/)|(\d+)[-\s]\1\b|\d+\s+(?:ways?|finish(?:es)?|variations?|options?|types|unders?|details|drills)\b)/i

/** Takes out what a file name has and a title does not: the extension, release tags, underscores. */
function withoutNoise(raw: string): string {
  let text = raw.replace(EXTENSION, '').replace(/：/g, ':').replace(/⧸/g, '/').trim()
  text = text.replace(/\((?:\d{3,4}p[^)]*|recovered portions)\)|\b\d{3,4}p(?:\s*aac)?\b|\[\d+\]|_HD_?$|\b(?:DVDRip|WEB-?DL|x26[45])\b.*$/gi, '')
  const oneWord = /^(\d{1,3}(?:\s*[.\-)]\s*|\s+))?(\S+)$/.exec(text.trim())
  if (oneWord) {
    // "04-BreakingTheGrip", "Breaking_The_Grip", "breaking-the-grip", "Breaking.The.Grip"
    let word = oneWord[2].replace(/_+/g, ' ')
    if (!word.includes(' ')) word = word.replace(/([a-z])(?=[A-Z])/g, '$1 ').replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
    if (!word.includes(' ') && word.split('.').length > 2) word = word.replace(/\./g, ' ')
    if (!word.includes(' ') && word.split('-').length > 2) word = word.replace(/-/g, ' ')
    text = (oneWord[1] ?? '') + word
  } else {
    if (text.split('_').length > 3) text = text.replace(/_+/g, ' ')
    if (/(?:[^\s.]+\.){4}/.test(text)) text = text.replace(/\./g, ' ')
  }
  // A colon cannot be in a file name, so many are saved as "Part 5_ Feeding the sleeves".
  return text.replace(/(\w)_ /g, '$1: ').replace(/_/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–.]+|[\s\-–.]+$/g, '')
}

/** Takes the numbering off the front: "04 - ", "1.", "s10e01 ", "10-1 ", "02 1. " and the date in "210326 ". */
function withoutNumber(text: string): string {
  if (REAL_NUMBER.test(text)) return text
  const rest = text.replace(/^\d{2}(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])\s+(?=\S)/, '')
    .replace(/^(?:s\d+e\d+|\d{1,3}(?:-\d{1,2}(?=\s))?)(?:\s*[.\-–:)]\s*|\s+)(?=\S)/i, '')
  // A second number is numbering only when it is written as one: "5 Things" and "6 Point Sweep" are names.
  return rest === text || REAL_NUMBER.test(rest) ? rest : rest.replace(/^\d{1,3}\s*[.):]\s+(?=\S)/, '')
}

/** ALL CAPS and all-lower-case names become a title; a name with mixed case is left as written. */
function titleCase(text: string): string {
  const letters = text.replace(/[^\p{L}]/gu, '')
  const capitals = [...letters].filter(letter => letter !== letter.toLowerCase()).length
  if (!letters || (capitals > 0 && capitals < letters.length * 0.75)) return text
  return text.toLowerCase().split(' ').map((word, index) => {
    const bare = word.replace(/[^\p{L}\p{N}&]/gu, '')
    if (CAPITALS.has(bare)) return word.toUpperCase()
    if (index && SMALL.has(bare)) return word
    return word.replace(/\p{L}/u, letter => letter.toUpperCase())
  }).join(' ')
}

/** Says nothing about what is taught: "12", "Video 3", "part_2", "DVD 1". */
const isEmptyName = (name: string) => (!/\p{L}{2}/u.test(name) && !/\b50[-\s/]50\b/.test(name)) || /^(?:vol(?:ume)?|part|video|title|disc|dvd|cd|lesson|chapter|episode)?[\s.:-]*\d*$/i.test(name)

/** Takes off two or more words that most names begin or end with, such as the course's own name. */
function withoutSharedWords(names: string[]): string[] {
  if (names.length < 4) return names
  let words = names.map(name => name.split(' '))
  for (const end of [true, false]) {
    const edge = (list: string[], count: number) => (end ? list.slice(-count) : list.slice(0, count)).join(' ').toLowerCase()
    let shared = ''; let length = 0
    for (;;) {
      const counts = new Map<string, number>()
      for (const list of words) if (list.length > length + 1) counts.set(edge(list, length + 1), (counts.get(edge(list, length + 1)) ?? 0) + 1)
      const [best, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
      if (count < (end ? MOST : NEARLY_ALL) * names.length) break
      shared = best; length++
    }
    // "Closed Guard – How To Finish an Armbar": what comes before the dash is the course, the rest is the name.
    if (!end) { const dash = shared.split(' ').reduce((last, word, index) => (/[-–:|]$/.test(word) ? index + 1 : last), 0); if (dash) { length = dash; shared = shared.split(' ').slice(0, dash).join(' ') } }
    if (length < 2) continue
    words = words.map(list => (list.length > length && edge(list, length) === shared ? (end ? list.slice(0, -length) : list.slice(length)) : list))
  }
  return words.map((list, index) => list.join(' ').replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, '') || names[index])
}

/** Takes off the course's name after the last dash, also where a file name's length limit cut it short: "- Art of Jiu J". */
function withoutSharedEnding(names: string[]): string[] {
  const endings = names.map(name => /^(.+?)\s+-\s+((?:(?!\s-\s).)+?)(?:-\d+)?$/.exec(name))
  const longest = endings.reduce((best, ending) => (ending && names.filter(name => name.toLowerCase().includes(ending[2].toLowerCase())).length > 2 && ending[2].length > best.length ? ending[2] : best), '').toLowerCase()
  const cut = endings.map(ending => Boolean(ending && ending[2].length > 1 && longest.startsWith(ending[2].toLowerCase())))
  return cut.filter(Boolean).length < MOST * names.length || names.length < 4 ? names : names.map((name, index) => (cut[index] ? endings[index]![1] : name))
}

/**
 * Names that differ only by their number say nothing but that number: "Galvao1.mp4", "Mount Vol 2".
 * Null when they differ by more.
 */
function onlyNumbered(names: string[]): string[] | null {
  if (names.length < 2) return null
  const parts = names.map(name => /^(.*?)(\d+)(\D*)$/.exec(name))
  const same = parts.every(part => part && part[1].toLowerCase() === parts[0]![1].toLowerCase() && part[3].toLowerCase() === parts[0]![3].toLowerCase())
  if (!same || new Set(parts.map(part => Number(part![2]))).size < names.length) return null
  const kind = /part\W*$/i.test(parts[0]![1]) ? 'Part' : /[Vv]ol(?:ume)?\W*$|V$/.test(parts[0]![1]) ? 'Volume' : 'Video'
  return parts.map(part => `${kind} ${Number(part![2])}`)
}

const foldersOf = (path: string) => path.split(/[\\/]/).slice(0, -1)

/** Each video's own folder below the one they all share; null for one that lies directly in that. */
function folderSections(videos: NamedVideo[]): Array<string | null> {
  const folders = videos.map(video => foldersOf(video.sourcePath))
  let shared = 0
  while (folders.every(list => list.length > shared && list[shared] === folders[0][shared])) shared++
  return folders.map(list => {
    const own = list.length > shared ? list[list.length - 1] : null
    return own && !UUID.test(own) ? titleCase(withoutNumber(withoutNoise(own))) || null : null
  })
}

/** Sections written into the names: "SECTION 01 - title" or "Section - title". */
function sectionsInNames(names: string[]): Array<{ section: string | null; name: string }> | null {
  for (const pattern of [/^(.+?)\s+0?\d{1,2}\s*[-–]\s+(.+)$/, /^(.+?)\s+[-–]\s+(.+)$/]) {
    const parts = names.map(name => pattern.exec(name))
    const counts = new Map<string, number>()
    for (const part of parts) if (part) counts.set(part[1].toLowerCase(), (counts.get(part[1].toLowerCase()) ?? 0) + 1)
    const repeated = [...counts.values()].filter(count => count > 1)
    if (repeated.length < 2 || repeated.reduce((sum, count) => sum + count, 0) < MOST * names.length) continue
    return parts.map((part, index) => (part && counts.get(part[1].toLowerCase())! > 1 ? { section: titleCase(part[1]), name: part[2] } : { section: null, name: names[index] }))
  }
  return null
}

/** Names and sections for one instructional's videos, given in the order they are taught. */
export function nameVideos(videos: NamedVideo[]): VideoNames {
  let names = videos.map(video => withoutNumber(withoutNoise(video.title)))
  let sections: Array<string | null> = videos.map(() => null)
  if (videos.length >= MIN_FOR_SECTIONS) {
    const folders = folderSections(videos)
    const written = new Set(folders.filter(Boolean)).size > 1 ? null : sectionsInNames(names)
    if (written) { sections = written.map(item => item.section); names = written.map(item => item.name) }
    else sections = folders
  }
  const own = withoutSharedWords(withoutSharedEnding(names))
  // Without the words they share, "Lesson 1: Trap and Roll" starts with its number.
  names = onlyNumbered(videos.map(video => withoutNoise(video.title))) ?? own.map((name, index) => titleCase(names[index].startsWith(name) ? name : withoutNumber(name)))
  // Recordings named by their day.
  names = names.map(name => name.replace(/^(\d{4})[ .-](\d{2})[ .-](\d{2})$/, 'Recorded $1-$2-$3'))

  // Runs of neighbours, so the order never changes.
  const runs: VideoSection[] = []
  videos.forEach((video, index) => {
    const last = runs[runs.length - 1]
    if (last && last.title === sections[index]) last.videoIds.push(video.id)
    else runs.push({ title: sections[index], videoIds: [video.id] })
  })
  // A heading for nearly every video orders nothing.
  const useful = new Set(runs.map(run => run.title).filter(Boolean)).size > 1 && runs.length <= videos.length / 1.5
  return {
    names: new Map(videos.map((video, index) => [video.id, isEmptyName(names[index]) && !/^(?:Part|Volume|Video) \d+$/.test(names[index]) ? `Video ${index + 1}` : names[index]])),
    sections: useful ? runs : videos.length ? [{ title: null, videoIds: videos.map(video => video.id) }] : [],
  }
}
