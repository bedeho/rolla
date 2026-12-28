// The website's download buttons go through the credits server, which counts them (server/src/counts.ts).
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { pageProblems, withRelease } from '../scripts/site-release.mjs'
import { shippedEnv, testServer } from './server/harness'

const page = readFileSync('site/index.html', 'utf8')
const release = {
  tag_name: 'v9.8.7',
  assets: ['mac-arm64.dmg', 'mac-x64.dmg', 'windows-x64-setup.exe', 'windows-x64-setup.exe.blockmap', 'linux-amd64.deb', 'linux-x86_64.AppImage'].map((kind, index) => ({
    name: `Rolla-9.8.7-${kind}`, size: (100 + index) * 1024 * 1024, browser_download_url: `https://github.com/bedeho/rolla/releases/download/v9.8.7/Rolla-9.8.7-${kind}`
  }))
}

it('sends every download button through the server, which knows each installer', async () => {
  const server = testServer()
  expect(readFileSync('site/main.js', 'utf8')).toContain(`const DOWNLOADS = "${shippedEnv().SERVER_URL}/download/"`)
  const kinds = [...readFileSync('site/index.html', 'utf8').matchAll(/data-asset="([^"]+)"/g)].map(match => match[1])
  expect(kinds).toHaveLength(5)
  for (const kind of kinds) {
    const response = await server.call('GET', `/download/Rolla-1.2.3-${kind}`, { headers: { 'Sec-Fetch-Mode': 'navigate', 'User-Agent': 'Mozilla/5.0 Safari/605.1.15' } })
    expect(response.headers.get('Location')).toBe(`https://github.com/bedeho/rolla/releases/download/v1.2.3/Rolla-1.2.3-${kind}`)
  }
  await server.settle()
  expect(server.raw.prepare('SELECT SUM(count) AS count FROM downloads').get()).toEqual({ count: 5 })
})

it('writes the latest release into the page, for visitors whose browser gets no answer from GitHub', () => {
  expect(pageProblems(page, release).length).toBeGreaterThan(5)
  const published = withRelease(page, release)
  expect(pageProblems(published, release)).toEqual([])
  expect([...published.matchAll(/data-asset="[^"]+" href="([^"]+)"/g)].map(match => match[1])).toEqual(release.assets.filter(asset => !asset.name.endsWith('.blockmap')).map(asset => asset.browser_download_url))
  expect(published).toContain('Version 9.8.7')
  expect(published).toContain('<span data-size>102 MB</span> · .exe')
  // Nothing else in the page changes, and an older version is nowhere left in it.
  expect(published.split('\n')).toHaveLength(page.split('\n').length)
  expect(published).not.toMatch(/releases\/download\/v(?!9\.8\.7)/)
})

it('publishes nothing when the release lacks an installer the page offers', () => {
  expect(() => withRelease(page, { ...release, assets: release.assets.slice(1) })).toThrow('mac-arm64.dmg')
})

it('sends people on Windows to the Store, and keeps the installer for those without it', () => {
  const store = 'https://apps.microsoft.com/detail/9MT18HJ8LTMH'
  expect(page).toMatch(new RegExp(`<a class="platform" data-store="windows" href="${store}">`))
  expect(page).toContain('data-asset="windows-x64-setup.exe"')
  expect(readFileSync('site/main.js', 'utf8')).toContain('store: "windows"')
})
