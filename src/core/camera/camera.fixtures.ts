/** Test fixtures for camera scoring: the landmarks a webcam would report for a person making a coach pose. */

import { J, type Skeleton } from '../coach/skeleton';
import { depthScale, screenUp } from '../coach/styles';
import { LM, NUM_LANDMARKS, type Landmark } from './body';

/** Joints of a solved coach skeleton -> the landmarks a front camera would report for a person making that pose. */
const SK_TO_LM: readonly (readonly [number, number])[] = [
  [J.HEAD, LM.NOSE],
  [J.SH_R, LM.SH_R],
  [J.EL_R, LM.EL_R],
  [J.HA_R, LM.WR_R],
  [J.SH_L, LM.SH_L],
  [J.EL_L, LM.EL_L],
  [J.HA_L, LM.WR_L],
  [J.HIP_R, LM.HIP_R],
  [J.KN_R, LM.KN_R],
  [J.AN_R, LM.AN_R],
  [J.HIP_L, LM.HIP_L],
  [J.KN_L, LM.KN_L],
  [J.AN_L, LM.AN_L],
];

/**
 * What a webcam sees of a person making pose `sk` (defined from the person's
 * point of view, as every coach pose is): the camera is not a mirror, so the
 * person's right side shows on the LEFT of its picture. `cx` = where they
 * stand across the picture (0..1).
 */
export function cameraLandmarks(sk: Skeleton, cx = 0.5, aspect = 4 / 3): Landmark[] {
  const lm: Landmark[] = Array.from({ length: NUM_LANDMARKS }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  const k = 0.75; // body height as a share of the frame height
  for (const [j, i] of SK_TO_LM) {
    const z = sk.p[j * 3 + 2];
    const s = depthScale(z);
    const mx = sk.p[j * 3] * s; // mirrored-view x (person's right = +)
    const up = screenUp(sk.p[j * 3 + 1], z, s);
    lm[i] = { x: cx - (mx * k) / aspect, y: 0.9 - up * k, visibility: 0.99 };
  }
  // Ears either side of the nose.
  const n = lm[LM.NOSE];
  lm[LM.EAR_R] = { x: n.x + 0.03, y: n.y, visibility: 0.9 };
  lm[LM.EAR_L] = { x: n.x - 0.03, y: n.y, visibility: 0.9 };
  return lm;
}
