import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { existsSync } from 'node:fs'
import { catalogPath, ftsQuery, ownedCopy, StoreCatalog, STORES, type CatalogRecord } from '../src/main/store-catalog'
import { categoriesFromTags, compileCatalog, downloadStore, htmlToText, parseProductsPage, summarize, writeCatalog, type Fetch } from '../src/main/store-catalog-build'
import { storeChapters } from '../src/main/store-chapters'
import { ProductRefs, storeTools } from '../src/main/store-tools'
import { forOpenAIAgents } from '../src/main/agent-tools'
import { entityLink, linkEntityMarkers, storeKeysIn } from '../src/shared/entity-links'
import type { LocalInstructional } from '../src/main/fanatics-match'
import { removeTemp } from './helpers/temp'

const store = STORES[0]
const roots: string[] = []
const catalogs: StoreCatalog[] = []
afterEach(() => { catalogs.splice(0).forEach(catalog => catalog.close()); roots.splice(0).forEach(removeTemp) })
const tempFile = () => { const root = mkdtempSync(join(tmpdir(), 'rolla-catalog-')); roots.push(root); return join(root, 'store-catalog.sqlite') }
const open = (file: string, log?: (message: string) => void) => { const catalog = new StoreCatalog(file, log); catalogs.push(catalog); return catalog }
/** A compiled catalogue holding these products, opened the way the app opens it. */
const catalogOf = (records: CatalogRecord[]) => { const file = tempFile(); writeCatalog(file, records); return open(file) }

// Shaped like Shopify's /products.json; the text is made up.
const product = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  id, title, handle: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), body_html: `<p>About ${title}.</p>`, published_at: '2026-11-02T10:00:00-05:00',
  vendor: 'BJJ Fanatics', product_type: 'COMBO', tags: [], variants: [{ price: '97.00' }, { price: '67.00' }], images: [{ src: `https://cdn.shopify.com/${id}.jpg` }], ...extra,
})
const record = (id: number, title: string, extra: Partial<CatalogRecord> = {}): CatalogRecord => ({
  key: `bjjfanatics:${id}`, store: 'bjjfanatics', storeName: 'BJJ Fanatics', productId: String(id), title, instructor: null, url: `https://bjjfanatics.com/products/p${id}`,
  imageUrl: null, price: '79.00', categories: [], style: null, publishedAt: '2026-01-01T00:00:00Z', description: '', summary: '', bestseller: false, ...extra,
})
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

describe('reading a store product list', () => {
  it('takes the instructor, technique areas, style, lowest price and cover from the product', () => {
    const [item] = parseProductsPage({ products: [product(11, 'Half Guard Sweeps by Ana Example', {
      vendor: 'Ana Example', tags: ['Fighter_Ana Example', 'MC_Guard', 'SC_Guard_Half_Guard', 'MC_Guard_Passing', 'technique_no-gi', 'best_sellers_two_years'],
    })] }, store)
    expect(item).toMatchObject({
      key: 'bjjfanatics:11', productId: '11', instructor: 'Ana Example', price: '67.00', style: 'no-gi', bestseller: true,
      categories: ['Guard: Half Guard', 'Guard Passing'], url: 'https://bjjfanatics.com/products/half-guard-sweeps-by-ana-example', imageUrl: 'https://cdn.shopify.com/11.jpg',
    })
  })
  it('falls back to the vendor, then the "by" in the title, and skips gift cards and broken products', () => {
    const items = parseProductsPage({ products: [
      product(1, 'Leg Locks by Sam Sample', { vendor: 'Sam Sample' }),
      product(2, 'Closed Guard Basics by Kim Person'),
      product(3, 'BJJ Fanatics Gift Card', { product_type: 'Gift Card' }),
      { id: 'not a number', title: 'Broken' },
    ] }, store)
    expect(items.map(item => [item.productId, item.instructor])).toEqual([['1', 'Sam Sample'], ['2', 'Kim Person']])
  })
  it('rejects a page that is not a product list', () => {
    expect(() => parseProductsPage({ error: 'nope' }, store)).toThrow(/does not understand/)
  })
  it('keeps the line structure of a description and drops a repeated opening paragraph', () => {
    const intro = 'This instructional teaches a complete system for passing the guard under pressure.'
    expect(htmlToText(`<p>${intro}</p><h3>Volume 1</h3><ul><li>Intro &amp; grips</li><li>Knee cut</li></ul><p>${intro}</p><p>Price&nbsp;drop</p>`))
      .toBe(`${intro}\nVolume 1\n\n- Intro & grips\n- Knee cut\nPrice drop`)
  })
  it('nests sub-categories under the longest main category they start with', () => {
    expect(categoriesFromTags(['MC_Guard', 'MC_Guard_Passing', 'SC_Guard_Passing_Knee_Cut', 'SC_Other_Thing'])).toEqual(['Guard Passing: Knee Cut', 'Other Thing', 'Guard'])
  })
})

