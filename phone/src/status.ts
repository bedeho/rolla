// Why a library can't be watched right now, and what to do about it, in words. The phone server knows
// whether a computer is there and, when it isn't, why (src/shared/phone-signal.ts).
import { failureAdvice, type FailureCause } from '../../src/shared/phone-outcome'
import type { PhoneKind } from '../../src/shared/phone-pairing'
import type { PhoneRoute } from '../../src/renderer/src/phone-link'
import type { AccountComputer, Away, HostNotice } from '../../src/shared/phone-signal'
import { computerName, isOwn, type SavedLibrary } from './saved'

/** refused: the computer doesn't know this phone any more. outdated: this app is too old for the Rolla on the computer. */
export type Stage = 'signaling' | 'host-offline' | 'connecting' | 'connected' | 'failed' | 'refused' | 'outdated'
/** How the connection to the open library's computer stands (connection.ts). */
export interface ConnectionState {
  stage: Stage
  /** What the other side said, for refused. */
  detail: string
  /** The phone itself has no internet. */
  noInternet: boolean
  /** The phone has internet, and the phone server didn't answer several times in a row. */
  serverLost: boolean
  /** It has been connecting for longer than it should (SLOW_MS in connection.ts). */
  slow: boolean
  away: Away | null
  /** The computer is there, but its owner has to sign up in Rolla before phones can reach it. */
  hostNeedsAccount: boolean
  route: PhoneRoute | null
  failureCause: FailureCause | null
}

export type StatusIcon = 'moon' | 'computer' | 'wifi-off' | 'alert'
export interface Status {
  /** One or two words at the top of every page. */
  word: string
  /** Something keeps videos from playing that won't pass by itself in a moment: it is explained over the page. */
  problem: { icon: StatusIcon; title: string; detail: string } | null
}

