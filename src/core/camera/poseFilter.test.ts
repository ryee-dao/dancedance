import { describe, expect, it } from 'vitest';
import { ARM, pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, bodyFromLandmarks, copyBody, type Body2D } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { PlayerTracker } from './players';
import { BodyGuard, FLIP_HOLD_MS, JointFilter, sectionYaw, swapPairs, type TrackedBody } from './poseFilter';

const A = 4 / 3;
/** A person facing the camera, arms out (sides easy to tell apart). */
const person = (): Body2D => bodyFromLandmarks(cameraLandmarks(solveSkeleton(pose({ r: ARM.out, l: ARM.low }), createSkeleton()), 0.5), A);

/** World landmarks with the shoulders, hips, knees and ankles turned `yaw` degrees (0 = facing the camera). */
function world(yaw: number, legsYaw = yaw): Float32Array {
  const w = new Float32Array(33 * 3);
  const put = (r: number, l: number, half: number, y: number, deg: number) => {
    const c = Math.cos((deg * Math.PI) / 180) * half, s = Math.sin((deg * Math.PI) / 180) * half;
    w.set([-c, y, -s], r * 3);
    w.set([c, y, s], l * 3);
  };
  put(12, 11, 0.18, -0.5, yaw);
  put(24, 23, 0.1, 0, yaw);
  put(26, 25, 0.12, 0.45, legsYaw);
  put(28, 27, 0.15, 0.85, legsYaw);
  return w;
}

const reading = (b: Body2D, w: Float32Array): TrackedBody => Object.assign(copyBody(b), { world: w });
const sameSides = (a: Body2D, b: Body2D) => [BJ.SH_R, BJ.HA_R, BJ.HIP_R, BJ.AN_R].every((j) => Math.abs(a.x[j] - b.x[j]) < 1e-9);

describe('sectionYaw', () => {
  it('reads which way a section faces from the 3D estimate', () => {
    expect(sectionYaw(world(0), [[BJ.SH_R, BJ.SH_L]], 0.1)).toBeCloseTo(0);
    expect(Math.abs(sectionYaw(world(180), [[BJ.SH_R, BJ.SH_L]], 0.1))).toBeCloseTo(180);
    expect(sectionYaw(world(70), [[BJ.HIP_R, BJ.HIP_L]], 0.1)).toBeCloseTo(70);
    expect(sectionYaw(null, [[BJ.SH_R, BJ.SH_L]], 0.1)).toBeNaN();
  });
});

describe('BodyGuard', () => {
  it('puts back a one-reading whole-body left / right swap, and leaves the readings around it alone', () => {
    const g = new BodyGuard();
    const b = person();
    let now = 0;
    for (let i = 0; i < 5; i++) expect(g.step(reading(b, world(3 * (i % 2))), (now += 33))).toBe(0);
    const flipped = reading(b, world(178));
    swapPairs(flipped);
    expect(g.step(flipped, (now += 33))).toBe(3);
    expect(sameSides(flipped, b)).toBe(true);
    const next = reading(b, world(2));
    expect(g.step(next, (now += 33))).toBe(0);
    expect(sameSides(next, b)).toBe(true);
  });

  it('puts back legs swapped on their own', () => {
    const g = new BodyGuard();
    const b = person();
    g.step(reading(b, world(0)), 0);
    const r = reading(b, world(0, 176));
    swapPairs(r, [
      [BJ.KN_R, BJ.KN_L],
      [BJ.AN_R, BJ.AN_L],
    ]);
    expect(g.step(r, 33)).toBe(1);
    expect(sameSides(r, b)).toBe(true);
  });

  it('never swaps a real turn, even a fast one seen at a low frame rate', () => {
    for (const [degPerS, fps] of [
      [720, 30],
      [720, 10],
      [1000, 12],
      [200, 30],
    ]) {
      const g = new BodyGuard();
      const b = person();
      const dt = 1000 / fps;
      for (let t = 0; t <= 2000; t += dt) {
        const yaw = Math.min(360, (t / 1000) * degPerS);
        const r = reading(b, world(((yaw + 180) % 360) - 180));
        // The tracker labels a back-facing reading the way it sees it: mirror-wise.
        const back = Math.cos((yaw * Math.PI) / 180) < 0;
        if (back) swapPairs(r);
        expect(g.step(r, t), `${degPerS} deg/s at ${fps} fps, t=${t}`).toBe(0);
      }
    }
  });

  it('gives up after FLIP_HOLD_MS: a swap that stays is the tracker’s reading', () => {
    const g = new BodyGuard();
    const b = person();
    g.step(reading(b, world(0)), 0);
    let swapped = 0;
    for (let t = 33; t < 1000; t += 33) if (g.step(reading(b, world(180)), t)) swapped++;
    expect(swapped).toBeGreaterThan(0);
    expect(swapped).toBeLessThanOrEqual(Math.ceil(FLIP_HOLD_MS / 33) + 1);
  });

  it('changes nothing without the 3D estimate', () => {
    const g = new BodyGuard();
    const b = person();
    g.step(copyBody(b), 0);
    const f = copyBody(b);
    swapPairs(f);
    expect(g.step(f, 33)).toBe(0);
  });
});

