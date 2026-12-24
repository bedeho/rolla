import { existsSync, statSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import modelDefinition from '../../resources/installer/whisper-model.conf?raw'
import { APP_NAME, APP_SLUG } from '../shared/app-config'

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
 *
 * The packaged app never downloads the model. The Windows installer and the .deb do
 * (resources/installer/), into installedModelDir(); the app sets ROLLA_WHISPER_MODEL_DIR to that
 * folder, for the workers too. The Mac app and the AppImage, which have no install step, carry the
 * model in resources/whisper/models instead, which is used whenever it is there.
 */
/** The speech model, defined once in resources/installer/whisper-model.conf (the installers read it too). */
export const WHISPER_MODEL = parseWhisperModel(modelDefinition)
export const WHISPER_MODEL_FILE = WHISPER_MODEL.file

/** Mirrors parseWhisperModel() in scripts/lib/common.mjs. */
export function parseWhisperModel(text: string): { file: string; url: string; sha256: string; bytes: number } {
  const values = Object.fromEntries(text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  return { file: values.WHISPER_MODEL_FILE, url: values.WHISPER_MODEL_URL, sha256: values.WHISPER_MODEL_SHA256, bytes: Number(values.WHISPER_MODEL_BYTES) }
}

/**
 * Where each platform's installer puts the model. Mirrored in scripts/lib/installer.mjs and
 * resources/installer/. On macOS it is where the .pkg of Rolla 0.3.1 and older put it: today's Mac
 * app carries its own, so this is only used if that is missing.
 */
export function installedModelDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === 'darwin') return `/Library/Application Support/${APP_NAME}/whisper`
  if (platform === 'win32') return win32.join(env.LOCALAPPDATA ?? win32.join(env.USERPROFILE ?? 'C:\\Users\\Default', 'AppData', 'Local'), APP_NAME, 'whisper')
  return `/var/lib/${APP_SLUG}/whisper`
}

export function whisperPaths(env: NodeJS.ProcessEnv = process.env, bundleDir: string = __dirname, platform: NodeJS.Platform = process.platform): WhisperPaths {
  const packaged = typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 'whisper') : null
  const checkout = join(projectRoot(bundleDir), 'resources', 'whisper')
  const root = env.WHISPER_CPP_ROOT || (packaged && existsSync(packaged) ? packaged : checkout)
  const source = join(root, 'source')
  const exe = platform === 'win32' ? '.exe' : ''
  const candidates = [join(source, `main${exe}`), join(source, 'build', 'bin', `whisper-cli${exe}`), join(source, 'build', 'bin', `main${exe}`)]
  const binary = env.WHISPER_CPP_BIN || candidates.find(path => existsSync(path)) || candidates[0]
  const bundledModel = join(root, 'models', WHISPER_MODEL_FILE)
  const model = env.WHISPER_CPP_MODEL || (env.ROLLA_WHISPER_MODEL_DIR && !existsSync(bundledModel) ? join(env.ROLLA_WHISPER_MODEL_DIR, WHISPER_MODEL_FILE) : bundledModel)
  return { root, binary, model }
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
export const whisperMissingMessage = (env: NodeJS.ProcessEnv = process.env) => (env.ROLLA_WHISPER_MODEL_DIR ? REINSTALL_MESSAGE : SETUP_MESSAGE)

/** Whether transcription can't run. The packaged app's own model must also be its full size. */
export function whisperMissing(paths: WhisperPaths = whisperPaths(), env: NodeJS.ProcessEnv = process.env): boolean {
  if (!existsSync(paths.binary)) return true
  if (!env.ROLLA_WHISPER_MODEL_DIR || env.WHISPER_CPP_MODEL) return !existsSync(paths.model)
  try { return statSync(paths.model).size !== WHISPER_MODEL.bytes } catch { return true }
}
