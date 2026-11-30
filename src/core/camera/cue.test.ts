import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, NUM_PARTS, TORSO, bodyFromLandmarks, bodyFromSkeleton } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { CUE_COLOR_STEPS, CUE_HOLD_MS, JUDGED_HOLD_MS, LIMB_HOLD_MS, LIVE_STRENGTH, MatchCue, RecentTargets, cardioScale, cueColor } from './cue';
import { STRICTNESS } from './strictness';

const solve = (spec: Parameters<typeof pose>[0]) => solveSkeleton(pose(spec), createSkeleton());
const coach = (spec: Parameters<typeof pose>[0]) => bodyFromSkeleton(solve(spec));
const player = (spec: Parameters<typeof pose>[0]) => bodyFromLandmarks(cameraLandmarks(solve(spec)), 4 / 3);

/** Part scores: all right but the given ones. */
const parts = (over: Record<number, number> = {}) => {
  const a = new Array(NUM_PARTS).fill(1);
  for (const [k, v] of Object.entries(over)) a[+k] = v;
  return a;
};

/** Run a cue for `ms` at 60 fps with the same input. */
function run(c: MatchCue, p: number[] | null, overall: number | null, ms: number, from = 0): number {
  const l = p && Float64Array.from(p);
  let t = from;
  for (; t < from + ms; t += 16) c.update(l, overall, t, 16);
  return t;
}

describe('RecentTargets', () => {
  it("finds the wrong parts, on the same side as the player's (the coach's R is the player's right)", () => {
    const r = new RecentTargets();
    r.push(1, coach({ r: [170, 0, 170, 0] })); // right arm up
    const p = new Float64Array(NUM_PARTS);
    const m = r.best(player({}), 1, p); // arms down
    expect(p[0]).toBeLessThan(0.2); // right upper arm and forearm: wrong
    expect(p[1]).toBeLessThan(0.2);
    expect(p[2]).toBeGreaterThan(0.9);
    expect(p[4]).toBeGreaterThan(0.9);
    expect(p[TORSO]).toBeGreaterThan(0.9);
    expect(m!).toBeLessThan(0.5);
    // Raising the LEFT arm instead is still the right arm wrong (and now the left too).
    r.best(player({ l: [170, 0, 170, 0] }), 1, p);
    expect(p[0]).toBeLessThan(0.2);
    expect(p[2]).toBeLessThan(0.2);
  });

  it('allows for a player a little late: the best over the last moments', () => {
    const r = new RecentTargets();
    r.push(1, coach({ r: [170, 0, 170, 0] }));
    r.push(1.3, coach({}));
    const p = new Float64Array(NUM_PARTS);
    expect(r.best(player({ r: [170, 0, 170, 0] }), 1.3, p)!).toBeGreaterThan(0.95);
    // ...but not long ago.
    r.push(1.8, coach({}));
    r.best(player({ r: [170, 0, 170, 0] }), 1.8, p);
    expect(p[0]).toBeLessThan(0.2);
  });

  it("leaves out parts the camera doesn't see and has nothing without a shape", () => {
    const r = new RecentTargets();
    const p = new Float64Array(NUM_PARTS);
    expect(r.best(player({}), 1, p)).toBeNull();
    expect(Array.from(p).every(Number.isNaN)).toBe(true);
    r.push(1, null);
    expect(r.best(player({}), 1, p)).toBeNull();
    r.push(1.1, coach({ r: [170, 0, 170, 0] }));
    const pl = player({});
    pl.ok[BJ.HA_R] = 0;
    pl.ok[BJ.EL_R] = 0;
    r.best(pl, 1.1, p);
    expect(p[0]).toBeNaN();
    expect(p[1]).toBeNaN();
    // A seek back clears.
    r.push(0.5, coach({}));
    r.best(player({ r: [170, 0, 170, 0] }), 0.5, p);
    expect(p[0]).toBeLessThan(0.2);
  });

  it('is stricter on Sweaty than on Chill', () => {
    const r = new RecentTargets();
    r.push(1, coach({ r: [90, 0, 90, 0] }));
    const p = new Float64Array(NUM_PARTS);
    r.best(player({ r: [62, 0, 62, 0] }), 1, p, STRICTNESS.chill);
    const chill = p[0];
    r.best(player({ r: [62, 0, 62, 0] }), 1, p, STRICTNESS.sweaty);
    expect(p[0]).toBeLessThan(chill - 0.2);
  });
});

