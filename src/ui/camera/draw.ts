/**
 * Drawing for the You tile: the player as a solid body shape built from the
 * tracked joints (never the camera picture), with the parts the cue finds
 * wrong coloured as on the dancer (core/camera/cue.ts, coach/cueDraw.ts).
 */

import { BJ, LIMBS, TORSO, torsoLength, type Body2D } from '../../core/camera/body';
import { WRONG_COLOR, WRONG_EDGE, WRONG_RIM } from '../../core/camera/cue';
import { SIDE_EDGE, SIDE_LEFT, SIDE_RIGHT } from '../../core/coach/sideMarks';

/** A region of body space (y up) shown in the tile. */
export interface ViewBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Mapper {
  k: number;
  ox: number;
  oy: number;
  x0: number;
  y0: number;
  h: number;
}

/** Fit a view box into a w × h tile (whole box visible, centred). */
export function mapper(v: ViewBox, w: number, h: number): Mapper {
  const k = Math.min(w / Math.max(1e-6, v.x1 - v.x0), h / Math.max(1e-6, v.y1 - v.y0));
  return { k, ox: (w - (v.x1 - v.x0) * k) / 2, oy: (h - (v.y1 - v.y0) * k) / 2, x0: v.x0, y0: v.y0, h };
}

const finiteBox = (b: ViewBox) => Number.isFinite(b.x0) && Number.isFinite(b.y0) && Number.isFinite(b.x1) && Number.isFinite(b.y1);

const px = (m: Mapper, x: number) => m.ox + (x - m.x0) * m.k;
const py = (m: Mapper, y: number) => m.h - m.oy - (y - m.y0) * m.k;

/** The view around the seen bodies (with room round them), or null when nobody is seen. */
export function bodiesBox(bodies: readonly (Body2D | null)[]): ViewBox | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of bodies) {
    if (!b) continue;
    for (let j = 0; j < b.x.length; j++) {
      if (!b.ok[j]) continue;
      const r = j === BJ.HEAD ? b.headR : 0;
      x0 = Math.min(x0, b.x[j] - r);
      x1 = Math.max(x1, b.x[j] + r);
      y0 = Math.min(y0, b.y[j] - r);
      y1 = Math.max(y1, b.y[j] + r);
    }
  }
  if (!Number.isFinite(x0)) return null;
  const pad = Math.max(x1 - x0, y1 - y0) * 0.12 + 0.02;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

/**
 * Ease a view box toward another (per frame): each edge moves out at
 * `grow` (a hand flung out isn't cut off by the tile's edge) and in at
 * `shrink` (default: the same; slower keeps the shape from pumping in and
 * out with every arm move). A target that isn't all numbers is ignored; a
 * box that isn't jumps to the target (a NaN never sticks).
 */
export function easeBox(cur: ViewBox, to: ViewBox, grow: number, shrink = grow): void {
  if (!finiteBox(to)) return;
  if (!finiteBox(cur)) {
    Object.assign(cur, { x0: to.x0, y0: to.y0, x1: to.x1, y1: to.y1 });
    return;
  }
  cur.x0 += (to.x0 - cur.x0) * (to.x0 < cur.x0 ? grow : shrink);
  cur.y0 += (to.y0 - cur.y0) * (to.y0 < cur.y0 ? grow : shrink);
  cur.x1 += (to.x1 - cur.x1) * (to.x1 > cur.x1 ? grow : shrink);
  cur.y1 += (to.y1 - cur.y1) * (to.y1 > cur.y1 ? grow : shrink);
}

function seg(c: CanvasRenderingContext2D, m: Mapper, b: Body2D, a: number, e: number, alpha?: Float64Array | null, base = 1): void {
  if (!b.ok[a] || !b.ok[e]) return;
  if (alpha) c.globalAlpha = base * Math.min(alpha[a], alpha[e]);
  c.beginPath();
  c.moveTo(px(m, b.x[a]), py(m, b.y[a]));
  c.lineTo(px(m, b.x[e]), py(m, b.y[e]));
  c.stroke();
}

/** The torso's corners, round in drawing order. */
const TORSO_JOINTS = [BJ.SH_L, BJ.SH_R, BJ.HIP_R, BJ.HIP_L] as const;

function torsoPath(c: CanvasRenderingContext2D, m: Mapper, b: Body2D): void {
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const j = TORSO_JOINTS[i];
    if (i) c.lineTo(px(m, b.x[j]), py(m, b.y[j]));
    else c.moveTo(px(m, b.x[j]), py(m, b.y[j]));
  }
  c.closePath();
}

const torsoShown = (b: Body2D) => !!(b.ok[BJ.SH_L] && b.ok[BJ.SH_R] && b.ok[BJ.HIP_R] && b.ok[BJ.HIP_L]);

/**
 * The player's shape: torso, thick rounded limbs, head circle, all one
 * solid colour. `alpha` (per joint 0..1, optional) fades parts on top of the
 * context's own globalAlpha.
 */
