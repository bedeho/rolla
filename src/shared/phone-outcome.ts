// How a phone's connection to the computer running Rolla turned out, and, when it failed, why.
//
// A phone reaches the computer directly whenever the two networks allow it. When they don't, only a
// relay (TURN) server could carry the video, which costs bandwidth. To learn how often that happens,
// the phone sends the phone server one anonymous outcome per connection: how it connected or why
// it couldn't, which kind of computer and Rolla it was, and whether the phone was on Wi-Fi or
// mobile data. No addresses, names or library details.
//
// The cause of a failure is worked out from the network addresses each side found (its ICE
// candidates), which both already have: the phone's own, and the computer's from its answer.
// Pure functions only: used by the phone page, the hidden host page and the Worker.

import { isPhoneKind, type PhoneKind } from './phone-pairing'

/** The kind of computer Rolla runs on. */
export type HostPlatform = 'mac' | 'windows' | 'linux' | 'other'
export const HOST_PLATFORMS: readonly HostPlatform[] = ['mac', 'windows', 'linux', 'other']

/** From Node's process.platform. */
export function hostPlatform(nodePlatform: string): HostPlatform {
  return nodePlatform === 'darwin' ? 'mac' : nodePlatform === 'win32' ? 'windows' : nodePlatform === 'linux' ? 'linux' : 'other'
}

/**
 * Why a phone and its computer couldn't connect directly, most specific first:
 * - same-network-isolated: both are behind the same public address, so on the same network, which
 *   keeps its devices apart (guest and hotel Wi-Fi often do).
 * - phone-network-blocks / host-network-blocks: that side found no public address over UDP, so its
 *   network blocks this kind of connection (some work, school and public networks).
 * - phone-strict-nat / host-strict-nat / both-strict-nat: that side's router or mobile network gives
 *   it a different public port for every server it talks to ("symmetric NAT"), so the address the
 *   other side was told doesn't work.
 * - no-reply: both sides look reachable, but nothing answered: a firewall, or a VPN on the phone.
 * - unknown: not enough to go on.
 */
export type FailureCause =
  | 'same-network-isolated'
  | 'phone-network-blocks' | 'host-network-blocks'
  | 'phone-strict-nat' | 'host-strict-nat' | 'both-strict-nat'
  | 'no-reply' | 'unknown'
export const FAILURE_CAUSES: readonly FailureCause[] = [
  'same-network-isolated', 'phone-network-blocks', 'host-network-blocks', 'phone-strict-nat', 'host-strict-nat', 'both-strict-nat', 'no-reply', 'unknown',
]

/** One network address a side offered: its kind (host, srflx, prflx or relay), protocol, address and port. */
export interface Candidate { type: string; protocol: string; address: string; port: number }

/** The candidates in a session description (its a=candidate lines), first component only. */
export function sdpCandidates(sdp: string): Candidate[] {
  const found: Candidate[] = []
  for (const match of sdp.matchAll(/^a=candidate:\S+ (\d+) (\S+) \d+ (\S+) (\d+) typ (\S+)/gim)) {
    if (match[1] !== '1') continue
    found.push({ protocol: match[2].toLowerCase(), address: match[3].toLowerCase(), port: Number(match[4]), type: match[5].toLowerCase() })
  }
  return found
}

/** What one side's candidates say about its network. */
export function networkOf(candidates: Candidate[]): { publicAddresses: string[]; strictNat: boolean } {
  const udp = candidates.filter(candidate => candidate.protocol === 'udp')
  const portsByAddress = new Map<string, Set<number>>()
  for (const candidate of udp) {
    if (candidate.type !== 'srflx') continue
    const ports = portsByAddress.get(candidate.address) ?? new Set<number>()
    ports.add(candidate.port)
    portsByAddress.set(candidate.address, ports)
  }
  // Each local socket asks two STUN servers for its public address. A router that keeps one public
  // port per socket answers both with the same port, so there are no more public ports than local
  // sockets. More than that means a new port for every server: no use to a phone elsewhere.
  const sockets = Math.max(1, udp.filter(candidate => candidate.type === 'host').length)
  const strictNat = [...portsByAddress.values()].some(ports => ports.size > sockets)
  return { publicAddresses: [...portsByAddress.keys()], strictNat }
}

