// Compiles the store catalogue that the app ships (store-catalog.ts reads it).
//
//   npm run catalog                       → resources/catalog/store-catalog.sqlite
//   npm run catalog -- --out <file>       somewhere else
//   npm run catalog -- --force            replace a catalogue even if the new one is much smaller
//   npm run catalog -- --publish          then upload it to the Rolla server (store-catalog-publish.ts)
//   npm run catalog -- --publish-only     upload the catalogue already compiled, without reading the store
//   npm run catalog -- --publish --replace   upload even if the server's copy is as new
//
// Run it before packaging a release (`npm run dist` refuses to build without it). It runs on our
// machine, never in the app: clients only read the compiled file.
//
// BJJ Fanatics is a Shopify store, and Shopify serves each store's public product list as JSON
// at /products.json, 250 products a page. Its robots.txt allows reading public product pages,
// and its /agents.md allows read-only browsing as long as requests say they come from an agent
// and back off on 429. So pages are fetched one at a time, a second and a half apart, with a
// User-Agent that says so, honouring Retry-After: about 13 requests for 3,200 products.
// (agents.md asks server-to-server crawlers for Shopify's Web Bot Auth: needed if this ever runs
// on a server rather than a developer's machine.)
import Database from 'better-sqlite3'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { z } from 'zod'
import { displayTitle } from '../shared/instructional-title'
import { decodeHtml } from './chapters'
import { CATALOG_FORMAT, CATALOG_SCHEMA, catalogPath, STORES, type CatalogRecord, type StoreSource } from './store-catalog'
import { publishCatalog, publishTarget } from './store-catalog-publish'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

const PAGE_SIZE = 250
const MAX_PAGES = 80
const PAGE_DELAY_MS = 1_500
const MAX_RETRIES = 3
const MAX_RETRY_WAIT_S = 120
const MAX_DESCRIPTION = 12_000
const SUMMARY = 220
// Products that are not instructionals.
const SKIP_TYPES = new Set(['gift card', 'hidden', 'pplr_hidden_product'])
export const USER_AGENT = 'RollaCatalog/1.0 (compiles a list of BJJ instructionals for the Rolla app; agent; +https://github.com/bedeho/rolla)'

// ---- Reading Shopify's product JSON --------------------------------------------------------

const Variant = z.object({ price: z.union([z.string(), z.number()]).nullish() }).passthrough()
const Product = z.object({
  id: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String),
  title: z.string().min(1),
  handle: z.string().min(1),
  body_html: z.string().nullish(),
  published_at: z.string().nullish(),
  vendor: z.string().nullish(),
  product_type: z.string().nullish(),
  tags: z.union([z.array(z.string()), z.string()]).nullish(),
  variants: z.array(Variant).nullish(),
  images: z.array(z.object({ src: z.string() }).passthrough()).nullish(),
}).passthrough()
const Page = z.object({ products: z.array(z.unknown()) })

