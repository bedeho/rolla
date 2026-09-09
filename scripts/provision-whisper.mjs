import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'whisper')
const source = join(root, 'source')
const model = join(root, 'models', 'ggml-small.bin')
const binary = join(source, 'main')
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

mkdirSync(join(root, 'models'), { recursive: true })
if (!existsSync(source)) run('git', ['clone', '--depth', '1', '--branch', 'v1.5.5', 'https://github.com/ggerganov/whisper.cpp.git', source])
else { run('git', ['-C', source, 'fetch', '--depth', '1', 'origin', 'tag', 'v1.5.5']); run('git', ['-C', source, 'checkout', '-f', 'v1.5.5']) }
if (!existsSync(binary)) run('make', ['-C', source, '-j2'])
if (!existsSync(model)) {
  const temporary = `${model}.download`
  run('curl', ['--fail', '--location', '--retry', '3', '--output', temporary, 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin'])
  renameSync(temporary, model)
}
console.log(`Whisper ready: ${binary}`)
