import { describe, expect, it } from 'vitest'
import { checkAnthropicKey } from '../src/main/anthropic-check'
import { ApiKeyMonitor } from '../src/main/api-key-monitor'
import { OpenAIAccess } from '../src/main/openai-access'
import { claudeAvailability, type ApiKeyCheck, type ApiKeyStatus } from '../src/shared/api-key'
import { CLAUDE_ANALYSIS_MODELS, CLAUDE_REQUIRED_MODELS, CLAUDE_TITLE_MODEL, isPickableModel } from '../src/shared/models'
import { classifyOpenAIError } from '../src/shared/openai-failure'

type Init = { method?: string; headers: Record<string, string>; body?: string }
const answer = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const respond = (status: number, body: unknown = {}) => async () => answer(status, body)
const allModels = { data: CLAUDE_REQUIRED_MODELS.map(id => ({ id })) }
const checked = (check: Partial<ApiKeyCheck>): ApiKeyStatus => ({ state: 'checked', checkedAt: '2026-12-18T00:00:00.000Z', check: { ok: false, problem: null, message: 'Failed.', missingModels: [], ...check } })

describe('checkAnthropicKey', () => {
  it('lists models with the key in x-api-key, and sends nothing else without probe', async () => {
    const seen: Array<{ url: string; init: Init }> = []
    const result = await checkAnthropicKey(' sk-ant-abc ', async (url, init) => { seen.push({ url, init }); return answer(200, allModels) })
    expect(result).toMatchObject({ ok: true, problem: null })
    expect(seen).toHaveLength(1)
    expect(seen[0].url).toBe('https://api.anthropic.com/v1/models?limit=1000')
    expect(seen[0].init.headers).toMatchObject({ 'x-api-key': 'sk-ant-abc', 'anthropic-version': '2023-06-01' })
  })

  it('names the Claude models the account cannot use', async () => {
    const result = await checkAnthropicKey('sk-ant', respond(200, { data: [{ id: CLAUDE_TITLE_MODEL }] }))
    expect(result.problem).toBe('models')
    expect(result.missingModels).toEqual(CLAUDE_ANALYSIS_MODELS.map(model => model.id).filter(id => id !== CLAUDE_TITLE_MODEL))
  })

  it('explains a rejected key, a rate limit and a lost connection', async () => {
    expect((await checkAnthropicKey('  ', respond(200))).problem).toBe('missing')
    expect(await checkAnthropicKey('sk-bad', respond(401))).toMatchObject({ problem: 'rejected', message: expect.stringMatching(/Anthropic rejected/) })
    expect((await checkAnthropicKey('sk-ant', respond(429))).problem).toBe('rate-limited')
    expect((await checkAnthropicKey('sk-ant', respond(500))).problem).toBe('error')
    expect(await checkAnthropicKey('sk-ant', async () => { throw new Error('offline') })).toMatchObject({ problem: 'unreachable', message: expect.stringMatching(/Could not reach Anthropic: offline/) })
  })

  it('with probe, finds an account without credit by asking Haiku for a tiny reply', async () => {
    const seen: Array<{ url: string; init: Init }> = []
    const result = await checkAnthropicKey('sk-ant', async (url, init) => {
      seen.push({ url, init })
      return url.endsWith('/messages')
        ? answer(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } })
        : answer(200, allModels)
    }, undefined, { probe: true })
    expect(result).toMatchObject({ ok: false, problem: 'no-credit', message: expect.stringMatching(/Anthropic Console/) })
    expect(seen[1].url).toBe('https://api.anthropic.com/v1/messages')
    expect(JSON.parse(seen[1].init.body ?? '{}')).toMatchObject({ model: CLAUDE_TITLE_MODEL, max_tokens: 16 })
  })

  it('ignores a probe failure that says nothing about the key or the account', async () => {
    const result = await checkAnthropicKey('sk-ant', async url => url.endsWith('/messages') ? answer(529, { error: { type: 'overloaded_error' } }) : answer(200, allModels), undefined, { probe: true })
    expect(result.ok).toBe(true)
  })
})

