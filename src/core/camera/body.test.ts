import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, mirrorPose, solveSkeleton } from '../coach/skeleton';
import { BJ, LM, angleGap, assignPlayers, bodyFromLandmarks, bodyFromSkeleton, segAngle } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { matchBodies } from './score';

const solve = (spec: Parameters<typeof pose>[0]) => solveSkeleton(pose(spec), createSkeleton());

describe('handedness (player vs mirror-style coach)', () => {
  it("puts the player's right hand on the screen right after flipping the camera picture", () => {
    // A person raising their right arm out to the side: in the raw camera picture that hand is on the left.
    const sk = solve({ r: [100, 0, 100, 0] });
    const lm = cameraLandmarks(sk);
    expect(lm[LM.WR_R].x).toBeLessThan(lm[LM.SH_R].x);
    const b = bodyFromLandmarks(lm, 4 / 3);
    expect(b.x[BJ.HA_R]).toBeGreaterThan(b.x[BJ.SH_R]);
    // The coach shows the same move with its R arm on the screen right too.
    const coach = bodyFromSkeleton(sk);
    expect(coach.x[BJ.HA_R]).toBeGreaterThan(coach.x[BJ.SH_R]);
  });

  it('scores a player who mirrors the coach as a match, and the other arm as not', () => {
    const target = bodyFromSkeleton(solve({ r: [160, 0, 170, 0], l: [15, 0, 15, 0] }));
    const same = bodyFromLandmarks(cameraLandmarks(solve({ r: [160, 0, 170, 0], l: [15, 0, 15, 0] })), 4 / 3);
    const wrong = bodyFromLandmarks(cameraLandmarks(solveSkeleton(mirrorPose(pose({ r: [160, 0, 170, 0], l: [15, 0, 15, 0] }), pose({})), createSkeleton())), 4 / 3);
    expect(matchBodies(same, target)!).toBeGreaterThan(0.97);
    expect(matchBodies(wrong, target)!).toBeLessThan(0.6);
  });
});

describe('bodyFromLandmarks', () => {
  it('marks joints off the frame or barely seen as not ok', () => {
    const lm = cameraLandmarks(solve({}));
    lm[LM.AN_R] = { ...lm[LM.AN_R], y: 1.08 };
    lm[LM.WR_L] = { ...lm[LM.WR_L], visibility: 0.2 };
    const b = bodyFromLandmarks(lm, 4 / 3);
    expect(b.ok[BJ.AN_R]).toBe(0);
    expect(b.ok[BJ.HA_L]).toBe(0);
    expect(b.ok[BJ.HA_R]).toBe(1);
    // The raw readings behind ok are kept for the steadier (players.ts).
    expect(b.inside[BJ.AN_R]).toBeCloseTo(-0.08, 9);
    expect(b.vis[BJ.HA_L]).toBeCloseTo(0.2, 9);
    expect(b.vis[BJ.HA_R]).toBeCloseTo(0.99, 9);
    expect(b.ok[BJ.NECK]).toBe(1);
  });

  it('uses y up and the frame aspect for x', () => {
    const b = bodyFromLandmarks(cameraLandmarks(solve({}), 0.5, 16 / 9), 16 / 9);
    expect(b.y[BJ.HEAD]).toBeGreaterThan(b.y[BJ.AN_R]);
    // The same directions as the coach's, whatever the frame's shape.
    const c = bodyFromSkeleton(solve({}));
    expect(angleGap(segAngle(b, BJ.HIP_R, BJ.KN_R), segAngle(c, BJ.HIP_R, BJ.KN_R))).toBeLessThan(0.5);
    expect(angleGap(segAngle(b, BJ.SH_L, BJ.EL_L), segAngle(c, BJ.SH_L, BJ.EL_L))).toBeLessThan(0.5);
  });
});

describe('bodyFromSkeleton', () => {
  it('reports an arm pointing at the camera as foreshortened', () => {
    const side = bodyFromSkeleton(solve({ r: [90, 0, 90, 0] }));
    const front = bodyFromSkeleton(solve({ r: [90, 90, 90, 90] }));
    expect(side.flat[0]).toBeGreaterThan(0.95);
    expect(front.flat[0]).toBeLessThan(0.3);
  });
});

describe('assignPlayers', () => {
  it('makes the left person in the mirrored view player 1', () => {
    const a = bodyFromLandmarks(cameraLandmarks(solve({}), 0.25), 4 / 3); // camera-left = mirrored right
    const b = bodyFromLandmarks(cameraLandmarks(solve({}), 0.75), 4 / 3);
    const [p1, p2] = assignPlayers([a, b], 2, 4 / 3);
    expect(p1).toBe(b);
    expect(p2).toBe(a);
  });

  it('gives a lone person the side of the frame they stand on', () => {
    const a = bodyFromLandmarks(cameraLandmarks(solve({}), 0.8), 4 / 3); // mirrored: left half
    expect(assignPlayers([a], 2, 4 / 3)).toEqual([a, null]);
    expect(assignPlayers([], 2, 4 / 3)).toEqual([null, null]);
    expect(assignPlayers([a], 1, 4 / 3)).toEqual([a]);
  });
});
