// The benchmark's standard results format (RESULTS_FORMAT), written to every run's results.json,
// and what is built from it: the Markdown report, the Markdown comparison of two runs, and a
// self-contained HTML page for reviewing one or more runs side by side in a browser (renderHtml). Types only are imported, so this runs under plain Node with type
// stripping.
import type { Check } from './score.ts'

/** Changes when a field is renamed or removed, so readers can refuse results they would misread. */
export const RESULTS_FORMAT = 'rolla-bench/1'

export interface QuestionResult {
  id: string
  kind: string
  question: string
  /** answered: the run finished; failed: it threw; budget: stopped by the budget; skipped: not asked. */
  status: 'answered' | 'failed' | 'budget' | 'skipped'
  error?: string
  text?: string
  checks: Check[]
  score: number | null
  costUsd: number
  requests: number
  inputTokens: number
  cachedTokens: number
  outputTokens: number
  /** The largest single request, which decides how close the run came to long-context rates. */
  maxInputTokens: number
  images: number
  tools: string[]
  /** Wall time from asking to the finished answer. */
  seconds: number
  /** Until the first word of the answer reached the user, which is the wait they notice. */
  firstTextSeconds: number | null
  /** Time spent waiting on the model, summed over requests; the rest of `seconds` is tools and rendering. */
  modelSeconds: number
  /** The slowest single model request. */
  slowestRequestSeconds: number
  diagramRepaired: boolean
}

export interface RunResults {
  format: typeof RESULTS_FORMAT
  startedAt: string
  finishedAt: string
  model: string
  effort: string
  dry: boolean
  budgetUsd: number
  spentUsd: number
  commit: string
  snapshot: { createdAt: string; instructionals: string[]; videos: number; readableVideos: number }
  questions: QuestionResult[]
}

const usd = (value: number) => `$${value.toFixed(value < 0.1 ? 3 : 2)}`
const thousands = (value: number) => `${Math.round(value / 1000)}k`
const pct = (value: number | null) => (value === null ? '—' : `${Math.round(value * 100)}%`)

/** Totals over the given answers. */
function totals(results: QuestionResult[]) {
  const answered = results.filter(result => result.status === 'answered')
  const sum = (pick: (result: QuestionResult) => number) => results.reduce((total, result) => total + pick(result), 0)
  const scored = answered.filter(result => result.score !== null)
  return {
    answered: answered.length,
    cost: sum(result => result.costUsd),
    costPerAnswer: answered.length ? answered.reduce((total, result) => total + result.costUsd, 0) / answered.length : null,
    score: scored.length ? scored.reduce((total, result) => total + (result.score ?? 0), 0) / scored.length : null,
    input: sum(result => result.inputTokens),
    cached: sum(result => result.cachedTokens),
    requests: sum(result => result.requests),
    seconds: answered.length ? answered.reduce((total, result) => total + result.seconds, 0) / answered.length : null,
    firstTextSeconds: median(answered.map(result => result.firstTextSeconds).filter((value): value is number => value !== null)),
    modelShare: answered.length ? answered.reduce((total, result) => total + result.modelSeconds, 0) / Math.max(1e-9, answered.reduce((total, result) => total + result.seconds, 0)) : null,
  }
}

export function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Reads a results.json, refusing another format rather than misreading it. */
export function parseResults(json: string): RunResults {
  const run = JSON.parse(json) as RunResults
  if (run.format !== RESULTS_FORMAT) throw new Error(`Results are in format ${String(run.format)}, not ${RESULTS_FORMAT}.`)
  return run
}

