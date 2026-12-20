import { describe, expect, it } from 'vitest'
import { checkKeyFormat, keyFor, normalizeApiKey } from '../src/shared/api-key-format'

// Made-up keys, built so no scanner mistakes them for real ones.
const body = (length: number) => 'Ab1_-'.repeat(Math.ceil(length / 5)).slice(0, length)
const projectKey = `sk-proj-${body(150)}`
const legacyKey = `sk-${body(48)}`
const anthropicKey = `sk-ant-api03-${body(95)}AA`

describe('normalizeApiKey', () => {
  it('drops what often comes with a copied key', () => {
    expect(normalizeApiKey(`  ${projectKey}\n`)).toBe(projectKey)
    expect(normalizeApiKey(`"${projectKey}"`)).toBe(projectKey)
    expect(normalizeApiKey(`OPENAI_API_KEY=${projectKey}`)).toBe(projectKey)
    expect(normalizeApiKey(`export OPENAI_API_KEY="${projectKey}"`)).toBe(projectKey)
    expect(normalizeApiKey(`Bearer ${projectKey}`)).toBe(projectKey)
  })
})

describe('checkKeyFormat', () => {
  it('accepts OpenAI project, service account and older keys, naming their last characters', () => {
    expect(checkKeyFormat(projectKey)).toMatchObject({ state: 'valid', key: projectKey, message: `OpenAI key ending in ${projectKey.slice(-4)}, for chat, quizzes and diagrams` })
    expect(checkKeyFormat(`sk-svcacct-${body(150)}`)).toMatchObject({ state: 'valid' })
    expect(checkKeyFormat(legacyKey)).toMatchObject({ state: 'valid' })
    expect(checkKeyFormat(`OPENAI_API_KEY="${projectKey}"`)).toMatchObject({ state: 'valid', key: projectKey })
  })

  it('says an Anthropic key is not one Rolla uses', () => {
    expect(checkKeyFormat(anthropicKey)).toMatchObject({ state: 'invalid', message: 'This looks like an API key from Anthropic. Rolla works with OpenAI keys.' })
    expect(checkKeyFormat(`ANTHROPIC_API_KEY=${anthropicKey}`)).toMatchObject({ state: 'invalid' })
  })

  it('gives the main process a key it may send, or why not', () => {
    expect(keyFor(projectKey)).toEqual({ key: projectKey })
    expect(keyFor(anthropicKey)).toEqual({ problem: expect.stringContaining('from Anthropic') })
    expect(keyFor(body(60))).toEqual({ key: body(60) })
    expect(keyFor('sk-proj-...AbCd')).toEqual({ problem: expect.stringContaining('shortened key') })
    expect(keyFor('  ')).toBeNull()
  })

  it('says nothing about an empty field', () => {
    expect(checkKeyFormat('   ')).toEqual({ state: 'empty' })
  })

  it('names the company behind another provider\'s key', () => {
    expect(checkKeyFormat(`sk-or-v1-${body(64)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('from OpenRouter') })
    expect(checkKeyFormat(`AIza${body(35)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('from Google') })
    expect(checkKeyFormat(`gsk_${body(52)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('from Groq') })
    expect(checkKeyFormat(`sk-${'0123456789abcdef'.repeat(2)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('from DeepSeek') })
  })

  it('refuses keys that cannot work', () => {
    expect(checkKeyFormat(`sk-proj-${body(40)} ${body(40)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('space or line break') })
    expect(checkKeyFormat('sk-proj-...AbCd')).toMatchObject({ state: 'invalid', message: expect.stringContaining('shortened key') })
    expect(checkKeyFormat('sk-proj-…AbCd')).toMatchObject({ state: 'invalid', message: expect.stringContaining('shortened key') })
    expect(checkKeyFormat(`sk-admin-${body(60)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('admin key') })
    expect(checkKeyFormat('sk-proj-abc123')).toMatchObject({ state: 'invalid', message: expect.stringContaining('cut short') })
    expect(checkKeyFormat(`sk-proj-${body(60)}!`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('letters, numbers') })
  })

  it('lets a key it does not recognize be tested, with a warning', () => {
    expect(checkKeyFormat(body(60))).toMatchObject({ state: 'unrecognized', message: expect.stringContaining('OpenAI keys start with sk-') })
  })
})
