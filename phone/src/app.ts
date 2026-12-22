// Rolla on a phone: browse the library of a paired computer and watch it, streamed straight from
// that computer over WebRTC. The same code is the phone page (web.ts) and the interface of the phone
// app (mobile/src/main.ts), which start it with what they run in (platform.ts).
import {
  PLAYBACK_MIME,
  type PhoneCatalogue, type PhoneEvent, type PhoneFavouriteChapter, type PhoneInstructional, type PhoneInstructionalDetail, type PhoneMark, type PhoneSubtitle, type PhoneVideo, type PlayerPreferences,
} from '../../src/renderer/src/phone-link'
import { PLAYBACK_RATES, rateLabel } from '../../src/shared/player'
import { chapterEnds, rangeCoverage, VIEWED_SHARE, watchedTotal } from '../../src/shared/watch-ranges'
import { filterTerms, matchesTerms } from '../../src/shared/chapter-filter'
import { displayTitle } from '../../src/shared/instructional-title'
import { buildShelves, labelGroups, LIBRARY_SORTS, runtimeLabel, sortEntries, type LibraryAreaSort, type LibraryEntry } from '../../src/shared/library-view'
import { lastWatched, resumePoint, startingPoint, watchShelves, watchStatus, type WatchStatus } from '../../src/shared/watch-next'
import {
  AUDIO_KBPS, closestQuality, CONVERTED_QUALITIES, isPlaybackQuality, QUALITY_SIZES,
  type ConvertedQuality, type PlaybackOptions, type PlaybackQuality,
} from '../../src/shared/playback-quality'
import { failureAdvice } from '../../src/shared/phone-outcome'
import type { PhonePairing } from '../../src/shared/phone-pairing'
import {
  quizClock, quizNeedsAttention, quizResult, QuizScheduler, quizStatusText, quizStuckLabel, rewatchMs, shuffledChoices, withAnswer,
  type QuizSegmentResult, type WatchQuizMode, type WatchQuizQuestion, type WatchQuizSetting, type WatchQuizVideo,
} from '../../src/shared/watch-quiz'
import {
  askForRelay, computer, computerKind, connectionState, connectTo, connectToSample, disconnect, forgetHost, onConnected, onEvent, openMedia, rememberHost, rpc,
  serverStatus, setUpConnection, stageListeners, tryAgain, wantsRelay, type Stage,
} from './connection'
import { app, fill, h, link, show, toast, type Child } from './dom'
import { homeScreenGuide, type GuideIcon } from './home-screen'
import { openPairingLink, pairScreen, stopPairing, type PairScreens } from './pair'
import type { Platform } from './platform'

let platform: Platform
let pairing: PhonePairing | null = null
const connected = () => connectionState().stage === 'connected'

