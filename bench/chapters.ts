// The chapter side of the benchmark: can a computer without a paid AI write an instructional's
// chapters from its transcript? Ways of finding where chapters start, the requests put to a small
// local model, and the scoring against chapters people wrote. Started by scripts/bench-chapters.mjs.
//
// This module has no imports, so `node --experimental-strip-types` can load it.

export interface Line { startMs: number; endMs: number; text: string }
export interface Chapter { startMs: number; title: string }
export interface BenchVideo {
  id: string; instructional: string; instructor: string; title: string; durationMs: number
  lines: Line[]
  /** The chapters the store lists, which the answers are judged against. */
  chapters: Chapter[]
  /** Practice videos may be learned from and tuned on. Test videos are only ever scored. */
  split: 'practice' | 'test'
  /** Videos that share an instructor, directly or through another course, share a group. */
  group?: string
}

/** Up to three videos of each instructor, from different courses where there are, the same ones every time: nobody's way of teaching decides the score. */
export const MOST_PER_INSTRUCTOR = 3
export function sampleOf<V extends Pick<BenchVideo, 'id' | 'instructional' | 'group'>>(videos: V[], hash: (text: string) => string): V[] {
  const taken = new Map<string | undefined, number>(), courses = new Map<string, number>(), sample: Array<{ video: V; turn: number }> = []
  for (const video of [...videos].sort((a, b) => hash(a.id).localeCompare(hash(b.id)))) {
    const own = courses.get(video.instructional) ?? 0
    courses.set(video.instructional, own + 1)
    sample.push({ video, turn: own })
  }
  return sample.sort((a, b) => a.turn - b.turn).filter(({ video }) => { const count = taken.get(video.group) ?? 0; taken.set(video.group, count + 1); return count < MOST_PER_INSTRUCTOR }).map(item => item.video)
}

/** A chapter that opens the video says nothing about finding topic changes. */
export const OPENING_MS = 20_000
/** Chapters closer together than this are not looked for. */
export const MIN_CHAPTER_MS = 60_000
export const realStarts = (video: BenchVideo): number[] => video.chapters.map(chapter => chapter.startMs).filter(start => start > OPENING_MS)

// ---------------------------------------------------------------- words

const STOP = new Set(('the a an and or but so to of in on for with is are was be been it its this that these those i im you youre your we were he hes his she her they them their my me at as from up down out if then when what how not no can will just like going gonna want get got here there now have has had do does did dont really very okay right because which who where some any all one two into over about also would could should more vs versus part using use').split(' '))
export const contentWords = (text: string): string[] => (text.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? []).filter(word => !STOP.has(word) && word.length > 1)
/** "sweeps", "sweeping" and "sweep" are the same word to a reader. */
export const stem = (word: string): string => word.length <= 4 ? word.replace(/s$/, '') : word.replace(/(?:ings?|ed|es|s|er|ers)$/, '').replace(/(.)\1$/, '$1').replace(/e$/, '')

// ---------------------------------------------------------------- the trained splitter

/** Words are hashed into this many weights, so the whole splitter is a small table of numbers. */
const BUCKETS = 1 << 14
const NEAR_MS = 12_000
const SPREAD_MS = 90_000
function hash(text: string): number {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) { value ^= text.charCodeAt(i); value = Math.imul(value, 16777619) }
  return (value >>> 0) % BUCKETS
}

