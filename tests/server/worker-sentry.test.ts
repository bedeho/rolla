import type { ErrorEvent } from '@sentry/cloudflare'
import { describe, expect, it } from 'vitest'
import { scrubBreadcrumb, scrubEvent, workerSentryOptions } from '../../src/shared/worker-sentry'

const event = (): ErrorEvent => ({
  type: undefined,
  transaction: 'GET /signal/abcdefghijklmnopqrstuvwxyz012345',
  user: { ip_address: '203.0.113.7', id: 'someone' },
  contexts: { culture: { timezone: 'Europe/Oslo' }, cloud_resource: { 'cloud.provider': 'cloudflare' } },
  request: {
    method: 'POST',
    url: 'https://rolla.example.workers.dev/signal/abcdefghijklmnopqrstuvwxyz012345?role=phone',
    headers: { Authorization: 'Bearer session-token', 'CF-Connecting-IP': '203.0.113.7' },
    cookies: { session: 'x' },
    data: '{"input":"How do I pass the half guard?"}',
    query_string: 'role=phone',
    env: { REMOTE_ADDR: '203.0.113.7' }
  }
})

describe('error reports from the Workers', () => {
  it('keep only the method and the address without its query', () => {
    const scrubbed = scrubEvent(event())
    expect(scrubbed.request).toEqual({ method: 'POST', url: 'https://rolla.example.workers.dev/signal/abcdefghijklmnopqrstuvwxyz012345' })
    expect(scrubbed.user).toBeUndefined()
    expect(scrubbed.contexts).toEqual({ cloud_resource: { 'cloud.provider': 'cloudflare' } })
    expect(JSON.stringify(scrubbed)).not.toMatch(/session-token|203\.0\.113\.7|half guard/)
  })

  it('take private names out of paths and transaction names', () => {
    const { beforeSend } = workerSentryOptions({ worker: 'phone', dsn: 'https://key@example.ingest.sentry.io/1', hidePath: path => path.replace(/\/signal\/[^/]+/, '/signal/:room') })
    const scrubbed = beforeSend!(event(), {}) as ErrorEvent
    expect(scrubbed.request?.url).toBe('https://rolla.example.workers.dev/signal/:room')
    expect(scrubbed.transaction).toBe('GET /signal/:room')
  })

  it('keep no body or query in fetch breadcrumbs', () => {
    const crumb = scrubBreadcrumb({ category: 'fetch', data: { method: 'POST', status_code: 500, url: 'https://api.openai.com/v1/responses?x=1', request_body: '{"input":"secret question"}' } })
    expect(crumb.data).toEqual({ method: 'POST', status_code: 500, url: 'https://api.openai.com/v1/responses' })
    expect(scrubBreadcrumb({ category: 'console', message: '[proxy] something' })).toEqual({ category: 'console', message: '[proxy] something' })
  })

  it('send nothing without a DSN, and tag each report with its Worker', () => {
    expect(workerSentryOptions({ worker: 'credits', dsn: undefined }).dsn).toBeUndefined()
    expect(workerSentryOptions({ worker: 'credits', dsn: '  ' }).dsn).toBeUndefined()
    const options = workerSentryOptions({ worker: 'credits', dsn: ' https://key@example.ingest.sentry.io/1 ' })
    expect(options.dsn).toBe('https://key@example.ingest.sentry.io/1')
    expect(options.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false })
    expect(options.initialScope).toEqual({ tags: { worker: 'credits' } })
  })
})
