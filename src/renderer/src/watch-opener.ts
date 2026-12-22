import { createContext } from "react";
import type { Citation } from "../../shared/types";

/**
 * Opens the whole video a clip was cut from on the Watch page, at a place in it. Null where there
 * is no Watch page to open, and `canOpen` is false for a video that no instructional holds.
 */
export type WatchOpener = {
  canOpen: (videoId: string) => boolean;
  open: (videoId: string, positionMs: number) => void;
};
export const WatchOpenerContext = createContext<WatchOpener | null>(null);

/** Where a clip comes from, for the line under its title: the instructional, and the video in it. */
export type ClipSource = { instructionalId: string; instructional: string; video: string; durationMs: number | null };
/** Looks up a clip's source by its video. Null for a video the library no longer has. */
export const ClipSourceContext = createContext<(videoId: string) => ClipSource | null>(() => null);

/**
 * Set where a clip opens as a tab in a player beside the chat instead of in a player of its own:
 * an instructional's conversation on the Watch page. Returns false for a clip it cannot open.
 */
export const ClipTabContext = createContext<((citation: Citation) => boolean) | null>(null);
