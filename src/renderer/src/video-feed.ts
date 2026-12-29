import { type RefObject, useLayoutEffect, useRef } from "react";
import { playbackUrl } from "../../shared/media-url";

// Rolla converts a video while it plays, from the place asked for. Such a stream has no length and no
// parts to ask for, so a <video> given its address can't move in it: every jump, also to a place that
// has loaded, goes back to where the stream starts. Asking for the same address twice is no better:
// Chromium joins what it kept of the first conversion to the second, and playback breaks there.
//
// So the video is fed to the element piece by piece instead (Media Source Extensions), as the phone's
// player does. The element then has the whole video's timeline, moves at once within what has loaded,
// and keeps its last picture up until a new stream has the next one.

/**
 * A stream starts this much before the place asked for, as its first picture can come some frames after
 * its sound. It arrives a second at a time, so with less than that the place is in the first piece.
 */
const LEAD_S = 0.5;
/** The most by which that first picture is late. */
const LATE_S = 0.25;
/** With this much loaded ahead, the conversion waits. */
const AHEAD_S = 20;
/** Of what has played, this much stays loaded, to jump back in. */
const BEHIND_S = 60;
/** A place this little past what has loaded is reached sooner by waiting for it than by a new stream. */
const NEARLY_S = 2;

/**
 * What the stream that begins with `head` holds, as a player wants to be told, or null while its
 * header hasn't arrived whole. A video without sound has to be announced as one.
 */
