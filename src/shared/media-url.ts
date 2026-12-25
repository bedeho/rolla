import type { PreviewRequest } from "./timeline-preview";

const mediaOrigin = "rolla-media://local";

export function mediaUrl(filePath: string): string {
  // Keep the encoded absolute path in the URL pathname. Without this slash,
  // URL parsing treats it as part of the hostname.
  return `${mediaOrigin}/${encodeURIComponent(filePath)}`;
}

export function mediaPathFromUrl(url: string): string | null {
  const parsed = new URL(url);
  if (parsed.protocol !== "rolla-media:" || parsed.host !== "local") return null;

  const encodedPath = parsed.pathname.slice(1);
  return encodedPath ? decodeURIComponent(encodedPath) : null;
}

export function playbackUrl(id: string, startMs: number): string {
  return `rolla-media://playback/${encodeURIComponent(id)}?start=${Math.round(startMs)}`;
}

/** A picture along a video's timeline (src/shared/timeline-preview.ts). */
export function previewUrl(id: string, request: PreviewRequest): string {
  return `rolla-media://preview/${encodeURIComponent(id)}?${"sheet" in request ? `sheet=${request.sheet}` : `at=${request.atMs}`}`;
}

/** A small picture of a video at a moment (src/main/chapter-stills.ts). `large`: big enough to read a position from. */
export function stillUrl(id: string, atMs: number, large = false): string {
  return `rolla-media://still/${encodeURIComponent(id)}?at=${Math.round(atMs)}${large ? "&large" : ""}`;
}