function formatDuration(ms: number | null): string {
  if (!ms) return ''
  const minutes = Math.round(ms / 60_000)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`
}
function capitalised(text: string): string { return text.charAt(0).toUpperCase() + text.slice(1) }
function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
  return `${hh ? `${hh}:${String(mm).padStart(2, '0')}` : mm}:${String(ss).padStart(2, '0')}`
}

// ---------- The phone's copy of the library (cache.ts) ----------

// The sample library is never copied: it would be shown as the computer's.
const copying = () => (connectionState().sample ? undefined : platform.cache)
function keep(key: string, value: unknown): void { void copying()?.set(key, value) }
async function kept<T>(key: string): Promise<T | null> { return (await copying()?.get<T>(key)) ?? null }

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
// The computer's database is the one state that Rolla's window and every phone share: what was
// watched, where each instructional was left off, favourites, chapter marks and the player's
// settings (phone-link.ts). The phone keeps copies of what it shows, changes them through the
// computer, and reloads them when the computer says they changed, on any device.

let preferences: PlayerPreferences = { rate: 1, subtitles: false, subtitleSize: 'medium' }
const preferenceListeners = new Set<() => void>()
/** What the screen on show wants to hear of changes; cleared with each new screen. */
const changeListeners = new Set<(event: PhoneEvent) => void>()

function changed(event: PhoneEvent): void {
  if (event.what === 'preferences') { void loadPreferences(); return }
  if (event.what === 'labels' || event.what === 'library') catalogueStale = true
  if (event.what !== 'labels') refreshCopy()
  for (const listener of [...changeListeners]) listener(event)
}
/** Keeps the phone's copy of the library right from any screen: the app may be closed from the player. */
const refreshCopy = throttled(() => {
  if (!copying() || !connected()) return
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
  void rpc('setPreferences', patch).then(saved => { preferences = saved }, () => undefined)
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

// ---------- The outline: volumes and their chapters ----------

/** One row of the outline: a chapter, or a whole video that has no chapters. */
interface Part { video: PhoneVideo; startMs: number; endMs: number | null; title: string; chapter: boolean }
interface Section { video: PhoneVideo; index: number; label: string; parts: Part[] }

/** The instructional's volumes in order, each with its chapters, as Rolla's own outline shows them. */
function outline(detail: PhoneInstructionalDetail): Section[] {
  return detail.videos.map((video, index) => {
    const label = video.volumeLabel ?? (video.title || `Video ${index + 1}`)
    const ends = chapterEnds(video.chapters.map(chapter => chapter.startMs), video.durationMs)
    const parts: Part[] = video.chapters.length
      ? video.chapters.map((chapter, at) => ({ video, startMs: chapter.startMs, endMs: ends[at], title: chapter.title, chapter: true }))
      : [{ video, startMs: 0, endMs: video.durationMs, title: label, chapter: false }]
    return { video, index, label, parts }
  })
}

const coverage = (part: Part) => (part.endMs ? rangeCoverage(part.video.watched, part.startMs, part.endMs) : 0)
/** Viewed: as marked by hand, or else 80% of it watched, as in Rolla's own outline. */
function isViewed(detail: PhoneInstructionalDetail, part: Part): boolean {
  return markOf(detail, part.video.id, part.startMs)?.viewed ?? coverage(part) >= VIEWED_SHARE
}

/** The star and the viewed ring of one row. */
function markButtons(detail: PhoneInstructionalDetail, part: Part, redraw: () => void): HTMLElement[] {
  const mark = markOf(detail, part.video.id, part.startMs)
  const favourite = mark?.favourite === true
  const share = coverage(part)
  const viewed = isViewed(detail, part)
  const act = (patch: { favourite?: boolean; viewed?: boolean | null }) => (event: Event) => {
    event.stopPropagation()
    const done = setMark(detail, part.video.id, part.startMs, patch)
    redraw()
    void done.catch(() => undefined).finally(redraw)
  }
  return [
    h('button', { class: `star${favourite ? ' on' : ''}`, 'aria-label': favourite ? 'Remove from favourites' : 'Add to favourites', 'aria-pressed': String(favourite), onclick: act({ favourite: !favourite }) }, favourite ? '★' : '☆'),
    // Setting it back to what the watching says clears the hand-set mark, as in Rolla's outline.
    h('button', { class: `ring${viewed ? ' viewed' : ''}`, style: `--share:${Math.round(share * 100)}`, 'aria-label': viewed ? 'Viewed: mark as not viewed' : 'Mark as viewed', 'aria-pressed': String(viewed), onclick: act({ viewed: !viewed === share >= VIEWED_SHARE ? null : !viewed }) }, viewed ? '✓' : ''),
  ]
}

/**
 * The outline under the player: volumes, each with how much of it was watched, opening to its
 * chapters, each with a star and a viewed ring. The volume playing starts open. Tapping a chapter
 * plays from there.
 */
function outlineList(detail: PhoneInstructionalDetail, options: { playing: string; onPick(part: Part): void; current(): Part }): { element: HTMLElement; redraw(): void; markCurrent(): void } {
  const element = h('div', { class: 'outline' })
  const rows = new Map<Part, HTMLElement>()
  const open = new Set([options.playing])
  const draw = () => {
    rows.clear()
    element.replaceChildren(...outline(detail).map(section => {
      const { video, parts, label } = section
      const viewed = parts.filter(part => isViewed(detail, part)).length
      const share = video.durationMs ? Math.min(1, watchedTotal(video.watched, video.durationMs) / video.durationMs) : 0
      // A video without chapters has nothing to open: its own row plays it, and has its marks.
      const whole = parts[0].chapter ? null : parts[0]
      const shown = !whole && open.has(video.id)
      const head = h('button', { class: 'volume-head', 'aria-expanded': whole ? undefined : String(shown), onclick: () => { if (whole) { options.onPick(whole); return } if (shown) open.delete(video.id); else open.add(video.id); draw() } },
        h('span', { class: 'volume-text' },
          h('span', { class: 'title' }, label),
          h('span', { class: 'meta' }, [formatDuration(video.durationMs), parts[0].chapter ? `${viewed}/${parts.length} chapters viewed` : ''].filter(Boolean).join(' · ')),
          share > 0 && h('span', { class: 'bar-track' }, h('span', { style: `width:${Math.max(1, Math.round(share * 100))}%` })),
        ),
        !whole && h('span', { class: `chevron${shown ? ' open' : ''}`, 'aria-hidden': 'true' }, '›'),
      )
      const list = shown && h('ol', { class: 'chapters' }, ...parts.map(part => {
        const row = h('li', {},
          h('button', { class: 'chapter', onclick: () => options.onPick(part) },
            h('span', { class: 'time' }, clock(part.startMs / 1000)),
            h('span', { class: 'chapter-title' }, part.title),
          ),
          ...markButtons(detail, part, draw),
        )
        rows.set(part, row)
        return row
      }))
      return h('section', { class: `volume${video.id === options.playing ? ' playing' : ''}` }, whole ? h('div', { class: 'volume-row' }, head, ...markButtons(detail, whole, draw)) : head, list)
    }))
    markCurrent()
  }
  // Follows the video from chapter to chapter, but not when the page opens: that starts at its top.
  let marked: Part | null = null
  const markCurrent = () => {
    const now = options.current()
    let row: HTMLElement | null = null
    for (const [part, item] of rows) {
      const active = part.video.id === now.video.id && part.startMs === now.startMs
      item.classList.toggle('active', active)
      if (active) row = item
    }
    if (marked && marked.startMs !== now.startMs) row?.scrollIntoView({ block: 'nearest' })
    marked = now
  }
  return { element, redraw: draw, markCurrent }
}

// ---------- Screens ----------

/** The three pages in the bar at the bottom. */
type Tab = 'home' | 'library' | 'favourites'
/** Instructionals picked out of the library: by a label or technique area, those without either, or by when they were added or watched. */
type ListRef = { kind: 'label' | 'area'; id: string } | { kind: 'without'; id: Grouping } | { kind: 'added' | 'watched'; id: '' }
/** videoId null: where the instructional was left off, or its first unwatched video. */
type Screen = { name: Tab } | { name: 'settings' } | { name: 'list'; list: ListRef } | { name: 'player'; instructionalId: string; videoId: string | null; startMs: number | null }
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
  if (replace) history.replaceState(next, '')
  else history.pushState(next, '')
  render(next)
  scrollTo(0, isTab(next) ? scrolls.get(scrollKey(next)) ?? 0 : 0)
}
window.addEventListener('popstate', event => {
  scrolls.set(scrollKey(screen), scrollY)
  const next = screenFrom(event.state)
  render(next)
  scrollTo(0, next.name === 'player' ? 0 : scrolls.get(scrollKey(next)) ?? 0)
})
/** Opens an instructional: its video at the top, where it was left off, with its chapters below. */
const openInstructional = (id: string) => go({ name: 'player', instructionalId: id, videoId: null, startMs: null })

function routeLabel(): string {
  const { stage, route, sample } = connectionState()
  if (sample) return 'Sample'
  if (stage !== 'connected') return stage === 'connecting' || stage === 'signaling' ? 'Connecting…' : 'Offline'
  if (!route) return 'Connected'
  const kind = route.route === 'local-network' ? 'Same network' : route.route === 'direct' ? 'Direct' : route.route === 'relay' ? 'Relay' : 'Connected'
  return `${kind}${route.rttMs !== null ? ` · ${route.rttMs} ms` : ''}`
}

// Keeping Rolla on the Home Screen. Some Android browsers (Chrome, Edge, Samsung Internet) offer to
// install the page: their offer is kept for the Install button. Everywhere else the button opens the
// steps for this browser (home-screen.ts). The library shows a card about it until it is closed or
// Rolla is installed; after that, the bar keeps a button.
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
const INSTALL_KEY = 'rolla-home-screen'
/** Opened from its icon, and so already there. */
const fromHomeScreen = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
let guide: ReturnType<typeof homeScreenGuide> = null
let installPrompt: InstallPrompt | null = null
let installState = localStorage.getItem(INSTALL_KEY)
const installListeners = new Set<() => void>()
function installChanged(state?: 'closed' | 'installed'): void {
  if (state) { installState = state; localStorage.setItem(INSTALL_KEY, state) }
  for (const listener of installListeners) listener()
}
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  installPrompt = event as InstallPrompt
  // Browsers only offer what isn't installed: the icon was removed.
  installChanged(installState === 'installed' ? 'closed' : undefined)
})
window.addEventListener('appinstalled', () => { installPrompt = null; installChanged('installed') })

function install(): void {
  const offer = installPrompt
  if (!offer) { showGuide(); return }
  // An offer can be used once. If it is turned down, the button shows the steps from then on.
  installPrompt = null
  void offer.prompt().then(() => offer.userChoice).catch(() => undefined).then(() => installChanged())
}

const GUIDE_ICONS: Record<GuideIcon, string> = {
  lines: 'M4 7h16M4 12h16M4 17h10',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  'dots-vertical': 'M12 5v.01M12 12v.01M12 19v.01',
  share: 'M12 15V3M8 7l4-4 4 4M8 10H5v11h14V10h-3',
  chevron: 'M5 9l7 7 7-7',
  add: 'M4 4h16v16H4zM12 8v8M8 12h8',
}
function guideIcon(name: GuideIcon): Element {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', `icon${name.startsWith('dots') ? ' dots' : ''}`)
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', GUIDE_ICONS[name])
  svg.append(path)
  return svg
}
/** Text with `**…**` in bold. */
function withBold(text: string): Child[] { return text.split('**').map((part, index) => (index % 2 ? h('strong', {}, part) : part)) }

function showGuide(): void {
  if (!guide) return
  const close = () => backdrop.remove()
  const done = h('button', { class: 'chip', onclick: close }, 'Close')
  const backdrop = h('div', { class: 'guide-backdrop', onclick: (event: Event) => { if (event.target === backdrop) close() } },
    h('div', { class: 'sheet guide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Put Rolla on your Home Screen', onkeydown: (event: KeyboardEvent) => { if (event.key === 'Escape') close() } },
      h('div', { class: 'sheet-head' }, h('span', {}, guide.canAdd ? `Add Rolla from ${guide.browser}` : "This app can't add Rolla"), done),
      h('ol', { class: 'guide-steps' }, ...guide.steps.map((step, index) => h('li', {},
        h('span', { class: 'guide-icon' }, step.icon ? guideIcon(step.icon) as unknown as Node : String(index + 1)),
        h('span', {}, ...withBold(step.text)),
      ))),
      guide.hint && h('p', { class: 'guide-hint' }, ...withBold(guide.hint)),
    ))
  app.append(backdrop)
  done.focus({ preventScroll: true })
}

/** The bar's button: whenever the browser offers to install, or once the card has been closed. */
function installButton(): HTMLElement {
  const button = h('button', { class: 'install', onclick: install }, 'Install')
  const draw = () => { button.hidden = installState === 'installed' || !(installPrompt || (guide && installState === 'closed')) }
  installListeners.add(draw)
  draw()
  return button
}

/** The library's card about it, on phones only. */
function installCard(): HTMLElement | null {
  if (!guide) return null
  const action = h('button', { class: 'primary', onclick: install })
  const card = h('section', { class: 'install-card' },
    h('img', { src: 'icon-192.png', alt: '' }),
    h('div', { class: 'install-text' }, h('strong', {}, 'Put Rolla on your Home Screen'), h('span', {}, 'Open it from an icon, like an app.'), action),
    h('button', { class: 'install-close', 'aria-label': 'Close', onclick: () => installChanged('closed') }, '×'),
  )
  const draw = () => { card.hidden = installState !== null; action.textContent = installPrompt ? 'Install' : 'Show me how' }
  installListeners.add(draw)
  draw()
  return card
}

function header(title: string, back?: () => void): HTMLElement {
  const badge = h('button', { class: 'route', onclick: () => go({ name: 'settings' }) })
  const draw = () => {
    const label = routeLabel()
    badge.textContent = label
    badge.setAttribute('aria-label', `${label}. Connection and settings`)
    badge.className = `route route-${connectionState().route?.route ?? 'unknown'}`
  }
  stageListeners.add(draw)
  draw()
  return h('header', { class: 'bar' },
    back && h('button', { class: 'back', onclick: back, 'aria-label': 'Back' }, '‹'),
    h('h1', {}, title),
    !back && installButton(),
    screen.name !== 'settings' && badge,
    !back && h('button', { class: 'gear', 'aria-label': 'Settings', onclick: () => go({ name: 'settings' }) }, icon('settings')),
  )
}

/** How the connection is doing, in words. */
function stageText(): [title: string, detail: string] {
  const { stage, detail, failureCause } = connectionState()
  const messages: Record<Stage, [string, string]> = {
    signaling: [`Finding ${computer()}…`, detail || 'Connecting to Rolla.'],
    'host-offline': [`${capitalised(computer())} isn't reachable`, `Open Rolla on ${computer()} and make sure it is awake, with phone viewing on. If phones were unpaired there, pair this one again.`],
    connecting: [`Connecting to ${computer()}…`, detail || 'This takes a few seconds.'],
    connected: [`Connected to ${computer()}`, ''],
    failed: [`Couldn't connect to ${computer()}`, failureAdvice(failureCause ?? 'unknown', computer(), computerKind())
      + (platform.kind === 'ios' ? ' Also check that Rolla may use your local network: Settings, Privacy & Security, Local Network.' : '')],
    refused: ["This phone isn't paired", detail || `Pair it with Rolla on ${computer()} again.`],
    outdated: ['Update Rolla on this phone', platform.kind === 'web' ? `${capitalised(computer())} has a newer Rolla. Reload this page.` : `${capitalised(computer())} has a newer Rolla. Update the app, then open it again.`],
  }
  return messages[stage]
}

