// Rolla on a phone: browse the library of a computer and watch it, streamed straight from that computer
// over WebRTC. The person's own library, or another computer's that a code connected it to: one is open at a
// time (libraries.ts). This is the interface of the phone app (mobile/src/main.ts), which starts it with
// what it runs in (platform.ts).
import {
  PLAYBACK_MIME,
  type PhoneCatalogue, type PhoneEvent, type PhoneFavouriteChapter, type PhoneInstructional, type PhoneInstructionalDetail, type PhoneMark, type PhoneSubtitle, type PhoneVideo, type PlayerPreferences,
} from '../../src/renderer/src/phone-link'
import { REPOSITORY_URL, WEBSITE_URL } from '../../src/shared/app-config'
import { PLAYBACK_RATES, rateLabel } from '../../src/shared/player'
import { addWatchRange, rangeCoverage, VIEWED_SHARE, watchedTotal } from '../../src/shared/watch-ranges'
import { filterTerms, matchesTerms } from '../../src/shared/chapter-filter'
import { displayTitle } from '../../src/shared/instructional-title'
import { buildShelves, labelGroups, LIBRARY_SORTS, runtimeLabel, sortEntries, type LibraryAreaSort, type LibraryEntry } from '../../src/shared/library-view'
import { lastWatched, resumePoint, startingPoint, timeLeft, watchShelves, watchStatus, type WatchStatus } from '../../src/shared/watch-next'
import {
  AUDIO_KBPS, closestQuality, CONVERTED_QUALITIES, isPlaybackQuality, QUALITY_SIZES,
  type ConvertedQuality, type PlaybackOptions, type PlaybackQuality,
} from '../../src/shared/playback-quality'
import {
  endsIn, groupOf, hasPath, isDone, isEnding, lengthLabel, NEXT_NOTICE_MS, partAfter, partAt, partIdea, partKey, partLength, partResults, PASSED_MS, pathFinish, pathLine, resumeIn, rightSoFar, watchPath,
  type PartResult, type PathGroup, type PathPart,
} from '../../src/shared/watch-path'
import { recommended } from '../../src/shared/recommend'
import {
  quizClock, quizNeedsAttention, quizResult, QuizScheduler, quizStuckLabel, rewatchMs, shuffledChoices, withAnswer, withSegmentAnswer,
  type QuizSegmentResult, type WatchQuizMode, type WatchQuizQuestion, type WatchQuizSetting, type WatchQuizVideo,
} from '../../src/shared/watch-quiz'
import { scrubPreview } from './scrub'
import { alertsState, openAlertSettings, turnAlertsOff, turnAlertsOn } from './alerts'
import { allow, allowed, answered } from './consent'
import {
  askForRelay, beforeSwitch, connectionState, connectTo, disconnect, onConnected, onEvent, onHost, onRefused, openMedia, rpc,
  serverStatus, setUpConnection, stageListeners, tryAgain, useLocal, wantsRelay,
} from './connection'
import { app, calm, enterAs, fill, h, icon, leave, link, problem, show, skeletonCards, skeletonRows, slide, smoothly, spinner, toast, type Child } from './dom'
import { pastGap } from './buffer-gap'
import {
  account, accountComputers, added, askAccountAgain, checkComputers, choose, computerOf, current as openLibrary, deleteAccount, heard, leaveLibrary, libraries, openDemo, signedIn, signInServer, signOut, startLibraries, wasRefused,
} from './libraries'
import type { Code } from './pair-link'
import { blocksRow, countdownRing, finishPage, nextLabel, nextUp, progressLine, statusMark, still } from './path'
import type { Platform } from './platform'
import { ownProgress } from './own-progress'
import { questionReport, type ReportReason } from './report'
import { computerName, isOwn, libraryName, type Saved, type SavedLibrary } from './saved'
import { codeScreen, emailCodeScreen, firstScreen, readCode, scanCode, stopCode, waitingScreen, type CodeActions } from './sign-in'
import { libraryState, lostOf, preventionOf, statusOf, type Status } from './status'
import { swipeable } from './swipe'
import { DEFAULT_PREFERENCES } from './watch-state'

let platform: Platform
const connected = () => connectionState().stage === 'connected'
/** The open library's computer, in a sentence. */
const computer = () => computerName(openLibrary())
const inDemo = () => openLibrary()?.kind === 'demo'
/** Whether progress in the open library is shared with its computer. If not, the phone keeps its own, and there are no quizzes. */
const shares = () => openLibrary()?.shares !== false
/** Whether quizzes may be asked. Those of the sample library come with it: nothing is sent to anyone for them. */
const quizAllowed = () => inDemo() || allowed('quiz')

function formatDuration(ms: number | null): string {
  if (!ms) return ''
  const minutes = Math.round(ms / 60_000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}
function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`
}

// ---------- The phone's copy of the library (cache.ts) ----------

const cache = () => { const library = openLibrary(); return library && platform.cacheOf(library.id) }
function keep(key: string, value: unknown): void { void cache()?.set(key, value) }
async function kept<T>(key: string): Promise<T | null> { return (await cache()?.get<T>(key)) ?? null }

// ---------- Covers ----------

interface SavedCover { picture: Blob; savedAt: number }
const coverKey = (instructionalId: string) => `cover:${instructionalId}`
const coverCache = new Map<string, Promise<string | null>>()
let coversLoading = 0
const coverQueue: Array<() => void> = []
function cover(instructionalId: string): Promise<string | null> {
  let url = coverCache.get(instructionalId)
  if (!url) {
    url = new Promise<string | null>(resolve => {
      const run = () => {
        coversLoading++
        const parts: ArrayBuffer[] = []
        const done = (value: string | null) => { coversLoading--; coverQueue.shift()?.(); resolve(value) }
        const fetchCover = () => {
        openMedia({ kind: 'cover', instructionalId }, {
          initialCredit: 8 * 1024 * 1024,
          onBytes: bytes => parts.push(bytes),
          onEnd: () => {
            const picture = new Blob(parts, { type: 'image/jpeg' })
            keep(coverKey(instructionalId), { picture, savedAt: Date.now() } satisfies SavedCover)
            done(URL.createObjectURL(picture))
          },
          // Without it: asked for again the next time it is on screen.
          onError: () => { coverCache.delete(instructionalId); done(null) },
        })
        }
        void kept<SavedCover>(coverKey(instructionalId)).then(saved => {
          // A cover can be changed on the computer: a copy is good for a week, or for as long as the computer is away.
          if (saved && (!connected() || Date.now() - saved.savedAt < 7 * 86_400_000)) done(URL.createObjectURL(saved.picture))
          else fetchCover()
        })
      }
      if (coversLoading < 4) run()
      else coverQueue.push(run)
    })
    coverCache.set(instructionalId, url)
  }
  return url
}
const coverUrls = new Map<string, string>()
function showCover(image: HTMLImageElement, url: string): void {
  image.onload = () => {
    const box = image.parentElement
    if (box && image.naturalWidth > image.naturalHeight) { box.classList.add('wide'); box.style.setProperty('--cover', `url("${url}")`) }
    image.classList.add('loaded')
  }
  image.src = url
}
const coverObserver = new IntersectionObserver(observed => {
  for (const entry of observed) {
    if (!entry.isIntersecting) continue
    const image = entry.target as HTMLImageElement
    const id = image.dataset.id!
    coverObserver.unobserve(image)
    void cover(id).then(url => { if (url) { coverUrls.set(id, url); showCover(image, url) } else if (image.isConnected) coversMissing.add(image) })
  }
}, { rootMargin: '400px' })
/** Pictures on screen that couldn't be fetched, to ask for again once connected. */
const coversMissing = new Set<HTMLImageElement>()
/** Puts an instructional's cover in the picture once it comes near the screen, or at once if the phone has it. */
function loadCover(image: HTMLImageElement): void {
  const url = coverUrls.get(image.dataset.id!)
  if (url) showCover(image, url)
  else coverObserver.observe(image)
}

// ---------- Shared state ----------
//
// The computer's database is the one state that Rolla's window and the phones share: what was
// watched, where each instructional was left off, favourites, chapter marks and the player's
// settings (phone-link.ts). The phone keeps copies of what it shows, changes them through the
// computer, and reloads them when the computer says they changed, on any device. A phone that
// keeps its own progress has that state itself, and answers for the computer (own-progress.ts): nothing
// here differs. The computer says which it is as they connect, since the person can change it there.

let preferences: PlayerPreferences = DEFAULT_PREFERENCES
const preferenceListeners = new Set<() => void>()
/** What the screen on show wants to hear of changes; cleared with each new screen. */
const changeListeners = new Set<(event: PhoneEvent) => void>()
/** Notes what was watched until now and where, while a video is open. */
let noteWatched: () => void = () => undefined

function changed(event: PhoneEvent): void {
  if (event.what === 'preferences') { void loadPreferences(); return }
  if (event.what === 'labels' || event.what === 'library') catalogueStale = true
  if (event.what !== 'labels') refreshCopy()
  for (const listener of [...changeListeners]) listener(event)
}
/** Keeps the phone's copy of the library right from any screen: the app may be closed from the player. */
const refreshCopy = throttled(() => {
  if (!connected()) return
  void rpc('library', {}).then(result => keep('library', result.instructionals), () => undefined)
}, 30_000)

async function loadPreferences(): Promise<void> {
  try { preferences = await rpc('preferences', {}) } catch { return }
  for (const listener of [...preferenceListeners]) listener()
}

/** Changes a setting here at once, and on the computer, which tells every other device. */
function setPreference(patch: Partial<PlayerPreferences>): void {
  preferences = { ...preferences, ...patch }
  for (const listener of [...preferenceListeners]) listener()
  // It holds here until the player asks the computer again.
  void rpc('setPreferences', patch).then(saved => { preferences = saved }, () => toast(!shares() ? "That wasn't saved." : `That wasn't saved on ${computer()}.`))
}

/**
 * Runs the action soon after it is asked for, then at most once every `ms` however often it is asked:
 * the computer sends a notice every few seconds while Rolla's window plays a video.
 */
function throttled(action: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = -Infinity
  return () => {
    if (timer) return
    timer = setTimeout(() => { timer = undefined; last = performance.now(); action() }, Math.max(300, last + ms - performance.now()))
  }
}

const details = new Map<string, PhoneInstructionalDetail>()
function keepDetail(fresh: PhoneInstructionalDetail): PhoneInstructionalDetail {
  // Rolla 0.3.17 and older don't say where each chapter was left off: then what this phone knows of it holds.
  fresh.places ??= details.get(fresh.id)?.places
  details.set(fresh.id, fresh)
  return fresh
}

/** What was watched while the connection was gone, to send once it is back. The computer wants it only while progress is shared. */
let unsent: Array<{ videoId: string; startMs: number; endMs: number }> = []
function recordWatched(part: (typeof unsent)[number]): void { void rpc('record', part).catch(() => { unsent.push(part) }) }
function sendUnsent(): void {
  const parts = shares() ? unsent : []
  unsent = []
  for (const part of parts) recordWatched(part)
}

async function setFavourite(id: string, favourite: boolean): Promise<void> {
  const item = library?.find(entry => entry.id === id)
  const detail = details.get(id)
  const set = (value: boolean) => { if (item) item.favourite = value; if (detail) detail.favourite = value }
  set(favourite)
  try { await rpc('setFavourite', { instructionalId: id, favourite }) } catch (error) { set(!favourite); toast((error as Error).message); throw error }
}

const markKey = (videoId: string, startMs: number) => `${videoId}:${Math.round(startMs)}`
function markOf(detail: PhoneInstructionalDetail, videoId: string, startMs: number): PhoneMark | undefined {
  const key = markKey(videoId, startMs)
  return detail.marks.find(mark => markKey(mark.videoId, mark.startMs) === key)
}

/** Sets a chapter's star or viewed mark here at once, then on the computer; undone if that fails. */
async function setMark(detail: PhoneInstructionalDetail, videoId: string, startMs: number, patch: { favourite?: boolean; viewed?: boolean | null }): Promise<void> {
  const before = detail.marks
  const old = markOf(detail, videoId, startMs) ?? { videoId, startMs, favourite: false, viewed: null }
  const key = markKey(videoId, startMs)
  detail.marks = [...before.filter(mark => markKey(mark.videoId, mark.startMs) !== key), { ...old, ...patch }]
  try {
    const saved = await rpc('setMark', { videoId, startMs, ...patch })
    detail.marks = [...detail.marks.filter(mark => markKey(mark.videoId, mark.startMs) !== key), saved]
  } catch (error) {
    detail.marks = before
    toast((error as Error).message)
    throw error
  }
}

// ---------- The outline: what the instructional is made of ----------

const videoName = (detail: PhoneInstructionalDetail, index: number) => detail.videos[index].title || `Video ${index + 1}`
/** Its chapters, or whole videos without any, in their volumes or sections. */
function pathOf(detail: PhoneInstructionalDetail): PathGroup[] {
  return watchPath(detail.videos.map((video, index) => ({ id: video.id, name: videoName(detail, index), label: video.volumeLabel, durationMs: video.durationMs, chapters: video.chapters, section: video.section })))
}
const videoOf = (detail: PhoneInstructionalDetail, part: PathPart): PhoneVideo => detail.videos.find(video => video.id === part.videoId)!
const coverage = (detail: PhoneInstructionalDetail, part: PathPart) => (part.endMs ? rangeCoverage(videoOf(detail, part).watched, part.startMs, part.endMs) : 0)
/** Viewed: as marked by hand, or else 80% of it watched, as in Rolla's own outline. */
const isViewed = (detail: PhoneInstructionalDetail, part: PathPart) => isDone(coverage(detail, part), markOf(detail, part.videoId, part.startMs)?.viewed)

/** The viewed ring and the star of one row. */
function markButtons(detail: PhoneInstructionalDetail, part: PathPart, playing: boolean, redraw: () => void): { ring: HTMLElement; star: HTMLElement } {
  const favourite = markOf(detail, part.videoId, part.startMs)?.favourite === true
  const share = coverage(detail, part)
  const viewed = isViewed(detail, part)
  const act = (patch: { favourite?: boolean; viewed?: boolean | null }) => (event: Event) => {
    event.stopPropagation()
    const done = setMark(detail, part.videoId, part.startMs, patch)
    redraw()
    void done.catch(() => undefined).finally(redraw)
  }
  return {
    star: h('button', { class: `star${favourite ? ' on' : ''}`, 'aria-label': favourite ? 'Remove from favourites' : 'Add to favourites', 'aria-pressed': String(favourite), onclick: act({ favourite: !favourite }) }, favourite ? '★' : '☆'),
    // Setting it back to what the watching says clears the hand-set mark, as in Rolla's outline.
    ring: h('button', { class: `ring${viewed ? ' viewed' : ''}`, style: `--share:${Math.round(share * 100)}`, 'aria-label': viewed ? 'Viewed: mark as not viewed' : 'Mark as viewed', 'aria-pressed': String(viewed), onclick: act({ viewed: !viewed === share >= VIEWED_SHARE ? null : !viewed }) },
      statusMark(playing ? 'now' : viewed ? 'done' : 'later')),
  }
}

interface OutlineOptions {
  groups: PathGroup[]
  /** Over the picture, sideways: without stars and pictures. */
  compact?: boolean
  current(): PathPart
  /** What plays after the current part, or null. */
  next(): PathPart | null
  /** How long is left of the current part. */
  left(): string
  idea(part: PathPart): string
  results(): ReadonlyMap<string, PartResult>
  onPick(part: PathPart): void
  /** A part was marked as viewed, or not. */
  onMark(): void
}
/**
 * The chapters under the player, in their volumes when there are several: the one playing starts
 * open. A line runs through them: what is done, what plays, and what comes next, which stands out.
 * Tapping a chapter plays from there. The list keeps the chapter playing in view, unless the person
 * has scrolled away from it.
 */
