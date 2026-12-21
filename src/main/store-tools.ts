// The analyst's tools for the store catalogue (store-catalog.ts): search it, and read one
// product's description. Like the transcript tools they answer in plain text. Each product gets
// a short reference for this answer (P1, P2, …), which the analyst writes as [store:P1] to show
// the product as a card; see src/shared/entity-links.ts.
import { defineTool } from './agent-tools'
import { z } from 'zod'
import type { LocalInstructional } from './fanatics-match'
import { ownedCopy, type CatalogRecord, type ChapterMatches, type StoreCatalog } from './store-catalog'

type Trace = <T>(name: string, args: unknown, fn: () => T | Promise<T>) => Promise<T>

/** Short references to store products for one answer, and back again. */
export class ProductRefs {
  private byKey = new Map<string, string>()
  private byRef = new Map<string, string>()
  ref(key: string): string {
    let ref = this.byKey.get(key)
    if (!ref) { ref = `P${this.byKey.size + 1}`; this.byKey.set(key, ref); this.byRef.set(ref, key) }
    return ref
  }
  key(ref: string): string | undefined { return this.byRef.get(ref.trim().toUpperCase()) }
}

export interface StoreToolOptions {
  catalog: StoreCatalog
  refs: ProductRefs
  /** The library, for telling which products are already owned. */
  library: () => LocalInstructional[]
  /** The short ID list_instructionals shows for an instructional. */
  instructionalRef: (id: string) => string
  trace: Trace
  onStatus?: (value: string) => void
}

const READ_LIMIT = 8_000
/** How many matching chapters a search result names. */
const CHAPTERS_SHOWN = 6
const EMPTY = 'This build of Rolla has no store catalogue, so no store instructionals can be suggested. Answer from the library alone.'

/** The chapters about the query as one line, grouped by volume: "Part 2: Knee shield; Underhook. Part 3: …". */
function chapterLine({ total, matches }: ChapterMatches): string {
  const volumes = new Map<string | null, string[]>()
  for (const { volume, title } of matches.slice(0, CHAPTERS_SHOWN)) volumes.set(volume, [...(volumes.get(volume) ?? []), `"${title}"`])
  const named = [...volumes].map(([volume, titles]) => `${volume ? `${volume} → ` : ''}${titles.join(', ')}`).join('; ')
  const more = matches.length - CHAPTERS_SHOWN
  return `   Chapters matching the query: ${matches.length} of the ${total} listed. ${named}${more > 0 ? `; and ${more} more` : ''}`
}

export function storeTools(options: StoreToolOptions) {
  const { catalog, refs } = options
  const describe = (record: CatalogRecord, library: LocalInstructional[]) => {
    const facts = [
      record.instructor ?? 'instructor not listed',
      record.storeName,
      record.price ? `$${record.price}` : null,
      record.style,
      record.categories.length ? record.categories.join(', ') : null,
      record.publishedAt ? `released ${record.publishedAt.slice(0, 7)}` : null,
      record.bestseller ? 'bestseller' : null,
    ].filter(Boolean).join(' · ')
    const owned = ownedCopy(record, library)
    const lines = [`${refs.ref(record.key)} "${record.title}" · ${facts}`]
    if (owned) lines.push(`   Already in the library as ${options.instructionalRef(owned.instructionalId)} "${owned.title}": show it with [instructional:${options.instructionalRef(owned.instructionalId)}], not as a store product.`)
    return lines
  }
  const empty = () => !catalog.count()

  return [
    defineTool({
      name: 'search_store',
      description: 'Search the catalogue of instructionals sold in online stores (currently BJJ Fanatics), including ones the user does not own. Pass plain words or "quoted phrases" about the technique, position or problem; products with every word come first, then those with some, and products with more chapters on the topic rank higher. Name one topic per search in the words a chapter title would use ("knee shield", "side control escape"), not a whole sentence. Optionally pass instructor (a name or surname) to list or narrow to one instructor. Each result has a short product reference (P1, P2, …) for [store:P#], its instructor, price, gi/no-gi, the store\'s technique tags, release month, whether it is already in the library, the chapters whose titles match the query (how many of those the store lists, and the best few), and the start of its description.',
      parameters: z.object({ query: z.string().max(240).optional(), instructor: z.string().max(80).optional(), limit: z.number().int().min(1).max(12).optional() }),
      execute: (input) => {
        options.onStatus?.('Searching the store catalogue')
        return options.trace('search_store', input, () => {
          if (empty()) return EMPTY
          if (!input.query?.trim() && !input.instructor?.trim()) return 'Pass a query, an instructor, or both.'
          const results = catalog.search({ query: input.query, instructor: input.instructor, limit: input.limit ?? 8 })
          if (!results.length) return 'No store instructionals match. Try fewer or broader words, or another name for the technique.'
          const library = options.library()
          const lines = [`${results.length} store instructional${results.length === 1 ? '' : 's'}, best match first. None is in the library unless its entry says so.`]
          for (const record of results) {
            lines.push(...describe(record, library))
            if (record.chapters) lines.push(chapterLine(record.chapters))
            if (record.summary) lines.push(`   ${record.summary}`)
          }
          return lines.join('\n')
        })
      },
    }),
    defineTool({
      name: 'read_store_product',
      description: 'Read the store\'s full description of one product from search_store, which often lists its volumes and chapters. Pass the product reference, such as P1.',
      parameters: z.object({ product: z.string().min(1).max(12) }),
      execute: (input) => {
        options.onStatus?.('Reading a store description')
        return options.trace('read_store_product', input, () => {
          const key = refs.key(input.product)
          const record = key ? catalog.get([key])[0] : undefined
          if (!record) return `${input.product} is not a product from search_store in this answer.`
          const text = record.description || 'The store gives no description.'
          return [...describe(record, options.library()), '', text.length > READ_LIMIT ? `${text.slice(0, READ_LIMIT)}\n[The description continues.]` : text].join('\n')
        })
      },
    }),
  ]
}
