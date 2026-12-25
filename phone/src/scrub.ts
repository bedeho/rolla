// The moment under the finger while the timeline is dragged: its picture, from the computer
// (src/shared/timeline-preview.ts), with the chapter and the time under it. The sheets are kept
// while the video is open, not on the phone.
import { PreviewStore, type PreviewImage, type PreviewRequest } from '../../src/shared/timeline-preview'
import { openMedia } from './connection'
import { h } from './dom'

/** More than any sheet, so the computer sends it in one go. */
const SHEET_CREDIT = 2 * 1024 * 1024

/** A picture from the computer. None when it hasn't one yet, or when it runs Rolla 0.3.16 or older. */
function load(videoId: string, request: PreviewRequest): Promise<PreviewImage | null> {
  return new Promise(resolve => {
    const bytes: ArrayBuffer[] = []
    openMedia({ kind: 'preview', videoId, ...request }, {
      initialCredit: SHEET_CREDIT,
      onBytes: part => bytes.push(part),
      onEnd: () => {
        const url = URL.createObjectURL(new Blob(bytes, { type: 'image/jpeg' }))
        const image = new Image()
        image.onload = () => resolve({ url, width: image.naturalWidth, height: image.naturalHeight })
        image.onerror = () => { URL.revokeObjectURL(url); resolve(null) }
        image.src = url
      },
      onError: () => resolve(null),
    })
  })
}

export interface Scrub { element: HTMLElement; show(atMs: number, title: string, time: string): void; hide(): void; close(): void }

export function scrubPreview(videoId: string, durationMs: number): Scrub {
  const picture = h('div', { class: 'scrub-picture', hidden: true })
  const name = h('span')
  const clock = h('time')
  const element = h('div', { class: 'scrub', hidden: true, 'aria-hidden': 'true' }, picture, h('div', { class: 'scrub-text' }, name, clock))
  let at: number | null = null
  const draw = () => {
    if (at === null) return
    const shown = store.at(at)
    picture.hidden = shown === null
    if (shown === null) return
    picture.style.setProperty('--ratio', String(shown === 'loading' ? 16 / 9 : shown.ratio))
    picture.style.backgroundImage = shown === 'loading' ? '' : `url("${shown.url}")`
    if (shown !== 'loading') { picture.style.backgroundSize = shown.size; picture.style.backgroundPosition = shown.position }
  }
  const store = new PreviewStore({ durationMs, load: request => load(videoId, request), onChange: draw, release: image => URL.revokeObjectURL(image.url) })
  return {
    element,
    show(atMs, title, time) {
      at = atMs
      element.style.setProperty('--at', `${durationMs ? Math.min(100, (atMs / durationMs) * 100) : 0}%`)
      name.textContent = title
      name.hidden = !title
      clock.textContent = time
      element.hidden = false
      draw()
    },
    hide() { at = null; element.hidden = true },
    close: () => store.close(),
  }
}
