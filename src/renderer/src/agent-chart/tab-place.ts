/** Room kept between a group's name and an arrow beside it. */
const TAB_GAP = 8;

/**
 * Where a tab `width` wide goes along a frame's top edge: as near `from` as it can be without an arrow
 * going behind it, or, with no such place before `to`, where the fewest do. `arrows` are the
 * stretches of the edge that arrows cross.
 */
export function clearTabPlace(from: number, to: number, width: number, arrows: Array<[left: number, right: number]>): number {
  const near = TAB_GAP / 2;
  const behind = (x: number) => arrows.filter(([left, right]) => right > x - near && left < x + width + near).length;
  const places = [from, ...arrows.map(([, right]) => right + TAB_GAP).filter((x) => x > from && x + width <= to)].sort((a, b) => a - b);
  return places.reduce((best, x) => (behind(x) < behind(best) ? x : best));
}
