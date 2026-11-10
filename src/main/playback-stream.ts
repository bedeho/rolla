import { spawn, type ChildProcess } from 'node:child_process'
import { Readable } from 'node:stream'
import ffmpegPath from 'ffmpeg-static'
import { videoSeekArgs } from './media'

const playing = new Set<ChildProcess>()

export function stopPlaybackStreams(): void {
  for (const child of playing) child.kill()
}

export function playbackStream(source: string, startMs: number, signal: AbortSignal): Response {
  if (!ffmpegPath) throw new Error('FFmpeg is unavailable.')
  if (signal.aborted) throw new Error('Playback request cancelled.')
  // Pipe fragmented MP4 straight to Chromium. Limiting the output resolution,
  // thread count and pipe buffer keeps a long DVD or transport stream playable
  // without saving another copy of the source.
  const child = spawn(ffmpegPath, [
    '-nostdin', '-v', 'error', '-threads', '2', ...videoSeekArgs(source, startMs),
    '-map', '0:V:0', '-map', '0:a:0?',
    '-vf', "scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '24',
    '-pix_fmt', 'yuv420p', '-force_key_frames', 'expr:gte(t,n_forced*1)',
    '-c:a', 'aac', '-ac', '2', '-b:a', '96k',
    '-movflags', '+empty_moov+default_base_moof+frag_keyframe', '-f', 'mp4', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'ignore'] })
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
