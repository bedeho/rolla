// Makes the videos and timeline pictures of the sample library the Android app has inside it
// (phone/src/demo.ts), from the pictures and texts in demo/. The pictures were drawn for Rolla: the
// instructor and his instructionals are made up. The videos move slowly over them and have no sound.
import { execFile } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const source = join(here, 'demo')
const FPS = 10
/** As in src/shared/timeline-preview.ts. */
const PREVIEW = { stepMs: 5000, side: 5, width: 240 }

const files = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
const changed = file => statSync(file).mtimeMs

/** Writes everything the sample library needs into `target`, unless what is there is newer than what it is made from. */
export async function buildDemo(target, ffmpeg) {
  const { lineMs, instructionals } = JSON.parse(readFileSync(join(source, 'library.json'), 'utf8'))
  const newest = Math.max(...[...files(source), fileURLToPath(import.meta.url)].map(changed))
  if (existsSync(join(target, 'library.json')) && files(target).every(file => changed(file) > newest)) return
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  await Promise.all(instructionals.map(({ id, chapters }) => buildVideo(id, chapters.map(chapter => chapter.lines.length * lineMs / 1000), target, ffmpeg)))
  for (const picture of readdirSync(join(source, 'pictures'))) cpSync(join(source, 'pictures', picture), join(target, picture))
  // Last: without it, nothing here is taken to be finished.
  cpSync(join(source, 'library.json'), join(target, 'library.json'))
}

async function buildVideo(id, seconds, target, ffmpeg) {
  const video = join(target, `${id}.mp4`)
  const pictures = seconds.flatMap((_, index) => ['-i', join(source, 'pictures', `${id}-${index + 1}.jpg`)])
  // Enlarged first: the slow zoom moves by whole pixels, and would shake.
  const scenes = seconds.map((length, index) => `[${index}:v]scale=2560:-2,zoompan=z='1+0.05*on/${length * FPS}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${length * FPS}:s=1280x720:fps=${FPS},setsar=1,format=yuv420p[scene${index}]`)
  const total = seconds.reduce((sum, length) => sum + length, 0)
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...pictures,
    '-f', 'lavfi', '-t', String(total), '-i', 'anullsrc=r=44100:cl=stereo',
    '-filter_complex', `${scenes.join(';')};${seconds.map((_, index) => `[scene${index}]`).join('')}concat=n=${seconds.length}[video]`,
    '-map', '[video]', '-map', `${seconds.length}:a`,
    // The kind of video the player takes from a computer (src/main/playback-stream.ts). Without B-frames, its first picture is at 0.
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'slow', '-crf', '31', '-bf', '0', '-g', String(FPS * 2), '-c:a', 'aac', '-ac', '2', '-b:a', '32k',
    '-t', String(total), '-movflags', '+empty_moov+default_base_moof+frag_keyframe', video])
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', video,
    '-vf', `select='not(mod(n\\,${FPS * PREVIEW.stepMs / 1000}))',scale=${PREVIEW.width}:-2,tile=${PREVIEW.side}x${PREVIEW.side}`,
    '-fps_mode', 'passthrough', '-start_number', '0', '-q:v', '5', join(target, `${id}-sheet-%d.jpg`)])
}
