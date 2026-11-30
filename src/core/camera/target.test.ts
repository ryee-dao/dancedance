import { describe, expect, it } from 'vitest';
import { MOVES } from '../choreo/moves';
import { PoseEvaluator, timeOfBeat } from '../coach/animator';
import { cameraLayout, fitAspect, type Box, type CameraReserve } from '../coach/cameraLayout';
import { DuoRenderer2D } from '../coach/duoRenderer';
import { fakeDocument } from '../coach/fakeCanvas';
import { loopPlan } from '../coach/loop';
import { StageRenderer2D } from '../coach/renderer';
import { createPose, createSkeleton } from '../coach/skeleton';
import { beatsIn, moveStartAt, targetAt, turnedBy } from './target';

describe('moveStartAt', () => {
  it('is where the run of one move starts (its repeats are the same move)', () => {
    const [a, b] = [MOVES[0], MOVES.find((m) => m.id !== MOVES[0].id)!];
    const inst = (move: typeof a, start: number) => ({ move, mirror: false, start, span: move.beats, half: false, origin: 0, section: 'verse' as const, sig: false, unitStart: false, phrase: 0 });
    const i0 = inst(a, 4), i1 = inst(a, 4 + a.beats), i2 = inst(b, 4 + 2 * a.beats);
    const plan = { grid: Array.from({ length: 80 }, (_, k) => k * 0.5), instances: [i0, i1, i2], period: 0.5 };
    expect(moveStartAt(plan, 1)).toBe(-Infinity); // before the first move
    expect(moveStartAt(plan, 2)).toBe(2);
    expect(moveStartAt(plan, 2 + a.beats * 0.5 + 0.2)).toBe(2); // the repeat
    const bt = (4 + 2 * a.beats) * 0.5;
    expect(moveStartAt(plan, bt)).toBe(bt); // the new move, from its first beat
    expect(moveStartAt(plan, bt + 0.6)).toBe(bt);
    expect(moveStartAt({ grid: [], instances: [], period: 0.5 }, 3)).toBe(-Infinity);
  });
});

describe('targetAt', () => {
  it('compares a side-on move facing the front', () => {
    const m = MOVES.find((x) => x.view && Math.abs(x.view) >= 60)!;
    expect(m).toBeTruthy();
    const plan = loopPlan(m, 0.5);
    const t = timeOfBeat(plan, m.beats / 2); // the middle: shown side-on
    const shown = new PoseEvaluator().evaluate(plan, t, createPose());
    expect(turnedBy(shown)).toBeGreaterThan(45);
    expect(targetAt(new PoseEvaluator(), plan, t, createPose(), createSkeleton())).toBe(true);
  });

  it('has nothing to judge while the dancer is really turned away', () => {
    // A move with a key facing the back (a turn).
    const m = MOVES.find((x) => !x.view && x.keys.some((k) => turnedBy(k.pose) >= 150))!;
    expect(m).toBeTruthy();
    const k = m.keys.find((k) => turnedBy(k.pose) >= 150)!;
    const plan = loopPlan(m, 0.5);
    const t = timeOfBeat(plan, k.at);
    expect(targetAt(new PoseEvaluator(), plan, t, createPose(), createSkeleton())).toBe(false);
  });

  it('lists the beats in (from, to]', () => {
    const plan = { grid: [0, 0.5, 1, 1.5, 2], instances: [], period: 0.5 };
    expect(beatsIn(plan, 0.5, 1.5, [])).toEqual([1, 1.5]);
  });
});

