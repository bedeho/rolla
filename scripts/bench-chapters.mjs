#!/usr/bin/env node
// Benchmarks ways of making chapters on the user's own computer, against chapters people wrote.
//
//   npm run bench -- chapters snapshot        copy the transcripts and store chapters of every long
//                                             video in your library that has both, and split them:
//                                             practice videos to tune on, test videos to score.
//                                             No instructor is in both.
//   npm run bench -- chapters run [options]   score the ways that need no model, and with --models
//                                             the ones that do. Everything runs on this computer.
//
//   npm run bench -- chapters ask [--live]    make chapters for --videos N (default 12) test videos
//                                             with the paid model, through the app's own code, and
//                                             score them. Spends money with --live, up to --budget
//                                             USD (default 1); replies are kept, so the same request
//                                             is never paid for twice
//   npm run bench -- chapters score FILE      score the made.json of such a run again
//
// Options for run:
//   --models a.gguf,b.gguf   local model files to test, one after the other
//   --server FILE    the llama-server to run them with (default: the one inside Ollama.app)
//   --practice       score the practice videos instead, to try out a prompt or a setting without
//                    looking at the test videos
//   --parts alone,second,titles   which jobs to give the models (default all): finding starts
//                    alone, giving a second opinion on the splitter's, naming chapters
//   --cpu            leave out the graphics chip and use four processor cores, for a guess at an
//                    ordinary computer's speed
//   --speed          also time each model alone on three test videos, with nothing kept from before
//
// Results go to $ROLLA_BENCH_DIR/chapters (default ~/Work/Data/rolla/benchmarks/chapters), never
// into the repo: runs/<time>/ holds results.json, report.md and titles.json (every title beside the
// real one). They quote store chapters and transcripts, so keep them private. A model's replies are
// kept in replies/, so a rerun asks only what changed.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { execFileSync } from 'node:child_process'
import { homedir, cpus, totalmem } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MOST_PER_INSTRUCTOR, candidates, cleanTitle, formatClock, judgeRequest, pickStarts, realStarts, sampleOf, scoreStarts, scoreTitle, titleRequest, total, trainSplitter, windowRequests, wordTitle } from '../bench/chapters.ts'

const argv = process.argv.slice(process.argv[2] === 'chapters' ? 3 : 2)
const option = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback }
const DIR = join(resolve(process.env.ROLLA_BENCH_DIR || join(homedir(), 'Work', 'Data', 'rolla', 'benchmarks')), 'chapters')
const CORPUS = join(DIR, 'corpus.json')
const NEAR = 15_000, WIDE = 30_000
const AT_ONCE = 8
const percent = value => `${Math.round(value * 100)}%`

/** Who teaches the courses whose names the app's labels cannot read. */
const TAUGHT_BY = [[/^Master The Move/i, ['john-danaher']], [/^Movement Art Passing/i, ['nick-salles', 'danny-maira']]]

