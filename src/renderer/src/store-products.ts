// Store products for the cards in a chat answer (see entity-cards.tsx). Kept out of
// entity-cards.tsx so that file exports only components and Fast Refresh can update it in place.

import { useCallback, useEffect, useMemo, useState } from "react";
import type { StoreProductView } from "../../shared/store-catalog";

/** The catalogue could not be asked: the card says so and offers to ask again. */
export type StoreLookupFailure = { failed: true; error: unknown; retry: () => void };
/** One linked product: undefined while loading, null when the catalogue no longer has it. */
export type StoreLookup = StoreProductView | null | StoreLookupFailure;

export const isStoreLookupFailure = (value: StoreLookup | undefined): value is StoreLookupFailure =>
  Boolean(value && "failed" in value);

/**
 * The store products linked in an answer, by key: undefined while loading, null for one the
 * catalogue no longer has, a failure to retry when the lookup itself failed. Asked for once per
 * answer rather than once per card.
 */
export function useStoreProducts(keys: string[], enabled: boolean): Map<string, StoreLookup> | null {
  const joined = keys.join("\n");
  const wanted = useMemo(() => (joined ? joined.split("\n") : []), [joined]);
  const [products, setProducts] = useState<Map<string, StoreLookup> | null>(null);
  // Bumped to ask again after a failure.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setProducts(null);
    setAttempt((count) => count + 1);
  }, []);
  useEffect(() => {
    if (!enabled || !wanted.length) return;
    let current = true;
    window.rolla.catalog
      .products(wanted)
      .then((list) => {
        if (!current) return;
        const found = new Map(list.map((product) => [product.key, product]));
        setProducts(new Map(wanted.map((key) => [key, found.get(key) ?? null])));
      })
      .catch((error: unknown) => {
        // Not "no longer in the store": the catalogue was not reached, so the card says that.
        const failure: StoreLookupFailure = { failed: true, error, retry };
        if (current) setProducts(new Map(wanted.map((key) => [key, failure])));
      });
    return () => {
      current = false;
    };
  }, [wanted, enabled, attempt, retry]);
  return products;
}
