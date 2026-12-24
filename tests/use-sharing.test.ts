// Sharing which days Rolla is opened, only once the person says yes (src/main/use-sharing.ts).
import { describe, expect, it } from 'vitest'
import { sharingServerUrl, UseSharing, type SavedSharing } from '../src/main/use-sharing'

const DAY = 86_400_000
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function sharing(start?: SavedSharing, url: string | null = 'https://credits.test/') {
  let settings: unknown = start
  let now = Date.parse('2026-12-24T12:00:00Z')
  let answer: () => Promise<{ ok: boolean; status: number }> = async () => ({ ok: true, status: 200 })
  const sent: Array<{ path: string; body: Record<string, string> }> = []
  const use = new UseSharing({
    url, version: '0.3.15', platform: 'mac',
    read: () => settings, write: saved => { settings = JSON.parse(JSON.stringify(saved)) },
    fetch: async (to, init) => { sent.push({ path: to.replace('https://credits.test', ''), body: JSON.parse(init.body) }); return answer() },
    now: () => now
  })
  return { use, sent, saved: () => settings as SavedSharing, advance: (ms: number) => { now += ms }, respond: (next: typeof answer) => { answer = next } }
}

describe('sharing which days Rolla is opened', () => {
  it('sends nothing before the question is answered, or after a no', async () => {
    const { use, sent, saved } = sharing()
    expect(use.status()).toEqual({ available: true, share: null })
    await use.opened()
    expect(use.answer(false)).toEqual({ available: true, share: false })
    await use.opened()
    expect(sent).toEqual([])
    expect(saved()).toEqual({ share: false })
  })

  it('asks nobody when there is no server', async () => {
    const { use, sent } = sharing({ share: true, id: 'x' }, null)
    expect(use.status().available).toBe(false)
    await use.opened()
    expect(sent).toEqual([])
  })

  it('sends a random id, the version and the kind of computer once a day after a yes, and nothing else', async () => {
    const { use, sent, saved, advance } = sharing()
    use.answer(true)
    await use.opened()
    await use.opened()
    const { id } = saved()
    expect(id).toMatch(UUID)
    expect(sent).toEqual([{ path: '/usage', body: { id, version: '0.3.15', platform: 'mac' } }])
    advance(DAY)
    await use.opened()
    expect(sent).toHaveLength(2)
    expect(sent[1].body.id).toBe(id)
  })

  it('has the server delete what was shared when the person stops, and starts afresh if they share again', async () => {
    const { use, sent, saved } = sharing()
    use.answer(true)
    await use.opened()
    const first = saved().id
    use.answer(false)
    await use.opened()
    expect(sent.at(-1)).toEqual({ path: '/usage/stop', body: { id: first } })
    expect(saved()).toEqual({ share: false })
    use.answer(true)
    await use.opened()
    expect(saved().id).not.toBe(first)
    expect(sent.at(-1)?.body.id).toBe(saved().id)
  })

  it('deletes a day that was still being sent when the person stopped', async () => {
    const { use, sent, saved, respond } = sharing()
    let finish!: () => void
    respond(() => new Promise(resolve => { finish = () => resolve({ ok: true, status: 200 }) }))
    use.answer(true)
    await new Promise(resolve => setTimeout(resolve))
    use.answer(false)
    expect(sent.map(message => message.path)).toEqual(['/usage'])
    respond(async () => ({ ok: true, status: 200 }))
    finish()
    await use.opened()
    expect(sent.map(message => message.path)).toEqual(['/usage', '/usage/stop'])
    expect(saved()).toEqual({ share: false })
  })

  it('keeps trying to delete, and to send, after the server could not be reached', async () => {
    const { use, sent, saved, respond, advance } = sharing({ share: true, id: 'a', sent: '2026-12-24' })
    respond(async () => { throw new TypeError('fetch failed') })
    use.answer(false)
    await use.opened()
    expect(saved()).toEqual({ share: false, forget: ['a'] })
    // Not on every focus of the window.
    await use.opened()
    expect(sent).toHaveLength(1)
    respond(async () => ({ ok: true, status: 200 }))
    advance(11 * 60_000)
    await use.opened()
    expect(sent.at(-1)).toEqual({ path: '/usage/stop', body: { id: 'a' } })
    expect(saved()).toEqual({ share: false })
  })

  it('goes nowhere but this computer from a test copy, even one given the live server', () => {
    expect(sharingServerUrl('https://credits.example', false)).toBe('https://credits.example')
    expect(sharingServerUrl('https://credits.example', true)).toBeNull()
    expect(sharingServerUrl('http://127.0.0.1:8787', true)).toBe('http://127.0.0.1:8787')
    expect(sharingServerUrl(null, false)).toBeNull()
  })

  it('reads a damaged setting as unanswered', () => {
    for (const damaged of [null, 'yes', { share: 'yes' }, []]) expect(sharing(damaged as never).use.status().share).toBeNull()
  })
})
