// What the phone client needs from the app it runs in (mobile/src/main.ts), on an iPhone or an
// Android phone. Everything else here is the same code on both.
import type { PhoneEvent } from '../../src/renderer/src/phone-link'
import type { PhoneKind } from '../../src/shared/phone-pairing'
import type { PhoneNetwork } from '../../src/shared/phone-outcome'
import type { CreditsRequest } from './account'
import type { Cache } from './cache'
import type { LocalLibrary } from './connection'
import type { Saved } from './saved'

export type ScanResult = { text: string } | { cancelled: true }

export interface Platform {
  kind: PhoneKind
  /** The client's own version, which the computer is told. */
  version: string
  /** What the computer lists this phone as. */
  deviceName: string
  /** The phone server a typed code is for, and where the computers of an account are found, or null when the app was built without one. A scanned code names its own. */
  server: string | null
  /** Opens the sample library inside the app, for its code (demo.ts), or null where the app has none. */
  demo: ((changed: (event: PhoneEvent) => void) => LocalLibrary) | null
  /** Asks the credits server, which has the accounts, or null when the app was built without one: then there is no signing in, only codes. */
  credits: CreditsRequest | null
  /** Sends a report to the Rolla team (report.ts), or null when the app was built without a server that takes them. Fails with a message for the person. */
  report: ((text: string) => Promise<void>) | null
  /** Keeps the account and the libraries where this phone keeps secrets. */
  save(saved: Saved): Promise<void>
  network(): Promise<PhoneNetwork>
  /** Runs the listener when the person comes back to Rolla, or the phone's network changes. */
  onReturn(listener: () => void): void
  /** Scans a QR code with the camera. Fails with a message for the person when it can't. */
  scan(): Promise<ScanResult>
  /** Keeps the screen on, or lets it turn off again. */
  keepAwake(on: boolean): void
  /** Turns the screen sideways for a video that fills it, and back. */
  fullScreen(on: boolean): void
  /** Where a read-only copy of a library is kept, to show it before (or without) a connection. */
  cacheOf(library: string): Cache
}