function outlineList(detail: PhoneInstructionalDetail, options: OutlineOptions): { element: HTMLElement; redraw(): void; markCurrent(): void; reveal(behavior?: ScrollBehavior): void } {
  const { groups, compact } = options
  const element = h('div', { class: `outline${compact ? ' compact' : ''}` })
  const rows = new Map<string, HTMLElement>()
  const chaptered = groups.some(group => group.unit === 'chapter')
  // Volumes open and close; the headings of sections only say what follows.
  const folds = (group: PathGroup) => chaptered && groups.length > 1 && group.parts[0].chapter
  const open = new Set([options.current().videoId])
  const parts = groups.flatMap(group => group.parts)
  const marked = () => { draw(); options.onMark() }
  let playingTime: HTMLElement | null = null
  const row = (part: PathPart, first: boolean, last: boolean): HTMLElement => {
    const key = partKey(part)
    const playing = key === partKey(options.current()), next = options.next(), follows = next !== null && key === partKey(next)
    const viewed = isViewed(detail, part)
    const before = parts[parts.indexOf(part) - 1], after = parts[parts.indexOf(part) + 1]
    const missed = !playing && !follows && options.results().get(key)?.result === 'missed'
    const { ring, star } = markButtons(detail, part, playing, marked)
    const time = h('span', { class: 'time' }, playing ? options.left() : missed ? 'Watch again' : lengthLabel(partLength(part)))
    if (playing) playingTime = time
    const showNext = follows && !compact
    const idea = (compact && (playing || follows)) ? options.idea(part) : ''
    const classes = [
      playing ? 'active' : follows ? 'next' : viewed ? 'done' : 'later', missed && 'missed',
      // The line, lime where both ends of it are done.
      !first && 'above', !last && 'below',
      before && isViewed(detail, before) && (viewed || playing) && 'lit-above', after && viewed && (isViewed(detail, after) || partKey(after) === partKey(options.current())) && 'lit-below',
    ].filter(Boolean).join(' ')
    const item = h('li', { class: classes }, ring,
      h('button', { class: 'chapter', 'aria-current': playing ? 'true' : undefined, onclick: () => options.onPick(part) },
        showNext ? nextUp(part, options.idea(part)).element : h('span', { class: 'chapter-title' }, part.title, idea && h('span', { class: 'idea' }, idea)),
        !showNext && time),
      !compact && !showNext && star)
    rows.set(key, item)
    return item
  }
  const list = (group: PathGroup, id?: string) => h('ol', { class: 'chapters', 'data-volume': id }, ...group.parts.map((part, at) => row(part, at === 0, at === group.parts.length - 1)))
  const draw = () => {
    rows.clear()
    playingTime = null
    drawn = position()
    element.replaceChildren(...groups.map(group => {
      if (!folds(group)) return h('section', {}, group.title !== null && !chaptered && h('h2', { class: 'section-name' }, group.title), list(group))
      const id = group.parts[0].videoId
      const shown = open.has(id)
      return h('section', { class: `volume${id === options.current().videoId ? ' playing' : ''}` },
        h('button', { class: 'volume-head', 'aria-expanded': String(shown), onclick: () => void toggle(id) },
          h('span', { class: 'title' }, group.title),
          h('span', { class: 'meta' }, formatDuration(videoOf(detail, group.parts[0]).durationMs)),
          h('span', { class: `chevron${shown ? ' open' : ''}`, 'aria-hidden': 'true' }, '›')),
        shown && list(group, id))
    }))
  }
  const listOf = (id: string) => [...element.querySelectorAll<HTMLElement>('[data-volume]')].find(item => item.dataset.volume === id)
  const toggle = async (id: string) => {
    const shown = listOf(id)
    if (shown) {
      shown.parentElement?.querySelector('.chevron')?.classList.remove('open')
      await slide(shown, false)
      open.delete(id)
      draw()
    } else {
      open.add(id)
      draw()
      const opened = listOf(id)
      if (opened) void slide(opened, true)
    }
  }
  const rowNow = () => rows.get(partKey(options.current()))
  // Just under the player, with the chapter before it still in sight (scroll-margin in app.css).
  const reveal = (behavior: ScrollBehavior = 'auto') => rowNow()?.scrollIntoView({ block: 'start', behavior })
  const position = () => { const next = options.next(); return `${partKey(options.current())} ${next ? partKey(next) : ''}` }
  let drawn = ''
  const redraw = () => {
    const moved = position() !== drawn
    const before = drawn ? [...rows.values()].find(item => item.classList.contains('active'))?.getBoundingClientRect() : undefined
    const top = (document.querySelector('.path-bar') ?? document.querySelector('.player'))?.getBoundingClientRect().bottom ?? 0
    // The next volume opens as its first chapter comes up.
    const next = options.next()
    if (moved && next) open.add(next.videoId)
    if (moved) open.add(options.current().videoId)
    draw()
    if (moved && before && (compact || (before.bottom > top && before.top < innerHeight))) reveal('smooth')
  }
  const markCurrent = () => {
    if (position() !== drawn) redraw()
    else if (playingTime && playingTime.textContent !== options.left()) playingTime.textContent = options.left()
  }
  return { element, redraw, markCurrent, reveal }
}

// ---------- Screens ----------

/** The three pages in the bar at the bottom. */
type Tab = 'home' | 'library' | 'favourites'
/** Instructionals picked out of the library: by a label or technique area, those without either, or by when they were added or watched. */
type ListRef = { kind: 'label' | 'area'; id: string } | { kind: 'without'; id: Grouping } | { kind: 'added' | 'watched'; id: '' }
/** videoId null: where the instructional was left off, or its first unwatched video. held: the computer went away during the video, which goes on from startMs, or waits there if it was paused. */
type Screen = { name: Tab } | { name: 'settings' } | { name: 'about' } | { name: 'email' } | { name: 'email-code'; email: string } | { name: 'code' } | { name: 'list'; list: ListRef } | { name: 'player'; instructionalId: string; videoId: string | null; startMs: number | null; held?: 'playing' | 'paused' }
let screen: Screen = { name: 'home' }
let library: PhoneInstructional[] | null = null
let player: StreamPlayer | null = null

const isTab = (value: Screen): value is { name: Tab } => value.name === 'home' || value.name === 'library' || value.name === 'favourites'
/** A screen from the browser's history, which an older version of this page may have written. */
function screenFrom(state: unknown): Screen {
  const saved = state as Screen | { name: 'instructional'; id: string } | null
  if (saved?.name === 'instructional') return { name: 'player', instructionalId: saved.id, videoId: null, startMs: null }
  return saved?.name ? saved : { name: 'home' }
}

// Pages are drawn again when they are come back to, so where each was scrolled to is kept here.
history.scrollRestoration = 'manual'
const scrolls = new Map<string, number>()
const scrollKey = (value: Screen) => (value.name === 'list' ? `list:${value.list.kind}:${value.list.id}` : value.name)

function go(next: Screen, replace = false): void {
  scrolls.set(scrollKey(screen), scrollY)
  enterAs(next.name === 'player' && screen.name === 'player' ? 'none' : isTab(next) ? 'fade' : 'forward')
  if (replace) history.replaceState(next, '')
  else history.pushState(next, '')
  render(next)
  scrollTo(0, isTab(next) ? scrolls.get(scrollKey(next)) ?? 0 : 0)
}
/** Back by a button in the page. The iPhone's swipe back moves the page by itself. */
let backPressed = false
function goBack(): void { backPressed = true; history.back() }
window.addEventListener('popstate', event => {
  scrolls.set(scrollKey(screen), scrollY)
  enterAs(backPressed || platform.kind === 'android' ? 'back' : 'none')
  backPressed = false
  const next = screenFrom(event.state)
  render(next)
  scrollTo(0, next.name === 'player' ? 0 : scrolls.get(scrollKey(next)) ?? 0)
})
/** Opens an instructional: its video at the top, where it was left off, with its chapters below. */
const openInstructional = (id: string) => go({ name: 'player', instructionalId: id, videoId: null, startMs: null })

/** How the open library's connection is doing, in words (status.ts). */
function status(): Status {
  const library = openLibrary()
  return library ? statusOf(library, connectionState(), platform.kind) : { word: '', problem: null }
}

/** One or two words at the top of a page. well: also when all is well, as on the library's pages. */
function signalWord(well: boolean): HTMLElement {
  const word = h('span', { class: 'signal', role: 'status' })
  const draw = () => {
    const good = connected()
    word.textContent = good && !well && !inDemo() ? '' : status().word
    word.classList.toggle('good', good)
  }
  stageListeners.add(draw)
  draw()
  return word
}

function header(title: string, back: () => void, action?: HTMLElement): HTMLElement {
  return h('header', { class: 'bar' },
    h('button', { class: 'back', onclick: back, 'aria-label': 'Back' }, icon('back')),
    h('h1', {}, title),
    screen.name !== 'settings' && screen.name !== 'about' && signalWord(false),
    action,
  )
}

/** On the library's own pages: which library it is, and the way to the others. word: how the connection is doing. */
function libraryHeader(word = true): HTMLElement {
  const name = h('span', {})
  const button = h('button', { class: 'library-name', 'aria-haspopup': 'dialog', onclick: openLibraries }, h('h1', {}, name), icon('down'))
  const draw = () => {
    const library = openLibrary()
    name.textContent = library ? libraryName(library, libraries()) : 'Rolla'
    button.setAttribute('aria-label', `${name.textContent}, choose another library`)
  }
  libraryListeners.add(draw)
  draw()
  return h('header', { class: 'bar' },
    button,
    word && signalWord(true),
    h('button', { class: 'gear', 'aria-label': 'Settings', onclick: () => go({ name: 'settings' }) }, icon('settings')),
  )
}

/** What the person can do about a connection that failed. The rest mends itself once the computer is back. */
function failedActions(): HTMLElement[] {
  const { stage, server } = connectionState()
  return stage === 'failed' ? [h('button', { class: 'text-button', onclick: tryAgain }, 'Try again'), relayOffer(server)] : []
}

/** For networks that allow no direct connection: whether a relay would be wanted, or where to read about one once there is. */
function relayOffer(server: string | null): HTMLElement {
  const box = h('span', { class: 'relay' })
  const draw = () => fill(box, ...(wantsRelay()
    ? ["We'll tell you here."]
    : [h('button', { class: 'text-button', onclick: () => { if (askForRelay()) draw(); else toast("Couldn't send that. Try again in a moment.") } }, 'Tell me when this network works')]))
  draw()
  if (server) void serverStatus(server).then(status => { if (status?.relay) fill(box, link('Rolla can now connect on this network', status.relay)) })
  return box
}

/**
 * The open library's computer is out of reach, and Rolla is about nothing else until it is back. Once it is
 * so, it stays so through the tries in between, or the library would come and go with them.
 */
let outOfReach = false
function isOutOfReach(): boolean {
  if (connected() || !openLibrary()) outOfReach = false
  else if (status().problem) outOfReach = true
  return outOfReach
}

/** Turns alerts on or off, or says what is in the way. */
async function switchAlerts(on: boolean): Promise<void> {
  if (!on) { turnAlertsOff(); return }
  if (!(await turnAlertsOn())) toast('Allow notifications for Rolla in your phone’s settings.')
}
/** Whether this phone alerts the person once the computer is back, and the way to have it do so. */
function alertOffer(): HTMLElement | null {
  const state = alertsState(openLibrary())
  if (state === null) return null
  if (state === 'on') return h('p', { class: 'alert-on' }, icon('bell'), 'You’ll get an alert when it is back.')
  return h('button', { class: 'wide-quiet', onclick: () => { if (state === 'blocked') openAlertSettings(); else void switchAlerts(true) } }, icon('bell'), state === 'blocked' ? 'Allow alerts in Settings' : 'Alert me when it is back')
}

/** A video without a computer has run out once it has stood still for this long. */
const RAN_OUT_MS = 1000

/** All there is while the computer is out of reach: what is wrong, and what to do about it. */
function outOfReachScreen(): HTMLElement {
  const { stage, noInternet } = connectionState()
  const held = screen.name === 'player' && screen.held && screen.startMs !== null && screen.startMs >= 1000 ? clock(screen.startMs / 1000) : null
  const problem = held === null ? status().problem : lostOf(openLibrary()!, connectionState(), platform.kind, held)
  const away = stage === 'host-offline' && !noInternet
  const notes = [
    away && held === null && 'Your library opens here by itself once it is back.',
    preventionOf(openLibrary()!, connectionState()),
  ].filter(Boolean).join(' ')
  return h('main', { class: 'status out', role: 'status' },
    problem ? h('span', { class: 'entry-icon' }, icon(problem.icon)) : spinner(),
    h('h2', {}, problem?.title ?? `Connecting to ${computer()}…`),
    problem && h('p', {}, problem.detail),
    ...failedActions(),
    away && alertOffer(),
    notes && h('p', { class: 'small' }, notes))
}

/** For a page that needs the computer while the phone is connecting to it. */
const connectingScreen = (): HTMLElement => h('main', { class: 'status' }, spinner(), h('h2', {}, `Connecting to ${computer()}…`))

/** In place of a page, until the phone is connected: that it is on its way, or that the computer is out of reach. */
function renderUnconnected(next: Screen): void {
  const back = next.name === 'player' || next.name === 'list'
  let wasOut: boolean | null = null
  let shown = ''
  const draw = () => {
    const out = isOutOfReach()
    // Drawn again only when it says something else: the connection is measured every few seconds.
    const says = JSON.stringify([out, status().problem, alertsState(openLibrary())])
    if (says === shown) return
    shown = says
    const page = out ? outOfReachScreen() : connectingScreen()
    if (out === wasOut) { app.querySelector('.status')?.replaceWith(page); return }
    wasOut = out
    // Not the player's look, which hides the bar when the phone is sideways.
    if (out) { document.body.dataset.screen = 'out'; show(libraryHeader(false), page) }
    else show(back ? header(entryOf(next.name === 'player' ? next.instructionalId : '')?.title ?? '', goBack) : libraryHeader(), page, ...(back ? [] : [tabBar()]))
  }
  draw()
  stageListeners.add(() => {
    if (!connected()) { draw(); return }
    if (wasOut) toast(`Connected to ${computer()}.`)
    // Back in touch: carry on where the player was, not where it was opened.
    render(screen.name === 'player' && !screen.held ? { ...screen, startMs: null } : screen)
  })
  libraryListeners.add(() => { if (!connected()) draw() })
}

/** Over a video that plays on with what has arrived: that the computer is gone. */
function statusStrip(): HTMLElement {
  const strip = h('div', { class: 'strip', role: 'status' })
  const draw = () => {
    const { problem } = status()
    strip.hidden = !problem
    if (problem) fill(strip, h('strong', {}, icon(problem.icon), problem.title), h('span', {}, 'This plays on with what has already arrived.'))
  }
  stageListeners.add(draw)
  draw()
  return strip
}

function render(next: Screen): void {
  stopCode()
  player?.stop()
  player = null
  // From one video to the next, full screen stays.
  if (next.name !== 'player' || !connected()) leaveFullScreen()
  screen = next
  // The player fills the screen when the phone is turned sideways (app.css).
  document.body.dataset.screen = next.name
  stageListeners.clear()
  changeListeners.clear()
  noteWatched = () => undefined
  libraryListeners.clear()
  coversMissing.clear()
  // Signed in by now, or an app without accounts.
  if ((next.name === 'email' || next.name === 'email-code') && (account() || !signInServer())) { history.replaceState({ name: 'home' }, ''); render({ name: 'home' }); return }
  if (next.name === 'email' || next.name === 'email-code') { renderSignIn(next); return }
  if (next.name === 'code') { const given = pendingCode; pendingCode = null; codeScreen(platform, codeActions(), given); return }
  if (next.name === 'about') { renderAbout(); return }
  if (next.name === 'settings' && (openLibrary() || account())) { renderSettings(); return }
  if (!openLibrary()) { renderEntry(); return }
  // A list is shown from the phone's copy for the moment that connecting takes; a video needs the computer.
  if (isOutOfReach() || (!connected() && (next.name === 'player' || !library))) { renderUnconnected(next); return }
  if (next.name === 'player') {
    // What is buffered plays on while the computer is away (StreamPlayer.reconnect); then the player gives way (hold).
    void renderPlayer(next).catch((error: unknown) => {
      console.error(error)
      if (screen !== next) return
      leaveFullScreen()
      show(header('Rolla', goBack), h('main', { class: 'page' }, problem("Couldn't play this video.", () => render(next))))
    })
  } else {
    stageListeners.add(() => { if (screen === next && isOutOfReach()) render(next) })
    if (next.name === 'list') renderList(next.list)
    else ({ home: renderHome, library: renderLibrary, favourites: renderFavourites })[next.name as Tab]()
    askToCount()
    askToAlert()
    libraryListeners.add(askToAlert)
  }
}

/** Asks once, on the first page of a library, whether connections may be counted. It stays until it is answered. */
function askToCount(): void {
  if (inDemo() || answered('count') !== null || document.querySelector('.consent')) return
  consentSheet('Help more phones connect?', `${COUNT_NOTE} You can change this in Settings.`, "Don't share", 'Share', yes => allow('count', yes))
}
/** Asks once whether the person wants alerts, when their computer is there and nothing else is being asked. */
function askToAlert(): void {
  if (!connected() || answered('count') === null || answered('alerts') !== null || alertsState(openLibrary()) !== 'off' || document.querySelector('.consent')) return
  consentSheet('Know when your computer is out of reach?', ALERTS_NOTE, 'No alerts', 'Turn on', yes => { if (yes) void switchAlerts(true); else allow('alerts', false) })
}
/** A question about sending something, whose answers look the same. */
function consentSheet(title: string, note: string, no: string, yes: string, answer: (yes: boolean) => void): void {
  const done = (value: boolean) => { answer(value); leave(sheet) }
  const sheet = h('div', { class: 'guide-backdrop consent' },
    h('div', { class: 'sheet guide', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('span', {}, title)),
      h('p', { class: 'consent-text' }, note),
      h('div', { class: 'consent-actions' },
        h('button', { class: 'quiet', onclick: () => done(false) }, no),
        h('button', { class: 'quiet', onclick: () => done(true) }, yes))))
  // Over the page, not in it: the page is drawn again when the computer answers.
  document.body.append(sheet)
}

// ---------- Before there is a library ----------

/** A scanned code, or one from a link, on its way to the code screen. */
let pendingCode: Code | null = null
function useCode(code: Code | null): void { if (!code) return; pendingCode = code; go({ name: 'code' }, screen.name === 'code') }
const back = () => { if (history.length > 1) goBack(); else startAtHome() }

function codeActions(): CodeActions {
  return { onLibrary: added, onDemo: openDemo, onBack: back }
}

/** The first screen, or, signed in, waiting for the computer to let the phone in. */
function renderEntry(): void {
  const who = account()
  if (!who) { firstScreen(signInServer(), { onCodeSent: codeSent, onScan: () => void scanCode(platform).then(useCode), onType: () => go({ name: 'code' }) }); return }
  let shown = ''
  const draw = () => {
    const room = accountComputers()
    const text = JSON.stringify([room, navigator.onLine])
    if (text === shown) return
    shown = text
    waitingScreen(who, room, { onType: () => go({ name: 'code' }), onSignOut: () => void signOut(), onDelete: confirmDeleteAccount, onTryAgain: askAccountAgain })
  }
  libraryListeners.add(draw)
  draw()
}
const codeSent = (email: string) => go({ name: 'email-code', email })
function renderSignIn(next: Extract<Screen, { name: 'email' | 'email-code' }>): void {
  const server = signInServer()!
  if (next.name === 'email-code') emailCodeScreen(server, next.email, { onSignedIn: signedIn, onBack: back })
  else firstScreen(server, { onCodeSent: codeSent, onBack: back })
}

// ---------- The libraries ----------

/** What the screen on show wants to hear of the libraries and their computers; cleared with each new screen. */
const libraryListeners = new Set<() => void>()

