import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { bodyFromLandmarks } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { ADVICE_MIN_SHOW_MS, ADVICE_SETTLE_MS, HeldAdvice, KNEES_IN_TILT_ADVICE, TILT_ROOM, adviceLines, checkFrame, frameAdvice } from './framing';

describe('HeldAdvice', () => {
  it('shows the first advice at once', () => {
    expect(new HeldAdvice().update('Step back', 0)).toBe('Step back');
  });

  it('ignores advice that flips back and forth faster than it settles', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    let changes = 0, last: string | null = 'A';
    // Flicker between A and B every 150 ms for 5 s (B never lasts ADVICE_SETTLE_MS).
    for (let t = 0; t < 5000; t += 50) {
      const shown = h.update(Math.floor(t / 150) % 2 ? 'B' : 'A', t);
      if (shown !== last) changes++;
      last = shown;
    }
    expect(changes).toBe(0);
  });

  it('switches once the shown advice has been out of date for a moment, and keeps it up long enough to read', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    // Out of date from 2000: changes at 2000 + settle.
    expect(h.update('B', 2000)).toBe('A');
    expect(h.update('B', 2000 + ADVICE_SETTLE_MS - 1)).toBe('A');
    expect(h.update('B', 2000 + ADVICE_SETTLE_MS)).toBe('B');
    const at = 2000 + ADVICE_SETTLE_MS;
    // C straight after: B stays at least ADVICE_MIN_SHOW_MS.
    expect(h.update('C', at + 10)).toBe('B');
    expect(h.update('C', at + ADVICE_SETTLE_MS + 20)).toBe('B');
    expect(h.update('C', at + ADVICE_MIN_SHOW_MS)).toBe('C');
  });

  it('settles on what is true when the situation keeps changing', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    h.update('B', 2000);
    h.update('C', 2200);
    expect(h.update('C', 2000 + ADVICE_SETTLE_MS)).toBe('C');
  });

  it('goes to "all in" (null) the same way', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    expect(h.update(null, 2000)).toBe('A');
    expect(h.update(null, 2000 + ADVICE_SETTLE_MS)).toBeNull();
  });
});

describe('adviceLines', () => {
  it('labels two players and leaves out whoever is fully in', () => {
    expect(adviceLines([null, null])).toBeNull();
    expect(adviceLines(['Step back', null])).toEqual(['Player 1 (left): step back']);
    expect(adviceLines([null, 'Step in front of the camera'])).toEqual(['Player 2 (right): step in front of the camera']);
    expect(adviceLines(['Step back'])).toEqual(['Step back']);
  });
});

describe('frameAdvice: tilt the camera', () => {
  // A standing person, the picture's edges moved by `dy` (frame heights; + = the person lower in the picture).
  const at = (dy: number) => {
    const lm = cameraLandmarks(solveSkeleton(pose({}), createSkeleton())).map((p) => ({ ...p, y: p.y + dy }));
    for (const p of lm) if (p.y < 0 || p.y > 1) p.visibility = 0.3;
    return checkFrame(bodyFromLandmarks(lm, 4 / 3));
  };

  it('says to tilt down when the legs are cut off at the bottom and there is room above the head', () => {
    const c = at(0.3);
    expect(c.ok).toBe(false);
    expect(c.topRoom).toBeGreaterThan(TILT_ROOM);
    expect(frameAdvice(c)).toBe('Tilt the camera down a little: your knees are out of the frame');
  });

  it('says to tilt up when the head is cut off at the top and there is room below the feet', () => {
    const c = at(-0.25);
    expect(c.missing).toContain('head');
    expect(c.bottomRoom).toBeGreaterThan(TILT_ROOM);
    expect(frameAdvice(c)).toBe('Tilt the camera up a little: your head is out of the frame');
  });

  it('says to step back when there is no room to tilt into', () => {
    // Close to the camera: cut at the bottom with the head near the top.
    const lm = cameraLandmarks(solveSkeleton(pose({}), createSkeleton())).map((p) => ({ ...p, x: 0.5 + (p.x - 0.5) * 1.6, y: 0.05 + (p.y - 0.12) * 1.6 }));
    for (const p of lm) if (p.y < 0 || p.y > 1) p.visibility = 0.3;
    const c = checkFrame(bodyFromLandmarks(lm, 4 / 3));
    expect(c.missing).toContain('knees');
    expect(frameAdvice(c)).toBe('Step back: your knees are out of the frame');
  });

  it('hints at a tilt for feet that are out when there is room above', () => {
    const c = at(0.13);
    expect(c.ok).toBe(true);
    expect(c.full).toBe(false);
    expect(frameAdvice(c)).toBe(KNEES_IN_TILT_ADVICE);
  });
});
