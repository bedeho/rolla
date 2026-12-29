// The screens that pair this phone with a computer: scan the code Rolla shows there, or type it and
// compare a number.
import { formatMatchingNumber, readPairingCode, readPairingLink, roomForSecret, type PairingLink } from '../../src/shared/phone-pairing'
import { WEBSITE_URL } from '../../src/shared/app-config'
import { isDemoCode } from './demo'
import { h, link, show, spinner, type Child } from './dom'
import { pairWith, type Paired } from './pair-link'
import type { Platform } from './platform'

export interface PairScreens {
  /** What to do with a new pairing. */
  onPaired(paired: Paired): void
  /** Open the sample library: its code was typed, in an app that has it. */
  onDemo(): void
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
      const result = await platform.scan()
      if ('text' in result) openPairingLink(platform, screens, result.text)
    } catch (error) { pairScreen(platform, screens, message(error)) }
  }
  page('Pair with your computer',
    h('p', {}, 'Open Rolla on your computer and click ', h('strong', {}, 'Phone'), '.'),
    problem && h('p', { class: 'error', role: 'alert' }, problem),
    h('button', { class: 'primary', onclick: () => void scan() }, 'Scan the code'),
    platform.server !== null && h('button', { class: 'quiet', onclick: () => codeScreen(platform, screens, platform.server!) }, 'Type the code'),
    screens.onCancel && h('button', { class: 'quiet', onclick: screens.onCancel }, 'Cancel'),
    h('div', { class: 'pair-more' },
      h('p', {}, link('Get Rolla for your computer', WEBSITE_URL))),
  )
}

function codeScreen(platform: Platform, screens: PairScreens, server: string, typed = '', problem = ''): void {
  const input = h('input', { class: 'code-input', type: 'text', value: typed, placeholder: 'ABCD-EFGH', 'aria-label': 'Code', maxLength: 12, enterKeyHint: 'go' })
  for (const [name, value] of [['autocorrect', 'off'], ['autocapitalize', 'characters'], ['autocomplete', 'off'], ['spellcheck', 'false']]) input.setAttribute(name, value)
  const submit = (event: Event) => {
    event.preventDefault()
    if (platform.demo && isDemoCode(input.value)) { screens.onDemo(); return }
    const code = readPairingCode(input.value)
    if (code) void pair(platform, screens, { server, code, token: null })
    else codeScreen(platform, screens, server, input.value, 'Check the code. It has 8 letters and numbers.')
  }
  page('Type the code',
    h('p', {}, "It's next to the QR code on your computer."),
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
  if (!read) { pairScreen(platform, screens, "That isn't a Rolla code."); return }
  void usePairingLink(platform, screens, read)
}

export async function usePairingLink(platform: Platform, screens: PairScreens, read: PairingLink): Promise<void> {
  if (read.kind === 'pair') { await pair(platform, screens, read); return }
  const pairing = { server: read.server, room: await roomForSecret(read.secret), device: null, key: read.secret }
  screens.onPaired({ pairing, hostName: '', platform: null })
}

async function pair(platform: Platform, screens: PairScreens, target: { server: string; code: string; token: string | null }): Promise<void> {
  stopPairing()
  document.body.dataset.screen = 'pair'
  const own = running = new AbortController()
  const cancel = h('button', { class: 'quiet', onclick: () => pairScreen(platform, screens) }, 'Cancel')
  page('Pairing…', spinner(), cancel)
  try {
    const paired = await pairWith(platform, target, number => {
      if (own === running) page('Compare the number', h('output', { class: 'pair-number' }, formatMatchingNumber(number)), h('p', {}, 'Same number on your computer? Click ', h('strong', {}, 'Yes, pair it'), ' there.'), spinner(), cancel)
    }, own.signal)
    if (own !== running) return
    running = null
    screens.onPaired(paired)
  } catch (error) {
    if (own === running) pairScreen(platform, screens, message(error))
  }
}
