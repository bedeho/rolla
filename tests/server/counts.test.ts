// The counts of downloads, sign-ups and returning users (server/src/counts.ts).
import { describe, expect, it } from 'vitest'
import { runCounts } from '../../server/src/counts'
import { shippedEnv, testServer } from './harness'

type Server = ReturnType<typeof testServer>
const DAY = 86_400_000
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15'
const click = (headers: Record<string, string> = {}) => ({ headers: { 'Sec-Fetch-Mode': 'navigate', 'User-Agent': SAFARI, ...headers } })
const DMG = '/download/Rolla-0.3.14-mac-arm64.dmg'
const ada = '11111111-1111-4111-8111-111111111111'
const bo = '22222222-2222-4222-8222-222222222222'
const use = (server: Server, id: string, extra: Record<string, unknown> = {}) => server.call('POST', '/usage', { body: { id, version: '0.3.15', platform: 'mac', ...extra } })
const downloads = (server: Server) => server.raw.prepare('SELECT day, kind, count FROM downloads ORDER BY day, kind').all()
const days = (server: Server) => server.raw.prepare('SELECT id, day, version, platform FROM shared_days ORDER BY day, id').all()
const daily = (server: Server) => runCounts(server.deps.db, server.deps.config, server.deps.sendAlert, server.deps.ipHashSecret, server.now())