/** What is known about each line as the possible start of a chapter. */
export function lineFeatures(lines: Line[], durationMs: number): number[][] {
  let features = known.get(lines)
  if (!features) known.set(lines, features = readFeatures(lines, durationMs))
  return features
}
const known = new WeakMap<Line[], number[][]>()
function readFeatures(lines: Line[], durationMs: number): number[][] {
  const words = lines.map(line => line.text.toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) ?? [])
  const topics = lines.map(line => contentWords(line.text).map(stem))
  const spread = new Map<string, number>()
  for (const list of topics) for (const word of new Set(list)) spread.set(word, (spread.get(word) ?? 0) + 1)
  const weight = (word: string) => Math.log(lines.length / (spread.get(word) ?? 1)) ** 2
  return lines.map((line, i) => {
    const found = new Set<number>()
    const add = (name: string) => found.add(hash(name))
    const grams = (side: string, list: string[]) => list.forEach((word, k) => { add(`${side}1:${word}`); if (k) add(`${side}2:${list[k - 1]} ${word}`) })
    const after: string[] = [], before: string[] = []
    for (let k = i; k < lines.length && lines[k].startMs < line.startMs + NEAR_MS; k++) after.push(...words[k])
    for (let k = i - 1; k >= 0 && lines[k].startMs > line.startMs - NEAR_MS; k--) before.unshift(...words[k])
    grams('after', after); grams('before', before)
    words[i].slice(0, 4).forEach((word, k) => add(`opens${k}:${word}`))
    const pause = i ? line.startMs - lines[i - 1].endMs : 0
    add(`pause:${pause > 4000 ? 4 : pause > 2000 ? 3 : pause > 800 ? 2 : pause > 200 ? 1 : 0}`)
    add(`sentence:${i > 0 && /[.!?]["”]?\s*$/.test(lines[i - 1].text)}:${/^\s*["“(]?[A-Z]/.test(line.text)}`)
    // How little the 90 seconds after share with the 90 before.
    const left = new Map<string, number>(), right = new Map<string, number>()
    for (let k = i - 1; k >= 0 && lines[k].startMs > line.startMs - SPREAD_MS; k--) for (const word of topics[k]) left.set(word, (left.get(word) ?? 0) + 1)
    for (let k = i; k < lines.length && lines[k].startMs < line.startMs + SPREAD_MS; k++) for (const word of topics[k]) right.set(word, (right.get(word) ?? 0) + 1)
    let dot = 0, a = 0, b = 0
    for (const [word, count] of left) { a += count * count * weight(word); dot += count * (right.get(word) ?? 0) * weight(word) }
    for (const [word, count] of right) b += count * count * weight(word)
    const alike = a && b ? dot / Math.sqrt(a * b) : 0
    for (const step of [0.05, 0.1, 0.2, 0.3, 0.45]) if (alike < step) add(`unalike:${step}`)
    if (durationMs - line.startMs < MIN_CHAPTER_MS) add('ending')
    return [...found]
  })
}

export interface Splitter { weights: Float32Array; bias: number }
export const splitterScore = (splitter: Splitter, features: number[]): number => features.reduce((sum, feature) => sum + splitter.weights[feature], splitter.bias)

/** Logistic regression on the practice videos: which words, pauses and changes of topic open a chapter. */
export function trainSplitter(videos: BenchVideo[], epochs = 8): Splitter {
  const rows: Array<{ features: number[]; start: boolean }> = []
  for (const video of videos) {
    const features = lineFeatures(video.lines, video.durationMs)
    const starts = realStarts(video)
    video.lines.forEach((line, i) => {
      if (line.startMs < OPENING_MS) return
      const distance = Math.min(...starts.map(start => Math.abs(start - line.startMs)), Infinity)
      // The lines just beside a start are neither right nor wrong.
      if (distance <= 4000) rows.push({ features: features[i], start: true })
      else if (distance > 15_000) rows.push({ features: features[i], start: false })
    })
  }
  const splitter: Splitter = { weights: new Float32Array(BUCKETS), bias: -3 }
  const squares = new Float32Array(BUCKETS).fill(1e-6)
  let seed = 7
  const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296 }
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]] }
    for (const row of rows) {
      const error = 1 / (1 + Math.exp(-splitterScore(splitter, row.features))) - (row.start ? 1 : 0)
      const pull = error * (row.start ? 4 : 1)
      splitter.bias -= 0.01 * pull
      for (const feature of row.features) {
        const gradient = pull + 1e-4 * splitter.weights[feature]
        squares[feature] += gradient * gradient
        splitter.weights[feature] -= 0.08 * gradient / Math.sqrt(squares[feature])
      }
    }
  }
  return splitter
}

