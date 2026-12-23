// Where the Rolla phone app can be got: its pages in the App Store and on Google Play. The phone server
// knows them (IOS_APP_PAGE and ANDROID_APP_PAGE in phone/wrangler.toml, told by GET /status), so a
// Rolla that is already installed links to a store as soon as the app is in it.

/** The app's page in each store, or null while it isn't there. */
export interface PhoneApps { ios: string | null; android: string | null }
export const NO_PHONE_APPS: PhoneApps = { ios: null, android: null }

const STORES = { ios: 'apps.apple.com', android: 'play.google.com' } as const

/** An address of that store itself, or null: these open in the person's browser. */
function storePage(value: unknown, host: string): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.protocol === 'https:' && url.host === host && !url.username && !url.password ? url.href : null
}

/** The store pages in the phone server's answer to GET /status. */
export function readPhoneApps(status: unknown): PhoneApps {
  const app = ((status ?? {}) as { app?: unknown }).app
  const pages = (typeof app === 'object' && app !== null ? app : {}) as Record<string, unknown>
  return { ios: storePage(pages.ios, STORES.ios), android: storePage(pages.android, STORES.android) }
}

/** Whether there is a store to get the app from. */
export const inAnyStore = (apps: PhoneApps): boolean => apps.ios !== null || apps.android !== null

/** The phones the app can be got for now, in words. */
export function phonesServed(apps: PhoneApps): string {
  return apps.ios && apps.android ? 'iPhone and Android' : apps.android ? 'Android' : 'iPhone'
}
