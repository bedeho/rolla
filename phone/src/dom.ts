// Small DOM helpers.

export type Child = Node | string | null | undefined | false
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value as EventListener)
    else if (key === 'class') element.className = String(value)
    else if (key in element && key !== 'list') (element as unknown as Record<string, unknown>)[key] = value
    else element.setAttribute(key, String(value))
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child)
  return element
}
/** Replaces an element's children, leaving out the ones that are absent. */
export function fill(element: HTMLElement, ...children: Child[]): void {
  element.replaceChildren(...children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false))
}
export const app = document.getElementById('app')!
/** How the next screen comes in (app.css): from the right, from the left, faded in, or as it is. */
export type Entrance = 'forward' | 'back' | 'fade' | 'none'
let entrance: Entrance = 'fade'
export function enterAs(next: Entrance): void { entrance = next }
export function show(...nodes: Node[]): void {
  app.dataset.enter = entrance
  entrance = 'fade'
  app.replaceChildren(...nodes)
}
/** A link that opens outside Rolla. */
export const link = (text: string, href: string): HTMLElement => h('a', { class: 'link', href, target: '_blank', rel: 'noreferrer' }, text)

/** The player's icons, drawn: iPhone shows symbols such as ⏮ ⚙ ▶ as coloured emoji. */
const ICONS = {
  play: '<path d="M8 5v14l11-7z" class="fill"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" class="fill"/>',
  previous: '<path d="M6 5v14"/><path d="M18 5 9 12l9 7z" class="fill"/>',
  next: '<path d="M18 5v14"/><path d="M6 5l9 7-9 7z" class="fill"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  onward: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 12h8"/>',
  keyboard: '<rect width="20" height="14" x="2" y="5" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 15h8"/>',
  person: '<circle cx="12" cy="8" r="4.5"/><path d="M20 20.5a8 8 0 0 0-16 0"/>',
  computer: '<rect width="18" height="12" x="3" y="4" rx="2"/><path d="M2 20h20"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
  'wifi-off': '<path d="M4 4l16 16M12 20h.01M8.5 16.5a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.7M2 8.8a15 15 0 0 1 4.2-2.6M10.7 5.1A15 15 0 0 1 22 8.8M16.9 11.4a10 10 0 0 1 2.1 1.5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15zM10 21h4"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/>',
} as const
export type IconName = keyof typeof ICONS
export function icon(name: keyof typeof ICONS): Element {
  const holder = document.createElement('span')
  holder.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`
  return holder.firstElementChild!
}

// ---------- Waiting, and what went wrong ----------

export const spinner = (): HTMLElement => h('span', { class: 'spinner', role: 'progressbar', 'aria-label': 'Loading' })
const placeholders = (kind: string, count: number, ...parts: string[]): HTMLElement =>
  h('div', { class: `skeleton ${kind}`, role: 'status', 'aria-label': 'Loading' }, ...Array.from({ length: count }, () => h('span', {}, ...parts.map(part => h('i', { class: part })))))
/** The shape of the cards, or of the rows, that are on their way. */
export const skeletonCards = (): HTMLElement => placeholders('grid', 9, 'cover-box', 'line', 'line short')
export const skeletonRows = (count: number): HTMLElement => placeholders('rows', count, 'dot', 'line')
/** What went wrong, and a way to try again. */
export const problem = (text: string, again: () => void): HTMLElement =>
  h('div', { class: 'problem', role: 'alert' }, h('p', { class: 'error' }, text), h('button', { class: 'quiet', onclick: again }, 'Try again'))

// ---------- Motion ----------

/** The person asked their phone for less motion. */
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches
/** Takes away something that lies over the page, once it has faded out. */
export function leave(element: Element): void {
  element.classList.add('leaving')
  setTimeout(() => element.remove(), 180)
}
/** Opens or closes a part of the page. */
export async function slide(element: HTMLElement, open: boolean): Promise<void> {
  if (calm()) return
  const frames = [{ height: '0px', opacity: 0 }, { height: `${element.scrollHeight}px`, opacity: 1 }]
  element.style.overflow = 'hidden'
  await element.animate(open ? frames : frames.reverse(), { duration: 200, easing: 'ease-out' }).finished.catch(() => undefined)
  element.style.overflow = ''
}
/** Fades from what is shown to what the change makes of it, where the phone can. */
export function smoothly(change: () => void): void {
  if (calm() || typeof document.startViewTransition !== 'function') { change(); return }
  const transition = document.startViewTransition(change)
  // Cut short by the next one.
  for (const part of [transition.ready, transition.finished]) part.catch(() => undefined)
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
/** A short message at the bottom of the screen. */
export function toast(text: string): void {
  document.querySelectorAll('.toast').forEach(leave)
  clearTimeout(toastTimer)
  const element = h('div', { class: 'toast', role: 'status' }, text)
  document.body.append(element)
  toastTimer = setTimeout(() => leave(element), 4000)
}
