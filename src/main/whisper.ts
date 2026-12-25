import { existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import modelDefinition from '../../resources/installer/whisper-model.conf?raw'

/** `packaged`: whether this is the packaged app, which carries both the binary and the model. */
export interface WhisperPaths { root: string; binary: string; model: string; packaged: boolean }

/**
 * Where the local whisper.cpp runtime lives. Kept in step with scripts/lib/common.mjs.
 *
 * Paths are resolved from the project root (the nearest folder above this bundle that holds
 * package.json), never from the current working directory, so the app works however it is
 * launched. The bundler may put this code in out/main/ or out/main/chunks/, so don't assume a depth.
 * The packaged app carries the runtime and the model in its own resources/whisper, and never
 * downloads either. Environment variables let developers reuse a whisper.cpp they already have:
 *   WHISPER_CPP_ROOT   folder containing source/ and models/
 *   WHISPER_CPP_BIN    the whisper.cpp CLI (`main` or `whisper-cli`)
 *   WHISPER_CPP_MODEL  a ggml model file
 */
/** The speech model, defined once in resources/installer/whisper-model.conf (the scripts read it too). */
export const WHISPER_MODEL = parseWhisperModel(modelDefinition)
export const WHISPER_MODEL_FILE = WHISPER_MODEL.file

/** Mirrors parseWhisperModel() in scripts/lib/common.mjs. */
export function parseWhisperModel(text: string): { file: string; url: string; sha256: string; bytes: number } {
  const values = Object.fromEntries(text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  return { file: values.WHISPER_MODEL_FILE, url: values.WHISPER_MODEL_URL, sha256: values.WHISPER_MODEL_SHA256, bytes: Number(values.WHISPER_MODEL_BYTES) }
}

export function whisperPaths(
  env: NodeJS.ProcessEnv = process.env, bundleDir: string = __dirname, platform: NodeJS.Platform = process.platform,
  resourcesPath: string | undefined = typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined,
): WhisperPaths {
  // From source, resourcesPath is Electron's own folder, which holds no app.asar.
  const packaged = resourcesPath !== undefined && existsSync(join(resourcesPath, 'app.asar'))
  const root = env.WHISPER_CPP_ROOT || (packaged ? join(resourcesPath, 'whisper') : join(projectRoot(bundleDir), 'resources', 'whisper'))
  const source = join(root, 'source')
  const exe = platform === 'win32' ? '.exe' : ''
  const candidates = [join(source, `main${exe}`), join(source, 'build', 'bin', `whisper-cli${exe}`), join(source, 'build', 'bin', `main${exe}`)]
  const binary = env.WHISPER_CPP_BIN || candidates.find(path => existsSync(path)) || candidates[0]
  const model = env.WHISPER_CPP_MODEL || join(root, 'models', WHISPER_MODEL_FILE)
  return { root, binary, model, packaged }
}

function projectRoot(start: string): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) return dir
    if (dirname(dir) === dir) return join(start, '..', '..')
  }
}

const SETUP_MESSAGE = 'Local transcription is not set up. Run `npm run setup` in the project folder, then retry this video. (Videos with embedded subtitles do not need it.)'
export const REINSTALL_MESSAGE = "Rolla's speech model is missing or incomplete, so this video could not be transcribed. Install Rolla again to restore it, then retry the video. (Videos with subtitles don't need it.)"
/** Why transcription cannot run: from source, setup has not run; in the packaged app, the installation is incomplete. */
export const whisperMissingMessage = (paths: WhisperPaths = whisperPaths()) => (paths.packaged ? REINSTALL_MESSAGE : SETUP_MESSAGE)

/** Whether transcription can't run. The packaged app's own model must also be its full size. */
export function whisperMissing(paths: WhisperPaths = whisperPaths(), env: NodeJS.ProcessEnv = process.env): boolean {
  if (!existsSync(paths.binary)) return true
  if (!paths.packaged || env.WHISPER_CPP_MODEL) return !existsSync(paths.model)
  try { return statSync(paths.model).size !== WHISPER_MODEL.bytes } catch { return true }
}
