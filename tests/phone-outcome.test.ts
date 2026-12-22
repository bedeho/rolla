import { describe, expect, it } from 'vitest'
import { diagnoseFailure, failureAdvice, hostPlatform, isOutcomeReport, networkOf, sdpCandidates, type Candidate } from '../src/shared/phone-outcome'

// Candidate lines as Chromium and Safari write them: local addresses hidden behind mDNS names.
const host = (name: string, port: number) => `a=candidate:1 1 udp 2122260223 ${name}.local ${port} typ host generation 0`
const srflx = (address: string, port: number, base = 50000) => `a=candidate:2 1 udp 1686052607 ${address} ${port} typ srflx raddr 0.0.0.0 rport ${base} generation 0`
const sdp = (...lines: string[]) => ['v=0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', ...lines, ''].join('\r\n')
const candidates = (...lines: string[]) => sdpCandidates(sdp(...lines))

describe('reading candidates', () => {
  it('reads each address, and skips other components and other lines', () => {
    const found = sdpCandidates(sdp(
      host('3f1c', 50000),
      srflx('84.208.12.3', 61000),
      'a=candidate:3 1 tcp 1518280447 3f1c.local 9 typ host tcptype active generation 0',
      'a=candidate:4 2 udp 2122260222 3f1c.local 50001 typ host generation 0',
      'a=ice-ufrag:abcd',
    ))
    expect(found).toEqual([
      { type: 'host', protocol: 'udp', address: '3f1c.local', port: 50000 },
      { type: 'srflx', protocol: 'udp', address: '84.208.12.3', port: 61000 },
      { type: 'host', protocol: 'tcp', address: '3f1c.local', port: 9 },
    ])
  })
})

describe('what candidates say about a network', () => {
  it('sees a router that keeps one public port per socket as fine', () => {
    // Both STUN servers saw the same port, so the browser kept one candidate.
    expect(networkOf(candidates(host('a', 50000), srflx('84.208.12.3', 61000)))).toEqual({ publicAddresses: ['84.208.12.3'], strictNat: false })
    // Two network interfaces behind one router: a port each, still one per socket.
    expect(networkOf(candidates(host('a', 50000), host('b', 50002), srflx('84.208.12.3', 61000), srflx('84.208.12.3', 61002))).strictNat).toBe(false)
  })

  it('sees a new public port for every server as strict', () => {
    expect(networkOf(candidates(host('a', 50000), srflx('84.208.12.3', 61000), srflx('84.208.12.3', 61417))).strictNat).toBe(true)
    // Safari may offer no host candidates at all: count one socket.
    expect(networkOf(candidates(srflx('100.80.1.2', 1200), srflx('100.80.1.2', 1388))).strictNat).toBe(true)
  })

  it('sees no public address when UDP is blocked', () => {
    expect(networkOf(candidates(host('a', 50000)))).toEqual({ publicAddresses: [], strictNat: false })
  })
})

describe('why a connection failed', () => {
  const home: Candidate[] = candidates(host('mac', 50000), srflx('84.208.12.3', 61000))
  const mobile: Candidate[] = candidates(srflx('46.15.20.1', 4000))
  const strictMobile: Candidate[] = candidates(srflx('46.15.20.1', 4000), srflx('46.15.20.1', 4100))
  const strictHome: Candidate[] = candidates(host('pc', 50000), srflx('84.208.12.3', 61000), srflx('84.208.12.3', 62000))

  it('names the side that is the problem, most specific first', () => {
    expect(diagnoseFailure(candidates(host('phone', 50010), srflx('84.208.12.3', 61010)), home)).toBe('same-network-isolated')
    expect(diagnoseFailure(candidates(host('phone', 50010)), home)).toBe('phone-network-blocks')
    expect(diagnoseFailure(mobile, candidates(host('pc', 50000)))).toBe('host-network-blocks')
    expect(diagnoseFailure(strictMobile, home)).toBe('phone-strict-nat')
    expect(diagnoseFailure(mobile, strictHome)).toBe('host-strict-nat')
    expect(diagnoseFailure(strictMobile, strictHome)).toBe('both-strict-nat')
    expect(diagnoseFailure(mobile, home)).toBe('no-reply')
    expect(diagnoseFailure([], home)).toBe('unknown')
  })
})

describe('outcome reports', () => {
  it('accepts only the outcome, the cause of a failure and the kind of computer', () => {
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'windows' })).toBe(true)
    expect(isOutcomeReport({ outcome: 'failed', cause: 'phone-strict-nat', host: 'mac' })).toBe(true)
    // A failure needs a cause, a success has none, and nothing else may come along.
    expect(isOutcomeReport({ outcome: 'failed', cause: null, host: 'mac' })).toBe(false)
    expect(isOutcomeReport({ outcome: 'direct', cause: 'no-reply', host: 'mac' })).toBe(false)
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'mac', address: '84.208.12.3' })).toBe(false)
    expect(isOutcomeReport({ outcome: 'teleported', cause: null, host: 'mac' })).toBe(false)
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'amiga' })).toBe(false)
    expect(isOutcomeReport('direct')).toBe(false)
  })

  it('takes the kind of phone and network, from phones that say it', () => {
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'mac', client: 'ios', network: 'mobile' })).toBe(true)
    expect(isOutcomeReport({ outcome: 'computer-offline', cause: null, host: 'other', client: 'ios', network: 'unknown' })).toBe(true)
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'mac', client: 'toaster', network: 'wifi' })).toBe(false)
    expect(isOutcomeReport({ outcome: 'direct', cause: null, host: 'mac', client: 'ios', network: 'Home Wi-Fi 5G' })).toBe(false)
  })

  it('knows every kind of computer Rolla runs on', () => {
    expect(['darwin', 'win32', 'linux', 'freebsd'].map(hostPlatform)).toEqual(['mac', 'windows', 'linux', 'other'])
  })
})

describe('advice', () => {
  it('names the computer and fits its firewall', () => {
    expect(failureAdvice('no-reply', 'STUDIO-PC', 'windows')).toMatch(/Windows Firewall on STUDIO-PC/)
    expect(failureAdvice('no-reply', 'your computer', 'mac')).toMatch(/System Settings/)
    expect(failureAdvice('no-reply', 'your computer', null)).not.toMatch(/Windows|System Settings/)
    expect(failureAdvice('host-strict-nat', 'STUDIO-PC', 'windows')).toMatch(/same Wi-Fi as STUDIO-PC/)
  })
})
