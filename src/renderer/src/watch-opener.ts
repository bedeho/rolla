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