export function streamType(head: Uint8Array): string | null {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const text = (at: number) => String.fromCharCode(...head.subarray(at, at + 4));
  for (let at = 0; at + 8 <= head.length; at += Math.max(8, view.getUint32(at))) {
    if (text(at + 4) !== "moov") continue;
    const end = at + view.getUint32(at);
    if (end > head.length) return null;
    const find = (name: string) => { for (let i = at + 8; i + 8 <= end; i++) if (text(i) === name) return i; return -1; };
    const picture = find("avcC");
    if (picture < 0) throw new Error("The stream has no picture.");
    // After its name and a version: the profile, what it is compatible with, and the level.
    const codec = [...head.subarray(picture + 5, picture + 8)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `video/mp4; codecs="avc1.${codec}${find("mp4a") < 0 ? "" : ", mp4a.40.2"}"`;
  }
  return null;
}

const idle = async (buffer: SourceBuffer) => { while (buffer.updating) await new Promise((done) => buffer.addEventListener("updateend", done, { once: true })); };

/** Plays one video of the library in a <video> element. A failure is the element's own error event. */
export class VideoFeed {
  private readonly source = new MediaSource();
  private readonly url = URL.createObjectURL(this.source);
  private readonly stopped = new AbortController();
  private buffer: SourceBuffer | null = null;
  private stream = new AbortController();
  /** Where the stream starts in the video, in seconds. Null until what was loaded before it is gone. */
  private from: number | null = null;
  /** The stream has more to come. */
  private coming = false;
  /** Only one stream at a time touches the buffer. */
  private turn = new Promise<void>((open) => this.source.addEventListener("sourceopen", () => open(), { once: true }));

  constructor(private readonly element: HTMLVideoElement, private readonly videoId: string, private readonly durationMs: number | null, atMs: number) {
    element.src = this.url;
    element.addEventListener("waiting", this.crossHole, { signal: this.stopped.signal });
    this.jump(atMs);
  }

  /** Where it is in the video now, to jump on from. The element's own updates come only a few times a second. */
  get atMs(): number { return this.element.currentTime * 1000; }

  /** Goes to a place in the video, playing or paused as it is. Returns whether it had loaded. */
  jump(atMs: number): boolean {
    const at = atMs / 1000;
    const loaded = this.has(at);
    if (!loaded) this.open(at);
    this.element.currentTime = at;
    return loaded;
  }

  stop(): void {
    this.stopped.abort();
    this.stream.abort();
    URL.revokeObjectURL(this.url);
  }

  private has(at: number): boolean {
    const { buffered } = this.element;
    if (this.from === null) return false;
    for (let i = 0; i < buffered.length; i++) {
      const start = buffered.start(i) - this.from <= LATE_S ? this.from : buffered.start(i);
      const spare = this.coming && i === buffered.length - 1 ? NEARLY_S : -0.05;
      if (at >= start && at <= buffered.end(i) + spare) return true;
    }
    return false;
  }

  /** Starts a new stream for a place that hasn't loaded, instead of the one before. */
  private open(at: number): void {
    this.stream.abort();
    this.stream = new AbortController();
    this.from = null;
    const { signal } = this.stream;
    this.turn = this.turn.then(() => this.play(at, signal));
  }

  private async play(at: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    try {
      await this.clear();
      if (signal.aborted) return;
      const fromMs = Math.max(0, Math.round((at - LEAD_S) * 1000));
      this.from = fromMs / 1000;
      this.coming = true;
      // A stream that played to its end cut the length to what there was, and the jump with it.
      if (this.durationMs) this.source.duration = this.durationMs / 1000;
      if (this.element.currentTime < at) this.element.currentTime = at;

      const response = await fetch(playbackUrl(this.videoId, fromMs), { signal });
      if (!response.ok || !response.body) throw new Error(`The video could not be read (${response.status}).`);
      const reader = response.body.getReader();
      let head: Uint8Array<ArrayBuffer> | null = new Uint8Array();
      for (;;) {
        const { done, value } = await reader.read();
        if (signal.aborted) return;
        if (done) break;
        let piece = value;
        if (head) {
          piece = new Uint8Array(head.length + value.length);
          piece.set(head);
          piece.set(value, head.length);
          const type = streamType(piece);
          if (!type) { head = piece; continue; }
          head = null;
          this.buffer ??= this.source.addSourceBuffer(type);
          this.buffer.timestampOffset = this.from;
        }
        this.buffer!.appendBuffer(piece);
        await idle(this.buffer!);
        if (signal.aborted) return;
        if (this.element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) this.crossHole();
        await this.room(signal);
        if (signal.aborted) return;
      }
      if (head) throw new Error("The video’s stream was empty.");
      this.coming = false;
      this.source.endOfStream();
    } catch (error) {
      if (signal.aborted) return;
      console.warn("Playing a video failed", error);
      if (this.buffer) await idle(this.buffer);
      // The element says so itself when it was the one that failed.
      if (!signal.aborted && !this.element.error && this.source.readyState === "open") this.source.endOfStream("network");
    }
  }

  /** Forgets everything loaded. */
  private async clear(): Promise<void> {
    if (!this.buffer) return;
    await idle(this.buffer);
    this.buffer.remove(0, Infinity);
    await idle(this.buffer);
    // The stream before may have stopped partway through a piece.
    this.buffer.abort();
  }

  /** Waits while enough has loaded, and with it the conversion. Forgets what played long ago. */
  private async room(signal: AbortSignal): Promise<void> {
    const { element } = this, buffer = this.buffer!;
    for (;;) {
      const { buffered, currentTime } = element;
      if (buffered.length && currentTime - buffered.start(0) > BEHIND_S * 1.5) { buffer.remove(0, currentTime - BEHIND_S); await idle(buffer); }
      if (signal.aborted || !element.buffered.length || element.buffered.end(element.buffered.length - 1) - element.currentTime < AHEAD_S) return;
      await new Promise<void>((moved) => {
        const waiting = new AbortController();
        const done = () => { waiting.abort(); moved(); };
        for (const event of ["timeupdate", "seeking"]) element.addEventListener(event, done, { signal: waiting.signal });
        signal.addEventListener("abort", done, { signal: waiting.signal });
      });
    }
  }

  /** Where a file lacks its sound or picture for a while, nothing counts as loaded: carries on after that. */
  private crossHole = (): void => {
    const { buffered, currentTime } = this.element;
    if (this.from === null) return;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) - LATE_S > currentTime) { this.element.currentTime = buffered.start(i); return; }
      if (buffered.end(i) - 0.1 > currentTime) return;
    }
  };
}

/**
 * Plays `videoId` in the player's element (null: there is nothing to play yet), from `opening`. Another
 * video, or a new `opening`, starts over. The feed it returns is the way to move in the video.
 */
export function useVideoFeed(player: RefObject<HTMLVideoElement | null>, videoId: string | null, durationMs: number | null, opening: { atMs: number }): RefObject<VideoFeed | null> {
  const feed = useRef<VideoFeed | null>(null);
  useLayoutEffect(() => {
    if (!videoId || !player.current) return;
    const opened = feed.current = new VideoFeed(player.current, videoId, durationMs, opening.atMs);
    return () => { feed.current = null; opened.stop(); };
  }, [player, videoId, opening]);
  return feed;
}
