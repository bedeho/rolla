// The servers the app is built for, from the environment or .env at the top of the repository. Neither
// has a default: they are the ones the Rolla on the computer uses, whose names for them, with MAIN_VITE_
// in front, do as well.
//
// ROLLA_PHONE_URL: the phone server, where a typed code is looked up (a scanned code names its own server).
// ROLLA_CREDITS_URL: the credits server, which has the accounts and emails reports of quiz questions to its owner. "off" for none.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { ROOT } from '../scripts/lib/common.mjs'

export const NO_PHONE_SERVER = 'The app will have no "Type a code" button, only scanning: set ROLLA_PHONE_URL to the address of your phone server to add it.'
export const NO_CREDITS_SERVER = 'The app will have no email sign-in and no "Report question" button, which Google Play asks for: set ROLLA_CREDITS_URL to the address of your credits server to add it.'

/** A server's address, or null when none is set. */
function address(name, env, dotenv) {
  const settings = { ...(existsSync(dotenv) ? parseEnv(readFileSync(dotenv, 'utf8')) : {}), ...env }
  const set = settings[name] || settings[`MAIN_VITE_${name}`]
  return set && set !== 'off' ? new URL(set).origin : null
}
export const phoneServer = (env = process.env, dotenv = join(ROOT, '.env')) => address('ROLLA_PHONE_URL', env, dotenv)
export const creditsServer = (env = process.env, dotenv = join(ROOT, '.env')) => address('ROLLA_CREDITS_URL', env, dotenv)