function snapshot() {
  const db = new DatabaseSync(join(homedir(), 'Library', 'Application Support', 'Rolla', 'library.sqlite'), { readOnly: true })
  const rows = db.prepare(`SELECT v.id, v.instructional_id AS instructionalId, i.title AS instructional, v.title, v.duration_ms AS durationMs
    FROM videos v JOIN instructionals i ON i.id = v.instructional_id
    WHERE v.duration_ms >= 1200000 AND (SELECT count(*) FROM video_chapters c WHERE c.video_id = v.id) >= 4
      AND (SELECT count(*) FROM transcript_segments s WHERE s.video_id = v.id) >= 60 ORDER BY v.id`).all()
  // The app's built-in instructors are not in its labels table, only the ids given to instructionals are.
  const people = db.prepare("SELECT instructional_id AS id, label_id AS name FROM instructional_labels WHERE label_id LIKE 'instructor:%' AND status <> 'rejected' ORDER BY label_id").all().map(row => ({ id: row.id, name: row.name.slice('instructor:'.length) }))
  for (const row of rows) for (const [title, names] of TAUGHT_BY) if (title.test(row.instructional)) for (const name of names) if (!people.some(person => person.id === row.instructionalId && person.name === name)) people.push({ id: row.instructionalId, name })
  // Instructionals that share any instructor belong together, whoever else teaches on them.
  const group = new Map(rows.map(row => [row.instructionalId, row.instructionalId]))
  const root = id => group.get(id) === id ? id : root(group.get(id))
  const first = new Map()
  for (const { id, name } of people) if (group.has(id)) { if (first.has(name)) group.set(root(id), root(first.get(name))); else first.set(name, id) }
  const order = [...new Set(rows.map(row => root(row.instructionalId)))].sort((a, b) => createHash('sha1').update(a).digest('hex').localeCompare(createHash('sha1').update(b).digest('hex')))
  const size = id => new Set(rows.filter(row => root(row.instructionalId) === id).map(row => row.instructionalId)).size
  const wanted = Math.round(new Set(rows.map(row => row.instructionalId)).size * 0.45)
  const test = new Set(); let count = 0
  for (const id of order) if (count + size(id) <= wanted) { test.add(id); count += size(id) }
  const nameOf = id => people.filter(person => person.id === id).map(person => person.name).join(', ') || ''
  const lines = db.prepare('SELECT start_ms AS startMs, end_ms AS endMs, text FROM transcript_segments WHERE video_id = ? ORDER BY start_ms')
  const chapters = db.prepare('SELECT title, start_ms AS startMs FROM video_chapters WHERE video_id = ? ORDER BY start_ms, ordinal')
  const videos = rows.map(row => ({ id: row.id, instructional: row.instructional, instructor: nameOf(row.instructionalId), group: root(row.instructionalId), title: row.title, durationMs: row.durationMs, split: test.has(root(row.instructionalId)) ? 'test' : 'practice', lines: lines.all(row.id), chapters: chapters.all(row.id) }))
  mkdirSync(DIR, { recursive: true })
  writeFileSync(CORPUS, JSON.stringify({ createdAt: new Date().toISOString(), videos }))
  for (const split of ['practice', 'test']) { const own = videos.filter(video => video.split === split); console.log(`${split}: ${own.length} videos, ${new Set(own.map(video => video.instructional)).size} instructionals, ${new Set(own.map(video => video.group)).size} separate instructors or teams, ${own.reduce((sum, video) => sum + realStarts(video).length, 0)} chapter starts`) }
  const unnamed = [...new Set(videos.filter(video => !video.instructor).map(video => `${video.instructional} (${video.split})`))]
  if (unnamed.length) console.log(`No instructor label, so check by eye that none teaches in the other half too:\n  ${unnamed.join('\n  ')}`)
}

// ---------------------------------------------------------------- the local model

const freePort = () => new Promise(done => { const server = createServer(); server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)) }) })

async function startModel(file) {
  const binary = option('server', '/Applications/Ollama.app/Contents/Resources/llama-server')
  const port = await freePort()
  const child = spawn(binary, ['-m', file, '--host', '127.0.0.1', '--port', String(port), ...(argv.includes('--cpu') ? ['--device', 'none', '-t', '4'] : ['-ngl', '99']), '-np', String(AT_ONCE), '-c', String(AT_ONCE * 6144), '-b', '4096', '-ub', '2048', '--jinja', '--no-webui'], { stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''; child.stderr.on('data', data => { log = (log + data).slice(-4000) })
  const stop = () => new Promise(done => { if (child.exitCode !== null) return done(); child.once('exit', done); child.kill() })
  process.once('exit', () => child.kill())
  const url = `http://127.0.0.1:${port}`
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i > 600) { await stop(); throw new Error(`The model did not start:\n${log}`) }
    if (await fetch(`${url}/health`).then(reply => reply.ok, () => false)) break
    await new Promise(done => setTimeout(done, 100))
  }
  // Replies are kept under everything that shapes them: the model file and the whole request.
  const name = basename(file, '.gguf'), kept = join(DIR, 'replies', `${name}-${statSync(file).size}.jsonl`)
  mkdirSync(join(DIR, 'replies'), { recursive: true })
  const replies = new Map(existsSync(kept) ? readFileSync(kept, 'utf8').split('\n').filter(Boolean).map(line => { const row = JSON.parse(line); return [row.key, row.reply] }) : [])
  const usage = { requests: 0, inputTokens: 0, outputTokens: 0 }
  const ask = async (request, fresh = false) => {
    const body = {
      messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.user }], temperature: 0, max_tokens: request.maxTokens, cache_prompt: true,
      chat_template_kwargs: { enable_thinking: false },
      ...(request.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: request.schema } } } : {}),
      ...(request.yesNo ? { logprobs: true, top_logprobs: 20 } : {}),
    }
    const key = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 24)
    if (!fresh && replies.has(key)) return replies.get(key)
    const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!response.ok) throw new Error(`The model refused a request: ${(await response.text()).slice(0, 300)}`)
    const json = await response.json(), choice = json.choices[0]
    usage.requests++; usage.inputTokens += json.usage.prompt_tokens; usage.outputTokens += json.usage.completion_tokens
    let reply = choice.message.content ?? ''
    if (request.yesNo) {
      const odds = { yes: 1e-6, no: 1e-6 }
      for (const token of choice.logprobs?.content?.[0]?.top_logprobs ?? []) { const word = token.token.trim().toLowerCase(); if (word in odds) odds[word] += Math.exp(token.logprob) }
      reply = Math.log(odds.yes / odds.no)
    }
    if (!fresh) { replies.set(key, reply); appendFileSync(kept, `${JSON.stringify({ key, reply })}\n`) }
    return reply
  }
  const memory = () => { try { return Number(execFileSync('/bin/ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' })) * 1024 } catch { return null } }
  return { name, bytes: statSync(file).size, ask, usage, stop, memory }
}
/** Runs `work` on every item, a few at a time, keeping the order of the results. */
async function each(items, work, atOnce = AT_ONCE) {
  const results = new Array(items.length); let next = 0
  await Promise.all(Array.from({ length: atOnce }, async () => { while (next < items.length) { const i = next++; results[i] = await work(items[i], i) } }))
  return results
}