/** What the person can do about it. */
function stageActions(): Child[] {
  const { stage, server } = connectionState()
  return [
    (stage === 'failed' || stage === 'host-offline') && h('button', { class: 'primary', onclick: tryAgain }, 'Try again'),
    stage === 'outdated' && platform.kind === 'web' && h('button', { class: 'primary', onclick: () => location.reload() }, 'Reload'),
    (stage === 'refused' || stage === 'host-offline') && h('button', { class: stage === 'refused' ? 'primary' : 'quiet', onclick: () => startPairing() }, 'Pair again'),
    stage === 'failed' && relayOffer(server),
  ]
}

/** For networks that allow no direct connection: whether a relay would be wanted, or where to read about one once there is. */
function relayOffer(server: string | null): HTMLElement {
  const box = h('div', { class: 'relay' })
  const draw = () => fill(box, ...(wantsRelay()
    ? [h('p', {}, 'Noted. If Rolla gets a relay for networks like these, this screen will tell you.')]
    : [h('p', {}, 'A relay could carry your video when no direct connection is possible. Rolla has none yet.'),
      h('button', { class: 'quiet', onclick: () => { if (askForRelay()) draw(); else toast("Couldn't reach Rolla's phone server. Try again in a moment.") } }, 'Tell me if that changes')]))
  draw()
  if (server) void serverStatus(server).then(status => { if (status?.relay) fill(box, h('p', {}, 'Rolla now has a relay for networks like these. ', link('Read about it', status.relay), '.')) })
  return box
}

function statusScreen(): HTMLElement {
  const [title, detail] = stageText()
  return h('div', { class: 'status' },
    h('img', { class: 'status-mark', src: 'icon.svg', alt: '' }),
    h('h2', {}, title),
    detail && h('p', {}, detail),
    ...stageActions(),
    library ? h('button', { class: 'quiet', onclick: () => go({ name: 'home' }, true) }, 'Back to your library') : h('button', { class: 'quiet', onclick: () => go({ name: 'settings' }) }, 'Settings'),
  )
}

/** Over the library while it is only this phone's copy. */
function offlineNotice(): HTMLElement {
  const notice = h('button', { class: 'offline', onclick: () => go({ name: 'settings' }) })
  const draw = () => {
    const { stage } = connectionState()
    notice.hidden = stage === 'connected'
    fill(notice, h('strong', {}, stageText()[0]), h('span', {}, 'You can look around. Videos play once connected.'))
  }
  stageListeners.add(draw)
  draw()
  return notice
}

function render(next: Screen): void {
  stopPairing()
  player?.stop()
  player = null
  leaveFullScreen()
  screen = next
  // The player fills the screen when the phone is turned sideways (app.css).
  document.body.dataset.screen = next.name
  stageListeners.clear()
  changeListeners.clear()
  installListeners.clear()
  coversMissing.clear()
  if (!pairing && !connectionState().sample) { pairScreen(platform, pairScreens()); return }
  if (next.name === 'settings') { renderSettings(); return }
  // A list can be shown from the phone's copy; a video needs the computer.
  if (!connected() && (next.name === 'player' || !library)) {
    show(statusScreen())
    // Drawn again only when it says something else: the connection is measured every few seconds.
    let shown = stageText().join()
    stageListeners.add(() => {
      // Back in touch: carry on where the player was, not where it was opened.
      if (connected()) { render(screen.name === 'player' ? { ...screen, startMs: null } : screen); return }
      if (stageText().join() !== shown) { shown = stageText().join(); show(statusScreen()) }
    })
    return
  }
  if (next.name === 'player') {
    // A short gap is bridged by what is buffered (StreamPlayer.reconnect); anything longer is explained.
    stageListeners.add(() => { const { stage } = connectionState(); if (stage !== 'connected' && stage !== 'connecting' && stage !== 'signaling') render(screen) })
    void renderPlayer(next)
  } else if (next.name === 'list') renderList(next.list)
  else ({ home: renderHome, library: renderLibrary, favourites: renderFavourites })[next.name]()
}

// ---------- Pairing and settings ----------

function pairScreens(): PairScreens {
  return {
    onPaired: paired => {
      void platform.save(paired.pairing)
      forgetLibrary()
      forgetHost()
      if (paired.hostName || paired.platform) rememberHost(paired.hostName || null, paired.platform)
      pairing = paired.pairing
      connectTo(pairing)
      startAtHome()
    },
    onSample: platform.sample && (() => { forgetLibrary(false); connectToSample(platform.sample!()); startAtHome() }),
    onCancel: pairing ? () => startAtHome() : undefined,
  }
}
/** Pairs with this or another computer. The pairing there is stays until a new one is made. */
function startPairing(): void { stageListeners.clear(); changeListeners.clear(); pairScreen(platform, pairScreens()) }

function startAtHome(): void {
  scrolls.clear()
  history.replaceState({ name: 'home' }, '')
  render({ name: 'home' })
}

/** Drops what is shown of a library, and the phone's copy of it. */
function forgetLibrary(copyToo = true): void {
  library = null
  catalogue = null
  starredChapters = null
  catalogueStale = true
  details.clear()
  coverCache.clear()
  for (const url of coverUrls.values()) URL.revokeObjectURL(url)
  coverUrls.clear()
  if (copyToo) void platform.cache?.clear()
}

async function unpair(): Promise<void> {
  // Tells the computer while it can. If it is away, it keeps this phone in its list until removed there.
  if (connected() && pairing?.device) await Promise.race([rpc('unpair', {}).catch(() => undefined), new Promise(resolve => setTimeout(resolve, 2000))])
  disconnect()
  pairing = null
  await platform.save(null)
  forgetLibrary()
  forgetHost()
  startAtHome()
}

/** Asks before something that can't be undone. */
function confirmSheet(title: string, detail: string, action: string, run: () => void): void {
  const close = () => backdrop.remove()
  const no = h('button', { class: 'chip', onclick: close }, 'Cancel')
  const backdrop = h('div', { class: 'guide-backdrop', onclick: (event: Event) => { if (event.target === backdrop) close() } },
    h('div', { class: 'sheet guide', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title, onkeydown: (event: KeyboardEvent) => { if (event.key === 'Escape') close() } },
      h('div', { class: 'sheet-head' }, h('span', {}, title), no),
      h('p', { class: 'guide-hint' }, detail),
      h('button', { class: 'primary', onclick: () => { close(); run() } }, action)))
  app.append(backdrop)
  no.focus({ preventScroll: true })
}

