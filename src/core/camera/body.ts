/**
 * Camera scoring: a flat 2D body, built either from a camera pose tracker's
 * landmarks (the player) or from the coach's solved skeleton (the target),
 * so the two can be compared limb by limb.
 *
 * Pure TypeScript (no DOM).
 *
 * Coordinates: x to the screen right, y UP, both in the same unit (the
 * player: camera frame heights, x scaled by the frame's aspect; the coach:
 * figure units). Only directions are compared, so the units never meet.
 *
 * Handedness. The coach is drawn mirror-style (skeleton.ts): its "R" joints
 * are the USER's right and appear on the screen-right side. A front camera
 * sees the player un-mirrored (their right hand on the picture's left), so
 * the landmarks are flipped left-right (x -> 1 - x) into the same mirrored
 * view the player expects from a mirror. After that the player's anatomical
 * right (the tracker's "right_*" landmarks) is on the screen right, exactly
 * where the coach's R side is: R is compared with R. The left person in that
 * mirrored view is player 1, as on the duo stage.
 */

import { BODY, J, type Skeleton } from '../coach/skeleton';
import { depthScale, screenUp } from '../coach/styles';

/** Joints of a Body2D. R = the player's right = the screen-right side (see above). */
export const BJ = {
  HEAD: 0,
  NECK: 1,
  SH_R: 2,
  EL_R: 3,
  HA_R: 4,
  SH_L: 5,
  EL_L: 6,
  HA_L: 7,
  HIP_R: 8,
  KN_R: 9,
  AN_R: 10,
  HIP_L: 11,
  KN_L: 12,
  AN_L: 13,
} as const;
export const NUM_BODY_JOINTS = 14;

/** The four judged limbs, root to tip: right arm, left arm, right leg, left leg. */
export const LIMBS: readonly (readonly [number, number, number])[] = [
  [BJ.SH_R, BJ.EL_R, BJ.HA_R],
  [BJ.SH_L, BJ.EL_L, BJ.HA_L],
  [BJ.HIP_R, BJ.KN_R, BJ.AN_R],
  [BJ.HIP_L, BJ.KN_L, BJ.AN_L],
];
export const LIMB_NAMES = ['right arm', 'left arm', 'right leg', 'left leg'] as const;

/**
 * The judged body parts: each limb segment (limb * 2 + 0 upper, + 1 lower:
 * upper arm / forearm, thigh / shin) and the torso (its lean, hips centre ->
 * shoulders centre).
 */
export const TORSO = LIMBS.length * 2;
export const NUM_PARTS = TORSO + 1;
export const PART_NAMES = ['right upper arm', 'right forearm', 'left upper arm', 'left forearm', 'right thigh', 'right shin', 'left thigh', 'left shin', 'torso'] as const;

export interface Body2D {
  x: Float64Array;
  y: Float64Array;
  /** 1 = the joint was seen inside the camera frame (always 1 for the coach). */
  ok: Uint8Array;
  /** Head radius, same unit. */
  headR: number;
  /**
   * Per part (limb segments limb * 2 + 0 upper, + 1 lower, then TORSO): how
   * much of its length shows in the picture (1 = across the picture, 0 =
   * pointing straight at the camera). Only meaningful for the coach; the
   * player's are 1.
   */
  flat: Float64Array;
  /** The tracker's visibility of each joint, 0..1 (1 for the coach). */
  vis: Float64Array;
  /**
   * How far inside the camera frame each joint is, as a fraction of the
   * frame (negative = outside; 1 for the coach). With `vis` this lets the
   * camera's steadier (players.ts) keep a joint that is on the edge in.
   */
  inside: Float64Array;
  /**
   * The coach only: each joint's real height above the floor, in leg lengths
   * (hip to ankle standing), whatever the picture's perspective does to it.
   * NaN for the player (only the picture is known).
   */
  up: Float64Array;
}

export function createBody(): Body2D {
  return {
    x: new Float64Array(NUM_BODY_JOINTS),
    y: new Float64Array(NUM_BODY_JOINTS),
    ok: new Uint8Array(NUM_BODY_JOINTS),
    headR: 0,
    flat: new Float64Array(NUM_PARTS).fill(1),
    vis: new Float64Array(NUM_BODY_JOINTS).fill(1),
    inside: new Float64Array(NUM_BODY_JOINTS).fill(1),
    up: new Float64Array(NUM_BODY_JOINTS).fill(NaN),
  };
}