/** Plain text from a product description, keeping its line structure (volume lists and the like). */
export function htmlToText(html: string): string {
  const text = decodeHtml(html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>|<\/(p|div|h[1-6]|tr|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
  const seen = new Set<string>()
  const lines: string[] = []
  for (const raw of text.split('\n')) {
    const line = raw.replace(/[ \t\u00a0]+/g, ' ').trim()
    // BJJ Fanatics repeats the opening paragraph further down; keep the first copy.
    if (line.length > 40 && seen.has(line)) continue
    if (line.length > 40) seen.add(line)
    if (line || lines.at(-1)) lines.push(line)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** The opening sentences of a description, up to about SUMMARY characters. */
export function summarize(description: string): string {
  const text = description.split('\n').map(line => line.replace(/^- /, '').trim()).filter(Boolean).join(' ')
  if (text.length <= SUMMARY) return text
  const cut = text.slice(0, SUMMARY)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > SUMMARY / 2 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`
}

const words = (tag: string) => tag.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()

/** Technique areas from BJJ Fanatics' tags: MC_ is a main category, SC_<main>_<sub> a sub-category. */
export function categoriesFromTags(tags: string[]): string[] {
  const main = tags.filter(tag => tag.startsWith('MC_')).map(tag => tag.slice(3))
  const result: string[] = []
  const covered = new Set<string>()
  for (const tag of tags.filter(tag => tag.startsWith('SC_')).map(tag => tag.slice(3))) {
    // The longest main category the sub-category starts with: Guard_Passing before Guard.
    const parent = main.filter(name => tag.startsWith(`${name}_`)).sort((a, b) => b.length - a.length)[0]
    if (parent) { covered.add(parent); result.push(`${words(parent)}: ${words(tag.slice(parent.length + 1))}`) }
    else result.push(words(tag))
  }
  for (const name of main) if (!covered.has(name)) result.push(words(name))
  return [...new Set(result)]
}

function styleFromTags(tags: string[]): string | null {
  const lower = tags.map(tag => tag.toLowerCase())
  if (lower.includes('technique_gi_no-gi') || (lower.includes('technique_gi') && lower.includes('technique_no-gi'))) return 'gi and no-gi'
  if (lower.includes('technique_no-gi')) return 'no-gi'
  if (lower.includes('technique_gi')) return 'gi'
  return null
}

/** The instructionals on one page of a store's /products.json. Products that do not parse are skipped. */
export function parseProductsPage(json: unknown, store: StoreSource): CatalogRecord[] { return readPage(json, store).records }

/** A page's instructionals, and how many products it held: only an empty page ends the list. */
function readPage(json: unknown, store: StoreSource): { records: CatalogRecord[]; length: number } {
  const page = Page.safeParse(json)
  if (!page.success) throw new Error(`${store.name} sent a product list Rolla does not understand.`)
  const records: CatalogRecord[] = []
  for (const item of page.data.products) {
    const parsed = Product.safeParse(item)
    if (!parsed.success) continue
    const product = parsed.data
    if (SKIP_TYPES.has((product.product_type ?? '').trim().toLowerCase()) || /gift card/i.test(product.title)) continue
    const tags = (Array.isArray(product.tags) ? product.tags : (product.tags ?? '').split(',')).map(tag => tag.trim()).filter(Boolean)
    const fighters = tags.filter(tag => tag.startsWith('Fighter_')).map(tag => tag.slice('Fighter_'.length).trim()).filter(Boolean)
    const vendor = product.vendor?.trim() && product.vendor.trim().toLowerCase() !== store.name.toLowerCase() ? product.vendor.trim() : null
    const shown = displayTitle(product.title)
    const description = htmlToText(product.body_html ?? '').slice(0, MAX_DESCRIPTION)
    const prices = (product.variants ?? []).map(variant => Number(variant.price)).filter(price => Number.isFinite(price) && price > 0)
    records.push({
      key: `${store.id}:${product.id}`,
      store: store.id,
      storeName: store.name,
      productId: product.id,
      title: product.title.trim(),
      instructor: fighters.length ? fighters.join(' and ') : vendor ?? shown.instructor,
      url: `${store.origin}/products/${encodeURIComponent(product.handle)}`,
      imageUrl: product.images?.find(image => /^https:\/\//.test(image.src))?.src ?? null,
      price: prices.length ? Math.min(...prices).toFixed(2) : null,
      categories: categoriesFromTags(tags),
      style: styleFromTags(tags),
      publishedAt: product.published_at ?? null,
      description,
      summary: summarize(description),
      bestseller: tags.some(tag => /best_?sellers?/i.test(tag)),
    })
  }
  return { records, length: page.data.products.length }
}

// ---- Downloading -----------------------------------------------------------------------------

export interface DownloadOptions {
  fetch: Fetch
  userAgent: string
  signal?: AbortSignal
  sleep?: (ms: number) => Promise<void>
  log?: (message: string) => void
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

/** Every instructional in one store, page by page. Throws if any page cannot be read. */
export async function downloadStore(store: StoreSource, options: DownloadOptions): Promise<CatalogRecord[]> {
  const sleep = options.sleep ?? wait
  const records: CatalogRecord[] = []
  const seen = new Set<string>()
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (page > 1) await sleep(PAGE_DELAY_MS)
    const url = `${store.origin}/products.json?limit=${PAGE_SIZE}&page=${page}`
    let response: Response | null = null
    for (let attempt = 0; ; attempt++) {
      if (options.signal?.aborted) throw new Error('Stopped.')
      response = await options.fetch(url, { headers: { 'User-Agent': options.userAgent, Accept: 'application/json' }, signal: options.signal })
      if ((response.status !== 429 && response.status !== 503) || attempt >= MAX_RETRIES) break
      const retryAfter = Number(response.headers.get('retry-after'))
      const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_WAIT_S) : 30 * (attempt + 1)
      options.log?.(`${store.name} asked Rolla to slow down; waiting ${seconds} s.`)
      await sleep(seconds * 1000)
    }
    if (!response.ok) throw new Error(`${store.name} answered ${response.status} for page ${page} of its product list.`)
    const { records: products, length } = readPage(await response.json(), store)
    // An empty page ends the list; a page of only gift cards and the like does not.
    if (!length) break
    // A store that ignored the page number would send page 1 again and again.
    const fresh = products.filter(product => !seen.has(product.key))
    if (products.length && !fresh.length) break
    for (const product of fresh) { seen.add(product.key); records.push(product) }
  }
  return records
}


// ---- Writing the compiled file ----------------------------------------------------------------

/** How many products each store has in a compiled catalogue, or null if there is none. */
export function storeCounts(file: string): Record<string, number> | null {
  if (!existsSync(file)) return null
  const db = new Database(file, { readonly: true })
  try { return JSON.parse((db.prepare("SELECT value FROM meta WHERE key='stores'").get() as { value: string } | undefined)?.value ?? '{}') as Record<string, number> }
  catch { return null }
  finally { db.close() }
}

/**
 * Write a catalogue file in one go: products, their full-text index, and what it holds. It is
 * written next to the target and moved over it, so a reader never sees half a file.
 */
export function writeCatalog(file: string, records: CatalogRecord[], at = new Date()): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.partial`
  rmSync(temporary, { force: true })
  const db = new Database(temporary)
  try {
    db.exec(CATALOG_SCHEMA)
    const insert = db.prepare('INSERT OR REPLACE INTO products (key,store,product_id,title,instructor,url,image_url,price,categories,style,published_at,bestseller,summary,description) VALUES (@key,@store,@productId,@title,@instructor,@url,@imageUrl,@price,@categories,@style,@publishedAt,@bestseller,@summary,@description)')
    const index = db.prepare('INSERT INTO products_fts (title,instructor,categories,description,key) VALUES (?,?,?,?,?)')
    const stores: Record<string, number> = {}
    db.transaction(() => {
      for (const record of records) {
        insert.run({ ...record, categories: JSON.stringify(record.categories), bestseller: record.bestseller ? 1 : 0 })
        index.run(record.title, record.instructor ?? '', record.categories.join(' · '), record.description, record.key)
        stores[record.store] = (stores[record.store] ?? 0) + 1
      }
      const meta = db.prepare('INSERT INTO meta (key,value) VALUES (?,?)')
      meta.run('format', String(CATALOG_FORMAT))
      meta.run('compiled_at', at.toISOString())
      meta.run('stores', JSON.stringify(stores))
    })()
    // Merge the index into one segment and drop free pages: smaller, and fastest to query.
    db.exec("INSERT INTO products_fts(products_fts) VALUES('optimize')")
    db.exec('VACUUM')
    // The app opens the file read-only, possibly from a read-only disk: no WAL files.
    db.pragma('journal_mode = DELETE')
  } finally { db.close() }
  renameSync(temporary, file)
}

export interface CompileOptions extends Omit<DownloadOptions, 'userAgent'> {
  out: string
  userAgent?: string
  /** Replace the file even if a store now lists far fewer products than it does. */
  force?: boolean
}

/** Download every store and write the catalogue. Throws, leaving the old file, if anything fails. */
export async function compileCatalog(options: CompileOptions): Promise<Record<string, number>> {
  const previous = storeCounts(options.out) ?? {}
  const records: CatalogRecord[] = []
  for (const store of STORES) {
    options.log?.(`Reading ${store.name}…`)
    const items = await downloadStore(store, { ...options, userAgent: options.userAgent ?? USER_AGENT })
    const before = previous[store.id] ?? 0
    // A list far shorter than last time is more likely a store problem than a closing-down sale.
    if (!options.force && before > 100 && items.length < before / 2) throw new Error(`${store.name} listed ${items.length} instructionals, down from ${before}. Run with --force to replace the catalogue anyway.`)
    options.log?.(`${store.name}: ${items.length} instructionals${before ? ` (was ${before})` : ''}.`)
    records.push(...items)
  }
  writeCatalog(options.out, records)
  return Object.fromEntries(STORES.map(store => [store.id, records.filter(record => record.store === store.id).length]))
}

/** `npm run catalog` (scripts/catalog.mjs). */
export async function runCatalogCli(argv: string[]): Promise<void> {
  const outIndex = argv.indexOf('--out')
  const out = resolve(outIndex >= 0 && argv[outIndex + 1] ? argv[outIndex + 1] : catalogPath({}, process.cwd()))
  const publishOnly = argv.includes('--publish-only')
  // Checked first, so a missing token does not waste a run of the store.
  const target = publishOnly || argv.includes('--publish') ? publishTarget() : null
  if (!publishOnly) {
    const started = Date.now()
    await compileCatalog({ out, fetch: (url, init) => fetch(url, init), force: argv.includes('--force'), log: message => console.log(message) })
    console.log(`Wrote ${out} in ${Math.round((Date.now() - started) / 1000)} s.`)
  }
  if (target) {
    const manifest = await publishCatalog(out, { ...target, replace: argv.includes('--replace') })
    console.log(`Published the catalogue compiled at ${manifest.compiledAt} (${Math.round(manifest.bytes / 1024)} KB) to ${target.url}/catalog/v${manifest.format}.`)
  }
}
