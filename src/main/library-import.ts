import { spawn } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { ffmpegPath } from './ffmpeg'

export type ImportedFile = { path: string; size: number; mtimeMs: number }
export type FolderContents = { videos: ImportedFile[]; coverPath: string | null; ignored: string[] }
export type MediaSelection = { videoPaths: string[]; imagePaths: string[]; coverPath: string | null; ignored: string[] }

async function imageMagic(path: string): Promise<boolean> {
  // Reading the header can wait on iCloud. Keep Electron responsive and let a
  // provider error reach the caller so the file can be checked again.
  const fd = await open(path, 'r')
  try {
    const bytes = Buffer.alloc(32)
    const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0)
    if (!bytesRead) throw new Error(`Could not read the media header from ${path}.`)
    return (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
      bytes.subarray(0, 6).toString() === 'GIF87a' || bytes.subarray(0, 6).toString() === 'GIF89a' ||
      bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ||
      bytes.subarray(4, 12).toString() === 'ftypavif' || bytes.subarray(4, 12).toString() === 'ftypheic'
  } finally { await fd.close() }
}

function run(args: string[]): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('FFmpeg is unavailable.'))
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let output = ''
    let settled = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve({ code, output })
    }
    // A corrupt or partially-downloaded file must not hold the folder-import UI
    // indefinitely. Validating one or two frames should complete well within this.
    const timeout = setTimeout(() => { child.kill(); reject(new Error('Timed out while checking media.')) }, 30_000)
    child.stderr.on('data', chunk => { output = `${output}${chunk}`.slice(-16_000) })
    child.once('error', error => { clearTimeout(timeout); reject(error) })
    // 'close', not 'exit': ffmpeg can exit before the last of its output has been read, and that
    // last part holds the frame count.
    child.once('close', finish)
  })
}

async function decodes(path: string, frames: number): Promise<{ valid: boolean; output: string }> {
  const result = await run(['-hide_banner', '-nostats', '-progress', 'pipe:2', '-i', path, '-map', '0:V:0', '-frames:v', String(frames), '-f', 'null', '-'])
  if (result.code !== 0 && /(?:Operation timed out|Connection timed out|Input\/output error|Resource temporarily unavailable|Permission denied)/i.test(result.output)) {
    throw new Error(`Could not read ${path} for media validation.`)
  }
  // FFmpeg can exit successfully with zero frames, and can render ANSI text
  // files as moving pictures. Neither is a playable lesson.
  const decoded = [...result.output.matchAll(/^frame=(\d+)\s*$/gm)].some(match => Number(match[1]) >= frames)
  const textVideo = /\bVideo: (?:ansi|bintext|xbin|idf)\b/i.test(result.output)
  return { valid: result.code === 0 && decoded && !textVideo, output: result.output }
}

export async function mediaDimensions(path: string): Promise<{ width: number; height: number }> {
  const result = await run(['-hide_banner', '-i', path])
  const match = result.output.match(/\b(\d{2,6})x(\d{2,6})\b/)
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 0, height: 0 }
}

/**
 * Inspects file contents, not extensions: a cover must be a decodable still image
 * and a lesson must decode as at least two video frames. This deliberately rejects
 * renamed documents and sidecars. Read failures propagate for retry.
 */
export async function inspectMediaFile(path: string): Promise<'image' | 'video' | null> {
  const info = await stat(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!info?.isFile() || info.size === 0) return null
  if (await imageMagic(path)) return (await decodes(path, 1)).valid ? 'image' : null
  return (await decodes(path, 2)).valid ? 'video' : null
}

function coverScore(path: string, width: number, height: number): number {
  const name = basename(path).toLowerCase()
  const semanticBonus = /(cover|poster|thumbnail|thumb|title|front)/.test(name) ? 1e12 : 0
  const landscapeBonus = width >= height ? 1e9 : 0
  return semanticBonus + landscapeBonus + width * height
}

export async function inspectMediaPaths(paths: string[]): Promise<MediaSelection> {
  const videoPaths: string[] = []; const images: Array<{ path: string; width: number; height: number }> = []; const ignored: string[] = []
  // Decoding serially made a dropped instructional with many sidecar files look
  // like a hung application. Keep the process count small while checking several
  // candidates at once.
  const kinds: Array<'image' | 'video' | null> = Array(paths.length).fill(null)
  let next = 0
  const worker = async () => {
    while (next < paths.length) {
      const index = next++
      kinds[index] = await inspectMediaFile(paths[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker))
  for (const [index, path] of paths.entries()) {
    const kind = kinds[index]
    if (kind === 'video') videoPaths.push(path)
    else if (kind === 'image') images.push({ path, ...(await mediaDimensions(path)) })
    else ignored.push(path)
  }
  images.sort((a, b) => coverScore(b.path, b.width, b.height) - coverScore(a.path, a.width, a.height))
  return { videoPaths, imagePaths: images.map(image => image.path), coverPath: images[0]?.path ?? null, ignored }
}

export async function inspectInstructionalFolder(folder: string): Promise<FolderContents> {
  const candidates: string[] = []
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile()) candidates.push(path)
    }
  }
  visit(folder)
  const selection = await inspectMediaPaths(candidates)
  return { videos: selection.videoPaths.map(path => { const stat = statSync(path); return { path, size: stat.size, mtimeMs: stat.mtimeMs } }), coverPath: selection.coverPath, ignored: selection.ignored }
}

export function instructionalTitle(folder: string): string { return basename(folder).trim() || `Untitled${extname(folder)}` }

export function instructionalFolders(root: string): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    .map(entry => join(root, entry.name))
}