export function drawShape(c: CanvasRenderingContext2D, m: Mapper, b: Body2D, color: string, alpha?: Float64Array | null): void {
  const base = c.globalAlpha;
  const w = shapeWidth(m, b);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = color;
  c.fillStyle = color;
  c.lineWidth = w;
  // Torso: shoulders and hips as one filled shape (just the line between what is seen otherwise).
  if (torsoShown(b)) {
    if (alpha) c.globalAlpha = base * torsoAlpha(alpha);
    torsoPath(c, m, b);
    c.fill();
    c.stroke();
  } else {
    seg(c, m, b, BJ.SH_L, BJ.SH_R, alpha, base);
    seg(c, m, b, BJ.HIP_L, BJ.HIP_R, alpha, base);
  }
  seg(c, m, b, BJ.NECK, BJ.HEAD, alpha, base);
  for (let i = 0; i < LIMBS.length; i++) {
    const l = LIMBS[i];
    seg(c, m, b, l[0], l[1], alpha, base);
    seg(c, m, b, l[1], l[2], alpha, base);
  }
  if (b.ok[BJ.HEAD]) {
    if (alpha) c.globalAlpha = base * alpha[BJ.HEAD];
    c.beginPath();
    c.arc(px(m, b.x[BJ.HEAD]), py(m, b.y[BJ.HEAD]), Math.max(w * 0.8, b.headR * m.k), 0, Math.PI * 2);
    c.fill();
  }
  c.globalAlpha = base;
}

const shapeWidth = (m: Mapper, b: Body2D) => Math.max(3, (torsoLength(b) || 0.25) * 0.26 * m.k);
const torsoAlpha = (alpha: Float64Array) => Math.min(alpha[BJ.SH_L], alpha[BJ.SH_R], alpha[BJ.HIP_R], alpha[BJ.HIP_L]);

/**
 * The parts the cue finds wrong over a shape drawn with drawShape, as on the
 * dancer (coach/cueDraw.ts): the wrong colour inside a dark edge and a white
 * rim. `off[i]` 0..1 per part (body.ts PART_NAMES: the limb segments, then
 * the torso); `pulse` 0..1 widens the rim on a judged beat.
 */
export function drawWrongParts(c: CanvasRenderingContext2D, m: Mapper, b: Body2D, off: Float64Array, alpha?: Float64Array | null, pulse = 0): void {
  const base = c.globalAlpha;
  const w = shapeWidth(m, b);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const rim = Math.max(2, w * 0.16) + Math.max(0, Math.min(1, pulse)) * w * 0.22, edge = Math.max(1.5, w * 0.1);
  // One white rim round everything lit, then each part's dark edge and colour (torso first, the limbs over it).
  for (let n = 0; n <= TORSO; n++) wrongPart(c, m, b, off, alpha, n === 0 ? TORSO : n - 1, w + 2 * (rim + edge), WRONG_RIM, base, false);
  for (let n = 0; n <= TORSO; n++) {
    const i = n === 0 ? TORSO : n - 1;
    wrongPart(c, m, b, off, alpha, i, w + 2 * edge, WRONG_EDGE, base, false);
    wrongPart(c, m, b, off, alpha, i, w, WRONG_COLOR, base, true);
  }
  c.globalAlpha = base;
}

function wrongPart(c: CanvasRenderingContext2D, m: Mapper, b: Body2D, off: Float64Array, alpha: Float64Array | null | undefined, i: number, lw: number, col: string, base: number, fill: boolean): void {
  const k = off[i];
  if (!(k > 0.01)) return;
  c.strokeStyle = col;
  c.fillStyle = col;
  c.lineWidth = lw;
  if (i === TORSO) {
    if (!torsoShown(b)) return;
    c.globalAlpha = base * k * (alpha ? torsoAlpha(alpha) : 1);
    torsoPath(c, m, b);
    c.stroke();
    if (fill) c.fill();
    return;
  }
  const l = LIMBS[i >> 1];
  c.globalAlpha = base * k;
  seg(c, m, b, l[i & 1], l[(i & 1) + 1], alpha, base * k);
}

/** How far up the forearm / shin the side colour reaches from the wrist / ankle (fraction), and past it (× shape width). */
const END_FRAC = 0.38;
const END_PAST = 0.25;

/**
 * The hands and feet of a shape drawn with drawShape in the side colours the
 * dancer wears at its wrists and ankles (coach/sideMarks.ts): the player's
 * right (LIMBS 0 and 2, the screen right in the mirrored view) and left, each
 * inside a dark edge. Drawn last, over the wrong parts, so the side always shows.
 */
export function drawSideEnds(c: CanvasRenderingContext2D, m: Mapper, b: Body2D, alpha?: Float64Array | null): void {
  const base = c.globalAlpha;
  const w = shapeWidth(m, b);
  const e = Math.max(1.5, w * 0.14);
  c.lineCap = 'round';
  for (let i = 0; i < LIMBS.length; i++) {
    const mid = LIMBS[i][1], tip = LIMBS[i][2];
    if (!b.ok[mid] || !b.ok[tip]) continue;
    const tx = px(m, b.x[tip]), ty = py(m, b.y[tip]);
    const dx = px(m, b.x[mid]) - tx, dy = py(m, b.y[mid]) - ty;
    const d = Math.hypot(dx, dy);
    if (d < 1e-6) continue;
    const ux = dx / d, uy = dy / d;
    const x0 = tx - ux * w * END_PAST, y0 = ty - uy * w * END_PAST;
    const x1 = tx + ux * d * END_FRAC, y1 = ty + uy * d * END_FRAC;
    c.globalAlpha = base * (alpha ? Math.min(alpha[mid], alpha[tip]) : 1);
    for (let k = 0; k < 2; k++) {
      c.strokeStyle = k ? (i & 1 ? SIDE_LEFT : SIDE_RIGHT) : SIDE_EDGE;
      c.lineWidth = k ? w : w + 2 * e;
      c.beginPath();
      c.moveTo(x0, y0);
      c.lineTo(x1, y1);
      c.stroke();
    }
  }
  c.globalAlpha = base;
}
