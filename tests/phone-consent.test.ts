import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allow, allowed, answered } from '../phone/src/consent'

describe('what a phone allows', () => {
  const saved = new Map<string, string>()
  beforeEach(() => { saved.clear(); vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value) } }) })
  afterEach(() => vi.unstubAllGlobals())

  it('is nothing until it is answered, each by itself', () => {
    expect([answered('count'), allowed('count'), answered('quiz'), allowed('quiz')]).toEqual([null, false, null, false])
    allow('quiz', true)
    expect([allowed('count'), allowed('quiz')]).toEqual([false, true])
  })

  it('can be taken back', () => {
    allow('count', true)
    allow('count', false)
    expect([answered('count'), allowed('count')]).toEqual([false, false])
  })

  it('takes anything unreadable as not answered', () => {
    saved.set('rolla-allow-count', 'true')
    expect(answered('count')).toBeNull()
  })
})
