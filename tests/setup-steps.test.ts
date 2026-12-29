import { describe, expect, it } from 'vitest'
import { currentSetupStep } from '../src/shared/setup-steps'

const done = { done: true }, todo = { done: false }

describe('the step to do now', () => {
  it('is the first that is not done', () => {
    expect(currentSetupStep([todo, todo, todo, todo])).toBe(0)
    expect(currentSetupStep([done, done, todo, todo])).toBe(2)
    expect(currentSetupStep([done, done, done, done])).toBe(-1)
  })

  it('passes over transcribing, which runs by itself, while another step waits', () => {
    const running = { done: false, running: true }
    expect(currentSetupStep([done, running, todo, todo])).toBe(2)
    expect(currentSetupStep([done, running, { ...todo, putOff: true }, todo])).toBe(3)
    expect(currentSetupStep([done, running, done, done])).toBe(1)
  })

  it('never stops at a step that was put off', () => {
    const putOff = { done: false, putOff: true }
    expect(currentSetupStep([done, done, putOff, todo])).toBe(3)
    expect(currentSetupStep([done, done, putOff, done])).toBe(-1)
  })

  it('leaves the first question until the steps above it are done', () => {
    const running = { done: false, running: true }, locked = { done: false, locked: true }
    expect(currentSetupStep([done, running, done, locked])).toBe(1)
    expect(currentSetupStep([done, done, running, locked])).toBe(2)
    expect(currentSetupStep([done, done, done, todo])).toBe(3)
  })
})
