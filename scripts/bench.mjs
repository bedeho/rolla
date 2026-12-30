#!/usr/bin/env node
// Benchmarks the chat analyst's cost, speed and answer quality on a fixed set of questions
// (bench/questions.json) against a frozen copy of your library, through the app's own code.
//
//   npm run bench -- snapshot                 copy the instructionals in bench/library.json, and
//                                             nothing else, from your library to benchmark against
//   npm run bench -- run                      dry run: no model is called and nothing is spent;
//                                             checks the benchmark itself works
//   npm run bench -- run --live               ask the real model, using the key saved in Rolla
//   npm run bench -- compare <run> <run>      compare two runs on the questions both answered
//   npm run bench -- report <run>             write a run's report.md and report.html again
//   npm run bench -- html [run...]            one HTML page comparing runs side by side; with no
//                                             runs, the latest live run of each model and effort
//
// Flow charts, on the instructionals in bench/charts.json, mapped and charted as on the Watch page:
//   npm run bench -- charts snapshot          copy those instructionals from your library
//   npm run bench -- charts import            add the charts already saved in Rolla's chats, or with
//                                             --from FOLDER --note NAME in another copy of Rolla
//   npm run bench -- charts run [--live]      chart each one; takes the options below, and
//                                             --note "what changed", shown on the review page,
//                                             --fresh to ask everything again. Without it, requests
//                                             that are the same as in an earlier round are answered
//                                             from that round and cost nothing
//   npm run bench -- charts page              draw every chart so far into a review page
//
// Chapters, made on this computer without a paid model (options: npm run bench -- chapters):
//   npm run bench -- chapters snapshot        copy transcripts and store chapters from your library
//   npm run bench -- chapters ask [--live]    make them with the paid model as the app does, and score them
//   npm run bench -- chapters run             score every way of making chapters against the store's
//
// Options for run:
//   --budget USD     stop once this much is spent (default 2). The run stops before a request
//                    that the question's previous request shows would go over it. Counts for
//                    each run; with several models, give one for each: 2,0.5
//   --only a,b       ask only these question ids
//   --questions FILE ask the questions in this file (default bench/questions.json)
//   --repeat N       make each model's run N times: a model does not answer the same way twice
//   --parallel       make all the runs at the same time
//   --model ID[,ID]  default: the app's default analysis model. Several models run one after
//                    the other, each with its own budget, then an HTML page compares them.
//   --effort LEVEL   default: the app's default reasoning effort
//   --keychain-name NAME   the app name whose keychain entry protects the saved key (default
//                    Rolla); a key saved before the rename needs bjj-instructional-analyser
//   --key-from FOLDER   use the key saved in another copy of Rolla, given its data folder. One
//                    started from the repo's own Electron needs --keychain-name Electron
//
// The OpenAI key for a live run comes from OPENAI_API_KEY when it is set, with no keychain prompt.
// Without it, the run decrypts the key saved in Rolla, which makes macOS ask for your password.
//
// A live run spends real money: get the user's OK in chat for each one, with the budget.
// Results go to $ROLLA_BENCH_DIR (default ~/Work/Data/rolla/benchmarks), never into the repo:
// runs/<time>-<model>-<effort>/ holds results.json (the standard results format, RESULTS_FORMAT
// in bench/report.ts), report.md and report.html built from it, requests.json (every model request
// with its tokens, cost and latency) and one JSON file per question with the full answer. A run made
// with uncommitted changes to src or bench also keeps them, as changes.patch.
// Comparison pages go to comparisons/.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ROOT, electronBinary } from './lib/common.mjs'

// Chapters need neither Electron nor a key, so they have a script of their own.
// Making them with the paid model needs both.
const ASK_CHAPTERS = process.argv[2] === 'chapters' && process.argv[3] === 'ask'
if (process.argv[2] === 'chapters' && !ASK_CHAPTERS) { await import('./bench-chapters.mjs'); process.exit() }

