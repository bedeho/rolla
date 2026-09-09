import { describe, expect, it } from 'vitest'
import { normalizeSrt } from '../src/main/media'

describe('normalizeSrt', () => {
  it('preserves timestamped subtitle text and strips markup', () => {
    expect(normalizeSrt('1\n00:00:01,250 --> 00:00:03,500\n<font>Control the wrist</font>\n\n2\n00:00:04,000 --> 00:00:05,000\nThen step over')).toEqual([
      { startMs: 1250, endMs: 3500, text: 'Control the wrist', language: null },
      { startMs: 4000, endMs: 5000, text: 'Then step over', language: null }
    ])
  })
})
