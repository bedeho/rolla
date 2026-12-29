import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasLayouts, storeChartLayout, storedChartLayout } from '../src/renderer/src/chart-layout'

const storage = () => {
  const kept = new Map<string, string>()
  return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
}

describe('how charts are laid out', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is Dagre until the reader picks ELK, and is remembered', () => {
    vi.stubGlobal('window', { localStorage: storage() })
    expect(storedChartLayout()).toBe('dagre')
    storeChartLayout('elk')
    expect(storedChartLayout()).toBe('elk')
    storeChartLayout('dagre')
    expect(storedChartLayout()).toBe('dagre')
  })
  it('falls back to Dagre where nothing can be remembered', () => {
    const blocked = () => { throw new Error('blocked') }
    vi.stubGlobal('window', { localStorage: { getItem: blocked, setItem: blocked } })
    expect(() => storeChartLayout('elk')).not.toThrow()
    expect(storedChartLayout()).toBe('dagre')
  })
  it('can be chosen for flow charts only', () => {
    expect(hasLayouts('flowchart TD\n  A --> B')).toBe(true)
    expect(hasLayouts('---\ntitle: Guard\n---\ngraph TB\n  A --> B')).toBe(true)
    expect(hasLayouts('sequenceDiagram\n  A->>B: graph')).toBe(false)
  })
  it('keeps ELK’s licence in the app, and its unbundled code out of it', () => {
    const files = readFileSync('electron-builder.yml', 'utf8')
    for (const [name, code] of [['elkjs', 'lib'], ['@mermaid-js/layout-elk', 'dist']]) {
      expect(files).toContain(`'!node_modules/${name}/${code}/**'`)
      expect(files).not.toContain(`'!node_modules/${name}/**'`)
    }
    expect(readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')).toContain('node_modules/elkjs')
  })
})
