/**
 * Camera scoring: the shape the player should make at a song time, from the
 * coach's routine.
 *
 * Pure TypeScript (no DOM).
 *
 * A 2D camera can't judge which way the player faces, so: a move shown
 * side-on (Move.view, how the stage presents it, like a camera going round)
 * is compared facing the front, and while the dancer is really turned away
 * (a spin or turn past TURN_MAX) there is nothing to judge.
 */

import { PoseEvaluator, beatPosition, timeOfBeat, type PlanView } from '../coach/animator';
import { CH, solveSkeleton, type Pose, type Skeleton } from '../coach/skeleton';

/** Most a dancer may be turned from the front (deg) for the shape to be judged. */
export const TURN_MAX = 45;

/** How far a pose faces away from the front, deg (0..180). */
export function turnedBy(p: Pose): number {
  return Math.abs((((p[CH.SPIN] % 360) + 540) % 360) - 180);
}

/** Solve the target at song time t into `out`; false when the dancer is turned away. `pose` is scratch. */
export function targetAt(ev: PoseEvaluator, plan: PlanView, t: number, pose: Pose, out: Skeleton): boolean {
  // No bounce layer (the shape, not the groove), and no side-on presentation.
  ev.evaluate(plan, t, pose, { layers: false, view: false });
  if (turnedBy(pose) > TURN_MAX) return false;
  solveSkeleton(pose, out);
  return true;
}

/** Beat times of a plan in (from, to], appended to `out`. */
export function beatsIn(plan: PlanView, from: number, to: number, out: number[]): number[] {
  for (const t of plan.grid) {
    if (t > to) break;
    if (t > from) out.push(t);
  }
  return out;
}

/**
 * Song time the move danced at t started: the start of the run of instances
 * of that move t falls in (repeats and mirrored repeats of one move are one
 * move). -Infinity when t is before the first move or the plan has none.
 */
export function moveStartAt(plan: PlanView, t: number): number {
  const inst = plan.instances;
  if (!inst.length) return -Infinity;
  const b = beatPosition(plan, t) + 1e-6;
  let lo = 0, hi = inst.length - 1, i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (inst[mid].start <= b) {
      i = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (i < 0) return -Infinity;
  while (i > 0 && inst[i - 1].move.id === inst[i].move.id && inst[i - 1].start + inst[i - 1].span >= inst[i].start) i--;
  return timeOfBeat(plan, inst[i].start);
}
