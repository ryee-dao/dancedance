/**
 * Camera scoring's side marks: "which of my arms / legs is that?" at a glance.
 *
 * The dancer wears a band at each wrist and ankle in a fixed colour per side
 * of the body, and the player's shape in the You tile has its hands and feet
 * in the same two colours (ui/camera/draw.ts drawSideEnds), so the rule is
 * "match the colours". The coach is a mirror (body.ts): its R joints are the
 * player's right and stand on the screen right, as the player's right does in
 * the mirrored You tile. The colour belongs to the body side, not to the
 * screen side: a dancer turned away has its R band on the screen left, and
 * the player's right hand keeps that same colour.
 *
 * The two colours differ strongly in lightness (light lime, dark violet), so
 * they stay apart for red-green and blue-yellow colour blindness, and are far
 * from the wrong-part red-orange (cue.ts WRONG_COLOR), the players' orange
 * and blue (duoRenderer PLAYER_COLORS) and the looks' pink / teal clothes.
 *
 * Plain strokes over the drawn figure in every tier (like cueDraw.ts): one
 * dark edge stroke under all the bands, then one stroke per colour. Bands on
 * a part hidden behind the body or the other limb are left out. Nothing is
 * allocated per frame; no shadows or filters.
 */

import { depthScale } from './styles';
import { J, type Skeleton } from './skeleton';
import type { JointSource } from './cueDraw';

/** The player's right side (the coach's R joints; the screen right when facing the viewer): light lime. */
export const SIDE_RIGHT = '#e4ff3d';
/** The player's left side: dark violet. */
export const SIDE_LEFT = '#8040ff';
/** The dark edge round each band (the stage's outline colour). */
export const SIDE_EDGE = '#120e1f';

/** Band size (figure units, × the joint's depth scale): along the limb, across it, and the edge. */
export const WRIST_FROM = 0.012;
export const WRIST_LEN = 0.034;
export const ANKLE_FROM = 0.035;
export const ANKLE_LEN = 0.034;
/** Band width and its dark edge (× scale): one width for all four, so the edge is one stroke. */
export const BAND_W = 0.08;
export const EDGE = 0.008;

/** The bands: [tip joint, joint toward the body, from, length, arm?] for right wrist, left wrist, right ankle, left ankle. */
const BANDS: readonly (readonly [number, number, number, number, boolean])[] = [
  [J.HA_R, J.EL_R, WRIST_FROM, WRIST_LEN, true],
  [J.HA_L, J.EL_L, WRIST_FROM, WRIST_LEN, true],
  [J.AN_R, J.KN_R, ANKLE_FROM, ANKLE_LEN, false],
  [J.AN_L, J.KN_L, ANKLE_FROM, ANKLE_LEN, false],
];

/** Per band, this frame: shown, and the band's ends (screen px). */
const SHOW = new Uint8Array(4);
const SEG = new Float64Array(4 * 4);

/** Distance (px) from (x, y) to the segment a..b. */
function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 1e-9 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/** The torso's corners, round. */
const TORSO_Q = [J.SH_R, J.SH_L, J.HIP_L, J.HIP_R] as const;

