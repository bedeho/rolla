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
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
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