describe('downloading a store', () => {
  it('reads pages until an empty one, slowing down when asked to', async () => {
    const pages = [
      json({ products: [product(1, 'A by Ana Example'), product(2, 'B by Ana Example')] }),
      json({}, 429, { 'retry-after': '7' }),
      json({ products: [product(3, 'C by Ana Example'), product(4, 'Gift Card', { product_type: 'Gift Card' })] }),
      json({ products: [] }),
    ]
    const fetch = vi.fn<Fetch>(async () => pages.shift()!)
    const sleep = vi.fn(async () => undefined)
    const records = await downloadStore(store, { fetch, userAgent: 'Rolla/test (agent)', sleep })
    expect(records.map(item => item.productId)).toEqual(['1', '2', '3'])
    expect(fetch.mock.calls.map(call => call[0])).toEqual([1, 2, 2, 3].map(page => `https://bjjfanatics.com/products.json?limit=250&page=${page}`))
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'User-Agent': 'Rolla/test (agent)' })
    expect(sleep).toHaveBeenCalledWith(7000)
  })
  it('stops when the store sends the same page again', async () => {
    const fetch = vi.fn<Fetch>(async () => json({ products: [product(1, 'A by Ana Example')] }))
    expect(await downloadStore(store, { fetch, userAgent: 'x', sleep: async () => undefined })).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('the compiled catalogue', () => {
  const pages = (...lists: unknown[][]) => async (url: string) => { const page = Number(new URL(url).searchParams.get('page')); return json({ products: lists[page - 1] ?? [] }) }
  it('is written once and opened read-only, with what it holds', async () => {
    const out = tempFile()
    const counts = await compileCatalog({ out, fetch: pages([product(1, 'A by Ana Example'), product(2, 'B by Ana Example')]), sleep: async () => undefined })
    expect(counts).toEqual({ bjjfanatics: 2 })
    expect(existsSync(`${out}.partial`)).toBe(false)
    const raw = new Database(out, { readonly: true })
    expect(raw.pragma('journal_mode', { simple: true })).toBe('delete')
    raw.close()
    const catalog = open(out)
    expect(catalog.status()).toMatchObject({ products: 2, stores: { bjjfanatics: 2 } })
    expect(catalog.status().compiledAt).toMatch(/^\d{4}-/)
    expect(() => (catalog as unknown as { db: Database.Database }).db.exec('DELETE FROM products')).toThrow(/readonly/)
  })
  it('keeps the old file when a download fails or a store shrinks sharply', async () => {
    const out = tempFile()
    writeCatalog(out, Array.from({ length: 200 }, (_, i) => record(i + 1, `Title ${i}`)))
    await expect(compileCatalog({ out, fetch: async () => json({}, 500), sleep: async () => undefined })).rejects.toThrow(/500/)
    await expect(compileCatalog({ out, fetch: pages([product(1, 'Only by Ana Example')]), sleep: async () => undefined })).rejects.toThrow(/down from 200/)
    // Closed before compiling again: Windows refuses to replace a file that is open.
    const kept = new StoreCatalog(out); expect(kept.count()).toBe(200); kept.close()
    await compileCatalog({ out, fetch: pages([product(1, 'Only by Ana Example')]), sleep: async () => undefined, force: true })
    expect(open(out).count()).toBe(1)
  })
  it('is empty, not broken, when the file is missing or of another format', () => {
    const log = vi.fn()
    expect(open(tempFile(), log).search({ query: 'guard' })).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/npm run catalog/))
    const old = tempFile(); writeCatalog(old, [record(1, 'A')])
    const db = new Database(old); db.prepare("UPDATE meta SET value='0' WHERE key='format'").run(); db.close()
    expect(open(old, log).count()).toBe(0)
  })
  it('switches to a newer file while open, as when one is downloaded', () => {
    const first = tempFile(); writeCatalog(first, [record(1, 'Old Guard')], new Date('2026-12-01T00:00:00Z'))
    const second = tempFile(); writeCatalog(second, [record(1, 'Old Guard'), record(2, 'Berimbolo Basics')], new Date('2026-12-18T00:00:00Z'))
    const catalog = open(first)
    expect(catalog.status()).toMatchObject({ products: 1, compiledAt: '2026-12-01T00:00:00.000Z' })
    catalog.reopen(second)
    expect(catalog.status()).toMatchObject({ products: 2, compiledAt: '2026-12-18T00:00:00.000Z' })
    expect(catalog.search({ query: 'berimbolo' }).map(item => item.key)).toEqual(['bjjfanatics:2'])
    // The first file is closed, so a download it replaced can be deleted (Windows refuses open files).
    rmSync(first); expect(existsSync(first)).toBe(false)
    catalog.reopen(join(first, '..', 'missing.sqlite'))
    expect(catalog.count()).toBe(0)
  })
  it('is found in the packaged app, else in the checkout, unless ROLLA_STORE_CATALOG says otherwise', () => {
    expect(catalogPath({ ROLLA_STORE_CATALOG: '/tmp/x.sqlite' })).toBe('/tmp/x.sqlite')
    expect(catalogPath({}, join(process.cwd(), 'out', 'main'))).toBe(join(process.cwd(), 'resources', 'catalog', 'store-catalog.sqlite'))
  })
  it('summarises a description in its opening sentences', () => {
    expect(summarize('- First point here.\nSecond line.')).toBe('First point here. Second line.')
    const long = `${'Word '.repeat(30)}ends here. ${'More text '.repeat(30)}`
    expect(summarize(long)).toBe(`${'Word '.repeat(30)}ends here.`)
  })
})

