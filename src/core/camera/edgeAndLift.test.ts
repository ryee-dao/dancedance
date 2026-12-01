/**
 * Camera scoring: limbs that leave the picture (a raised arm past the top
 * edge) and leg lifts (a foot off the floor, which a 2D angle hardly shows
 * when the knee comes up toward the camera).
 */
import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, LM, NUM_PARTS, bodyFromLandmarks, bodyFromSkeleton, jointUsable, type Landmark } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { checkFrame } from './framing';
import { createPartMatch, legLift, matchBodies, partsToLight, rate, unseenShare } from './score';
import { ShapeSmoother } from './smooth';
import { STRICTNESS } from './strictness';

type Spec = Parameters<typeof pose>[0];
const solve = (spec: Spec) => solveSkeleton(pose(spec), createSkeleton());
const coach = (spec: Spec) => bodyFromSkeleton(solve(spec));

/**
 * What the tracker reports for a person making `spec`, the picture's top edge
 * `shift` lower than the fixture's (the head close under it): landmarks past
 * the edge keep the tracker's estimate, with `outVis` visibility (measured
 * with the real model: ~0.85 just past the top).
 */
function seen(spec: Spec, shift = 0, outVis = 0.85, edit?: (lm: Landmark[]) => void) {
  const lm = cameraLandmarks(solve(spec)).map((p) => ({ ...p, y: p.y - shift }));
  edit?.(lm);
  for (const p of lm) if (p.y < 0 || p.y > 1 || p.x < 0 || p.x > 1) p.visibility = outVis;
  return bodyFromLandmarks(lm, 4 / 3);
}

const ARMS_UP: Spec = { r: [170, 0, 175, 0], l: [170, 0, 175, 0] };
const ARMS_SIDE: Spec = { r: [95, 0, 95, 0], l: [95, 0, 95, 0] };
const KNEE_LIFT: Spec = { rf: [0.07, 0.23, 0.2] }; // the catalogue's knee lift (aerobic.ts): toward the camera

describe('a limb past the picture edge', () => {
  it('follows a raised arm out of the top of the picture: the right shape scores as right', () => {
    const p = seen(ARMS_UP, 0.12);
    // The hands are out of the picture (not "in" for the get-ready gate)...
    expect(p.ok[BJ.HA_R]).toBe(0);
    expect(checkFrame(p).missing).toContain('right hand');
    // ...but the tracker's estimate is used for the forearm's direction.
    expect(jointUsable(p, BJ.HA_R)).toBe(true);
    const pm = createPartMatch();
    const m = matchBodies(p, coach(ARMS_UP), null, STRICTNESS.sweaty, pm)!;
    expect(m).toBeGreaterThan(0.95);
    expect(rate(m, STRICTNESS.sweaty).rating).toBe('perfect');
    expect(Array.from(pm.unseen).every((u) => u === 0)).toBe(true);
  });

  it('leaves out a limb end past the edge the way the dancer points even when the tracker is unsure of it', () => {
    const p = seen(ARMS_UP, 0.12, 0.2);
    expect(jointUsable(p, BJ.HA_R)).toBe(false);
    const pm = createPartMatch();
    const m = matchBodies(p, coach(ARMS_UP), null, STRICTNESS.cardio, pm)!;
    expect(m).toBeGreaterThan(0.95);
    expect(pm.weight[1]).toBe(0); // right forearm: not judged, not a 0
    expect(pm.unseen[1]).toBe(0);
    expect(pm.score[0]).toBeGreaterThan(0.95); // the upper arm, seen, still judged
  });

  it('still marks a limb out of the picture that points another way than the dancer', () => {
    // Arms up past the top while the dancer holds them out to the side.
    const pm = createPartMatch();
    const m = matchBodies(seen(ARMS_UP, 0.12, 0.2), coach(ARMS_SIDE), null, STRICTNESS.cardio, pm)!;
    expect(m).toBeLessThan(0.3);
    expect(pm.weight[1]).toBeGreaterThan(0);
    expect(pm.score[1]).toBe(0);
  });

  it('does not let standing still with the hands in the picture pass for a raised-arm move', () => {
    const still = seen({}, 0.12);
    expect(still.ok[BJ.HA_R]).toBe(1);
    for (const lv of ['chill', 'cardio', 'sweaty'] as const) expect(rate(matchBodies(still, coach(ARMS_UP), null, STRICTNESS[lv])!, STRICTNESS[lv]).rating).toBe('miss');
  });

  it('still tells a player half out of the picture (a shoulder out: that arm unseen)', () => {
    // Stepped so far to the side that the right shoulder, elbow and hand are past the edge.
    const p = seen(ARMS_SIDE, 0, 0.85, (lm) => {
      for (const p of lm) p.x -= 0.46;
    });
    expect(p.ok[BJ.SH_R]).toBe(0);
    expect(jointUsable(p, BJ.SH_R)).toBe(false); // a root is never estimated
    const pm = createPartMatch();
    matchBodies(p, coach(ARMS_SIDE), null, STRICTNESS.cardio, pm);
    expect(pm.unseen[0]).toBe(1);
    expect(unseenShare(pm)).toBeGreaterThan(0.5); // "OUT OF VIEW"
    expect(checkFrame(p).ok).toBe(false);
  });

  it('uses no estimate far past the edge, or for a joint hidden inside the picture', () => {
    const far = seen(ARMS_UP, 0.45);
    expect(far.inside[BJ.HA_R]).toBeLessThan(-0.2);
    expect(jointUsable(far, BJ.HA_R)).toBe(false);
    const hidden = seen({});
    hidden.ok[BJ.HA_R] = 0;
    hidden.vis[BJ.HA_R] = 0.3;
    expect(jointUsable(hidden, BJ.HA_R)).toBe(false);
  });

  it('draws the raised arm toward the edge on the You tile instead of stopping at the elbow', () => {
    const p = seen(ARMS_UP, 0.12);
    const s = new ShapeSmoother();
    for (let t = 16; t <= 400; t += 16) s.step(p, 1, t, t, 16);
    expect(s.body.ok[BJ.HA_R]).toBe(1);
    expect(s.alpha[BJ.HA_R]).toBeGreaterThan(0.9);
    expect(s.body.y[BJ.HA_R]).toBeGreaterThan(1); // above the picture's top
  });
});

