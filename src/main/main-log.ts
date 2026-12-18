import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { format } from 'node:util'

export const MAX_MAIN_LOG_BYTES = 5 * 1024 * 1024

type Level = 'info' | 'warn' | 'error'
const LEVELS: Level[] = ['info', 'warn', 'error']

/**
 * Appends lines to a log file. When the file reaches maxBytes it becomes <name>.old.log, so the file
 * holds the newest output and the previous file keeps what came just before. A failed write is
 * dropped: logging must never break the app.
 */
export function fileLog(path: () => string, maxBytes = MAX_MAIN_LOG_BYTES): (level: string, message: string) => void {
  return (level, message) => {
    try {
      const file = path()
      mkdirSync(dirname(file), { recursive: true })
      if (existsSync(file) && statSync(file).size >= maxBytes) renameSync(file, join(dirname(file), `${basename(file, '.log')}.old.log`))
      appendFileSync(file, `${new Date().toISOString()} ${level.toUpperCase()} ${message}\n`)
    } catch { /* nowhere left to report it */ }
  }
}

/**
 * Copies everything the main process writes with console.info, console.log, console.warn and
 * console.error into write, and still prints it, so a terminal shows the same output as before.
 */
export function captureConsole(write: (level: string, message: string) => void, target: Console = console): void {
  const levelOf: Record<string, Level> = { log: 'info', info: 'info', warn: 'warn', error: 'error' }
  for (const method of ['log', ...LEVELS] as const) {
    const original = target[method].bind(target)
    target[method] = (...args: unknown[]) => { original(...args); write(levelOf[method], format(...args)) }
  }
}
