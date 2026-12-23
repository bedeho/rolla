// Pinching a chart: two fingers on a touch screen, a trackpad's pinch as Chrome and Firefox send it
// (a wheel with Ctrl held), and as Safari on a Mac does (events of its own).
import { describe, expect, it } from 'vitest'
import { onPinch, type Pinch, wheelRatio } from '../src/renderer/src/pinch'
import { zoomInPlaceLimits } from '../src/renderer/src/zoom-in-place'

const setUp = () => {
  const element = new EventTarget()
  const pinches: Pinch[] = []
  const stop = onPinch(element as HTMLElement, pinch => { pinches.push(pinch) })
  const send = (type: string, values: object) => {
    const event = Object.assign(new Event(type, { cancelable: true }), values)
    element.dispatchEvent(event)
    return event
  }
  const touch = (type: string, ...at: Array<[number, number]>) => send(type, { touches: at.map(([clientX, clientY]) => ({ clientX, clientY })) })
  const zoomed = () => pinches.reduce((zoom, { ratio }) => zoom * ratio, 1)
  return { pinches, stop, send, touch, zoomed }
}
const wheel = { deltaX: 0, deltaMode: 0, clientX: 50, clientY: 60 }

describe('a pinch with two fingers', () => {
  it('zooms by how much further apart they are, around their middle', () => {
    const { pinches, touch, zoomed } = setUp()
    touch('touchstart', [100, 100])
    touch('touchstart', [100, 100], [200, 100])
    expect(touch('touchmove', [75, 100], [225, 100]).defaultPrevented).toBe(true)
    touch('touchmove', [50, 120], [250, 120])
    expect(zoomed()).toBeCloseTo(2)
    expect(pinches.map(({ starts }) => starts)).toEqual([true, false])
    expect(pinches.at(-1)).toMatchObject({ x: 150, y: 120 })
  })
  it('leaves one finger to scroll the page', () => {
    const { pinches, touch } = setUp()
    touch('touchstart', [100, 100])
    expect(touch('touchmove', [100, 40]).defaultPrevented).toBe(false)
    expect(pinches).toEqual([])
  })
  it('goes on with the finger that is left, without a jump, and ends with it', () => {
    const { pinches, touch } = setUp()
    touch('touchstart', [100, 100], [200, 100])
    touch('touchmove', [90, 100], [210, 100])
    touch('touchend', [210, 100])
    touch('touchmove', [215, 105])
    expect(pinches.at(-1)).toEqual({ starts: true, ratio: 1, x: 215, y: 105 })
    touch('touchend')
    touch('touchstart', [100, 100])
    touch('touchmove', [100, 40])
    expect(pinches).toHaveLength(2)
  })
})

describe('a pinch on a trackpad', () => {
  it('is told from scrolling', () => {
    const { pinches, send } = setUp()
    expect(send('wheel', { ...wheel, deltaY: -10, ctrlKey: false }).defaultPrevented).toBe(false)
    expect(pinches).toEqual([])
    expect(send('wheel', { ...wheel, deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(true)
    expect(pinches[0].ratio).toBeGreaterThan(1)
  })
  it('comes back to where it was, and a notch of a mouse wheel is one small step', () => {
    expect(wheelRatio({ deltaY: -7, deltaMode: 0 }) * wheelRatio({ deltaY: 7, deltaMode: 0 })).toBeCloseTo(1)
    expect(wheelRatio({ deltaY: -120, deltaMode: 0 })).toBeLessThan(1.3)
    expect(wheelRatio({ deltaY: 3, deltaMode: 1 })).toBeGreaterThan(0.75)
  })
  it('is understood from Safari, once: on an iPhone the touches have said it already', () => {
    const { pinches, send, touch, zoomed } = setUp()
    send('gesturestart', { scale: 1, clientX: 50, clientY: 60 })
    send('gesturechange', { scale: 1.5, clientX: 50, clientY: 60 })
    expect(send('gesturechange', { scale: 3, clientX: 50, clientY: 60 }).defaultPrevented).toBe(true)
    expect(zoomed()).toBeCloseTo(3)
    const before = pinches.length
    touch('touchstart', [100, 100], [200, 100])
    expect(send('gesturestart', { scale: 1, clientX: 50, clientY: 60 }).defaultPrevented).toBe(true)
    send('gesturechange', { scale: 2, clientX: 50, clientY: 60 })
    expect(pinches).toHaveLength(before)
  })
  it('is no longer answered once stopped', () => {
    const { pinches, stop, send } = setUp()
    stop()
    expect(send('wheel', { ...wheel, deltaY: -10, ctrlKey: true }).defaultPrevented).toBe(false)
    expect(pinches).toEqual([])
  })
})

describe('a chart zoomed on the page', () => {
  it('gets no smaller than fits across, which on a phone is smaller than it starts', () => {
    expect(zoomInPlaceLimits(1166, 1166, 8)).toEqual({ min: 1, max: 8 })
    expect(zoomInPlaceLimits(500, 1166, 8).min).toBe(1)
    expect(zoomInPlaceLimits(900, 315, 8).min).toBeCloseTo(0.35)
  })
})
