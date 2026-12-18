// Types for the store catalogue: instructionals on sale in online stores, which the analyst can
// suggest and the chat shows as cards. The main process keeps the catalogue (src/main/store-catalog.ts).

/** A product as the chat card shows it. */
export interface StoreProduct {
  /** "<store>:<product id>", unique across stores. */
  key: string
  store: string
  storeName: string
  title: string
  /** Who teaches it, when the store says. */
  instructor: string | null
  /** The product page. */
  url: string
  imageUrl: string | null
  /** The lowest price, as the store shows it ("79.00"), in US dollars. */
  price: string | null
  /** Technique areas from the store's own tags, such as "Guard: Half Guard". */
  categories: string[]
  /** 'gi', 'no-gi', 'gi and no-gi', or null when the store does not say. */
  style: string | null
  publishedAt: string | null
}

/** A product card with whether the library already has it. */
export interface StoreProductView extends StoreProduct {
  owned: { instructionalId: string; title: string } | null
}

export interface StoreCatalogStatus {
  products: number
  /** When the shipped catalogue was compiled, or null if this build has none. */
  compiledAt: string | null
  /** Products per store id. */
  stores: Record<string, number>
}