// ---------------------------------------------------------------- a run

const sha1 = text => createHash('sha1').update(text).digest('hex')
const starts = items => items.map(item => item.startMs)
/** How far F1 would likely move with other videos: the middle 90% of scores on videos drawn again at random. */
function range(videos, chosen) {
  const each = videos.map((video, i) => scoreStarts(chosen[i], realStarts(video), NEAR)); let seed = 11
  const draw = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return each[Math.floor(seed / 4294967296 * each.length)] }
  const scores = Array.from({ length: 1000 }, () => total(each.map(draw)).f1).sort((a, b) => a - b)
  return [scores[50], scores[949]]
}
const summary = (videos, chosen) => { const at = within => total(videos.map((video, i) => scoreStarts(chosen[i], realStarts(video), within))); return { near: at(NEAR), range: range(videos, chosen), wide: at(WIDE), perVideo: chosen.reduce((sum, list) => sum + list.length, 0) / videos.length } }
/** The setting that scores best on the practice videos. */
const f1Of = (videos, chosen) => total(videos.map((video, i) => scoreStarts(chosen[i], realStarts(video), NEAR))).f1
const tune = (values, score) => values.map(value => ({ value, score: score(value) })).reduce((a, b) => b.score > a.score ? b : a)
const FLOORS = Array.from({ length: 81 }, (_, i) => -4 + i * 0.1)

/** Practice scores come from splitters that did not see that instructor, as test scores do. */
function heldOutCandidates(practice) {
  const groups = [...new Set(practice.map(video => video.group))], heldOut = new Map()
  for (let fold = 0; fold < 5; fold++) { const out = new Set(groups.filter((_, i) => i % 5 === fold)); const splitter = trainSplitter(practice.filter(video => !out.has(video.group))); for (const video of practice.filter(item => out.has(item.group))) heldOut.set(video.id, candidates(video, splitter)) }
  return heldOut
}

