/**
 * How strict camera scoring is, per difficulty level (the Chill / Cardio /
 * Sweaty pick for a song). Everything that decides "wrong" comes from here:
 * how far off a body part may point before it loses marks, the rating
 * cut-offs, how late a player may be, and when the live cue lights a part.
 *
 * Pure TypeScript (no DOM).
 *
 * Cardio is the tuning the scoring was first measured with (score.ts). Chill
 * forgives more (wider angles, lower cut-offs, more time to catch up),
 * Sweaty less. Each level was tuned by simulating players over the whole
 * catalogue (correct, late, sloppy, standing still, all wrong):
 *
 * - Chill: a loose follower (400 ms late, or 35° off) still lands mostly
 *   Good / Perfect; standing still stays mostly Miss for a few percent of a
 *   follower's points.
 * - Cardio: a follower a quarter second late and 20-25° off lands mostly
 *   Good / Perfect with hardly a Miss; standing still is about 80% Miss.
 * - Sweaty: that follower is mostly Good with some Perfect, 35° off is
 *   mostly OK / Miss, and a precise player (on time, 10° off) Perfect.
 *
 * On every level a correct player is Perfect and a body wrong all over a
 * Miss.
 */

import type { Intensity } from '../choreo/generator';

export interface Strictness {
  level: Intensity;
  /** A limb segment within this many degrees of the coach's scores full marks... */
  fullDeg: number;
  /** ...and 0 from this far off. */
  zeroDeg: number;
  /** The same for the torso's lean (hips -> shoulders): it moves less, so it is judged closer. */
  torsoFullDeg: number;
  torsoZeroDeg: number;
  /** A lifted leg (score.ts legLift) within this much (leg lengths) of the dancer's lift scores full marks, 0 from liftZero. */
  liftFull: number;
  liftZero: number;
  /** Lowest match for Perfect, Good and OK (below: Miss). */
  cuts: readonly [number, number, number];
  /** Longest a judging window reaches before and after its beat (s). */
  early: number;
  late: number;
  /** ...and at most this share of the gap to the last judged beat after it (> 1 reaches past the next beat). */
  lateShare: number;
  /** Live cue: a part lights once its smoothed score has stayed under cueOff for a moment, and goes out over cueOn. */
  cueOff: number;
  cueOn: number;
}

export const STRICTNESS: Readonly<Record<Intensity, Strictness>> = {
  chill: {
    level: 'chill',
    fullDeg: 20,
    zeroDeg: 56,
    torsoFullDeg: 14,
    torsoZeroDeg: 45,
    liftFull: 0.22,
    liftZero: 0.42,
    cuts: [0.78, 0.6, 0.47],
    early: 0.2,
    late: 0.5,
    lateShare: 1,
    cueOff: 0.4,
    cueOn: 0.58,
  },
  cardio: {
    level: 'cardio',
    fullDeg: 15,
    zeroDeg: 50,
    torsoFullDeg: 10,
    torsoZeroDeg: 35,
    liftFull: 0.18,
    liftZero: 0.35,
    cuts: [0.8, 0.62, 0.42],
    early: 0.15,
    late: 0.4,
    lateShare: 0.8,
    cueOff: 0.45,
    cueOn: 0.62,
  },
  sweaty: {
    level: 'sweaty',
    fullDeg: 11,
    zeroDeg: 44,
    torsoFullDeg: 7,
    torsoZeroDeg: 28,
    liftFull: 0.14,
    liftZero: 0.3,
    cuts: [0.85, 0.67, 0.49],
    early: 0.12,
    late: 0.32,
    lateShare: 0.7,
    cueOff: 0.5,
    cueOn: 0.68,
  },
};

/** The default (and the tuning everything was first measured with). */
export const CARDIO = STRICTNESS.cardio;

export function strictnessFor(level: Intensity | null | undefined): Strictness {
  return (level && STRICTNESS[level]) || CARDIO;
}