/** Is (x, y) inside the torso's screen quad (shoulders, hips)? */
function inTorso(fig: JointSource, x: number, y: number): boolean {
    let inside = false;
  for (let i = 0, k = 3; i < 4; k = i++) {
    const xi = fig.jx(TORSO_Q[i]), yi = fig.jy(TORSO_Q[i]), xk = fig.jx(TORSO_Q[k]), yk = fig.jy(TORSO_Q[k]);
    if (yi > y !== yk > y && x < ((xk - xi) * (y - yi)) / (yk - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Mean depth (toward the viewer +) of joints a and b. */
const zOf = (p: Float64Array, a: number, b: number) => (p[a * 3 + 2] + p[b * 3 + 2]) * 0.5;

/**
 * The side bands on a figure drawn at `scale` (screen px: the context's
 * transform is reset). Call after drawing the figure (and its cue), with its
 * joints still projected.
 */
export function drawSideMarks(c: CanvasRenderingContext2D, fig: JointSource, sk: Skeleton, scale: number, alpha = 1): void {
  if (!(alpha > 0.01)) return;
  const p = sk.p;
  for (let i = 0; i < 4; i++) {
    const [tip, root, from, len, arm] = BANDS[i];
    const tx = fig.jx(tip), ty = fig.jy(tip), rx = fig.jx(root), ry = fig.jy(root);
    const d = Math.hypot(rx - tx, ry - ty);
    const s = scale * depthScale(p[tip * 3 + 2]);
    SHOW[i] = 0;
    if (d < 1e-6) continue;
    const ux = (rx - tx) / d, uy = (ry - ty) / d;
    // Never past the joint toward the body (a forearm pointing at the viewer is short on screen).
    const a = Math.min(from * s, d * 0.5), b = Math.min((from + len) * s, d * 0.9);
    if (b - a < 1) continue;
    const o = i * 4;
    SEG[o] = tx + ux * a;
    SEG[o + 1] = ty + uy * a;
    SEG[o + 2] = tx + ux * b;
    SEG[o + 3] = ty + uy * b;
    const mx = (SEG[o] + SEG[o + 2]) * 0.5, my = (SEG[o + 1] + SEG[o + 3]) * 0.5;
    const z = zOf(p, tip, root);
    // Behind the body: an arm drawn behind the torso (the looks put it there below this depth) over the torso.
    if (arm && z < -0.04 && inTorso(fig, mx, my)) continue;
    // Behind the other arm / leg: that limb's lower part is in front and covers the band.
    const other = BANDS[i ^ 1];
    if (zOf(p, other[0], other[1]) > z + 0.05) {
      const oa = other[0], ob = other[1];
      const half = (arm ? 0.035 : 0.045) * scale * depthScale(p[oa * 3 + 2]);
      if (segDist(mx, my, fig.jx(oa), fig.jy(oa), fig.jx(ob), fig.jy(ob)) < half) continue;
    }
    SHOW[i] = 1;
  }
  if (!(SHOW[0] | SHOW[1] | SHOW[2] | SHOW[3])) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const a0 = c.globalAlpha;
  c.globalAlpha = a0 * alpha;
  c.lineCap = 'butt';
  // The dark edge under every band at once (a little longer and wider), then each side's colour.
  c.strokeStyle = SIDE_EDGE;
  c.lineWidth = (BAND_W + 2 * EDGE) * scale;
  c.beginPath();
  for (let i = 0; i < 4; i++) if (SHOW[i]) addBand(c, i, EDGE * scale);
  c.stroke();
  c.lineWidth = BAND_W * scale;
  for (let side = 0; side < 2; side++) {
    // Bands 0 / 2 are the right side's, 1 / 3 the left's.
    if (!(SHOW[side] | SHOW[side + 2])) continue;
    c.strokeStyle = side === 0 ? SIDE_RIGHT : SIDE_LEFT;
    c.beginPath();
    if (SHOW[side]) addBand(c, side, 0);
    if (SHOW[side + 2]) addBand(c, side + 2, 0);
    c.stroke();
  }
  c.globalAlpha = a0;
}

/** Band i added to the current path, `e` px longer at each end. */
function addBand(c: CanvasRenderingContext2D, i: number, e: number): void {
  const o = i * 4;
  const dx = SEG[o + 2] - SEG[o], dy = SEG[o + 3] - SEG[o + 1];
  const d = Math.hypot(dx, dy) || 1;
  c.moveTo(SEG[o] - (dx / d) * e, SEG[o + 1] - (dy / d) * e);
  c.lineTo(SEG[o + 2] + (dx / d) * e, SEG[o + 3] + (dy / d) * e);
}
