import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, bodyFromLandmarks, copyBody } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { BODY_HOLD_MS, EASE_TAU_MS, JOINT_HOLD_MS, ShapeSmoother } from './smooth';

const body = (cx = 0.5) => bodyFromLandmarks(cameraLandmarks(solveSkeleton(pose({}), createSkeleton()), cx), 4 / 3);
const DT = 1000 / 60;

/** Run the smoother at 60 fps from t0 to t1 with a fixed source. */
function run(s: ShapeSmoother, src: ReturnType<typeof body> | null, id: number, seenAt: number, t0: number, t1: number): void {
  for (let t = t0 + DT; t <= t1 + 1e-9; t += DT) s.step(src, id, seenAt, t, DT);
}

describe('ShapeSmoother', () => {
  it('fades a new person in, then eases toward each new result instead of jumping', () => {
    const s = new ShapeSmoother();
    const a = body(0.5);
    s.step(a, 1, 0, 0, DT);
    run(s, a, 1, 0, 0, 200);
    expect(s.bodyAlpha).toBe(1);
    expect(s.body.x[BJ.HIP_L]).toBeCloseTo(a.x[BJ.HIP_L], 9);
    const b = body(0.45); // moved
    const gap = b.x[BJ.HIP_L] - a.x[BJ.HIP_L];
    s.step(b, 1, 200, 200 + DT, DT);
    const moved = s.body.x[BJ.HIP_L] - a.x[BJ.HIP_L];
    expect(moved / gap).toBeGreaterThan(0.1);
    expect(moved / gap).toBeLessThan(0.5);
    run(s, b, 1, 200, 200 + DT, 200 + 5 * EASE_TAU_MS);
    expect(s.body.x[BJ.HIP_L]).toBeCloseTo(b.x[BJ.HIP_L], 2);
  });

  it('holds a joint that drops for a moment, and fades one that stays gone', () => {
    const s = new ShapeSmoother();
    const a = body();
    run(s, a, 1, 0, 0, 300);
    const gone = copyBody(a);
    gone.ok[BJ.HA_R] = 0;
    run(s, gone, 1, 300, 300, 300 + JOINT_HOLD_MS - 20);
    expect(s.alpha[BJ.HA_R]).toBe(1);
    run(s, a, 1, 600, 300 + JOINT_HOLD_MS - 20, 700);
    expect(s.alpha[BJ.HA_R]).toBe(1);
    run(s, gone, 1, 700, 700, 1500);
    expect(s.alpha[BJ.HA_R]).toBe(0);
    expect(s.body.ok[BJ.HA_R]).toBe(0);
  });

  it('holds a body that is missed for a moment, then fades it out', () => {
    const s = new ShapeSmoother();
    const a = body();
    run(s, a, 1, 0, 0, 300);
    // Not seen since 300: held for BODY_HOLD_MS.
    run(s, a, 1, 300, 300, 300 + BODY_HOLD_MS - 10);
    expect(s.bodyAlpha).toBe(1);
    run(s, null, -1, 300, 300 + BODY_HOLD_MS, 300 + BODY_HOLD_MS + 600);
    expect(s.visible).toBe(false);
  });

  it('starts afresh (no sliding across the picture) when someone else takes the slot', () => {
    const s = new ShapeSmoother();
    run(s, body(0.2), 1, 0, 0, 300);
    const other = body(0.8);
    s.step(other, 2, 300, 300 + DT, DT);
    expect(s.body.x[BJ.HIP_L]).toBeCloseTo(other.x[BJ.HIP_L], 9);
    // ...without blinking out first.
    expect(s.bodyAlpha).toBe(1);
    expect(s.alpha[BJ.HIP_L]).toBe(1);
  });
});

describe('ShapeSmoother: never stuck gone', () => {
  it('fades a returning body back in after a full fade-out (same id or a new one)', () => {
    for (const back of [1, 2]) {
      const s = new ShapeSmoother();
      const a = body();
      run(s, a, 1, 0, 0, 300);
      expect(s.visible).toBe(true);
      // Gone: nothing for a second, then a body with no joints seen (a close-up), then the whole body again.
      run(s, null, -1, 300, 300, 1300);
      expect(s.visible).toBe(false);
      const blind = copyBody(a);
      blind.ok.fill(0);
      run(s, blind, back, 1400, 1300, 1700);
      run(s, a, back, 2000, 1700, 2000);
      expect(s.bodyAlpha).toBe(1);
      expect(Math.min(...s.alpha)).toBeCloseTo(1, 6);
    }
  });

  it('recovers from a NaN head size or position instead of keeping it', () => {
    const s = new ShapeSmoother();
    const a = body();
    run(s, a, 1, 0, 0, 200);
    const bad = copyBody(a);
    bad.headR = NaN;
    bad.x[BJ.HA_R] = NaN;
    s.step(bad, 1, 210, 210, DT);
    expect(Number.isFinite(s.body.headR)).toBe(true);
    expect(Number.isFinite(s.body.x[BJ.HA_R])).toBe(true);
    // Even a NaN that got in is replaced by the next good result.
    (s.body as { headR: number }).headR = NaN;
    s.body.x[BJ.HIP_L] = NaN;
    s.step(a, 1, 230, 230, DT);
    expect(s.body.headR).toBeCloseTo(a.headR, 9);
    expect(s.body.x[BJ.HIP_L]).toBeCloseTo(a.x[BJ.HIP_L], 9);
    s.step(a, 1, 250, 250, NaN);
    expect(s.bodyAlpha).toBe(1);
  });
});
