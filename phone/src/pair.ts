// The screens that pair this phone with a computer: scan the code Rolla shows there, or type it and
// compare a number. In the app there is also a sample library, for anyone without a computer to hand.
import { formatMatchingNumber, readPairingCode, readPairingLink, roomForSecret, type PairingLink } from '../../src/shared/phone-pairing'
import { serverStatus } from './connection'
import { h, link, show, type Child } from './dom'
import { pairWith, type Paired } from './pair-link'
import type { Platform } from './platform'

export interface PairScreens {
  /** What to do with a new pairing. */
  onPaired(paired: Paired): void
  onSample?: () => void
  /** Leave, when there is something to go back to. */
  onCancel?: () => void
}

let running: AbortController | null = null
/** Ends pairing that is under way: another screen took over. */
export function stopPairing(): void { running?.abort(); running = null }

const page = (title: string, ...children: Child[]) => show(h('div', { class: 'status pair' }, h('img', { class: 'status-mark', src: 'icon.svg', alt: '' }), h('h2', {}, title), ...children))
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function pairScreen(platform: Platform, screens: PairScreens, problem = ''): void {
  stopPairing()
  document.body.dataset.screen = 'pair'
  const scan = async () => {
    try {
      const result = await platform.scan!()
      if ('text' in result) openPairingLink(platform, screens, result.text)
    } catch (error) { pairScreen(platform, screens, message(error)) }
  }
  page('Pair with your computer',
    h('ol', { class: 'pair-steps' },
      h('li', {}, 'Open ', h('strong', {}, 'Rolla'), ' on your computer.'),
      h('li', {}, 'Click ', h('strong', {}, 'Phone'), ' in the top bar.'),
      h('li', {}, platform.scan ? 'Scan the code it shows.' : 'Scan the code it shows with your camera.')),
    problem && h('p', { class: 'error', role: 'alert' }, problem),
    platform.scan && h('button', { class: 'primary', onclick: () => void scan() }, 'Scan the code'),
    h('button', { class: platform.scan ? 'quiet' : 'primary', onclick: () => codeScreen(platform, screens) }, 'Type the code instead'),
    screens.onCancel && h('button', { class: 'quiet', onclick: screens.onCancel }, 'Cancel'),
    h('div', { class: 'pair-more' },
      h('p', {}, 'Rolla plays the instructionals on your own computer. ', link('Get Rolla for your computer', 'https://rolla.one'), '.'),
      screens.onSample && h('button', { class: 'quiet', onclick: screens.onSample }, 'No computer nearby? Look around a sample library')),
  )
}

function codeScreen(platform: Platform, screens: PairScreens, typed = '', problem = ''): void {
  const input = h('input', { class: 'code-input', type: 'text', value: typed, placeholder: 'ABCD-EFGH', 'aria-label': 'Code', maxLength: 12, enterKeyHint: 'go' })
  for (const [name, value] of [['autocorrect', 'off'], ['autocapitalize', 'characters'], ['autocomplete', 'off'], ['spellcheck', 'false']]) input.setAttribute(name, value)
  const submit = (event: Event) => {
    event.preventDefault()
    const code = readPairingCode(input.value)
    if (code) void pair(platform, screens, { server: platform.server, code, token: null })
    else codeScreen(platform, screens, input.value, 'The code has 8 letters and digits, such as ABCD-2345. It never has 0, 1, I, L, O or U.')
  }
  page('Type the code',
    h('p', {}, 'Rolla shows it beside the picture to scan.'),
    h('form', { class: 'pair-form', onsubmit: submit }, input,
      problem && h('p', { class: 'error', role: 'alert' }, problem),
      h('button', { class: 'primary', type: 'submit' }, 'Pair')),
    h('button', { class: 'quiet', onclick: () => pairScreen(platform, screens) }, 'Back'),
  )
  input.focus()
}

/** Acts on a scanned code or an opened link. */
export function openPairingLink(platform: Platform, screens: PairScreens, text: string): void {
  const read = readPairingLink(text)
  if (!read) { pairScreen(platform, screens, "That isn't a code from Rolla. Scan the one in Rolla's Phone window on your computer."); return }
  void usePairingLink(platform, screens, read)
}

export async function usePairingLink(platform: Platform, screens: PairScreens, read: PairingLink): Promise<void> {
  if (read.kind === 'pair') { await pair(platform, screens, read); return }
  const pairing = read.kind === 'shared'
    ? { server: read.server, room: await roomForSecret(read.secret), device: null, key: read.secret }
    : { server: read.server, room: read.room, device: read.device, key: read.key }
  screens.onPaired({ pairing, hostName: '', platform: null })
}

async function pair(platform: Platform, screens: PairScreens, target: { server: string; code: string; token: string | null }): Promise<void> {
  stopPairing()
  document.body.dataset.screen = 'pair'
  const own = running = new AbortController()
  const cancel = h('button', { class: 'quiet', onclick: () => pairScreen(platform, screens) }, 'Cancel')
  page('Pairing…', h('p', {}, 'Finding your computer.'), cancel)
  try {
    const paired = await pairWith(platform, target, number => {
      if (own === running) page('Compare the number', h('output', { class: 'pair-number' }, formatMatchingNumber(number)), h('p', {}, 'Rolla on your computer shows a number too. If it is the same, click ', h('strong', {}, 'Yes, pair it'), ' there.'), cancel)
    }, own.signal)
    if (own !== running) return
    running = null
    screens.onPaired(paired)
  } catch (error) {
    if (own === running) pairScreen(platform, screens, message(error))
  }
}

/** On the web page, once the app is in this phone's store: the choice between the app and the browser. */
export async function offerApp(platform: Platform, server: string, appLink: string, goOn: () => void): Promise<void> {
  const os = /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : null
  const store = os && platform.kind === 'web' ? (await serverStatus(server))?.app[os] : null
  if (!store) { goOn(); return }
  document.body.dataset.screen = 'pair'
  page('Watch in the Rolla app',
    h('p', {}, 'It keeps your library at hand and finds your computer by itself.'),
    h('a', { class: 'primary', href: appLink }, 'Open in the app'),
    h('a', { class: 'quiet', href: store }, 'Get the app'),
    h('button', { class: 'quiet', onclick: goOn }, 'Go on in the browser'))
}
