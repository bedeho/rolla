// With reduced motion on, a chart's labels are measured right after they are styled. Any transition
// that covers every element, however short, still gives their old size then, and the chart comes out
// many times too wide.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reduced motion', () => {
  it.each(['src/renderer/src/feedback.css', 'site/styles.css'])('switches transitions off, not just shorter, in %s', file => {
    const css = readFileSync(file, 'utf8')
    const durations = [...css.matchAll(/transition-duration:\s*([\d.]+)m?s\s*!important/g)].map(match => Number(match[1]))
    expect(durations.length).toBeGreaterThan(0)
    expect(durations.every(duration => duration === 0)).toBe(true)
  })
})