// ---------------------------------------------------------------- choosing starts

export interface Candidate { startMs: number; score: number }
export const candidates = (video: BenchVideo, splitter: Splitter): Candidate[] => {
  const features = lineFeatures(video.lines, video.durationMs)
  return video.lines.map((line, i) => ({ startMs: line.startMs, score: splitterScore(splitter, features[i]) })).filter(item => item.startMs > OPENING_MS)
}
/** The best-scoring starts at or over `floor`, never closer together than a chapter's least length. */
export function pickStarts(items: Candidate[], floor: number, most = Infinity, apartMs = MIN_CHAPTER_MS): Candidate[] {
  const chosen: Candidate[] = []
  for (const item of [...items].sort((a, b) => b.score - a.score)) {
    if (item.score < floor || chosen.length >= most) break
    if (chosen.every(other => Math.abs(other.startMs - item.startMs) >= apartMs)) chosen.push(item)
  }
  return chosen.sort((a, b) => a.startMs - b.startMs)
}

// ---------------------------------------------------------------- what the model is asked

export interface ModelRequest { system: string; user: string; schema?: object; maxTokens: number; yesNo?: boolean }

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`
const said = (lines: Line[], fromMs: number, toMs: number, most = Infinity) => {
  const text = lines.filter(line => line.startMs >= fromMs && line.startMs < toMs).map(line => line.text.trim()).join(' ')
  return text.length > most ? `${text.slice(0, most)}…` : text
}

const WINDOW_MS = 8 * 60_000
/** The model alone: it reads eight minutes at a time, in numbered lines, and says where topics start. */
export function windowRequests(video: BenchVideo): Array<ModelRequest & { starts: number[] }> {
  const blocks: Line[] = []
  for (const line of video.lines) {
    const last = blocks[blocks.length - 1]
    if (last && line.endMs - last.startMs < 15_000) { last.text += ` ${line.text.trim()}`; last.endMs = line.endMs } else blocks.push({ ...line, text: line.text.trim() })
  }
  const requests: Array<ModelRequest & { starts: number[] }> = []
  for (let from = 0; from < video.durationMs; from += WINDOW_MS) {
    const window = blocks.filter(block => block.startMs >= from && block.startMs < from + WINDOW_MS)
    if (window.length < 3) continue
    requests.push({
      system: 'You divide the transcript of a Brazilian jiu-jitsu lesson into chapters. A chapter starts where the instructor begins a new technique or topic, usually by introducing it. Chapters last about six minutes, so this piece has one or two starts, or none. Leave out steps and details of a technique already being taught. Give the number of the line where each new chapter starts and a short title for it.',
      user: window.map((block, i) => `${i + 1}. ${block.text}`).join('\n'),
      schema: { type: 'object', properties: { chapters: { type: 'array', maxItems: 2, items: { type: 'object', properties: { line: { type: 'integer', minimum: 1, maximum: window.length }, title: { type: 'string', maxLength: 80 } }, required: ['line', 'title'], additionalProperties: false } } }, required: ['chapters'], additionalProperties: false },
      maxTokens: 160, starts: window.map(block => block.startMs),
    })
  }
  return requests
}

/** The model as a second opinion on one start the splitter found. */
export const judgeRequest = (video: BenchVideo, startMs: number): ModelRequest => ({
  system: 'You check chapter marks in the transcript of a Brazilian jiu-jitsu lesson. A new chapter starts where the instructor finishes one technique or topic and introduces another. Carrying on with the same technique, repeating it, or adding a detail is not a new chapter. Answer Yes or No.',
  user: `Before the mark:\n${said(video.lines, startMs - 40_000, startMs, 900)}\n\nAfter the mark:\n${said(video.lines, startMs, startMs + 40_000, 900)}\n\nDoes a new chapter start at the mark?`,
  maxTokens: 1, yesNo: true,
})

export const titleRequest = (video: BenchVideo, startMs: number, endMs: number): ModelRequest => ({
  // No example titles here: a very small model hands them back as answers.
  system: 'You write the table of contents of a Brazilian jiu-jitsu course. You are given what the instructor says in one chapter. Reply with the title of that chapter and nothing else: 2 to 8 words, in title case, naming the technique, position or idea the instructor says this chapter is about. Use the instructor\'s own words. Do not write a sentence.',
  user: `What the instructor says:\n${said(video.lines, startMs - 1000, endMs, 2400)}\n\nTitle of this chapter:`,
  maxTokens: 28,
})
export const cleanTitle = (reply: string): string => reply.split('\n')[0].replace(/^\s*(title|chapter)\s*\d*\s*[:.]\s*/i, '').replace(/^["“'*]+|["”'*.]+$/g, '').trim()

/** What a title costs without any model: the words this chapter says far more than the rest of the video. */
export function wordTitle(video: BenchVideo, startMs: number, endMs: number): string {
  const all = new Map<string, number>(), here = new Map<string, number>(), forms = new Map<string, string>()
  for (const line of video.lines) for (const word of contentWords(line.text)) {
    const root = stem(word); if (word.length < 4) continue
    all.set(root, (all.get(root) ?? 0) + 1); if (!forms.has(root)) forms.set(root, word)
    if (line.startMs >= startMs && line.startMs < endMs) here.set(root, (here.get(root) ?? 0) + 1)
  }
  return [...here].filter(([, count]) => count > 1).map(([root, count]) => [root, count * count / all.get(root)!] as const).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([root]) => forms.get(root)!.replace(/^./, first => first.toUpperCase())).join(', ')
}

// ---------------------------------------------------------------- scoring

export interface StartScore { found: number; proposed: number; real: number }
/** How many real starts were found, each proposal counting for one start at most. */
export function scoreStarts(proposed: number[], real: number[], withinMs: number): StartScore {
  const pairs = proposed.flatMap((p, i) => real.map((r, j) => ({ i, j, distance: Math.abs(p - r) }))).filter(pair => pair.distance <= withinMs).sort((a, b) => a.distance - b.distance)
  const usedP = new Set<number>(), usedR = new Set<number>()
  for (const { i, j } of pairs) if (!usedP.has(i) && !usedR.has(j)) { usedP.add(i); usedR.add(j) }
  return { found: usedR.size, proposed: proposed.length, real: real.length }
}
export function total(scores: StartScore[]): { recall: number; precision: number; f1: number } {
  const sum = scores.reduce((a, b) => ({ found: a.found + b.found, proposed: a.proposed + b.proposed, real: a.real + b.real }), { found: 0, proposed: 0, real: 0 })
  const recall = sum.real ? sum.found / sum.real : 0, precision = sum.proposed ? sum.found / sum.proposed : 0
  return { recall, precision, f1: recall + precision ? 2 * recall * precision / (recall + precision) : 0 }
}

/** How much a title shares with the real one, and how much of it was really said in the chapter. */
export function scoreTitle(title: string, real: string, spoken: string): { overlap: number; grounded: number } {
  const words = [...new Set(contentWords(title).map(stem))], target = new Set(contentWords(real).map(stem)), heard = new Set(contentWords(spoken).map(stem))
  if (!words.length) return { overlap: 0, grounded: 0 }
  const shared = words.filter(word => target.has(word)).length
  return { overlap: target.size ? 2 * shared / (words.length + target.size) : 0, grounded: words.filter(word => heard.has(word)).length / words.length }
}
export const formatClock = clock
