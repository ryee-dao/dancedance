/**
 * Camera scoring's cue on a dancer (core/camera/cue.ts): each body part the
 * player has wrong washed over in a see-through hot red-orange (the dancer
 * still shows under it), and the floor ring's colour (how close the player
 * is overall), and a gold section's halo round that ring.
 *
 * The parts are plain strokes over the drawn figure in every tier: at most
 * one stroke for the arms, one for the legs and one fill for the torso (two
 * more strokes on a judged beat's rim). The ring is a pre-drawn sprite in the
 * sprite tiers (few colours, so the cache stays small). No shadows or
 * filters; nothing is allocated per frame.
 */

import { TORSO } from '../camera/body';
import { WRONG_COLOR, WRONG_RIM, cueColor, type CoachCue } from '../camera/cue';
import { J } from './skeleton';
import type { GoldDress } from './goldGear';
import type { SpriteCache } from './sprites';
import { spriteEllipse, spriteRing } from './spriteParts';

/** The coach joints of each cue limb (LIMBS order in camera/body.ts: right arm, left arm, right leg, left leg; R = the screen right), and its foot. */
const LIMB_JOINTS: readonly (readonly [number, number, number, number])[] = [
  [J.SH_R, J.EL_R, J.HA_R, -1],
  [J.SH_L, J.EL_L, J.HA_L, -1],
  [J.HIP_R, J.KN_R, J.AN_R, J.TOE_R],
  [J.HIP_L, J.KN_L, J.AN_L, J.TOE_L],
];

/** Where draw() put the joints (FigurePainter after project / draw). */
export interface JointSource {
  jx(j: number): number;
  jy(j: number): number;
}

/** Width of the colour over a wrong part (× scale): arm, leg. A little over the part's own. */
export const TINT_W: readonly [number, number] = [0.115, 0.14];
/** The white rim round the lit parts on a judged beat's pulse (× scale each side), and how far it widens at the pulse's peak. */
export const RIM_W = 0.005;
export const PULSE_W = 0.007;
/** The colour runs this far past the wrist, over the hand (× scale). */
const TINT_HAND = 0.07;
/** How strongly the colour covers a wrong limb, and the torso (0..1), and the rim at the pulse's peak. */
export const LIMB_TINT = 0.5;
export const TORSO_TINT = 0.24;
export const RIM_TINT = 0.7;

function torsoPath(c: CanvasRenderingContext2D, fig: JointSource): void {
  c.beginPath();
  c.moveTo(fig.jx(J.SH_R), fig.jy(J.SH_R));
  c.lineTo(fig.jx(J.SH_L), fig.jy(J.SH_L));
  c.lineTo(fig.jx(J.HIP_L), fig.jy(J.HIP_L));
  c.lineTo(fig.jx(J.HIP_R), fig.jy(J.HIP_R));
  c.closePath();
}

/** One limb segment added to the current path (part 0..7: limb × 2 + upper / lower). */
function addPart(c: CanvasRenderingContext2D, fig: JointSource, part: number, scale: number): void {
  const l = part >> 1, k = part & 1;
  const lj = LIMB_JOINTS[l];
  const a = lj[k], b = lj[k + 1];
  c.moveTo(fig.jx(a), fig.jy(a));
  if (!k) {
    c.lineTo(fig.jx(b), fig.jy(b));
    return;
  }
  const ex = fig.jx(b), ey = fig.jy(b);
  c.lineTo(ex, ey);
  if (lj[3] >= 0) c.lineTo(fig.jx(lj[3]), fig.jy(lj[3])); // the foot
  else {
    const dx = ex - fig.jx(a), dy = ey - fig.jy(a);
    const d = Math.hypot(dx, dy);
    if (d > 1e-6) c.lineTo(ex + (dx / d) * scale * TINT_HAND, ey + (dy / d) * scale * TINT_HAND); // the hand
  }
}

/**
 * The lit arm segments (group 0) or leg segments (group 1) as ONE path and
 * one stroke, so where two meet (elbow, knee, crossed arms) the see-through
 * colour is laid once, not doubled into a darker blob.
 */
function groupStroke(c: CanvasRenderingContext2D, fig: JointSource, cue: CoachCue, group: number, scale: number, grow: number, alpha: number): void {
  const P = cue.parts;
  let k = 0;
  for (let i = group * 4; i < group * 4 + 4; i++) if (P[i] > k) k = P[i];
  k *= cue.alpha;
  if (!(k > 0.01)) return;
  c.beginPath();
  for (let i = group * 4; i < group * 4 + 4; i++) if (P[i] * cue.alpha > 0.01) addPart(c, fig, i, scale);
  c.globalAlpha = alpha * k;
  c.lineWidth = scale * (TINT_W[group] + 2 * grow);
  c.stroke();
}

/**
 * Each wrong part of a figure projected at `scale` coloured over (screen px:
 * the context's transform is reset). Call after drawing the figure, with
 * its joints still projected.
 */
