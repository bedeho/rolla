// Cards for instructionals and store products in chat answers (see src/shared/entity-links.ts).
// An instructional card opens the instructional; a store card opens the product page in the
// browser, or the library copy when the library already has it.
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { ExternalLink, Film, Library, ShoppingBag } from "lucide-react";
import type { Instructional } from "../../shared/types";
import type { StoreProductView } from "../../shared/store-catalog";
import { mediaUrl } from "../../shared/media-url";
import { displayTitle } from "../../shared/instructional-title";
import "./entity-cards.css";

function Cover({ src }: { src: string | null }): ReactElement {
  const [failed, setFailed] = useState(false);
  return (
    <span className="entity-card-cover" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : <Film />}
    </span>
  );
}

/** An instructional in the library, in a chat answer. `fallback` is the title saved in the answer, for one since deleted. */
export function LibraryInstructionalCard({
  instructional,
  fallback,
  onOpen,
}: {
  instructional: Instructional | undefined;
  fallback: string;
  onOpen: (instructionalId: string) => void;
}): ReactElement {
  if (!instructional)
    return (
      <span className="entity-card missing" title="This instructional is no longer in your library">
        <Cover src={null} />
        <span className="entity-card-text">
          <span className="entity-card-kicker">No longer in your library</span>
          <span className="entity-card-title">{fallback}</span>
        </span>
      </span>
    );
  const shown = displayTitle(instructional.title);
  const cover = instructional.coverThumbnailPath ?? instructional.coverPath;
  return (
    <button
      type="button"
      className="entity-card"
      data-kind="instructional"
      onClick={() => onOpen(instructional.id)}
      title={`Open ${instructional.title}`}
    >
      <Cover src={cover ? mediaUrl(cover) : null} />
      <span className="entity-card-text">
        <span className="entity-card-kicker">
          <Library aria-hidden="true" /> In your library
        </span>
        <span className="entity-card-title">{shown.title}</span>
        {shown.instructor && <span className="entity-card-meta">{shown.instructor}</span>}
      </span>
    </button>
  );
}

/** A product from the store catalogue. */
export function StoreCard({
  product,
  fallback,
  onOpenInstructional,
}: {
  product: StoreProductView | null | undefined;
  fallback: string;
  onOpenInstructional: (instructionalId: string) => void;
}): ReactElement {
  if (!product)
    return (
      <span className="entity-card missing">
        <Cover src={null} />
        <span className="entity-card-text">
          <span className="entity-card-kicker">
            <ShoppingBag aria-hidden="true" /> {product === undefined ? "Loading…" : "No longer in the store"}
          </span>
          <span className="entity-card-title">{fallback}</span>
        </span>
      </span>
    );
  const shown = displayTitle(product.title);
  const instructor = product.instructor ?? shown.instructor;
  const meta = [instructor, product.style].filter(Boolean).join(" · ");
  if (product.owned) {
    const owned = product.owned;
    return (
      <button
        type="button"
        className="entity-card"
        data-kind="instructional"
        onClick={() => onOpenInstructional(owned.instructionalId)}
        title={`Open ${owned.title}, which is in your library`}
      >
        <Cover src={product.imageUrl} />
        <span className="entity-card-text">
          <span className="entity-card-kicker">
            <Library aria-hidden="true" /> In your library
          </span>
          <span className="entity-card-title">{shown.title}</span>
          {meta && <span className="entity-card-meta">{meta}</span>}
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className="entity-card"
      data-kind="store"
      onClick={() => void window.rolla.catalog.open(product.key)}
      title={`View ${product.title} on ${product.storeName}`}
    >
      <Cover src={product.imageUrl} />
      <span className="entity-card-text">
        <span className="entity-card-kicker">
          <ShoppingBag aria-hidden="true" /> Not in your library · {product.storeName}
          {product.price && ` · $${product.price.replace(/\.00$/, "")}`}
        </span>
        <span className="entity-card-title">{shown.title}</span>
        {meta && <span className="entity-card-meta">{meta}</span>}
      </span>
      <ExternalLink className="entity-card-action" aria-hidden="true" />
    </button>
  );
}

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