/** Another library is open now, or none: everything shown of the one before goes. */
function opened(): void {
  const id = openLibrary()?.id ?? null
  outOfReach = false
  disconnect()
  forgetShown()
  stageListeners.clear()
  libraryListeners.clear()
  connectToOpen()
  void readCopy().then(() => { if (id === (openLibrary()?.id ?? null)) startAtHome() })
}
function connectToOpen(): void {
  const library = openLibrary()
  if (library?.kind === 'demo') { useLocal(platform.demo); return }
  if (library?.pairing) connectTo(library.pairing, {
    computer, platform: library.platform, shares: library.shares,
    own: (ask, tell) => ownProgress(ask, { library: library.id, storage: localStorage, changed: tell }),
  })
}
/** Progress is now shared with the computer, or no longer: what is on show, also a video that is playing, goes on with the other. */
function progressSwitched(): void {
  details.clear()
  answersOf.clear()
  for (const what of ['library', 'labels', 'preferences', 'favourites', 'marks', 'watch', 'quiz'] as const) changed({ event: 'changed', what })
}
/** The phone's copy of the open library, to show at once. */
async function readCopy(): Promise<void> {
  ;[library, catalogue, starredChapters] = await Promise.all([kept<PhoneInstructional[]>('library'), kept<PhoneCatalogue>('catalogue'), kept<PhoneFavouriteChapter[]>('starred')])
}

function startAtHome(): void {
  scrolls.clear()
  history.replaceState({ name: 'home' }, '')
  render({ name: 'home' })
}

/** Drops what is shown of a library. The phone's copy of it stays (cache.ts). */
function forgetShown(): void {
  library = null
  catalogue = null
  starredChapters = null
  catalogueStale = true
  search = ''
  listChoices.clear()
  preferences = DEFAULT_PREFERENCES
  details.clear()
  unsent = []
  coverCache.clear()
  for (const url of coverUrls.values()) URL.revokeObjectURL(url)
  coverUrls.clear()
  answersOf.clear()
}

function stateOf(library: SavedLibrary): ReturnType<typeof libraryState> {
  if (library.kind === 'demo') return { tone: 'on', text: 'In this app' }
  return libraryState(computerOf(library))
}
/** A dot, a moon or a ring, and what it means. */
function stateLine(library: SavedLibrary, before = ''): HTMLElement {
  const { tone, text } = stateOf(library)
  return h('span', { class: `state ${tone}` }, tone === 'asleep' ? icon('moon') : h('i', { 'aria-hidden': 'true' }), before && h('span', { class: 'state-of' }, before), h('span', {}, before ? `· ${text}` : text))
}
/** What a list of the libraries says. It is drawn again only when that changes, or a tap under way would be lost. */
const librariesSay = (): string => JSON.stringify([openLibrary()?.id, libraries().map(library => [libraryName(library, libraries()), library.computer, stateOf(library)])])

/** Asks about the computers now and then while they are on show, until the element is gone. */
function keepChecking(element: HTMLElement): void {
  void checkComputers()
  const timer = setInterval(() => { if (element.isConnected) void checkComputers(); else clearInterval(timer) }, 15_000)
}

/** Every library, to switch between. */
function openLibraries(): void {
  const close = () => { libraryListeners.delete(draw); stageListeners.delete(draw); leave(backdrop) }
  const list = h('ul', { class: 'library-list' })
  let shown = ''
  const draw = () => {
    const now = librariesSay()
    if (now === shown) return
    shown = now
    list.replaceChildren(...libraries().map(library => {
      const on = library.id === openLibrary()?.id
      return h('li', {}, h('button', { 'aria-current': on ? 'true' : undefined, onclick: () => { close(); choose(library.id) } },
        h('span', { class: 'library-text' }, h('strong', {}, libraryName(library, libraries())), stateLine(library)),
        on && icon('check')))
    }))
  }
  const closing = h('button', { class: 'icon-button', 'aria-label': 'Close', onclick: close }, icon('close'))
  const backdrop = h('div', { class: 'guide-backdrop', onclick: (event: Event) => { if (event.target === backdrop) close() } },
    h('div', { class: 'sheet libraries', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Libraries', onkeydown: (event: KeyboardEvent) => { if (event.key === 'Escape') close() } },
      h('div', { class: 'sheet-head' }, h('h2', {}, 'Libraries'), closing),
      list,
      h('button', { class: 'add-library', onclick: () => { close(); go({ name: 'code' }) } }, icon('plus'), 'Connect to another computer')))
  libraryListeners.add(draw)
  stageListeners.add(draw)
  draw()
  app.append(backdrop)
  closing.focus({ preventScroll: true })
  keepChecking(backdrop)
}

/** Asks before something that can't be undone. run may take a moment; what goes wrong is said. */
function confirmDanger(title: string, detail: string, action: string, run: () => Promise<void>): void {
  const close = () => leave(backdrop)
  const no = h('button', { class: 'wide-quiet', onclick: close }, 'Cancel')
  const yes = h('button', { class: 'wide-danger', onclick: () => {
    no.disabled = yes.disabled = true
    yes.replaceChildren(spinner())
    void run().then(close, (error: Error) => { close(); toast(error.message) })
  } }, action)
  const backdrop = h('div', { class: 'guide-backdrop centred', onclick: (event: Event) => { if (event.target === backdrop && !no.disabled) close() } },
    h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title, onkeydown: (event: KeyboardEvent) => { if (event.key === 'Escape' && !no.disabled) close() } },
      h('h2', {}, title),
      h('p', {}, detail),
      h('div', { class: 'dialog-actions' }, no, yes)))
  // Over the page, not in it: the page may be drawn again meanwhile.
  document.body.append(backdrop)
  no.focus({ preventScroll: true })
}

const confirmDeleteAccount = () => confirmDanger('Delete your Rolla account?', 'Your handle, your email and the credit you have left are gone for good, and your phones disconnect. Your instructionals stay on your computer.', 'Delete account', deleteAccount)

const COUNT_NOTE = 'Shares whether connecting worked, on Wi-Fi or mobile data, and the kind of phone and computer. No names, addresses or videos.'
const ALERTS_NOTE = 'Get an alert when Rolla closes or your computer goes to sleep, in time to fix it, and when it is back. For this, Rolla’s server keeps the address of this phone for notifications.'
const QUIZ_NOTE = 'To write the questions, your computer sends the transcript and chapter titles of videos you play here to OpenAI.'
const VIDEOS_NOTE = 'Rolla doesn’t supply, host or sell videos. You are responsible for having the right to use any video you add. Rolla is not intended for use with infringing copies.'

/** Leaves a library, after asking. Null: it can't be left, only signed out of. */
function leaveRow(library: SavedLibrary): { text: string; ask(): void } | null {
  const name = libraryName(library, libraries())
  const run = () => leaveLibrary(library.id)
  if (library.kind === 'demo') return { text: 'Leave', ask: () => void run() }
  // A computer of the account's comes back by itself as long as it is there.
  if (library.byAccount && computerOf(library)?.online !== false) return null
  if (!library.shares) return { text: 'Disconnect', ask: () => confirmDanger(`Disconnect from ${name}?`, 'To connect again, you need a new code. Your progress in its library is removed from this phone.', 'Disconnect', run) }
  return { text: 'Remove', ask: () => confirmDanger(`Remove ${library.computer ?? 'your library'} from this phone?`, 'Your instructionals and progress stay on the computer. You can add it again at any time.', 'Remove', run) }
}

function renderSettings(): void {
  const page = h('main', { class: 'page settings' })
  const heading = (text: string) => h('h2', {}, text)
  const row = (text: string, name: 'onward' | 'plus', onclick: () => void) => h('button', { class: 'settings-row', onclick }, h('span', {}, text), icon(name))
  const toggle = (text: string, what: 'count' | 'quiz', ask: () => void) => {
    const value = h('span', { class: 'settings-value' })
    const button = h('button', { class: 'settings-row', role: 'switch', onclick: () => { if (allowed(what)) { allow(what, false); say() } else ask() } }, h('span', {}, text), value)
    const say = () => { value.textContent = allowed(what) ? 'On' : 'Off'; button.setAttribute('aria-checked', String(allowed(what))) }
    say()
    return { button, answer: (yes: boolean) => { allow(what, yes); say() } }
  }
  // Turned on here, each says what is sent first, as when it is first asked for.
  const quizzes = toggle('Quizzes', 'quiz', () => consentSheet('Quizzes while you watch?', QUIZ_NOTE, 'No quizzes', 'Allow quizzes', quizzes.answer))
  const alertsValue = h('span', { class: 'settings-value' })
  const alertsRow = h('button', { class: 'settings-row', role: 'switch', onclick: () => { const state = alertsState(); if (state === 'blocked') openAlertSettings(); else if (state === 'on') void switchAlerts(false); else consentSheet('Know when your computer is out of reach?', ALERTS_NOTE, 'No alerts', 'Turn on', yes => void switchAlerts(yes)) } }, h('span', {}, 'Alerts about your computer'), alertsValue)
  const count = toggle('Share how connecting went', 'count', () => consentSheet('Help more phones connect?', COUNT_NOTE, "Don't share", 'Share', count.answer))
  const accountBox = (): HTMLElement | null => {
    const who = account()
    if (who) return h('section', { class: 'account-box' }, icon('person'),
      h('span', { class: 'library-text' }, h('strong', {}, who.handle ? `@${who.handle}` : who.email), who.handle !== null && h('span', {}, who.email)),
      h('button', { class: 'text-button', onclick: (event: Event) => { (event.currentTarget as HTMLButtonElement).replaceChildren(spinner()); void signOut() } }, 'Sign out'))
    return signInServer() && h('section', { class: 'account-box' }, icon('person'),
      h('span', { class: 'library-text' }, h('strong', {}, libraries().some(isOwn) ? 'Your Rolla account' : 'Open your own library'), h('span', {}, 'With the email you have in Rolla')),
      h('button', { class: 'text-button', onclick: () => go({ name: 'email' }) }, 'Sign in'))
  }
  let shown = ''
  const draw = () => {
    const alerts = alertsState()
    const now = JSON.stringify([account(), librariesSay(), alerts])
    if (now === shown) return
    shown = now
    const own = libraries().some(isOwn)
    alertsValue.textContent = alerts === 'on' ? 'On' : alerts === 'blocked' ? 'Blocked' : 'Off'
    alertsRow.setAttribute('aria-checked', String(alerts === 'on'))
    fill(page,
      accountBox(),
      h('section', {},
        heading('Libraries'),
        // Signed in, and no computer has let the phone in yet.
        account() && !own && h('div', { class: 'settings-library' }, h('span', { class: 'library-text' }, h('strong', {}, 'Your library'), h('span', { class: 'state off' }, h('i'), 'Sign in to Rolla on your computer'))),
        ...libraries().map(library => {
          const leaving = leaveRow(library)
          const name = libraryName(library, libraries())
          const computerBefore = isOwn(library) && library.computer && name !== library.computer ? library.computer : ''
          return h('div', { class: 'settings-library' },
            h('span', { class: 'library-text' }, h('strong', {}, name), stateLine(library, computerBefore)),
            leaving && h('button', { class: 'text-button', 'aria-label': `${leaving.text} ${name}`, onclick: leaving.ask }, leaving.text))
        }),
        row('Connect to another computer', 'plus', () => go({ name: 'code' }))),
      h('section', {},
        heading('Watching'),
        alerts !== null && alertsRow,
        libraries().some(library => library.kind === 'computer' && library.shares) && quizzes.button,
        count.button),
      h('section', {},
        heading('About'),
        row('Help and privacy', 'onward', () => go({ name: 'about' })),
        account() && h('button', { class: 'settings-row danger', onclick: confirmDeleteAccount }, 'Delete account')),
    )
  }
  libraryListeners.add(draw)
  stageListeners.add(draw)
  show(header('Settings', back), page)
  draw()
  keepChecking(page)
}

function renderAbout(): void {
  const row = (text: string, href: string) => h('a', { class: 'settings-row', href, target: '_blank', rel: 'noreferrer' }, h('span', {}, text), icon('onward'))
  show(header('Help and privacy', back), h('main', { class: 'page settings' },
    h('section', {},
      row('Help', WEBSITE_URL),
      row('Privacy', `${REPOSITORY_URL}/blob/main/docs/PRIVACY.md`),
      row('Disclaimer', `${REPOSITORY_URL}/blob/main/DISCLAIMER.md`),
      row('Open source', REPOSITORY_URL)),
    h('section', {},
      h('p', { class: 'meta' }, VIDEOS_NOTE),
      h('p', { class: 'meta' }, `Rolla ${platform.version}`)),
  ))
}

// ---------- The library's structure ----------
//
// The same as the Instructionals page on the computer: instructors, technique areas with their
// techniques, academies and people's own labels. A Rolla from before it was sent answers with an
// error, and the page then lists the library without it.

type Grouping = 'instructor' | 'area' | 'academy' | 'own'
const GROUPINGS: Array<{ id: Grouping; name: string; without: string }> = [
  { id: 'instructor', name: 'Instructors', without: 'No instructor' },
  { id: 'area', name: 'Techniques', without: 'No techniques' },
  { id: 'academy', name: 'Academies', without: 'No academy' },
  { id: 'own', name: 'Your labels', without: 'No labels of yours' },
]

let catalogue: PhoneCatalogue | null = null
/** The computer changed it, or may have while the phone was away. */
let catalogueStale = true
let catalogueUnsupported = false
let starredChapters: PhoneFavouriteChapter[] | null = null
/** Why the page on show lacks one of these, and how to ask for it again. */
let catalogueProblem = ''
let starredProblem = ''
let askAgain: () => void = () => undefined

/** An instructional with its clean title, its instructor and its labels. */
interface Entry extends LibraryEntry { item: PhoneInstructional; instructor: string | null }
let entryCache: { library: PhoneInstructional[] | null; catalogue: PhoneCatalogue | null; entries: Entry[]; byId: Map<string, Entry> } | null = null
function entries(): Entry[] { return readEntries().entries }
function entryOf(id: string): Entry | undefined { return readEntries().byId.get(id) }
function readEntries(): NonNullable<typeof entryCache> {
  if (entryCache && entryCache.library === library && entryCache.catalogue === catalogue) return entryCache
  const applied = new Map((catalogue?.applied ?? []).map(({ instructionalId, labels }) => [instructionalId, labels]))
  const list = (library ?? []).map((item): Entry => {
    const labels = (applied.get(item.id) ?? []).flatMap(([index, score]) => {
      const label = catalogue!.labels[index]
      return label ? [{ ...label, score }] : []
    })
    const shown = displayTitle(item.title)
    const instructor = shown.instructor ?? (labels.filter(label => label.kind === 'instructor').map(label => label.name).join(' & ') || null)
    return { id: item.id, title: shown.title, instructor, createdAt: new Date(item.addedAt ?? 0).toISOString(), runtimeMs: item.durationMs, labels, item }
  })
  entryCache = { library, catalogue, entries: list, byId: new Map(list.map(entry => [entry.id, entry])) }
  return entryCache
}
const pick = (ids: readonly string[]): Entry[] => ids.flatMap(id => entryOf(id) ?? [])
const hasLabel = (entry: Entry, id: string) => entry.labels.some(label => label.id === id)
const inArea = (entry: Entry, area: string) => entry.labels.some(label => label.kind === 'technique' && label.category === area)

/** The groups of one kind, with what is in each. What has none of them comes last. */
function groupsOf(grouping: Grouping): Array<{ list: ListRef; name: string; note: string; entries: Entry[] }> {
  const all = sortEntries(entries(), 'title')
  const groups = grouping === 'area'
    ? buildShelves(all, 'area', catalogue?.areas ?? [], true).filter(shelf => shelf.id !== 'other').map(shelf => ({
      list: { kind: 'area', id: shelf.id } as ListRef, name: shelf.name, entries: pick(shelf.items),
      note: techniquesIn(pick(shelf.items), shelf.id).filter(technique => technique.name !== shelf.name).slice(0, 4).map(technique => technique.name).join(', '),
    }))
    : labelGroups(all, grouping).map(group => ({ list: { kind: 'label', id: group.id } as ListRef, name: group.name, note: '', entries: pick(group.items) }))
  const taken = new Set(groups.flatMap(group => group.entries))
  const rest = all.filter(entry => !taken.has(entry))
  if (groups.length && rest.length && grouping !== 'own') groups.push({ list: { kind: 'without', id: grouping }, name: GROUPINGS.find(item => item.id === grouping)!.without, note: '', entries: rest })
  return groups
}
interface Choice { id: string; name: string; count: number }
function countChoices(list: readonly Entry[], choicesOf: (entry: Entry) => Array<{ id: string; name: string }>): Choice[] {
  const counts = new Map<string, Choice>()
  for (const entry of list) for (const { id, name } of choicesOf(entry)) counts.set(id, { id, name, count: (counts.get(id)?.count ?? 0) + 1 })
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}
const techniquesIn = (list: readonly Entry[], area: string) => countChoices(list, entry => entry.labels.filter(label => label.kind === 'technique' && label.category === area))
const areasIn = (list: readonly Entry[]) => countChoices(list, entry => (catalogue?.areas ?? []).filter(area => inArea(entry, area.id)))
const instructorsIn = (list: readonly Entry[]) => countChoices(list, entry => entry.labels.filter(label => label.kind === 'instructor'))

// ---------- Covers and cards ----------

/** A cover, whole: most are posters, and a wide one sits on a blurred copy of itself. */
function coverBox(entry: Entry, ...over: Child[]): HTMLElement {
  const image = h('img', { class: 'cover', alt: '', 'data-id': entry.id })
  const box = h('div', { class: 'cover-box' }, entry.item.hasCover ? image : h('span', { class: 'cover-title' }, entry.title), ...over)
  if (entry.item.hasCover) loadCover(image)
  return box
}

