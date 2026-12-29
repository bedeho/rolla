import { spawn, type ChildProcess } from 'node:child_process'
import { Readable } from 'node:stream'
import { ffmpegPath } from './ffmpeg'
import { videoSeekArgs } from './media'

const playing = new Set<ChildProcess>()

export function stopPlaybackStreams(): void {
  for (const child of playing) child.kill()
}

/** Whether a player is waiting for video at this moment. Once it has all it wants for now, it stops reading. */
export function playerWaiting(): boolean {
  return [...playing].some(child => child.stdout !== null && !child.stdout.isPaused())
}

/**
 * How a stream's video is made. Without one: Rolla's own player, 720p at most, by x264.
 * - encode: scaled to fit width × height, by the encoder these arguments pick (playback-quality.ts).
 * - copy: the file's own video, unchanged. It can only start at a keyframe, so ask for a stream at
 *   one (keyframeAtOrBefore in playback-quality.ts): the audio starts there too, and stays in step.
 */
export type PlaybackVideo = { kind: 'encode'; width: number; height: number; encoder: string[] } | { kind: 'copy' }

const AUDIO = ['-c:a', 'aac', '-ac', '2', '-b:a', '96k']
// delay_moov: the header waits for the first second of video, so that it can say where picture and
// sound really start. Written before that, it can't, and video with B-frames (x264's, and most files'
// own) plays two frames after its sound. It arrives no later: a player can't start without that second.
const FRAGMENTED_MP4 = ['-movflags', '+empty_moov+delay_moov+default_base_moof+frag_keyframe', '-f', 'mp4', 'pipe:1']

export function playbackArgs(source: string, startMs: number, video?: PlaybackVideo): string[] {
  if (video?.kind === 'copy') {
    return ['-nostdin', '-v', 'error', '-ss', String(startMs / 1000), '-i', source,
      '-map', '0:V:0', '-map', '0:a:0?', '-c:v', 'copy', ...AUDIO, ...FRAGMENTED_MP4]
  }
  // Pipe fragmented MP4 straight to the player. Limiting the output resolution, thread count and
  // pipe buffer keeps a long DVD or transport stream playable without saving another copy of the
  // source. A keyframe every second lets a player start a new stream anywhere.
  const width = video?.width ?? 1280
  const height = video?.height ?? 720
  return ['-nostdin', '-v', 'error', '-threads', '2', ...videoSeekArgs(source, startMs),
    '-map', '0:V:0', '-map', '0:a:0?',
    '-vf', `scale='min(${width},iw)':'min(${height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    ...(video ? [...video.encoder, '-fpsmax', '30'] : ['-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p']),
    '-force_key_frames', 'expr:gte(t,n_forced*1)',
    ...AUDIO, ...FRAGMENTED_MP4]
}

export function playbackStream(source: string, startMs: number, signal: AbortSignal, video?: PlaybackVideo): Response {
  if (!ffmpegPath) throw new Error('FFmpeg is unavailable.')
  if (signal.aborted) throw new Error('Playback request cancelled.')
  const child = spawn(ffmpegPath, playbackArgs(source, startMs, video), { stdio: ['ignore', 'pipe', 'ignore'] })
  playing.add(child)
  const stop = () => { child.kill() }
  signal.addEventListener('abort', stop, { once: true })
  child.stdout.once('close', stop)
  child.once('error', error => child.stdout.destroy(error))
  child.once('close', () => {
    playing.delete(child)
    signal.removeEventListener('abort', stop)
  })
  const body = Readable.toWeb(child.stdout, {
    strategy: { highWaterMark: child.stdout.readableHighWaterMark, size: chunk => chunk.byteLength },
  })
  return new Response(body as ReadableStream<Uint8Array>, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' } })
}
