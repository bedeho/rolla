// The website's download buttons go through the credits server, which counts them (server/src/counts.ts).
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { shippedEnv, testServer } from './server/harness'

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