const watchedShare = (item: PhoneInstructional) => (item.durationMs ? Math.min(1, item.watchedMs / item.durationMs) : 0)
/** How much was watched, as a bar along the bottom of what it is about: the same share as on the computer. */
function watchedBar(share: number, of: string): HTMLElement {
  const percent = Math.max(1, Math.round(share * 100))
  return h('span', { class: 'watched', role: 'progressbar', 'aria-label': `Watched ${percent}% of ${of}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(percent) }, h('i', { style: `width:${percent}%` }))
}

function card(entry: Entry, redraw: () => void): HTMLElement {
  const { item } = entry
  const share = watchStatus(item) === 'finished' ? 1 : watchedShare(item)
  const open = () => openInstructional(item.id)
  const star = h('button', {
    class: `card-star${item.favourite ? ' on' : ''}`, 'aria-label': item.favourite ? 'Remove from favourites' : 'Add to favourites', 'aria-pressed': String(item.favourite),
    onclick: (event: Event) => { event.stopPropagation(); const done = setFavourite(item.id, !item.favourite); smoothly(redraw); void done.catch(() => undefined).finally(redraw) },
  }, item.favourite ? '★' : '☆')
  return h('div', { class: 'card', role: 'button', tabindex: '0', onclick: open, onkeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' && event.target === event.currentTarget) open() } },
    coverBox(entry,
      share > 0 && watchedBar(share, entry.title),
      star),
    h('span', { class: 'title' }, entry.title),
    entry.instructor && h('span', { class: 'by' }, entry.instructor),
    h('span', { class: 'meta' }, item.durationMs ? runtimeLabel(item.durationMs) : `${item.videoCount} ${item.videoCount === 1 ? 'video' : 'videos'}`),
  )
}

/** One to carry on with: the chapter it is at (or the instructor, without chapters), and how far into that video. Tapping it plays from there. */
function continueCard(entry: Entry): HTMLElement {
  const { item } = entry
  const at = item.resume ?? null
  const positionMs = at?.positionMs ?? item.place?.positionMs ?? 0
  const share = at?.durationMs ? Math.min(1, positionMs / at.durationMs) : 0
  const where = positionMs === 0 ? 'Up next' : timeLeft(positionMs, at?.durationMs ?? null) ?? `Left at ${clock(positionMs / 1000)}`
  return h('button', { class: 'continue', onclick: () => openInstructional(item.id) },
    coverBox(entry),
    h('span', { class: 'continue-text' },
      h('span', { class: 'title' }, entry.title),
      (at?.chapter ?? entry.instructor) && h('span', { class: 'by' }, at?.chapter ?? entry.instructor),
      h('span', { class: 'continue-foot' },
        at?.durationMs ? h('span', { class: 'bar-track' }, h('span', { style: `width:${Math.round(share * 100)}%` })) : null,
        h('span', { class: 'meta' }, where),
      ),
    ),
  )
}

/** A row of cards to swipe through: covers, big covers, or wide cards. */
function shelf(title: string, cards: HTMLElement[], options: { all?: () => void; allName?: string; size?: 'big' | 'wide' } = {}): HTMLElement | null {
  if (!cards.length) return null
  return h('section', { class: 'shelf' },
    h('div', { class: 'shelf-head' }, h('h2', {}, title), options.all && h('button', { class: 'more', onclick: options.all }, options.allName ?? 'See all')),
    h('div', { class: `shelf-row${options.size ? ` ${options.size}` : ''}`, 'data-shelf': title }, ...cards),
  )
}

/** Draws a page again with every row of cards still scrolled where it was. */
function refill(element: HTMLElement, ...children: Child[]): void {
  const at = new Map(Array.from(element.querySelectorAll<HTMLElement>('[data-shelf]'), row => [row.dataset.shelf, row.scrollLeft]))
  fill(element, ...children)
  for (const row of element.querySelectorAll<HTMLElement>('[data-shelf]')) row.scrollLeft = at.get(row.dataset.shelf) ?? 0
}

/** One group of the library: a few of its covers, its name and how many it has. */
function groupRow(group: ReturnType<typeof groupsOf>[number]): HTMLElement {
  return h('button', { class: 'group', onclick: () => go({ name: 'list', list: group.list }) },
    h('span', { class: 'group-covers' }, ...group.entries.filter(entry => entry.item.hasCover).slice(0, 3).map(entry => coverBox(entry))),
    h('span', { class: 'group-text' },
      h('span', { class: 'title' }, group.name),
      group.note && h('span', { class: 'by' }, group.note),
      h('span', { class: 'meta' }, `${group.entries.length} ${group.entries.length === 1 ? 'instructional' : 'instructionals'}`),
    ),
    h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
  )
}

/** Each group as a row of its cards to swipe through; those with a single one share a list at the end. */
function groupShelves(groups: ReturnType<typeof groupsOf>, redraw: () => void): Array<HTMLElement | null> {
  const single = groups.filter(group => group.entries.length === 1)
  return [
    ...groups.filter(group => group.entries.length > 1).map(group =>
      shelf(group.name, group.entries.slice(0, 12).map(entry => card(entry, redraw)), { all: () => go({ name: 'list', list: group.list }), allName: 'See all' })),
    single.length > 0 ? h('div', { class: 'groups' }, ...single.map(groupRow)) : null,
  ]
}

// ---------- A list with its filters ----------

const STATUSES: Array<{ id: WatchStatus | 'any'; name: string }> = [
  { id: 'any', name: 'All' }, { id: 'started', name: 'In progress' }, { id: 'new', name: 'Not started' }, { id: 'finished', name: 'Watched' },
]
type ListSort = LibraryAreaSort | 'given'
interface ListChoice { status: WatchStatus | 'any'; sort: ListSort; refine: string | null }
/** What was picked on each list, so it is still picked on the way back from a video. */
const listChoices = new Map<string, ListChoice>()

/** The list's filters and its cards. `given` is the order the entries came in, when that means something. */
function filteredList(key: string, list: Entry[], redraw: () => void, options: { given?: string; refine?: Choice[]; matches?: (entry: Entry, id: string) => boolean } = {}): HTMLElement[] {
  const choice = listChoices.get(key) ?? { status: 'any', sort: options.given ? 'given' : 'title', refine: null }
  listChoices.set(key, choice)
  const change = (patch: Partial<ListChoice>) => { Object.assign(choice, patch); smoothly(redraw) }
  const refine = (options.refine ?? []).filter(item => item.count < list.length || item.id === choice.refine)
  if (choice.refine && !refine.some(item => item.id === choice.refine)) choice.refine = null
  const refined = choice.refine ? list.filter(entry => options.matches!(entry, choice.refine!)) : list
  const shown = refined.filter(entry => choice.status === 'any' || watchStatus(entry.item) === choice.status)
  const sorted = choice.sort === 'given' ? shown : sortEntries(shown, choice.sort)
  const select = (label: string, value: string, items: Array<{ id: string; name: string }>, set: (id: string) => void) =>
    h('select', { class: 'select', 'aria-label': label, onchange: (event: Event) => set((event.target as HTMLSelectElement).value) },
      ...items.map(item => h('option', { value: item.id, selected: item.id === value }, item.name)))
  const canSortByAdded = list.some(entry => entry.item.addedAt)
  const nodes: Array<HTMLElement | false> = [
    refine.length > 1 && h('div', { class: 'chips scroll', 'data-shelf': `${key}:refine` }, ...refine.map(item =>
      h('button', { class: `chip${item.id === choice.refine ? ' on' : ''}`, 'aria-pressed': String(item.id === choice.refine), onclick: () => change({ refine: item.id === choice.refine ? null : item.id }) }, `${item.name} ${item.count}`))),
    h('div', { class: 'list-bar' },
      h('span', { class: 'meta' }, `${sorted.length} ${sorted.length === 1 ? 'instructional' : 'instructionals'}`),
      select('Show', choice.status, STATUSES, id => change({ status: id as ListChoice['status'] })),
      select('Sort by', choice.sort, [...(options.given ? [{ id: 'given', name: options.given }] : []), ...LIBRARY_SORTS.filter(sort => sort.id !== 'recent' || (canSortByAdded && options.given !== sort.name))], id => change({ sort: id as ListSort })),
    ),
    sorted.length ? h('div', { class: 'grid' }, ...sorted.map(entry => card(entry, redraw))) : h('p', { class: 'muted' }, 'Nothing here yet.'),
  ]
  return nodes.filter(node => node !== false)
}

// ---------- The library's pages ----------

const TABS: Array<{ id: Tab; name: string; path: string }> = [
  { id: 'home', name: 'Home', path: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z' },
  { id: 'library', name: 'Library', path: 'M5 4v16M10 4v16M14.5 4.5 19 19.5' },
  { id: 'favourites', name: 'Favourites', path: 'm12 4 2.5 5.2 5.5.8-4 4 1 5.7-5-2.7-5 2.7 1-5.7-4-4 5.5-.8z' },
]
function tabBar(): HTMLElement {
  return h('nav', { class: 'tabs', 'aria-label': 'Rolla' }, ...TABS.map(tab => {
    const on = screen.name === tab.id
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('class', 'icon')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', tab.path)
    svg.append(path)
    return h('button', { class: `tab${on ? ' on' : ''}`, 'aria-current': on ? 'page' : undefined, onclick: () => { if (on) scrollTo({ top: 0, behavior: 'smooth' }); else go({ name: tab.id }, isTab(screen)) } }, svg as unknown as Node, h('span', {}, tab.name))
  }))
}

/** Whether an answer says what the phone already shows: drawing it again would swallow a tap under way. */
const sameData = (shown: unknown, answer: unknown) => JSON.stringify(shown) === JSON.stringify(answer)

/**
 * Shows a page of the library, drawn from what the phone has and drawn again as the computer
 * answers: favourites and progress may have changed on another device.
 */
function libraryPage(title: string, back: (() => void) | undefined, page: HTMLElement[], draw: () => void): void {
  const own = screen
  const body = h('div')
  const notice = h('div', {}, skeletonCards())
  const update = () => {
    if (screen !== own) return
    if (!library) { if (body.firstChild !== notice) body.replaceChildren(notice); return }
    if (body.firstChild !== page[0]) body.replaceChildren(...page)
    draw()
  }
  show(back ? header(title, back) : libraryHeader(), h('main', { class: 'page' }, body), tabBar())
  update()
  const load = async (asked = false) => {
    if (!library) fill(notice, skeletonCards())
    try {
      const result = await rpc('library', {})
      if (sameData(library, result.instructionals)) return
      library = result.instructionals
      keep('library', library)
    } catch (error) {
      if (screen !== own) return
      if (!library) fill(notice, problem((error as Error).message, () => loadAll()))
      else if (asked && connected()) toast("Couldn't refresh your library.")
      return
    }
    update()
  }
  const loadCatalogue = async () => {
    if (!catalogueStale) return
    catalogueStale = false
    if (catalogueProblem) { catalogueProblem = ''; update() }
    try {
      const result = await rpc('catalogue', {})
      if (sameData(catalogue, result)) return
      catalogue = result
      keep('catalogue', catalogue)
      catalogueUnsupported = false
    } catch (error) {
      if (/^Unknown request/.test((error as Error).message)) catalogueUnsupported = true
      else { catalogueStale = true; catalogueProblem = (error as Error).message }
    }
    update()
  }
  const loadStarred = async () => {
    if (own.name !== 'favourites') return
    if (starredProblem) { starredProblem = ''; update() }
    try {
      const result = await rpc('favouriteChapters', {})
      if (sameData(starredChapters, result)) return
      starredChapters = result
      keep('starred', starredChapters)
    } catch (error) { starredProblem = (error as Error).message }
    update()
  }
  const loadAll = () => { void load(true); void loadCatalogue(); void loadStarred() }
  askAgain = loadAll
  if (connected()) loadAll()
  // Connected again: the copy on show may be old, and pictures may be missing.
  let was = connected()
  stageListeners.add(() => {
    const now = connected()
    if (now && !was) {
      loadAll()
      for (const image of coversMissing) if (image.isConnected) loadCover(image)
      coversMissing.clear()
    }
    was = now
  })
  const reload = throttled(() => { void load(); void loadCatalogue() }, 5000)
  const reloadStarred = throttled(() => void loadStarred(), 1000)
  changeListeners.add(event => { if (event.what === 'marks') reloadStarred(); else reload() })
}

function renderHome(): void {
  const holder = h('div')
  const draw = () => {
    const all = entries()
    if (!all.length) { fill(holder, h('p', { class: 'muted nothing' }, `No instructionals on ${computer()} yet.`)); return }
    const { continuing, recent } = watchShelves(all.map(entry => entry.item))
    const of = (items: PhoneInstructional[], count: number) => pick(items.slice(0, count).map(item => item.id))
    const added = all.some(entry => entry.item.addedAt) ? sortEntries(all, 'recent').slice(0, 12) : []
    const areas = catalogue ? groupsOf('area').filter(group => group.list.kind === 'area') : []
    const favourites = all.filter(entry => entry.item.favourite)
    refill(holder,
      shelf('Continue watching', of(continuing, 12).map(continueCard), { size: 'wide', all: continuing.length > 2 ? () => { listChoices.set('watched:', { status: 'started', sort: 'given', refine: null }); go({ name: 'list', list: { kind: 'watched', id: '' } }) } : undefined }),
      shelf('Favourites', favourites.slice(0, 12).map(entry => card(entry, draw)), { all: () => go({ name: 'favourites' }, true) }),
      shelf('Recently watched', of(recent, 12).map(entry => card(entry, draw)), { size: 'big', all: () => { listChoices.delete('watched:'); go({ name: 'list', list: { kind: 'watched', id: '' } }) } }),
      shelf('Recommended for you', recommended(all).map(entry => card(entry, draw))),
      shelf('Recently added', added.map(entry => card(entry, draw)), { all: () => go({ name: 'list', list: { kind: 'added', id: '' } }) }),
      areas.length > 0 && h('section', { class: 'shelf' },
        h('div', { class: 'shelf-head' }, h('h2', {}, 'Techniques')),
        h('div', { class: 'chips' }, ...areas.map(area => h('button', { class: 'chip', onclick: () => go({ name: 'list', list: area.list }) }, `${area.name} ${area.entries.length}`)))),
    )
  }
  libraryPage('Rolla', undefined, [holder], draw)
}

let search = ''
const GROUPING_KEY = 'rolla-library-grouping'
let grouping = (localStorage.getItem(GROUPING_KEY) ?? 'instructor') as Grouping | 'all'

function renderLibrary(): void {
  const holder = h('div')
  const input = h('input', { class: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search the library', value: search, oninput: (event: Event) => { search = (event.target as HTMLInputElement).value; draw() } })
  // As attributes: a name corrected to an everyday word would find nothing.
  for (const name of ['autocorrect', 'autocapitalize', 'autocomplete']) input.setAttribute(name, 'off')
  const draw = () => {
    const all = entries()
    const terms = filterTerms(search)
    if (terms.length) {
      const groups = catalogue ? [...GROUPINGS.flatMap(item => groupsOf(item.id)), ...techniqueGroups(all)].filter(group => group.list.kind !== 'without' && matchesTerms(terms, group.name)) : []
      const byTitle = all.filter(entry => matchesTerms(terms, entry.title, entry.item.title, entry.instructor ?? ''))
      const byLabel = all.filter(entry => !byTitle.includes(entry) && matchesTerms(terms, entry.item.title, entry.labels.map(label => label.name).join('\n')))
      const found = [...byTitle, ...byLabel]
      refill(holder,
        groups.length > 0 && h('div', { class: 'groups' }, ...groups.slice(0, 5).map(groupRow)),
        found.length > 0 && h('p', { class: 'meta' }, `${found.length} ${found.length === 1 ? 'instructional' : 'instructionals'}`),
        found.length > 0 && h('div', { class: 'grid' }, ...found.map(entry => card(entry, draw))),
        !groups.length && !found.length && h('p', { class: 'muted' }, 'Nothing matches.'))
      return
    }
    const offered = catalogue ? GROUPINGS.map(item => ({ ...item, groups: groupsOf(item.id) })).filter(item => item.groups.length) : []
    const shown = offered.find(item => item.id === grouping)
    const choose = (id: typeof grouping) => { grouping = id; localStorage.setItem(GROUPING_KEY, id); smoothly(draw) }
    refill(holder,
      offered.length > 0 && h('div', { class: 'chips scroll', 'data-shelf': 'groupings' }, ...[...offered, { id: 'all' as const, name: 'All' }].map(item =>
        h('button', { class: `chip${item.id === (shown?.id ?? 'all') ? ' on' : ''}`, 'aria-pressed': String(item.id === (shown?.id ?? 'all')), onclick: () => choose(item.id) }, item.name))),
      catalogueUnsupported && h('p', { class: 'muted' }, `Update Rolla on ${computer()} to browse by instructor.`),
      !catalogue && catalogueProblem && connected() && problem("Couldn't load instructors and techniques.", () => askAgain()),
      ...(shown ? groupShelves(shown.groups, draw) : filteredList('all', all, draw)))
  }
  libraryPage('Library', undefined, [input, holder], draw)
}
/** Each technique as a group, for the search. */
function techniqueGroups(all: readonly Entry[]): ReturnType<typeof groupsOf> {
  return countChoices(all, entry => entry.labels.filter(label => label.kind === 'technique' && label.category))
    .map(technique => ({ list: { kind: 'label', id: technique.id }, name: technique.name, note: '', entries: all.filter(entry => hasLabel(entry, technique.id)) }))
}

function renderList(list: ListRef): void {
  const holder = h('div')
  const title = () =>
    list.kind === 'added' ? 'Recently added' : list.kind === 'watched' ? 'Recently watched'
    : list.kind === 'without' ? GROUPINGS.find(item => item.id === list.id)?.without ?? ''
    : (list.kind === 'area' ? catalogue?.areas : catalogue?.labels)?.find(item => item.id === list.id)?.name ?? ''
  const draw = () => {
    const heading = app.querySelector('.bar h1')
    if (heading) heading.textContent = title()
    const key = `${list.kind}:${list.id}`
    const all = sortEntries(entries(), 'title')
    if (list.kind === 'added') refill(holder, ...filteredList(key, sortEntries(all, 'recent'), draw, { given: 'Recently added' }))
    else if (list.kind === 'watched') {
      const { continuing, recent } = watchShelves(all.map(entry => entry.item))
      const seen = [...continuing, ...recent].sort((a, b) => lastWatched(b) - lastWatched(a))
      refill(holder, ...filteredList(key, pick(seen.map(item => item.id)), draw, { given: 'Last watched' }))
    } else if (!catalogue) refill(holder, catalogueProblem ? problem(catalogueProblem, () => askAgain()) : skeletonCards())
    else if (list.kind === 'area') {
      const inside = groupsOf('area').find(group => group.list.kind === 'area' && group.list.id === list.id)?.entries ?? []
      refill(holder, ...filteredList(key, inside, draw, { given: 'Most relevant', refine: techniquesIn(inside, list.id), matches: hasLabel }))
    } else if (list.kind === 'without') refill(holder, ...filteredList(key, groupsOf(list.id).find(group => group.list.kind === 'without')?.entries ?? [], draw))
    else {
      const inside = all.filter(entry => hasLabel(entry, list.id))
      const kind = catalogue.labels.find(label => label.id === list.id)?.kind
      refill(holder, ...filteredList(key, inside, draw, kind === 'technique' ? { refine: instructorsIn(inside), matches: hasLabel } : { refine: areasIn(inside), matches: inArea }))
    }
  }
  libraryPage(title(), goBack, [holder], draw)
}

function renderFavourites(): void {
  const holder = h('div')
  const draw = () => {
    const favourites = entries().filter(entry => entry.item.favourite)
    // An older Rolla doesn't know of starred chapters: then the page is without them.
    const waiting = !starredChapters && connected() && !/^Unknown request/.test(starredProblem)
    const byInstructional = new Map<string, PhoneFavouriteChapter[]>()
    for (const chapter of starredChapters ?? []) byInstructional.set(chapter.instructionalId, [...(byInstructional.get(chapter.instructionalId) ?? []), chapter])
    const unstar = (chapter: PhoneFavouriteChapter) => {
      starredChapters = (starredChapters ?? []).filter(item => item !== chapter)
      smoothly(draw)
      void rpc('setMark', { videoId: chapter.videoId, startMs: chapter.startMs, favourite: false }).catch((error: Error) => { toast(error.message); starredChapters = [chapter, ...(starredChapters ?? [])]; draw() })
    }
    refill(holder,
      h('div', { class: 'shelf-head' }, h('h2', {}, 'Instructionals')),
      favourites.length ? h('div', { class: 'grid' }, ...favourites.map(entry => card(entry, draw))) : h('p', { class: starredChapters?.length || waiting ? 'muted' : 'muted nothing' }, 'Tap ☆ on an instructional to save it.'),
      (starredChapters || waiting) && h('div', { class: 'shelf-head' }, h('h2', {}, 'Chapters')),
      waiting && (starredProblem ? problem(starredProblem, () => askAgain()) : skeletonRows(3)),
      starredChapters && !starredChapters.length && h('p', { class: 'muted' }, 'Tap ☆ on a chapter to save it.'),
      ...[...byInstructional].map(([id, chapters]) => h('section', { class: 'volume' },
        h('div', { class: 'volume-text' }, h('span', { class: 'title' }, entryOf(id)?.title ?? '')),
        h('ol', { class: 'chapters' }, ...chapters.map(chapter => h('li', {},
          h('button', { class: 'chapter', onclick: () => go({ name: 'player', instructionalId: id, videoId: chapter.videoId, startMs: chapter.startMs }) },
            h('span', { class: 'time' }, clock(chapter.startMs / 1000)),
            h('span', { class: 'chapter-title' }, chapter.title, chapter.volumeLabel && h('span', { class: 'meta' }, ` · ${chapter.volumeLabel}`))),
          h('button', { class: 'star on', 'aria-label': 'Remove from favourites', onclick: () => unstar(chapter) }, '★'))))))
    )
  }
  libraryPage('Favourites', undefined, [holder], draw)
}

// ---------- Picture quality ----------

/** "auto", or a quality the person picked. Remembered across videos. */
type QualityChoice = PlaybackQuality | 'auto'
const QUALITY_KEY = 'rolla-quality'
/** The quality Auto last settled on, to start the next video at. */
const AUTO_LEVEL_KEY = 'rolla-auto-quality'
const USUAL_QUALITIES: ConvertedQuality[] = ['360p', '480p', '720p']
function savedChoice(): QualityChoice {
  const value = localStorage.getItem(QUALITY_KEY)
  return value === 'auto' || isPlaybackQuality(value) ? value : 'auto'
}
function savedAutoLevel(): ConvertedQuality {
  const value = localStorage.getItem(AUTO_LEVEL_KEY)
  return (CONVERTED_QUALITIES as readonly unknown[]).includes(value) ? (value as ConvertedQuality) : '720p'
}
/** What a quality needs from the connection, in kbit/s. */
const needKbps = (quality: ConvertedQuality) => QUALITY_SIZES[quality].videoKbps + AUDIO_KBPS
const qualityLabel = (quality: QualityChoice) => (quality === 'original' ? 'Original' : quality === 'auto' ? 'Auto' : quality)

// ---------- The player ----------

type ManagedMediaSourceCtor = typeof MediaSource
declare global { interface Window { ManagedMediaSource?: ManagedMediaSourceCtor } }

/** How far ahead of the playhead to keep, and how much the computer may send at once. */
const AHEAD_SECONDS = 90
const CREDIT_STEP = 2 * 1024 * 1024

/**
 * Plays one video from the computer with Media Source Extensions (Managed Media Source on iPhone).
 * The computer converts it to the quality asked for as it sends it. Seeking outside what has arrived, or
 * switching quality, asks the computer for a new stream from that point.
 */
class StreamPlayer {
  private source: MediaSource
  private buffer: SourceBuffer | null = null
  private queue: ArrayBuffer[] = []
  private stream: ReturnType<typeof openMedia> | null = null
  private generation = 0
  private granted = 0
  private ended = false
  private stopped = false
  /** The stream broke off with the connection, not because the computer couldn't send it. */
  private cut = false
  /** True while the buffer is being cleared for a new stream: nothing may be appended. */
  private resetting = false
  /** Where the next piece appended goes on the timeline: set before a stream's first piece. */
  private pendingOffset: number | null = null
  private streamOpenedAt = 0
  // Throughput: bytes that arrived while the computer was allowed to send, over the time it was.
  private measureFrom = 0
  private lastEventAt = 0
  private busyMs = 0
  private busyBytes = 0
  /** Kbit/s the connection and the computer manage when the phone isn't holding them back; null until measured. */
  throughputKbps: number | null = null
  /** The quality asked for, and the one the computer says it is sending (the closest it can make). */
  requested: PlaybackQuality
  sending: PlaybackQuality | null = null

  constructor(
    private video: HTMLVideoElement,
    private info: PhoneVideo,
    quality: PlaybackQuality,
    private handlers: { onStatus(text: string): void; onProblem(text: string): void; onQuality(sending: PlaybackQuality): void; onStall(): void },
  ) {
    this.requested = quality
    const Managed = window.ManagedMediaSource
    this.source = Managed ? new Managed() : new MediaSource()
    if (Managed) video.disableRemotePlayback = true
    video.src = URL.createObjectURL(this.source)
    video.addEventListener('seeking', this.onSeeking)
    video.addEventListener('timeupdate', this.topUp)
    video.addEventListener('waiting', this.onWaiting)
  }

  async start(startMs: number): Promise<void> {
    if (this.source.readyState !== 'open') await new Promise(resolve => this.source.addEventListener('sourceopen', resolve, { once: true }))
    // Not known while the computer still reads the file: then a length that surely covers the start, since
    // a position past the end is ignored. The end of the stream brings the real one.
    this.source.duration = this.info.durationMs ? this.info.durationMs / 1000 : startMs / 1000 + 6 * 3600
    this.buffer = this.source.addSourceBuffer(PLAYBACK_MIME)
    this.buffer.mode = 'segments'
    this.buffer.addEventListener('updateend', () => { this.crossGap(); this.pump() })
    await this.streamFrom(startMs)
    // Safari drops a position set before the video's first data has loaded, and starts at 0.
    if (this.video.readyState === HTMLMediaElement.HAVE_NOTHING) await new Promise(resolve => this.video.addEventListener('loadedmetadata', resolve, { once: true }))
    if (this.stopped) return
    this.video.currentTime = startMs / 1000
    this.crossGap()
  }

  stop(): void {
    this.stopped = true
    this.stream?.close()
    this.video.removeEventListener('seeking', this.onSeeking)
    this.video.removeEventListener('timeupdate', this.topUp)
    this.video.removeEventListener('waiting', this.onWaiting)
    this.video.removeAttribute('src')
    this.video.load()
  }

  /**
   * Switches to another quality. "soon": a second or so ahead of the playhead, keeping what is
   * buffered until then. "later": where the buffered video ends, so the switch is seamless (Auto
   * going up). "now": from the playhead, dropping what is buffered (Auto after a stall).
   */
  switchTo(quality: PlaybackQuality, when: 'now' | 'soon' | 'later'): void {
    this.requested = quality
    const time = this.video.currentTime
    const reach = this.streamReach()
    if (when === 'later' && reach - 1 > time + 5) void this.streamFrom(Math.floor((reach - 1) * 1000), true)
    else if (when !== 'now' && this.bufferedAhead() > 2) void this.streamFrom(Math.floor((time + 1.5) * 1000), true)
    else void this.streamFrom(Math.floor(time * 1000))
  }

  /** Connected again after the stream was cut off: carries on where what has arrived ends. */
  reconnect(): void {
    if (!this.cut || !this.buffer || this.stopped) return
    const time = this.video.currentTime
    const reach = this.streamReach()
    if (this.bufferedAhead() > 2) void this.streamFrom(Math.floor((reach - 1) * 1000), true)
    else void this.streamFrom(Math.floor(time * 1000))
  }

  /** Called once a second: folds the last second's throughput into throughputKbps. */
  sample(): void {
    if (this.busyMs > 250) {
      const kbps = (this.busyBytes * 8) / this.busyMs
      this.throughputKbps = this.throughputKbps === null ? kbps : this.throughputKbps * 0.7 + kbps * 0.3
    }
    this.busyMs = 0
    this.busyBytes = 0
  }

  bufferedAhead(): number {
    const time = this.video.currentTime
    const ranges = this.video.buffered
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= time + 0.3 && ranges.end(i) >= time) return ranges.end(i) - time
    return 0
  }

  /** Everything buffered comes from the current stream (and, after a quality switch, the one before), running on from streamStart. */
  private streamStart = 0
  private streamReach(): number {
    const ranges = this.video.buffered
    let end = this.streamStart
    for (let i = 0; i < ranges.length; i++) if (ranges.start(i) <= end + 0.5) end = Math.max(end, ranges.end(i))
    return end
  }

  /** A seek within what the current stream has sent, or just past it, waits for it; anywhere else starts a new stream. */
  private onSeeking = () => {
    if (this.stopped) return
    const time = this.video.currentTime
    if (time >= this.streamStart - 0.3 && time <= this.streamReach() + 3) return
    void this.streamFrom(Math.floor(time * 1000))
  }

  /** Video that starts just after where playback is (buffer-gap.ts): goes there, or the phone would wait for good. */
  private crossGap(): boolean {
    if (this.stopped || this.resetting || this.video.readyState === HTMLMediaElement.HAVE_NOTHING) return false
    const start = pastGap(this.video.buffered, this.video.currentTime)
    if (start === null) return false
    this.video.currentTime = start
    return true
  }

  /** Playback ran out of video, not because of a seek or a stream just starting. */
  private onWaiting = () => {
    if (this.crossGap()) return
    if (!this.stopped && !this.video.seeking && !this.resetting && performance.now() - this.streamOpenedAt > 4000) this.handlers.onStall()
  }

  /** Counts time and bytes toward throughput, but only while the computer had credit to send. */
  private account(bytes: number, outstandingBefore: number): void {
    const now = performance.now()
    if (now >= this.measureFrom && outstandingBefore > 64 * 1024) {
      this.busyMs += now - this.lastEventAt
      this.busyBytes += bytes
    }
    this.lastEventAt = now
  }

  /** Starts a stream at startMs. keepBefore: keep what is buffered before startMs (a quality switch), else start clean. */
  private async streamFrom(startMs: number, keepBefore = false): Promise<void> {
    const generation = ++this.generation
    if (!keepBefore) this.streamStart = startMs / 1000
    this.stream?.close()
    this.stream = null
    this.queue = []
    this.ended = false
    this.cut = false
    const buffer = this.buffer!
    this.resetting = true
    try {
      // Stop any half-appended piece of the old stream (abort also resets the parser, which may be
      // partway through a fragment) and drop what is buffered from where the new one starts, so
      // their pieces can't mix. abort() queues an updateend of its own, so wait until the buffer
      // really is idle rather than for the next event.
      const idle = async () => { while (buffer.updating) await new Promise(resolve => buffer.addEventListener('updateend', resolve, { once: true })) }
      if (this.source.readyState === 'open') buffer.abort()
      await idle()
      const from = keepBefore ? startMs / 1000 : 0
      const to = this.source.duration || Infinity
      if (buffer.buffered.length && buffer.buffered.end(buffer.buffered.length - 1) > from && to > from) { buffer.remove(from, to); await idle() }
      if (generation !== this.generation || this.stopped) return
    } catch {
      if (generation === this.generation) this.handlers.onStatus("Couldn't jump there.")
      return
    } finally {
      if (generation === this.generation) this.resetting = false
    }
    // The computer's stream starts at 0; put it at startMs, or where the computer says it really starts.
    this.pendingOffset = startMs / 1000
    this.granted = CREDIT_STEP * 2
    this.streamOpenedAt = this.lastEventAt = performance.now()
    // The first moments of a stream are the computer starting ffmpeg, not the connection.
    this.measureFrom = this.streamOpenedAt + 2000
    this.handlers.onProblem('')
    if (!keepBefore) this.handlers.onStatus('')
    const stream = openMedia({ kind: 'play', videoId: this.info.id, startMs, quality: this.requested }, {
      initialCredit: this.granted,
      onStart: start => {
        if (generation !== this.generation) return
        this.pendingOffset = start.startMs / 1000
        this.sending = start.quality
        this.handlers.onQuality(start.quality)
      },
      onBytes: bytes => {
        if (generation !== this.generation) return
        this.account(bytes.byteLength, this.granted - (stream.received() - bytes.byteLength))
        this.queue.push(bytes)
        this.pump()
      },
      onEnd: () => { if (generation === this.generation) { this.ended = true; this.pump() } },
      onError: message => {
        if (generation !== this.generation || this.stopped) return
        this.cut = true
        if (connected()) this.handlers.onProblem(message)
        // Gone for good, it is said over the picture (drawWaiting).
        else this.handlers.onStatus('')
      },
      onStatus: status => { if (status === 'downloading') this.handlers.onStatus(`Downloading to ${computer()}…`) },
    })
    this.stream = stream
  }

  /** Appends what has arrived, a few pieces at a time. */
  private pump(): void {
    const buffer = this.buffer
    if (!buffer || buffer.updating || this.stopped || this.resetting) return
    if (!this.queue.length) {
      if (this.ended && this.source.readyState === 'open') { try { this.source.endOfStream() } catch { /* already ended */ } }
      return
    }
    let size = 0, count = 0
    while (count < this.queue.length && size < 512 * 1024) size += this.queue[count++].byteLength
    const pieces = this.queue.splice(0, count)
    const joined = new Uint8Array(size)
    let offset = 0
    for (const piece of pieces) { joined.set(new Uint8Array(piece), offset); offset += piece.byteLength }
    try {
      if (this.pendingOffset !== null) { buffer.timestampOffset = this.pendingOffset; this.pendingOffset = null }
      buffer.appendBuffer(joined)
      this.handlers.onStatus('')
    } catch (error) {
      if ((error as DOMException).name === 'QuotaExceededError') {
        // Full: forget what was watched more than half a minute ago, then try again.
        this.queue.unshift(joined.buffer)
        const before = this.video.currentTime - 30
        if (before > 1) buffer.remove(0, before)
        else setTimeout(() => this.pump(), 1000)
      } else { console.error(error); this.handlers.onProblem("Couldn't play this video.") }
    }
    this.topUp()
  }

  /** Lets the computer send more once less than AHEAD_SECONDS is buffered and its last grant is mostly used. */
  private topUp = () => {
    if (!this.stream || this.ended) return
    const outstanding = this.granted - this.stream.received()
    if (outstanding < CREDIT_STEP && this.bufferedAhead() < AHEAD_SECONDS) {
      this.account(0, outstanding)
      this.granted += CREDIT_STEP
      this.stream.grant(CREDIT_STEP)
    }
  }
}

/** A transcript as a WebVTT file. */
function webVtt(cues: PhoneSubtitle[]): string {
  const stamp = (ms: number) => {
    const total = Math.max(0, Math.round(ms))
    const pad = (value: number, size = 2) => String(value).padStart(size, '0')
    return `${pad(Math.floor(total / 3_600_000))}:${pad(Math.floor(total / 60_000) % 60)}:${pad(Math.floor(total / 1000) % 60)}.${pad(total % 1000, 3)}`
  }
  // A blank line would end the cue, and & < are markup in WebVTT.
  const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/-->/g, '→').replace(/\n\s*\n/g, '\n').trim()
  const blocks = cues.filter(cue => cue.text.trim() && cue.endMs > cue.startMs).map(cue => `${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\n${text(cue.text)}`)
  return ['WEBVTT', ...blocks].join('\n\n') + '\n'
}

/** The app's full screen: the picture alone, sideways on a phone (app.css). */
function setFullScreen(on: boolean): void {
  document.body.classList.toggle('full', on)
  fit()
  platform.fullScreen(on)
}
const sideways = matchMedia('(orientation: landscape) and (max-height: 600px)')
/** Whether the picture has the whole screen in the app: by its button, or because the phone is sideways (app.css). */
function fillsScreen(): boolean { return document.body.classList.contains('full') || sideways.matches }
const fit = () => document.body.classList.toggle('filling', fillsScreen())
sideways.addEventListener('change', fit)
fit()
function leaveFullScreen(): void { if (document.body.classList.contains('full')) setFullScreen(false) }

/**
 * What was answered wrong at the end of a volume, being watched again one part after the other. It
 * goes from video to video, and the player is drawn anew for each.
 */
let again: { instructionalId: string; parts: Array<{ part: PathPart; fromMs: number }>; at: number; /** The part that ended the volume. */ ended: PathPart } | null = null
/** How the questions went, kept from one video to the next. */
const answersOf = new Map<string, QuizSegmentResult[]>()
/** The card a swipe ended on, on its way to the player of another video, which starts under it. */
let arriving: HTMLElement | null = null

async function renderPlayer(target: Extract<Screen, { name: 'player' }>): Promise<void> {
  // The card that covers the picture until the video under it is there.
  let landed = arriving
  arriving = null
  const named = library && entryOf(target.instructionalId)
  let detail = details.get(target.instructionalId)
  // Carrying on where it was left off needs the place as it is now: it may have moved on another device.
  if (!detail || target.startMs === null) {
    show(header(named?.title ?? '', goBack), h('div', { class: 'player waiting' }, h('div', { class: 'video' }), spinner()), h('main', { class: 'page player-page' }, skeletonRows(6)))
    try { detail = keepDetail(await rpc('instructional', { id: target.instructionalId })) } catch (error) {
      if (!detail) { if (screen === target) show(header(named?.title ?? 'Rolla', goBack), h('main', { class: 'page' }, problem((error as Error).message, () => render(target)))); return }
    }
  }
  if (player || screen !== target) return
  // Opened without a position: from the library, or again after reconnecting. An instructional
  // carries on where it was left off, on any device; one never watched starts at its first video.
  if (target.startMs === null) {
    const videos = detail.videos.map(video => ({ id: video.id, durationMs: video.durationMs, watchedMs: watchedTotal(video.watched, video.durationMs) }))
    const start = target.videoId === null ? startingPoint(videos, detail.place)
      : (detail.place?.videoId === target.videoId ? resumePoint(videos, detail.place) : null) ?? { videoId: target.videoId, positionMs: 0 }
    if (start) go({ ...target, videoId: start.videoId, startMs: start.positionMs }, true)
    else show(header(named?.title ?? detail.title, goBack), h('p', { class: 'page muted' }, 'No videos in this instructional yet.'))
    return
  }
  const videoIndex = detail.videos.findIndex(item => item.id === target.videoId)
  if (videoIndex < 0) { history.back(); return }
  const info = detail.videos[videoIndex]
  const groups = pathOf(detail)
  const parts = groups.flatMap(group => group.parts)
  /** What a part is called over the picture, and the line under it. */
  const namesOf = (part: PathPart): { title: string; volume: string } => {
    const index = detail!.videos.findIndex(item => item.id === part.videoId)
    const { title, volumeLabel } = detail!.videos[index]
    const name = volumeLabel ?? videoName(detail!, index)
    const inTitle = name === title
    return part.chapter ? { title: part.title, volume: [name, inTitle ? '' : title].filter(Boolean).join(' · ') } : { title, volume: inTitle ? '' : name }
  }
  const durationS = (info.durationMs ?? 0) / 1000
  const startMs = target.startMs ?? 0
  const redoing = () => (again && again.instructionalId === detail!.id ? again.parts[again.at] : null)
  const within = (part: PathPart, atMs: number) => part.videoId === info.id && atMs >= part.startMs - 1000 && (part.endMs === null || atMs <= part.endMs + 2000)
  if (again && !(redoing() && within(redoing()!.part, startMs))) again = null
  /** Whether going there takes a new player: for another video, or while this one has nothing yet, when it would drop the new place and start at the old one. */
  const startsAnew = (videoId: string) => videoId !== info.id || video.readyState === HTMLMediaElement.HAVE_NOTHING
  const goTo = (videoId: string, positionMs: number) => {
    savePlace()
    if (!startsAnew(videoId)) { video.currentTime = positionMs / 1000; void video.play().catch(() => undefined) }
    else go({ name: 'player', instructionalId: detail!.id, videoId, startMs: positionMs }, true)
  }
  const playAt = (part: PathPart) => goTo(part.videoId, part.startMs)
  // Until the video has loaded, it is where it is about to start.
  const positionMs = () => (video.readyState === HTMLMediaElement.HAVE_NOTHING ? startMs : video.currentTime * 1000)
  const currentPart = (): PathPart => partAt(groups, info.id, positionMs())!
  /** Where a part that is gone to carries on. */
  const resumeAt = (part: PathPart) => resumeIn(groups, part, [...(detail!.places ?? []), ...(detail!.place ? [detail!.place] : [])])
  const carryOnIn = (part: PathPart) => goTo(part.videoId, resumeAt(part))
  /** Its picture there, or from inside it when it starts at its beginning, which is often a title. */
  const pictureOf = (part: PathPart, fromMs: number) => (fromMs > part.startMs ? still(part, Math.round(fromMs)) : still(part))
  let lastPlaceSaved = 0
  // Once the player or the page is closing, the browser resets the video to the start and fires a
  // last "pause": saving then would put the place back to 0.
  let closing = false
  const savePlace = (positionS = video.currentTime) => {
    if (closing || player !== current || video.readyState === HTMLMediaElement.HAVE_NOTHING) return
    lastPlaceSaved = performance.now()
    const place = { videoId: info.id, positionMs: Math.round(positionS * 1000), updatedAt: Date.now() }
    const part = partAt(groups, place.videoId, place.positionMs)
    // Here at once, for a swipe back. It is the only one of its part: this phone's clock may differ from the computer's.
    for (const copy of new Set([detail!, details.get(detail!.id) ?? detail!])) {
      copy.place = place
      if (part && place.positionMs >= part.startMs + PASSED_MS) copy.places = [...(copy.places ?? []).filter(other => partAt(groups, other.videoId, other.positionMs) !== part), place]
    }
    void rpc('place', { instructionalId: detail!.id, videoId: info.id, positionMs: place.positionMs }).catch(() => undefined)
  }
  /** What plays after a part: the next one, or the next of those being watched again. */
  const following = (part: PathPart): PathPart | null => {
    const redo = redoing()
    return redo && partKey(redo.part) === partKey(part) ? again!.parts[again!.at + 1]?.part ?? null : partAfter(groups, part)
  }

  // ----- The video and the controls over it -----
  const video = h('video', { class: 'video', playsInline: true, autoplay: true, preload: 'auto' })
  video.setAttribute('playsinline', '')
  // A <track> element with a WebVTT file rather than addTextTrack: the iPhone's own full-screen
  // player shows only those.
  const trackElement = h('track', { kind: 'subtitles', label: 'Transcript', srclang: 'en' })
  video.append(trackElement)
  const track = trackElement.track
  // The page draws the subtitles itself, so they wrap and size as in Rolla's own player. The
  // track shows them only where the page can't: the iPhone's own full-screen player, and picture in picture.
  const subtitle = h('div', { class: `subtitle subs-${preferences.subtitleSize}`, 'aria-live': 'off' })
  let nativeView = false
  const drawSubtitle = () => {
    const cue = (Array.from(track.activeCues ?? []) as VTTCue[]).reverse().find(item => item.text.trim())
    const text = !nativeView && hasSubtitles && preferences.subtitles && cue ? cue.text : ''
    if (subtitle.textContent !== text) subtitle.replaceChildren(...(text ? [h('span', {}, text)] : []))
  }
  track.addEventListener('cuechange', drawSubtitle)
  const setNativeView = (on: boolean) => { nativeView = on; applySubtitles() }
  video.addEventListener('webkitbeginfullscreen', () => setNativeView(true))
  video.addEventListener('webkitendfullscreen', () => setNativeView(false))
  video.addEventListener('enterpictureinpicture', () => setNativeView(true))
  video.addEventListener('leavepictureinpicture', () => setNativeView(false))
  const chapterTitle = h('div', { class: 'ov-chapter' })
  const volumeTitle = h('div', { class: 'ov-volume' })
  const leftText = h('span', { class: 'ov-left' })
  const overProgress = progressLine('plate')
  // Over the picture when it fills the screen: what comes next, with the controls or as a chapter
  // ends; the chapter that has just begun; and the list of them all.
  const nextPlate = h('button', { class: 'next-plate', hidden: true })
  const startPlate = h('div', { class: 'start-plate', 'aria-hidden': 'true' })
  const sideList = h('div', { class: 'side-list', hidden: true })
  const flashText = h('div', { class: 'flash', hidden: true })
  const playButton = h('button', { class: 'ov-play', 'aria-label': 'Play' }, icon('play'))
  const seek = h('input', { class: 'seek', type: 'range', min: '0', max: String(durationS || 1), step: '0.1', value: String(startMs / 1000), 'aria-label': 'Position' })
  const ticks = h('div', { class: 'ticks' }, ...(durationS ? parts.filter(part => part.videoId === info.id && part.chapter && part.startMs > 0).map(part => h('span', { style: `left:${(part.startMs / 1000 / durationS) * 100}%` })) : []))
  const bufferedBar = h('div', { class: 'buffered' })
  const scrub = scrubPreview(info.id, info.durationMs ?? 0)
  const timeline = h('div', { class: 'timeline' }, bufferedBar, ticks, seek, scrub.element)
  const timeText = h('span', { class: 'ov-time' })
  const ccButton = h('button', { class: 'ov-button cc', 'aria-label': 'Subtitles', disabled: true }, 'CC')
  const settingsButton = h('button', { class: 'ov-button', 'aria-label': 'Settings' }, icon('settings'))
  const fullscreenButton = h('button', { class: 'ov-button', 'aria-label': 'Full screen' }, icon('fullscreen'))
  const sheet = h('div', { class: 'sheet', hidden: true })
  const overlay = h('div', { class: 'overlay shown' },
    h('div', { class: 'ov-top' }, h('div', { class: 'ov-now' }, h('div', { class: 'ov-name' }, chapterTitle, leftText), volumeTitle, ...overProgress.elements)),
    h('div', { class: 'ov-middle' },
      h('button', { class: 'ov-skip', 'aria-label': 'Previous chapter', onclick: (event: Event) => { event.stopPropagation(); previousChapter() } }, icon('previous')),
      h('button', { class: 'ov-skip', 'aria-label': 'Back 10 seconds', onclick: (event: Event) => { event.stopPropagation(); skip(-10) } }, '−10'),
      playButton,
      h('button', { class: 'ov-skip', 'aria-label': 'Forward 10 seconds', onclick: (event: Event) => { event.stopPropagation(); skip(10) } }, '+10'),
      h('button', { class: 'ov-skip', 'aria-label': 'Next chapter', onclick: (event: Event) => { event.stopPropagation(); nextChapter() } }, icon('next')),
    ),
    h('div', { class: 'ov-bottom' },
      timeline,
      h('div', { class: 'ov-row' }, timeText, h('span', { class: 'ov-spacer' }), ccButton, settingsButton, fullscreenButton),
    ),
  )
  const statusLine = h('p', { class: 'player-status' })
  const problemBox = h('div', { class: 'player-problem', hidden: true })
  const wheel = spinner()
  const playerBox = h('div', { class: 'player' }, video, overlay, nextPlate, startPlate, sideList, subtitle, wheel, statusLine, flashText, problemBox, landed)

  // ----- Waiting for video, and what went wrong with it -----
  let trouble = ''
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  let outTimer: ReturnType<typeof setTimeout> | undefined
  /** It has been told to play: until then, whether it should is as it was opened. */
  let begun = false
  /** Gives way to the page that says the computer is out of reach. Once it is back, the video goes on from here. */
  const hold = () => {
    // Before it is drawn over: what was watched is sent once connected again.
    noteWatched()
    const paused = begun ? video.paused && !video.ended : target.held === 'paused'
    const held: Screen = { name: 'player', instructionalId: detail!.id, videoId: info.id, startMs: Math.round(positionMs()), held: paused ? 'paused' : 'playing' }
    history.replaceState(held, '')
    render(held)
  }
  let stuckOn = ''
  const drawWaiting = () => {
    if (player !== current) return
    const starved = !video.ended && (video.seeking || video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA)
    // What has arrived plays on until it runs out. Skipping within it also takes a moment.
    const out = isOutOfReach()
    if (out && video.paused) { hold(); return }
    if (!out || !starved) { clearTimeout(outTimer); outTimer = undefined }
    else outTimer ??= setTimeout(() => { if (player === current && isOutOfReach()) hold() }, RAN_OUT_MS)
    // Without a connection, that is why, and it is being made again.
    const stuck = starved && trouble !== '' && connected()
    const text = stuck ? trouble : ''
    if (text !== stuckOn) {
      stuckOn = text
      problemBox.hidden = !stuck
      if (stuck) fill(problemBox, problem(trouble, () => go({ ...target, startMs: Math.round((video.readyState === HTMLMediaElement.HAVE_NOTHING ? startMs / 1000 : video.currentTime) * 1000) }, true)))
    }
    if (!starved || stuck) { clearTimeout(waitTimer); waitTimer = undefined; playerBox.classList.remove('waiting') }
    // Most waits are over before anyone would notice.
    else waitTimer ??= setTimeout(() => playerBox.classList.add('waiting'), 300)
  }
  for (const name of ['waiting', 'seeking', 'seeked', 'canplay', 'playing', 'pause', 'timeupdate', 'ended']) video.addEventListener(name, drawWaiting)

  // ----- How far into the whole instructional, and what comes next (src/shared/watch-path.ts) -----
  let segments: QuizSegmentResult[] = answersOf.get(detail.id) ?? []
  let results = partResults(groups, segments)
  const setSegments = (next: QuizSegmentResult[]) => { segments = next; answersOf.set(detail!.id, next); results = partResults(groups, next) }
  const done = (part: PathPart) => isViewed(detail!, part)
  const state = () => ({ groups, now: currentPart(), done })
  /** From this video's questions, once it has them, and those answered so far. */
  const idea = (part: PathPart) => partIdea(part, [...(quizVideo?.questions ?? []).map(question => ({ videoId: question.videoId, startMs: question.segmentStartMs, concept: question.concept })), ...segments])
  const left = () => {
    const part = currentPart()
    return part.endMs === null ? '' : `${lengthLabel(Math.max(1, part.endMs - positionMs()))} left`
  }
  /** A part in the outline carries on where it was left off. The one that is playing starts again. */
  const pick = (part: PathPart) => (partKey(part) === partKey(currentPart()) ? playAt(part) : carryOnIn(part))
  const listOptions: OutlineOptions = { groups, current: currentPart, next: () => following(currentPart()), left, idea, results: () => results, onPick: part => { again = null; closeList(); pick(part) }, onMark: () => drawPath() }
  const outlineView = outlineList(detail, listOptions)
  const sideView = outlineList(detail, { ...listOptions, compact: true })
  const progress = progressLine('page')
  const pathBar = hasPath(groups) && h('div', { class: 'path-bar' }, ...progress.elements)
  playerBox.classList.toggle('single', !hasPath(groups))
  let nextWhen: HTMLElement | null = null
  let nextDrawn = ''
  const drawPath = () => {
    const now = state()
    progress.draw(now)
    overProgress.draw(now)
    outlineView.redraw()
    if (!sideList.hidden) drawList()
    drawNext(following(now.now))
    // For a swipe to either side.
    const at = parts.indexOf(now.now)
    for (const near of [parts[at - 1], parts[at + 1]]) if (near) void pictureOf(near, resumeAt(near))
  }
  const drawNext = (next: PathPart | null) => {
    const nextIdea = next ? idea(next) : ''
    const key = next ? `${partKey(next)} ${nextIdea}` : ''
    if (key === nextDrawn) return
    nextDrawn = key
    nextPlate.hidden = !next
    if (!next) return
    const up = nextUp(next, nextIdea)
    nextWhen = up.eyebrow
    nextPlate.replaceChildren(up.element)
  }
  /** Says that the next part is about to start, in the last seconds of this one. */
  const drawEnding = () => {
    const part = currentPart(), next = following(part)
    const seconds = next && !video.paused && !modal ? endsIn(part, positionMs(), video.playbackRate) : null
    nextPlate.classList.toggle('due', seconds !== null)
    if (!nextWhen || !next) return
    if (seconds === null) { if (nextWhen.childElementCount) nextWhen.replaceChildren(nextLabel(next)) }
    else fill(nextWhen, countdownRing(Math.max(0, ((part.endMs! - positionMs()) / video.playbackRate) / NEXT_NOTICE_MS)), `Next, in ${seconds} second${seconds === 1 ? '' : 's'}`)
  }
  let startTimer: ReturnType<typeof setTimeout> | undefined
  /** Names the part that has just begun, for a moment, when nothing else says so. */
  const showStart = (part: PathPart) => {
    if (!fillsScreen() || overlay.classList.contains('shown') || !sideList.hidden || modal || !hasPath(groups)) return
    const line = progressLine('plate')
    const about = idea(part)
    startPlate.replaceChildren(h('div', { class: 'ov-name' }, h('strong', {}, part.title), h('span', { class: 'ov-left' }, lengthLabel(partLength(part)))), ...(about ? [h('span', { class: 'idea' }, about)] : []), ...line.elements)
    line.draw(state())
    startPlate.classList.add('shown')
    clearTimeout(startTimer)
    startTimer = setTimeout(() => startPlate.classList.remove('shown'), 4000)
  }
  const listProgress = progressLine('plate')
  const listRight = h('span', { class: 'side-right' })
  const drawList = () => {
    const right = rightSoFar(groups, groupOf(groups, currentPart()), results)
    listRight.textContent = right ? `${right} right so far` : ''
    sideView.redraw()
    listProgress.draw(state())
  }
  const openList = () => {
    hideControls()
    startPlate.classList.remove('shown')
    sideList.hidden = false
    drawList()
    sideView.reveal()
  }
  const closeList = () => { sideList.hidden = true }
  sideList.append(
    h('div', { class: 'side-head' },
      h('div', { class: 'side-title' }, h('strong', {}, { chapter: 'Chapters', volume: 'Volumes', part: 'Parts', video: 'Videos' }[groups.some(group => group.unit === 'chapter') ? 'chapter' : groups[0].unit]), listRight, h('button', { class: 'side-close', 'aria-label': 'Close', onclick: closeList }, icon('close'))),
      ...listProgress.elements),
    sideView.element)
  nextPlate.addEventListener('click', event => { event.stopPropagation(); openList() })

  // ----- Showing and hiding the controls: they slide in and out (app.css) -----
  let hideTimer: ReturnType<typeof setTimeout> | undefined
  const hideControls = () => { clearTimeout(hideTimer); overlay.classList.remove('shown') }
  /** Paused too, so a still picture can be looked at. Not before the video has played or once it has ended: the play button is then all there is. */
  const mayHide = () => sheet.hidden && !dragging && (!video.paused || (video.played.length > 0 && !video.ended))
  /** They go once the phone hasn't been touched for a moment. What keeps them doesn't tell when it is over, so it is looked at again. */
  const hideSoon = () => {
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => { if (player !== current) return; if (mayHide()) hideControls(); else hideSoon() }, 3000)
  }
  const showControls = () => {
    fullscreenButton.setAttribute('aria-label', fillsScreen() ? 'Leave full screen' : 'Full screen')
    overlay.classList.add('shown')
    hideSoon()
  }
  for (const name of ['pointerdown', 'pointermove', 'pointerup']) playerBox.addEventListener(name, () => { if (overlay.classList.contains('shown')) hideSoon() })
  let flashTimer: ReturnType<typeof setTimeout> | undefined
  const flash = (text: string) => {
    flashText.textContent = text
    flashText.hidden = false
    clearTimeout(flashTimer)
    flashTimer = setTimeout(() => { flashText.hidden = true }, 750)
  }
  const skip = (seconds: number) => {
    video.currentTime = Math.max(0, Math.min(durationS || Infinity, video.currentTime + seconds))
    flash(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)} s`)
    showControls()
  }
  const togglePlay = () => { if (video.paused) void video.play().catch(() => undefined); else video.pause(); showControls() }
  // Both go where a swipe does, crossing into the next volume or the one before. "Previous" doesn't
  // start this chapter again first, as in Rolla's own player: that would lose where it is in it.
  const previousChapter = () => {
    const now = currentPart(), before = parts[parts.indexOf(now) - 1]
    if (before) carryOnIn(before)
    else playAt(now)
    flash((before ?? now).title)
  }
  const nextChapter = () => {
    const after = parts[parts.indexOf(currentPart()) + 1]
    if (after) { carryOnIn(after); flash(after.title) }
  }
  // ----- A swipe over the picture: left for the next chapter, right for the one before it -----
  /** A part as the picture will be once it plays from there: what it looks like, with its name over it. */
  const partCard = (part: PathPart, fromMs: number): HTMLElement => {
    const names = namesOf(part)
    const line = progressLine('plate')
    const picture = h('img', { alt: '', onload: () => picture.classList.add('loaded') })
    void pictureOf(part, fromMs).then(url => { if (url) picture.src = url })
    line.draw({ ...state(), now: part })
    return h('div', { class: 'swipe-card', 'aria-hidden': 'true' }, picture,
      h('div', { class: 'swipe-text' }, h('div', { class: 'ov-top' }, h('div', { class: 'ov-now' },
        h('div', { class: 'ov-name' }, h('div', { class: 'ov-chapter' }, names.title), h('span', { class: 'ov-left' }, part.endMs === null ? '' : `${lengthLabel(part.endMs - fromMs)} left`)),
        h('div', { class: 'ov-volume' }, names.volume), ...line.elements))))
  }
  interface Side { part: PathPart; fromMs: number; card: HTMLElement }
  let sides: { before: Side | null; after: Side | null } = { before: null, after: null }
  const swipe = swipeable(playerBox, {
    calm,
    // Not the timeline, and not the screen's edge, where the iPhone's own swipe goes back. On the
    // box itself, the finger is ahead of the cards: the controls are still on their way out.
    starts: event => {
      const on = event.target as Element
      return event.pointerType !== 'mouse' && event.clientX > 24 && parts.length > 1 && (on === playerBox || (overlay.contains(on) && !on.closest('.ov-bottom')))
    },
    cards: () => {
      const at = parts.indexOf(currentPart())
      const side = (part: PathPart | undefined): Side | null => {
        if (!part) return null
        const fromMs = resumeAt(part)
        const card = partCard(part, fromMs)
        playerBox.append(card)
        return { part, fromMs, card }
      }
      sides = { before: side(parts[at - 1]), after: side(parts[at + 1]) }
      return { out: [video, overlay, nextPlate, startPlate, subtitle, wheel, ...(landed ? [landed] : [])], before: sides.before?.card ?? null, after: sides.after?.card ?? null }
    },
    end: step => {
      const [came, went] = step === 1 ? [sides.after, sides.before] : step === -1 ? [sides.before, sides.after] : [null, null]
      if (!came || player !== current) {
        sides.before?.card.remove()
        sides.after?.card.remove()
        if (step && !came) flash(step > 0 ? 'Last chapter' : 'First chapter')
        return
      }
      went?.card.remove()
      landed?.remove()
      clearTimeout(startTimer)
      startPlate.classList.remove('shown')
      const { part, fromMs, card } = came
      card.classList.add('landed')
      if (startsAnew(part.videoId)) { arriving = card; goTo(part.videoId, fromMs); return }
      landed = card
      goTo(part.videoId, fromMs)
      // What is over the picture says the same as the card at once, not when the video is there.
      subtitle.replaceChildren()
      drawTime()
      drawPath()
    },
  })
  /** The video has a picture of its own where the card is of. */
  const uncover = () => {
    if (!landed || video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    leave(landed)
    landed = null
    drawSubtitle()
  }
  for (const name of ['loadeddata', 'seeked', 'canplay', 'playing', 'timeupdate']) video.addEventListener(name, uncover)
  playButton.addEventListener('click', event => { event.stopPropagation(); togglePlay() })
  // Tap: show or hide the controls. Double tap on either side: back or forward 10 s.
  let lastTap = 0
  overlay.addEventListener('click', event => {
    if (event.target !== overlay && !(event.target as HTMLElement).classList.contains('ov-middle')) return
    if (!sheet.hidden) { sheet.hidden = true; return }
    if (!sideList.hidden && fillsScreen()) { closeList(); return }
    const now = performance.now()
    const side = event.clientX < overlay.clientWidth / 3 ? -1 : event.clientX > (overlay.clientWidth * 2) / 3 ? 1 : 0
    if (now - lastTap < 300 && side !== 0) { skip(side * 10); lastTap = 0; return }
    lastTap = now
    if (overlay.classList.contains('shown') && mayHide()) hideControls(); else showControls()
  })

  // ----- The timeline -----
  let dragging = false
  seek.addEventListener('input', () => {
    dragging = true
    const at = Number(seek.value)
    timeText.textContent = `${clock(at)} / ${clock(durationS)}`
    const part = durationS ? partAt(groups, info.id, at * 1000) : null
    playerBox.classList.add('scrubbing')
    scrub.show(at * 1000, part?.chapter ? part.title : '', clock(at))
    showControls()
    drawTime()
  })
  const letGo = () => { dragging = false; playerBox.classList.remove('scrubbing'); scrub.hide() }
  seek.addEventListener('change', () => { letGo(); video.currentTime = Number(seek.value); showControls() })
  // Let go where it was picked up, or taken away by the phone: there is no change then.
  for (const name of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) seek.addEventListener(name, () => setTimeout(() => { if (dragging) { letGo(); showControls(); drawTime() } }))
  const drawTime = () => {
    const time = positionMs() / 1000
    if (!dragging) { seek.value = String(time); timeText.textContent = `${clock(time)}${durationS ? ` / ${clock(durationS)}` : ''}` }
    timeline.style.setProperty('--played', durationS ? `${Math.min(100, ((dragging ? Number(seek.value) : time) / durationS) * 100)}%` : '0%')
    let end = time
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= time + 0.5) end = Math.max(end, video.buffered.end(i))
    bufferedBar.style.width = durationS ? `${Math.min(100, (end / durationS) * 100)}%` : '0'
    const part = currentPart()
    const names = namesOf(part)
    chapterTitle.textContent = names.title
    volumeTitle.textContent = names.volume
    const remaining = left()
    if (leftText.textContent !== remaining) leftText.textContent = remaining
    drawEnding()
  }

  // ----- Subtitles: a text track, so they also show in the phone's own full-screen player -----
  let hasSubtitles = false
  const applySubtitles = () => {
    // Hidden still keeps track of which cue is on, for the page to draw.
    track.mode = nativeView && hasSubtitles && preferences.subtitles ? 'showing' : 'hidden'
    ccButton.classList.toggle('on', hasSubtitles && preferences.subtitles)
    ccButton.setAttribute('aria-pressed', String(hasSubtitles && preferences.subtitles))
    subtitle.className = `subtitle subs-${preferences.subtitleSize}`
    drawSubtitle()
  }
  let subtitlesUrl = ''
  let subtitlesFailed = false
  const loadSubtitles = () => {
    subtitlesFailed = false
    ccButton.disabled = true
    ccButton.classList.add('loading')
    void rpc('subtitles', { videoId: info.id }).then(cues => {
      if (player !== current) return
      ccButton.classList.remove('loading')
      subtitlesUrl = URL.createObjectURL(new Blob([webVtt(cues)], { type: 'text/vtt' }))
      trackElement.src = subtitlesUrl
      hasSubtitles = cues.length > 0
      ccButton.disabled = !hasSubtitles
      ccButton.setAttribute('aria-label', hasSubtitles ? 'Subtitles' : 'No subtitles yet')
      applySubtitles()
    }, () => {
      if (player !== current) return
      // The button then asks for them again.
      subtitlesFailed = true
      ccButton.disabled = false
      ccButton.classList.remove('loading')
      if (preferences.subtitles) toast("Couldn't load the subtitles. Tap CC to try again.")
    })
  }
  ccButton.addEventListener('click', event => {
    event.stopPropagation()
    if (subtitlesFailed) { loadSubtitles(); return }
    setPreference({ subtitles: !preferences.subtitles })
    flash(preferences.subtitles ? 'Subtitles on' : 'Subtitles off')
    showControls()
  })

  // ----- Full screen: the page's own player over the whole screen, turned sideways, with quizzes and all -----
  fullscreenButton.addEventListener('click', event => {
    event.stopPropagation()
    setFullScreen(!fillsScreen())
    showControls()
  })

  // ----- Settings: speed, quality and subtitle size, in a sheet over the video -----
  let choice = savedChoice()
  let autoLevel = savedAutoLevel()
  let options: PlaybackOptions | null = null
  const offered = (): ConvertedQuality[] => (options?.qualities.length ? options.qualities : USUAL_QUALITIES)
  const wanted = (): PlaybackQuality => {
    if (choice === 'auto') return options ? closestQuality(offered(), autoLevel) : autoLevel
    if (!options || (choice === 'original' && options.original)) return choice
    return closestQuality(offered(), choice === 'original' ? '1080p' : choice)
  }
  const chips = <T,>(label: string, items: Array<[T, string]>, selected: T, pick: (value: T) => void) =>
    h('div', { class: 'sheet-row' }, h('span', { class: 'sheet-label' }, label), h('div', { class: 'sheet-chips' },
      ...items.map(([value, text]) => h('button', { class: `chip${value === selected ? ' on' : ''}`, onclick: (event: Event) => { event.stopPropagation(); pick(value); drawSheet() } }, text))))
  const drawSheet = () => {
    const sending = current.sending
    const qualities: Array<[QualityChoice, string]> = [
      ['auto', choice === 'auto' && sending ? `Auto (${qualityLabel(sending)})` : 'Auto'],
      ...[...offered()].reverse().map((value): [QualityChoice, string] => [value, value]),
      ...(options?.original ? [['original', 'Original'] as [QualityChoice, string]] : []),
    ]
    if (!qualities.some(([value]) => value === choice)) qualities.push([choice, qualityLabel(choice)])
    sheet.replaceChildren(
      h('div', { class: 'sheet-head' }, h('span', {}, 'Settings'), h('button', { class: 'chip', onclick: (event: Event) => { event.stopPropagation(); sheet.hidden = true; showControls() } }, 'Done')),
      chips('Speed', PLAYBACK_RATES.map((rate): [number, string] => [rate, rateLabel(rate)]), preferences.rate, rate => { setPreference({ rate }); flash(rateLabel(rate)) }),
      chips('Quality', qualities, choice, value => {
        choice = value
        localStorage.setItem(QUALITY_KEY, choice)
        lastSwitch = performance.now()
        if (wanted() !== current.requested) current.switchTo(wanted(), 'soon')
      }),
      chips<PlayerPreferences['subtitleSize']>('Subtitles', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], preferences.subtitleSize, size => setPreference({ subtitleSize: size })),
      // Questions while watching, for this instructional: off, or one of the two modes. There are none while this phone keeps its own progress.
      ...(!shares() ? [] : [chips<'off' | WatchQuizMode>('Quiz', [['off', 'Off'], ['chapter', 'After chapters'], ['random', 'At random']], !quizSetting ? null as never : quizSetting.enabled && (quizAllowed() || answered('quiz') === null) ? quizSetting.mode : 'off', setQuiz),
      h('div', { class: 'sheet-row' }, h('span', { class: 'sheet-label' }),
        h('div', { class: 'sheet-note' },
          // Only when there will be no questions: otherwise they simply come.
          quizSetting?.enabled && quizAllowed() && quizAsked && quizNeedsAttention(quizVideo) && h('span', { class: 'quiz-stuck' }, quizStuckLabel(quizVideo)),
          h('button', { class: 'chip', onclick: (event: Event) => { event.stopPropagation(); showResults() } }, 'Quiz results')))]),
    )
  }
  settingsButton.addEventListener('click', event => { event.stopPropagation(); sheet.hidden = !sheet.hidden; if (!sheet.hidden) drawSheet(); showControls() })
  sheet.addEventListener('click', event => event.stopPropagation())

  // ----- Quizzes: a question about the part just watched, over the paused video (src/shared/watch-quiz.ts) -----
  // The setting is this instructional's, shared with Rolla on the computer. The video's questions
  // are asked for (which has the computer write them) only once it plays with quizzes on.
  let quizSetting: WatchQuizSetting | null = null
  let quizVideo: WatchQuizVideo | null = null
  let quizAsked = false
  let modal: HTMLElement | null = null
  // The video ended under a question: carrying on means the next video.
  let endPending = false
  const scheduler = new QuizScheduler()
  const loadQuiz = () => {
    if (!quizSetting?.enabled) return
    if (!quizAllowed()) { if (answered('quiz') === null) askForQuizzes(); return }
    quizAsked = true
    void rpc('quiz', { videoId: info.id }).then(result => { if (player === current) { quizVideo = result; drawPath(); settingsButton.classList.toggle('quiz-stuck', Boolean(quizSetting?.enabled) && quizNeedsAttention(quizVideo)); if (!sheet.hidden) drawSheet() } }, () => undefined)
  }
  const loadQuizSetting = () => rpc('quizSetting', { instructionalId: detail!.id }).then(saved => {
    if (player !== current) return
    quizSetting = saved
    if (!sheet.hidden) drawSheet()
    if (saved.enabled && (quizAsked || !video.paused)) loadQuiz()
  }, () => undefined)
  void loadQuizSetting()
  const loadAnswers = () => rpc('quizResults', { instructionalId: detail!.id }).then(saved => { if (player === current) { setSegments(saved.segments); drawPath() } }, () => undefined)
  changeListeners.add(event => { if (event.what === 'quiz' && (!event.instructionalId || event.instructionalId === detail!.id)) { void loadQuizSetting(); void loadAnswers() } })
  const setQuiz = (value: 'off' | WatchQuizMode) => {
    if (value !== 'off' && !quizAllowed()) { askForQuizzes(value); return }
    const patch = value === 'off' ? { enabled: false } : { enabled: true, mode: value }
    const before = quizSetting
    if (quizSetting) quizSetting = { ...quizSetting, ...patch }
    void rpc('setQuizSetting', { instructionalId: detail!.id, ...patch }).then(saved => { quizSetting = saved; if (saved.enabled && !video.paused) loadQuiz() }, (error: Error) => { quizSetting = before; if (!sheet.hidden) drawSheet(); toast(error.message) })
  }
  // Over the whole page, not the picture: upright, the picture is too short for a question.
  const openModal = (content: HTMLElement) => {
    swipe.cancel()
    modal?.remove()
    modal = h('div', { class: 'quiz-modal', role: 'dialog', 'aria-modal': 'true' }, content)
    app.append(modal)
  }
  const closeModal = () => { if (modal) leave(modal); modal = null }
  /** Asks before the first transcript goes to OpenAI, with the video paused. `mode`: what was picked in the settings. */
  const askForQuizzes = (mode?: WatchQuizMode) => {
    // Asked at the next start instead, where the page can show it.
    if (modal || nativeView) return
    const wasPlaying = !video.paused
    video.pause()
    sheet.hidden = true
    const answer = (yes: boolean) => {
      allow('quiz', yes)
      closeModal()
      if (yes && mode) setQuiz(mode)
      // Playing asks for the questions.
      if (wasPlaying) void video.play().catch(() => undefined)
    }
    openModal(h('div', { class: 'quiz-card' },
      h('h3', {}, 'Quizzes while you watch?'),
      h('p', { class: 'consent-text' }, `${QUIZ_NOTE} You can change this in Settings.`),
      h('div', { class: 'consent-actions' },
        h('button', { class: 'quiet', onclick: () => answer(false) }, 'No quizzes'),
        h('button', { class: 'quiet', onclick: () => answer(true) }, 'Allow quizzes'))))
  }
  const ask = (question: WatchQuizQuestion) => {
    clearTimeout(startTimer)
    startPlate.classList.remove('shown')
    // What was just watched counts, so its block is done before the question is up.
    flush()
    const choices = shuffledChoices(question)
    const about = partAt(groups, info.id, question.segmentStartMs)!
    const group = groupOf(groups, about)
    // Asked as the part ended: then what comes next is part of the answer.
    const ending = isEnding(about, positionMs())
    let chosen: number | null = null
    let reported = false
    const card = h('div', { class: 'quiz-card asked' })
    const blocks = blocksRow('card')
    const answer = (choice: number | null) => {
      const result = quizResult(question, choice)
      if (quizVideo) quizVideo = { ...quizVideo, questions: withAnswer(quizVideo.questions, question.id, result, Date.now()) }
      setSegments(withSegmentAnswer(segments, question, result, Date.now()))
      void rpc('quizAnswer', { questionId: question.id, choice }).catch(() => toast("That answer wasn't saved."))
    }
    const close = (then: 'continue' | 'rewatch') => {
      const ended = endPending
      endPending = false
      closeModal()
      drawPath()
      if (then === 'rewatch') { if (redoing()) scheduler.askAgain(); goTo(info.id, rewatchMs(question)) }
      // The last of the video, or of what is watched again: on to what follows, without its last second.
      else if (ended || (ending && (redoing() || partKey(about) === partKey(lastPart)))) onward(about)
      else void video.play().catch(() => undefined)
    }
    const draw = () => {
      const answered = chosen !== null
      const correct = chosen === question.correctIndex
      const right = rightSoFar(groups, group, results)
      const next = answered && ending && !(partKey(about) === partKey(lastPart) && pathFinish(groups, about, done, results)) ? following(about) : null
      const nextText = next && nextUp(next, idea(next)).element
      card.classList.toggle('with-next', Boolean(next))
      fill(card,
        hasPath(groups) && h('div', { class: 'quiz-path' }, blocks.element, h('p', { class: 'path-words' }, h('b', {}, pathLine(groups, group, done)), right > 0 && h('span', { class: answered && correct ? 'won' : '' }, `${right} right so far`))),
        h('div', { class: 'quiz-main' },
          !answered && h('div', { class: 'quiz-head' }, h('span', { class: 'quiz-kicker' }, 'Quick check'), h('span', { class: 'quiz-where' }, question.segmentTitle)),
          !answered && h('h3', {}, question.prompt),
          h('div', { class: 'quiz-choices' }, ...choices.map((choice, position) => {
            // Answered, only what was right and what was picked still matter.
            if (answered && choice.index !== question.correctIndex && choice.index !== chosen) return false
            const tone = !answered ? '' : choice.index === question.correctIndex ? ' correct' : ' wrong'
            const mark = answered ? icon(choice.index === question.correctIndex ? 'check' : 'close') : String(position + 1)
            return h('button', { class: `quiz-choice${tone}`, disabled: answered, onclick: () => { if (chosen !== null) return; chosen = choice.index; answer(choice.index); draw() } },
              h('span', { class: 'quiz-key' }, mark), h('span', {}, choice.text))
          }).filter((choice): choice is HTMLButtonElement => choice !== false)),
          answered && h('p', { class: `quiz-verdict ${correct ? 'correct' : 'wrong'}` }, h('strong', {}, correct ? 'That’s it. ' : 'Not quite. '), question.explanation),
          platform.report && h('button', { class: 'quiz-report', disabled: reported, onclick: askWhatIsWrong }, reported ? 'Reported' : 'Report question')),
        nextText,
        answered
          ? h('div', { class: 'quiz-actions' },
            h('button', { class: `quiz-action${correct ? '' : ' main'}`, onclick: () => close('rewatch') }, 'Watch again'),
            h('button', { class: `quiz-action${correct ? ' main' : ''}`, onclick: () => close('continue') }, next ? 'Play next' : 'Continue'))
          : h('div', { class: 'quiz-actions' }, h('button', { class: 'quiz-action', onclick: () => { answer(null); close('continue') } }, 'Skip')),
      )
      // Where playback is, unless that is already in the next volume.
      const now = currentPart()
      blocks.draw({ groups, now: groupOf(groups, now) === group ? now : about, done }, answered && correct ? about : null)
    }
    /** In the question's place, until a reason is picked, which sends it. */
    const askWhatIsWrong = () => {
      const reason = (label: string, value: ReportReason) => h('button', { class: 'quiet', onclick: () => {
        for (const button of card.querySelectorAll('button')) button.disabled = true
        void platform.report!(questionReport(question, value, inDemo())).then(
          () => { reported = true; draw(); toast('Sent to the Rolla team. Thank you.') },
          (error: Error) => { draw(); toast(error.message) })
      } }, label)
      card.classList.remove('with-next')
      fill(card,
        h('h3', {}, 'What is wrong with this question?'),
        h('p', { class: 'consent-text' }, 'The question and its answers go to the Rolla team.'),
        h('div', { class: 'consent-actions' }, reason('Offensive', 'offensive'), reason('Incorrect', 'wrong')),
        h('div', { class: 'quiz-actions' }, h('button', { class: 'quiz-action', onclick: draw }, 'Cancel')))
    }
    draw()
    openModal(card)
  }

  // ----- The end of a video, and of what is watched again -----
  const lastPart = parts.findLast(part => part.videoId === info.id)!
  let finishView: ReturnType<typeof finishPage> | null = null
  const closeFinish = () => { finishView?.stop(); finishView?.element.remove(); finishView = null }
  /** The volume that ended here, or the whole instructional, if enough of it was watched. */
  const showFinish = (ended: PathPart): boolean => {
    // Not in the phone's own full-screen player or picture in picture: the page isn't seen there.
    const finish = nativeView || finishView ? null : pathFinish(groups, ended, done, results)
    if (!finish) return false
    swipe.cancel()
    video.pause()
    closeList()
    sheet.hidden = true
    const view = finishPage(finish, state(), {
      again: () => { closeFinish(); again = { instructionalId: detail!.id, parts: finish.again, at: 0, ended }; redo() },
      next: () => { closeFinish(); playAt(finish.next!) },
      back: goBack,
    })
    finishView = view
    app.append(view.element)
    return true
  }
  const redo = () => {
    const { part, fromMs } = redoing()!
    scheduler.askAgain()
    goTo(part.videoId, fromMs)
  }
  /** A part ended that something other than the rest of this video follows. */
  const onward = (ended: PathPart) => {
    if (again && redoing()) {
      if (again.at + 1 < again.parts.length) { again.at++; redo(); return }
      const whole = again.ended
      again = null
      if (showFinish(whole)) return
    }
    savePlace(durationS || video.currentTime)
    if (showFinish(ended)) return
    const after = detail!.videos[videoIndex + 1]
    if (after && player === current) go({ name: 'player', instructionalId: detail!.id, videoId: after.id, startMs: 0 }, true)
  }
  /** Playback reached `atMs`: puts a question when one is due, pausing the video. Not in the phone's own full-screen player or picture in picture, where the page can't show it. */
  const askAt = (atMs: number): boolean => {
    if (modal) return false
    const usable = quizSetting?.enabled === true && !nativeView
    // Watching again is for the questions that were missed, at the end of each part.
    const missed = (question: WatchQuizQuestion) => segments.some(segment => segment.last === 'wrong' && segment.videoId === question.videoId && segment.startMs === question.segmentStartMs)
    const questions = usable ? quizVideo?.questions ?? [] : []
    const question = scheduler.progress(atMs, { mode: redoing() ? 'chapter' : quizSetting?.mode ?? 'chapter', questions: redoing() ? questions.filter(missed) : questions, durationMs: info.durationMs, now: Date.now() })
    if (!question) return false
    video.pause()
    sheet.hidden = true
    ask(question)
    return true
  }
  const showResults = () => {
    sheet.hidden = true
    video.pause()
    const card = h('div', { class: 'quiz-card' })
    const head = h('div', { class: 'quiz-head' }, h('strong', {}, 'Quiz results'), h('span', { class: 'ov-spacer' }), h('button', { class: 'chip', onclick: closeModal }, 'Done'))
    openModal(card)
    const labels = { correct: 'Right', wrong: 'Missed', skipped: 'Skipped' }
    const row = (entry: QuizSegmentResult, review: boolean) =>
      h('button', { class: 'quiz-row', onclick: () => { closeModal(); goTo(entry.videoId, review ? entry.rewatchMs : entry.startMs) } },
        h('span', { class: `quiz-mark ${entry.last}` }, labels[entry.last]),
        h('span', { class: 'quiz-row-text' },
          h('strong', {}, entry.title),
          h('small', {}, [entry.videoLabel, review ? `${entry.concept} · from ${quizClock(entry.rewatchMs)}` : `${entry.correct} of ${entry.asked} right`].filter(Boolean).join(' · '))))
    const load = () => {
      fill(card, head, skeletonRows(4))
      void rpc('quizResults', { instructionalId: detail!.id }).then(results => {
        fill(card,
          head,
          results.asked > 0 && h('p', { class: 'quiz-score' }, h('b', {}, String(results.correct)), ` of ${results.correct + results.wrong} right${results.skipped ? ` · ${results.skipped} skipped` : ''}`),
          h('p', { class: 'quiz-advice' }, results.advice),
          results.review.length > 0 && h('h4', {}, 'Watch again'),
          ...results.review.map(entry => row(entry, true)),
          results.segments.length > 0 && h('h4', {}, 'All questions'),
          ...results.segments.map(entry => row(entry, false)),
        )
      }, (error: Error) => fill(card, head, problem(error.message, load)))
    }
    load()
  }

  // The instructional's star, beside its title.
  const star = h('button', { class: 'star', onclick: () => {
    const favourite = detail!.favourite
    const done = setFavourite(detail!.id, !favourite)
    detail!.favourite = !favourite
    drawStar()
    void done.catch(() => { detail!.favourite = favourite }).finally(drawStar)
  } })
  const drawStar = () => {
    const { favourite } = detail!
    star.classList.toggle('on', favourite)
    star.setAttribute('aria-label', favourite ? 'Remove from favourites' : 'Add to favourites')
    star.setAttribute('aria-pressed', String(favourite))
    star.textContent = favourite ? '★' : '☆'
  }
  drawStar()
  drawPath()

  let lastSwitch = performance.now()
  /** Auto moves one step down, or up; the next video starts where it settled. */
  const autoStep = (step: -1 | 1, when: 'now' | 'soon' | 'later') => {
    const levels = offered()
    const at = levels.indexOf(current.sending as ConvertedQuality)
    const goal = levels[(at < 0 ? levels.indexOf(closestQuality(levels, autoLevel)) : at) + step]
    if (!goal) return
    autoLevel = goal
    localStorage.setItem(AUTO_LEVEL_KEY, goal)
    lastSwitch = performance.now()
    current.switchTo(goal, when)
  }

  show(
    header(displayTitle(detail.title).title, goBack, star),
    statusStrip(),
    playerBox,
    // Beside the picture, not in it: inside, iPhones cut the sheet off at the picture's edge.
    sheet,
    h('main', { class: `page player-page${pathBar ? '' : ' single'}` },
      ...(pathBar ? [pathBar] : []),
      outlineView.element,
    ),
  )
  // After the page has scrolled to its top (go), and again when the phone is turned back upright.
  const reveal = () => requestAnimationFrame(() => { if (player === current && !fillsScreen()) outlineView.reveal() })
  addEventListener('resize', reveal)

  const current: StreamPlayer = new StreamPlayer(video, info, wanted(), {
    onStatus: text => { statusLine.textContent = text },
    onProblem: text => { trouble = text; drawWaiting() },
    onQuality: () => { if (!sheet.hidden) drawSheet() },
    onStall: () => {
      if (choice === 'auto') autoStep(-1, 'now')
      else if (choice !== offered()[0]) statusLine.textContent = 'Slow connection. Try Auto quality.'
    },
  })
  player = current
  video.addEventListener('error', () => { if (player === current) { trouble = "Couldn't play this video."; drawWaiting() } })
  drawWaiting()
  reveal()
  stageListeners.add(() => { if (connected()) current.reconnect(); drawWaiting() })
  const applyRate = () => { video.playbackRate = preferences.rate; video.defaultPlaybackRate = preferences.rate }
  applyRate()
  // Settings changed here or on another device.
  const onPreferences = () => { applyRate(); applySubtitles(); if (!sheet.hidden) drawSheet() }
  preferenceListeners.add(onPreferences)
  loadSubtitles()
  void loadAnswers()
  void rpc('playback', { videoId: info.id }).then(result => { options = result; if (!sheet.hidden) drawSheet() }).catch(() => undefined)
  video.addEventListener('play', () => { platform.keepAwake(true); playButton.replaceChildren(icon('pause')); playButton.setAttribute('aria-label', 'Pause'); showControls(); if (!quizAsked) loadQuiz() })
  video.addEventListener('pause', () => { platform.keepAwake(false); playButton.replaceChildren(icon('play')); playButton.setAttribute('aria-label', 'Play'); showControls() })
  // A new stream after a seek or a quality switch resets the speed in some browsers.
  video.addEventListener('ratechange', () => { if (Math.abs(video.playbackRate - preferences.rate) > 0.001 && video.playbackRate === 1) applyRate() })
  drawTime()
  await current.start(startMs)
  applyRate()
  begun = true
  if (target.held !== 'paused') void video.play().catch(() => undefined)


  // ----- What was watched, and where: shared with Rolla on the computer -----
  let rangeStart: number | null = null
  let last = video.currentTime
  const flush = () => {
    if (rangeStart !== null && last - rangeStart > 1) {
      const watched = { videoId: info.id, startMs: Math.round(rangeStart * 1000), endMs: Math.round(last * 1000) }
      recordWatched(watched)
      // Here at once: the computer's answer takes a moment, or longer without a connection.
      info.watched = addWatchRange(info.watched, watched.startMs, watched.endMs)
    }
    rangeStart = null
  }
  noteWatched = () => { flush(); savePlace() }
  let playing = partKey(currentPart())
  video.addEventListener('timeupdate', () => {
    const time = video.currentTime
    if (!video.paused && !video.seeking) {
      if (rangeStart === null || Math.abs(time - last) > 2) { flush(); rangeStart = time }
      last = time
      if (time - rangeStart > 30) { flush(); rangeStart = time }
      if (performance.now() - lastPlaceSaved > 5000) savePlace()
      const now = currentPart()
      const moved = partKey(now) !== playing
      if (moved) {
        playing = partKey(now)
        flush()
        rangeStart = time
      }
      const asked = !video.ended && askAt(time * 1000)
      if (moved) {
        drawPath()
        clearTimeout(startTimer)
        // A question about the part before comes first, a moment after this one began.
        if (!asked) startTimer = setTimeout(() => showStart(currentPart()), 1000)
      }
      const redone = redoing()?.part
      // Its question didn't come: quizzes are off, or it was watched from further in.
      if (!asked && !modal && redone && redone.endMs !== null && !video.ended && time * 1000 >= redone.endMs) onward(redone)
    }
    drawTime()
    outlineView.markCurrent()
    if (!sideList.hidden) sideView.markCurrent()
  })
  video.addEventListener('pause', () => { flush(); savePlace(); drawPath() })
  video.addEventListener('seeking', flush)
  video.addEventListener('seeked', () => {
    savePlace()
    const redo = redoing()
    // Somewhere else by hand: that is watching on, not watching again.
    if (redo && !within(redo.part, video.currentTime * 1000)) again = null
    playing = partKey(currentPart())
    drawPath()
  })
  // At the end, the next volume starts by itself, as in Rolla's own player.
  video.addEventListener('ended', () => {
    flush()
    savePlace(durationS || video.currentTime)
    // A stream that ends a little before the video's stated length would pass its last question by.
    if (askAt(Math.max(video.currentTime, durationS) * 1000)) { endPending = true; return }
    if (!modal && !finishView) onward(lastPart)
  })
  window.addEventListener('pagehide', () => { flush(); savePlace(); closing = true }, { once: true })
  // Back from the browser's page cache: carry on saving.
  window.addEventListener('pageshow', event => { if (event.persisted) closing = false })

  // Marks, stars and what was watched, changed here or on another device: show them under the player.
  const reload = throttled(() => {
    void rpc('instructional', { id: detail!.id }).then(fresh => {
      keepDetail(fresh)
      if (player !== current) return
      detail!.marks = fresh.marks
      detail!.place = fresh.place
      detail!.places = fresh.places
      detail!.favourite = fresh.favourite
      for (const video of detail!.videos) video.watched = fresh.videos.find(item => item.id === video.id)?.watched ?? video.watched
      drawPath()
      drawStar()
    }).catch(() => undefined)
  }, 3000)
  changeListeners.add(event => { if ((event.what === 'marks' || event.what === 'favourites' || event.what === 'watch') && (!event.instructionalId || event.instructionalId === detail!.id)) reload() })

  const tick = setInterval(() => {
    if (player !== current) { clearInterval(tick); if (!player) platform.keepAwake(false); preferenceListeners.delete(onPreferences); removeEventListener('resize', reveal); scrub.close(); flush(); if (subtitlesUrl) URL.revokeObjectURL(subtitlesUrl); return }
    current.sample()
    // Auto: step down before the video runs out if the connection is slower than this quality
    // needs; step up, where the buffered video ends, once the buffer is full and the connection has
    // plenty to spare. Never more often than every 10 s down or 30 s up.
    const sending = current.sending
    const throughput = current.throughputKbps
    if (choice === 'auto' && sending && sending !== 'original' && !video.paused && throughput !== null) {
      const levels = offered()
      const at = levels.indexOf(sending)
      const since = performance.now() - lastSwitch
      const ahead = current.bufferedAhead()
      if (at > 0 && since > 10_000 && ahead < 8 && throughput < needKbps(sending)) autoStep(-1, 'soon')
      else if (at >= 0 && at < levels.length - 1 && since > 30_000 && ahead > 45 && throughput > 1.8 * needKbps(levels[at + 1])) autoStep(1, 'later')
    }
  }, 1000)
  showControls()
}

// ---------- Start ----------

/** A link with a code opened while Rolla is running, or opened it. */
export function openCodeLink(text: string): void { useCode(readCode(text)) }

/** Starts Rolla with what this phone has saved. linkOpened: a link with a code opened it. */
export async function start(on: Platform, saved: Saved, linkOpened: string | null = null): Promise<void> {
  platform = on
  setUpConnection(platform)
  onConnected(() => { catalogueStale = true; void loadPreferences(); sendUnsent() })
  onEvent(changed)
  beforeSwitch(() => noteWatched())
  onHost(host => { if (heard(host)) progressSwitched() })
  onRefused(wasRefused)
  startLibraries(platform, saved, { opened, changed: () => { for (const listener of [...libraryListeners]) listener() } })
  // After a reload (phones reload pages left in the background), the screen it was on, and the
  // player where the instructional was left off rather than where it was opened.
  const before = screenFrom(history.state)
  screen = before.name === 'player' ? { ...before, startMs: null, held: undefined } : before
  history.replaceState(screen, '')
  if (openLibrary()) {
    connectToOpen()
    await readCopy()
  }
  render(screen)
  if (linkOpened) openCodeLink(linkOpened)
}
