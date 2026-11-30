import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, LM, bodyFromLandmarks, bodyCenterX, type Body2D, type Landmark } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { checkFrame } from './framing';
import { CONFIRM_HITS, LOST_MS, PlayerTracker, SWAP_MS, bestMatch } from './players';

const A = 4 / 3;
const lmAt = (cx: number): Landmark[] => cameraLandmarks(solveSkeleton(pose({}), createSkeleton()), cx);
/** A person standing at camera-picture x = cx (the mirrored view puts them at 1 - cx). */
const person = (cx: number, edit?: (lm: Landmark[]) => void): Body2D => {
  const lm = lmAt(cx);
  edit?.(lm);
  return bodyFromLandmarks(lm, A);
};
const slotOf = (t: PlayerTracker, b: Body2D | null): number => t.current().findIndex((x) => x !== null && b !== null && Math.abs(bodyCenterX(x) - bodyCenterX(b)) < 1e-9);

describe('PlayerTracker: slots', () => {
  it('keeps a lone person on their slot as they sway across the middle', () => {
    const t = new PlayerTracker(2);
    let now = 0;
    // Mirrored view: camera x 0.55 -> left half -> player 1.
    t.update([person(0.55)], now, A);
    expect(t.current()[0]).not.toBeNull();
    for (let i = 0; i < 60; i++) {
      now += 130;
      t.update([person(0.5 + 0.08 * Math.sin(i))], now, A);
      expect(t.current()[0]).not.toBeNull();
      expect(t.current()[1]).toBeNull();
    }
  });

  it('puts a lone person who is lost and comes back on the side they now stand on', () => {
    const t = new PlayerTracker(2);
    t.update([person(0.7)], 0, A); // mirrored: left -> P1
    expect(t.current()[0]).not.toBeNull();
    t.update([], 100, A);
    t.update([person(0.3)], 100 + LOST_MS + 200, A); // mirrored: right -> P2
    expect(t.current()[1]).not.toBeNull();
    expect(t.current()[0]).toBeNull();
  });

  it('holds a slot through a short dropout (the same person)', () => {
    const t = new PlayerTracker(2);
    t.update([person(0.55)], 0, A);
    const id = t.track(0)!.id;
    t.update([], 130, A);
    expect(t.current()[0]).toBeNull(); // scoring: not seen in this result
    expect(t.steady(130, 300)[0]).not.toBeNull(); // the gate: still there
    t.update([person(0.45)], 260, A);
    expect(t.track(0)!.id).toBe(id);
  });

  it('ignores a one-frame ghost beside a tracked person', () => {
    const t = new PlayerTracker(2);
    const me = person(0.6);
    t.update([me], 0, A);
    t.update([me, person(0.2)], 130, A);
    expect(t.current()[1]).toBeNull();
    t.update([me], 260, A);
    expect(t.current()[0]).not.toBeNull();
    expect(t.current()[1]).toBeNull();
  });

  it('gives a second real person the free slot once confirmed', () => {
    const t = new PlayerTracker(2);
    const me = person(0.7);
    t.update([me], 0, A);
    for (let i = 1; i <= CONFIRM_HITS; i++) t.update([me, person(0.3)], i * 130, A);
    expect(t.current()[0]).not.toBeNull();
    expect(t.current()[1]).not.toBeNull();
  });

  it('sorts two people who arrive together left (P1) / right (P2) in the mirrored view', () => {
    const t = new PlayerTracker(2);
    const camLeft = person(0.25), camRight = person(0.75);
    t.update([camLeft, camRight], 0, A);
    // Camera-right is mirrored-left: player 1.
    expect(slotOf(t, camRight)).toBe(0);
    expect(slotOf(t, camLeft)).toBe(1);
    // The tracker's own order flipping changes nothing.
    t.update([camRight, camLeft], 130, A);
    expect(slotOf(t, camRight)).toBe(0);
  });

  it('follows two people who cross over and stay swapped, but not a brief overlap', () => {
    const t = new PlayerTracker(2);
    let now = 0;
    const step = (a: number, b: number) => {
      now += 130;
      t.update([person(a), person(b)], now, A);
    };
    t.update([person(0.75), person(0.25)], now, A);
    const p1 = t.track(0)!.id;
    // They walk past each other.
    for (let i = 0; i <= 10; i++) step(0.75 - 0.05 * i, 0.25 + 0.05 * i);
    // Briefly the wrong way round: no swap yet.
    expect(t.track(0)!.id).toBe(p1);
    for (let k = 0; k < Math.ceil(SWAP_MS / 130) + 1; k++) step(0.25, 0.75);
    expect(t.track(0)!.id).not.toBe(p1);
    expect(t.track(1)!.id).toBe(p1);
  });

  it('matches the nearest detections to tracked people', () => {
    expect(bestMatch([0.2, 1.0], [1.05, 0.25], 0.4)).toEqual([
      [0, 1],
      [1, 0],
    ]);
    expect(bestMatch([0.2], [1.2], 0.4)).toEqual([]);
  });
});

