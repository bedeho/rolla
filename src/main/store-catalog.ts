// The store catalogue: every instructional on sale in the stores Rolla knows, so the analyst
// can tell people about instructionals they do not own and the chat can link to them.
//
// Clients never read the stores. We compile the catalogue once (`npm run catalog`, see
// store-catalog-build.ts) into a SQLite file with its full-text index already built, and the
// app ships it (resources/catalog/store-catalog.sqlite). The app opens it read-only, so it is
// searchable from the first launch with nothing to download or import. A build without the
// file has an empty catalogue, and the analyst is told the catalogue is missing.
//
// Between releases the app may download a newer catalogue from the Rolla server into the user data
// folder (store-catalog-update.ts), and uses whichever copy was compiled last.
//
// Store text is the store's own: the app shows only the title, instructor, price, cover and
// tags, and gives the description to the analyst for searching and summarising.
import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { StoreCatalogStatus, StoreProduct, StoreProductView } from '../shared/store-catalog'
import { findMatches, type LocalInstructional } from './fanatics-match'

export interface StoreSource { id: string; name: string; origin: string }
export const STORES: StoreSource[] = [{ id: 'bjjfanatics', name: 'BJJ Fanatics', origin: 'https://bjjfanatics.com' }]

/** A product with what only the analyst sees. */
export interface CatalogRecord extends StoreProduct {
  productId: string
  /** The store's description as plain text, with its line structure. */
  description: string
  /** The opening of the description, a few sentences, for search results. */
  summary: string
  bestseller: boolean
}

