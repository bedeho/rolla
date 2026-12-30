import { createContext } from "react";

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