describe('searching the catalogue', () => {
  const seeded = () => catalogOf([
      record(1, 'Knee Cut Passing System', { instructor: 'Ana Example', categories: ['Guard Passing'], description: 'Pass the half guard with the knee cut.' }),
      record(2, 'Half Guard Sweeps', { instructor: 'Sam Sample', categories: ['Guard: Half Guard'], description: 'Sweeps from half guard against bigger opponents.' }),
      record(3, 'Closed Guard Attacks', { instructor: 'Ana Example', description: 'Armbars and triangles; mentions half guard once.' }),
  ])
  it('ranks title matches first and fills with partial matches', () => {
    const titles = seeded().search({ query: 'half guard sweeps' }).map(item => item.title)
    expect(titles[0]).toBe('Half Guard Sweeps')
    expect(titles).toContain('Knee Cut Passing System')
  })
  it('narrows to an instructor and lists one with no query', () => {
    const catalog = seeded()
    expect(catalog.search({ query: 'guard', instructor: 'example' }).map(item => item.productId).sort()).toEqual(['1', '3'])
    expect(catalog.search({ instructor: 'Sample' }).map(item => item.productId)).toEqual(['2'])
  })
  it('quotes every term so search syntax in a query cannot break it', () => {
    expect(ftsQuery('knee AND "cut pass" NEAR(', true)).toBe('"cut pass" AND "knee"')
    expect(seeded().search({ query: 'knee) OR (' })).toHaveLength(1)
  })
  it('returns products by key in the order asked', () => {
    expect(seeded().get(['bjjfanatics:3', 'missing', 'bjjfanatics:1']).map(item => item.productId)).toEqual(['3', '1'])
  })
})

