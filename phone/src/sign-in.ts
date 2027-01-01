// The screens before there is a library: signing in with the email address of the Rolla account, and using
// a code from Rolla on a computer. The code screen also connects the phone to another computer, whose
// library comes beside those there are.
import { WEBSITE_URL } from '../../src/shared/app-config'
import { formatMatchingNumber, formatPairingCode, readPairingCode, readPairingLink, type CodeOffer } from '../../src/shared/phone-pairing'
import type { AccountComputer } from '../../src/shared/phone-signal'
import type { AccountServer } from './account'
import { isDemoCode } from './demo'
import { h, icon, show, spinner, toast, type Child, type IconName } from './dom'
import { openCode, type Code, type OpenedCode } from './pair-link'
import type { Platform } from './platform'
import type { SavedAccount, SavedLibrary } from './saved'
import { waitingFor } from './status'

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const CODE_FROM = 'Rolla shows the code on the computer you want to watch from.'

// ---------- Parts ----------

/** A page with its content in the middle. Chain, one of the brand's patterns, is behind those that aren't a form on their own. */
function page({ back, pattern = false, label }: { back?: () => void; pattern?: boolean; label: string }, ...children: Child[]): void {
  document.body.dataset.screen = 'entry'
  show(
    ...(back ? [h('header', { class: 'bar plain' }, h('button', { class: 'back', 'aria-label': 'Back', onclick: back }, icon('back')))] : []),
    h('main', { class: `entry${back ? ' under-bar' : ''}${pattern ? ' patterned' : ''}`, 'aria-label': label }, ...children))
}
const title = (text: string) => h('h1', {}, text)
const quiet = (name: IconName | null, text: string, onclick: () => void) => h('button', { class: 'wide-quiet', type: 'button', onclick }, name && icon(name), text)
const textButton = (text: string, onclick: () => void) => h('button', { class: 'text-button', type: 'button', onclick }, text)
const getRolla = (kind: 'text-button' | 'wide-primary') => h('a', { class: kind, href: WEBSITE_URL, target: '_blank', rel: 'noreferrer' }, 'Get Rolla for your computer')

/** A field with its button, which waits for what it starts. What goes wrong is said under the field. */
function form({ label, button, input, submit, problem = '' }: { label: string; button: string; input: HTMLInputElement; submit: () => Promise<void>; problem?: string }): { element: HTMLFormElement; send: () => void } {
  const why = h('p', { class: 'field-problem', role: 'alert', id: 'why' })
  const go = h('button', { class: 'wide-primary', type: 'submit' }, button)
  const say = (text: string) => { why.textContent = text; why.hidden = !text; input.classList.toggle('wrong', text !== ''); if (text) input.setAttribute('aria-describedby', 'why') }
  say(problem)
  input.addEventListener('input', () => say(''))
  let busy = false
  const send = () => {
    if (busy) return
    busy = true
    say('')
    go.replaceChildren(spinner())
    go.setAttribute('aria-label', button)
    void submit().catch((error: unknown) => say(message(error))).finally(() => { busy = false; go.replaceChildren(button) })
  }
  const element = h('form', { class: 'entry-form', onsubmit: (event: Event) => { event.preventDefault(); send() } },
    h('label', {}, h('span', {}, label), input), why, go)
  return { element, send }
}
function field(attributes: Record<string, string>): HTMLInputElement {
  const input = h('input', { class: 'field' })
  for (const [name, value] of Object.entries({ autocorrect: 'off', spellcheck: 'false', ...attributes })) input.setAttribute(name, value)
  return input
}

// ---------- Signing in ----------

let typedEmail = ''

/**
 * The first screen. server null: this app was built without accounts, and only takes codes. With onBack, it
 * is for signing in beside the libraries there are, which a code is added to elsewhere.
 */
export function firstScreen(server: AccountServer | null, actions: { onCodeSent(email: string): void } & ({ onBack(): void } | { onScan(): void; onType(): void })): void {
  const input = field({ type: 'email', name: 'email', autocomplete: 'email', autocapitalize: 'off', inputmode: 'email', placeholder: 'you@example.com', enterkeyhint: 'go' })
  input.value = typedEmail
  input.addEventListener('input', () => { typedEmail = input.value })
  const signIn = server && form({
    label: 'Email', button: 'Continue', input,
    submit: async () => {
      const email = input.value.trim()
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Type your email address.')
      await server.sendCode(email)
      actions.onCodeSent(email)
    },
  })
  const beside = 'onBack' in actions
  page({ pattern: !beside, label: signIn ? 'Sign in to your library' : 'Open your library', ...(beside ? { back: actions.onBack } : {}) },
    !beside && h('img', { class: 'entry-mark', src: 'icon.svg', alt: 'Rolla' }),
    title(signIn ? 'Sign in to your library' : 'Open your library'),
    h('p', {}, signIn ? 'Use the email you have in Rolla on your computer.' : 'Get a code from Rolla on your computer.'),
    signIn && signIn.element,
    signIn && !beside && h('div', { class: 'or' }, 'or'),
    !beside && h('div', { class: 'two-buttons' }, quiet('scan', 'Scan a code', actions.onScan), quiet('keyboard', 'Type a code', actions.onType)),
    !beside && h('p', { class: 'small' }, CODE_FROM),
    h('div', { class: 'entry-foot' }, getRolla('text-button')))
}

