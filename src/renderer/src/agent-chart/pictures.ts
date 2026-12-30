// The pictures in a chart, taken from its videos a few at a time and kept for as long as the window is open.
import { useEffect, useState } from "react";
import type { ShownChart } from "../../../shared/agent-chart";
import type { Pictures } from "./scene";

const taken = new Map<string, Promise<string | null>>();
const AT_ONCE = 3;

function take(video: string, ms: number): Promise<string | null> {
  const key = `${video}:${ms}`;
  const before = taken.get(key);
  if (before) return before;
  const picture = window.rolla.media.frame(video, ms);
  taken.set(key, picture);
  // One that can't be made leaves its position without a picture, and is tried again the next time.
  return picture.catch((error: unknown) => { taken.delete(key); console.warn("A chart's picture couldn’t be made", error); return null; });
}

export function usePictures({ chart, videos }: ShownChart, on: boolean): { pictures: Pictures; loading: boolean } {
  const [pictures, setPictures] = useState<Pictures>(new Map());
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    const waiting = [...chart.states];
    const next = async (): Promise<void> => {
      for (let state = waiting.shift(); state && !stopped; state = waiting.shift()) {
        const video = state.picture && videos[state.picture.video];
        const url = video ? await take(video.id, state.picture!.at * 1000) : null;
        const { id } = state;
        if (!stopped) setPictures((known) => (known.get(id) === url ? known : new Map([...known, [id, url]])));
      }
    };
    for (let index = 0; index < AT_ONCE; index++) void next();
    return () => { stopped = true; };
  }, [chart, videos, on]);
  return { pictures, loading: on && chart.states.some((state) => !pictures.has(state.id)) };
}
