// The installers' speech model step: the macOS and Linux download script run against a local
// server, and every installer kept in step with the one model definition and with where the app looks.
import { createHash } from 'node:crypto'
import { execFile, execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ROOT, WHISPER, WHISPER_MODEL as SCRIPTS_MODEL } from '../scripts/lib/common.mjs'
import { debScripts, installedModelDir as scriptsInstalledModelDir } from '../scripts/lib/installer.mjs'
import { WHISPER_MODEL, installedModelDir } from '../src/main/whisper'
import { removeTemp } from './helpers/temp'

const installer = join(ROOT, 'resources', 'installer')
const read = (name: string) => readFileSync(join(installer, name), 'utf8')
const temporary: string[] = []
const servers: Server[] = []
afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve))
  for (const dir of temporary.splice(0)) removeTemp(dir)
})

describe('the speech model definition', () => {
  it('is the same for the app, the scripts and `npm run setup`', () => {
    expect(WHISPER_MODEL).toEqual({ file: 'ggml-small.bin', url: expect.stringMatching(/^https:\/\//), sha256: expect.stringMatching(/^[0-9a-f]{64}$/), bytes: expect.any(Number) })
    expect(SCRIPTS_MODEL).toEqual(WHISPER_MODEL)
    expect({ url: WHISPER.modelUrl, sha256: WHISPER.modelSha256, bytes: WHISPER.modelBytes }).toEqual({ url: WHISPER_MODEL.url, sha256: WHISPER_MODEL.sha256, bytes: WHISPER_MODEL.bytes })
  })

  it('is what the Windows installer reads', () => {
    const nsh = read('whisper-model.nsh')
    for (const key of ['WHISPER_MODEL_FILE', 'WHISPER_MODEL_URL', 'WHISPER_MODEL_SHA256', 'WHISPER_MODEL_BYTES']) {
      expect(nsh).toContain(`"${key}=" ${key}`)
      expect(read('whisper-model.conf')).toMatch(new RegExp(`^${key}=\\S+$`, 'm'))
    }
  })
})

describe("the installers' model folders", () => {
  it('match where the app looks', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) expect(scriptsInstalledModelDir(platform, { LOCALAPPDATA: 'C:\\L' })).toBe(installedModelDir(platform, { LOCALAPPDATA: 'C:\\L' }))
    expect(read('rolla-postinstall')).toContain(`'${installedModelDir('darwin')}'`)
    expect(read('whisper-model.nsh')).toContain('ReadEnvStr $rollaModelDir LOCALAPPDATA')
    expect(read('whisper-model.nsh')).toContain('StrCpy $rollaModelDir "$rollaModelDir\\Rolla\\whisper"')
    expect(installedModelDir('win32', { LOCALAPPDATA: 'C:\\L' })).toBe('C:\\L\\Rolla\\whisper')
  })

  it("add the model step to electron-builder's own .deb scripts", () => {
    const { afterInstall, afterRemove } = debScripts()
    expect(afterInstall).toMatch(/^#!\/bin\/bash/)
    expect(afterInstall).toContain('update-alternatives --install')
    expect(afterInstall).toContain(`/bin/sh '/opt/\${sanitizedProductName}/resources/installer/install-whisper-model.sh' '/var/lib/rolla/whisper' || exit 1`)
    expect(afterRemove).toContain('update-alternatives --remove')
    expect(afterRemove).toMatch(/remove\|purge\) rm -rf '\/var\/lib\/rolla\/whisper'/)
    // electron-builder fills in ${name} itself and fails on a name it doesn't know.
    for (const script of [afterInstall, afterRemove]) for (const [, name] of script.matchAll(/\$\{([a-zA-Z]+)\}/g)) expect(['executable', 'sanitizedProductName']).toContain(name)
  })

  it('are executable where the installer runs them', () => {
    if (process.platform === 'win32') return
    for (const name of ['rolla-postinstall', 'install-whisper-model.sh']) expect(statSync(join(installer, name)).mode & 0o111).not.toBe(0)
  })
})

// The script is the same on macOS and Linux; Windows does this in NSIS instead.
describe.skipIf(process.platform === 'win32')('install-whisper-model.sh', () => {
  const model = Buffer.from('a stand-in for the 466 MB model '.repeat(4096))
  const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

  /** The script and a model definition pointing at a local server that answers with `body`. */
  async function setup(body: Buffer | null, definition = { sha256: sha256(model), bytes: model.length }) {
    const server = createServer((_request, response) => {
      requests++
      if (!body) { response.writeHead(404).end(); return }
      response.writeHead(200, { 'Content-Length': body.length }).end(body)
    })
    servers.push(server)
    let requests = 0
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const dir = mkdtempSync(join(tmpdir(), 'rolla-installer-')); temporary.push(dir)
    mkdirSync(join(dir, 'scripts'))
    copyFileSync(join(installer, 'install-whisper-model.sh'), join(dir, 'scripts', 'install-whisper-model.sh'))
    writeFileSync(join(dir, 'scripts', 'whisper-model.conf'), [
      'WHISPER_MODEL_FILE=ggml-small.bin',
      `WHISPER_MODEL_URL=http://127.0.0.1:${(server.address() as AddressInfo).port}/ggml-small.bin`,
      `WHISPER_MODEL_SHA256=${definition.sha256}`,
      `WHISPER_MODEL_BYTES=${definition.bytes}`
    ].join('\n'))
    const target = join(dir, 'Application Support', 'Rolla', 'whisper')
    const install = (env: NodeJS.ProcessEnv = process.env) => new Promise<{ code: number; stdout: string; stderr: string }>(resolve =>
      execFile('/bin/sh', [join(dir, 'scripts', 'install-whisper-model.sh'), target], { env }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stdout, stderr })))
    return { dir, target, install, requests: () => requests }
  }

  it('downloads the model, checks it and moves it into place', async () => {
    const { target, install } = await setup(model)
    const result = await install()
    expect(result).toMatchObject({ code: 0 })
    expect(result.stdout).toContain('Installed Rolla\'s speech model')
    expect(readFileSync(join(target, 'ggml-small.bin'))).toEqual(model)
    expect(statSync(join(target, 'ggml-small.bin')).mode & 0o777).toBe(0o644)
    expect(existsSync(join(target, 'ggml-small.bin.download'))).toBe(false)
  })

  it('keeps a model that is already there and correct, without downloading', async () => {
    const { install, requests } = await setup(model)
    await install()
    const again = await install()
    expect(again.code).toBe(0)
    expect(again.stdout).toContain('already installed')
    expect(requests()).toBe(1)
  })

  it('replaces a damaged model', async () => {
    const { target, install, requests } = await setup(model)
    mkdirSync(target, { recursive: true }); writeFileSync(join(target, 'ggml-small.bin'), 'damaged')
    expect((await install()).code).toBe(0)
    expect(readFileSync(join(target, 'ggml-small.bin'))).toEqual(model)
    expect(requests()).toBe(1)
  })

  it('fails, and keeps nothing, when the checksum is wrong', async () => {
    const { target, install } = await setup(model, { sha256: '0'.repeat(64), bytes: model.length })
    const result = await install()
    expect(result.code).toBe(1)
    expect(result.stderr.trim().split('\n').at(-1)).toMatch(/^Rolla: The downloaded speech model did not match its checksum .*Install Rolla again/)
    expect(existsSync(join(target, 'ggml-small.bin'))).toBe(false)
    expect(existsSync(join(target, 'ggml-small.bin.download'))).toBe(false)
  })

  it('fails when the download is cut short', async () => {
    const { target, install } = await setup(model.subarray(0, 1000), { sha256: sha256(model), bytes: model.length })
    const result = await install()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`stopped at 1000 of ${model.length} bytes`)
    expect(existsSync(join(target, 'ggml-small.bin'))).toBe(false)
  })

  // rolla-postinstall itself, with its /Library folder swapped for a temporary one.
  it.skipIf(process.platform !== 'darwin')("the .pkg's postinstall passes the result on, with the reason", async () => {
    for (const body of [model, null]) {
      const { dir, target } = await setup(body)
      const script = read('rolla-postinstall').replace(`'${installedModelDir('darwin')}'`, `'${target}'`)
      expect(script).toContain(target)
      writeFileSync(join(dir, 'scripts', 'rolla-postinstall'), script)
      const result = await new Promise<{ code: number; stderr: string }>(resolve =>
        execFile('/bin/sh', [join(dir, 'scripts', 'rolla-postinstall')], { env: { ...process.env, COMMAND_LINE_INSTALL: '1' } }, (error, _stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stderr })))
      if (body) expect(result.code).toBe(0)
      else expect(result).toMatchObject({ code: 1, stderr: expect.stringContaining('Rolla: Could not download the speech model') })
      expect(existsSync(join(target, 'ggml-small.bin'))).toBe(Boolean(body))
    }
  })

  // Some Linux desktops have wget but not curl.
  const which = (tool: string) => { try { return execFileSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim() } catch { return '' } }
  it.skipIf(!which('wget'))('downloads with wget when there is no curl', async () => {
    const { dir, target, install } = await setup(model)
    const bin = join(dir, 'bin'); mkdirSync(bin)
    for (const tool of ['dirname', 'wc', 'tr', 'cut', 'sha256sum', 'shasum', 'mkdir', 'rm', 'chmod', 'mv', 'wget']) { const path = which(tool); if (path) symlinkSync(path, join(bin, tool)) }
    const result = await install({ ...process.env, PATH: bin })
    expect(result).toMatchObject({ code: 0 })
    expect(readFileSync(join(target, 'ggml-small.bin'))).toEqual(model)
  })

  it('fails with a clear reason when the server refuses', async () => {
    const { target, install } = await setup(null)
    const result = await install()
    expect(result.code).toBe(1)
    expect(result.stderr.trim().split('\n').at(-1)).toMatch(/^Rolla: Could not download the speech model .*Check the internet connection/)
    expect(existsSync(join(target, 'ggml-small.bin'))).toBe(false)
  })
})
