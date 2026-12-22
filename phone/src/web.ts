// The phone page: Rolla in a phone's browser, with nothing to install.
//
// A code scanned with the phone's camera opens this page with the code in the address's fragment
// (#pair=…), which never reaches a server. Once paired, the address holds this phone's own pairing
// (#d=…, or #k=… for one made by Rolla 0.3.6 or older): an iPhone's Home Screen icon opens the address
// it was added from, with none of what the browser has saved.
import { appPairingLink, pairingFragment, readPairing, readPairingLink, roomForSecret, isKey, type PhonePairing } from '../../src/shared/phone-pairing'
import { start } from './app'
import { offerApp } from './pair'
import type { Platform } from './platform'

declare const ROLLA_VERSION: string

const PAIRING_KEY = 'rolla-pairing'
/** Where Rolla 0.3.6 and older kept the shared secret. */
const OLD_KEY = 'rolla-pairing-secret'
/** The addresses whose pairing was already taken up. One of them is an old icon's: what was paired since wins over it. */
const SEEN_KEY = 'rolla-addresses'

function seen(): string[] { try { const list = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown; return Array.isArray(list) ? list.map(String) : [] } catch { return [] } }
function save(pairing: PhonePairing | null): void {
  localStorage.removeItem(OLD_KEY)
  if (pairing) localStorage.setItem(PAIRING_KEY, JSON.stringify(pairing))
  else localStorage.removeItem(PAIRING_KEY)
  const fragment = pairing ? pairingFragment(pairing) : ''
  if (fragment && !seen().includes(fragment)) localStorage.setItem(SEEN_KEY, JSON.stringify([...seen(), fragment].slice(-20)))
  history.replaceState(history.state, '', fragment || location.pathname)
}

async function savedPairing(): Promise<PhonePairing | null> {
  const old = localStorage.getItem(OLD_KEY)
  if (isKey(old)) return { server: location.origin, room: await roomForSecret(old), device: null, key: old }
  try { return readPairing(JSON.parse(localStorage.getItem(PAIRING_KEY) ?? 'null')) } catch { return null }
}

const system = /iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iPad' : /Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser'
const platform: Platform = {
  kind: 'web',
  version: ROLLA_VERSION,
  deviceName: system,
  server: location.origin,
  save: pairing => { save(pairing); return Promise.resolve() },
  network: () => {
    // Only some browsers on Android say.
    const type = (navigator as { connection?: { type?: string } }).connection?.type
    return Promise.resolve(type === 'wifi' ? 'wifi' : type === 'cellular' ? 'mobile' : 'unknown')
  },
  onReturn: listener => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') listener() })
    window.addEventListener('online', listener)
  },
}

if ('serviceWorker' in navigator) void navigator.serviceWorker.getRegistrations().then(list => list.forEach(registration => void registration.unregister()))

async function open(): Promise<void> {
  const address = readPairingLink(location.href)
  let pairing = await savedPairing()
  if (address && address.kind !== 'pair' && !seen().includes(location.hash)) {
    pairing = address.kind === 'device'
      ? { server: address.server, room: address.room, device: address.device, key: address.key }
      : { server: address.server, room: await roomForSecret(address.secret), device: null, key: address.secret }
  }
  if (address?.kind === 'pair') {
    const { server, code, token } = address
    const here = location.href
    // The code works once: a reload must not try it again.
    history.replaceState(history.state, '', pairing ? pairingFragment(pairing) : location.pathname)
    const goOn = () => void start(platform, pairing, here)
    if (token) await offerApp(platform, server, appPairingLink(server, code, token), goOn)
    else goOn()
    return
  }
  save(pairing)
  await start(platform, pairing)
}
void open()
