import type { Ctx2D } from '@/core/types';

/*
 * Shared by the sparkle effects over the frame and on an element, in a file of
 * its own so that each kind's drawing code downloads without the other's (D-180).
 */

/** A four-pointed glint: the shape people draw when they draw "sparkle". */
export function sparklePath(ctx: Ctx2D, x: number, y: number, r: number, turn: number): void {
  const c = Math.cos(turn);
  const sn = Math.sin(turn);
  const at = (dx: number, dy: number): [number, number] => [x + dx * c - dy * sn, y + dx * sn + dy * c];
  const pinch = r * 0.12;
  ctx.beginPath();
  const [x0, y0] = at(0, -r);
  ctx.moveTo(x0, y0);
  const points: [number, number][] = [[r, 0], [0, r], [-r, 0], [0, -r]];
  const pinches: [number, number][] = [[pinch, -pinch], [pinch, pinch], [-pinch, pinch], [-pinch, -pinch]];
  for (let i = 0; i < 4; i++) {
    const [cx, cy] = at(...(pinches[i] ?? [0, 0]));
    const [px, py] = at(...(points[i] ?? [0, 0]));
    ctx.quadraticCurveTo(cx, cy, px, py);
  }
  ctx.closePath();
}
