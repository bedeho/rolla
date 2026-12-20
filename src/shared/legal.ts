// Rolla's disclaimer: the version people agree to before first use (legal.tsx), and the text the app and
// the installers show. DISCLAIMER.md and LICENSE at the top of the repository are the one source of both.
import disclaimer from '../../DISCLAIMER.md?raw'
import license from '../../LICENSE?raw'

/**
 * Raise this when DISCLAIMER.md changes in a way people should agree to again: everyone who agreed to
 * an older version sees the first-run notice once more. Wording fixes that change nothing don't need it.
 */
export const DISCLAIMER_VERSION = 1

export const DISCLAIMER_TEXT: string = disclaimer
export const LICENSE_TEXT: string = license

/** What the settings file keeps once someone has agreed. */
export interface DisclaimerAcceptance { version: number; acceptedAt: string }

/** Whether a saved acceptance covers the current disclaimer. */
export function acceptsCurrentDisclaimer(saved: unknown): boolean {
  if (!saved || typeof saved !== 'object') return false
  const { version } = saved as Partial<DisclaimerAcceptance>
  return typeof version === 'number' && version >= DISCLAIMER_VERSION
}