export function renderReport(run: RunResults): string {
  const all = totals(run.questions)
  const lines = [
    `# Rolla benchmark: ${run.model}, ${run.effort} effort${run.dry ? ' (dry run, no model called)' : ''}`,
    '',
    `${run.startedAt.slice(0, 16).replace('T', ' ')} UTC · commit ${run.commit} · library snapshot of ${run.snapshot.createdAt.slice(0, 10)}: ${run.snapshot.instructionals.join(', ')} (${run.snapshot.readableVideos} of ${run.snapshot.videos} parts readable for frames)`,
    '',
    `- **Answered:** ${all.answered} of ${run.questions.length} questions`,
    `- **Score:** ${pct(all.score)} of checks passed, averaged over answered questions`,
    `- **Spent:** ${usd(run.spentUsd)} of a ${usd(run.budgetUsd)} budget · ${all.costPerAnswer === null ? '—' : usd(all.costPerAnswer)} per answer${run.dry ? ' (pretend: the scripted replies priced as if real; nothing was spent)' : ''}`,
    `- **Tokens:** ${thousands(all.input)} input (${all.input ? Math.round((all.cached / all.input) * 100) : 0}% cached) over ${all.requests} requests`,
    `- **Time:** ${all.seconds === null ? '—' : `${Math.round(all.seconds)} s`} per answer on average · first words after ${all.firstTextSeconds === null ? '—' : `${Math.round(all.firstTextSeconds)} s`} (median) · ${all.modelShare === null ? '—' : `${Math.round(all.modelShare * 100)}%`} of the time waiting on the model`,
    '',
    '| Question | Status | Score | Cost | Requests | Input (cached) | Largest request | Images | Time | First words |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...run.questions.map(result => `| ${result.id} | ${result.status} | ${pct(result.score)} | ${usd(result.costUsd)} | ${result.requests} | ${thousands(result.inputTokens)} (${thousands(result.cachedTokens)}) | ${thousands(result.maxInputTokens)} | ${result.images} | ${Math.round(result.seconds)} s | ${result.firstTextSeconds === null ? '—' : `${Math.round(result.firstTextSeconds)} s`} |`),
    '',
    '## Checks',
    '',
  ]
  for (const result of run.questions) {
    lines.push(`### ${result.id} (${result.kind})`, '', `> ${result.question}`, '')
    if (result.error) lines.push(`Error: ${result.error}`, '')
    for (const check of result.checks) lines.push(`- ${check.pass ? 'pass' : 'FAIL'} · ${check.name}: ${check.detail}`)
    if (result.tools.length) lines.push('', `Tools: ${result.tools.join(' → ')}${result.diagramRepaired ? ' (diagram repaired)' : ''}`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Compares two runs on the questions both answered, so different stopping points do not skew it. */
export function renderComparison(before: RunResults, after: RunResults): string {
  const answeredAfter = new Map(after.questions.filter(result => result.status === 'answered').map(result => [result.id, result]))
  const pairs = before.questions.filter(result => result.status === 'answered' && answeredAfter.has(result.id)).map(result => [result, answeredAfter.get(result.id)!] as const)
  const a = totals(pairs.map(([first]) => first)); const b = totals(pairs.map(([, second]) => second))
  const change = (from: number | null, to: number | null) => (from && to !== null ? `${to >= from ? '+' : ''}${Math.round(((to - from) / from) * 100)}%` : '—')
  const label = (run: RunResults) => `${run.model}/${run.effort} @ ${run.commit} (${run.startedAt.slice(0, 16).replace('T', ' ')})`
  return [
    `# Rolla benchmark comparison`,
    '',
    `Before: ${label(before)}  `,
    `After: ${label(after)}`,
    '',
    `Compared on the ${pairs.length} questions both runs answered${pairs.length ? `: ${pairs.map(([first]) => first.id).join(', ')}` : ''}.`,
    '',
    '| | Before | After | Change |',
    '| --- | --- | --- | --- |',
    `| Score | ${pct(a.score)} | ${pct(b.score)} | ${a.score !== null && b.score !== null ? `${Math.round((b.score - a.score) * 100)} points` : '—'} |`,
    `| Cost per answer | ${a.costPerAnswer === null ? '—' : usd(a.costPerAnswer)} | ${b.costPerAnswer === null ? '—' : usd(b.costPerAnswer)} | ${change(a.costPerAnswer, b.costPerAnswer)} |`,
    `| Input tokens | ${thousands(a.input)} | ${thousands(b.input)} | ${change(a.input, b.input)} |`,
    `| Requests | ${a.requests} | ${b.requests} | ${change(a.requests, b.requests)} |`,
    `| Time per answer | ${a.seconds === null ? '—' : `${Math.round(a.seconds)} s`} | ${b.seconds === null ? '—' : `${Math.round(b.seconds)} s`} | ${change(a.seconds, b.seconds)} |`,
    '',
    '| Question | Score before → after | Cost before → after |',
    '| --- | --- | --- |',
    ...pairs.map(([first, second]) => `| ${first.id} | ${pct(first.score)} → ${pct(second.score)} | ${usd(first.costUsd)} → ${usd(second.costUsd)} |`),
    '',
  ].join('\n')
}

// HTML: an overview of cost, latency and score per run, a question-by-run matrix, and every
// answer with its checks. The runs are embedded as JSON (#results), so the page is also a
// machine-readable record of what it shows.

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
const money = (value: number | null) => (value === null ? '—' : usd(value))
const secs = (value: number | null) => (value === null ? '—' : `${value < 10 ? value.toFixed(1) : Math.round(value)} s`)
const label = (run: RunResults) => `${run.model} · ${run.effort}${run.dry ? ' · dry' : ''}`

/** Marks the best value in a row of numbers, lowest or highest. */
function best(values: Array<number | null>, lower: boolean): number | null {
  const present = values.filter((value): value is number => value !== null)
  if (present.length < 2 || Math.min(...present) === Math.max(...present)) return null
  return lower ? Math.min(...present) : Math.max(...present)
}

function overview(runs: RunResults[]): string {
  const all = runs.map(run => totals(run.questions))
  const rows: Array<[string, Array<number | null>, (value: number | null) => string, boolean | null]> = [
    ['Score (checks passed)', all.map(total => total.score), pct, false],
    ['Spent', runs.map(run => run.spentUsd), money, true],
    ['Cost per answer', all.map(total => total.costPerAnswer), money, true],
    ['Time per answer (mean)', all.map(total => total.seconds), secs, true],
    ['First words (median)', all.map(total => total.firstTextSeconds), secs, true],
    ['Share of time on the model', all.map(total => total.modelShare), pct, null],
    ['Model requests', all.map(total => total.requests), value => String(value ?? '—'), true],
    ['Input tokens', all.map(total => total.input), value => (value === null ? '—' : thousands(value)), true],
    ['Cached input', all.map(total => (total.input ? total.cached / total.input : null)), pct, null],
  ]
  const head = runs.map(run => `<th>${escape(label(run))}</th>`).join('')
  const body = rows.map(([name, values, format, lower]) => {
    const top = lower === null ? null : best(values, lower)
    return `<tr><th scope="row">${name}</th>${values.map(value => `<td class="${value !== null && value === top ? 'best' : ''}">${format(value)}</td>`).join('')}</tr>`
  }).join('')
  const answered = `<tr><th scope="row">Answered</th>${runs.map((run, index) => `<td>${all[index].answered} of ${run.questions.length}</td>`).join('')}</tr>`
  const meta = `<tr><th scope="row">Run</th>${runs.map(run => `<td class="meta">${escape(run.startedAt.slice(0, 16).replace('T', ' '))} UTC<br>commit ${escape(run.commit)}<br>budget ${money(run.budgetUsd)}</td>`).join('')}</tr>`
  return `<table class="overview"><thead><tr><th></th>${head}</tr></thead><tbody>${answered}${body}${meta}</tbody></table>`
}

function matrix(runs: RunResults[], ids: string[]): string {
  const head = runs.map(run => `<th>${escape(label(run))}</th>`).join('')
  const rows = ids.map(id => {
    const cells = runs.map(run => {
      const result = run.questions.find(question => question.id === id)
      if (!result) return '<td class="muted">not asked</td>'
      if (result.status !== 'answered') return `<td class="bad">${escape(result.status)}</td>`
      return `<td><span class="score s${Math.round((result.score ?? 0) * 4)}">${pct(result.score)}</span> ${money(result.costUsd)} · ${secs(result.seconds)}</td>`
    }).join('')
    return `<tr><th scope="row"><a href="#q-${escape(id)}">${escape(id)}</a></th>${cells}</tr>`
  }).join('')
  return `<table class="matrix"><thead><tr><th>Question</th>${head}</tr></thead><tbody>${rows}</tbody></table>`
}

function answer(run: RunResults, result: QuestionResult | undefined): string {
  if (!result) return `<div class="card"><h4>${escape(label(run))}</h4><p class="muted">Not asked in this run.</p></div>`
  const checks = result.checks.map(check => `<li class="${check.pass ? 'pass' : 'fail'}"><b>${check.pass ? 'pass' : 'fail'}</b> ${escape(check.name)}: ${escape(check.detail)}</li>`).join('')
  const facts = [
    `score ${pct(result.score)}`, money(result.costUsd), `${secs(result.seconds)} total`, `first words ${secs(result.firstTextSeconds)}`,
    `model ${secs(result.modelSeconds)}`, `${result.requests} requests`, `${thousands(result.inputTokens)} in (${thousands(result.cachedTokens)} cached)`,
    `largest ${thousands(result.maxInputTokens)}`, `${result.outputTokens} out`, `${result.images} images`,
  ].join(' · ')
  return `<div class="card">
    <h4>${escape(label(run))} <span class="status ${result.status === 'answered' ? '' : 'bad'}">${escape(result.status)}</span></h4>
    <p class="facts">${facts}</p>
    ${result.error ? `<p class="bad">${escape(result.error)}</p>` : ''}
    ${checks ? `<ul class="checks">${checks}</ul>` : ''}
    ${result.tools.length ? `<p class="tools">Tools: ${result.tools.map(escape).join(' → ')}${result.diagramRepaired ? ' (diagram repaired)' : ''}</p>` : ''}
    ${result.text ? `<details><summary>Answer</summary><pre>${escape(result.text)}</pre></details>` : ''}
  </div>`
}

export function renderHtml(runs: RunResults[]): string {
  const ids = [...new Set(runs.flatMap(run => run.questions.map(question => question.id)))]
  const questionText = (id: string) => runs.flatMap(run => run.questions).find(question => question.id === id)!
  const snapshot = runs[0]?.snapshot
  const sections = ids.map(id => {
    const first = questionText(id)
    return `<section id="q-${escape(id)}"><h3>${escape(id)} <span class="kind">${escape(first.kind)}</span></h3>
      <blockquote>${escape(first.question)}</blockquote>
      <div class="cards">${runs.map(run => answer(run, run.questions.find(question => question.id === id))).join('')}</div></section>`
  }).join('')
  const data = JSON.stringify(runs).replace(/</g, '\\u003c')
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rolla benchmark: ${escape(runs.map(label).join(' vs '))}</title>
<style>
  :root { color-scheme: light dark; --fg: #1d1d1f; --muted: #6e6e73; --line: #d2d2d7; --bg: #fff; --card: #f5f5f7; --good: #1a7f37; --bad: #c62828; --best: #e6f4ea; }
  @media (prefers-color-scheme: dark) { :root { --fg: #f5f5f7; --muted: #a1a1a6; --line: #3a3a3c; --bg: #1c1c1e; --card: #2c2c2e; --good: #4cc26a; --bad: #ff6b6b; --best: #1f3a27; } }
  body { font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); margin: 0 auto; padding: 24px; max-width: 1400px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 17px; margin: 32px 0 8px; } h3 { font-size: 15px; margin: 28px 0 6px; } h4 { margin: 0 0 6px; font-size: 13px; }
  .sub, .muted, .meta, .facts, .tools, .kind { color: var(--muted); } .kind { font-weight: normal; font-size: 12px; margin-left: 6px; }
  table { border-collapse: collapse; } th, td { padding: 6px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; font-variant-numeric: tabular-nums; }
  thead th { font-weight: 600; border-bottom: 2px solid var(--line); } tbody th { font-weight: 500; white-space: nowrap; }
  td.best { background: var(--best); font-weight: 600; } .bad { color: var(--bad); } .meta { font-size: 12px; }
  .score { display: inline-block; min-width: 38px; font-weight: 600; } .s0, .s1 { color: var(--bad); } .s4 { color: var(--good); }
  blockquote { margin: 0 0 10px; padding: 6px 12px; border-left: 3px solid var(--line); }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 12px; }
  .card { background: var(--card); border-radius: 8px; padding: 12px 14px; min-width: 0; }
  .status { font-weight: normal; font-size: 12px; color: var(--muted); } .facts, .tools { font-size: 12px; margin: 0 0 6px; }
  .checks { margin: 0 0 6px; padding-left: 18px; font-size: 12px; } .checks .pass b { color: var(--good); } .checks .fail b { color: var(--bad); }
  pre { white-space: pre-wrap; word-break: break-word; font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; margin: 6px 0 0; }
  summary { cursor: pointer; font-size: 12px; color: var(--muted); } a { color: inherit; }
</style></head><body>
<h1>Rolla benchmark</h1>
<p class="sub">${escape(runs.map(label).join(' vs '))}${snapshot ? ` · library: ${escape(snapshot.instructionals.join(', '))}` : ''} · ${ids.length} questions · scores are mechanical checks against bench/questions.json, so read the answers too</p>
<h2>Overview</h2>${overview(runs)}
<h2>By question</h2>${matrix(runs, ids)}
<h2>Answers</h2>${sections}
<script type="application/json" id="results">${data}</script>
</body></html>
`
}
