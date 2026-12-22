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
export function show(...nodes: Node[]): void { app.replaceChildren(...nodes) }
/** A link that opens outside Rolla. */
export const link = (text: string, href: string): HTMLElement => h('a', { class: 'link', href, target: '_blank', rel: 'noreferrer' }, text)

let toastTimer: ReturnType<typeof setTimeout> | undefined
/** A short message at the bottom of the screen. */
export function toast(text: string): void {
  document.querySelector('.toast')?.remove()
  clearTimeout(toastTimer)
  const element = h('div', { class: 'toast', role: 'status' }, text)
  document.body.append(element)
  toastTimer = setTimeout(() => element.remove(), 4000)
}
