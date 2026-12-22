// Makes the sample library's videos and covers (src/sample.ts) with ffmpeg: slow colours with Rolla's
// mark and a soft tone. The lesson itself is in the subtitles. Written to www/sample/, never committed.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const COLOURS = [['0x111512', '0x4f7d12', '0x1f291d', '0x93a37f'], ['0x111512', '0x2c4a5a', '0x161c15', '0x71816d'], ['0x111512', '0x5a4a22', '0x1f291d', '0x93a37f']]

export function makeSampleMedia({ content, mark, out, ffmpeg }) {
  mkdirSync(out, { recursive: true })
  const run = args => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] })
  const picture = (index, size, seconds) => {
    const [c0, c1, c2, c3] = COLOURS[index % COLOURS.length]
    return ['-f', 'lavfi', '-i', `gradients=size=${size}:rate=25:duration=${seconds}:c0=${c0}:c1=${c1}:c2=${c2}:c3=${c3}:nb_colors=4:speed=0.02:seed=${index + 3}`]
  }
  let index = 0
  for (const instructional of content.instructionals) {
    const cover = join(out, `${instructional.id}.jpg`)
    if (!existsSync(cover)) run([...picture(index, '600x800', 1), '-i', mark, '-filter_complex', '[1:v]scale=300:300[m];[0:v][m]overlay=(W-w)/2:(H-h)/2', '-frames:v', '1', '-q:v', '4', cover])
    for (const video of instructional.videos) {
      // Named .bin: Capacitor answers for an .mp4 on the iPhone without a status, as only <video> would ask for it.
      const file = join(out, `${video.id}.bin`)
      const seconds = video.lines.length * content.secondsPerLine
      if (!existsSync(file)) {
        run([...picture(index, '640x360', seconds), '-i', mark, '-f', 'lavfi', '-i', `sine=frequency=${196 + index * 25}:duration=${seconds}`,
          '-filter_complex', "[1:v]scale=120:120[m];[0:v][m]overlay=x='(W-w)/2+120*sin(t/3)':y='(H-h)/2-20+20*cos(t/2)',format=yuv420p[v];[2:a]volume=0.05,tremolo=f=0.2:d=0.7[a]",
          '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryfast', '-crf', '26', '-force_key_frames', 'expr:gte(t,n_forced*1)', '-sc_threshold', '0',
          '-c:a', 'aac', '-ac', '2', '-b:a', '64k', '-t', String(seconds), '-movflags', '+empty_moov+default_base_moof+frag_keyframe', '-f', 'mp4', file])
      }
      index++
    }
  }
}
export const readContent = path => JSON.parse(readFileSync(path, 'utf8'))