describe('MatchCue: the live match', () => {
  it('lights a part only after it has been off for a moment (calmly), and puts it out once clearly right', () => {
    const c = new MatchCue();
    let t = run(c, parts({ 0: 0.1 }), 0.5, LIMB_HOLD_MS - 60);
    expect(c.cue.parts[0]).toBe(0);
    t = run(c, parts({ 0: 0.1 }), 0.5, 500, t);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
    expect(c.cue.parts[1]).toBe(0);
    expect(c.cue.alpha).toBe(1);
    expect(c.cue.pulse).toBe(0);
    // A moment in between (0.5) keeps it lit: no flicker on the edge.
    t = run(c, parts({ 0: 0.5 }), 0.6, 600, t);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
    t = run(c, parts(), 1, 800, t);
    expect(c.cue.parts[0]).toBe(0);
    expect(c.cue.match).toBeGreaterThan(0.9);
  });

  it('does not flicker on a jittery part near the edge', () => {
    const c = new MatchCue();
    let t = 0, changes = 0, prev = 0;
    for (let i = 0; i < 300; i++) {
      const v = 0.53 + (i % 2 ? 0.12 : -0.12);
      c.update(Float64Array.from(parts({ 0: v })), 0.7, t, 16);
      t += 16;
      const on = c.cue.parts[0] > 0.25 ? 1 : 0;
      if (on !== prev) changes++;
      prev = on;
    }
    expect(changes).toBe(0);
  });

  it('holds through a missed result, then fades out when nothing is judged', () => {
    const c = new MatchCue();
    let t = run(c, parts({ 0: 0.1 }), 0.4, 800);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
    t = run(c, null, null, CUE_HOLD_MS - 100, t);
    expect(c.cue.alpha).toBe(1);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
    run(c, null, null, 800, t);
    expect(c.cue.alpha).toBe(0);
    expect(c.cue.parts[0]).toBe(0);
  });

  it('shows nothing live for a part that cannot be judged', () => {
    const c = new MatchCue();
    run(c, parts({ 0: NaN, 2: 0.1 }), 0.4, 1000);
    expect(c.cue.parts[0]).toBe(0);
    expect(c.cue.parts[2]).toBe(LIVE_STRENGTH);
  });

  it("takes the level's thresholds", () => {
    const chill = new MatchCue(), sweaty = new MatchCue();
    chill.strict = STRICTNESS.chill;
    sweaty.strict = STRICTNESS.sweaty;
    const v = (STRICTNESS.chill.cueOff + STRICTNESS.sweaty.cueOff) / 2;
    run(chill, parts({ 0: v }), 0.6, 1000);
    run(sweaty, parts({ 0: v }), 0.6, 1000);
    expect(chill.cue.parts[0]).toBe(0);
    expect(sweaty.cue.parts[0]).toBe(LIVE_STRENGTH);
  });

  it('survives NaN / Infinity time steps', () => {
    const c = new MatchCue();
    c.update(Float64Array.from(parts({ 0: 0.1 })), 0.4, 0, NaN);
    c.update(Float64Array.from(parts({ 0: 0.1 })), 0.4, 16, Infinity);
    run(c, parts({ 0: 0.1 }), 0.4, 800, 32);
    expect(Number.isFinite(c.cue.alpha) && Number.isFinite(c.cue.match)).toBe(true);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
  });
});

describe('MatchCue: a judged beat', () => {
  const lit = (...on: number[]) => {
    const a = new Uint8Array(NUM_PARTS);
    for (const i of on) a[i] = 1;
    return a;
  };

  it('lights exactly the judged parts solid at once, with a pulse, even when the live match saw nothing wrong', () => {
    const c = new MatchCue();
    let t = run(c, parts(), 0.95, 500);
    expect(Array.from(c.cue.parts).every((v) => v === 0)).toBe(true);
    c.judge(lit(4, 5, TORSO), 0.3, t);
    t = run(c, parts(), 0.95, 100, t);
    expect(c.cue.parts[4]).toBe(1);
    expect(c.cue.parts[5]).toBe(1);
    expect(c.cue.parts[TORSO]).toBe(1);
    expect(c.cue.parts[0]).toBe(0);
    expect(c.cue.pulse).toBeGreaterThan(0.4);
    // The ring agrees with the rating at once.
    expect(c.cue.match).toBeLessThan(0.5);
    // Held about a beat, the pulse gone, then the live cue again: these parts are right, so they go out.
    t = run(c, parts(), 0.95, JUDGED_HOLD_MS - 200, t);
    expect(c.cue.parts[4]).toBe(1);
    expect(c.cue.pulse).toBe(0);
    run(c, parts(), 0.95, 800, t);
    expect(c.cue.parts[4]).toBe(0);
  });

  it('the next judged beat replaces it, and a Perfect / Good keeps the live cue quiet for as long', () => {
    const c = new MatchCue();
    let t = run(c, parts({ 0: 0.1 }), 0.4, 800);
    expect(c.cue.parts[0]).toBe(LIVE_STRENGTH);
    c.judge(lit(2), 0.35, t);
    t = run(c, parts({ 0: 0.1 }), 0.4, 300, t);
    expect(c.cue.parts[2]).toBe(1);
    expect(c.cue.parts[0]).toBe(0); // the live cue doesn't contradict the rating
    c.judge(null, 0.9, t);
    t = run(c, parts({ 0: 0.1 }), 0.4, JUDGED_HOLD_MS - 100, t);
    expect(Array.from(c.cue.parts).every((v) => v === 0)).toBe(true);
    expect(c.cue.pulse).toBe(0);
  });

  it('shows a judged beat even if the player is not seen right now', () => {
    const c = new MatchCue();
    let t = run(c, parts(), 0.9, 300);
    c.judge(lit(0, 1), 0.2, t);
    t = run(c, null, null, 700, t);
    expect(c.cue.alpha).toBe(1);
    expect(c.cue.parts[0]).toBe(1);
  });
});

describe('cardioScale', () => {
  it("maps a level's cut-offs onto Cardio's", () => {
    const ch = STRICTNESS.chill, sw = STRICTNESS.sweaty, ca = STRICTNESS.cardio;
    for (const s of [ch, sw, ca]) for (let i = 0; i < 3; i++) expect(cardioScale(s.cuts[i], s)).toBeCloseTo(ca.cuts[i], 9);
    expect(cardioScale(0, ch)).toBe(0);
    expect(cardioScale(1, sw)).toBe(1);
    expect(cardioScale(0.5, ca)).toBeCloseTo(0.5, 9);
  });
});

describe('cueColor', () => {
  it('goes pink -> yellow -> teal in a few steps', () => {
    expect(cueColor(0)).toBe('#ff5c8a');
    expect(cueColor(0.575)).toBe('#ffd84a');
    expect(cueColor(1)).toBe('#4be3c0');
    expect(cueColor(NaN)).toBe('#ff5c8a');
    const seen = new Set(Array.from({ length: 101 }, (_, i) => cueColor(i / 100)));
    expect(seen.size).toBe(CUE_COLOR_STEPS);
  });
});
