/**
 * Camera scoring: cleaning up the pose tracker's frame-to-frame mistakes.
 *
 * - BodyGuard: with the person small in the picture (stepped back so the
 *   whole body fits, 35-55 % of the frame's height) the tracker now and then
 *   labels the body mirror-wise for a frame or two: every left joint reported
 *   where the right one is and the other way round, the positions themselves
 *   right. Measured with the app's lite model on webcam-like clips: 1.3-1.7 %
 *   of frames far away, 0.2 % close up, mostly the whole body at once, some
 *   just the legs or the shoulders and arms. Drawn, the figure spins round
 *   and back ("twirling"); scored, the sides swap. The tracker's own 3D
 *   estimate (world landmarks) tells: a glitch goes from flat to the camera
 *   to flat the other way round in one reading, while a real turn, however
 *   fast, is seen side-on on the way. Such readings get their sides swapped
 *   back, section by section.
 * - JointFilter: a One-Euro filter per joint (Casiez et al. 2012) for the
 *   drawn shape: strong smoothing while a joint is still or slow (a held
 *   pose doesn't shiver), little while it moves fast (no lag on a quick
 *   move). Speed is measured in torso lengths, so near and far players get
 *   the same treatment.
 *
 * Pure TypeScript (no DOM). Times in ms; positions in Body2D units.
 */

import { BJ, LIMBS, NUM_BODY_JOINTS, torsoLength, type Body2D } from './body';

type Pair = readonly [number, number];
/** Left / right joint pairs (R, L) by body section. */
const ARM_PAIRS: readonly Pair[] = [
  [BJ.SH_R, BJ.SH_L],
  [BJ.EL_R, BJ.EL_L],
  [BJ.HA_R, BJ.HA_L],
];
const LEG_PAIRS: readonly Pair[] = [
  [BJ.KN_R, BJ.KN_L],
  [BJ.AN_R, BJ.AN_L],
];
const HIP_PAIRS: readonly Pair[] = [[BJ.HIP_R, BJ.HIP_L]];
const SIDE_PAIRS: readonly Pair[] = [...ARM_PAIRS, ...HIP_PAIRS, ...LEG_PAIRS];

/** Readings are swapped back for at most this long in a row; after that the tracker's reading stands. */
export const FLIP_HOLD_MS = 300;
/** The last reading is a reference for this long. */
const PREV_MAX_MS = 300;
/** A section within this of facing the camera or facing away (deg) is flat to the camera. */
const FLAT_DEG = 35;
/** A flat section that turns at least this far (deg) from one reading to the next, without a side-on reading between, swapped labels. */
const JUMP_DEG = 120;

/** MediaPipe Pose landmark indices (right, left) for a body-joint pair. */
const LM_OF: Record<number, number> = {
  [BJ.SH_R]: 12,
  [BJ.SH_L]: 11,
  [BJ.HIP_R]: 24,
  [BJ.HIP_L]: 23,
  [BJ.KN_R]: 26,
  [BJ.KN_L]: 25,
  [BJ.AN_R]: 28,
  [BJ.AN_L]: 27,
};

/**
 * A body as the camera's tracker reports it, with the tracker's 3D estimate
 * of its 33 landmarks (world landmarks: metres, hip-centred, x along the
 * camera picture, z away from the camera; x, y, z per landmark), when known.
 */
export type TrackedBody = Body2D & { world?: Float32Array | null };

const swapIn = (a: Float64Array | Uint8Array, i: number, j: number) => {
  const t = a[i];
  a[i] = a[j];
  a[j] = t;
};

