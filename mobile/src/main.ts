// The Rolla app for iPhone and Android: the phone client (phone/src/app.ts), shipped inside the app,
// with what a web page can't have: the camera scanner, the phone's own secret storage, a kept copy
// of the library, and a screen that turns and stays on.
import { App } from '@capacitor/app'
import { Capacitor, CapacitorHttp, registerPlugin, SystemBars } from '@capacitor/core'
import { Network } from '@capacitor/network'
import type { CreditsRequest } from '../../phone/src/account'
import { openCodeLink, start } from '../../phone/src/app'
import { indexedDbCaches } from '../../phone/src/cache'
import { demoLibrary } from '../../phone/src/demo'
import { h, problem, show, toast } from '../../phone/src/dom'
import type { Platform, ScanResult } from '../../phone/src/platform'
import { readSaved } from '../../phone/src/saved'
import { readPairingLink } from '../../src/shared/phone-pairing'

/** This app's own native code: ios/App/App/RollaNative.swift and android/…/RollaNativePlugin.java. */
interface RollaNative {
  deviceName(): Promise<{ name: string }>
  /** The account and the libraries (saved.ts), in the iPhone's Keychain or encrypted with a key in Android's Keystore. Both are named after the one pairing that apps before 1.2 kept there. */
  loadPairing(): Promise<{ value: string | null }>
  savePairing(options: { value: string | null }): Promise<void>
  scan(): Promise<ScanResult>
  keepAwake(options: { on: boolean }): Promise<void>
  fullScreen(options: { on: boolean }): Promise<void>
  /** The iPhone only: alerts, shown also while Rolla is closed. */
  alertsPermission(): Promise<{ state: 'ask' | 'allowed' | 'blocked' }>
  askForAlerts(): Promise<{ allowed: boolean }>
  alertsAddress(): Promise<{ token: string }>
  stopAlerts(): Promise<void>
  openAlertSettings(): Promise<void>
}
declare const ROLLA_VERSION: string
declare const ROLLA_PHONE_URL: string | null
declare const ROLLA_CREDITS_URL: string | null

/** A file of the sample library, which is inside the app (build-demo.mjs). */
async function demoFile(file: string): Promise<ArrayBuffer> {
  const answer = await fetch(`demo/${file}`)
  // On iPhone, Capacitor gives a video no status at all, which reads as 0. A file that isn't there fails there.
  if (!answer.ok && answer.status !== 0) throw new Error(`The app has no ${file}.`)
  return answer.arrayBuffer()
}

/** Sent by the phone itself, not the page, which the server would have to allow to read its answer. */
async function sendReport(server: string, message: string, platform: string): Promise<void> {
  const answer = await CapacitorHttp.post({
    url: `${server}/feedback`, headers: { 'Content-Type': 'application/json' }, data: { message, appVersion: ROLLA_VERSION, platform }, connectTimeout: 15_000, readTimeout: 15_000,
  }).catch(() => { throw new Error("Couldn't send it. Check your internet connection and try again.") })
  if (answer.status !== 200) throw new Error((answer.data as { error?: { message?: string } } | null)?.error?.message ?? "Couldn't send it. Try again later.")
}

/** The credits server, asked by the phone itself for the same reason. */
const askCredits = (server: string): CreditsRequest => async (method, path, { body, session } = {}) => {
  const { status, data } = await CapacitorHttp.request({
    method, url: `${server}${path}`, connectTimeout: 15_000, readTimeout: 15_000, ...(body ? { data: body } : {}),
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(session ? { Authorization: `Bearer ${session}` } : {}) },
  })
  return { status, data: data as unknown }
}

const native = registerPlugin<RollaNative>('RollaNative')

async function open(): Promise<void> {
  const kind = Capacitor.getPlatform() === 'android' ? 'android' as const : 'ios' as const
  const [{ name }, { value }, launch] = await Promise.all([native.deviceName(), native.loadPairing(), App.getLaunchUrl()])
  const platform: Platform = {
    kind,
    version: ROLLA_VERSION,
    deviceName: name,
    server: ROLLA_PHONE_URL,
    demo: changed => demoLibrary({ load: demoFile, changed, storage: localStorage }),
    report: ROLLA_CREDITS_URL === null ? null : message => sendReport(ROLLA_CREDITS_URL, message, kind === 'android' ? 'Android phone' : 'iPhone'),
    credits: ROLLA_CREDITS_URL === null ? null : askCredits(ROLLA_CREDITS_URL),
    save: saved => native.savePairing({ value: saved.account || saved.libraries.length ? JSON.stringify(saved) : null }),
    network: async () => {
      const { connectionType } = await Network.getStatus()
      return connectionType === 'wifi' ? 'wifi' : connectionType === 'cellular' ? 'mobile' : 'unknown'
    },
    onReturn: listener => {
      void App.addListener('appStateChange', ({ isActive }) => { if (isActive) listener() })
      void Network.addListener('networkStatusChange', ({ connected }) => { if (connected) listener() })
    },
    // Android's would come through Google's Firebase, which Rolla doesn't use.
    alerts: kind === 'ios' ? {
      permission: async () => (await native.alertsPermission()).state,
      ask: async () => (await native.askForAlerts()).allowed,
      address: async () => (await native.alertsAddress()).token,
      stop: () => native.stopAlerts(),
      settings: () => void native.openAlertSettings(),
    } : null,
    scan: () => native.scan(),
    keepAwake: on => void native.keepAwake({ on }),
    fullScreen: on => {
      void native.fullScreen({ on })
      void (on ? SystemBars.hide() : SystemBars.show())
    },
    cacheOf: indexedDbCaches('rolla'),
  }
  // Only links with a code: anything else that opens the app just opens it.
  const pairs = (url: string | undefined): url is string => url !== undefined && readPairingLink(url)?.kind === 'pair'
  const saved = await readSaved(value, localStorage.getItem('rolla-host'))
  // A reload of the page (iOS ends the page of an app in the background when memory runs low) keeps
  // the launch link, whose code was used: it is acted on once.
  const usedLink = sessionStorage.getItem('rolla-launch-link')
  const link = pairs(launch?.url) && launch.url !== usedLink ? launch.url : null
  if (link) sessionStorage.setItem('rolla-launch-link', link)
  await start(platform, saved, link)
  void App.addListener('appUrlOpen', ({ url }) => {
    if (!pairs(url) || sessionStorage.getItem('rolla-launch-link') === url) return
    sessionStorage.setItem('rolla-launch-link', url)
    openCodeLink(url)
  })
  // Android's back button.
  void App.addListener('backButton', ({ canGoBack }) => { if (canGoBack) history.back(); else void App.minimizeApp() })
}

// Nothing may leave a blank page: until the first screen is drawn, index.html's mark is what is there.
const starting = () => document.getElementById('starting') !== null
function couldNotStart(error: unknown): void {
  console.error(error)
  show(h('div', { class: 'status' }, h('h2', {}, "Rolla couldn't start"), problem('Something went wrong.', () => location.reload())))
}
window.addEventListener('error', event => { if (starting()) couldNotStart(event.error); else if (event.error) toast('Something went wrong. Try again.') })
// Safari shows :active, the look of a pressed button, only on a page that listens for touches.
document.addEventListener('touchstart', () => undefined, { passive: true })
open().catch(couldNotStart)
