import { useEffect, useMemo, useReducer } from "react";
import { previewUrl } from "../../shared/media-url";
import { PreviewStore, type PreviewImage, type PreviewPicture } from "../../shared/timeline-preview";

/** Loads a picture before it is shown, so it never appears half drawn. Null when there is none. */
function loadImage(url: string): Promise<PreviewImage | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth ? { url, width: image.naturalWidth, height: image.naturalHeight } : null);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** The picture of a video at the moment pointed at on its timeline, "loading", or null when there is none. */
export function useTimelinePreview(videoId: string | undefined, durationMs: number | null, atMs: number | null): PreviewPicture | "loading" | null {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const pointing = atMs !== null;
  // Made when the timeline is pointed at. A picture not there last time is looked for again.
  const store = useMemo(
    () => (pointing && videoId && durationMs ? new PreviewStore({ durationMs, load: (request) => loadImage(previewUrl(videoId, request)), onChange: redraw }) : null),
    [pointing, videoId, durationMs],
  );
  useEffect(() => () => store?.close(), [store]);
  return store && atMs !== null ? store.at(atMs) : null;
}
