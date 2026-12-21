// Error reports from Rolla's two Cloudflare Workers, the credits server (server/) and the phone
// viewer (phone/), sent to Sentry: what goes, and what never does.
//
// A Worker sends reports only when its SENTRY_DSN is set. What it sends: errors that were not
// caught, and every line the server prints with console.error (each tagged, such as "[proxy]").
// What it never sends: the request's headers (they carry the account's token), its body (the
// question asked), its query string, cookies, the address or place it came from, or anything about
// who sent it. Paths that name something private, such as a phone viewer room, are shortened first.
import { captureConsoleIntegration, type Breadcrumb, type CloudflareOptions, type ErrorEvent } from '@sentry/cloudflare'

export interface WorkerSentry {
  /** Which Worker sent the report: a tag on every report. */
  worker: 'credits' | 'phone'
  /** The Sentry project's DSN. Empty or unset: nothing is sent. */
  dsn: string | undefined
  /** Rewrites a URL path or a transaction name so it names nothing private. */
  hidePath?: (path: string) => string
}

/** Removes what a report must never carry. Exported for the tests. */
export function scrubEvent(event: ErrorEvent, hidePath: (path: string) => string = path => path): ErrorEvent {
  if (event.request) {
    let url: string | undefined
    try {
      const parsed = new URL(event.request.url ?? '')
      url = `${parsed.origin}${hidePath(parsed.pathname)}`
    } catch { url = undefined }
    event.request = { method: event.request.method, url }
  }
  if (event.transaction) event.transaction = hidePath(event.transaction)
  delete event.user
  if (event.contexts) delete event.contexts.culture
  return event
}

/** Keeps a fetch breadcrumb's method, status and address without its query: never its body. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb, hidePath: (path: string) => string = path => path): Breadcrumb {
  if (breadcrumb.category !== 'fetch' && breadcrumb.category !== 'http') return breadcrumb
  const data = breadcrumb.data ?? {}
  let url: string | undefined
  try {
    const parsed = new URL(String(data.url))
    url = `${parsed.origin}${hidePath(parsed.pathname)}`
  } catch { url = undefined }
  return { ...breadcrumb, data: { method: data.method, status_code: data.status_code, url } }
}

/** The options for Sentry.withSentry and Sentry.instrumentDurableObjectWithSentry. */
export function workerSentryOptions({ worker, dsn, hidePath }: WorkerSentry): CloudflareOptions {
  return {
    dsn: dsn?.trim() || undefined,
    // Collect nothing about the request or the person, so nothing private is ever gathered.
    // beforeSend and beforeBreadcrumb remove the rest, should a later SDK collect more.
    dataCollection: {
      userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false,
      genAI: { inputs: false, outputs: false }, databaseQueryData: false, stackFrameVariables: false
    },
    // Errors only: no performance tracing.
    tracesSampleRate: 0,
    // A console.error report shows where it was printed from.
    attachStacktrace: true,
    initialScope: { tags: { worker } },
    integrations: [captureConsoleIntegration({ levels: ['error'] })],
    beforeSend: event => scrubEvent(event, hidePath),
    beforeBreadcrumb: breadcrumb => scrubBreadcrumb(breadcrumb, hidePath)
  }
}
