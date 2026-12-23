import type { ReactElement } from "react";
import { Pause, Play } from "lucide-react";

/**
 * The sign that grows and fades over the middle of the picture when someone plays or pauses it. It
 * answers a click or a key, so a video that stops or starts by itself doesn't show it. Give each one
 * its own key, or a second press won't start the animation again. The play button already says the
 * same to screen readers.
 */
export function PlayFlash({ action, onDone }: { action: "play" | "pause"; onDone: () => void }): ReactElement {
  const Icon = action === "play" ? Play : Pause;
  return <div className={`play-flash ${action}`} aria-hidden="true" onAnimationEnd={onDone}><Icon fill="currentColor" strokeWidth={1.5} /></div>;
}
