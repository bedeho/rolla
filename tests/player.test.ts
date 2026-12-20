import { describe, expect, it } from 'vitest'
import { cueAt, DEFAULT_PLAYER_PREFERENCES, patchPlayerPreferences, playerCommand, readPlayerPreferences, stepRate } from '../src/shared/player'

const press = (key: string, modifiers: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) =>
  playerCommand({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...modifiers })

describe('player keyboard shortcuts', () => {
  it('plays and pauses with space or K', () => {
    expect(press(' ')).toEqual({ type: 'toggle-play' })
    expect(press('K', { shiftKey: true })).toEqual({ type: 'toggle-play' })
  })
  it('seeks 5 seconds with the arrows and 10 with J and L', () => {
    expect(press('ArrowLeft')).toEqual({ type: 'seek-by', ms: -5000 })
    expect(press('ArrowRight')).toEqual({ type: 'seek-by', ms: 5000 })
    expect(press('j')).toEqual({ type: 'seek-by', ms: -10_000 })
    expect(press('l')).toEqual({ type: 'seek-by', ms: 10_000 })
  })
  it('moves between chapters with shift and an arrow', () => {
    expect(press('ArrowRight', { shiftKey: true })).toEqual({ type: 'chapter', direction: 1 })
    expect(press('ArrowLeft', { shiftKey: true })).toEqual({ type: 'chapter', direction: -1 })
  })
  it('jumps to a tenth of the video with a digit', () => {
    expect(press('0')).toEqual({ type: 'seek-to-fraction', fraction: 0 })
    expect(press('7')).toEqual({ type: 'seek-to-fraction', fraction: 0.7 })
  })
  it('changes speed with < and >', () => {
    expect(press('>', { shiftKey: true })).toEqual({ type: 'rate', direction: 1 })
    expect(press('<', { shiftKey: true })).toEqual({ type: 'rate', direction: -1 })
  })
  it('leaves keys with ⌘, Ctrl or Option to the app', () => {
    expect(press('f', { metaKey: true })).toBeNull()
    expect(press('ArrowLeft', { altKey: true })).toBeNull()
    expect(press('c', { ctrlKey: true })).toBeNull()
  })
  it('ignores keys it has no use for', () => {
    expect(press('Enter')).toBeNull()
    expect(press('x')).toBeNull()
  })
})

describe('playback speed', () => {
  it('steps through the list and stops at either end', () => {
    expect(stepRate(1, 1)).toBe(1.25)
    expect(stepRate(1, -1)).toBe(0.75)
    expect(stepRate(2, 1)).toBe(2)
    expect(stepRate(0.25, -1)).toBe(0.25)
  })
  it('moves to the nearest listed speed from one between them', () => {
    expect(stepRate(1.1, 1)).toBe(1.25)
    expect(stepRate(1.1, -1)).toBe(1)
  })
})

describe('subtitles', () => {
  const cues = [
    { startMs: 0, endMs: 2000, text: 'Grip the collar' },
    { startMs: 2500, endMs: 6000, text: 'Hip out' },
    { startMs: 7000, endMs: 8000, text: '  ' },
    { startMs: 9000, endMs: 12_000, text: 'Now the sweep' },
  ]
  it('shows the cue playing at that moment', () => {
    expect(cueAt(cues, 0)?.text).toBe('Grip the collar')
    expect(cueAt(cues, 4000)?.text).toBe('Hip out')
    expect(cueAt(cues, 12_000)?.text).toBe('Now the sweep')
  })
  it('shows nothing between cues, before the first or after the last', () => {
    expect(cueAt(cues, 2200)).toBeNull()
    expect(cueAt(cues, 13_000)).toBeNull()
    expect(cueAt([{ startMs: 500, endMs: 900, text: 'a' }], 100)).toBeNull()
    expect(cueAt([], 100)).toBeNull()
  })
  it('skips empty cues', () => {
    expect(cueAt(cues, 7500)).toBeNull()
  })
  it('keeps showing a long cue that overlaps the next one', () => {
    const overlapping = [{ startMs: 0, endMs: 10_000, text: 'Long' }, { startMs: 3000, endMs: 3500, text: 'Short' }]
    expect(cueAt(overlapping, 5000)?.text).toBe('Long')
  })
})

describe('the player settings shared with phones', () => {
  it('reads saved settings, putting back the default of anything missing or no longer valid', () => {
    expect(readPlayerPreferences(undefined)).toEqual(DEFAULT_PLAYER_PREFERENCES)
    expect(readPlayerPreferences({ rate: 1.5, subtitles: false, subtitleSize: 'large' })).toEqual({ rate: 1.5, subtitles: false, subtitleSize: 'large' })
    expect(readPlayerPreferences({ rate: 1.1, subtitles: 'no', subtitleSize: 'huge' })).toEqual(DEFAULT_PLAYER_PREFERENCES)
    expect(readPlayerPreferences('junk')).toEqual(DEFAULT_PLAYER_PREFERENCES)
  })

  it('changes only what a change names', () => {
    expect(patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { rate: 2 })).toEqual({ ...DEFAULT_PLAYER_PREFERENCES, rate: 2 })
    expect(patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { subtitles: false, subtitleSize: undefined })).toEqual({ ...DEFAULT_PLAYER_PREFERENCES, subtitles: false })
    expect(patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, {})).toEqual(DEFAULT_PLAYER_PREFERENCES)
  })

  it('refuses a change that isn’t valid, saying why', () => {
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { rate: 3 })).toThrow('speed must be one of 0.25, 0.5')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { rate: '1' })).toThrow('speed')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { subtitles: 1 })).toThrow('Subtitles')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { subtitleSize: 'huge' })).toThrow('subtitle size')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, { volume: 0.5 })).toThrow('Unknown player setting: volume')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, null)).toThrow('must be an object')
    expect(() => patchPlayerPreferences(DEFAULT_PLAYER_PREFERENCES, [1])).toThrow('must be an object')
  })
})
