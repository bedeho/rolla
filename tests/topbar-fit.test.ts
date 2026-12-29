import { afterEach, describe, expect, it, vi } from 'vitest'
import { overflowsTopbar } from '../src/renderer/src/topbar-fit'

/** A top bar 1350 px wide whose last item ends at `lastRight`. */
function bar(lastRight: number, paddingRight: number): HTMLElement {
  vi.stubGlobal('getComputedStyle', () => ({ paddingRight: `${paddingRight}px` }))
  const item = (right: number) => ({ getBoundingClientRect: () => ({ right }) })
  // scrollWidth as a browser gives it: contents inside the padding do not make it grow.
  return { ...item(1350), children: [item(600), item(lastRight)], clientWidth: 1350, scrollWidth: Math.max(1350, lastRight) } as unknown as HTMLElement
}

describe('whether the top bar is too full', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('counts contents under the Windows window buttons as too wide, though they are inside the bar', () => {
    expect(overflowsTopbar(bar(1225, 154))).toBe(true)
  })
  it('lets contents end exactly where the room for the window buttons starts', () => {
    expect(overflowsTopbar(bar(1196, 154))).toBe(false)
    expect(overflowsTopbar(bar(1196.3, 154))).toBe(false)
  })
  it('counts contents past the bar itself as too wide', () => {
    expect(overflowsTopbar(bar(1400, 24))).toBe(true)
  })
})
