// How far into the whole instructional someone is, and what comes next: the pieces the player shows it
// with, upright, sideways and over a question (app.ts). What they say is worked out in
// src/shared/watch-path.ts, as for Rolla's own player.
import {
  finishLine, groupOf, lengthLabel, partKey, partLength, pathBlocks, pathCaption, stillAt, wholeCaption,
  type PathFinish, type PathGroup, type PathPart,
} from '../../src/shared/watch-path'
import { connectionState, openMedia } from './connection'
import { fill, h, icon } from './dom'

export interface PathState { groups: PathGroup[]; now: PathPart | null; done(part: PathPart): boolean }

// ---------- Pictures of what comes next ----------

const KEPT_PICTURES = 40
const RETRY_PICTURE_MS = 60_000
const pictures = new Map<string, Promise<string | null>>()
/** A picture of a part, from the computer: from inside it, or at `atMs`. None when it can't make one: Rolla 0.3.13 and older don't. */
export function still(part: PathPart, atMs = stillAt(part)): Promise<string | null> {
  const key = `${part.videoId}:${atMs}`
  const kept = pictures.get(key)
  if (kept) return kept
  const picture = new Promise<string | null>(resolve => {
    const bytes: ArrayBuffer[] = []
    openMedia({ kind: 'still', videoId: part.videoId, atMs }, {
      initialCredit: 4 * 1024 * 1024,
      onBytes: part => bytes.push(part),
      onEnd: () => resolve(bytes.length ? URL.createObjectURL(new Blob(bytes, { type: 'image/jpeg' })) : null),
      // Asked for again later: the connection may be back by then, or the drive with the video.
      onError: () => { setTimeout(() => pictures.delete(key), connectionState().stage === 'connected' ? RETRY_PICTURE_MS : 0); resolve(null) },
    })
  })
  pictures.set(key, picture)
  if (pictures.size > KEPT_PICTURES) {
    const [oldest, old] = pictures.entries().next().value!
    pictures.delete(oldest)
    void old.then(url => { if (url) URL.revokeObjectURL(url) })
  }
  return picture
}
/** Its place is kept while it is on its way, and given up if there is none. */
function stillBox(part: PathPart): HTMLElement {
  const box = h('span', { class: 'still' })
  void still(part).then(url => {
    if (!url) { box.remove(); return }
    box.append(h('img', { alt: '', src: url, onload: (event: Event) => (event.target as HTMLElement).classList.add('loaded') }))
  })
  return box
}

/** What comes next: its picture, how long it is, its name and what it is about. */
export function nextUp(part: PathPart, idea: string): { element: HTMLElement; eyebrow: HTMLElement } {
  const eyebrow = h('span', { class: 'next-when' }, nextLabel(part))
  return { eyebrow, element: h('span', { class: 'next-up' }, stillBox(part), h('span', { class: 'next-text' }, eyebrow, ' ', h('strong', {}, part.title), idea && ' ', idea && h('span', { class: 'idea' }, idea))) }
}
export const nextLabel = (part: PathPart): string => ['Next', lengthLabel(partLength(part))].filter(Boolean).join(', ')

/** A ring that empties over the last seconds. `left`: how much of it is still there, from 0 to 1. */
export function countdownRing(left: number): Element {
  const holder = document.createElement('span')
  holder.innerHTML = `<svg class="countdown" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="6" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${1 - left}"/></svg>`
  return holder.firstElementChild!
}

// ---------- The blocks ----------

export interface BlocksRow { element: HTMLElement; draw(state: PathState, answered?: PathPart | null): void }
/** A block for each part, fitted to the width it gets. `answered`: a part just answered right, which gets a tick. */
export function blocksRow(size: 'page' | 'plate' | 'card'): BlocksRow {
  const element = h('div', { class: `blocks on-${size}`, 'aria-hidden': 'true' })
  let redraw: (() => void) | null = null
  let width = 0
  // Also draws it first, once it is on the page.
  new ResizeObserver(() => { if (element.clientWidth !== width) redraw?.() }).observe(element)
  return {
    element,
    draw: (state, answered = null) => {
      redraw = () => {
        width = element.clientWidth
        if (!width) return
        const row = pathBlocks(state.groups, state.now, state.done, width)
        element.style.setProperty('--gap', `${row.gap}px`)
        element.style.setProperty('--group-gap', `${row.groupGap}px`)
        element.replaceChildren(...row.groups.map(group => h('span', {
          class: 'block-group',
          style: group.folded ? `flex: none; width: ${row.foldedWidth}px` : `flex: ${group.blocks.length} 1 ${(group.blocks.length - 1) * row.gap}px`,
        }, ...group.blocks.map(block => h('i', {
          class: `block ${block.state}`,
          style: block.state === 'later' && block.share > 0 ? `--share: ${Math.round(block.share * 100)}%` : undefined,
        }, answered && block.part && partKey(block.part) === partKey(answered) && tick())))))
      }
      redraw()
    },
  }
}
function tick(): Element {
  const holder = document.createElement('span')
  holder.innerHTML = '<svg class="tick" viewBox="0 0 48 48"><g class="burst"><path d="M24 2v6M24 40v6M4.9 13l5.2 3M37.9 32l5.2 3M4.9 35l5.2-3M37.9 16l5.2-3"/></g><g class="badge"><circle cx="24" cy="24" r="14"/><path d="M17.5 24.5l4.5 4.5 8.5-9"/></g></svg>'
  return holder.firstElementChild!
}