describe('cameraLayout', () => {
  const W = 1920, H = 1080, HUD = H * 0.9;
  const overlapX = (a: { x: number; w: number }, x0: number, x1: number) => a.x < x1 && a.x + a.w > x0;
  const inside = (a: Box, b: Box) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6;
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const players of [1, 2] as const) {
    for (const aspect of [4 / 3, 16 / 9, 3 / 4]) {
      it(`keeps the You tile off the dancers and the score card above the strip (${players}P, camera ${aspect.toFixed(2)})`, () => {
        const l = cameraLayout(W, H, HUD, { players, aspect });
        expect(overlapX(l.you, l.figX0, l.figX1)).toBe(false);
        expect(l.you.y + l.you.h).toBeLessThanOrEqual(HUD + 1e-6);
        expect(l.score.y + l.score.h).toBeLessThan(l.strip!.y);
        expect(l.strip!.x).toBeGreaterThanOrEqual(l.figX1);
        expect(l.strip!.y + l.strip!.h).toBeLessThanOrEqual(HUD + 1e-6);
        expect(l.figX1 - l.figX0).toBeGreaterThan(W * (players === 1 ? 0.38 : 0.45));
      });

      it(`gives the tile the camera picture's shape, large while getting ready (${players}P, camera ${aspect.toFixed(2)})`, () => {
        for (const [w, h] of [[W, H], [1080, 1920]]) {
          const l = cameraLayout(w, h, h * 0.9, { players, aspect });
          // Dancing: one player in landscape gets a tall tile beside the dancer (it follows the body), else the picture's shape.
          if (players === 1 && w > h) expect(l.you.h).toBeGreaterThan(h * 0.7);
          else expect(l.you.w / l.you.h).toBeCloseTo(aspect, 6);
          expect(l.ready.w / l.ready.h).toBeCloseTo(aspect, 6);
          expect(l.ready.w * l.ready.h).toBeGreaterThan(l.you.w * l.you.h * (players === 1 && w > h ? 1.2 : 3));
          expect(inside(l.ready, { x: 0, y: 0, w, h: h * 0.9 })).toBe(true);
          // The get-ready card sits beside (landscape) or under (portrait) the large tile.
          expect(overlaps(l.card, l.ready)).toBe(false);
          expect(l.card.w).toBeGreaterThan(w * 0.3);
          // Portrait: rating pops come under the tile and score card row, not over them.
          if (h > w) expect(l.popMinY).toBeGreaterThan(Math.max(l.you.y + l.you.h, l.score.y + l.score.h));
        }
      });
    }
  }

  it('fits a shape into a box', () => {
    expect(fitAspect({ x: 0, y: 0, w: 400, h: 400 }, 2, 0.5, 1)).toEqual({ x: 0, y: 200, w: 400, h: 200 });
    expect(fitAspect({ x: 10, y: 0, w: 400, h: 300 }, 1, 0, 0)).toEqual({ x: 10, y: 0, w: 300, h: 300 });
  });

  it('lays the renderers out inside it: dancers large in their area, the strip under the score card', () => {
    const doc = fakeDocument();
    const r1 = new StageRenderer2D(doc.createElement('canvas') as unknown as HTMLCanvasElement);
    const r2 = new DuoRenderer2D(doc.createElement('canvas') as unknown as HTMLCanvasElement);
    r1.resize(W, H, true, 0.9);
    const plain1 = r1.layout.scale;
    r2.resize(W, H, true, 0.9);
    const plain2 = r2.layout.scale;
    const one: CameraReserve = { players: 1, aspect: 4 / 3 };
    r1.resize(W, H, true, 0.9, one);
    const c1 = r1.camera!;
    expect(r1.layout.figX).toBeGreaterThan(c1.figX0 + r1.layout.scale * 0.4);
    expect(r1.layout.figX).toBeLessThan(c1.figX1 - r1.layout.scale * 0.4);
    expect(r1.layout.strip).toMatchObject({ ...c1.strip, far: true });
    // Seen from far back the dancer stays about its usual size beside the player's tall tile; the pair not much smaller.
    expect(r1.layout.scale).toBeGreaterThan(plain1 * 0.95);
    expect(c1.you.x + c1.you.w).toBeLessThanOrEqual(c1.figX0);
    expect(c1.you.h).toBeGreaterThan(r1.layout.scale * 1.1);
    r2.resize(W, H, true, 0.9, { players: 2, aspect: 4 / 3 });
    const c2 = r2.camera!;
    expect(r2.layout.scale).toBeGreaterThan(plain2 * 0.75);
    // Player 1's spot (with room for arms) is clear of the tile.
    expect(r2.homeX(1) - r2.layout.scale * 0.45).toBeGreaterThan(c2.figX0 - 1);
    expect(r2.homeX(2) + r2.layout.scale * 0.45).toBeLessThan(c2.figX1 + 1);
    // Without camera scoring nothing moves.
    r1.resize(W, H, true, 0.9);
    expect(r1.camera).toBeNull();
    expect(r1.layout.figX).toBeCloseTo(W * 0.4, 6);
    expect(r1.layout.strip!.far).toBeUndefined();
  });
});
