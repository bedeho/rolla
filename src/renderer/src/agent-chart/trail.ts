// The way through a chart to what is on show: Escape goes back along it one step at a time.
import type { Place } from "./canvas";
import type { View } from "./topics";

/** What is on show: all or some of the chart, or the choice of where to start. */
export type At = View | { of: "starts" };
export interface Step {
  at: At;
  /** The groups that were turned then. */
  turned: ReadonlySet<string>;
  /** Where the drawing was, if it was on show. */
  place: Place | null;
}

export const sameAt = (one: At, other: At): boolean => one.of === other.of && ("id" in one ? one.id : null) === ("id" in other ? other.id : null);

/** The way with its groups forgotten, once all of them are opened or closed: a step that only turned a group is then no step. */
export function withoutTurns(trail: readonly Step[], now: At): Step[] {
  return trail.filter((step, index) => !sameAt(step.at, trail[index + 1]?.at ?? now)).map((step) => ({ ...step, turned: new Set<string>() }));
}
