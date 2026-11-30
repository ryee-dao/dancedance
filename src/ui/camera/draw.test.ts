import { describe, expect, it } from 'vitest';
import { bodyFromLandmarks, type Landmark } from '../../core/camera/body';
import { bodiesBox, easeBox, type ViewBox } from './draw';

describe('easeBox', () => {
  it('eases toward the target, ignores a target that is not all numbers, and never keeps a NaN', () => {
    const v: ViewBox = { x0: 0, y0: 0, x1: 1, y1: 1 };
    easeBox(v, { x0: 1, y0: 1, x1: 2, y1: 2 }, 0.5);
    expect(v).toEqual({ x0: 0.5, y0: 0.5, x1: 1.5, y1: 1.5 });
    easeBox(v, { x0: NaN, y0: 1, x1: Infinity, y1: 2 }, 0.5);
    expect(v).toEqual({ x0: 0.5, y0: 0.5, x1: 1.5, y1: 1.5 });
    v.x0 = NaN;
    easeBox(v, { x0: 1, y0: 1, x1: 2, y1: 2 }, 0.1);
    expect(v).toEqual({ x0: 1, y0: 1, x1: 2, y1: 2 });
  });

  it('grows fast and shrinks slowly', () => {
    const v: ViewBox = { x0: 0, y0: 0, x1: 1, y1: 1 };
    easeBox(v, { x0: -1, y0: 0.5, x1: 2, y1: 0.5 }, 0.5, 0.1);
    expect(v).toEqual({ x0: -0.5, y0: 0.05, x1: 1.5, y1: 0.95 });
  });
});

describe('bodies from bad tracker numbers', () => {
  it('a NaN landmark never makes a NaN head size or view box', () => {
    const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: NaN, y: NaN, visibility: NaN }));
    lm[0] = { x: 0.5, y: 0.2, visibility: 0.99 };
    const b = bodyFromLandmarks(lm, 4 / 3);
    expect(Number.isFinite(b.headR)).toBe(true);
    expect(Array.from(b.x).every(Number.isFinite)).toBe(true);
    const box = bodiesBox([b])!;
    expect([box.x0, box.y0, box.x1, box.y1].every(Number.isFinite)).toBe(true);
  });
});