describe('chapter lists', () => {
  it('reads the chapters under each volume and stops at the price', () => {
    expect(storeChapters([
      'A complete system for the bottom player.', '- Learn to recover your guard', 'So, What Exactly Do You Get?',
      'PART 1:', '- Introduction 0:00', '- 2. Knee Shield Frames', '', 'Part 2 - Half Guard', 'UNDERHOOKS', '- Dogfight (4:10 - 9:30)',
      'So, What Does It All Cost?', '$77', '- Order today',
    ].join('\n'))).toEqual([
      { volume: 'Part 1', title: 'Introduction' }, { volume: 'Part 1', title: 'Knee Shield Frames' },
      { volume: 'Part 2: Half Guard', title: 'UNDERHOOKS' }, { volume: 'Part 2: Half Guard', title: 'Dogfight' },
    ])
  })
  it('reads a list without volumes only after a line that opens one', () => {
    expect(storeChapters('So, What Exactly Do You Get?\n- The grip\n- From mount\n- From turtle\n$77').map(item => item.title)).toEqual(['The grip', 'From mount', 'From turtle'])
    expect(storeChapters('- Learn the grip\n- Finish from mount\n- Finish from turtle')).toEqual([])
  })
  it('treats numbered chapters as headings only when there are no volumes', () => {
    expect(storeChapters('Chapter 1 - Entries\n- Arm drag')).toEqual([{ volume: 'Chapter 1: Entries', title: 'Arm drag' }])
    expect(storeChapters('Volume 1\nChapter 1 - Entries')).toEqual([{ volume: 'Volume 1', title: 'Chapter 1 - Entries' }])
  })
})

describe('searching by chapter', () => {
  const list = (...titles: string[]) => ['PART 1', ...titles.map(title => `- ${title}`)].join('\n')
  it('prefers the product with chapters on the topic over one that only mentions it', () => {
    const [first, second] = catalogOf([
      record(1, 'Guard Tips', { description: 'Knee shield, knee shield, knee shield.' }),
      record(2, 'Open Mat Notes', { description: `${'Many other things are taught here. '.repeat(20)}\n${list('Intro', 'Knee Shield Frames', 'Armbar', 'Passing the Knee Shields')}` }),
    ]).search({ query: 'knee shield' })
    expect(first).toMatchObject({ productId: '2', chapters: { total: 4, matches: [{ volume: 'Part 1', title: 'Knee Shield Frames' }, { volume: 'Part 1', title: 'Passing the Knee Shields' }] } })
    expect(second).toMatchObject({ productId: '1', chapters: null })
  })
  it('counts a chapter by its volume heading, and not for sharing one word', () => {
    const [hit] = catalogOf([record(1, 'Bottom Game', { description: 'Part 1: Half Guard\n- Introduction\nPart 2: Closed Guard\n- Armbar' })]).search({ query: 'half guard' })
    expect(hit.chapters).toEqual({ total: 2, matches: [{ volume: 'Part 1: Half Guard', title: 'Introduction' }] })
  })
  it('reads the chapters of a newer file after switching to it', () => {
    const catalog = catalogOf([record(1, 'Old', { description: list('Berimbolo') })])
    expect(catalog.search({ query: 'berimbolo' })[0].chapters?.total).toBe(1)
    const next = tempFile(); writeCatalog(next, [record(2, 'New', { description: list('Berimbolo', 'Crab ride') })])
    catalog.reopen(next)
    expect(catalog.search({ query: 'berimbolo' })).toMatchObject([{ productId: '2', chapters: { total: 2 } }])
  })
})

describe('owned copies', () => {
  const library: LocalInstructional[] = [
    { id: 'lib-1', title: 'Ana Example - Knee Cut Passing System', durationMs: null, videoCount: 4, linkedProductId: null },
    { id: 'lib-2', title: 'Something else entirely', durationMs: null, videoCount: 2, linkedProductId: '2' },
  ]
  it('finds a linked product, or a likely title match', () => {
    expect(ownedCopy(record(2, 'Half Guard Sweeps by Sam Sample'), library)?.instructionalId).toBe('lib-2')
    expect(ownedCopy(record(1, 'Knee Cut Passing System by Ana Example'), library)?.instructionalId).toBe('lib-1')
    expect(ownedCopy(record(9, 'Wrestling for Grapplers by Kim Person'), library)).toBeNull()
  })
})

