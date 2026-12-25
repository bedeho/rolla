// What Rolla says about updates: the answer to "Check for Updates…", and
// the question before a restart that would interrupt something. index.ts asks them (questions.ts).
import type { UpdateStatus } from '../shared/types'

/** What a restart would interrupt. YouTube downloads and folder imports carry on by themselves, so they are not here. */
export interface WorkInProgress {
  /** Answers, flow charts and quizzes being written: these are lost, and may have cost money. */
  aiRequests: number
  /** Videos being transcribed: these are queued again, and begin again. */
  transcribing: number
  /** BJJ Fanatics downloads: kept, but the person has to continue them. */
  fanaticsDownloads: number
  /** Something typed and not sent. */
  unsentText: boolean
}

/** What to warn about before restarting, one sentence each; empty when nothing would be interrupted. */
export function restartWarnings(work: WorkInProgress): string[] {
  const warnings: string[] = []
  if (work.aiRequests) warnings.push('Rolla is still writing an answer, flow chart or quiz, which would be lost.')
  if (work.unsentText) warnings.push('You have typed something you haven’t sent, which would be lost.')
  if (work.transcribing) warnings.push(work.transcribing === 1 ? 'A video is being transcribed. It would begin again after the restart.' : `${work.transcribing} videos are being transcribed. They would begin again after the restart.`)
  if (work.fanaticsDownloads) warnings.push('A BJJ Fanatics download would pause until you continue it.')
  return warnings
}

export interface CheckResult { message: string; detail: string; action?: 'restart' | 'open-page' }

/**
 * The answer to "Check for Updates…". `status` is null without an updater: when running from source, and
 * in a packaged app built without updates. `store` is the Rolla that the Microsoft Store updates.
 */
export function checkResult(status: UpdateStatus | null, currentVersion: string, packaged: boolean, store = false): CheckResult {
  if (store) return { message: 'The Microsoft Store updates Rolla', detail: `You have Rolla ${currentVersion}. New versions install by themselves. To look for one now, open the Microsoft Store and check for updates there.` }
  if (!status) return { message: 'This Rolla doesn’t update itself', detail: `${packaged ? 'It was built without updates, so a newer version has to be built or downloaded again.' : 'Only the installed app does.'} Updates are also off when ROLLA_DISABLE_UPDATES is set.` }
  switch (status.state) {
    case 'ready': return { message: `Rolla ${status.version} is ready to install`, detail: `You have Rolla ${currentVersion}. The new version installs when you restart or quit Rolla.`, action: 'restart' }
    case 'available': return { message: `Rolla ${status.version} is out`, detail: `You have Rolla ${currentVersion}. This copy can’t update itself, so download the new version from its page.`, action: 'open-page' }
    case 'downloading': return { message: `Downloading Rolla ${status.version}`, detail: 'You can keep using Rolla. The top bar shows “Restart to update” when it is ready.' }
    case 'installing': return { message: `Installing Rolla ${status.version}`, detail: 'Rolla is about to restart.' }
    // The updater's errors can run to pages of HTTP headers.
    case 'error': return { message: 'Couldn’t check for updates', detail: `Rolla will try again by itself.\n\n${(status.error ?? '').split('\n')[0].slice(0, 200)}`.trim() }
    default: return { message: 'Rolla is up to date', detail: `You have Rolla ${currentVersion}, the newest version.` }
  }
}
