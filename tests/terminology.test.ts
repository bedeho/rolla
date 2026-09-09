import { describe, expect, it } from 'vitest'
import { BJJ_TERMS, expandBjjQuery, findTermMatches, selectWhisperPrompt, validateCatalog } from '../src/shared/terminology'

describe('BJJ terminology', () => {
  it('ships a validated broad catalog', () => { validateCatalog(); expect(BJJ_TERMS.length).toBeGreaterThanOrEqual(75) })
  it('normalizes aliases without forcing ambiguous shorthand', () => { expect(expandBjjQuery('Reverse DLR')).toContain('Reverse De La Riva guard'); expect(expandBjjQuery('ashi garami')).toBe('ashi garami') })
  it('selects compact, title-aware Whisper vocabulary', () => { const prompt = selectWhisperPrompt('Reverse DLR Masterclass', 'Lesson 1'); expect(prompt).toContain('Reverse De La Riva guard'); expect(prompt.length).toBeLessThan(700) })
  it('keeps fuzzy transcription candidates reviewable', () => { const matches = findTermMatches('Use a berembolo into ashi garami.'); expect(matches.find(item => item.term.id === 'berimbolo')?.status).toBe('needs-review'); expect(matches.some(item => item.status === 'needs-review')).toBe(true) })
})