describe('swapPairs', () => {
  it('swaps positions, flags, visibility and limb flatness together', () => {
    const b = person();
    b.vis[BJ.HA_R] = 0.2;
    b.ok[BJ.HA_R] = 0;
    b.flat[1] = 0.5; // right forearm
    const s = copyBody(b);
    swapPairs(s);
    expect(s.x[BJ.HA_L]).toBe(b.x[BJ.HA_R]);
    expect(s.vis[BJ.HA_L]).toBe(0.2);
    expect(s.ok[BJ.HA_L]).toBe(0);
    expect(s.flat[3]).toBe(0.5); // left forearm
    swapPairs(s);
    expect(sameSides(s, b)).toBe(true);
  });
});

describe('JointFilter', () => {
  it('calms a held pose and follows a fast move', () => {
    const f = new JointFilter();
    const b = person();
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) - 0.5;
    const j = BJ.HA_R;
    const x0 = b.x[j];
    let rawJit = 0, outJit = 0, prevRaw = x0, prevOut = x0;
    for (let i = 0; i < 60; i++) {
      const r = copyBody(b);
      r.x[j] = x0 + rnd() * 0.01;
      const raw = r.x[j];
      f.step(r, i * 33);
      if (i > 5) {
        rawJit += Math.abs(raw - prevRaw);
        outJit += Math.abs(r.x[j] - prevOut);
      }
      prevRaw = raw;
      prevOut = r.x[j];
    }
    expect(outJit).toBeLessThan(rawJit * 0.5);
    // A fast move (the hand travelling 2 torso lengths a second): within a few readings of it.
    let x = x0, out = x0;
    for (let i = 60; i < 75; i++) {
      x += 0.02;
      const r = copyBody(b);
      r.x[j] = x;
      f.step(r, i * 33);
      out = r.x[j];
    }
    expect(x - out).toBeLessThan(0.02 * 2);
  });
});

describe('PlayerTracker with the guard', () => {
  it('scores and draws a mirror-wise glitch with the sides put back', () => {
    const t = new PlayerTracker(1);
    const b = person();
    let now = 0;
    for (let i = 0; i < 4; i++) t.update([reading(b, world(0))], (now += 33), A);
    const f = reading(b, world(180));
    swapPairs(f);
    t.update([f], (now += 33), A);
    const cur = t.current()[0];
    expect(cur && sameSides(cur, b)).toBe(true);
    const st = t.steady(now, 300)[0]!;
    expect(st.x[BJ.HA_R]).toBeGreaterThan(st.x[BJ.HA_L]);
  });
});
