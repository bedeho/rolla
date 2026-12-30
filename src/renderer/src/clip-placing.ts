// Where a clip's player opens beside what it was started from in a chart, and the line between the two.
import type { PlayerConnector } from "./video-players";

/** How wide a clip's player opens, in pixels. */
const PLAYER_WIDTH = 420;

/**
 * A player opens beside the state it was started from, on the side with more room, so the line
 * between them is short and the rest of the chart stays in view. It stays inside the conversation
 * (the whole window in the full-screen view), never over the list of analyses.
 */
export function placePlayer(card: DOMRect | undefined, pane: DOMRect | null | undefined, open: number): { x: number; y: number; width: number } {
  const bounds = {
    left: (pane?.left ?? 0) + 16,
    right: (pane?.right ?? window.innerWidth) - 16,
    top: (pane?.top ?? 64) + 8,
    bottom: window.innerHeight - 18,
  };
  const width = Math.min(PLAYER_WIDTH, bounds.right - bounds.left);
  // Roughly the player's height at that width: header, a 16:9 video and the footer.
  const height = Math.round((width * 9) / 16) + 96;
  const offset = open * 30;
  const within = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  if (!card) return { x: within(bounds.left + 64 + offset, bounds.left, bounds.right - width), y: within(bounds.top + 20 + offset, bounds.top, bounds.bottom - height), width };
  const gap = 56;
  const right = card.right + gap;
  const left = card.left - gap - width;
  const fitsRight = right + width <= bounds.right;
  const fitsLeft = left >= bounds.left;
  if (fitsRight || fitsLeft) {
    const roomRight = bounds.right - card.right;
    const roomLeft = card.left - bounds.left;
    return { x: fitsRight && (!fitsLeft || roomRight >= roomLeft) ? right : left, y: within(card.top + card.height / 2 - height / 2, bounds.top, bounds.bottom - height), width };
  }
  // No room on either side: under the state, or over it when there is more room there.
  const below = card.bottom + gap;
  return {
    x: within(card.left + card.width / 2 - width / 2, bounds.left, bounds.right - width),
    y: below + height <= bounds.bottom || card.top - bounds.top < bounds.bottom - card.bottom
      ? within(below, bounds.top, bounds.bottom - height)
      : within(card.top - gap - height, bounds.top, bounds.bottom - height),
    width,
  };
}

/** The line from a player to the state it was opened from. */
export function connectPlayer(id: string, stateBox: DOMRect, playerBox: DOMRect): PlayerConnector {
  const stateCenter = { x: stateBox.left + stateBox.width / 2, y: stateBox.top + stateBox.height / 2 };
  const playerCenter = { x: playerBox.left + playerBox.width / 2, y: playerBox.top + playerBox.height / 2 };
  // A player over or under its state is joined top to bottom; beside it, side to side.
  if (playerBox.left < stateBox.right && playerBox.right > stateBox.left) {
    const above = playerCenter.y < stateCenter.y;
    const x = Math.max(playerBox.left + 24, Math.min(stateCenter.x, playerBox.right - 24));
    const from = { x, y: above ? playerBox.bottom : playerBox.top };
    const to = { x: Math.max(stateBox.left + 12, Math.min(x, stateBox.right - 12)), y: above ? stateBox.top : stateBox.bottom };
    const bend = Math.max(18, Math.abs(to.y - from.y) * 0.45) * (to.y > from.y ? 1 : -1);
    return { id, path: `M ${from.x} ${from.y} C ${from.x} ${from.y + bend}, ${to.x} ${to.y - bend}, ${to.x} ${to.y}`, end: to };
  }
  const from = {
    x: playerCenter.x < stateCenter.x ? playerBox.right : playerBox.left,
    y: Math.max(playerBox.top + 28, Math.min(playerCenter.y, playerBox.bottom - 18)),
  };
  const to = {
    x: playerCenter.x < stateCenter.x ? stateBox.left : stateBox.right,
    y: Math.max(stateBox.top + 12, Math.min(playerCenter.y, stateBox.bottom - 12)),
  };
  const bend = Math.max(36, Math.abs(to.x - from.x) * 0.45);
  return {
    id,
    path: `M ${from.x} ${from.y} C ${from.x + (to.x > from.x ? bend : -bend)} ${from.y}, ${to.x + (to.x > from.x ? -bend : bend)} ${to.y}, ${to.x} ${to.y}`,
    end: to,
  };
}