describe('card markers', () => {
  const resolve = {
    instructional: (ref: string) => (ref === 'abc12345' ? { id: 'abc12345-full', title: 'Guard [Vol 1]' } : undefined),
    product: (ref: string) => (ref === 'P1' ? { id: 'bjjfanatics:7', title: 'Leg Locks' } : undefined),
  }
  it('turns markers into links and drops ones that name nothing', () => {
    expect(linkEntityMarkers('See [instructional:abc12345] and [store:P1|leg locks].\n[store:P9|Gone] [instructional:zzz]', resolve))
      .toBe('See [Guard \\[Vol 1\\]](instructional:abc12345-full) and [Leg Locks](store:bjjfanatics:7).\nGone ')
  })
  it('reads the links back', () => {
    expect(entityLink('instructional:abc')).toEqual({ kind: 'instructional', id: 'abc' })
    expect(entityLink('store:bjjfanatics:7')).toEqual({ kind: 'store', id: 'bjjfanatics:7' })
    expect(entityLink('https://example.com')).toBeNull()
    expect(storeKeysIn('[A](store:bjjfanatics:7) [B](store:bjjfanatics:8) [A](store:bjjfanatics:7)')).toEqual(['bjjfanatics:7', 'bjjfanatics:8'])
  })
})

describe('store tools', () => {
  const tools = (catalog: StoreCatalog) => {
    const list = storeTools({
      catalog, refs: new ProductRefs(),
      library: () => [{ id: 'lib-1-uuid', title: 'Ana Example - Knee Cut Passing System', durationMs: null, videoCount: 4, linkedProductId: null }],
      instructionalRef: id => id.slice(0, 5),
      trace: async (_name, _args, fn) => fn(),
    })
    return (name: string, input: object) => forOpenAIAgents(list.find(item => item.name === name)!).invoke({} as never, JSON.stringify(input)) as unknown as Promise<string>
  }
  it('lists products with references, says which are owned, and reads a description', async () => {
    const catalog = catalogOf([
      record(1, 'Knee Cut Passing System by Ana Example', { instructor: 'Ana Example', price: '79.00', style: 'gi', description: 'Volume 1\n- Knee cut entries', summary: 'A knee cut system.' }),
      record(2, 'Knee Slice Details by Sam Sample', { instructor: 'Sam Sample', bestseller: true }),
    ])
    const call = tools(catalog)
    const result = await call('search_store', { query: 'knee cut' })
    expect(result).toContain('P1 "Knee Cut Passing System by Ana Example" · Ana Example · BJJ Fanatics · $79.00 · gi')
    expect(result).toContain('[instructional:lib-1]')
    expect(result).toMatch(/P2 "Knee Slice Details by Sam Sample" .*bestseller$/m)
    expect(result).not.toMatch(/P2 .*\n {3}Already/)
    expect(await call('read_store_product', { product: 'p1' })).toContain('- Knee cut entries')
    expect(await call('read_store_product', { product: 'P7' })).toMatch(/not a product/)
  })
  it('names the chapters that match, by volume, and how many more there are', async () => {
    const catalog = catalogOf([record(1, 'Half Guard', { description: `Part 1\n- Intro\n- Knee shield 1\nPart 2: Sweeps\n${Array.from({ length: 7 }, (_, i) => `- Knee shield sweep ${i + 1}`).join('\n')}` })])
    expect(await tools(catalog)('search_store', { query: 'knee shield' })).toContain('Chapters matching the query: 8 of the 9 listed. Part 1 → "Knee shield 1"; Part 2: Sweeps → "Knee shield sweep 1", "Knee shield sweep 2", "Knee shield sweep 3", "Knee shield sweep 4", "Knee shield sweep 5"; and 2 more')
  })
  it('says so when the build has no catalogue', async () => {
    expect(await tools(open(tempFile()))('search_store', { query: 'knee' })).toMatch(/no store catalogue/)
  })
})