describe('PlayerTracker: steadied joints', () => {
  const kneesAt = (y: number, vis: number) => (lm: Landmark[]) => {
    for (const k of [LM.KN_L, LM.KN_R]) lm[k] = { ...lm[k], y, visibility: vis };
  };

  it('keeps a knee on the bottom edge in while it jitters across the edge and the visibility threshold', () => {
    const t = new PlayerTracker(1);
    t.update([person(0.5, kneesAt(0.97, 0.8))], 0, A);
    expect(t.steady(0, 300)[0]!.ok[BJ.KN_L]).toBe(1);
    const readings: [number, number][] = [
      [0.995, 0.6],
      [1.01, 0.45],
      [0.98, 0.32],
      [1.02, 0.5],
      [0.99, 0.4],
    ];
    readings.forEach(([y, v], i) => {
      t.update([person(0.5, kneesAt(y, v))], (i + 1) * 130, A);
      expect(t.steady((i + 1) * 130, 300)[0]!.ok[BJ.KN_L]).toBe(1);
      expect(checkFrame(t.steady((i + 1) * 130, 300)[0]).ok).toBe(true);
    });
    // The raw body (scoring) is untouched: that knee is out by the strict rule.
    expect(t.current()[0]!.ok[BJ.KN_L]).toBe(0);
  });

  it('lets a knee that has really left the frame go at once', () => {
    const t = new PlayerTracker(1);
    t.update([person(0.5, kneesAt(0.95, 0.9))], 0, A);
    t.update([person(0.5, kneesAt(1.08, 0.9))], 130, A);
    expect(t.steady(130, 300)[0]!.ok[BJ.KN_L]).toBe(0);
  });

  it("doesn't let an edge knee in until it is clearly in", () => {
    const t = new PlayerTracker(1);
    t.update([person(0.5, kneesAt(1.02, 0.6))], 0, A);
    expect(t.steady(0, 300)[0]!.ok[BJ.KN_L]).toBe(0);
    t.update([person(0.5, kneesAt(1.0, 0.6))], 130, A);
    expect(t.steady(130, 300)[0]!.ok[BJ.KN_L]).toBe(0);
    t.update([person(0.5, kneesAt(0.97, 0.7))], 260, A);
    expect(t.steady(260, 300)[0]!.ok[BJ.KN_L]).toBe(1);
  });

  it('holds longer when the tracker is slow', () => {
    const t = new PlayerTracker(1);
    for (let i = 0; i < 20; i++) t.update([person(0.5)], i * 400, A);
    expect(t.hold(300)).toBeGreaterThanOrEqual(900);
    expect(t.steady(19 * 400 + 380, 300)[0]).not.toBeNull();
  });
});

describe('PlayerTracker: someone lost comes back', () => {
  it('one player: walking right up to the camera and back, or away and back, always ends on the slot again', () => {
    const t = new PlayerTracker(1);
    let now = 0;
    const step = (people: Body2D[]) => {
      now += 70;
      t.update(people, now, A);
    };
    for (let i = 0; i < 10; i++) step([person(0.5)]);
    // A close-up far from where they stood (the centre jumps), while the old track is still held.
    for (let i = 0; i < 20; i++) step([person(0.95, (lm) => lm.forEach((p) => (p.visibility = 0.2)))]);
    // Back where they were: on the slot again as soon as they are confirmed (no waiting out the close-up's hold).
    step([person(0.5)]);
    step([person(0.5)]);
    expect(t.current()[0]).not.toBeNull();
    // Gone for a few seconds, then back somewhere else.
    for (let i = 0; i < 60; i++) step([]);
    expect(t.current()[0]).toBeNull();
    step([person(0.15)]);
    expect(t.current()[0]).not.toBeNull();
  });

  it('ignores a body with no usable position instead of breaking the matching', () => {
    const t = new PlayerTracker(1);
    t.update([person(0.5)], 0, A);
    const nan = person(0.5, (lm) => lm.forEach((p) => ((p.x = NaN), (p.y = NaN))));
    t.update([nan], 70, A);
    t.update([person(0.5)], 140, A);
    expect(t.current()[0]).not.toBeNull();
    expect(Number.isFinite(t.interval)).toBe(true);
    t.update([person(0.5)], NaN, A);
    expect(Number.isFinite(t.interval)).toBe(true);
    expect(t.current()[0]).not.toBeNull();
  });
});