/** Bump when the file's tables change: the app ignores a file of another format. */
export const CATALOG_FORMAT = 1
export const CATALOG_SCHEMA = `
  CREATE TABLE products (key TEXT PRIMARY KEY, store TEXT NOT NULL, product_id TEXT NOT NULL, title TEXT NOT NULL, instructor TEXT, url TEXT NOT NULL, image_url TEXT, price TEXT, categories TEXT NOT NULL, style TEXT, published_at TEXT, bestseller INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL, description TEXT NOT NULL);
  CREATE VIRTUAL TABLE products_fts USING fts5(title, instructor, categories, description, key UNINDEXED, tokenize = 'porter unicode61 remove_diacritics 2');
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
export const CATALOG_FILE = 'store-catalog.sqlite'

/**
 * The catalogue the app uses: ROLLA_STORE_CATALOG if set, else the copy in the packaged app,
 * else the one `npm run catalog` wrote into the checkout.
 */
export function catalogPath(env: NodeJS.ProcessEnv = process.env, bundleDir: string = __dirname): string {
  if (env.ROLLA_STORE_CATALOG) return env.ROLLA_STORE_CATALOG
  const packaged = typeof process.resourcesPath === 'string' ? join(process.resourcesPath, 'catalog', CATALOG_FILE) : null
  if (packaged && existsSync(packaged)) return packaged
  let dir = bundleDir
  while (!existsSync(join(dir, 'package.json')) && dirname(dir) !== dir) dir = dirname(dir)
  return join(dir, 'resources', 'catalog', CATALOG_FILE)
}

// ---- Storage and search ----------------------------------------------------------------------

interface Row { key: string; store: string; product_id: string; title: string; instructor: string | null; url: string; image_url: string | null; price: string | null; categories: string; style: string | null; published_at: string | null; bestseller: number; summary: string; description: string }

const storeName = (id: string) => STORES.find(store => store.id === id)?.name ?? id
const toRecord = (row: Row): CatalogRecord => ({
  key: row.key, store: row.store, storeName: storeName(row.store), productId: row.product_id, title: row.title, instructor: row.instructor,
  url: row.url, imageUrl: row.image_url, price: row.price, categories: JSON.parse(row.categories) as string[], style: row.style,
  publishedAt: row.published_at, bestseller: Boolean(row.bestseller), summary: row.summary, description: row.description,
})
/** Only what the card shows. */
export const toProduct = (record: CatalogRecord): StoreProduct => ({
  key: record.key, store: record.store, storeName: record.storeName, title: record.title, instructor: record.instructor, url: record.url,
  imageUrl: record.imageUrl, price: record.price, categories: record.categories, style: record.style, publishedAt: record.publishedAt,
})

/**
 * Plain words and "quoted phrases" as an FTS5 query. Every term is quoted, so punctuation and
 * words like AND or NEAR in a title cannot break the query. `all` joins them with AND, else OR.
 */
export function ftsQuery(query: string, all: boolean): string | null {
  const terms: string[] = []
  const rest = query.replace(/"([^"]+)"/g, (_, phrase: string) => { const clean = phrase.replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); if (clean) terms.push(`"${clean}"`); return ' ' })
  for (const word of rest.split(/[^\p{L}\p{N}]+/u)) if (word && !/^(and|or|not|near)$/i.test(word)) terms.push(`"${word}"`)
  return terms.length ? terms.join(all ? ' AND ' : ' OR ') : null
}

export interface CatalogSearch { query?: string; instructor?: string; limit?: number }

export class StoreCatalog {
  private db!: Database.Database
  private info: { compiledAt: string | null; stores: Record<string, number> } = { compiledAt: null, stores: {} }

  /** Open a compiled catalogue read-only. A missing file, or one of another format, gives an empty catalogue. */
  constructor(file: string, private log: (message: string) => void = () => undefined) { this.open(file) }

  /** Switch to another compiled catalogue, such as a newer download. Queries are synchronous, so none is cut off. */
  reopen(file: string): void {
    const previous = this.db
    this.info = { compiledAt: null, stores: {} }
    this.open(file)
    previous.close()
  }

  private open(file: string): void {
    const log = this.log
    let db: Database.Database | null = null
    if (existsSync(file)) {
      try {
        db = new Database(file, { readonly: true, fileMustExist: true })
        const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as Array<{ key: string; value: string }>).map(row => [row.key, row.value]))
        if (Number(meta.get('format')) !== CATALOG_FORMAT) throw new Error(`it is format ${meta.get('format')}, not ${CATALOG_FORMAT}; run \`npm run catalog\` again`)
        this.info = { compiledAt: meta.get('compiled_at') ?? null, stores: JSON.parse(meta.get('stores') ?? '{}') as Record<string, number> }
      } catch (error) {
        log(`Store catalogue ${file} is unusable: ${error instanceof Error ? error.message : String(error)}`)
        db?.close(); db = null
      }
    } else log(`No store catalogue at ${file}; run \`npm run catalog\` to compile one.`)
    if (!db) { db = new Database(':memory:'); db.exec(CATALOG_SCHEMA) }
    this.db = db
  }

  close(): void { this.db.close() }

  count(): number { return (this.db.prepare('SELECT count(*) AS n FROM products').get() as { n: number }).n }

  status(): StoreCatalogStatus { return { products: this.count(), compiledAt: this.info.compiledAt, stores: this.info.stores } }

  /** Products by key, in the order asked for. Unknown keys are left out. */
  get(keys: string[]): CatalogRecord[] {
    if (!keys.length) return []
    const rows = this.db.prepare(`SELECT * FROM products WHERE key IN (${keys.map(() => '?').join(',')})`).all(...keys) as Row[]
    const byKey = new Map(rows.map(row => [row.key, toRecord(row)]))
    return keys.flatMap(key => byKey.get(key) ?? [])
  }

  /**
   * Products matching the words, best first: title and instructor count most, then the store's
   * technique tags, then the description. Products with every word come before those with some.
   */
  search(input: CatalogSearch): CatalogRecord[] {
    const limit = Math.max(1, Math.min(input.limit ?? 8, 25))
    const instructor = input.instructor?.trim() ? `%${input.instructor.trim().replace(/[%_]/g, '')}%` : null
    const byInstructor = instructor ? 'AND (p.instructor LIKE @instructor OR p.title LIKE @instructor)' : ''
    const all = input.query ? ftsQuery(input.query, true) : null
    if (!all) {
      if (!instructor) return []
      return (this.db.prepare(`SELECT p.* FROM products p WHERE 1=1 ${byInstructor} ORDER BY p.published_at DESC LIMIT @limit`).all({ instructor, limit }) as Row[]).map(toRecord)
    }
    const run = (match: string, exclude: string[]) => (this.db.prepare(`
      SELECT p.* FROM products_fts f JOIN products p ON p.key = f.key
      WHERE products_fts MATCH @match ${byInstructor} ${exclude.length ? `AND p.key NOT IN (${exclude.map((_, i) => `@x${i}`).join(',')})` : ''}
      ORDER BY bm25(products_fts, 8.0, 6.0, 4.0, 1.0) LIMIT @limit
    `).all({ match, instructor, limit, ...Object.fromEntries(exclude.map((key, i) => [`x${i}`, key])) }) as Row[]).map(toRecord)
    const strict = run(all, [])
    const some = ftsQuery(input.query!, false)
    if (strict.length >= limit || !some || some === all) return strict
    return [...strict, ...run(some, strict.map(record => record.key)).slice(0, limit - strict.length)]
  }

  /** Products as cards, each with the library instructional that is probably it. */
  views(records: CatalogRecord[], library: LocalInstructional[]): StoreProductView[] {
    return records.map(record => ({ ...toProduct(record), owned: ownedCopy(record, library) }))
  }
}

/** The library instructional that is this product: linked to it, or a likely title match. */
export function ownedCopy(record: Pick<CatalogRecord, 'store' | 'productId' | 'title'>, library: LocalInstructional[]): { instructionalId: string; title: string } | null {
  // Library items are linked to BJJ Fanatics product IDs only.
  const items = record.store === 'bjjfanatics' ? library : library.map(item => ({ ...item, linkedProductId: null }))
  const match = findMatches({ id: record.productId, title: record.title }, items).find(item => item.kind === 'linked' || item.kind === 'likely')
  return match ? { instructionalId: match.instructionalId, title: match.title } : null
}
