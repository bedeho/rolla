import { describe, expect, it } from 'vitest'
import { checkKeyFormat, keyFor, normalizeApiKey, SUPPORTED_PROVIDERS } from '../src/shared/api-key-format'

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
  it('lists OpenAI and Anthropic as the supported providers', () => {
    expect(SUPPORTED_PROVIDERS.map(provider => provider.name)).toEqual(['OpenAI', 'Anthropic'])
  })

  it('accepts OpenAI project, service account and older keys, naming their last characters', () => {
    expect(checkKeyFormat(projectKey)).toMatchObject({ state: 'valid', key: projectKey, provider: { id: 'openai' }, message: `OpenAI key ending in ${projectKey.slice(-4)}, for chat, quizzes and diagrams` })
    expect(checkKeyFormat(`sk-svcacct-${body(150)}`)).toMatchObject({ state: 'valid' })
    expect(checkKeyFormat(legacyKey)).toMatchObject({ state: 'valid' })
    expect(checkKeyFormat(`OPENAI_API_KEY="${projectKey}"`)).toMatchObject({ state: 'valid', key: projectKey })
  })

  it('tells an Anthropic key from an OpenAI one', () => {
    expect(checkKeyFormat(anthropicKey)).toMatchObject({ state: 'valid', key: anthropicKey, provider: { id: 'anthropic' }, message: 'Anthropic (Claude) key ending in 4_AA, for chat with Claude'.replace('4_AA', anthropicKey.slice(-4)) })
    expect(checkKeyFormat(`ANTHROPIC_API_KEY=${anthropicKey}`)).toMatchObject({ state: 'valid', key: anthropicKey })
  })

  it('refuses Anthropic keys that cannot ask questions', () => {
    expect(checkKeyFormat(`sk-ant-admin01-${body(90)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('admin key') })
    expect(checkKeyFormat(`sk-ant-oat01-${body(90)}`)).toMatchObject({ state: 'invalid', message: expect.stringContaining('Claude subscription') })
    expect(checkKeyFormat('sk-ant-api03-short')).toMatchObject({ state: 'invalid', message: expect.stringContaining('cut short') })
  })

  it('gives the main process the key only for the provider it is for', () => {
    expect(keyFor('openai', projectKey)).toEqual({ key: projectKey })
    expect(keyFor('anthropic', anthropicKey)).toEqual({ key: anthropicKey })
    expect(keyFor('openai', anthropicKey)).toEqual({ problem: expect.stringContaining('Anthropic key, not an OpenAI key') })
    expect(keyFor('anthropic', projectKey)).toEqual({ problem: expect.stringContaining('OpenAI key, not an Anthropic key') })
    expect(keyFor('openai', body(60))).toEqual({ key: body(60) })
    expect(keyFor('anthropic', body(60))).toEqual({ problem: expect.stringContaining('sk-ant-') })
    expect(keyFor('openai', 'sk-proj-...AbCd')).toEqual({ problem: expect.stringContaining('shortened key') })
    expect(keyFor('openai', '  ')).toBeNull()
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