type Day = 'today' | 'yesterday' | 'earlier'
function dayOf(at: number, now: number): Day {
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const day = new Date(at).toDateString()
  // The server's clock may be a little ahead of the phone's.
  return at > now || day === new Date(now).toDateString() ? 'today' : day === yesterday.toDateString() ? 'yesterday' : 'earlier'
}
/** A moment in the past, short: 14:32, yesterday 14:32, or 29 Dec. */
export function timeLabel(at: number, now = Date.now()): string {
  const then = new Date(at), day = dayOf(at, now)
  if (day === 'earlier') return then.toLocaleDateString([], { day: 'numeric', month: 'short' })
  return `${day === 'yesterday' ? 'yesterday ' : ''}${then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}
/** The same inside a sentence: at 14:32, yesterday 14:32, on 29 Dec. */
const whenLabel = (at: number, now: number): string => `${{ today: 'at ', yesterday: '', earlier: 'on ' }[dayOf(at, now)]}${timeLabel(at, now)}`

/** As the first words of a sentence. A computer's own name stays as it is written. */
const capitalised = (computer: string) => computer.replace(/^(your|the) computer$/, text => text.charAt(0).toUpperCase() + text.slice(1))

export function statusOf(library: SavedLibrary, state: ConnectionState, phone: PhoneKind, now = Date.now()): Status {
  if (library.kind === 'demo') return { word: 'Demo', problem: null }
  const { stage, away, route } = state
  const computer = computerName(library)
  if (stage === 'connected') return { word: route === 'local-network' ? 'Same network' : route === 'direct' || route === 'relay' ? 'Online' : '', problem: null }
  if (state.noInternet) return { word: 'No internet', problem: { icon: 'wifi-off', title: 'This phone has no internet', detail: 'Check Wi-Fi or mobile data.' } }
  switch (stage) {
    case 'signaling':
      return { word: 'Connecting…', problem: state.serverLost || state.slow ? { icon: 'wifi-off', title: 'Can’t reach Rolla’s server', detail: 'Trying again…' } : null }
    case 'connecting': return { word: 'Connecting…', problem: state.slow ? { icon: 'computer', title: `Still connecting to ${computer}`, detail: 'It is on, but hasn’t answered yet.' } : null }
    case 'failed': return { word: 'Offline', problem: { icon: 'alert', title: `Couldn’t connect to ${computer}`, detail: failureAdvice(state.failureCause ?? 'unknown', computer, library.platform)
      // Refused, the iPhone keeps Rolla from computers on the same Wi-Fi, and doesn't say so.
      + (phone === 'ios' && ['same-network-isolated', 'no-reply', 'unknown'].includes(state.failureCause ?? 'unknown') ? ' Also allow Local Network for Rolla in your iPhone’s Settings.' : '') } }
    case 'refused': return { word: 'No access', problem: { icon: 'alert', title: 'This phone was removed', detail: `To connect it again, get a new code from Rolla on ${computer}.` } }
    case 'outdated': return { word: 'Update', problem: { icon: 'alert', title: 'Update this app', detail: `Rolla on ${computer} is newer.` } }
    case 'host-offline': break
  }
  if (state.hostNeedsAccount) return { word: 'Offline', problem: { icon: 'computer', title: `Sign up on ${computer}`, detail: 'Connecting a phone now needs a free Rolla account. Open Rolla there and sign up.' } }
  const since = away ? timeLabel(away.since, now) : ''
  switch (away?.reason) {
    case 'asleep': return { word: 'Asleep', problem: { icon: 'moon', title: `${capitalised(computer)} is asleep`, detail: `Since ${since}. Wake it to watch.` } }
    case 'closed': return { word: 'Closed', problem: { icon: 'computer', title: `Rolla is closed on ${computer}`, detail: `Since ${since}. Open it there to watch.` } }
    case 'off': return { word: 'Off', problem: { icon: 'computer', title: `Phone viewing is turned off on ${computer}`, detail: 'Turn it on there to watch.' } }
    case 'offline': return { word: 'Offline', problem: { icon: 'computer', title: `${capitalised(computer)} can’t be reached`, detail: `Last online ${since}. It may be off or without internet.` } }
    // The server has never seen it in this room, or not for a month.
    default: return { word: 'Offline', problem: { icon: 'computer', title: `${capitalised(computer)} can’t be reached`, detail: 'Open Rolla there and keep it awake.' } }
  }
}

/** How to keep this from happening again, for a computer of the person's own that they can change that on. */
export function preventionOf(library: SavedLibrary, state: ConnectionState): string | null {
  const reason = state.stage === 'host-offline' && !state.noInternet && !state.hostNeedsAccount ? state.away?.reason : undefined
  if (!isOwn(library) || !(reason === 'asleep' || reason === 'closed' || reason === 'offline')) return null
  return `To keep it reachable, turn on Always reachable under Phone in Rolla on ${computerName(library)}.`
}

/** What is said in place of a video whose computer went away. at: where it stopped, as 12:40. */
export function lostOf(library: SavedLibrary, state: ConnectionState, phone: PhoneKind, at: string): { icon: StatusIcon; title: string; detail: string } | null {
  const { problem } = statusOf(library, state, phone)
  if (!problem) return null
  const reason = state.stage === 'host-offline' && !state.noInternet ? state.away?.reason : undefined
  const computer = capitalised(computerName(library))
  if (reason === 'asleep') return { ...problem, title: `${computer} went to sleep`, detail: `Wake it, and the video goes on from ${at}.` }
  if (reason === 'closed') return { ...problem, detail: `Open it, and the video goes on from ${at}.` }
  if (reason === 'offline') return { ...problem, detail: `Once it is back, the video goes on from ${at}.` }
  return problem
}

/** One library's state in a list. on: it can be opened. */
export function libraryState(computer: Pick<HostNotice, 'online' | 'away' | 'ended'> | null, now = Date.now()): { tone: 'on' | 'asleep' | 'off'; text: string } {
  if (!computer) return { tone: 'off', text: 'Checking…' }
  if (computer.online) return { tone: 'on', text: 'Online' }
  if (computer.ended) return { tone: 'off', text: 'You can’t open it any more' }
  const since = computer.away ? ` since ${timeLabel(computer.away.since, now)}` : ''
  switch (computer.away?.reason) {
    case 'asleep': return { tone: 'asleep', text: `Asleep${since}` }
    case 'closed': return { tone: 'off', text: `Closed${since}` }
    case 'off': return { tone: 'off', text: 'Phone viewing is off' }
    default: return { tone: 'off', text: `Offline${since}` }
  }
}

/** Signed in, and none of the account's computers has let the phone in yet: what to do there. */
export function waitingFor(computers: readonly AccountComputer[], now = Date.now()): { title: string; detail: string } | null {
  const nearest = computers.find(computer => computer.online) ?? [...computers].sort((a, b) => (b.away?.since ?? 0) - (a.away?.since ?? 0))[0]
  if (!nearest) return null
  const when = nearest.away ? whenLabel(nearest.away.since, now) : ''
  const then = 'Your library opens here by itself.'
  if (nearest.online) return { title: 'Opening your library…', detail: '' }
  switch (nearest.away?.reason) {
    case 'asleep': return { title: 'Wake your computer', detail: `It went to sleep ${when}. ${then}` }
    case 'closed': return { title: 'Open Rolla on your computer', detail: `It was closed ${when}. ${then}` }
    case 'off': return { title: 'Turn on phone viewing', detail: `It is turned off in Rolla on your computer. ${then}` }
    default: return { title: 'Your computer can’t be reached', detail: `Open Rolla there and keep it awake. ${then}` }
  }
}