/** Swap left and right of the given joint pairs in place (positions, seen flags, visibility, limb flatness). */
export function swapPairs(b: Body2D, pairs: readonly Pair[] = SIDE_PAIRS): void {
  for (const [r, l] of pairs) {
    swapIn(b.x, r, l);
    swapIn(b.y, r, l);
    swapIn(b.ok, r, l);
    swapIn(b.vis, r, l);
    swapIn(b.inside, r, l);
    swapIn(b.up, r, l);
    // Parts (limb * 2 + segment; right arm 0, left arm 1, right leg 2, left leg 3): a segment swaps with its joint at the tip.
    const limbR = LIMBS.findIndex((lb) => lb[1] === r || lb[2] === r);
    const limbL = LIMBS.findIndex((lb) => lb[1] === l || lb[2] === l);
    if (limbR >= 0 && limbL >= 0) {
      const seg = LIMBS[limbR][1] === r ? 0 : 1;
      swapIn(b.flat, limbR * 2 + seg, limbL * 2 + seg);
    }
  }
}

/**
 * Which way a section faces (deg): from its pairs' left -> right direction in
 * the tracker's 3D estimate, seen from above. 0 = facing the camera
 * (its right on the picture's left), +-180 = its back to the camera,
 * +-90 = side-on. NaN when unknown or the pairs are too close together to tell.
 */
export function sectionYaw(world: ArrayLike<number> | null | undefined, pairs: readonly Pair[], minApart: number): number {
  if (!world) return NaN;
  let dx = 0, dz = 0;
  for (const [r, l] of pairs) {
    const ir = LM_OF[r] * 3, il = LM_OF[l] * 3;
    // Facing the camera, the right side is on the (unmirrored) picture's left: -x.
    dx += world[il] - world[ir];
    dz += world[il + 2] - world[ir + 2];
  }
  dx /= pairs.length;
  dz /= pairs.length;
  if (!(Math.hypot(dx, dz) >= minApart)) return NaN;
  return (Math.atan2(dz, dx) * 180) / Math.PI;
}

const flat = (yaw: number) => Math.abs(yaw) <= FLAT_DEG || Math.abs(yaw) >= 180 - FLAT_DEG;
const turnGap = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/** One body section's last reading (as passed on) and its run of swaps. */
class Section {
  private yaw = NaN;
  private at = -Infinity;
  /** When the current run of swapped-back readings began (-Infinity: none). */
  private since = -Infinity;
  fixed = 0;

  constructor(
    /** Pairs that say which way the section faces. */
    readonly judge: readonly Pair[],
    /** Pairs swapped with them. */
    readonly swap: readonly Pair[],
    /** The judged pairs at least this far apart (metres) to tell. */
    readonly minApart: number,
  ) {}

  /** Swap reading `b`'s section back in place when it flipped since the last reading; true when it did. */
  step(b: Body2D, world: ArrayLike<number> | null | undefined, now: number, holdMs: number): boolean {
    const yaw = sectionYaw(world, this.judge, this.minApart);
    // (A reading that can't tell, its pairs bunched up, passes as it is and leaves the reference.)
    if (Number.isNaN(yaw)) return false;
    const fresh = now - this.at <= PREV_MAX_MS;
    // Flat to the camera both times yet turned round in between, without the side-on reading any real turn
    // shows at these frame rates (skipping the side-on band would take over 1000 deg/s): the labels swapped.
    if (fresh && flat(yaw) && flat(this.yaw) && turnGap(yaw, this.yaw) >= JUMP_DEG) {
      if (this.since === -Infinity) this.since = now;
      if (now - this.since <= holdMs) {
        swapPairs(b, this.swap);
        this.fixed++;
        this.yaw = yaw > 0 ? yaw - 180 : yaw + 180;
        this.at = now;
        return true;
      }
    }
    this.since = -Infinity;
    this.yaw = yaw;
    this.at = now;
    return false;
  }

  reset(): void {
    this.yaw = NaN;
    this.at = -Infinity;
    this.since = -Infinity;
  }
}

