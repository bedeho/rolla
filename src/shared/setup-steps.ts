// Which step Get started (setup-checklist.tsx) puts in front of the person.
export interface SetupProgress {
  done: boolean
  /** It goes on by itself, so there is nothing to do but wait. */
  running?: boolean
  /** Put off with "Not now". */
  putOff?: boolean
  /** Cannot be done before the steps above it are. */
  locked?: boolean
}

/**
 * The step to do now: the first with something to do, else one that is running, else -1. A step put
 * off stays undone and is counted so, but never holds up the others.
 */
export function currentSetupStep(steps: readonly SetupProgress[]): number {
  const open = (step: SetupProgress) => !step.done && !step.putOff && !step.locked
  const waiting = steps.findIndex(step => open(step) && !step.running)
  return waiting >= 0 ? waiting : steps.findIndex(open)
}
