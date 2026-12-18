import { describe, expect, it } from 'vitest'
import { isRetryableOpenAIError, runWithOpenAIRetry } from '../src/main/openai-retry'

describe('OpenAI request retries', () => {
  it('recognises transient connection and server errors', () => {
    expect(isRetryableOpenAIError({ name: 'APIConnectionError', message: 'fetch failed' })).toBe(true)
    expect(isRetryableOpenAIError({ status: 429 })).toBe(true)
    expect(isRetryableOpenAIError({ status: 503 })).toBe(true)
    expect(isRetryableOpenAIError({ status: 400, message: 'Invalid request' })).toBe(false)
  })

  it('retries a transient error up to a successful attempt with exponential backoff', async () => {
    let calls = 0
    const delays: number[] = []
    await expect(runWithOpenAIRetry(async () => {
      calls += 1
      if (calls < 3) throw { name: 'APIConnectionError', message: 'network unavailable' }
      return 'ok'
    }, (_, delay) => delays.push(delay), async () => undefined)).resolves.toBe('ok')
    expect(calls).toBe(3)
    expect(delays).toEqual([500, 1000])
  })

  it('does not retry an account with no credit, though it also answers 429', async () => {
    const noCredit = { status: 429, code: 'insufficient_quota', message: 'You exceeded your current quota.' }
    expect(isRetryableOpenAIError(noCredit)).toBe(false)
    let calls = 0
    await expect(runWithOpenAIRetry(async () => { calls += 1; throw noCredit }, undefined, async () => undefined)).rejects.toBe(noCredit)
    expect(calls).toBe(1)
  })

  it('does not retry a rejected key or an unavailable model', () => {
    expect(isRetryableOpenAIError({ status: 401, message: 'Incorrect API key provided.' })).toBe(false)
    expect(isRetryableOpenAIError({ status: 404, code: 'model_not_found' })).toBe(false)
  })

  it('waits as long as OpenAI asks before trying a rate-limited request again', async () => {
    let calls = 0
    const delays: number[] = []
    await expect(runWithOpenAIRetry(async () => {
      calls += 1
      if (calls === 1) throw { status: 429, code: 'rate_limit_exceeded', headers: new Headers({ 'retry-after': '7' }) }
      return 'ok'
    }, (_, delay) => delays.push(delay), async () => undefined)).resolves.toBe('ok')
    expect(delays).toEqual([7000])
  })

  it('gives up at once when OpenAI asks for a wait too long to sit through', async () => {
    let calls = 0
    await expect(runWithOpenAIRetry(async () => {
      calls += 1
      throw { status: 429, code: 'rate_limit_exceeded', headers: new Headers({ 'retry-after': '3600' }) }
    }, undefined, async () => undefined)).rejects.toMatchObject({ status: 429 })
    expect(calls).toBe(1)
  })

  it('stops after five total attempts', async () => {
    let calls = 0
    await expect(runWithOpenAIRetry(async () => {
      calls += 1
      throw { status: 503, message: 'Service unavailable' }
    }, undefined, async () => undefined)).rejects.toMatchObject({ status: 503 })
    expect(calls).toBe(5)
  })
})