/** Blocks with the words under them: where, and how much of it is done. */
export function progressLine(size: 'page' | 'plate'): { elements: HTMLElement[]; draw(state: PathState): void } {
  const row = blocksRow(size)
  const words = h('p', { class: 'path-words' })
  return {
    elements: [row.element, words],
    draw: state => {
      row.draw(state)
      const { where, progress } = pathCaption(state.groups, groupOf(state.groups, state.now), state.done)
      fill(words, h('b', {}, where), progress && h('span', {}, progress))
    },
  }
}

// ---------- The end of a volume ----------

const COUNTDOWN_MS = 10_000

/** Over the player when a volume, or the whole instructional, is done. The next volume starts by itself. */
export function finishPage(finish: PathFinish, state: PathState, on: { again(): void; next(): void; back(): void }): { element: HTMLElement; stop(): void } {
  const line = h('div', { class: 'finish-line' })
  const whole = blocksRow('plate')
  const drawLine = () => {
    const { clientWidth: width, clientHeight: height } = line
    if (!width || !height) return
    // It draws itself once, not again when the phone is turned.
    line.classList.toggle('drawn', line.childElementCount > 0)
    const { points, path, radius, stroke, ...size } = finishLine(finish.states.length, width, height, false)
    const mark = (position: number) => {
      const [x, y] = points[position], got = finish.states[position]
      const open = got === 'missed' || got === 'later'
      const check = `<path class="mark" transform="translate(${x} ${y}) scale(${radius / 14})" d="M-6 .5l4 4 8-8.5"/>`
      return `<g class="stop ${got}" style="--at: ${Math.round((position / finish.states.length) * 900)}ms"><circle cx="${x}" cy="${y}" r="${open ? radius - 2 : radius}"/>${open ? '' : check}</g>`
    }
    line.innerHTML = `<svg width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}" aria-hidden="true"><path class="way" pathLength="1" stroke-width="${stroke}" d="${path}"/>${points.map((_, position) => mark(position)).join('')}</svg>`
  }
  new ResizeObserver(drawLine).observe(line)
  const again = finish.againLabel && h('button', { class: `finish-button${finish.next ? '' : ' main'}`, onclick: on.again }, [finish.againLabel, lengthLabel(finish.againMs)].filter(Boolean).join(', '))
  const ring = countdownRing(1)
  const next = finish.nextLabel && h('button', { class: 'finish-button main', onclick: on.next }, ring as HTMLElement, finish.nextLabel)
  const back = h('button', { class: `finish-button${finish.next && again ? ' plain' : again || next ? '' : ' main'}`, onclick: on.back }, 'Back to your library')
  const element = h('section', { class: 'finish', 'aria-label': finish.title },
    h('header', { class: 'finish-head' }, h('h2', {}, finish.title), h('p', {}, finish.score)),
    line,
    state.groups.length > 1 && h('div', { class: 'finish-whole' }, whole.element, h('p', { class: 'path-words' }, h('b', {}, 'The whole instructional'), h('span', {}, wholeCaption(state.groups, state.done)))),
    h('div', { class: 'finish-buttons' }, next, again, back))
  whole.draw({ ...state, now: null })
  // Any touch means someone is looking around: then it waits to be told.
  let started = performance.now()
  const stop = () => { clearInterval(timer); ring.remove() }
  const timer = setInterval(() => {
    if (!element.isConnected) { stop(); return }
    if (document.hidden) { started = performance.now(); return }
    const left = 1 - (performance.now() - started) / COUNTDOWN_MS
    if (left <= 0) { stop(); on.next(); return }
    ring.lastElementChild!.setAttribute('stroke-dashoffset', String(1 - left))
  }, 200)
  if (!next) stop()
  element.addEventListener('pointerdown', stop)
  return { element, stop }
}

/** The mark on a part's row: done, playing, or still to come. */
export const statusMark = (state: 'done' | 'now' | 'later'): Element | null => (state === 'later' ? null : icon(state === 'done' ? 'check' : 'play'))