describe('downloads from the website', () => {
  it('sends the browser on to GitHub and counts the click', async () => {
    const server = testServer()
    const response = await server.call('GET', DMG, click())
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('https://github.com/bedeho/rolla/releases/download/v0.3.14/Rolla-0.3.14-mac-arm64.dmg')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    await server.call('GET', DMG, click())
    await server.call('GET', '/download/Rolla-0.3.14-windows-x64-setup.exe', click())
    await server.settle()
    expect(downloads(server)).toEqual([{ day: '2026-12-18', kind: 'mac-arm64.dmg', count: 2 }, { day: '2026-12-18', kind: 'windows-x64-setup.exe', count: 1 }])
  })

  it('sends scripts, crawlers, preloads and resumed downloads on without counting them', async () => {
    const server = testServer()
    const uncounted: Record<string, string>[] = [
      { 'Sec-Fetch-Mode': '', 'User-Agent': 'curl/8.7.1' },
      { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
      { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/140.0 Safari/537.36' },
      { 'Sec-Purpose': 'prefetch;prerender' },
      { Range: 'bytes=1000-' }
    ]
    for (const headers of uncounted) expect((await server.call('GET', DMG, click(headers))).status).toBe(302)
    await server.settle()
    expect(downloads(server)).toEqual([])
  })

  it('goes to the latest release for a name it does not know, and nowhere but Rolla\'s releases', async () => {
    const server = testServer()
    for (const name of ['', 'Rolla-0.3.14-mac-arm64.zip', 'evil.exe', 'Rolla-0.3.14-constructor', '%2F%2Fexample.com']) {
      expect((await server.call('GET', `/download/${name}`, click())).headers.get('Location')).toBe('https://github.com/bedeho/rolla/releases/latest')
    }
    await server.settle()
    expect(downloads(server)).toEqual([])
  })

  it('still starts the download when it cannot be counted', async () => {
    const server = testServer()
    server.raw.exec('DROP TABLE downloads')
    expect((await server.call('GET', DMG, click())).headers.get('Location')).toContain('/v0.3.14/')
    await server.settle()
  })
})

describe('the days people share', () => {
  it('records each day once, and nothing about where it came from', async () => {
    const server = testServer()
    expect((await use(server, ada)).status).toBe(200)
    await use(server, ada)
    server.advance(DAY)
    await use(server, ada, { version: '0.3.16' })
    expect(days(server)).toEqual([
      { id: ada, day: '2026-12-18', version: '0.3.15', platform: 'mac' },
      { id: ada, day: '2026-12-19', version: '0.3.16', platform: 'mac' }
    ])
    expect(server.raw.prepare('SELECT COUNT(*) AS count FROM accounts').get()).toEqual({ count: 0 })
  })

  it('deletes everything someone shared when they stop, and no one else\'s', async () => {
    const server = testServer()
    await use(server, ada)
    await use(server, bo)
    expect((await server.call('POST', '/usage/stop', { body: { id: ada } })).status).toBe(200)
    expect(days(server)).toEqual([expect.objectContaining({ id: bo })])
  })

  it('refuses anything the app would not send', async () => {
    const server = testServer()
    for (const wrong of [{ id: 'ada' }, { id: null }, { version: 'latest' }, { version: '1.2.3\n4' }, { platform: 'amiga' }, { platform: 'toString' }]) {
      expect((await use(server, ada, wrong)).status).toBe(400)
    }
    expect((await server.call('POST', '/usage/stop', { body: {} })).status).toBe(400)
    expect(days(server)).toEqual([])
  })

  it('stops at the day\'s limit, and starts again the next day', async () => {
    const server = testServer({}, { SHARED_USE_PER_DAY: '1' })
    await use(server, ada)
    await use(server, bo)
    server.advance(DAY)
    await use(server, bo)
    expect(days(server)).toEqual([expect.objectContaining({ id: ada }), expect.objectContaining({ id: bo, day: '2026-12-19' })])
  })

  it('are deleted once they are old enough', async () => {
    const server = testServer({}, { SHARED_USE_KEPT_DAYS: '30' })
    await use(server, ada)
    server.advance(20 * DAY)
    await use(server, ada)
    server.advance(11 * DAY)
    await daily(server)
    expect(days(server)).toEqual([expect.objectContaining({ day: '2027-01-07' })])
  })
})

/** The path and query of the link to an account's page, as the owner's email gives it. */
const linkIn = (text: string) => /https:\/\/rolla-credits\.bedeho\.workers\.dev(\/ours\?\S+)/.exec(text)?.[1] ?? ''

describe('the owner\'s own accounts', () => {
  it('are left out through the link in the sign-up email, and put back the same way', async () => {
    const server = testServer()
    await server.signUp('ada')
    await server.settle()
    const link = linkIn(server.newAccountAlerts[0].text)
    const ours = () => (server.raw.prepare('SELECT ours FROM accounts').get() as { ours: number }).ours
    // Opening it changes nothing, so a mail program that checks links can't.
    const page = await server.call('GET', link)
    expect(await page.text()).toContain('This account counts as a sign-up')
    expect(page.headers.get('Content-Type')).toContain('text/html')
    expect(ours()).toBe(0)
    expect(await (await server.call('POST', link)).text()).toContain('This account is yours')
    expect(ours()).toBe(1)
    await server.call('POST', link)
    expect(ours()).toBe(0)
  })

  it('need the key from the email', async () => {
    const server = testServer()
    await server.signUp('ada')
    await server.signUp('bo')
    await server.settle()
    const [link, other] = server.newAccountAlerts.map(alert => linkIn(alert.text))
    const key = link.split('key=')[1]
    for (const path of ['/ours', link.replace(key, ''), link.replace(key, 'f'.repeat(64)), other.replace(/key=.*/, `key=${key}`)]) {
      expect((await server.call('POST', path)).status).toBe(404)
    }
    expect(server.raw.prepare('SELECT SUM(ours) AS ours FROM accounts').get()).toEqual({ ours: 0 })
  })
})

describe('the weekly email', () => {
  it('gives last week\'s downloads, sign-ups and returning users on Monday, once', async () => {
    // The harness starts on Friday 18 December 2026.
    const server = testServer()
    await server.call('GET', DMG, click())
    await server.signUp('early')
    await use(server, bo, { platform: 'windows' })
    server.advance(4 * DAY) // Tuesday the 22nd
    for (let i = 0; i < 3; i++) await server.call('GET', DMG, click())
    await server.call('GET', '/download/Rolla-0.3.14-windows-x64-setup.exe', click())
    await server.signUp('ada', '198.51.100.1')
    await server.signUp('mine', '198.51.100.2')
    await server.signIn('unfinished', '198.51.100.4')
    await server.call('POST', '/account/delete', { token: await server.signUp('gone', '198.51.100.5') })
    await use(server, ada)
    await use(server, bo, { platform: 'windows' })
    server.raw.prepare('UPDATE accounts SET ours = 1 WHERE id = ?').run(server.account('mine').id)
    await server.settle()
    await daily(server)
    server.advance(6 * DAY) // Monday the 28th
    await server.signUp('late', '198.51.100.3')
    await daily(server)
    await daily(server)
    server.advance(DAY)
    await daily(server)

    // One on Tuesday the 22nd, for the Monday before, and one on the 28th.
    expect(server.alerts.map(alert => alert.subject)).toEqual(['Rolla: 1 download and 1 new sign-up last week', 'Rolla: 4 downloads and 2 new sign-ups last week'])
    const { text } = server.alerts[1]
    expect(text.split('\n').slice(0, 13).join('\n')).toBe(`Rolla, Mon 21 Dec to Sun 27 Dec.

Downloads from the website: 4 (the week before: 1)
  Mac, Apple Silicon: 3
  Windows: 1

New sign-ups: 2 (the week before: 1). 3 so far.
  Left out: 1 account of yours.

Opened Rolla, of the people who share it: 2 computers (Mac 1, Windows 1)
  Came back, having opened it on more than one day: 1

The new accounts, by when they signed up (UTC). Open the address of one that is yours to leave it out.`)
    // Someone who only proved their address is not in it, and someone who has left still is.
    expect(text).toContain('\n  @ada, Tue 22 Dec at 12:00, no AI requests\n')
    expect(text).toContain('\n  Deleted since, Tue 22 Dec at 12:00, no AI requests\n')
    expect(text).toContain(server.account('ada').id)
    expect(text).not.toContain('unfinished')
  })

  it('is tried again the next day when it could not be sent, and not after that', async () => {
    let works = false
    const sent: string[] = []
    const server = testServer({ sendAlert: async subject => { if (!works) throw new Error('Resend is down'); sent.push(subject) } })
    server.advance(3 * DAY) // Monday the 21st
    await daily(server)
    works = true
    server.advance(DAY)
    await daily(server)
    server.advance(DAY)
    await daily(server)
    expect(sent).toEqual(['Rolla: 0 downloads and 0 new sign-ups last week'])
  })
})

describe('settings', () => {
  it('need the server\'s own address, without a path', () => {
    expect(() => testServer({}, { SERVER_URL: 'https://rolla.example/x' })).toThrow(/SERVER_URL must be an address/)
    expect(shippedEnv().SERVER_URL).toBe('https://rolla-credits.bedeho.workers.dev')
  })
})
