import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeDocument, takeOps, type FakeCanvas, type FakeDocument } from './fakeCanvas';
import { ARM, pose } from './poses';
import { FigurePainter, StageRenderer2D, type SceneInfo } from './renderer';
import { SIDE_EDGE, SIDE_LEFT, SIDE_RIGHT, drawSideMarks } from './sideMarks';
import { createSkeleton, solveSkeleton } from './skeleton';
import { setSharedSpriteCache } from './sprites';

let doc: FakeDocument;
const g = globalThis as { document?: unknown };
const saved = g.document;
beforeAll(() => {
  doc = fakeDocument();
  g.document = doc;
});
afterAll(() => {
  g.document = saved;
  setSharedSpriteCache(null);
});

/** A context that records each stroke's colour and the mean x of the path it strokes. */
function recorder() {
  const strokes: { color: string; x: number }[] = [];
  let xs: number[] = [];
  const c = {
    globalAlpha: 1,
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    setTransform() {},
    beginPath() {
      xs = [];
    },
    moveTo(x: number) {
      xs.push(x);
    },
    lineTo(x: number) {
      xs.push(x);
    },
    stroke() {
      strokes.push({ color: String(c.strokeStyle), x: xs.reduce((a, b) => a + b, 0) / xs.length });
    },
  };
  return { c: c as unknown as CanvasRenderingContext2D, strokes };
}

function marks(spin: number) {
  const sk = solveSkeleton(pose({ spin, r: ARM.out, l: ARM.out }), createSkeleton());
  const fp = new FigurePainter();
  fp.project(sk, 500, 600, 300);
  const { c, strokes } = recorder();
  drawSideMarks(c, fp, sk, 300);
  return strokes;
}

describe('side marks', () => {
  it('draws the edge, then the right side in its colour on the screen right and the left on the left (three strokes)', () => {
    const s = marks(0);
    expect(s.map((v) => v.color)).toEqual([SIDE_EDGE, SIDE_RIGHT, SIDE_LEFT]);
    expect(s[1].x).toBeGreaterThan(s[2].x);
  });

  it('keeps the colour with the body side when the dancer faces away (the right band is then on the screen left)', () => {
    const s = marks(180);
    expect(s.map((v) => v.color)).toEqual([SIDE_EDGE, SIDE_RIGHT, SIDE_LEFT]);
    expect(s[1].x).toBeLessThan(s[2].x);
  });

  for (const tier of [{ cached: false }, { cached: true }, { cached: true, sprites: true }]) {
    it(`are on the dancer only while camera scoring is on (${JSON.stringify(tier)})`, () => {
      const scene: SceneInfo = { t: 1, beat: 2, half: false, energy: 0.3, strip: null };
      const sk = solveSkeleton(pose({}), createSkeleton());
      const strokes = (cam: boolean) => {
        const cv = doc.createElement('canvas') as unknown as FakeCanvas & HTMLCanvasElement;
        const r = new StageRenderer2D(cv);
        r.quality = tier;
        r.resize(1280, 720, true, 0.9, cam ? { players: 1, aspect: 4 / 3 } : null);
        for (let i = 0; i < 20; i++) r.render(sk, scene);
        takeOps(cv);
        r.render(sk, scene);
        return takeOps(cv).stroke;
      };
      // No strip in the scene: the only difference is the marks (an edge and one stroke per side).
      const on = strokes(true), off = strokes(false);
      expect(on - off).toBe(3);
    });
  }
});
