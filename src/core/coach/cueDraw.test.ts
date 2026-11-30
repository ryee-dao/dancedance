import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CoachCue } from '../camera/cue';
import { DuoRenderer2D, type DuoSceneInfo } from './duoRenderer';
import { fakeDocument, takeOps, type FakeCanvas, type FakeDocument } from './fakeCanvas';
import { StageRenderer2D, type SceneInfo } from './renderer';
import { createSkeleton, solveSkeleton, createPose } from './skeleton';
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

const scene: SceneInfo = { t: 1, beat: 2, half: false, energy: 0.3, strip: null };
const sk = solveSkeleton(createPose(), createSkeleton());
/** A cue lighting the given parts (body.ts PART_NAMES order; 8 = the torso). */
const cue = (lit: number[], alpha = 1): CoachCue => {
  const parts = new Float64Array(9);
  lit.forEach((v, i) => (parts[i] = v));
  return { alpha, match: 0.5, parts, pulse: 0 };
};

describe('the live cue on the dancer', () => {
  for (const tier of [{ cached: false }, { cached: true }, { cached: true, sprites: true }]) {
    it(`draws the ring and each wrong part over the dancer, and nothing without a cue (${JSON.stringify(tier)})`, () => {
      const cv = doc.createElement('canvas') as unknown as FakeCanvas & HTMLCanvasElement;
      const r = new StageRenderer2D(cv);
      r.quality = tier;
      r.resize(1280, 720, true, 0.9, { players: 1, aspect: 4 / 3 });
      // A few frames per state first (the sprite tiers make their sprites over the first frames).
      const frame = () => {
        for (let i = 0; i < 20; i++) r.render(sk, scene);
        takeOps(cv);
        r.render(sk, scene);
        return takeOps(cv);
      };
      const none = frame().stroke;
      r.cue = cue([0, 0, 0, 0], 0);
      expect(frame().stroke).toBe(none); // a faded-out cue draws nothing
      r.cue = cue([1, 0, 0, 0]);
      const one = frame().stroke;
      r.cue = cue([1, 1, 0, 0]);
      const two = frame().stroke;
      // The wrong arm segments are one stroke of colour between them (so they do not double where they meet); the legs are another.
      expect(two - one).toBe(0);
      expect(one).toBeGreaterThan(none);
      r.cue = cue([1, 1, 0, 0, 1]);
      expect(frame().stroke - two).toBe(1);
      // The torso is a fill only.
      r.cue = cue([1, 1, 0, 0]);
      const fills = frame().fill;
      r.cue = cue([1, 1, 0, 0, 0, 0, 0, 0, 1]);
      const torso = frame();
      expect(torso.stroke - two).toBe(0);
      expect(torso.fill - fills).toBe(1);
      // Lit at nothing: just the ring.
      r.cue = cue([]);
      const ring = frame().stroke;
      expect(one - ring).toBe(1);
      r.cue = null;
      expect(frame().stroke).toBe(none);
    });
  }

  it('duo: each dancer shows its own player\'s cue', () => {
    const cv = doc.createElement('canvas') as unknown as FakeCanvas & HTMLCanvasElement;
    const r = new DuoRenderer2D(cv);
    r.resize(1280, 720, true, 0.9, { players: 2, aspect: 4 / 3 });
    const s: DuoSceneInfo = { t: 1, beat: 2, half: false, energy: 0.3, strip: null, z1: 0, z2: 0, prop: null };
    r.render(sk, sk, s);
    const base = takeOps(cv);
    r.cues[1] = cue([1, 0, 0, 0]);
    r.render(sk, sk, s);
    const p2 = takeOps(cv);
    expect(p2.stroke - base.stroke).toBe(1);
    expect(p2.fill - base.fill).toBe(1); // the match pool inside player 2's ring
  });
});