/**
 * One person's guard against the tracker swapping left and right labels, by
 * body section: the shoulders (the arms swap with them), the hips, and the
 * legs (knees and ankles). All three swapping is the whole-body flip. Uses
 * the tracker's 3D estimate (TrackedBody.world); without it nothing changes.
 * A run of swaps stops after FLIP_HOLD_MS, so a mistake can't stick.
 */
export class BodyGuard {
  private readonly sections = [new Section([ARM_PAIRS[0]], ARM_PAIRS, 0.15), new Section(HIP_PAIRS, HIP_PAIRS, 0.08), new Section(LEG_PAIRS, LEG_PAIRS, 0.1)];

  /** Check reading `b` (at `now`; `world` = its 3D estimate), swapping sections back in place; how many sections were swapped. */
  step(b: Body2D, now: number, holdMs = FLIP_HOLD_MS, world: ArrayLike<number> | null | undefined = (b as TrackedBody).world): number {
    let n = 0;
    for (const s of this.sections) if (s.step(b, world, now, holdMs)) n++;
    return n;
  }

  /** Sections swapped back so far (diagnostics). */
  get fixed(): number {
    return this.sections.reduce((n, s) => n + s.fixed, 0);
  }

  reset(): void {
    for (const s of this.sections) s.reset();
  }
}

/**
 * One-Euro settings: cutoff (Hz) for a still joint, its rise per torso length a second of speed, and the speed's own cutoff.
 * (Tuned on webcam-like clips: a held pose shivers about 20 % less as drawn; a fast arm lags 2-3 ms more.)
 */
export const EURO_MIN_CUTOFF = 1;
export const EURO_BETA = 10;
export const EURO_D_CUTOFF = 2;
/** A gap longer than this between readings starts the filter afresh. */
const EURO_GAP_MS = 500;

const alpha = (cutoff: number, dtS: number) => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtS);
};

/** One-Euro filter over a body's joint positions (one person). */
export class JointFilter {
  private readonly x = new Float64Array(NUM_BODY_JOINTS);
  private readonly y = new Float64Array(NUM_BODY_JOINTS);
  private readonly dx = new Float64Array(NUM_BODY_JOINTS);
  private readonly dy = new Float64Array(NUM_BODY_JOINTS);
  private at = -Infinity;
  private size = 0;

  constructor(
    private readonly minCutoff = EURO_MIN_CUTOFF,
    private readonly beta = EURO_BETA,
    private readonly dCutoff = EURO_D_CUTOFF,
  ) {}

  /** Filter `b`'s positions in place (a reading at `now`). */
  step(b: Body2D, now: number): void {
    const dtMs = now - this.at;
    const t = torsoLength(b);
    const fresh = !(dtMs > 0 && dtMs <= EURO_GAP_MS);
    if (Number.isFinite(t) && t > 1e-3) this.size = fresh || !this.size ? t : this.size + (t - this.size) * 0.2;
    this.at = now;
    const size = Math.max(this.size, 1e-3);
    const dt = dtMs / 1000;
    for (let j = 0; j < NUM_BODY_JOINTS; j++) {
      const vx = b.x[j], vy = b.y[j];
      if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
      if (fresh || !Number.isFinite(this.x[j])) {
        this.x[j] = vx;
        this.y[j] = vy;
        this.dx[j] = 0;
        this.dy[j] = 0;
        continue;
      }
      const ad = alpha(this.dCutoff, dt);
      this.dx[j] += ((vx - this.x[j]) / dt - this.dx[j]) * ad;
      this.dy[j] += ((vy - this.y[j]) / dt - this.dy[j]) * ad;
      const speed = Math.hypot(this.dx[j], this.dy[j]) / size;
      const a = alpha(this.minCutoff + this.beta * speed, dt);
      this.x[j] += (vx - this.x[j]) * a;
      this.y[j] += (vy - this.y[j]) * a;
      b.x[j] = this.x[j];
      b.y[j] = this.y[j];
    }
  }

  reset(): void {
    this.at = -Infinity;
    this.size = 0;
  }
}
