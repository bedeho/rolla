// Automatic crash and error reports, sent to Sentry so bugs people hit can be found and fixed.
// A build sends reports only when MAIN_VITE_SENTRY_DSN was set when it was built, and a person can
// turn them off in the Feedback dialog. Every report is scrubbed first (crash-scrub.ts).
import * as Sentry from '@sentry/electron/main'
import { app } from 'electron'
import { homedir, userInfo } from 'node:os'
import { scrubDeep, scrubText } from './crash-scrub'
import type { CrashReportsStatus } from '../shared/types'

const DSN = import.meta.env.MAIN_VITE_SENTRY_DSN?.trim() || undefined
/** Set in the main process once reports are on; utility processes inherit it and report too. */
const CRASH_REPORTS_ENV = 'ROLLA_CRASH_REPORTS'

let active = false

/**
 * Starts crash reporting, if this build has a DSN and enabled() says the person wants it. Call it
 * before the app's ready event and before protocol.registerSchemesAsPrivileged (Sentry adds its own
 * scheme, and keeps it when the app registers its own later). Reports from a build run from source
 * are skipped unless ROLLA_CRASH_REPORTS_IN_DEV=1, so development errors never mix with real ones.
 */
export function startCrashReports(enabled: () => boolean): boolean {
  if (!DSN || !enabled()) return false
  // Set where packaged apps are launched only to test them (.github/workflows/release.yml).
  if (process.env.ROLLA_CRASH_REPORTS_OFF === '1') return false
  if (!app.isPackaged && process.env.ROLLA_CRASH_REPORTS_IN_DEV !== '1') return false
  const home = homedir()
  let user = ''
  try { user = userInfo().username } catch { /* no user name to remove */ }
  const scrub = (text: string) => scrubText(text, home, user)
  Sentry.init({
    dsn: DSN,
    // No IP address, cookies, headers, request bodies or query strings.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    // The values of local variables could hold a key, a question or a transcript.
    integrations: defaults => defaults.filter(integration => !integration.name.startsWith('LocalVariables')),
    // Turning reports off applies at once (see stopCrashReports): nothing more is sent in this run.
    beforeSend: event => (enabled() ? scrubDeep(event, scrub) : null),
    beforeBreadcrumb: breadcrumb => scrubDeep(breadcrumb, scrub)
  })
  process.env[CRASH_REPORTS_ENV] = '1'
  active = true
  return true
}

/** Stops sending anything, the session counts Sentry keeps included, until Rolla next opens with reports on. */
export function stopCrashReports(): void {
  if (!active) return
  active = false
  delete process.env[CRASH_REPORTS_ENV]
  void Sentry.close()
}

export function crashReportsStatus(enabled: boolean): CrashReportsStatus {
  return { available: Boolean(DSN), enabled, active: active && enabled }
}
