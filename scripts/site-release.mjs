#!/usr/bin/env node
// Points the website's downloads at the latest release, in the page itself (pages.yml, each time it
// publishes the site). The page's script asks GitHub for the latest release too, but GitHub doesn't
// always answer: visitors then get what is written here, which used to be a version nobody had updated since.
//
//   node scripts/site-release.mjs                      writes the latest release into site/index.html
//   node scripts/site-release.mjs --version v1.2.3     waits a few minutes for GitHub to call that the latest
//   node scripts/site-release.mjs --check [address]    checks the published website instead, and that every
//                                                      download works; --wait gives a new version time to appear
//
// It changes a file git tracks: put it back after trying it here (git checkout site/index.html).
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { fail, info, ok } from './lib/common.mjs'
import { publishTarget } from './previous-release.mjs'

const PAGE = new URL('../site/index.html', import.meta.url)
const megabytes = bytes => `${Math.round(bytes / 1024 / 1024)} MB`
const versionOf = release => release.tag_name.replace(/^v/, '')

/** Each download button in the page: the file endings it accepts (the preferred first) and its HTML. */
const downloads = html => [...html.matchAll(/<a class="platform" data-asset="([^"]+)"[\s\S]*?<\/a>/g)].map(([block, endings]) => ({ block, endings: endings.split(' ') }))
const fileFor = (release, endings) => endings.map(ending => release.assets.find(asset => asset.name.endsWith(`-${ending}`))).find(Boolean)

/** The page with every download, size and version from `release`, as GitHub's API describes it. */
export function withRelease(html, release) {
  const buttons = downloads(html)
  if (!buttons.length) throw new Error('The page has no download buttons to point at a release.')
  let page = html.replace(/(<[^>]* data-version>)[^<]*/g, `$1Version ${versionOf(release)}`)
  for (const { block, endings } of buttons) {
    const file = fileFor(release, endings)
    if (!file) throw new Error(`${release.tag_name} has no file ending in ${endings.join(' or ')}.`)
    page = page.replace(block, block.replace(/ href="[^"]*"/, ` href="${file.browser_download_url}"`).replace(/(<[^>]* data-size>)[^<]*/, `$1${megabytes(file.size)}`))
  }
  return page
}

/** What the page tells visitors that isn't true of `release`, as sentences. */
export function pageProblems(html, release) {
  const problems = []
  const shown = /<[^>]* data-version>Version ([^<]*)/.exec(html)?.[1]
  if (shown !== versionOf(release)) problems.push(`The page says it offers ${shown ?? 'no version'}, not ${versionOf(release)}.`)
  const buttons = downloads(html)
  if (!buttons.length) problems.push('The page has no download buttons.')
  for (const { block, endings } of buttons) {
    const href = / href="([^"]*)"/.exec(block)?.[1], file = fileFor(release, endings)
    if (!file) problems.push(`${release.tag_name} has no file ending in ${endings.join(' or ')}.`)
    else if (href !== file.browser_download_url) problems.push(`The ${endings[0]} button leads to ${href?.split('/').pop()}, not ${file.name}, when GitHub doesn't answer.`)
  }
  return problems
}

/** The files the page's buttons lead to when its script runs: through Rolla's server, which counts them. */
async function downloadProblems(site, html, release) {
  const script = await (await fetch(new URL('main.js', site))).text()
  const server = /const DOWNLOADS = "([^"]+)"/.exec(script)?.[1]
  if (!server) return ["The website's main.js no longer says where downloads go."]
  const checks = downloads(html).map(async ({ endings }) => {
    const file = fileFor(release, endings)
    if (!file) return null
    // Not counted as a download: only a browser following a link is (server/src/counts.ts).
    const response = await fetch(server + file.name, { headers: { Range: 'bytes=0-0', 'User-Agent': 'RollaSiteCheckBot' } })
    await response.body?.cancel()
    const size = Number(response.headers.get('content-range')?.split('/')[1])
    if (!response.ok) return `Downloading ${file.name} fails with ${response.status}.`
    return size === file.size ? null : `Downloading ${file.name} gives a file of ${size} bytes, not ${file.size}.`
  })
  return (await Promise.all(checks)).filter(Boolean)
}

async function latestRelease() {
  const { owner, repo } = publishTarget()
  const token = process.env.GH_TOKEN
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } })
  if (!response.ok) throw new Error(`GitHub did not say which release is the latest (${response.status}).`)
  return response.json()
}
const minute = () => new Promise(resolve => setTimeout(resolve, 60_000))

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const argv = process.argv.slice(2)
  const option = name => { const at = argv.indexOf(name); return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : null }
  let release = await latestRelease()
  if (argv.includes('--check')) {
    const site = option('--check') ?? 'https://rolla.one/'
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${site}?check=${Date.now()}`, { headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'RollaSiteCheckBot' } })
      const html = await response.text()
      const problems = response.ok ? [...pageProblems(html, release), ...await downloadProblems(site, html, release)] : [`${site} answers with ${response.status}.`]
      if (!problems.length) { ok(`${site} offers Rolla ${versionOf(release)}, also when GitHub doesn't answer, and every download works.`); break }
      if (!argv.includes('--wait') || attempt === 10) {
        for (const problem of problems) fail(problem)
        // For the install test's issue (install-walkthrough.yml).
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `problems=${JSON.stringify(problems)}\n`)
        process.exit(1)
      }
      info(`${problems[0]} Looking again in a minute.`)
      await minute()
      release = await latestRelease()
    }
  } else {
    const wanted = option('--version')
    for (let attempt = 1; wanted && release.tag_name !== wanted && attempt < 6; attempt++) {
      info(`GitHub calls ${release.tag_name} the latest, not ${wanted}; asking again in a minute.`)
      await minute()
      release = await latestRelease()
    }
    writeFileSync(PAGE, withRelease(readFileSync(PAGE, 'utf8'), release))
    ok(`The website offers Rolla ${versionOf(release)}.`)
  }
}
