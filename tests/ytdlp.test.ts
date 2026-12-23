// The bundled yt-dlp itself, run the way Rolla runs it, against a local server instead of YouTube.
// This is what shows that a new yt-dlp version still understands Rolla's options, reports its
// progress in the same way, carries on from half a file and joins picture and sound with ffmpeg.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ffmpegPath } from '../src/main/ffmpeg'
import { Ytdlp, ytdlpPath, ytdlpVersion, type Progress } from '../src/main/ytdlp'
import { removeTemp } from './helpers/temp'

const program = ytdlpPath()
// `npm run setup` puts it there; CI always runs that, so there a missing one is a failure.
describe.skipIf(!existsSync(program) && !process.env.CI)('the bundled yt-dlp', { timeout: 60_000 }, () => {
  let root: string
  let server: Server
  let address: string
  /** Bytes a second for the slow file, and where each request for it started. */
  let throttle = Infinity
  let starts: number[] = []
  /** How long the server takes over each answer. */
  let delay = 0
  const media = () => join(root, 'media')

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'rolla-ytdlp-'))
    mkdirSync(media())
    const ffmpeg = (args: string[]) => execFileSync(ffmpegPath!, ['-y', '-v', 'error', ...args], { cwd: media() })
    const input = ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']
    ffmpeg([...input, '-movflags', '+faststart', 'whole.mp4'])
    // Picture and sound apart, as YouTube has them.
    ffmpeg([...input, '-g', '50', '-f', 'dash', '-seg_duration', '2', 'apart.mpd'])
    server = createServer(async (request, response) => {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay))
      const name = decodeURIComponent(new URL(request.url!, 'http://x').pathname.slice(1)).replace(/^slow-/, '')
      const path = join(media(), name)
      if (name === 'refused.mp4') { response.writeHead(403).end(); return }
      if (!existsSync(path)) { response.writeHead(404).end(); return }
      const size = statSync(path).size
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
      const [from, to] = range ? [Number(range[1]), range[2] ? Number(range[2]) : size - 1] : [0, size - 1]
      response.writeHead(range ? 206 : 200, { 'content-type': name.endsWith('.mpd') ? 'application/dash+xml' : 'video/mp4', 'content-length': to - from + 1, 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) })
      if (request.method === 'HEAD') { response.end(); return }
      const data = readFileSync(path).subarray(from, to + 1)
      if (!request.url!.startsWith('/slow-') || throttle === Infinity) { response.end(data); return }
      starts.push(from)
      let sent = 0
      const timer = setInterval(() => {
        const chunk = data.subarray(sent, sent + throttle / 20)
        sent += chunk.length
        response.write(chunk)
        if (sent >= data.length) { clearInterval(timer); response.end() }
      }, 50)
      response.on('close', () => clearInterval(timer))
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }, 120_000)
  afterAll(() => { server.closeAllConnections(); server.close(); removeTemp(root) })

  const ytdlp = (options: { stallMs?: number; url?: (id: string) => string } = {}) => new Ytdlp({ program, ffmpeg: ffmpegPath, cacheDir: join(root, 'cache'), videoUrl: options.url ?? (id => `${address}/${id}`), stallMs: options.stallMs })
  const folder = (name: string) => { const path = join(root, name); mkdirSync(path); return path }
  const never = new AbortController().signal
  const videoIn = (path: string) => readdirSync(path).find(name => /^video\.(?!info)[a-z0-9]+$/.test(name))
  const streams = (path: string) => { try { execFileSync(ffmpegPath!, ['-hide_banner', '-i', path], { stdio: 'pipe' }); return '' } catch (error) { return String((error as { stderr: Buffer }).stderr) } }

  it('is the version Rolla pins', () => {
    const pin = JSON.parse(readFileSync(join(__dirname, '..', 'scripts', 'yt-dlp.json'), 'utf8')) as { version: string }
    expect(ytdlpVersion(program)).toBe(pin.version)
    expect(execFileSync(program, ['--ignore-config', '--version'], { encoding: 'utf8' }).trim()).toBe(pin.version)
  })

  it('downloads a video with its details, and reports how far it is', async () => {
    const target = folder('whole')
    const seen: Progress[] = []
    await ytdlp().download('whole.mp4', target, progress => seen.push(progress), never)
    expect(videoIn(target)).toBe('video.mp4')
    expect(readFileSync(join(target, 'video.mp4')).equals(readFileSync(join(media(), 'whole.mp4')))).toBe(true)
    expect(JSON.parse(readFileSync(join(target, 'video.info.json'), 'utf8'))).toHaveProperty('title')
    expect(seen.some(progress => progress.step === 'downloading' && progress.progress !== null)).toBe(true)
  })

  it('joins picture and sound that YouTube has apart into one MP4', async () => {
    const target = folder('apart')
    const seen: Progress[] = []
    // Slow enough for progress to be told between the pieces, where the size yt-dlp guesses jumps about.
    delay = 300
    try { await ytdlp().download('apart.mpd', target, progress => seen.push(progress), never) } finally { delay = 0 }
    expect(readdirSync(target).sort()).toEqual(['video.info.json', 'video.mp4'])
    const info = streams(join(target, 'video.mp4'))
    expect(info).toContain('Video: h264')
    expect(info).toContain('Audio: aac')
    expect(seen.some(progress => progress.step === 'finishing')).toBe(true)
    // It starts at nothing and never runs backwards, within the picture or from it to the sound.
    const shares = seen.flatMap(progress => (progress.step === 'downloading' && progress.progress !== null ? [progress.progress] : []))
    expect(shares[0]).toBe(0)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
  })

  it('carries on from the bytes it has after being stopped', async () => {
    const target = folder('stopped')
    const size = statSync(join(media(), 'whole.mp4')).size
    throttle = size / 6
    starts = []
    const controller = new AbortController()
    const first = ytdlp().download('slow-whole.mp4', target, progress => { if ((progress.progress ?? 0) > 0.3) controller.abort(new Error('stopped')) }, controller.signal)
    await expect(first).rejects.toThrow('stopped')
    const part = readdirSync(target).find(name => name.endsWith('.part'))
    expect(part).toBeDefined()
    throttle = size * 100
    await ytdlp().download('slow-whole.mp4', target, () => undefined, never)
    expect(Math.max(...starts)).toBeGreaterThan(size * 0.1)
    expect(readFileSync(join(target, 'video.mp4')).equals(readFileSync(join(media(), 'whole.mp4')))).toBe(true)
  })

  it('ends by itself when Rolla is killed, so the next run has the file to itself', async () => {
    const target = folder('orphan')
    throttle = statSync(join(media(), 'whole.mp4')).size / 25
    // Stands in for Rolla: starts yt-dlp the way ytdlp.ts does, says its process id, and is killed.
    const script = `const { spawn } = require('node:child_process'); const child = spawn(${JSON.stringify(program)}, ${JSON.stringify(['--ignore-config', '--newline', '--progress', '--progress-delta', '0.5', '--paths', target, '--output', 'video.%(ext)s', `${address}/slow-whole.mp4`])}, { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' }); child.stdout.on('data', data => { if (/%/.test(data)) console.log(child.pid) }); child.stderr.resume()`
    const parent = spawn(process.execPath, ['-e', script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] })
    const pid = await new Promise<number>(resolve => parent.stdout.once('data', data => resolve(Number(String(data).trim().split('\n')[0]))))
    const running = () => { try { process.kill(pid, 0); return true } catch { return false } }
    expect(running()).toBe(true)
    parent.kill('SIGKILL')
    const killed = Date.now()
    while (running() && Date.now() - killed < 15_000) await new Promise(resolve => setTimeout(resolve, 100))
    expect(running()).toBe(false)
  })

  it('gives up on a download that has gone quiet', async () => {
    throttle = 0
    await expect(ytdlp({ stallMs: 4000 }).download('slow-whole.mp4', folder('quiet'), () => undefined, never)).rejects.toMatchObject({ kind: 'offline' })
  })

  it('says when it can’t connect, and when it is refused', async () => {
    const [unreachable, refused] = await Promise.allSettled([
      ytdlp({ url: () => 'http://127.0.0.1:9/video.mp4' }).download('x', folder('unreachable'), () => undefined, never),
      ytdlp().download('refused.mp4', folder('refused'), () => undefined, never),
    ])
    // What yt-dlp printed is shown when this fails: each system words a lost connection its own way.
    expect(unreachable, String((unreachable as PromiseRejectedResult).reason?.output)).toMatchObject({ status: 'rejected', reason: { kind: 'offline' } })
    expect(refused).toMatchObject({ status: 'rejected', reason: { kind: 'outdated' } })
  })

  it('says when the program itself is missing', async () => {
    await expect(new Ytdlp({ program: join(root, 'nothing'), ffmpeg: ffmpegPath, cacheDir: root }).video('x', never)).rejects.toMatchObject({ kind: 'program' })
  })
})
