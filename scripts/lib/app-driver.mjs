// Starts Rolla and drives its window through the Chrome DevTools Protocol: a packaged one for
// scripts/smoke-app.mjs and scripts/update-test.mjs, the build in out/ for tests/window.
import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { APP } from './app-config.mjs'

/** The executable to start for an installed or unpacked app: Rolla.app, a folder, or an AppImage. */
export function appExecutable(app) {
  if (app.endsWith('.app')) return join(app, 'Contents', 'MacOS', readdirSync(join(app, 'Contents', 'MacOS'))[0])
  if (app.endsWith('.AppImage')) return app
  return [join(app, `${APP.name}.exe`), join(app, APP.slug)].find(path => existsSync(path)) ?? null
}

/**
 * Starts `executable` with `env` and connects to its window. `onExit` is called if the app exits,
 * whenever that is; `args` go before the driver's own. Resolves to { child, send, evaluate, rendererErrors,
 * output }, where `send` is any command of the protocol; throws, after stopping the app, if the window
 * never opens.
 */
export async function launchApp(executable, env, { onExit, args = [] } = {}) {
  // Chromium's sandbox needs a setuid helper that an unpacked folder (and CI) does not have.
  const all = [...args, '--remote-debugging-port=0', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
  const child = spawn(executable, all, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  if (onExit) child.on('exit', onExit)
  let output = ''
  const port = await new Promise((resolvePort, reject) => {
    const read = chunk => { output += chunk; const match = output.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//); if (match) resolvePort(Number(match[1])) }
    child.stderr.on('data', read); child.stdout.on('data', read)
    child.on('exit', code => reject(new Error(`The app exited (code ${code}) before it opened its window.\n${output.slice(-2000)}`)))
  })

  let page
  for (let i = 0; i < 100 && !page; i++) {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()).catch(() => [])
    page = targets.find(item => item.type === 'page' && item.url.endsWith('index.html'))
    if (!page) await new Promise(r => setTimeout(r, 200))
  }
  if (!page) { child.kill(); throw new Error('The app did not open its window.') }

  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolveOpen, reject) => { socket.onopen = resolveOpen; socket.onerror = reject })
  let nextId = 1
  const pending = new Map()
  const rendererErrors = []
  socket.onmessage = event => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') rendererErrors.push(message.params.args.map(arg => arg.value ?? arg.description).join(' '))
    if (message.method === 'Runtime.exceptionThrown') rendererErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') rendererErrors.push(message.params.entry.text)
  }
  // Closing the window ends the connection; a call still waiting then gets no answer.
  socket.onclose = () => { for (const resolveSend of pending.values()) resolveSend({ result: { result: { value: undefined } } }); pending.clear() }
  const send = (method, params = {}) => new Promise(resolveSend => { const id = nextId++; pending.set(id, resolveSend); socket.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  await send('Runtime.enable'); await send('Log.enable')

  let rendered = 0
  for (let i = 0; i < 50 && !rendered; i++) { await new Promise(r => setTimeout(r, 200)); rendered = await evaluate("document.getElementById('root')?.childElementCount ?? 0") }
  if (!rendered) { child.kill(); throw new Error('The window opened but the UI did not render.') }
  return { child, send, evaluate, rendererErrors, output: () => output }
}

/** The file at `parts` inside the app.asar archive at `path`, or null; read from its JSON header. */
export function readAsarFile(path, parts) {
  const fd = openSync(path, 'r')
  try {
    // A 16-byte prefix: bytes 4-7 give the header's size (the files start right after it), and
    // bytes 12-15 the length of the JSON in it.
    const prefix = Buffer.alloc(16); readSync(fd, prefix, 0, 16, 0)
    const json = Buffer.alloc(prefix.readUInt32LE(12)); readSync(fd, json, 0, json.length, 16)
    let node = JSON.parse(json.toString('utf8'))
    for (const part of parts) node = node?.files?.[part]
    if (!node || node.files || node.unpacked) return null
    const contents = Buffer.alloc(node.size); readSync(fd, contents, 0, node.size, 8 + prefix.readUInt32LE(4) + Number(node.offset))
    return contents
  } finally { closeSync(fd) }
}
