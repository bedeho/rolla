import { describe, expect, it } from 'vitest'
import { classifyOpenAIError, isRetryableFailure } from '../src/shared/openai-failure'

const kind = (error: unknown) => classifyOpenAIError(error).kind

describe('classifyOpenAIError', () => {
  it('tells an account with no credit from a rate limit, though both answer 429', () => {
    expect(kind({ status: 429, code: 'insufficient_quota' })).toBe('no-credit')
    expect(kind({ status: 429, error: { type: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } })).toBe('no-credit')
    expect(kind(new Error('429 You exceeded your current quota, please check your plan and billing details.'))).toBe('no-credit')
    expect(kind({ status: 400, code: 'billing_hard_limit_reached' })).toBe('no-credit')
    expect(kind({ status: 429, code: 'rate_limit_exceeded' })).toBe('rate-limited')
    expect(kind({ status: 429 })).toBe('rate-limited')
  })

  it('recognises used-up free Rolla credit', () => {
    expect(kind({ status: 402, code: 'credits_exhausted' })).toBe('credit-used-up')
    expect(isRetryableFailure(classifyOpenAIError({ status: 402 }))).toBe(false)
  })

  it('recognises a rejected key', () => {
    expect(kind({ status: 401, code: 'invalid_api_key' })).toBe('key-rejected')
    expect(kind({ status: 403 })).toBe('key-rejected')
    expect(kind(new Error('Incorrect API key provided: sk-abc.'))).toBe('key-rejected')
  })

  it('recognises a model the account cannot use, even when refused with 403', () => {
    expect(kind({ status: 404, code: 'model_not_found' })).toBe('model-unavailable')
    expect(kind({ status: 403, message: 'Project `proj_1` does not have access to model `gpt-x`' })).toBe('model-unavailable')
  })

  it('recognises a lost connection and a server error', () => {
    expect(kind({ name: 'APIConnectionError', message: 'Connection error.' })).toBe('unreachable')
    expect(kind({ message: 'Request failed', cause: { message: 'getaddrinfo ENOTFOUND api.openai.com' } })).toBe('unreachable')
    expect(kind({ status: 503 })).toBe('service-error')
    expect(classifyOpenAIError({ status: 503 }).message).toMatch(/HTTP 503/)
  })

  it('leaves everything else alone, keeping its message', () => {
    expect(classifyOpenAIError(new Error('Diagram validation failed'))).toMatchObject({ kind: 'other', message: 'Diagram validation failed' })
    expect(classifyOpenAIError({ status: 400, message: 'Invalid request: network diagram too large' })).toMatchObject({ kind: 'other' })
    expect(classifyOpenAIError('plain text')).toMatchObject({ kind: 'other', message: 'plain text' })
  })

  it('gives the user a message without raw error text', () => {
    const failure = classifyOpenAIError({ status: 429, code: 'insufficient_quota', message: '429 You exceeded your current quota' })
    expect(failure.message).toMatch(/no credit left/)
    expect(failure.message).not.toMatch(/429|quota/)
  })

  it('reads how long OpenAI asked to wait', () => {
    const now = Date.parse('2026-12-18T12:00:00Z')
    expect(classifyOpenAIError({ status: 429, headers: new Headers({ 'retry-after': '20' }) }).retryAfterMs).toBe(20_000)
    expect(classifyOpenAIError({ status: 429, headers: new Headers({ 'retry-after-ms': '1500', 'retry-after': '20' }) }).retryAfterMs).toBe(1500)
    expect(classifyOpenAIError({ status: 429, headers: { 'retry-after': 'Fri, 18 Dec 2026 12:00:30 GMT' } }, now).retryAfterMs).toBe(30_000)
    expect(classifyOpenAIError({ status: 429 }).retryAfterMs).toBeNull()
  })

  it('retries only failures that can pass on their own', () => {
    const retryable = (error: unknown) => isRetryableFailure(classifyOpenAIError(error))
    expect(retryable({ status: 429 })).toBe(true)
    expect(retryable({ status: 500 })).toBe(true)
    expect(retryable(new Error('fetch failed'))).toBe(true)
    expect(retryable({ status: 429, code: 'insufficient_quota' })).toBe(false)
    expect(retryable({ status: 401 })).toBe(false)
    expect(retryable(new Error('Diagram validation failed'))).toBe(false)
  })
})