async function run() {
  if (!existsSync(CORPUS)) throw new Error('Run `npm run bench -- chapters snapshot` first.')
  const { videos } = JSON.parse(readFileSync(CORPUS, 'utf8'))
  const practice = videos.filter(video => video.split === 'practice'), trying = argv.includes('--practice')
  const test = trying ? practice : videos.filter(video => video.split === 'test'), kind = trying ? 'Practice' : 'Test'
  const testOne = sampleOf(test, sha1)
  const results = { at: new Date().toISOString(), split: trying ? 'practice' : 'test', computer: `${cpus()[0].model}, ${Math.round(totalmem() / 2 ** 30)} GB`, practice: practice.length, test: test.length, sample: testOne.length, starts: [], titles: [], speed: [] }
  const add = (way, scored, chosen) => { const row = { way, videos: scored.length, ...summary(scored, chosen) }; results.starts.push(row); console.log(`${way.padEnd(44)} F1 ${percent(row.near.f1)} (${row.range.map(percent).join('–')})  found ${percent(row.near.recall)}  right ${percent(row.near.precision)}  | within 30 s: F1 ${percent(row.wide.f1)}  (${row.perVideo.toFixed(1)} per video)`) }

  const heldOut = heldOutCandidates(practice)
  const splitter = trainSplitter(practice)
  const scored = trying ? heldOut : new Map(test.map(video => [video.id, candidates(video, splitter)]))
  const averageMs = practice.reduce((sum, video) => sum + video.durationMs, 0) / practice.reduce((sum, video) => sum + realStarts(video).length + 1, 0)
  const even = video => Array.from({ length: Math.max(1, Math.round(video.durationMs / averageMs) - 1) }, (_, i) => (i + 1) * averageMs)
  const floor = tune(FLOORS, value => f1Of(practice, practice.map(video => starts(pickStarts(heldOut.get(video.id), value)))))
  console.log(`Practice: the trained splitter scores F1 ${percent(floor.score)} on instructors it had not seen\n\n${kind} videos, all ${test.length}:`)
  add('Evenly spaced', test, test.map(even))
  add('Trained splitter, no model', test, test.map(video => starts(pickStarts(scored.get(video.id), floor.value))))
  console.log(`\n${kind} videos, a sample of ${testOne.length}, at most ${MOST_PER_INSTRUCTOR} per instructor:`)
  add('Trained splitter, no model (sample)', testOne, testOne.map(video => starts(pickStarts(scored.get(video.id), floor.value))))

  const spans = testOne.flatMap(video => { const marks = video.chapters.filter((chapter, i, list) => (list[i + 1]?.startMs ?? video.durationMs) - chapter.startMs >= MIN_TITLE_MS); return marks.map(chapter => ({ video, chapter, endMs: video.chapters.find(other => other.startMs > chapter.startMs)?.startMs ?? video.durationMs })) })
  const spoken = span => span.video.lines.filter(line => line.startMs >= span.chapter.startMs - 1000 && line.startMs < span.endMs).map(line => line.text).join(' ')
  const titles = spans.map(span => ({ instructional: span.video.instructional, video: span.video.title, startMs: span.chapter.startMs, real: span.chapter.title, opening: spoken(span).slice(0, 500), made: {} }))
  const addTitles = (way, made) => { const list = made.map((title, i) => scoreTitle(title, spans[i].chapter.title, spoken(spans[i]))); const mean = key => list.reduce((sum, item) => sum + item[key], 0) / list.length; made.forEach((title, i) => { titles[i].made[way] = title }); const row = { way, titles: made.length, overlap: mean('overlap'), grounded: mean('grounded'), sharesNothing: list.filter(item => !item.overlap).length / list.length }; results.titles.push(row); console.log(`${way.padEnd(44)} words shared with the real title ${percent(row.overlap)}, nothing shared ${percent(row.sharesNothing)}, really said ${percent(row.grounded)}`) }
  console.log(`\nTitles for the ${spans.length} real chapters of the same videos:`)
  addTitles('Commonest words, no model', spans.map(span => wordTitle(span.video, span.chapter.startMs, span.endMs)))
  { const list = spans.map(span => scoreTitle(span.chapter.title, span.chapter.title, spoken(span))); console.log(`${'(the real titles themselves)'.padEnd(44)} really said ${percent(list.reduce((sum, item) => sum + item.grounded, 0) / list.length)}`) }

  const practiceOne = sampleOf(practice, sha1), parts = option('parts', 'alone,second,titles').split(',')
  for (const file of (option('models', '') || '').split(',').filter(Boolean)) {
    const model = await startModel(resolve(file))
    try {
      console.log(`\n${model.name}`)
      if (parts.includes('alone')) {
      const alone = await each(testOne.flatMap((video, i) => windowRequests(video).map(request => ({ request, i }))), async ({ request, i }) => { try { return JSON.parse(await model.ask(request)).chapters.map(chapter => ({ i, startMs: request.starts[chapter.line - 1] })) } catch (error) { if (error instanceof SyntaxError) return []; throw error } })
      add(`${model.name} alone`, testOne, testOne.map((_, i) => alone.flat().filter(item => item.i === i && item.startMs > 20_000).map(item => item.startMs)))
      }
      if (parts.includes('second')) {
      // The model as a second opinion on the splitter's best candidates; how much its word counts is set on practice videos.
      const shortlist = (video, items) => pickStarts(items, -Infinity, Math.ceil(video.durationMs / 150_000), 30_000)
      const judged = async (list, items) => { const jobs = list.flatMap((video, i) => shortlist(video, items.get(video.id)).map(item => ({ video, i, item }))); const words = await each(jobs, job => model.ask(judgeRequest(job.video, job.item.startMs))); return list.map((_, i) => jobs.flatMap((job, k) => job.i === i ? [{ ...job.item, word: words[k] }] : [])) }
      const blend = (items, weight) => items.map(item => ({ startMs: item.startMs, score: item.score + weight * item.word }))
      const practiced = await judged(practiceOne, heldOut)
      const best = [0, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5].map(weight => ({ weight, ...tune(FLOORS, value => f1Of(practiceOne, practiced.map(items => starts(pickStarts(blend(items, weight), value))))) })).reduce((a, b) => b.score > a.score ? b : a)
      const second = await judged(testOne, scored)
      add(`Splitter + ${model.name} (its word × ${best.weight})`, testOne, second.map(items => starts(pickStarts(blend(items, best.weight), best.value))))
      }
      if (parts.includes('titles')) addTitles(model.name, (await each(spans, span => model.ask(titleRequest(span.video, span.chapter.startMs, span.endMs)))).map(cleanTitle))
      if (argv.includes('--speed')) for (const video of [...testOne].sort((a, b) => a.durationMs - b.durationMs).filter((_, i, list) => [0.25, 0.5, 0.75].some(at => i === Math.floor(list.length * at)))) {
        const from = performance.now(), chosen = [0, ...starts(pickStarts(candidates({ ...video, lines: [...video.lines] }, splitter), floor.value))] // copied lines, so nothing worked out before is reused
        const splitMs = performance.now() - from
        await each(chosen, (startMs, i) => model.ask(titleRequest(video, startMs, chosen[i + 1] ?? video.durationMs), true), 1)
        results.speed.push({ model: argv.includes('--cpu') ? `${model.name}, 4 processor cores` : model.name, minutes: video.durationMs / 60_000, titles: chosen.length, splitMs, titleMs: performance.now() - from - splitMs, memoryBytes: model.memory() })
        const last = results.speed.at(-1); console.log(`Speed: ${last.minutes.toFixed(0)}-minute video, ${last.titles} titles in ${(last.titleMs / 1000).toFixed(1)} s, splitting ${splitMs.toFixed(0)} ms, ${(last.titleMs / last.titles / 1000).toFixed(2)} s a title, memory ${(last.memoryBytes / 1e9).toFixed(1)} GB`)
      }
    } finally { await model.stop() }
  }
  const out = join(DIR, 'runs', `${results.at.slice(0, 19).replace(/[:T]/g, '-')}-${process.pid}`); mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1)); writeFileSync(join(out, 'titles.json'), JSON.stringify(titles, null, 1)); writeFileSync(join(out, 'report.md'), report(results))
  console.log(`\nSaved to ${out}`)
}
/** A chapter shorter than this has too little speech to be named from. */
const MIN_TITLE_MS = 30_000

