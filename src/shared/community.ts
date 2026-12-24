import config from '../../app.config.json'

/**
 * The invite link to Rolla's Discord, opened by the Discord button in the top bar. The button is
 * hidden while this is empty.
 */
export const DISCORD_INVITE_URL: string = config.discord

/**
 * Given to the window when crash reports are on (src/main/crash-reports.ts), so the page sends its
 * own errors only when the main process will pass them on.
 */
export const CRASH_REPORTS_ARG = '--rolla-crash-reports'
