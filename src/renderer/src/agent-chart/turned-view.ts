// Where a chart is looked at from as one of its groups is opened or closed, so that the group stays in sight.
import type { Camera } from "./camera";
import type { Box, Point } from "./layout";
import type { Room } from "./spread";

/** An opened group is looked at on its own, unless the whole chart is drawn almost as large as it would be. */
const ALMOST = 0.85;
export const showsWhole = (whole: Camera, group: Camera): boolean => whole.z >= group.z * ALMOST;

/** The middle, in the window, of what can be seen of a box. */
export function middleSeen(box: Box, { x, y, z }: Camera, { w, h }: Room): Point {
  const middle = (from: number, to: number, room: number) => (Math.min(room, Math.max(0, from)) + Math.min(room, Math.max(0, to))) / 2;
  return [middle(box.x * z + x, (box.x + box.w) * z + x, w), middle(box.y * z + y, (box.y + box.h) * z + y, h)];
}

/** Looks from this far away, with the middle of the box at this point in the window. */
export const holding = (box: Box, [x, y]: Point, z: number): Camera => ({ z, x: x - (box.x + box.w / 2) * z, y: y - (box.y + box.h / 2) * z });

/** The closest point to this one where a box of this size is in the window with all of itself, or in its middle if it is too large. */
export function wholeAt([x, y]: Point, box: Box, z: number, { w, h }: Room, margin: number): Point {
  const near = (at: number, half: number, room: number) => (2 * (half + margin) > room ? room / 2 : Math.min(room - margin - half, Math.max(margin + half, at)));
  return [near(x, (box.w * z) / 2, w), near(y, (box.h * z) / 2, h)];
}