function report(results) {
  const start = row => `| ${row.way} | ${row.videos} | ${percent(row.near.recall)} | ${percent(row.near.precision)} | ${percent(row.near.f1)} (${row.range.map(percent).join('–')}) | ${percent(row.wide.f1)} | ${row.perVideo.toFixed(1)} |`
  return `# Chapters made on this computer\n\n${results.at.slice(0, 10)}, ${results.computer}. Tuned on ${results.practice} practice videos, scored on ${results.split === 'test' ? 'test videos by instructors not among them' : 'the same practice videos: a trial, not a result'}.\n\n## Finding where chapters start\n\nA start is found when a proposed one is within 15 seconds of it. F1 combines the two columns before it; in brackets, where it would likely fall with other videos.\n\n| Way | Videos | Real starts found | Proposed starts that are right | F1 | F1 within 30 s | Per video |\n|---|---|---|---|---|---|---|\n${results.starts.map(start).join('\n')}\n\n## Naming chapters\n\nEach way names the real chapters. The scores count words only: read titles.json to judge them.\n\n| Way | Titles | Words shared with the real title | Share nothing | Words really said |\n|---|---|---|---|---|\n${results.titles.map(row => `| ${row.way} | ${row.titles} | ${percent(row.overlap)} | ${percent(row.sharesNothing)} | ${percent(row.grounded)} |`).join('\n')}\n${results.speed.length ? `\n## Speed, one request at a time\n\n| Model | Video | Splitting | Titles | Naming them | Each | Memory |\n|---|---|---|---|---|---|---|\n${results.speed.map(row => `| ${row.model} | ${row.minutes.toFixed(0)} min | ${row.splitMs.toFixed(0)} ms | ${row.titles} | ${(row.titleMs / 1000).toFixed(1)} s | ${(row.titleMs / row.titles / 1000).toFixed(2)} s | ${(row.memoryBytes / 1e9).toFixed(1)} GB |`).join('\n')}\n` : ''}`
}