/** Why a phone and its computer couldn't connect, from the candidates each offered. */
export function diagnoseFailure(phone: Candidate[], host: Candidate[]): FailureCause {
  if (!phone.length || !host.length) return 'unknown'
  const [ours, theirs] = [networkOf(phone), networkOf(host)]
  if (ours.publicAddresses.some(address => theirs.publicAddresses.includes(address))) return 'same-network-isolated'
  if (!ours.publicAddresses.length) return 'phone-network-blocks'
  if (!theirs.publicAddresses.length) return 'host-network-blocks'
  if (ours.strictNat && theirs.strictNat) return 'both-strict-nat'
  if (ours.strictNat) return 'phone-strict-nat'
  if (theirs.strictNat) return 'host-strict-nat'
  return 'no-reply'
}

/** How a connection turned out. computer-offline: Rolla wasn't open on the computer, or it was asleep. */
export type ConnectionOutcome = 'local-network' | 'direct' | 'relay' | 'failed' | 'computer-offline'
export const CONNECTION_OUTCOMES: readonly ConnectionOutcome[] = ['local-network', 'direct', 'relay', 'failed', 'computer-offline']

/** What the phone is on. */
export type PhoneNetwork = 'wifi' | 'mobile' | 'unknown'
export const PHONE_NETWORKS: readonly PhoneNetwork[] = ['wifi', 'mobile', 'unknown']

/** What a phone tells the phone server about one connection. client and network: absent from the web page that Rolla's phones used before the app. */
export interface OutcomeReport { outcome: ConnectionOutcome; cause: FailureCause | null; host: HostPlatform; client?: PhoneKind; network?: PhoneNetwork }

export function isOutcomeReport(value: unknown): value is OutcomeReport {
  if (typeof value !== 'object' || value === null) return false
  const report = value as Record<string, unknown>
  if (Object.keys(report).some(key => !['outcome', 'cause', 'host', 'client', 'network'].includes(key))) return false
  if (!CONNECTION_OUTCOMES.includes(report.outcome as ConnectionOutcome) || !HOST_PLATFORMS.includes(report.host as HostPlatform)) return false
  if (report.client !== undefined && !isPhoneKind(report.client)) return false
  if (report.network !== undefined && !PHONE_NETWORKS.includes(report.network as PhoneNetwork)) return false
  return report.outcome === 'failed' ? FAILURE_CAUSES.includes(report.cause as FailureCause) : report.cause === null
}

/** What the person is told about a cause, naming their computer ("your computer" if unknown). */
export function failureAdvice(cause: FailureCause, computer: string, platform: HostPlatform | null): string {
  switch (cause) {
    case 'same-network-isolated': return 'This Wi-Fi keeps devices apart. Try another Wi-Fi or mobile data.'
    case 'phone-network-blocks': return "Your phone's network blocks it. Try another Wi-Fi or mobile data."
    case 'phone-strict-nat': return "Your phone's network blocks it. Try Wi-Fi."
    case 'host-network-blocks':
    case 'host-strict-nat':
    case 'both-strict-nat':
    case 'unknown': return `Put your phone on the same Wi-Fi as ${computer}.`
    case 'no-reply': return `${firewallHint(computer, platform)} If your phone uses a VPN, turn it off.`
  }
}

/** A few words for Rolla's own window, about one phone. */
export function failureSummary(cause: FailureCause): string {
  switch (cause) {
    case 'same-network-isolated': return 'this network keeps its devices apart'
    case 'phone-network-blocks': return "the phone's network blocks it"
    case 'host-network-blocks': return "this computer's network blocks it"
    case 'phone-strict-nat': return "the phone's network changes its address for every connection"
    case 'host-strict-nat': return 'the router here changes its address for every connection'
    case 'both-strict-nat': return 'both networks change their address for every connection'
    case 'no-reply': return 'no answer: a firewall here, or a VPN on the phone'
    case 'unknown': return 'the networks don’t allow a direct connection'
  }
}

function firewallHint(computer: string, platform: HostPlatform | null): string {
  switch (platform) {
    case 'mac': return `On ${computer}, allow Rolla in System Settings, Network, Firewall.`
    case 'windows': return `Allow Rolla in Windows Firewall on ${computer}.`
    default: return `Allow Rolla through the firewall on ${computer}.`
  }
}