const CHARTS = process.argv[2] === 'charts'
const argv = process.argv.slice(CHARTS || ASK_CHAPTERS ? 3 : 2)
const DATA_DIR = join(resolve(process.env.ROLLA_BENCH_DIR || join(homedir(), 'Work', 'Data', 'rolla', 'benchmarks')), CHARTS ? 'charts' : ASK_CHAPTERS ? 'chapters' : '')
const LIBRARY = join(ROOT, 'bench', CHARTS ? 'charts.json' : 'library.json')
const command = argv[0]
const option = (name, fallback) => { const index = argv.indexOf(`--${name}`); return index >= 0 ? argv[index + 1] : fallback }
const flag = name => argv.includes(`--${name}`)

function usage(code = 0) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1).filter(line => line.startsWith('//')).map(line => line.slice(3)).join('\n'))
  process.exit(code)
}

/** Builds the Electron side into out/bench, next to node_modules so its packages resolve. */
async function buildHarness() {
  const { build } = await import('esbuild')
  const outfile = join(ROOT, 'out', 'bench', 'harness.cjs')
  // Vite's `import text from './file?raw'`: the file's contents as a string, as the app's build does.
  const raw = {
    name: 'raw',
    setup(builder) {
      builder.onResolve({ filter: /\?raw$/ }, args => ({ path: resolve(args.resolveDir, args.path.slice(0, -'?raw'.length)), namespace: 'raw' }))
      builder.onLoad({ filter: /.*/, namespace: 'raw' }, args => ({ contents: readFileSync(args.path, 'utf8'), loader: 'text' }))
    },
  }
  await build({ entryPoints: [join(ROOT, 'bench', 'harness.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', logLevel: 'warning', plugins: [raw] })
  return outfile
}

/** Bundles the page that draws charts, with the app's own renderer and fonts, into out/bench. */
async function buildDrawPage() {
  const { build } = await import('esbuild')
  const outdir = join(ROOT, 'out', 'bench', 'draw')
  await build({ entryPoints: [join(ROOT, 'bench', 'chart-page', 'draw.ts')], outdir, bundle: true, format: 'iife', target: 'chrome130', logLevel: 'warning', loader: { '.woff': 'dataurl', '.woff2': 'dataurl' } })
  const file = join(outdir, 'draw.html')
  writeFileSync(file, '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="draw.css"><body><script src="draw.js"></script></body>')
  return file
}

/** The app's own first request for each instructional in bench/charts.json, as benchmark questions. */
async function chartQuestions() {
  const { INSTRUCTIONAL_MAP_PROMPT } = await import('../src/shared/instructional-map.ts')
  const { instructionals } = JSON.parse(readFileSync(LIBRARY, 'utf8'))
  const questions = instructionals.map(item => ({ id: item.key, kind: 'chart', instructionalId: item.id, question: INSTRUCTIONAL_MAP_PROMPT, key: item.noChart ? { noDiagram: true } : { diagram: true }, basis: item.why }))
  const file = join(DATA_DIR, 'questions.json')
  writeFileSync(file, JSON.stringify(questions, null, 2))
  return file
}

/**
 * What src and bench hold beyond the last commit, new files included, as a patch. Empty when nothing
 * is changed. It is worked out in an index of its own, so what is staged stays as it is.
 */
function uncommittedChanges() {
  const dir = mkdtempSync(join(tmpdir(), 'rolla-bench-'))
  const git = (...args) => {
    const { status, stdout, stderr } = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_INDEX_FILE: join(dir, 'index') } })
    if (status !== 0) throw new Error(`git ${args[0]} failed: ${stderr}`)
    return stdout
  }
  try {
    git('read-tree', 'HEAD'); git('add', '-A', '--', 'src', 'bench')
    return git('diff', '--cached', '--binary', 'HEAD', '--', 'src', 'bench')
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

async function runElectron(env) {
  const electron = electronBinary()
  if (!electron) { console.error('Electron is not installed. Run `npm ci` first.'); process.exit(1) }
  const harness = await buildHarness()
  const child = spawn(electron, [harness], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, BENCH_DATA_DIR: DATA_DIR, ...env } })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  return new Promise(done => child.on('exit', code => done(code ?? 1)))
}