export function copyBody(src: Body2D, out: Body2D = createBody()): Body2D {
  out.x.set(src.x);
  out.y.set(src.y);
  out.ok.set(src.ok);
  out.flat.set(src.flat);
  out.vis.set(src.vis);
  out.inside.set(src.inside);
  out.up.set(src.up);
  out.headR = src.headR;
  return out;
}

/**
 * Off the picture's edge: the tracker still estimates where a joint that left
 * the picture is (a hand raised past the top, a foot below the bottom), and
 * measured with the app's model (MediaPipe Pose Landmarker lite) the estimate
 * carries on along the limb with the visibility staying high (a wrist 0.1 of
 * the frame above the top edge: visibility 0.8-0.9), falling as it goes
 * further out. Such an estimate is used for the limb's direction (scoring,
 * and drawing the limb toward the edge) up to this far outside (share of the
 * frame), never for "in the picture" (the get-ready gate keeps `ok`).
 */
export const OUT_MAX = 0.2;

/** The joint each limb joint hangs from (-1: a root, the shoulders and hips, which must be seen). */
export const PARENT: readonly number[] = (() => {
  const p = new Array<number>(NUM_BODY_JOINTS).fill(-1);
  for (const [r, m, t] of LIMBS) {
    p[m] = r;
    p[t] = m;
  }
  return p;
})();

/**
 * Joint j's position can be used for a limb's direction: seen in the
 * picture, or on or just past its edge with the tracker sure of it (visibility
 * VIS_MIN, at most OUT_MAX out) and hanging from a joint that can be used
 * too (so a limb is followed out of the picture from a root that is in it).
 */
export function jointUsable(b: Body2D, j: number): boolean {
  if (b.ok[j]) return true;
  const p = PARENT[j];
  if (p < 0) return false;
  // (Inside the picture a joint that isn't seen is hidden or unsure: no estimate.)
  return b.inside[j] < EDGE_MARGIN && b.inside[j] >= -OUT_MAX && b.vis[j] >= VIS_MIN && Number.isFinite(b.x[j]) && Number.isFinite(b.y[j]) && jointUsable(b, p);
}

// ---------------------------------------------------------------------------
// From the camera

/** One tracked landmark: x, y normalised to the camera frame (0..1, y down), visibility 0..1. */
export interface Landmark {
  x: number;
  y: number;
  visibility?: number;
}

/** BlazePose / MediaPipe Pose Landmarker indices (33 landmarks, anatomical sides). */
export const LM = {
  NOSE: 0,
  EAR_L: 7,
  EAR_R: 8,
  SH_L: 11,
  SH_R: 12,
  EL_L: 13,
  EL_R: 14,
  WR_L: 15,
  WR_R: 16,
  HIP_L: 23,
  HIP_R: 24,
  KN_L: 25,
  KN_R: 26,
  AN_L: 27,
  AN_R: 28,
} as const;
export const NUM_LANDMARKS = 33;

/** A landmark counts as seen from this visibility. */
export const VIS_MIN = 0.5;
/** ...and only this far inside the frame edges (fraction of the frame). */
export const EDGE_MARGIN = 0.01;

const FROM_LM: readonly (readonly [number, number])[] = [
  [BJ.SH_R, LM.SH_R],
  [BJ.EL_R, LM.EL_R],
  [BJ.HA_R, LM.WR_R],
  [BJ.SH_L, LM.SH_L],
  [BJ.EL_L, LM.EL_L],
  [BJ.HA_L, LM.WR_L],
  [BJ.HIP_R, LM.HIP_R],
  [BJ.KN_R, LM.KN_R],
  [BJ.AN_R, LM.AN_R],
  [BJ.HIP_L, LM.HIP_L],
  [BJ.KN_L, LM.KN_L],
  [BJ.AN_L, LM.AN_L],
];

/**
 * The player's body from one tracked person's landmarks, in the mirrored
 * view (see the file comment). `aspect` = frame width / height.
 */