describe('claudeAvailability', () => {
  const all = CLAUDE_ANALYSIS_MODELS.map(model => model.id)
  it('offers Claude only with a saved key that works', () => {
    expect(claudeAvailability({ state: 'missing' })).toEqual({ usable: false, source: null, models: [], message: null })
    expect(claudeAvailability({ state: 'checking' })).toMatchObject({ usable: true, models: all })
    expect(claudeAvailability(checked({ ok: true }))).toMatchObject({ usable: true, models: all })
    expect(claudeAvailability(checked({ problem: 'models', missingModels: [all[1]] }))).toMatchObject({ usable: true, models: [all[0], all[2]] })
    expect(claudeAvailability(checked({ problem: 'models', missingModels: all }))).toMatchObject({ usable: false })
    expect(claudeAvailability(checked({ problem: 'no-credit' }))).toMatchObject({ usable: false, message: expect.stringMatching(/Anthropic account has no credit/) })
    expect(claudeAvailability(checked({ problem: 'rejected' }))).toMatchObject({ usable: false, message: expect.stringMatching(/Anthropic rejected/) })
  })

  it('accepts Claude models from the picker and nothing made up', () => {
    expect(isPickableModel('claude-sonnet-5-5')).toBe(true)
    expect(isPickableModel('gpt-5.6-terra')).toBe(true)
    // Claude Haiku names sessions, and is the Claude model free credit pays for.
    expect(isPickableModel(CLAUDE_TITLE_MODEL)).toBe(true)
    expect(isPickableModel('claude-made-up')).toBe(false)
  })
})

describe('Claude failures', () => {
  it('name Anthropic, not OpenAI', () => {
    const message = (error: unknown) => classifyOpenAIError(error, Date.now(), 'anthropic').message
    expect(message({ statusCode: 401, data: { error: { type: 'authentication_error' } } })).toMatch(/^Anthropic rejected/)
    expect(message({ statusCode: 400, data: { error: { message: 'Your credit balance is too low to access the Anthropic API.' } } })).toMatch(/Anthropic account has no credit/)
    expect(message({ statusCode: 429 })).toMatch(/^Anthropic is limiting/)
    expect(message({ statusCode: 529 })).toMatch(/Anthropic is overloaded/)
    expect(message({ statusCode: 500 })).toMatch(/^Anthropic had a problem/)
    expect(classifyOpenAIError({ statusCode: 401 }).message).toMatch(/^OpenAI rejected/)
  })

  it('are reported against the Anthropic key, and OpenAI failures against OpenAI', () => {
    const reports: string[] = []
    const access = new OpenAIAccess(() => 'sk-openai', (_error, provider) => reports.push(provider), null, () => 'sk-ant')
    expect(access.failed({ statusCode: 401 }, 'claude-opus-5-5')).toMatch(/^Anthropic rejected/)
    expect(access.failed({ status: 401 }, 'gpt-5.6-terra')).toMatch(/^OpenAI rejected/)
    expect(access.failed({ status: 401 })).toMatch(/^OpenAI rejected/)
    expect(reports).toEqual(['anthropic', 'openai', 'openai'])
  })

  it('that mean no credit become the Anthropic key status at once', () => {
    const seen: ApiKeyStatus[] = []
    const monitor = new ApiKeyMonitor(() => 'sk-ant', status => seen.push(status), async () => ({ ok: true, problem: null, message: 'OK', missingModels: [] }), 'anthropic')
    monitor.noteFailure({ statusCode: 400, data: { error: { message: 'Your credit balance is too low to access the Anthropic API.' } } })
    expect(monitor.current()).toMatchObject({ state: 'checked', check: { problem: 'no-credit', message: expect.stringMatching(/Anthropic account/) } })
  })
})
