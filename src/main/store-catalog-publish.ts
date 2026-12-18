// Uploads a compiled store catalogue to the Rolla server, so apps already installed get it before
// the next release (store-catalog-update.ts downloads it). `npm run catalog -- --publish` runs it on
// our machine after compiling; the app never does.
//
//   ROLLA_CREDITS_URL       the Rolla server (the same one that runs free credit)
//   ROLLA_CATALOG_TOKEN     the server's CATALOG_PUBLISH_TOKEN
import { readFileSync } from 'node:fs'
import { readCatalogMeta, type CatalogManifest } from './store-catalog-update'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export interface PublishOptions {
  url: string
  token: string
  /** Upload even if the server has a catalogue compiled at the same time or later. */
  replace?: boolean
  fetch?: Fetch
}

/** Uploads the file and returns what the server now offers. Throws with the server's reason if it refuses. */
export async function publishCatalog(file: string, options: PublishOptions): Promise<CatalogManifest> {
  const meta = readCatalogMeta(file)
  if (!meta?.compiledAt) throw new Error(`${file} is not a compiled store catalogue.`)
  const body = new Uint8Array(readFileSync(file))
  const send = options.fetch ?? ((url, init) => fetch(url, init))
  const response = await send(`${options.url.replace(/\/+$/, '')}/catalog/v${meta.format}/store-catalog.sqlite`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${options.token}`,
      'Content-Type': 'application/vnd.sqlite3',
      'X-Catalog-Compiled-At': new Date(meta.compiledAt).toISOString(),
      'X-Catalog-Stores': JSON.stringify(meta.stores),
      ...(options.replace ? { 'X-Catalog-Replace': 'yes' } : {}),
    },
    body,
  })
  const answer = await response.json().catch(() => null) as (CatalogManifest & { error?: { message?: string } }) | null
  if (!response.ok) throw new Error(`The Rolla server refused the catalogue: ${answer?.error?.message ?? `HTTP ${response.status}`}`)
  return answer as CatalogManifest
}

/** The server and token from the environment, or an error saying what to set. */
export function publishTarget(env: NodeJS.ProcessEnv = process.env): { url: string; token: string } {
  const url = env.ROLLA_CREDITS_URL?.trim()
  const token = env.ROLLA_CATALOG_TOKEN?.trim()
  if (!url || !token) throw new Error('To publish, set ROLLA_CREDITS_URL to the Rolla server and ROLLA_CATALOG_TOKEN to its CATALOG_PUBLISH_TOKEN.')
  return { url, token }
}
