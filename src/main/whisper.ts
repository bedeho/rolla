import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

export interface WhisperPaths { root: string; binary: string; model: string }

/**
 * Where the local whisper.cpp runtime lives. Kept in step with scripts/lib/common.mjs.
 *
 * Paths are resolved from the project root (the nearest folder above this bundle that holds
 * package.json), never from the current working directory, so the app works however it is
 * launched. The bundler may put this code in out/main/ or out/main/chunks/, so don't assume a depth. Packaged builds can ship
 * the runtime in `resources/whisper`. Environment variables let developers reuse a whisper.cpp
 * they already have:
 *   WHISPER_CPP_ROOT   folder containing source/ and models/
 *   WHISPER_CPP_BIN    the whisper.cpp CLI (`main` or `whisper-cli`)
 *   WHISPER_CPP_MODEL  a ggml model file
 */
export function whisperPaths(env: NodeJS.ProcessEnv = process.env, bundleDir: string = __dirname): WhisperPaths {
  const packaged = typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 'whisper') : null
  const checkout = join(projectRoot(bundleDir), 'resources', 'whisper')
  const root = env.WHISPER_CPP_ROOT || (packaged && existsSync(packaged) ? packaged : checkout)
  const source = join(root, 'source')
  const candidates = [join(source, 'main'), join(source, 'build', 'bin', 'whisper-cli'), join(source, 'build', 'bin', 'main')]
  const binary = env.WHISPER_CPP_BIN || candidates.find(path => existsSync(path)) || candidates[0]
  const model = env.WHISPER_CPP_MODEL || join(root, 'models', 'ggml-small.bin')
  return { root, binary, model }
}

function projectRoot(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir
    if (dirname(dir) === dir) return join(start, '..', '..')
  }
}

export const WHISPER_MISSING_MESSAGE = 'Local transcription is not set up. Run `npm run setup` in the project folder, then retry this video. (Videos with embedded subtitles do not need it.)'

export function whisperMissing(paths: WhisperPaths = whisperPaths()): boolean {
  return !existsSync(paths.binary) || !existsSync(paths.model)
}