describe('leg lifts', () => {
  const target = coach(KNEE_LIFT);
  const lifted = () => seen(KNEE_LIFT);
  const standing = () => seen({});

  it('a knee lifted toward the camera hardly changes the thigh in 2D, but the foot leaves the floor', () => {
    expect(target.flat[4]).toBeLessThan(0.5); // the right thigh points at the camera: no angle to judge
    const up = legLift(standing(), target, 2, STRICTNESS.cardio)!;
    expect(up.w).toBeGreaterThan(1);
    expect(up.s).toBeLessThan(0.3);
    const ok = legLift(lifted(), target, 2, STRICTNESS.cardio)!;
    expect(ok.s).toBe(1);
  });

  it('costs a player who keeps both feet down a clear part of the beat, and lights that leg', () => {
    for (const lv of ['chill', 'cardio', 'sweaty'] as const) {
      const strict = STRICTNESS[lv];
      const pm = createPartMatch();
      const m = matchBodies(standing(), target, null, strict, pm)!;
      expect(rate(m, strict).rating === 'ok' || rate(m, strict).rating === 'miss').toBe(true);
      const lit = new Uint8Array(NUM_PARTS);
      partsToLight(pm, m, strict, lit);
      expect(lit[4]).toBe(1); // right thigh
      expect(rate(matchBodies(lifted(), target, null, strict)!, strict).rating).toBe('perfect');
    }
  });

  it('costs a lift the dancer does not make, and the wrong leg', () => {
    const m = matchBodies(lifted(), coach({}), null, STRICTNESS.cardio)!;
    expect(m).toBeLessThan(STRICTNESS.cardio.cuts[1]);
    const other = matchBodies(seen({ lf: [-0.07, 0.23, 0.2] }), target, null, STRICTNESS.cardio)!;
    expect(other).toBeLessThan(STRICTNESS.cardio.cuts[1]);
  });

  it('does not judge a lift on ordinary standing and stepping', () => {
    const step = { rf: [0.2, 0, 0.1], lf: [-0.12, 0, -0.05] } as Spec;
    expect(legLift(seen(step), coach(step), 2)!.w).toBe(0);
    expect(legLift(seen(step), coach(step), 3)!.w).toBe(0);
    expect(matchBodies(seen(step), coach(step))!).toBeGreaterThan(0.97);
  });

  it('compares the knees when the feet are out of the picture, and judges nothing without them', () => {
    const feetOut = (b: ReturnType<typeof seen>) => {
      b.ok[BJ.AN_R] = b.ok[BJ.AN_L] = 0;
      b.vis[BJ.AN_R] = b.vis[BJ.AN_L] = 0.1;
      return b;
    };
    expect(legLift(feetOut(standing()), target, 2)!.s).toBeLessThan(0.5);
    expect(legLift(feetOut(lifted()), target, 2)!.s).toBe(1);
    const noKnees = feetOut(standing());
    noKnees.ok[BJ.KN_R] = noKnees.ok[BJ.KN_L] = 0;
    noKnees.vis[BJ.KN_R] = noKnees.vis[BJ.KN_L] = 0.1;
    expect(legLift(noKnees, target, 2)).toBeNull();
  });

  it('has no lift to judge for a player body from the camera (the target carries real heights)', () => {
    expect(Number.isNaN(standing().up[BJ.AN_R])).toBe(true);
    expect(legLift(standing(), standing(), 2)).toBeNull();
    expect(LM.AN_R).toBe(28);
  });
});
