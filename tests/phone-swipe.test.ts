// Swiping the phone player's picture to the next chapter or the one before: what the finger does.
import { describe, expect, it } from 'vitest'
import { speedOf, swipeable, swipeEnd, type Step } from '../phone/src/swipe'

const WIDTH = 400
/** An element as far as a swipe needs one. Its glide ends when `arrive` is called. */
const fakeElement = () => {
  const glides: Array<{ onfinish: (() => void) | null; cancel(): void }> = []
  const element = Object.assign(new EventTarget(), {
    clientWidth: WIDTH, style: { translate: '' }, glides,
    setPointerCapture: () => undefined,
    animate: () => { const glide = { onfinish: null, cancel: () => undefined }; glides.push(glide); return glide },
  })
  return element as unknown as HTMLElement & { glides: typeof glides }
}
const setUp = (sides: { before?: boolean; after?: boolean } = { before: true, after: true }, calm = false) => {
  const surface = fakeElement(), picture = fakeElement()
  const before = sides.before ? fakeElement() : null, after = sides.after ? fakeElement() : null
  const ends: Step[] = []
  let drawn = 0
  const swipe = swipeable(surface, { calm: () => calm, starts: () => true, cards: () => { drawn++; return { out: [picture], before, after } }, end: step => { ends.push(step) } })
  let at = 1000
  const send = (type: string, x: number, y = 100) => {
    const event = new Event(type, { cancelable: true })
    for (const [key, value] of Object.entries({ timeStamp: at, clientX: x, clientY: y, pointerId: 1, isPrimary: true })) Object.defineProperty(event, key, { value })
    surface.dispatchEvent(event)
    return event
  }
  /** Down at the first place, through the others `ms` apart, and up at the last after `rest` ms. */
  const drag = (places: number[], { ms = 16, rest = 10, up = true } = {}) => {
    send('pointerdown', places[0])
    for (const x of places.slice(1)) { at += ms; send('pointermove', x) }
    at += rest
    if (up) send('pointerup', places.at(-1)!)
  }
  return { surface, picture, before, after, ends, drag, send, swipe, drawn: () => drawn, arrive: () => picture.glides.at(-1)?.onfinish?.() }
}

describe('where a swipe ends', () => {
  it('goes by the direction of a flick, however short', () => {
    expect(swipeEnd(-40, -0.8, WIDTH)).toBe(1)
    expect(swipeEnd(40, 0.8, WIDTH)).toBe(-1)
  })
  it('stays when flicked back the way it came', () => {
    expect(swipeEnd(-300, 0.8, WIDTH)).toBe(0)
    expect(swipeEnd(300, -0.8, WIDTH)).toBe(0)
  })
  it('goes by how far it came when let go slowly', () => {
    expect(swipeEnd(-100, -0.05, WIDTH)).toBe(0)
    expect(swipeEnd(-150, 0, WIDTH)).toBe(1)
    expect(swipeEnd(150, 0, WIDTH)).toBe(-1)
  })
  it('knows a finger that had stopped from one that was still moving', () => {
    const trail = [{ x: 300, at: 0 }, { x: 260, at: 50 }]
    expect(speedOf(trail, 80)).toBeCloseTo(-0.8)
    expect(speedOf(trail, 200)).toBe(0)
    expect(speedOf([], 0)).toBe(0)
    expect(speedOf([{ x: 300, at: 0 }], 10)).toBe(0)
  })
})

describe('a finger across the picture', () => {
  it('moves this card out and the next one in beside it, both with the finger', () => {
    const { drag, picture, before, after, ends } = setUp()
    drag([300, 280, 192], { up: false })
    expect(picture.style.translate).toBe('-100px')
    expect(after!.style.translate).toBe(`${WIDTH + 16 - 100}px`)
    expect(before!.style.translate).toBe(`${-WIDTH - 16 - 100}px`)
    expect(ends).toEqual([])
  })
  it('ends on the next card or the one before, once the card has come in', () => {
    const { drag, ends, arrive, picture, after } = setUp()
    drag([300, 280, 260, 240])
    expect(ends).toEqual([])
    arrive()
    expect(ends).toEqual([1])
    expect([picture.style.translate, after!.style.translate]).toEqual(['', ''])
    drag([100, 120, 140, 160])
    arrive()
    expect(ends).toEqual([1, -1])
  })
  it('gives way only a little with no card on that side, and goes back', () => {
    const { drag, send, picture, after } = setUp({ before: true })
    drag([300, 280, 192], { up: false })
    expect(after).toBeNull()
    expect(picture.style.translate).toBe('-25px')
    send('pointermove', 408)
    expect(picture.style.translate).toBe('116px')
  })
  it('leaves scrolling the page alone', () => {
    const { send, drawn, ends } = setUp()
    send('pointerdown', 300, 100)
    send('pointermove', 295, 130)
    send('pointermove', 200, 140)
    expect(send('touchmove', 200).defaultPrevented).toBe(false)
    send('pointerup', 200, 140)
    expect([drawn(), ends]).toEqual([0, []])
  })
  it('keeps the page from scrolling once it is a swipe, and is no tap', () => {
    const { surface, drag, send } = setUp()
    let taps = 0
    surface.addEventListener('click', () => { taps++ })
    send('click', 280)
    expect(taps).toBe(1)
    drag([300, 280], { up: false })
    expect(send('touchmove', 280).defaultPrevented).toBe(true)
    send('pointerup', 280)
    send('click', 280)
    expect(taps).toBe(1)
  })
  it('is there at once for a second finger that is quicker than the cards', () => {
    const { drag, ends, arrive } = setUp()
    drag([300, 280, 260, 240])
    drag([300, 280, 260, 240])
    expect(ends).toEqual([1])
    arrive()
    expect(ends).toEqual([1, 1])
  })
  it('goes back when the phone takes the finger, or something else takes over', () => {
    const { drag, send, swipe, ends, arrive, picture } = setUp()
    drag([300, 280, 100], { up: false })
    send('pointercancel', 0)
    arrive()
    expect(ends).toEqual([0])
    drag([300, 280, 260, 240])
    swipe.cancel()
    expect(ends).toEqual([0, 0])
    expect(picture.style.translate).toBe('')
  })
  it('doesn’t glide when less motion is asked for', () => {
    const { drag, ends, picture } = setUp({ before: true, after: true }, true)
    drag([300, 280, 260, 240])
    expect(ends).toEqual([1])
    expect(picture.glides).toEqual([])
  })
})
