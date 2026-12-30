import { describe, expect, it } from 'vitest'
import { checkApiKey, fallbackSessionTitle } from '../src/main/openai-check'
import { apiAvailability, usableModel } from '../src/shared/api-key'
import { DEFAULT_ANALYSIS_MODEL, REQUIRED_MODELS, TITLE_MODEL } from '../src/shared/models'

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

  it('says what chat uses instead when only the chat model is missing', async () => {
    const result = await checkApiKey('sk-test', respond(200, { data: REQUIRED_MODELS.filter(id => id !== DEFAULT_ANALYSIS_MODEL).map(id => ({ id })) }))
    expect(result).toMatchObject({ problem: 'models', missingModels: [DEFAULT_ANALYSIS_MODEL], message: expect.stringContaining('so chat uses gpt-5.6-terra until') })
    expect(result.message).not.toMatch(/fail/)
    // Chat still works, on the best model the account has.
    const availability = apiAvailability({ state: 'checked', check: result, checkedAt: '' })
    expect(availability).toMatchObject({ usable: true, message: null })
    expect(usableModel(DEFAULT_ANALYSIS_MODEL, availability)).toBe('gpt-5.6-terra')
  })

  it('explains a rejected key and network failures', async () => {
    expect((await checkApiKey('sk-bad', respond(401))).message).toMatch(/rejected/)
    expect((await checkApiKey('sk-test', async () => { throw new Error('offline') })).message).toMatch(/Could not reach OpenAI: offline/)
    expect((await checkApiKey('   ', respond(200))).ok).toBe(false)
    expect((await checkApiKey('sk-bad', respond(401))).problem).toBe('rejected')
    expect((await checkApiKey('sk-bad', respond(403))).problem).toBe('rejected')
    expect((await checkApiKey('sk-test', respond(429))).problem).toBe('rate-limited')
    expect((await checkApiKey('sk-test', respond(500))).problem).toBe('error')
    expect((await checkApiKey('sk-test', async () => { throw new Error('offline') })).problem).toBe('unreachable')
  })

  it('sends the key as a bearer token', async () => {
    let auth = ''
    await checkApiKey(' sk-abc ', async (_url, init) => { auth = init.headers.Authorization; return { ok: true, status: 200, json: async () => ({ data: [] }) } })
    expect(auth).toBe('Bearer sk-abc')
  })
})

describe('checkApiKey with a test request', () => {
  const models = { data: REQUIRED_MODELS.map(id => ({ id })) }
  /** Answers the model list with every model, and the test request with the given status and body. */
  const probed = (status: number, body: unknown = {}, seen: Array<{ url: string; body?: string }> = []) => async (url: string, init: { body?: string }) => {
    seen.push({ url, body: init.body })
    return url.endsWith('/models') ? { ok: true, status: 200, json: async () => models } : { ok: status >= 200 && status < 300, status, json: async () => body }
  }
  const noCredit = { error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } }

  it('sends no test request unless asked to', async () => {
    const seen: Array<{ url: string }> = []
    expect((await checkApiKey('sk-test', probed(429, noCredit, seen))).ok).toBe(true)
    expect(seen.map(request => request.url)).toEqual(['https://api.openai.com/v1/models'])
  })

  it('finds an account with no credit, which the model list cannot show', async () => {
    const seen: Array<{ url: string; body?: string }> = []
    const result = await checkApiKey('sk-test', probed(429, noCredit, seen), 15_000, { probe: true })
    expect(result).toMatchObject({ ok: false, problem: 'no-credit' })
    expect(seen[1].url).toBe('https://api.openai.com/v1/responses')
    expect(JSON.parse(seen[1].body!)).toMatchObject({ model: TITLE_MODEL, max_output_tokens: 16, store: false })
  })

  it('accepts a key whose test request works', async () => {
    expect(await checkApiKey('sk-test', probed(200), 15_000, { probe: true })).toMatchObject({ ok: true, problem: null })
  })

  it('tells a rate limit from an empty account', async () => {
    const limited = { error: { message: 'Rate limit reached for requests.', type: 'requests', code: 'rate_limit_exceeded' } }
    expect((await checkApiKey('sk-test', probed(429, limited), 15_000, { probe: true })).problem).toBe('rate-limited')
  })

  it('ignores a failed test request that says nothing about the key or the account', async () => {
    expect((await checkApiKey('sk-test', probed(400, { error: { message: 'max_output_tokens is too small.' } }), 15_000, { probe: true })).ok).toBe(true)
    expect((await checkApiKey('sk-test', probed(500), 15_000, { probe: true })).ok).toBe(true)
  })
})

describe('fallbackSessionTitle', () => {
  it('uses the first words of the question', () => {
    expect(fallbackSessionTitle('How do I finish the kimura from closed guard when they posture up?')).toBe('How do I finish the kimura from')
    expect(fallbackSessionTitle('   ')).toBe('New analysis')
  })
})