const RUNS_DIR = join(DATA_DIR, 'runs')
const runPath = dir => (existsSync(resolve(dir)) ? resolve(dir) : join(RUNS_DIR, dir))
const readRun = async dir => (await import('../bench/report.ts')).parseResults(readFileSync(join(runPath(dir), 'results.json'), 'utf8'))

/** Writes one HTML page comparing the given run folders, and returns its path. */
async function writeComparison(dirs) {
  const { renderHtml } = await import('../bench/report.ts')
  const runs = await Promise.all(dirs.map(readRun))
  mkdirSync(join(DATA_DIR, 'comparisons'), { recursive: true })
  const name = `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${runs.map(run => `${run.model}-${run.effort}`).join('-vs-')}.html`
  const file = join(DATA_DIR, 'comparisons', name)
  writeFileSync(file, renderHtml(runs))
  return file
}

if (!command || command === '--help' || command === 'help') usage()

if (ASK_CHAPTERS) {
  const budget = Number(option('budget', '1'))
  if (!Number.isFinite(budget) || budget <= 0) { console.error('--budget must be a positive number of US dollars.'); process.exit(1) }
  const live = flag('live'), runDir = join(RUNS_DIR, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}-ask${live ? '' : '-dry'}`)
  console.log(`${live ? 'LIVE' : 'Dry'} run, budget $${budget.toFixed(2)}${live ? '' : ' (nothing is spent)'}.`)
  const code = await runElectron({ BENCH_MODE: 'chapters', BENCH_RUN_DIR: runDir, BENCH_DRY: live ? '0' : '1', BENCH_BUDGET_USD: String(budget), BENCH_VIDEOS: option('videos', '12'), BENCH_KEY_FROM: option('key-from', '') && resolve(option('key-from', '')), BENCH_KEYCHAIN_NAME: option('keychain-name', 'Rolla') })
  if (code !== 0 || !live) process.exit(code)
  process.exit(spawnSync(process.execPath, [join(ROOT, 'scripts', 'bench-chapters.mjs'), 'score', join(runDir, 'made.json')], { stdio: 'inherit' }).status ?? 1)
}

if (command === 'snapshot') {
  process.exit(await runElectron({ BENCH_MODE: 'snapshot', BENCH_LIBRARY: LIBRARY }))
} else if (command === 'run') {
  if (!existsSync(join(DATA_DIR, 'library-snapshot.sqlite'))) { console.error(`No library snapshot in ${DATA_DIR}. Run \`npm run bench --${CHARTS ? ' charts' : ''} snapshot\` first.`); process.exit(1) }
  const models = await import('../src/shared/models.ts')
  const chosen = option('model', models.DEFAULT_ANALYSIS_MODEL).split(',').filter(Boolean)
  const effort = option('effort', models.DEFAULT_REASONING_EFFORT)
  const live = flag('live')
  const budgets = option('budget', '2').split(',').map(Number)
  if (budgets.some(budget => !Number.isFinite(budget) || budget <= 0)) { console.error('--budget must be a positive number of US dollars.'); process.exit(1) }
  if (budgets.length !== 1 && budgets.length !== chosen.length) { console.error('--budget takes one amount, or one for each model.'); process.exit(1) }
  const repeat = Number(option('repeat', '1'))
  if (!Number.isInteger(repeat) || repeat < 1) { console.error('--repeat must be a whole number above 0.'); process.exit(1) }
  const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() || 'unknown'
  // Taken before the run starts, as the files may be edited while it goes on.
  const changes = uncommittedChanges()
  const dirty = changes ? '+changes' : ''
  // One Electron process runs every model, so the keychain is asked for the saved key once, not
  // once per model. The folders share the time the command started.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const runs = chosen.flatMap((model, index) => Array.from({ length: repeat }, (_, round) => ({
    model, budgetUsd: budgets[index] ?? budgets[0],
    runDir: join(RUNS_DIR, `${stamp}-${model}-${effort}${repeat > 1 ? `-round${round + 1}` : ''}${live ? '' : '-dry'}`),
  })))
  console.log(`${live ? 'LIVE' : 'Dry'} run of ${chosen.join(', ')} at ${effort} effort, at most $${runs.reduce((sum, run) => sum + run.budgetUsd, 0).toFixed(2)} in all${live ? '' : ' (nothing is spent)'}.`)
  const code = await runElectron({
    BENCH_MODE: 'run', BENCH_RUNS: JSON.stringify(runs), BENCH_DRY: live ? '0' : '1', BENCH_PARALLEL: flag('parallel') ? '1' : '0',
    BENCH_EFFORT: effort, BENCH_ONLY: option('only', ''), BENCH_COMMIT: commit + dirty,
    BENCH_QUESTIONS: CHARTS ? await chartQuestions() : resolve(option('questions', join(ROOT, 'bench', 'questions.json'))), BENCH_CHARTS: CHARTS ? '1' : '0', BENCH_FRESH: flag('fresh') ? '1' : '0', BENCH_KEY_FROM: option('key-from', '') && resolve(option('key-from', '')), BENCH_NOTE: option('note', ''), BENCH_KEYCHAIN_NAME: option('keychain-name', 'Rolla'),
  })
  // Kept with the run, so an experiment that was never committed can be brought back.
  if (changes) for (const { runDir } of runs) if (existsSync(runDir)) writeFileSync(join(runDir, 'changes.patch'), changes)
  if (code !== 0) process.exit(code)
  if (runs.length > 1) console.log(`[bench] Comparison: ${await writeComparison(runs.map(run => run.runDir))}`)
} else if (CHARTS && command === 'import') {
  process.exit(await runElectron({ BENCH_MODE: 'import', BENCH_IMPORT_FROM: option('from', '') && resolve(option('from', '')), BENCH_NOTE: option('note', '') }))
} else if (CHARTS && command === 'page') {
  const code = await runElectron({ BENCH_MODE: 'page', BENCH_LIBRARY: LIBRARY, BENCH_DRAW_PAGE: await buildDrawPage() })
  if (code === 0) for (const name of ['index.html', 'review.js', 'review.css']) copyFileSync(join(ROOT, 'bench', 'chart-page', name), join(DATA_DIR, 'review', name))
  process.exit(code)
} else if (command === 'compare') {
  const [before, after] = argv.slice(1, 3)
  if (!before || !after) usage(1)
  const { renderComparison } = await import('../bench/report.ts')
  console.log(renderComparison(await readRun(before), await readRun(after)))
} else if (command === 'report') {
  const dir = runPath(argv[1] ?? readdirSync(RUNS_DIR).sort().at(-1))
  const { renderReport } = await import('../bench/report.ts')
  const { renderHtml } = await import('../bench/report.ts')
  const run = await readRun(dir)
  writeFileSync(join(dir, 'report.md'), renderReport(run))
  writeFileSync(join(dir, 'report.html'), renderHtml([run]))
  console.log(join(dir, 'report.html'))
} else if (command === 'html') {
  let dirs = argv.slice(1)
  if (!dirs.length) {
    // The latest live run of each model and effort.
    const latest = new Map()
    for (const name of readdirSync(RUNS_DIR).sort()) {
      if (name.endsWith('-dry') || !existsSync(join(RUNS_DIR, name, 'results.json'))) continue
      latest.set(name.slice(20), name)
    }
    dirs = [...latest.values()]
  }
  if (!dirs.length) { console.error('No live runs yet.'); process.exit(1) }
  console.log(await writeComparison(dirs))
} else usage(1)