function renderSettings(): void {
  const { sample } = connectionState()
  const status = h('section', { class: 'settings-box' })
  let shown = ''
  const draw = () => {
    const [title, detail] = stageText()
    const { route, stage } = connectionState()
    const how = stage === 'connected' && route
      ? { 'local-network': 'On the same network as your computer.', direct: 'Straight to your computer over the internet.', relay: 'Through a relay.', unknown: '' }[route.route] : ''
    const text = [title, detail, how].join()
    if (text === shown) return
    shown = text
    fill(status, h('strong', {}, title), (detail || how) && h('p', {}, detail || how), ...stageActions())
  }
  if (sample) {
    fill(status, h('strong', {}, 'You are looking at a sample library'),
      h('p', {}, 'To watch your own instructionals, pair this phone with the computer they are on.'),
      h('button', { class: 'primary', onclick: () => { disconnect(); forgetLibrary(false); startAtHome() } }, 'Leave the sample'))
  } else { stageListeners.add(draw); draw() }
  const row = (text: string, action: () => void) => h('button', { class: 'settings-row', onclick: action }, text)
  show(header('Settings', () => (history.length > 1 ? history.back() : startAtHome())), h('main', { class: 'page settings' },
    status,
    !sample && h('section', {}, 
      row('Pair with another computer', startPairing),
      row('Unpair this phone', () => confirmSheet('Unpair this phone?', `It will no longer see the library on ${computer()} until you pair it again. Nothing on ${computer()} is deleted.`, 'Unpair', () => void unpair()))) || h('section'),
    h('section', { class: 'settings-about' },
      h('p', {}, link('How to use Rolla', 'https://rolla.one')),
      h('p', {}, link('Privacy', 'https://github.com/bedeho/rolla/blob/main/docs/PRIVACY.md')),
      h('p', {}, link('Source code and licences', 'https://github.com/bedeho/rolla')),
      h('p', { class: 'meta' }, `Rolla ${platform.version}${{ ios: ' for iPhone', android: ' for Android', web: ' in the browser' }[platform.kind]}. Videos stream from your own computer. There is no account, and nothing you watch is stored on a server.`)),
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
    onclick: (event: Event) => { event.stopPropagation(); const done = setFavourite(item.id, !item.favourite); redraw(); void done.catch(() => undefined).finally(redraw) },
  }, item.favourite ? '★' : '☆')
  return h('div', { class: 'card', role: 'button', tabindex: '0', onclick: open, onkeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' && event.target === event.currentTarget) open() } },
    coverBox(entry,
      share > 0 && watchedBar(share, entry.title),
      star),
    h('span', { class: 'title' }, entry.title),
    entry.instructor && h('span', { class: 'by' }, entry.instructor),
    h('span', { class: 'meta' }, [`${item.videoCount} ${item.videoCount === 1 ? 'video' : 'videos'}`, item.durationMs ? runtimeLabel(item.durationMs) : ''].filter(Boolean).join(' · ')),
  )
}

/** One to carry on with: the chapter it is at, and how far into that video. Tapping it plays from there. */
function continueCard(entry: Entry): HTMLElement {
  const { item } = entry
  const at = item.resume ?? null
  const positionMs = at?.positionMs ?? item.place?.positionMs ?? 0
  const share = at?.durationMs ? Math.min(1, positionMs / at.durationMs) : 0
  const left = at?.durationMs ? formatDuration(at.durationMs - positionMs) || 'under a minute' : ''
  const where = [at && item.videoCount > 1 ? `Video ${at.number} of ${item.videoCount}` : '', positionMs === 0 ? 'Up next' : left ? `${left} left` : `Left at ${clock(positionMs / 1000)}`].filter(Boolean).join(' · ')
  return h('button', { class: 'continue', onclick: () => openInstructional(item.id) },
    coverBox(entry),
    h('span', { class: 'continue-text' },
      h('span', { class: 'title' }, entry.title),
      (at?.chapter ?? at?.label) && h('span', { class: 'by' }, at?.chapter ?? at?.label),
      h('span', { class: 'continue-foot' },
        at?.durationMs ? h('span', { class: 'bar-track' }, h('span', { style: `width:${Math.round(share * 100)}%` })) : null,
        h('span', { class: 'meta' }, where),
      ),
    ),
  )
}

/** A row of cards to swipe through. */
function shelf(title: string, cards: HTMLElement[], options: { all?: () => void; allName?: string; wide?: boolean } = {}): HTMLElement | null {
  if (!cards.length) return null
  return h('section', { class: 'shelf' },
    h('div', { class: 'shelf-head' }, h('h2', {}, title), options.all && h('button', { class: 'more', onclick: options.all }, options.allName ?? 'See all')),
    h('div', { class: `shelf-row${options.wide ? ' wide' : ''}`, 'data-shelf': title }, ...cards),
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
  const started = group.entries.filter(entry => watchStatus(entry.item) === 'started').length
  return h('button', { class: 'group', onclick: () => go({ name: 'list', list: group.list }) },
    h('span', { class: 'group-covers' }, ...group.entries.filter(entry => entry.item.hasCover).slice(0, 3).map(entry => coverBox(entry))),
    h('span', { class: 'group-text' },
      h('span', { class: 'title' }, group.name),
      group.note && h('span', { class: 'by' }, group.note),
      h('span', { class: 'meta' }, [`${group.entries.length} ${group.entries.length === 1 ? 'instructional' : 'instructionals'}`, started ? `${started} in progress` : ''].filter(Boolean).join(' · ')),
    ),
    h('span', { class: 'chevron', 'aria-hidden': 'true' }, '›'),
  )
}

/** Each group as a row of its cards to swipe through; those with a single one share a list at the end. */
function groupShelves(groups: ReturnType<typeof groupsOf>, redraw: () => void): Array<HTMLElement | null> {
  const single = groups.filter(group => group.entries.length === 1)
  return [
    ...groups.filter(group => group.entries.length > 1).map(group =>
      shelf(group.name, group.entries.slice(0, 12).map(entry => card(entry, redraw)), { all: () => go({ name: 'list', list: group.list }), allName: `See all ${group.entries.length}` })),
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
  const change = (patch: Partial<ListChoice>) => { Object.assign(choice, patch); redraw() }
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
  const notice = h('p', { class: 'muted' }, 'Loading your library…')
  const update = () => {
    if (screen !== own) return
    if (!library) { if (body.firstChild !== notice) body.replaceChildren(notice); return }
    if (body.firstChild !== page[0]) body.replaceChildren(...page)
    draw()
  }
  show(header(title, back), offlineNotice(), h('main', { class: 'page' }, body), tabBar())
  update()
  const load = async () => {
    try {
      const result = await rpc('library', {})
      rememberHost(result.hostName, result.platform)
      if (sameData(library, result.instructionals)) return
      library = result.instructionals
      keep('library', library)
    } catch (error) {
      if (!library) { notice.className = 'error'; notice.textContent = (error as Error).message }
      return
    }
    update()
  }
  const loadCatalogue = async () => {
    if (!catalogueStale) return
    catalogueStale = false
    try {
      const result = await rpc('catalogue', {})
      if (sameData(catalogue, result)) return
      catalogue = result
      keep('catalogue', catalogue)
      catalogueUnsupported = false
    } catch (error) {
      if (/^Unknown request/.test((error as Error).message)) catalogueUnsupported = true
      else catalogueStale = true
    }
    update()
  }
  const loadStarred = async () => {
    if (own.name !== 'favourites') return
    try {
      const result = await rpc('favouriteChapters', {})
      if (sameData(starredChapters, result)) return
      starredChapters = result
      keep('starred', starredChapters)
    } catch { return }
    update()
  }
  const loadAll = () => { void load(); void loadCatalogue(); void loadStarred() }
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
  const install = installCard()
  const holder = h('div')
  const draw = () => {
    const all = entries()
    if (!all.length) { fill(holder, h('p', { class: 'muted' }, `No instructionals on ${computer()} yet.`)); return }
    const { continuing, recent } = watchShelves(all.map(entry => entry.item))
    const of = (items: PhoneInstructional[], count: number) => pick(items.slice(0, count).map(item => item.id))
    const added = all.some(entry => entry.item.addedAt) ? sortEntries(all, 'recent').slice(0, 12) : []
    const areas = catalogue ? groupsOf('area').filter(group => group.list.kind === 'area') : []
    const favourites = all.filter(entry => entry.item.favourite)
    refill(holder,
      shelf('Continue watching', of(continuing, 12).map(continueCard), { wide: true, all: continuing.length > 2 ? () => { listChoices.set('watched:', { status: 'started', sort: 'given', refine: null }); go({ name: 'list', list: { kind: 'watched', id: '' } }) } : undefined }),
      shelf('Favourites', favourites.slice(0, 12).map(entry => card(entry, draw)), { all: () => go({ name: 'favourites' }, true) }),
      shelf('Recently watched', of(recent, 12).map(entry => card(entry, draw)), { all: () => { listChoices.delete('watched:'); go({ name: 'list', list: { kind: 'watched', id: '' } }) } }),
      shelf('Recently added', added.map(entry => card(entry, draw)), { all: () => go({ name: 'list', list: { kind: 'added', id: '' } }) }),
      areas.length > 0 && h('section', { class: 'shelf' },
        h('div', { class: 'shelf-head' }, h('h2', {}, 'Techniques')),
        h('div', { class: 'chips' }, ...areas.map(area => h('button', { class: 'chip', onclick: () => go({ name: 'list', list: area.list }) }, `${area.name} ${area.entries.length}`)))),
    )
  }
  libraryPage('Rolla', undefined, [...(install ? [install] : []), holder], draw)
}

let search = ''
const GROUPING_KEY = 'rolla-library-grouping'
let grouping = (localStorage.getItem(GROUPING_KEY) ?? 'instructor') as Grouping | 'all'

function renderLibrary(): void {
  const holder = h('div')
  const input = h('input', { class: 'search', type: 'search', placeholder: 'Search titles, instructors, techniques', 'aria-label': 'Search the library', value: search, oninput: (event: Event) => { search = (event.target as HTMLInputElement).value; draw() } })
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
    const choose = (id: typeof grouping) => { grouping = id; localStorage.setItem(GROUPING_KEY, id); draw() }
    refill(holder,
      offered.length > 0 && h('div', { class: 'chips scroll', 'data-shelf': 'groupings' }, ...[...offered, { id: 'all' as const, name: 'All' }].map(item =>
        h('button', { class: `chip${item.id === (shown?.id ?? 'all') ? ' on' : ''}`, 'aria-pressed': String(item.id === (shown?.id ?? 'all')), onclick: () => choose(item.id) }, item.name))),
      catalogueUnsupported && h('p', { class: 'muted' }, `Update Rolla on ${computer()} to browse by instructor, technique and academy.`),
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
    } else if (!catalogue) refill(holder, h('p', { class: 'muted' }, 'Loading…'))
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
  libraryPage(title(), () => history.back(), [holder], draw)
}

function renderFavourites(): void {
  const holder = h('div')
  const draw = () => {
    const favourites = entries().filter(entry => entry.item.favourite)
    const byInstructional = new Map<string, PhoneFavouriteChapter[]>()
    for (const chapter of starredChapters ?? []) byInstructional.set(chapter.instructionalId, [...(byInstructional.get(chapter.instructionalId) ?? []), chapter])
    const unstar = (chapter: PhoneFavouriteChapter) => {
      starredChapters = (starredChapters ?? []).filter(item => item !== chapter)
      draw()
      void rpc('setMark', { videoId: chapter.videoId, startMs: chapter.startMs, favourite: false }).catch((error: Error) => { toast(error.message); starredChapters = [chapter, ...(starredChapters ?? [])]; draw() })
    }
    refill(holder,
      h('div', { class: 'shelf-head' }, h('h2', {}, 'Instructionals')),
      favourites.length ? h('div', { class: 'grid' }, ...favourites.map(entry => card(entry, draw))) : h('p', { class: 'muted' }, 'Tap ☆ on an instructional to keep it here.'),
      starredChapters && h('div', { class: 'shelf-head' }, h('h2', {}, 'Chapters')),
      starredChapters && !starredChapters.length && h('p', { class: 'muted' }, 'Tap ☆ on a chapter under a video to keep it here.'),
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
  private bytesWindow: Array<[number, number]> = []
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
    private handlers: { onStatus(text: string): void; onQuality(sending: PlaybackQuality): void; onStall(): void },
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
    if (this.info.durationMs) this.source.duration = this.info.durationMs / 1000
    this.buffer = this.source.addSourceBuffer(PLAYBACK_MIME)
    this.buffer.mode = 'segments'
    this.buffer.addEventListener('updateend', () => this.pump())
    await this.streamFrom(startMs)
    // Safari drops a position set before the video's first data has loaded, and starts at 0.
    if (this.video.readyState === HTMLMediaElement.HAVE_NOTHING) await new Promise(resolve => this.video.addEventListener('loadedmetadata', resolve, { once: true }))
    if (this.stopped) return
    this.video.currentTime = startMs / 1000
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

  /** Mbit/s over the last few seconds. */
  rate(): number {
    const now = performance.now()
    this.bytesWindow = this.bytesWindow.filter(([at]) => now - at < 5000)
    return (this.bytesWindow.reduce((sum, [, bytes]) => sum + bytes, 0) * 8) / 5 / 1e6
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

  /** Playback ran out of video, not because of a seek or a stream just starting. */
  private onWaiting = () => {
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
    } catch (error) {
      if (generation === this.generation) this.handlers.onStatus(`Couldn't jump there: ${(error as Error).message}`)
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
    if (!keepBefore) this.handlers.onStatus('Loading…')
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
        this.bytesWindow.push([performance.now(), bytes.byteLength])
        this.queue.push(bytes)
        this.pump()
      },
      onEnd: () => { if (generation === this.generation) { this.ended = true; this.pump() } },
      onError: message => {
        if (generation !== this.generation || this.stopped) return
        this.cut = true
        this.handlers.onStatus(connected() ? `Stopped: ${message}` : 'The connection dropped. Reconnecting…')
      },
      onStatus: status => { if (status === 'downloading') this.handlers.onStatus(`${capitalised(computer())} is downloading this video from the cloud…`) },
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
      } else this.handlers.onStatus(`Playback failed: ${(error as Error).message}`)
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

/** The player's icons, drawn: iPhone shows symbols such as ⏮ ⚙ ▶ as coloured emoji. */
const ICONS = {
  play: '<path d="M8 5v14l11-7z" class="fill"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" class="fill"/>',
  previous: '<path d="M6 5v14"/><path d="M18 5 9 12l9 7z" class="fill"/>',
  next: '<path d="M18 5v14"/><path d="M6 5l9 7-9 7z" class="fill"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
} as const
function icon(name: keyof typeof ICONS): Element {
  const holder = document.createElement('span')
  holder.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
  return holder.firstElementChild!
}

/** The app's full screen: the picture alone, sideways on a phone (app.css). */
function setFullScreen(on: boolean): void {
  document.body.classList.toggle('full', on)
  platform.fullScreen?.(on)
}
/** Whether the picture has the whole screen in the app: by its button, or because the phone is sideways (app.css). */
function fillsScreen(): boolean { return document.body.classList.contains('full') || matchMedia('(orientation: landscape) and (max-height: 600px)').matches }
function leaveFullScreen(): void { if (document.body.classList.contains('full')) setFullScreen(false) }

async function renderPlayer(target: Extract<Screen, { name: 'player' }>): Promise<void> {
  const named = library && entryOf(target.instructionalId)
  let detail = details.get(target.instructionalId)
  // Carrying on where it was left off needs the place as it is now: it may have moved on another device.
  if (!detail || target.startMs === null) {
    show(header(named?.title ?? '', () => history.back()), h('div', { class: 'player' }, h('div', { class: 'video' })), h('main', { class: 'page' }, h('p', { class: 'muted' }, 'Loading…')))
    try { detail = await rpc('instructional', { id: target.instructionalId }); details.set(detail.id, detail) } catch (error) {
      if (!detail) { if (screen === target) show(header('Rolla', () => history.back()), h('p', { class: 'page error' }, (error as Error).message)); return }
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
    else show(header(named?.title ?? detail.title, () => history.back()), h('p', { class: 'page muted' }, 'No videos in this instructional yet.'))
    return
  }
  const sections = outline(detail)
  const section = sections.find(item => item.video.id === target.videoId)
  if (!section) { history.back(); return }
  const info = section.video
  const parts = sections.flatMap(item => item.parts)
  const durationS = (info.durationMs ?? 0) / 1000
  const startMs = target.startMs ?? 0
  const playAt = (part: Part) => {
    if (part.video.id === info.id) { video.currentTime = part.startMs / 1000; void video.play().catch(() => undefined) }
    else go({ name: 'player', instructionalId: detail!.id, videoId: part.video.id, startMs: part.startMs }, true)
  }
  const currentPart = (): Part => {
    // Until the video has loaded, it is where it is about to start.
    const time = video.readyState === HTMLMediaElement.HAVE_NOTHING ? startMs / 1000 : video.currentTime
    let found = section.parts[0]
    for (const part of section.parts) if (part.startMs / 1000 <= time + 0.5) found = part
    return found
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
  const flashText = h('div', { class: 'flash', hidden: true })
  const playButton = h('button', { class: 'ov-play', 'aria-label': 'Play' }, icon('play'))
  const seek = h('input', { class: 'seek', type: 'range', min: '0', max: String(durationS || 1), step: '0.1', value: String(startMs / 1000), 'aria-label': 'Position' })
  const ticks = h('div', { class: 'ticks' }, ...(durationS ? section.parts.filter(part => part.chapter && part.startMs > 0).map(part => h('span', { style: `left:${(part.startMs / 1000 / durationS) * 100}%` })) : []))
  const bufferedBar = h('div', { class: 'buffered' })
  const timeText = h('span', { class: 'ov-time' })
  const ccButton = h('button', { class: 'ov-button cc', 'aria-label': 'Subtitles', disabled: true, title: 'Loading subtitles…' }, 'CC')
  const settingsButton = h('button', { class: 'ov-button', 'aria-label': 'Settings' }, icon('settings'))
  const fullscreenButton = h('button', { class: 'ov-button', 'aria-label': 'Full screen' }, icon('fullscreen'))
  const sheet = h('div', { class: 'sheet', hidden: true })
  const overlay = h('div', { class: 'overlay shown' },
    h('div', { class: 'ov-top' }, chapterTitle, volumeTitle),
    h('div', { class: 'ov-middle' },
      h('button', { class: 'ov-skip', 'aria-label': 'Previous chapter', onclick: (event: Event) => { event.stopPropagation(); previousChapter() } }, icon('previous')),
      h('button', { class: 'ov-skip', 'aria-label': 'Back 10 seconds', onclick: (event: Event) => { event.stopPropagation(); skip(-10) } }, '−10'),
      playButton,
      h('button', { class: 'ov-skip', 'aria-label': 'Forward 10 seconds', onclick: (event: Event) => { event.stopPropagation(); skip(10) } }, '+10'),
      h('button', { class: 'ov-skip', 'aria-label': 'Next chapter', onclick: (event: Event) => { event.stopPropagation(); nextChapter() } }, icon('next')),
    ),
    flashText,
    h('div', { class: 'ov-bottom' },
      h('div', { class: 'timeline' }, bufferedBar, ticks, seek),
      h('div', { class: 'ov-row' }, timeText, h('span', { class: 'ov-spacer' }), ccButton, settingsButton, fullscreenButton),
    ),
  )
  const playerBox = h('div', { class: 'player' }, video, overlay, subtitle)
  const statusLine = h('p', { class: 'player-status' })
  const stats = h('p', { class: 'stats' })
  const outlineView = outlineList(detail, { playing: info.id, onPick: playAt, current: () => currentPart() })

  // ----- Showing and hiding the controls -----
  let hideTimer: ReturnType<typeof setTimeout> | undefined
  const showControls = () => {
    if (platform.fullScreen) fullscreenButton.setAttribute('aria-label', fillsScreen() ? 'Leave full screen' : 'Full screen')
    overlay.classList.add('shown')
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => { if (!video.paused && sheet.hidden && !dragging) overlay.classList.remove('shown') }, 3000)
  }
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
  // "Previous" goes to the start of this chapter if more than 3 s in, else the one before, crossing
  // into the previous volume, as Rolla's own player does.
  const previousChapter = () => {
    const now = currentPart()
    const at = parts.indexOf(now)
    const goal = video.currentTime - now.startMs / 1000 > 3 || at <= 0 ? now : parts[at - 1]
    playAt(goal)
    flash(goal.title)
  }
  const nextChapter = () => {
    const after = parts[parts.indexOf(currentPart()) + 1]
    if (after) { playAt(after); flash(after.title) }
  }
  playButton.addEventListener('click', event => { event.stopPropagation(); togglePlay() })
  // Tap: show or hide the controls. Double tap on either side: back or forward 10 s.
  let lastTap = 0
  overlay.addEventListener('click', event => {
    if (event.target !== overlay && !(event.target as HTMLElement).classList.contains('ov-middle')) return
    if (!sheet.hidden) { sheet.hidden = true; return }
    const now = performance.now()
    const side = event.clientX < overlay.clientWidth / 3 ? -1 : event.clientX > (overlay.clientWidth * 2) / 3 ? 1 : 0
    if (now - lastTap < 300 && side !== 0) { skip(side * 10); lastTap = 0; return }
    lastTap = now
    if (overlay.classList.contains('shown') && !video.paused) { overlay.classList.remove('shown'); clearTimeout(hideTimer) } else showControls()
  })

  // ----- The timeline -----
  let dragging = false
  seek.addEventListener('input', () => { dragging = true; timeText.textContent = `${clock(Number(seek.value))} / ${clock(durationS)}`; showControls() })
  seek.addEventListener('change', () => { dragging = false; video.currentTime = Number(seek.value); showControls() })
  const drawTime = () => {
    const time = video.currentTime
    if (!dragging) { seek.value = String(time); timeText.textContent = `${clock(time)}${durationS ? ` / ${clock(durationS)}` : ''}` }
    seek.style.setProperty('--played', durationS ? `${Math.min(100, ((dragging ? Number(seek.value) : time) / durationS) * 100)}%` : '0%')
    let end = time
    for (let i = 0; i < video.buffered.length; i++) if (video.buffered.start(i) <= time + 0.5) end = Math.max(end, video.buffered.end(i))
    bufferedBar.style.width = durationS ? `${Math.min(100, (end / durationS) * 100)}%` : '0'
    const part = currentPart()
    chapterTitle.textContent = part.chapter ? part.title : info.title
    volumeTitle.textContent = part.chapter ? [section.label, section.label === info.title ? '' : info.title].filter(Boolean).join(' · ') : (section.label === info.title ? '' : section.label)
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
  void rpc('subtitles', { videoId: info.id }).then(cues => {
    if (player !== current) return
    subtitlesUrl = URL.createObjectURL(new Blob([webVtt(cues)], { type: 'text/vtt' }))
    trackElement.src = subtitlesUrl
    hasSubtitles = cues.length > 0
    ccButton.disabled = !hasSubtitles
    ccButton.title = hasSubtitles ? 'Subtitles' : 'This video has no transcript yet'
    applySubtitles()
  }, () => { ccButton.title = "Couldn't load the subtitles" })
  ccButton.addEventListener('click', event => {
    event.stopPropagation()
    setPreference({ subtitles: !preferences.subtitles })
    flash(preferences.subtitles ? 'Subtitles on' : 'Subtitles off')
    showControls()
  })

  // ----- Full screen: the whole page on Android and computers, the phone's own player on iPhone -----
  const fullscreenTarget = document.documentElement
  const webkitVideo = video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }
  fullscreenButton.addEventListener('click', event => {
    event.stopPropagation()
    // In the app: the page's own player over the whole screen, turned sideways, with quizzes and all.
    if (platform.fullScreen) { setFullScreen(!fillsScreen()); showControls(); return }
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => undefined); return }
    if (document.fullscreenEnabled && fullscreenTarget.requestFullscreen) {
      // Turn the picture sideways where the browser allows it (Android does, in full screen).
      void fullscreenTarget.requestFullscreen().then(() => (window.screen.orientation as unknown as { lock?: (kind: string) => Promise<void> }).lock?.('landscape')).catch(() => undefined)
    } else webkitVideo.webkitEnterFullscreen?.()
  })
  fullscreenButton.hidden = !platform.fullScreen && !(document.fullscreenEnabled && fullscreenTarget.requestFullscreen) && !webkitVideo.webkitEnterFullscreen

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
      h('div', { class: 'sheet-head' }, h('span', {}, 'Player settings'), h('button', { class: 'chip', onclick: (event: Event) => { event.stopPropagation(); sheet.hidden = true; showControls() } }, 'Done')),
      chips('Speed', PLAYBACK_RATES.map((rate): [number, string] => [rate, rateLabel(rate)]), preferences.rate, rate => { setPreference({ rate }); flash(rateLabel(rate)) }),
      chips('Quality', qualities, choice, value => {
        choice = value
        localStorage.setItem(QUALITY_KEY, choice)
        lastSwitch = performance.now()
        if (wanted() !== current.requested) current.switchTo(wanted(), 'soon')
      }),
      chips<PlayerPreferences['subtitleSize']>('Subtitles', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], preferences.subtitleSize, size => setPreference({ subtitleSize: size })),
      // Questions while watching, for this instructional: off, or one of the two modes.
      chips<'off' | WatchQuizMode>('Quiz', [['off', 'Off'], ['chapter', 'After each chapter'], ['random', 'At random moments']], !quizSetting ? null as never : quizSetting.enabled ? quizSetting.mode : 'off', setQuiz),
      h('div', { class: 'sheet-row' }, h('span', { class: 'sheet-label' }),
        h('div', { class: 'sheet-note' },
          quizSetting?.enabled && h('span', { class: quizAsked && quizNeedsAttention(quizVideo) ? 'quiz-stuck' : '' }, !quizAsked ? 'Questions come up as you watch.' : quizStuckLabel(quizVideo) ?? quizStatusText(quizVideo)),
          h('button', { class: 'chip', onclick: (event: Event) => { event.stopPropagation(); showResults() } }, 'Results and what to review'))),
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
    quizAsked = true
    void rpc('quiz', { videoId: info.id }).then(result => { if (player === current) { quizVideo = result; settingsButton.classList.toggle('quiz-stuck', Boolean(quizSetting?.enabled) && quizNeedsAttention(quizVideo)); if (!sheet.hidden) drawSheet() } }, () => undefined)
  }
  const loadQuizSetting = () => rpc('quizSetting', { instructionalId: detail!.id }).then(saved => {
    if (player !== current) return
    quizSetting = saved
    if (!sheet.hidden) drawSheet()
    if (saved.enabled && (quizAsked || !video.paused)) loadQuiz()
  }, () => undefined)
  void loadQuizSetting()
  changeListeners.add(event => { if (event.what === 'quiz' && (!event.instructionalId || event.instructionalId === detail!.id)) void loadQuizSetting() })
  const setQuiz = (value: 'off' | WatchQuizMode) => {
    const patch = value === 'off' ? { enabled: false } : { enabled: true, mode: value }
    if (quizSetting) quizSetting = { ...quizSetting, ...patch }
    void rpc('setQuizSetting', { instructionalId: detail!.id, ...patch }).then(saved => { quizSetting = saved; if (saved.enabled && !video.paused) loadQuiz() }, () => void loadQuizSetting())
  }
  // Over the whole page, not the picture: upright, the picture is too short for a question.
  const openModal = (content: HTMLElement) => {
    modal?.remove()
    modal = h('div', { class: 'quiz-modal', role: 'dialog', 'aria-modal': 'true' }, content)
    app.append(modal)
  }
  const closeModal = () => { modal?.remove(); modal = null }
  const goTo = (videoId: string, positionMs: number) => {
    if (videoId === info.id) { video.currentTime = positionMs / 1000; void video.play().catch(() => undefined) }
    else go({ name: 'player', instructionalId: detail!.id, videoId, startMs: positionMs }, true)
  }
  const ask = (question: WatchQuizQuestion) => {
    const choices = shuffledChoices(question)
    let chosen: number | null = null
    const card = h('div', { class: 'quiz-card' })
    const answer = (choice: number | null) => {
      const result = quizResult(question, choice)
      if (quizVideo) quizVideo = { ...quizVideo, questions: withAnswer(quizVideo.questions, question.id, result, Date.now()) }
      void rpc('quizAnswer', { questionId: question.id, choice }).catch(() => undefined)
    }
    const close = (then: 'continue' | 'rewatch') => {
      const ended = endPending
      endPending = false
      closeModal()
      if (then === 'rewatch') goTo(info.id, rewatchMs(question))
      else if (ended) { const after = sections[section.index + 1]; if (after) go({ name: 'player', instructionalId: detail!.id, videoId: after.video.id, startMs: 0 }, true) }
      else void video.play().catch(() => undefined)
    }
    const draw = () => {
      const answered = chosen !== null
      const correct = chosen === question.correctIndex
      fill(card,
        h('div', { class: 'quiz-head' }, h('span', { class: 'quiz-kicker' }, 'Quick check'), h('span', { class: 'quiz-where' }, question.segmentTitle)),
        h('h3', {}, question.prompt),
        h('div', { class: 'quiz-choices' }, ...choices.map((choice, position) => {
          const state = !answered ? '' : choice.index === question.correctIndex ? ' correct' : choice.index === chosen ? ' wrong' : ' dim'
          const mark = answered && choice.index === question.correctIndex ? '✓' : answered && choice.index === chosen ? '✕' : String(position + 1)
          return h('button', { class: `quiz-choice${state}`, disabled: answered, onclick: () => { if (chosen !== null) return; chosen = choice.index; answer(choice.index); draw() } },
            h('span', { class: 'quiz-key' }, mark), h('span', {}, choice.text))
        })),
        answered && h('p', { class: `quiz-verdict ${correct ? 'correct' : 'wrong'}` }, h('strong', {}, correct ? 'That’s it. ' : 'Not quite. '), question.explanation),
        answered
          ? h('div', { class: 'quiz-actions' },
            h('button', { class: `quiz-action${correct ? '' : ' main'}`, onclick: () => close('rewatch') }, '↺ Watch that part again'),
            h('button', { class: `quiz-action${correct ? ' main' : ''}`, onclick: () => close('continue') }, 'Continue'))
          : h('div', { class: 'quiz-actions' }, h('button', { class: 'quiz-action', onclick: () => { answer(null); close('continue') } }, 'Skip')),
      )
    }
    draw()
    openModal(card)
  }
  /** Playback reached `atMs`: puts a question when one is due, pausing the video. Not in the phone's own full-screen player or picture in picture, where the page can't show it. */
  const askAt = (atMs: number): boolean => {
    if (modal) return false
    const usable = quizSetting?.enabled === true && !nativeView
    const question = scheduler.progress(atMs, { mode: quizSetting?.mode ?? 'chapter', questions: usable ? quizVideo?.questions ?? [] : [], durationMs: info.durationMs, now: Date.now() })
    if (!question) return false
    video.pause()
    sheet.hidden = true
    ask(question)
    return true
  }
  const showResults = () => {
    sheet.hidden = true
    video.pause()
    const card = h('div', { class: 'quiz-card' }, h('p', { class: 'muted' }, 'Loading…'))
    const head = h('div', { class: 'quiz-head' }, h('strong', {}, 'Quiz results'), h('span', { class: 'ov-spacer' }), h('button', { class: 'chip', onclick: closeModal }, 'Done'))
    openModal(card)
    const labels = { correct: 'Right', wrong: 'Missed', skipped: 'Skipped' }
    const row = (entry: QuizSegmentResult, review: boolean) =>
      h('button', { class: 'quiz-row', onclick: () => { closeModal(); goTo(entry.videoId, review ? entry.rewatchMs : entry.startMs) } },
        h('span', { class: `quiz-mark ${entry.last}` }, labels[entry.last]),
        h('span', { class: 'quiz-row-text' },
          h('strong', {}, entry.title),
          h('small', {}, [entry.videoLabel, review ? `${entry.concept} · from ${quizClock(entry.rewatchMs)}` : `${entry.correct} of ${entry.asked} right`].filter(Boolean).join(' · '))))
    void rpc('quizResults', { instructionalId: detail!.id }).then(results => {
      fill(card,
        head,
        results.asked > 0 && h('p', { class: 'quiz-score' }, h('b', {}, String(results.correct)), ` of ${results.correct + results.wrong} right${results.skipped ? ` · ${results.skipped} skipped` : ''}`),
        h('p', { class: 'quiz-advice' }, results.advice),
        results.review.length > 0 && h('h4', {}, 'Watch again'),
        ...results.review.map(entry => row(entry, true)),
        results.segments.length > 0 && h('h4', {}, 'Every part you were asked about'),
        ...results.segments.map(entry => row(entry, false)),
      )
    }, (error: Error) => card.replaceChildren(head, h('p', { class: 'error' }, error.message)))
  }

  // ----- About the instructional: which video this is, its star, how far along it is, its labels -----
  const about = h('section', { class: 'about' })
  const drawAbout = () => {
    const { videos, favourite } = detail!
    const total = videos.reduce((sum, video) => sum + (video.durationMs ?? 0), 0)
    const watched = videos.reduce((sum, video) => sum + watchedTotal(video.watched, video.durationMs), 0)
    const share = total ? Math.min(1, watched / total) : 0
    const labels = entryOf(detail!.id)?.labels ?? []
    const chips = [...labels.filter(label => label.kind !== 'technique'), ...labels.filter(label => label.kind === 'technique').slice(0, 5)]
    fill(about,
      h('div', { class: 'about-head' },
        h('div', { class: 'about-text' },
          h('h2', { class: 'video-title' }, section.label),
          h('p', { class: 'meta' }, [videos.length > 1 ? `Video ${section.index + 1} of ${videos.length}` : '', displayTitle(detail!.title).instructor ?? '', formatDuration(total)].filter(Boolean).join(' · '))),
        h('button', {
          class: `star big${favourite ? ' on' : ''}`, 'aria-label': favourite ? 'Remove from favourites' : 'Add to favourites', 'aria-pressed': String(favourite),
          onclick: () => { const done = setFavourite(detail!.id, !favourite); detail!.favourite = !favourite; drawAbout(); void done.catch(() => { detail!.favourite = favourite }).finally(drawAbout) },
        }, favourite ? '★' : '☆')),
      h('span', { class: 'bar-track', role: 'progressbar', 'aria-label': `Watched ${Math.round(share * 100)}% of ${displayTitle(detail!.title).title}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(share * 100)) }, h('span', { style: `width:${share > 0 ? Math.max(1, Math.round(share * 100)) : 0}%` })),
      chips.length > 0 && h('div', { class: 'chips scroll' }, ...chips.map(label => h('button', { class: 'chip', onclick: () => go({ name: 'list', list: { kind: 'label', id: label.id } }) }, label.name))),
    )
  }
  drawAbout()
  outlineView.redraw()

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
    header(displayTitle(detail.title).title, () => history.back()),
    playerBox,
    // Beside the picture, not in it: inside, iPhones cut the sheet off at the picture's edge.
    sheet,
    h('main', { class: 'page player-page' },
      about,
      statusLine,
      outlineView.element,
      stats,
    ),
  )

  const current: StreamPlayer = new StreamPlayer(video, info, wanted(), {
    onStatus: text => { statusLine.textContent = text },
    onQuality: () => { if (!sheet.hidden) drawSheet() },
    onStall: () => {
      if (choice === 'auto') autoStep(-1, 'now')
      else if (choice !== offered()[0]) statusLine.textContent = `The connection can't keep up with ${qualityLabel(choice)}. Try Auto or a lower quality.`
    },
  })
  player = current
  stageListeners.add(() => { if (connected()) current.reconnect() })
  const applyRate = () => { video.playbackRate = preferences.rate; video.defaultPlaybackRate = preferences.rate }
  applyRate()
  // Settings changed here or on another device.
  const onPreferences = () => { applyRate(); applySubtitles(); if (!sheet.hidden) drawSheet() }
  preferenceListeners.add(onPreferences)
  void rpc('playback', { videoId: info.id }).then(result => { options = result; if (!sheet.hidden) drawSheet() }).catch(() => undefined)
  video.addEventListener('play', () => { platform.keepAwake?.(true); playButton.replaceChildren(icon('pause')); playButton.setAttribute('aria-label', 'Pause'); showControls(); if (!quizAsked) loadQuiz() })
  video.addEventListener('pause', () => { platform.keepAwake?.(false); playButton.replaceChildren(icon('play')); playButton.setAttribute('aria-label', 'Play'); overlay.classList.add('shown'); clearTimeout(hideTimer) })
  // A new stream after a seek or a quality switch resets the speed in some browsers.
  video.addEventListener('ratechange', () => { if (Math.abs(video.playbackRate - preferences.rate) > 0.001 && video.playbackRate === 1) applyRate() })
  drawTime()
  await current.start(startMs)
  applyRate()
  void video.play().catch(() => undefined)


  // ----- What was watched, and where: shared with Rolla on the computer -----
  let rangeStart: number | null = null
  let last = video.currentTime
  const flush = () => {
    if (rangeStart !== null && last - rangeStart > 1) void rpc('record', { videoId: info.id, startMs: Math.round(rangeStart * 1000), endMs: Math.round(last * 1000) }).catch(() => undefined)
    rangeStart = null
  }
  let lastPlaceSaved = 0
  // Once the player or the page is closing, the browser resets the video to the start and fires a
  // last "pause": saving then would put the place back to 0.
  let closing = false
  const savePlace = (positionS = video.currentTime) => {
    if (closing || player !== current || video.readyState === HTMLMediaElement.HAVE_NOTHING) return
    lastPlaceSaved = performance.now()
    void rpc('place', { instructionalId: detail!.id, videoId: info.id, positionMs: Math.round(positionS * 1000) }).catch(() => undefined)
  }
  video.addEventListener('timeupdate', () => {
    const time = video.currentTime
    if (!video.paused && !video.seeking) {
      if (rangeStart === null || Math.abs(time - last) > 2) { flush(); rangeStart = time }
      last = time
      if (time - rangeStart > 30) { flush(); rangeStart = time }
      if (performance.now() - lastPlaceSaved > 5000) savePlace()
      if (!video.ended) askAt(time * 1000)
    }
    drawTime()
    outlineView.markCurrent()
  })
  video.addEventListener('pause', () => { flush(); savePlace() })
  video.addEventListener('seeking', flush)
  video.addEventListener('seeked', () => savePlace())
  // At the end, the next volume starts by itself, as in Rolla's own player.
  video.addEventListener('ended', () => {
    flush()
    savePlace(durationS || video.currentTime)
    // A stream that ends a little before the video's stated length would pass its last question by.
    if (askAt(Math.max(video.currentTime, durationS) * 1000)) { endPending = true; return }
    const after = sections[section.index + 1]
    if (after && player === current) go({ name: 'player', instructionalId: detail!.id, videoId: after.video.id, startMs: 0 }, true)
  })
  window.addEventListener('pagehide', () => { flush(); savePlace(); closing = true }, { once: true })
  // Back from the browser's page cache: carry on saving.
  window.addEventListener('pageshow', event => { if (event.persisted) closing = false })

  // Marks, stars and what was watched, changed here or on another device: show them under the player.
  const reload = throttled(() => {
    void rpc('instructional', { id: detail!.id }).then(fresh => {
      details.set(fresh.id, fresh)
      if (player !== current) return
      detail!.marks = fresh.marks
      detail!.favourite = fresh.favourite
      for (const video of detail!.videos) video.watched = fresh.videos.find(item => item.id === video.id)?.watched ?? video.watched
      outlineView.redraw()
      drawAbout()
    }).catch(() => undefined)
  }, 3000)
  changeListeners.add(event => { if ((event.what === 'marks' || event.what === 'favourites' || event.what === 'watch') && (!event.instructionalId || event.instructionalId === detail!.id)) reload() })

  const tick = setInterval(() => {
    if (player !== current) { clearInterval(tick); if (!player) platform.keepAwake?.(false); preferenceListeners.delete(onPreferences); flush(); if (subtitlesUrl) URL.revokeObjectURL(subtitlesUrl); return }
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
    const { route } = connectionState()
    const made = sending ? `${qualityLabel(sending)}${sending !== 'original' && options?.encoders[sending] ? ` by ${options.encoders[sending]}` : ''}` : ''
    stats.textContent = [routeLabel(), made, `${current.rate().toFixed(1)} Mbit/s`, throughput !== null ? `can do ${(throughput / 1000).toFixed(1)}` : '', `${Math.round(current.bufferedAhead())} s buffered`, route ? `${route.local ?? '?'}→${route.remote ?? '?'} ${route.protocol ?? ''}` : ''].filter(Boolean).join(' · ')
  }, 1000)
  showControls()
}

// ---------- Start ----------

/** A pairing link opened while Rolla is running, or that opened it. */
export function openLink(text: string): void { stageListeners.clear(); changeListeners.clear(); openPairingLink(platform, pairScreens(), text) }

/** Starts Rolla, with this phone's pairing if it has one. linkOpened: a pairing link opened it. */
export async function start(on: Platform, saved: PhonePairing | null, linkOpened: string | null = null): Promise<void> {
  platform = on
  pairing = saved
  if (platform.kind === 'web' && !fromHomeScreen) guide = homeScreenGuide(navigator.userAgent, navigator.maxTouchPoints)
  setUpConnection(platform)
  onConnected(() => { catalogueStale = true; void loadPreferences() })
  onEvent(changed)
  // After a reload (phones reload pages left in the background), the screen it was on, and the
  // player where the instructional was left off rather than where it was opened.
  const before = screenFrom(history.state)
  screen = before.name === 'player' ? { ...before, startMs: null } : before
  history.replaceState(screen, '')
  if (pairing) {
    connectTo(pairing)
    ;[library, catalogue, starredChapters] = await Promise.all([kept<PhoneInstructional[]>('library'), kept<PhoneCatalogue>('catalogue'), kept<PhoneFavouriteChapter[]>('starred')])
  }
  if (linkOpened) openLink(linkOpened)
  else render(screen)
}