export function bodyFromLandmarks(lm: ArrayLike<Landmark>, aspect: number, out: Body2D = createBody()): Body2D {
  const visOf = (i: number): number => {
    const v = lm[i]?.visibility ?? 1;
    return Number.isFinite(v) ? v : 0;
  };
  const insideOf = (i: number): number => {
    const p = lm[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return -1;
    return Math.min(p.x, 1 - p.x, p.y, 1 - p.y);
  };
  const seen = (i: number): boolean => visOf(i) >= VIS_MIN && insideOf(i) >= EDGE_MARGIN;
  // A non-number from the tracker becomes the frame's middle (never seen: insideOf says so), so nothing downstream eases toward NaN.
  const fin = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? v : 0.5);
  const X = (i: number) => (1 - fin(lm[i]?.x)) * aspect;
  const Y = (i: number) => 1 - fin(lm[i]?.y);
  for (const [b, i] of FROM_LM) {
    out.x[b] = X(i);
    out.y[b] = Y(i);
    out.ok[b] = seen(i) ? 1 : 0;
    out.vis[b] = visOf(i);
    out.inside[b] = insideOf(i);
  }
  // Neck: between the shoulders.
  out.x[BJ.NECK] = (out.x[BJ.SH_R] + out.x[BJ.SH_L]) / 2;
  out.y[BJ.NECK] = (out.y[BJ.SH_R] + out.y[BJ.SH_L]) / 2;
  out.ok[BJ.NECK] = out.ok[BJ.SH_R] & out.ok[BJ.SH_L];
  out.vis[BJ.NECK] = Math.min(out.vis[BJ.SH_R], out.vis[BJ.SH_L]);
  out.inside[BJ.NECK] = Math.min(out.inside[BJ.SH_R], out.inside[BJ.SH_L]);
  // Head: the nose and the ears it can see.
  let hx = X(LM.NOSE), hy = Y(LM.NOSE), n = 1;
  const earsSeen = [LM.EAR_L, LM.EAR_R].filter(seen);
  for (const e of earsSeen) {
    hx += X(e);
    hy += Y(e);
    n++;
  }
  out.x[BJ.HEAD] = hx / n;
  out.y[BJ.HEAD] = hy / n;
  out.ok[BJ.HEAD] = seen(LM.NOSE) ? 1 : 0;
  out.vis[BJ.HEAD] = visOf(LM.NOSE);
  out.inside[BJ.HEAD] = insideOf(LM.NOSE);
  const shoulderW = Math.hypot(out.x[BJ.SH_R] - out.x[BJ.SH_L], out.y[BJ.SH_R] - out.y[BJ.SH_L]);
  const earW = earsSeen.length === 2 ? Math.hypot(X(LM.EAR_R) - X(LM.EAR_L), Y(LM.EAR_R) - Y(LM.EAR_L)) : 0;
  // A head is about 1.4 ear spans across, a shoulder span about 2.6 head radii.
  const r = Math.max(earW * 0.7, shoulderW * 0.38, 0.02);
  out.headR = Number.isFinite(r) ? r : 0.02;
  out.flat.fill(1);
  out.up.fill(NaN);
  return out;
}

// ---------------------------------------------------------------------------
// From the coach

/** The coach's leg, hip to ankle (figure units): the unit of Body2D.up. */
const LEG_LEN = BODY.thigh + BODY.shin;

const FROM_SK: readonly (readonly [number, number])[] = [
  [BJ.HEAD, J.HEAD],
  [BJ.NECK, J.NECK],
  [BJ.SH_R, J.SH_R],
  [BJ.EL_R, J.EL_R],
  [BJ.HA_R, J.HA_R],
  [BJ.SH_L, J.SH_L],
  [BJ.EL_L, J.EL_L],
  [BJ.HA_L, J.HA_L],
  [BJ.HIP_R, J.HIP_R],
  [BJ.KN_R, J.KN_R],
  [BJ.AN_R, J.AN_R],
  [BJ.HIP_L, J.HIP_L],
  [BJ.KN_L, J.KN_L],
  [BJ.AN_L, J.AN_L],
];

