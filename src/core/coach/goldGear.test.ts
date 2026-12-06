import { describe, expect, it } from 'vitest';
import { fakeDocument, takeOps, type FakeCanvas } from './fakeCanvas';
import { GoldGear } from './goldGear';
import { GEAR_IDS, gearIsHat, type GearId } from './goldOutfit';
import { PIECES } from './goldPieces';
import { FigurePainter } from './renderer';
import { CH, createPose, createSkeleton, solveSkeleton, type Skeleton } from './skeleton';
import type { CoachBuild, CoachStyle } from './styles';

const LOOKS: [CoachStyle, CoachBuild][] = [
  ['classic', 'female'],
  ['classic', 'male'],
  ['human', 'female'],
  ['human', 'male'],
  ['sticker', 'female'],
  ['sticker', 'male'],
];

function pose(kind: 'front' | 'up' | 'cross' | 'back' | 'side'): Skeleton {
  const p = createPose();
  p[CH.RFT_X] = 0.1;
  p[CH.LFT_X] = -0.1;
  p[CH.RA_E] = p[CH.LA_E] = 18;
  p[CH.RF_E] = p[CH.LF_E] = 25;
  if (kind === 'up') p[CH.RA_E] = p[CH.LA_E] = p[CH.RF_E] = p[CH.LF_E] = 170;
  if (kind === 'cross') {
    p[CH.RA_E] = 50; p[CH.RA_P] = 95; p[CH.RF_E] = 95; p[CH.RF_P] = 175;
    p[CH.LA_E] = 55; p[CH.LA_P] = 90; p[CH.LF_E] = 100; p[CH.LF_P] = 170;
  }
  if (kind === 'back') p[CH.SPIN] = 180;
  if (kind === 'side') p[CH.SPIN] = 70;
  const sk = createSkeleton();
  solveSkeleton(p, sk);
  return sk;
}

/** A gear wearing exactly these pieces. */
function wearing(ids: GearId[], build: CoachBuild): GoldGear {
  const g = new GoldGear();
  g.use({ level: 1, dress: { song: 's', section: 0, genre: 'other', pop: false } }, 0, build, 0);
  g.ids = ids;
  g.pieces = ids.map((id) => PIECES[id]);
  g.hatOn = ids.some(gearIsHat);
  g.margin = Math.max(0, ...g.pieces.map((p) => p.margin ?? 0));
  return g;
}

describe('gold gear drawing', () => {
  const doc = fakeDocument({ geometry: true });
  const poses = (['front', 'up', 'cross', 'back', 'side'] as const).map(pose);

  it('every piece on every look and pose draws inside the figure box', () => {
    const canvas = doc.createElement('canvas') as unknown as FakeCanvas;
    canvas.width = 800;
    canvas.height = 800;
    const ctx = canvas.getContext('2d');
    const fp = new FigurePainter();
    const box = new Float64Array(4);
    for (const [style, build] of LOOKS) {
      fp.style = style;
      fp.build = build;
      for (const id of GEAR_IDS) {
        fp.gear = wearing([id], build);
        for (const sk of poses) {
          canvas.ink.length = 0;
          fp.draw(ctx, sk, 400, 700, 500, 1);
          fp.bounds(sk, 400, 700, 500, box);
          for (const b of canvas.ink) {
            const m = 2;
            expect(b.x0, `${style} ${build} ${id}`).toBeGreaterThanOrEqual(box[0] - m);
            expect(b.x1, `${style} ${build} ${id}`).toBeLessThanOrEqual(box[2] + m);
            expect(b.y0, `${style} ${build} ${id}`).toBeGreaterThanOrEqual(box[1] - m);
            expect(b.y1, `${style} ${build} ${id}`).toBeLessThanOrEqual(box[3] + m);
          }
        }
      }
    }
  });

  it('no gold section or no outfit: no gear, nothing extra drawn', () => {
    const g = new GoldGear();
    expect(g.use(null, 0, 'female', 0)).toBeNull();
    expect(g.use({ level: 1, dress: null }, 0, 'female', 0)).toBeNull();
    expect(g.use({ level: 0, dress: { song: 's', section: 0, genre: 'pop', pop: true } }, 0, 'female', 0)).toBeNull();
    const canvas = doc.createElement('canvas') as unknown as FakeCanvas;
    const ctx = canvas.getContext('2d');
    for (const [style, build] of LOOKS) {
      const fp = new FigurePainter();
      fp.style = style;
      fp.build = build;
      takeOps(canvas);
      fp.draw(ctx, poses[0], 400, 700, 500, 1);
      const plain = takeOps(canvas);
      fp.gear = wearing(['cowboyHat', 'pendantChain'], build);
      fp.draw(ctx, poses[0], 400, 700, 500, 1);
      const dressed = takeOps(canvas);
      expect(dressed.fill, `${style} ${build}`).toBeGreaterThan(plain.fill);
      // A piece is a handful of fills and strokes.
      expect(dressed.fill + dressed.stroke - plain.fill - plain.stroke, `${style} ${build}`).toBeLessThan(40);
    }
  });

  it('the outfit follows the stage: picked per section and dancer, popping in', () => {
    const g = new GoldGear();
    const gold = { level: 1, dress: { song: 'song', section: 2, genre: 'country' as const, pop: true } };
    expect(g.use(gold, 0, 'male', 10)).toBe(g);
    const ids = g.ids.slice();
    g.use(gold, 0, 'male', 10.5);
    expect(g.ids).toEqual(ids);
    gold.dress = { ...gold.dress, section: 3 };
    g.use(gold, 0, 'male', 11);
    // A new section is a new pick (it may come out the same; the seed differs).
    expect(g.ids.length).toBeGreaterThan(0);
  });
});
