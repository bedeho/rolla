// What the tests in tests/window share: Rolla's own window, used as a person would, and the credits
// server's real code on an address of this computer.
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { launchApp } from '../../scripts/lib/app-driver.mjs'
import { ROOT, electronBinary } from '../../scripts/lib/common.mjs'
import { handle } from '../../server/src/app'
import { testServer } from '../server/harness'

/** What a test undoes when it is over, the last first. */
export type CleanUp = Array<() => unknown>

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

/** Puts the server on an address of this computer, and keeps what it was asked. */
export async function listen(server: ReturnType<typeof testServer>, cleanUp: CleanUp): Promise<{ url: string; asked: string[] }> {
  const asked: string[] = []
  const http = createServer(async (incoming, reply) => {
    const { method = 'GET', url = '/' } = incoming
    asked.push(`${method} ${url}`)
    const body: Buffer[] = []
    for await (const piece of incoming) body.push(piece as Buffer)
    const request = new Request(`https://rolla.test${url}`, { method, headers: incoming.headers as Record<string, string>, body: body.length ? Buffer.concat(body) : undefined })
    request.headers.set('CF-Connecting-IP', '203.0.113.7')
    const response = await handle(request, server.deps)
    reply.writeHead(response.status, Object.fromEntries(response.headers))
    for await (const piece of response.body ?? []) reply.write(piece)
    reply.end()
  })
  await new Promise<void>(ready => http.listen(0, '127.0.0.1', ready))
  cleanUp.push(() => { http.closeAllConnections(); http.close() })
  return { url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, asked }
}

/** A whole reply of OpenAI's that says `text`. */
export const says = (text: string) => ({
  id: 'resp_1', created_at: 0, model: 'gpt', status: 'completed',
  output: [{ id: 'msg_1', type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 0 }, output_tokens: 100, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1100 },
})

/**
 * In the page: the middle of the button that says `label`, once a click there would reach it. A string says
 * what is in the way. One that says just that comes before one that only begins with it. The page then
 * keeps whether that button was clicked, in `window.reached`.
 */
const FIND = (label: string, within: string) => `(() => {
  const label = ${JSON.stringify(label.toLowerCase())}
  // In lower case: some labels are only shown in capitals. By its title too: the top bar shows some only as
  // icons where it is short of room, as it is on Windows, whose window buttons are in it.
  const names = button => [button.getAttribute('aria-label') ?? button.innerText, button.title].map(name => name.replace(/\\s+/g, ' ').trim().toLowerCase())
  const all = [...document.querySelectorAll(${JSON.stringify(within)} + ' button')].filter(button => button.getClientRects().length)
  const found = all.find(button => names(button).includes(label)) ?? all.find(button => names(button).some(name => name.startsWith(label)))
  if (!found) return 'there is none'
  if (found.disabled) return 'it is disabled'
  found.scrollIntoView({ block: 'nearest' })
  const { x, y, width, height } = found.getBoundingClientRect()
  const at = { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
  const top = document.elementFromPoint(at.x, at.y)
  if (!found.contains(top)) return 'it is covered by ' + (top?.className || top?.tagName || 'nothing')
  window.reached = false
  found.addEventListener('click', () => { window.reached = true }, { capture: true, once: true })
  return at
})()`

/** Rolla's window, used with the mouse and the keyboard, waiting for each thing as a person would. */
export async function openRolla(env: Record<string, string>, cleanUp: CleanUp) {
  // Electron shows a message on the screen, and waits, when there is no app to start.
  if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) throw new Error('There is no build to test. Run npm run build first.')
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ELECTRON_|VITEST|OPENAI_|NODE_ENV$|NODE_OPTIONS$)/.test(name)))
  const app = await launchApp(electronBinary(), {
    ...inherited, ROLLA_DISABLE_UPDATES: '1',
    // Off the screen of whoever runs it, except in CI, as in the other launch tests.
    ...(process.env.CI ? {} : { ROLLA_HIDE_WINDOW: process.env.ROLLA_HIDE_WINDOW ?? '1' }),
    ...env,
  }, {
    // Neither the keychain nor the keyring of whoever runs it is touched, or asks them anything. Tests that run
    // at the same time cover each other's windows; Chromium would stop drawing those, and a click in one would
    // wait for seconds, or land where a button no longer is.
    args: ['--require', join(ROOT, 'scripts', 'lib', 'pick-folder.cjs'), ROOT, '--use-mock-keychain', '--password-store=basic', '--disable-backgrounding-occluded-windows'],
  })
  cleanUp.push(async () => {
    const gone = new Promise(done => app.child.once('exit', done))
    if (app.child.exitCode !== null || app.child.signalCode !== null) return
    app.child.kill()
    if (await Promise.race([gone, pause(20_000).then(() => 'still there')]) === 'still there') { app.child.kill('SIGKILL'); await gone }
  })
  // The same page on every computer, however small its screen: the top bar drops labels it has no room for.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 0, mobile: false })
  const text = (within = 'body') => app.evaluate(`document.querySelector(${JSON.stringify(within)})?.innerText ?? ''`) as Promise<string>
  /** Asks until `good` has an answer, and otherwise fails with what the window shows. */
  const until = async <T>(what: string, good: () => Promise<T | false | null | undefined>, seconds = 20): Promise<T> => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(100)) { const answer = await good(); if (answer) return answer }
    throw new Error(`${what}. After ${seconds} seconds the window showed:\n${await text()}\n\nThe app said:\n${app.output().slice(-3000)}`)
  }
  return {
    rendererErrors: app.rendererErrors,
    evaluate: app.evaluate,
    send: app.send,
    until,
    sees: (words: string, { within = 'body', seconds = 20 } = {}) => until(`“${words}” never appeared`, async () => (await text(within)).includes(words), seconds),
    /**
     * Clicks the button that says `label`, once it is there, enabled, still and on top. Tries again if the
     * button moved as it was clicked: the top bar rearranges itself when what is in it changes.
     */
    async click(label: string, within = 'body') {
      let last: unknown; let reason: unknown
      await until(`“${label}” could not be clicked`, async () => {
        const found = await app.evaluate(FIND(label, within)) as { x: number; y: number } | string
        const still = JSON.stringify(found) === JSON.stringify(last)
        last = found
        if (typeof found === 'string') { reason = found; return false }
        if (!still) { reason = 'it is moving'; return false }
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...found, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
        reason = 'it moved away as it was clicked'
        return await app.evaluate('window.reached') as boolean
      }).catch((error: Error) => { throw new Error(`${error.message}\n\nThe button: ${String(reason)}.`) })
    },
    type: (words: string) => app.send('Input.insertText', { text: words }),
    focus: (field: string) => app.evaluate(`document.querySelector(${JSON.stringify(field)}).focus()`),
  }
}
