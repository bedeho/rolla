// Store products for the cards in a chat answer (see entity-cards.tsx). Kept out of
// entity-cards.tsx so that file exports only components and Fast Refresh can update it in place.

import { useEffect, useMemo, useState } from "react";
import type { StoreProductView } from "../../shared/store-catalog";

/**
 * The store products linked in an answer, by key: undefined while loading, null for one the
 * catalogue no longer has. Asked for once per answer rather than once per card.
 */
export function useStoreProducts(keys: string[], enabled: boolean): Map<string, StoreProductView | null> | null {
  const joined = keys.join("\n");
  const wanted = useMemo(() => (joined ? joined.split("\n") : []), [joined]);
  const [products, setProducts] = useState<Map<string, StoreProductView | null> | null>(null);
  useEffect(() => {
    if (!enabled || !wanted.length) return;
    let current = true;
    void window.rolla.catalog
      .products(wanted)
      .then((list) => {
        if (!current) return;
        const found = new Map(list.map((product) => [product.key, product]));
        setProducts(new Map(wanted.map((key) => [key, found.get(key) ?? null])));
      })
      .catch(() => {
        if (current) setProducts(new Map(wanted.map((key) => [key, null])));
      });
    return () => {
      current = false;
    };
  }, [wanted, enabled]);
  return products;
}