/** The coach's body as the stage draws it (its perspective), with how flat to the picture each limb segment is. */
export function bodyFromSkeleton(sk: Skeleton, out: Body2D = createBody()): Body2D {
  const p = sk.p;
  for (const [b, j] of FROM_SK) {
    const z = p[j * 3 + 2];
    const s = depthScale(z);
    out.x[b] = p[j * 3] * s;
    out.y[b] = screenUp(p[j * 3 + 1], z, s);
    out.ok[b] = 1;
    out.up[b] = p[j * 3 + 1] / LEG_LEN;
  }
  out.vis.fill(1);
  out.inside.fill(1);
  out.headR = 0.092;
  for (let l = 0; l < LIMBS.length; l++) {
    for (let k = 0; k < 2; k++) {
      const a = FROM_SK[LIMBS[l][k]][1], b = FROM_SK[LIMBS[l][k + 1]][1];
      const dx = p[b * 3] - p[a * 3], dy = p[b * 3 + 1] - p[a * 3 + 1], dz = p[b * 3 + 2] - p[a * 3 + 2];
      const len = Math.hypot(dx, dy, dz);
      out.flat[l * 2 + k] = len > 1e-9 ? Math.hypot(dx, dy) / len : 0;
    }
  }
  // The torso: hips centre -> shoulders centre.
  {
    const c = (a: number, b: number, k: number) => (p[a * 3 + k] + p[b * 3 + k]) / 2;
    const dx = c(J.SH_R, J.SH_L, 0) - c(J.HIP_R, J.HIP_L, 0), dy = c(J.SH_R, J.SH_L, 1) - c(J.HIP_R, J.HIP_L, 1), dz = c(J.SH_R, J.SH_L, 2) - c(J.HIP_R, J.HIP_L, 2);
    const len = Math.hypot(dx, dy, dz);
    out.flat[TORSO] = len > 1e-9 ? Math.hypot(dx, dy) / len : 0;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geometry

/** Direction of the segment a -> b, degrees: 0 = straight down, 90 = toward screen right, 180 = up. */
export function segAngle(b: Body2D, from: number, to: number): number {
  return (Math.atan2(b.x[to] - b.x[from], -(b.y[to] - b.y[from])) * 180) / Math.PI;
}

/** Direction of the torso (hips centre -> shoulders centre), degrees as segAngle: 180 = upright. */
export function torsoAngle(b: Body2D): number {
  const dx = b.x[BJ.SH_R] + b.x[BJ.SH_L] - b.x[BJ.HIP_R] - b.x[BJ.HIP_L];
  const dy = b.y[BJ.SH_R] + b.y[BJ.SH_L] - b.y[BJ.HIP_R] - b.y[BJ.HIP_L];
  return (Math.atan2(dx, -dy) * 180) / Math.PI;
}

/** The torso is seen: both shoulders and both hips. */
export function torsoSeen(b: Body2D): boolean {
  return !!(b.ok[BJ.SH_R] && b.ok[BJ.SH_L] && b.ok[BJ.HIP_R] && b.ok[BJ.HIP_L]);
}

/** |a - b| the short way round, degrees (0..180). */
export function angleGap(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return d;
}

/** Hip centre (between whichever hips are seen; else the neck). */
export function bodyCenterX(b: Body2D): number {
  let x = 0, n = 0;
  for (const j of [BJ.HIP_R, BJ.HIP_L, BJ.SH_R, BJ.SH_L]) {
    if (b.ok[j]) {
      x += b.x[j];
      n++;
    }
  }
  return n ? x / n : (b.x[BJ.HIP_R] + b.x[BJ.HIP_L]) / 2;
}

/** Torso length (neck to hip centre): the body's size, for drawing a target over it. */
export function torsoLength(b: Body2D): number {
  const hx = (b.x[BJ.HIP_R] + b.x[BJ.HIP_L]) / 2, hy = (b.y[BJ.HIP_R] + b.y[BJ.HIP_L]) / 2;
  return Math.hypot(b.x[BJ.NECK] - hx, b.y[BJ.NECK] - hy);
}

/**
 * Tracked people to players: one player takes the first person; two take
 * the left person in the mirrored view as player 1 and the right one as
 * player 2. One person seen with two players stands in for the side of the
 * frame they are on (`frameW` = frame width in body units, i.e. the aspect).
 */
export function assignPlayers(people: readonly Body2D[], players: 1 | 2, frameW: number): (Body2D | null)[] {
  if (players === 1) return [people[0] ?? null];
  const out: (Body2D | null)[] = [null, null];
  if (people.length >= 2) {
    const sorted = [...people].sort((a, b) => bodyCenterX(a) - bodyCenterX(b));
    out[0] = sorted[0];
    out[1] = sorted[sorted.length - 1];
  } else if (people.length === 1) {
    out[bodyCenterX(people[0]) < frameW / 2 ? 0 : 1] = people[0];
  }
  return out;
}
