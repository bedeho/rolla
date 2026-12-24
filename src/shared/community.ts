import config from '../../app.config.json'
import { REPOSITORY_URL } from './app-config'

/**
 * The invite link to Rolla's Discord, opened by the Discord button in the top bar. The button is
 * hidden while this is empty.
 */
export const DISCORD_INVITE_URL: string = config.discord

/** What Rolla keeps and sends, and to whom. The phone app links to the same page. */
export const PRIVACY_POLICY_URL = `${REPOSITORY_URL}/blob/main/docs/PRIVACY.md`

/**
 * Given to the window when crash reports are on (src/main/crash-reports.ts), so the page sends its
 * own errors only when the main process will pass them on.
 */
export const CRASH_REPORTS_ARG = '--rolla-crash-reports'
