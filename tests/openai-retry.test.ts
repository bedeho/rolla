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

  it('stops after five total attempts', async () => {
    let calls = 0
    await expect(runWithOpenAIRetry(async () => {
      calls += 1
      throw { status: 503, message: 'Service unavailable' }
    }, undefined, async () => undefined)).rejects.toMatchObject({ status: 503 })
    expect(calls).toBe(5)
  })
})