/** Asks for the code from the email. */
export function emailCodeScreen(server: AccountServer, email: string, actions: { onSignedIn(account: SavedAccount): void; onBack(): void }): void {
  const input = field({ type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', enterkeyhint: 'go' })
  input.classList.add('code')
  const { element, send } = form({
    label: 'Code', button: 'Sign in', input,
    submit: async () => {
      if (!/^\d{6}$/.test(input.value.replace(/\D/g, ''))) throw new Error('The code has 6 digits.')
      actions.onSignedIn(await server.signIn(email, input.value))
    },
  })
  // Pasted or filled in by the phone, it is complete at once.
  input.addEventListener('input', () => { if (/^\d{6}$/.test(input.value.replace(/\D/g, ''))) send() })
  page({ back: actions.onBack, label: 'Check your email' },
    title('Check your email'),
    h('p', {}, 'We sent a 6-digit code to ', h('strong', {}, email), '.'),
    element,
    h('div', { class: 'two-links' },
      textButton('Send a new code', () => void server.sendCode(email).then(() => toast('A new code is on its way.'), (error: unknown) => toast(message(error)))),
      textButton('Use another email', actions.onBack)))
  input.focus()
}

/** Signed in, and no computer has let this phone in yet. It is drawn again as what is known of them changes. */
export function waitingScreen(account: SavedAccount, room: { computers: AccountComputer[] | null; problem: string }, actions: { onType(): void; onSignOut(): void; onDelete(): void; onTryAgain(): void }): void {
  if (!room.computers) { page({ pattern: true, label: 'Signing in' }, h('div', { class: 'entry-high' }, spinner()), navigator.onLine ? null : h('p', {}, 'This phone has no internet. Check Wi-Fi or mobile data.'), textButton('Sign out', actions.onSignOut)); return }
  const waiting = waitingFor(room.computers)
  // A handle is chosen on a computer, so Rolla is there already, and has never let phones in.
  const first = account.handle === null
  const text = first ? 'Now sign in on your computer' : 'Turn on phone viewing'
  const opening = waiting !== null && room.computers.some(computer => computer.online)
  page({ pattern: true, label: waiting?.title ?? text },
    h('span', { class: 'entry-icon entry-high' }, icon('computer')),
    title(opening && room.problem ? 'Couldn’t open your library' : waiting?.title ?? text),
    h('p', {}, ...(opening ? [room.problem] : waiting ? [waiting.detail] : first
      ? ['Open Rolla there and use ', h('strong', {}, account.email), '. Your library opens here by itself.']
      : ['In Rolla on your computer, signed in as ', h('strong', {}, `@${account.handle}`), ', press Phone. Your library opens here by itself.'])),
    opening && !room.problem && spinner(),
    h('div', { class: 'entry-actions' },
      opening && room.problem ? h('button', { class: 'wide-primary', onclick: actions.onTryAgain }, 'Try again') : !waiting && first && getRolla('wide-primary'),
      !(opening && !room.problem) && quiet('keyboard', 'Type a code instead', actions.onType)),
    // Signing in here may have made the account, and Settings can't be reached without a library.
    h('div', { class: 'two-links' }, textButton('Sign out', actions.onSignOut), textButton('Delete account', actions.onDelete)))
}

// ---------- Codes ----------

export interface CodeActions {
  /** The phone was let into a library. */
  onLibrary(library: SavedLibrary): void
  /** Open the sample library: its code was typed. */
  onDemo(): void
  onBack(): void
}

let running: AbortController | null = null
/** Ends looking up a code: another screen took over. */
export function stopCode(): void { running?.abort(); running = null }

/** Scans a code with the camera. Null: the person closed it, or it wasn't a code, which is said. */
export async function scanCode(platform: Platform): Promise<Code | null> {
  try {
    const result = await platform.scan()
    return 'text' in result ? readCode(result.text) : null
  } catch (error) { toast(message(error)); return null }
}
/** The code in a scanned text or an opened link. */
export function readCode(text: string): Code | null {
  const read = readPairingLink(text)
  if (read?.kind === 'pair') return { server: read.server, code: read.code, token: read.token }
  toast(read ? 'That code is from an old version of Rolla. Update Rolla on the computer.' : 'That isn’t a Rolla code.')
  return null
}

/** Types a code. given: one that was scanned or came with a link, to use at once. */
export function codeScreen(platform: Platform, actions: CodeActions, given: Code | null = null, problem = ''): void {
  stopCode()
  const own = running = new AbortController()
  const input = field({ type: 'text', placeholder: 'ABCD-EFGH', autocapitalize: 'characters', autocomplete: 'off', maxlength: '12', enterkeyhint: 'go' })
  input.classList.add('code')
  if (given) input.value = formatPairingCode(given.code)
  let token = given?.token ?? null
  // Changed by hand, it is no longer the one that was scanned.
  input.addEventListener('input', () => { token = null })
  const { element, send } = form({
    label: 'Code', button: 'Continue', input, problem,
    submit: async () => {
      if (isDemoCode(input.value)) { actions.onDemo(); return }
      const code = readPairingCode(input.value)
      const server = token ? given!.server : platform.server
      if (!code) throw new Error('Check the code. It has 8 letters and numbers.')
      if (!server) throw new Error('This app can only scan codes.')
      const target = { server, code, token }
      // A scanned code works once more if it fails for another reason than being used.
      const opened = await openCode(platform, target, own.signal)
      if (own !== running) { opened.close(); return }
      if (opened.offer.kind === 'device') joinScreen(platform, actions, target, opened, opened.offer)
      else await take(platform, actions, target, opened)
    },
  })
  page({ back: actions.onBack, label: 'Type the code' },
    title('Type the code'),
    h('p', {}, CODE_FROM),
    element,
    textButton('Scan it instead', () => void scanCode(platform).then(code => { if (code && own === running) codeScreen(platform, actions, code) })))
  if (given && !problem) send()
  else input.focus()
}

/** Gets the library of a code from Rolla 0.3.19 or older. A typed one also takes comparing a number. */
async function take(platform: Platform, actions: CodeActions, target: Code, opened: OpenedCode): Promise<void> {
  const own = running
  let compared = false
  try {
    const library = await opened.take(number => {
      if (own !== running) return
      compared = true
      page({ back: () => codeScreen(platform, actions), label: 'Compare the number' },
        title('Compare the number'),
        h('output', { class: 'entry-number' }, formatMatchingNumber(number)),
        h('p', {}, 'Same number on your computer? Click ', h('strong', {}, 'Yes, let it in'), ' there.'),
        spinner())
    })
    if (own !== running) return
    stopCode()
    actions.onLibrary(library)
  } catch (error) {
    if (own !== running) return
    // Elsewhere by now: the form that would have said it is gone.
    if (compared) codeScreen(platform, actions, { ...target, token: null }, message(error))
    else throw error
  } finally { opened.close() }
}

/** The computer a code connects to, before it is used. */
function joinScreen(platform: Platform, actions: CodeActions, target: Code, opened: OpenedCode, offer: Extract<CodeOffer, { kind: 'device' }>): void {
  const own = running
  const covers = h('div', { class: 'fan', 'aria-hidden': 'true' })
  const urls: string[] = []
  for (const id of offer.covers) void opened.cover(id).then(picture => {
    if (!picture || own !== running) return
    const url = URL.createObjectURL(picture)
    urls.push(url)
    covers.append(h('img', { src: url, alt: '' }))
  })
  let current = opened
  const why = h('p', { class: 'field-problem', role: 'alert', hidden: true })
  const open = h('button', { class: 'wide-primary', onclick: () => void join() }, 'Connect')
  const leave = () => { stopCode(); current.close(); for (const url of urls) URL.revokeObjectURL(url) }
  const join = async () => {
    open.disabled = true
    why.hidden = true
    open.replaceChildren(spinner())
    try {
      // The connection doesn't outlast the phone sleeping: the code still works until it is used.
      if (current.closed) current = await openCode(platform, target, own!.signal)
      const library = await current.take(() => undefined)
      if (own !== running) return
      leave()
      actions.onLibrary(library)
    } catch (error) {
      if (own !== running) return
      why.textContent = message(error)
      why.hidden = false
      open.disabled = false
      open.replaceChildren('Connect')
    }
  }
  const many = offer.instructionals === 1 ? '1 instructional' : `${offer.instructionals} instructionals`
  page({ pattern: true, label: `Connect to ${offer.computer}` },
    offer.covers.length > 0 ? covers : h('img', { class: 'entry-mark entry-high', src: 'icon.svg', alt: '' }),
    title(`Connect to ${offer.computer}`),
    h('p', {}, `This phone can then watch everything in its library: ${many}.`),
    h('div', { class: 'entry-actions' }, why, open, quiet(null, 'Not now', () => { leave(); actions.onBack() })),
    h('p', { class: 'small' }, `${offer.shares ? 'Progress, favourites and quiz answers are shared with that computer.' : 'Progress and favourites stay on this phone.'} Rolla on that computer shows when this phone is connected.`))
}
