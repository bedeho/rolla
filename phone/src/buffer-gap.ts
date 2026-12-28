// Video that starts, or carries on, just after the moment that plays. x264 on the computer shows its first
// picture two frames late: next to nothing at 24 frames a second or more, but 0.2 s at 10. An iPhone waits
// for a picture at the very moment it was sent to, so past its own allowance (0.083 s) it can wait for good.

/** Gaps up to this many seconds are left to the phone, which plays across them. */
const PHONE_CROSSES = 0.08
/** A longer gap is not late pictures: that video is still on its way. */
const LONGEST = 1

/** Where to go on from when nothing is buffered at `time` but there is just after it; null when there is no such gap. */
export function pastGap(buffered: Pick<TimeRanges, 'length' | 'start' | 'end'>, time: number): number | null {
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i)
    if (start <= time) { if (buffered.end(i) > time + 0.05) return null; continue }
    return start - time > PHONE_CROSSES && start - time <= LONGEST ? start : null
  }
  return null
}
