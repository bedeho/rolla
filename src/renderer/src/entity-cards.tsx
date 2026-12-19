// Cards for instructionals and store products in chat answers (see src/shared/entity-links.ts).
// An instructional card opens the instructional; a store card opens the product page in the
// browser, or the library copy when the library already has it.
import { useState, type ReactElement } from "react";
import { AlertTriangle, ExternalLink, Film, Library, RefreshCw, ShoppingBag } from "lucide-react";
import type { Instructional } from "../../shared/types";
import { mediaUrl } from "../../shared/media-url";
import { displayTitle } from "../../shared/instructional-title";
import { notifyError } from "./feedback";
import { Skeleton } from "./feedback-ui";
import { isStoreLookupFailure, type StoreLookup } from "./store-products";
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
  /** Undefined while loading, null when the store no longer has it, or a failed lookup to retry. */
  product: StoreLookup | undefined;
  fallback: string;
  onOpenInstructional: (instructionalId: string) => void;
}): ReactElement {
  // Shaped like the finished card, with the title the answer already has. Spans, not divs,
  // because the card sits inside a paragraph of the answer.
  if (product === undefined)
    return (
      <span className="entity-card entity-card-loading" role="status" aria-busy="true">
        <span className="visually-hidden">Loading store details</span>
        <Skeleton width={48} height={64} radius={6} style={{ flexShrink: 0 }} />
        <span className="entity-card-text" aria-hidden="true">
          <Skeleton width={150} height={10} />
          <span className="entity-card-title">{fallback}</span>
          <Skeleton width={110} height={10} />
        </span>
      </span>
    );
  if (isStoreLookupFailure(product))
    return (
      <span className="entity-card missing failed" role="alert">
        <Cover src={null} />
        <span className="entity-card-text">
          <span className="entity-card-kicker">
            <AlertTriangle aria-hidden="true" /> Store details didn’t load
          </span>
          <span className="entity-card-title">{fallback}</span>
        </span>
        <button type="button" className="entity-card-retry" onClick={product.retry}>
          <RefreshCw aria-hidden="true" /> Try again
        </button>
      </span>
    );
  if (!product)
    return (
      <span className="entity-card missing entity-card-arrived">
        <Cover src={null} />
        <span className="entity-card-text">
          <span className="entity-card-kicker">
            <ShoppingBag aria-hidden="true" /> No longer in the store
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
        className="entity-card entity-card-arrived"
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
      className="entity-card entity-card-arrived"
      data-kind="store"
      onClick={() =>
        window.rolla.catalog.open(product.key).catch((error: unknown) => notifyError(`${product.storeName} didn’t open`, error))
      }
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
