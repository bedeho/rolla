import { describe, expect, it } from 'vitest'
import { checkApiKey, fallbackSessionTitle } from '../src/main/openai-check'
import { REQUIRED_MODELS } from '../src/shared/models'

const respond = (status: number, body: unknown = {}) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })

describe('checkApiKey', () => {
  it('accepts a key that can see every model', async () => {
    const result = await checkApiKey('sk-test', respond(200, { data: REQUIRED_MODELS.map(id => ({ id })) }))
    expect(result).toMatchObject({ ok: true, problem: null, missingModels: [] })
  })

  it('names the models the account cannot use', async () => {
    const result = await checkApiKey('sk-test', respond(200, { data: [{ id: REQUIRED_MODELS[0] }] }))
    expect(result.ok).toBe(false)
    expect(result.missingModels).toEqual(REQUIRED_MODELS.slice(1))
    expect(result.problem).toBe('models')
  })

  it('explains a rejected key and network failures', async () => {
    expect((await checkApiKey('sk-bad', respond(401))).message).toMatch(/rejected/)
    expect((await checkApiKey('sk-test', async () => { throw new Error('offline') })).message).toMatch(/Could not reach OpenAI: offline/)
    expect((await checkApiKey('   ', respond(200))).ok).toBe(false)
    expect((await checkApiKey('sk-bad', respond(401))).problem).toBe('rejected')
    expect((await checkApiKey('sk-bad', respond(403))).problem).toBe('rejected')
    expect((await checkApiKey('sk-test', respond(429))).problem).toBe('limited')
    expect((await checkApiKey('sk-test', respond(500))).problem).toBe('error')
    expect((await checkApiKey('sk-test', async () => { throw new Error('offline') })).problem).toBe('unreachable')
  })

  it('sends the key as a bearer token', async () => {
    let auth = ''
    await checkApiKey(' sk-abc ', async (_url, init) => { auth = init.headers.Authorization; return { ok: true, status: 200, json: async () => ({ data: [] }) } })
    expect(auth).toBe('Bearer sk-abc')
  })
})

describe('fallbackSessionTitle', () => {
  it('uses the first words of the question', () => {
    expect(fallbackSessionTitle('How do I finish the kimura from closed guard when they posture up?')).toBe('How do I finish the kimura from')
    expect(fallbackSessionTitle('   ')).toBe('New analysis')
  })
})
