import { describe, expect, it } from 'vitest'
import { pastGap } from '../phone/src/buffer-gap'

const ranges = (...list: Array<[number, number]>) => ({ length: list.length, start: (i: number) => list[i][0], end: (i: number) => list[i][1] })

describe('a gap in front of the video that has arrived', () => {
  it('goes to where the video starts when that is just after the moment asked for', () => {
    expect(pastGap(ranges([8.483999633789063, 35.18]), 8.284)).toBe(8.483999633789063)
    expect(pastGap(ranges([0.2, 1]), 0)).toBe(0.2)
  })

  it('leaves the few hundredths a phone plays across by itself', () => {
    expect(pastGap(ranges([10 + 2 / 30, 20]), 10)).toBeNull()
  })

  it('waits for video that is still on its way', () => {
    expect(pastGap(ranges(), 8)).toBeNull()
    expect(pastGap(ranges([2, 6]), 8)).toBeNull()
    expect(pastGap(ranges([20, 30]), 8)).toBeNull()
  })

  it('stays where there is video, and crosses to the next stretch at the end of one', () => {
    expect(pastGap(ranges([5, 9], [9.2, 20]), 7)).toBeNull()
    expect(pastGap(ranges([5, 9], [9.2, 20]), 9)).toBe(9.2)
    expect(pastGap(ranges([5, 9], [9.2, 20]), 8.98)).toBe(9.2)
  })
})