/** Scores the chapters the app's own maker wrote (bench.mjs chapters ask), beside the free ways on the same videos. */
function scoreMade(file) {
  const { videos } = JSON.parse(readFileSync(CORPUS, 'utf8')), made = JSON.parse(readFileSync(file, 'utf8'))
  const practice = videos.filter(video => video.split === 'practice'), splitter = trainSplitter(practice)
  const done = made.videos.filter(item => item.chapters), scored = done.map(item => videos.find(video => video.id === item.id))
  const heldOut = heldOutCandidates(practice)
  const heldFloor = tune(FLOORS, value => f1Of(practice, practice.map(video => starts(pickStarts(heldOut.get(video.id), value))))).value
  const averageMs = practice.reduce((sum, video) => sum + video.durationMs, 0) / practice.reduce((sum, video) => sum + realStarts(video).length + 1, 0)
  const ways = [
    ['Evenly spaced', scored.map(video => Array.from({ length: Math.max(1, Math.round(video.durationMs / averageMs) - 1) }, (_, i) => (i + 1) * averageMs))],
    ['Trained splitter, no model', scored.map(video => starts(pickStarts(candidates(video, splitter), heldFloor)))],
    [`${made.model}, as in the app`, done.map(item => starts(item.chapters).filter(start => start > 20_000))],
  ]
  const lines = [`# Chapters made by ${made.model}`, '', `${done.length} of ${made.videos.length} videos, ${made.requests.length} requests, $${made.spentUsd.toFixed(3)} (estimated $${made.estimatedUsd.toFixed(3)}).`, '']
  for (const [way, chosen] of ways) { const row = summary(scored, chosen); lines.push(`- ${way}: found ${percent(row.near.recall)}, right ${percent(row.near.precision)}, F1 ${percent(row.near.f1)} (${row.range.map(percent).join('–')}); within 30 s F1 ${percent(row.wide.f1)}; ${row.perVideo.toFixed(1)} per video`) }
  for (const [i, item] of done.entries()) {
    const video = scored[i], own = scoreStarts(starts(item.chapters).filter(start => start > 20_000), realStarts(video), WIDE)
    lines.push('', `## ${video.instructional}: ${video.title}`, '', `${Math.round(video.durationMs / 60_000)} minutes, ${(item.ms / 1000).toFixed(0)} s to make. ${own.found} of ${own.real} real starts found, ${own.proposed} proposed.`, '')
    const rows = [...video.chapters.map(chapter => ({ ...chapter, who: 'real' })), ...item.chapters.map(chapter => ({ ...chapter, who: 'AI  ' }))].sort((a, b) => a.startMs - b.startMs || a.who.localeCompare(b.who))
    for (const row of rows) lines.push(`    ${formatClock(row.startMs).padStart(7)}  ${row.who}  ${row.title}`)
  }
  const out = file.replace(/made\.json$/, 'report.md'); writeFileSync(out, `${lines.join('\n')}\n`)
  console.log(`${lines.slice(0, 7).join('\n')}\n\n${out}`)
}

const command = argv[0]
if (command === 'snapshot') snapshot()
else if (command === 'score') scoreMade(resolve(argv[1]))
else if (command === 'run') await run()
else { console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).filter(line => line.startsWith('//')).map(line => line.slice(3)).join('\n')); process.exitCode = command ? 1 : 0 }