export function drawPartCue(c: CanvasRenderingContext2D, fig: JointSource, cue: CoachCue, scale: number): void {
  if (!(cue.alpha > 0.01)) return;
  const P = cue.parts;
  let any = false;
  for (let i = 0; i < P.length; i++) if (P[i] * cue.alpha > 0.01) any = true;
  if (!any) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  const a0 = c.globalAlpha;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const pulse = Math.max(0, Math.min(1, cue.pulse));
  // A see-through wash of colour over each wrong part (the dancer still shows under it: solid colour read as clothing):
  // the torso fainter and first, so the limbs lie over it. On the judged beat a thin white rim flashes round the lit limbs.
  if (pulse > 0.01) {
    c.strokeStyle = WRONG_RIM;
    for (let g = 0; g < 2; g++) groupStroke(c, fig, cue, g, scale, RIM_W + pulse * PULSE_W, a0 * pulse * RIM_TINT);
  }
  c.strokeStyle = WRONG_COLOR;
  c.fillStyle = WRONG_COLOR;
  const kt = P[TORSO] * cue.alpha;
  if (kt > 0.01) {
    c.globalAlpha = a0 * kt * TORSO_TINT;
    torsoPath(c, fig);
    c.fill();
  }
  for (let g = 0; g < 2; g++) groupStroke(c, fig, cue, g, scale, 0, a0 * LIMB_TINT);
  c.globalAlpha = a0;
}

/** Floor ring size (× scale). */
export const RING_RX = 0.34;
export const RING_RY = 0.055;

/** The floor ring under a dancer at (x, floorY), coloured by how close the player is. */
export function drawCueRing(c: CanvasRenderingContext2D, cue: CoachCue, x: number, floorY: number, scale: number, sprites: SpriteCache | null): void {
  if (!(cue.alpha > 0.01)) return;
  const col = cueColor(cue.match);
  const rx = scale * RING_RX, ry = scale * RING_RY, lw = Math.max(2, scale * 0.014);
  const y = floorY + scale * 0.012;
  const a0 = c.globalAlpha;
  if (sprites) {
    c.globalAlpha = a0 * cue.alpha * 0.22;
    spriteEllipse(sprites, c, col, 1, 0, 0, 1, 0, 0, x, y, rx, ry, 0);
    c.globalAlpha = a0 * cue.alpha * 0.9;
    spriteRing(sprites, c, col, x, y, rx, ry, lw);
    c.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    c.fillStyle = col;
    c.strokeStyle = col;
    c.lineWidth = lw;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.globalAlpha = a0 * cue.alpha * 0.22;
    c.fill();
    c.globalAlpha = a0 * cue.alpha * 0.9;
    c.stroke();
  }
  c.globalAlpha = a0;
}

/** The ring's screen box (x0, y0, x1, y1) for dirty-rectangle redraws. */
export function cueRingBox(x: number, floorY: number, scale: number, out: Float64Array): Float64Array {
  const rx = scale * RING_RX + Math.max(2, scale * 0.014) + 3, ry = scale * RING_RY + Math.max(2, scale * 0.014) + 3;
  const y = floorY + scale * 0.012;
  out[0] = x - rx;
  out[1] = y - ry;
  out[2] = x + rx;
  out[3] = y + ry;
  return out;
}

/** Camera scoring's gold section on the stage (core/camera/gold.ts): how far in (0..1, eased in and out) and the beat's throb (0..1; 0 with reduced motion). */
export interface StageGold {
  level: number;
  pulse: number;
  /** What the dancers wear in this section (goldGear.ts; null / absent: no outfit). */
  dress?: GoldDress | null;
}

/** The gold of a gold section: the panels' borders and the halo round the floor ring. */
export const GOLD_LINE = '#ffc93c';
/** The halo sits this much outside the floor ring (× its size), and widens by this much on the beat. */
const HALO_OUT = 1.14;
const HALO_PULSE = 0.06;

/**
 * A gold section's halo round the floor ring at (x, floorY): a gold ring
 * outside it and a fainter wider one for a glow, throbbing with the beat.
 * The ring itself (and its colour for how close the player is) is drawn as
 * usual inside it. No shadows or filters. `ringRx` / `ringRy`: the ring's
 * size (× scale) when it isn't the cue ring's (the duo's player rings).
 */
export function drawGoldHalo(c: CanvasRenderingContext2D, gold: StageGold, x: number, floorY: number, scale: number, sprites: SpriteCache | null, ringRx = RING_RX, ringRy = RING_RY): void {
  if (!(gold.level > 0.01)) return;
  const k = HALO_OUT + HALO_PULSE * gold.pulse;
  const rx = scale * ringRx * k, ry = scale * ringRy * k, lw = Math.max(2, scale * 0.016);
  const y = floorY + scale * 0.012;
  const a0 = c.globalAlpha;
  const a = gold.level * (0.65 + 0.35 * gold.pulse);
  if (sprites) {
    c.globalAlpha = a0 * a * 0.3;
    spriteRing(sprites, c, GOLD_LINE, x, y, rx * 1.06, ry * 1.2, lw * 2.6);
    c.globalAlpha = a0 * a;
    spriteRing(sprites, c, GOLD_LINE, x, y, rx, ry, lw);
    c.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    c.strokeStyle = GOLD_LINE;
    c.globalAlpha = a0 * a * 0.3;
    c.lineWidth = lw * 2.6;
    c.beginPath();
    c.ellipse(x, y, rx * 1.06, ry * 1.2, 0, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = a0 * a;
    c.lineWidth = lw;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.stroke();
  }
  c.globalAlpha = a0;
}

/** The halo's screen box (x0, y0, x1, y1) at its widest, for dirty-rectangle redraws. */
export function goldHaloBox(x: number, floorY: number, scale: number, out: Float64Array, ringRx = RING_RX, ringRy = RING_RY): Float64Array {
  const k = (HALO_OUT + HALO_PULSE) * 1.06;
  const pad = Math.max(2, scale * 0.016) * 2.6 + 3;
  const rx = scale * ringRx * k + pad, ry = scale * ringRy * k * 1.2 + pad;
  const y = floorY + scale * 0.012;
  out[0] = x - rx;
  out[1] = y - ry;
  out[2] = x + rx;
  out[3] = y + ry;
  return out;
}
