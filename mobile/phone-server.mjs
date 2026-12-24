// The phone server a typed code is looked up at (a scanned code names its own server): ROLLA_PHONE_URL,
// from the environment or .env at the top of the repository. MAIN_VITE_ROLLA_PHONE_URL, the desktop app's
// name for it, does as well. There is no default: a code is only found on the server the computer uses.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { ROOT } from '../scripts/lib/common.mjs'

export const NO_PHONE_SERVER = 'The app will have no "Type the code" button, only scanning: set ROLLA_PHONE_URL to the address of your phone server to add it.'

/** The server's address, or null when none is set. */
export function phoneServer(env = process.env, dotenv = join(ROOT, '.env')) {
  const settings = { ...(existsSync(dotenv) ? parseEnv(readFileSync(dotenv, 'utf8')) : {}), ...env }
  const address = settings.ROLLA_PHONE_URL || settings.MAIN_VITE_ROLLA_PHONE_URL
  return address ? new URL(address).origin : null
}
