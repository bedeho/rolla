// A swipe across the player's picture, which moves with the finger: this card goes out as the next
// one, or the one before it, comes in beside it. Here is what the finger does; what is on the cards
// and what plays afterwards is the player's (app.ts).

/** -1: the one before. 1: the next one. 0: none, it stays. */
export type Step = -1 | 0 | 1

/** Black between two cards. */
const GAP = 16
/** How far a finger moves before it is a swipe, or a scroll of the page. */
const SLOP = 8
/** Pixels a millisecond from which letting go is a flick, whose direction decides. */
const FLICK = 0.3
/** Let go more slowly, it is how much of the width was crossed. */
const SHARE = 0.35
/** With no card on that side, the picture gives way only a little. */
const PULL = 0.25
/** How fast the finger was, from its last moves. There is always a moment between those and letting go; longer, it had stopped. */
const TRAIL_MS = 100
const STOPPED_MS = 60

/** Where a swipe ends that has come `across` pixels (to the left below zero) and is let go at `speed`. */
export function swipeEnd(across: number, speed: number, width: number): Step {
  if (across === 0) return 0
  const step = across < 0 ? 1 : -1
  // Flicked back the way it came: a change of mind.
  if (Math.abs(speed) >= FLICK) return Math.sign(speed) === Math.sign(across) ? step : 0
  return Math.abs(across) >= width * SHARE ? step : 0
}

export type Trail = Array<{ x: number; at: number }>
/** Pixels a millisecond, to the left below zero, for a finger let go at `now`. */
export function speedOf(trail: Trail, now: number): number {
  const first = trail[0], last = trail.at(-1)
  return !first || !last || last.at <= first.at || now - last.at > STOPPED_MS ? 0 : (last.x - first.x) / (last.at - first.at)
}

export interface SwipeCards {
  /** What makes up the card that goes out. */
  out: HTMLElement[]
  /** The cards at its sides, where there are any. */
  before: HTMLElement | null
  after: HTMLElement | null
}
export interface SwipeOptions {
  /** Whether a finger put down here may swipe. */
  starts(event: PointerEvent): boolean
  /** A swipe has begun: the cards for it, already on the page. */
  cards(): SwipeCards
  /** It has come to rest. `step` is also given when there was no card on that side. */
  end(step: Step): void
  /** Less motion was asked for: the cards still follow the finger, but don't glide on after it. */
  calm(): boolean
}

/** Lets a finger swipe over `surface`, which stays where it is itself. `cancel` puts everything back, for when something else takes over. */
export function swipeable(surface: HTMLElement, options: SwipeOptions): { cancel(): void } {
  let touch: { id: number; x: number; y: number } | null = null
  let trail: Trail = []
  let cards: SwipeCards | null = null
  let width = 0
  let across = 0
  let swipedAt = -Infinity
  /** Ends the glide after the finger let go, where it was going. */
  let land: (() => void) | null = null
  let gliding: Animation[] = []

  /** Every element with where it is while the card that goes out is at 0. */
  const places = (): Array<[element: HTMLElement, at: number]> => [
    ...cards!.out.map((element): [HTMLElement, number] => [element, 0]),
    ...(cards!.before ? [[cards!.before, -width - GAP] as [HTMLElement, number]] : []),
    ...(cards!.after ? [[cards!.after, width + GAP] as [HTMLElement, number]] : []),
  ]
  const move = (to: number) => {
    across = to
    for (const [element, at] of places()) element.style.translate = `${at + to}px`
  }
  const finish = (step: Step) => {
    const settled = places()
    cards = null
    land = null
    touch = null
    // The card that came in stays where it now is, and what went out is in place again behind it.
    for (const [element] of settled) element.style.translate = ''
    for (const animation of gliding) animation.cancel()
    gliding = []
    options.end(step)
  }
  const letGo = (step: Step, speed: number) => {
    const card = step === 1 ? cards!.after : step === -1 ? cards!.before : null
    const goal = card ? -step * (width + GAP) : 0
    land = () => finish(step)
    if (options.calm() || goal === across) { land(); return }
    const duration = Math.min(300, Math.max(140, Math.abs(goal - across) / Math.max(1.2, Math.abs(speed))))
    gliding = places().map(([element, at]) => element.animate(
      [{ translate: `${at + across}px` }, { translate: `${at + goal}px` }],
      { duration, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'forwards' }))
    gliding[0].onfinish = () => land?.()
  }

  surface.addEventListener('pointerdown', event => {
    if (cards && !land) return
    // A finger that is quicker than the cards: they are there at once.
    land?.()
    touch = event.isPrimary && options.starts(event) ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null
    trail = [{ x: event.clientX, at: event.timeStamp }]
  })
  surface.addEventListener('pointermove', event => {
    if (!touch || event.pointerId !== touch.id) return
    trail = [...trail.filter(({ at }) => event.timeStamp - at < TRAIL_MS), { x: event.clientX, at: event.timeStamp }]
    if (!cards) {
      const x = event.clientX - touch.x, y = event.clientY - touch.y
      if (Math.max(Math.abs(x), Math.abs(y)) < SLOP) return
      if (Math.abs(x) <= Math.abs(y)) { touch = null; return }
      // What the finger went down on may be drawn again meanwhile, and take the rest of the swipe with it.
      surface.setPointerCapture(event.pointerId)
      // From here on, so the picture doesn't jump to the finger.
      touch.x += Math.sign(x) * SLOP
      width = surface.clientWidth
      cards = options.cards()
    }
    const x = event.clientX - touch.x
    move(x * ((x < 0 ? cards.after : cards.before) ? 1 : PULL))
  })
  surface.addEventListener('pointerup', event => {
    if (!touch || event.pointerId !== touch.id) return
    const { x } = touch
    touch = null
    if (!cards) return
    swipedAt = event.timeStamp
    const speed = speedOf(trail, event.timeStamp)
    letGo(swipeEnd(event.clientX - x, speed, width), speed)
  })
  // The phone took the finger for something of its own.
  surface.addEventListener('pointercancel', event => {
    if (!touch || event.pointerId !== touch.id) return
    touch = null
    if (cards) letGo(0, 0)
  })
  // The page doesn't scroll as well once it is a swipe.
  surface.addEventListener('touchmove', event => { if (cards && event.cancelable) event.preventDefault() }, { passive: false })
  // A swipe is not also a tap on what it ended over.
  surface.addEventListener('click', event => { if (event.timeStamp - swipedAt < 400) event.stopImmediatePropagation() }, true)

  return { cancel: () => { if (cards) finish(0) } }
}
