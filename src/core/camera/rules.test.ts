import { describe, expect, it } from 'vitest';
import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { bodyFromLandmarks, bodyFromSkeleton } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { SCORE_RULES, rulesFor, topMultiplier } from './rules';
import { BeatJudge, GOLD_BONUS, RATINGS, addRating, earnsGold, multiplier, newPlayerScore, streakFill, type Judgement, type RatingInfo } from './score';
import { STRICTNESS } from './strictness';

const solve = (spec: Parameters<typeof pose>[0]) => solveSkeleton(pose(spec), createSkeleton());
const coach = (spec: Parameters<typeof pose>[0]) => bodyFromSkeleton(solve(spec));
const player = (spec: Parameters<typeof pose>[0]) => bodyFromLandmarks(cameraLandmarks(solve(spec)), 4 / 3);

/** A small seeded random (the same sequence every run). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('the per-level rule table', () => {
  it('is Chill x5 / x5, Cardio x5 / x8 in gold, Sweaty x6 / x10 in gold with longer gold', () => {
    expect([SCORE_RULES.chill, SCORE_RULES.cardio, SCORE_RULES.sweaty].map((r) => [r.top, r.goldTop, r.goldLength])).toEqual([
      [5, 5, 1],
      [5, 8, 1],
      [6, 10, 1.25],
    ]);
    expect(rulesFor(null)).toBe(SCORE_RULES.cardio);
    expect(rulesFor('sweaty')).toBe(SCORE_RULES.sweaty);
    expect([false, true].map((g) => topMultiplier(SCORE_RULES.sweaty, g))).toEqual([6, 10]);
    expect([false, true].map((g) => topMultiplier(SCORE_RULES.chill, g))).toEqual([5, 5]);
  });

  it('steps one every 4 hits in a row on every level; only the cap differs', () => {
    const combos = [0, 3, 4, 15, 16, 20, 24, 28, 32, 36, 99];
    expect(combos.map((c) => multiplier(c))).toEqual([1, 1, 2, 4, 5, 5, 5, 5, 5, 5, 5]);
    expect(combos.map((c) => multiplier(c, 8))).toEqual([1, 1, 2, 4, 5, 6, 7, 8, 8, 8, 8]);
    expect(combos.map((c) => multiplier(c, 10))).toEqual([1, 1, 2, 4, 5, 6, 7, 8, 9, 10, 10]);
    expect(combos.map((c) => multiplier(c, 6))).toEqual([1, 1, 2, 4, 5, 6, 6, 6, 6, 6, 6]);
    // The streak bar: full at the cap, progress to the next step under it.
    expect(streakFill(18)).toBe(1);
    expect(streakFill(18, 8)).toBe(0.5);
    expect(streakFill(40, 8)).toBe(1);
  });
});

describe('Chill scores as before the levels differed, but for the faster climb in gold', () => {
  /** The first scoring (x1 + one every 4 in a row, at most x5; a gold beat hit Good or better double), with a gold hit counting two toward the multiplier. */
  function before(seq: { r: RatingInfo; gold: boolean }[]): number[] {
    let combo = 0, score = 0;
    return seq.map(({ r, gold }) => {
      combo = r.points > 0 ? combo + (gold ? 2 : 1) : 0;
      const pts = r.points * (1 + Math.min(4, Math.floor(combo / 4))) * (gold && earnsGold(r) ? GOLD_BONUS : 1);
      score += pts;
      return score;
    });
  }

  it('replaying the same judgements through the old and the new rules', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const rand = rng(seed);
      // Long runs of hits (past x5 and well into where Cardio / Sweaty would go higher), gold stretches, misses now and then.
      let gold = false;
      const seq = Array.from({ length: 400 }, () => {
        if (rand() < 0.03) gold = !gold;
        const x = rand();
        const r = x < 0.04 ? RATINGS[3] : x < 0.1 ? RATINGS[2] : x < 0.4 ? RATINGS[1] : RATINGS[0];
        return { r, gold };
      });
      const s = newPlayerScore();
      const now = seq.map(({ r, gold: g }) => (addRating(s, r, g, topMultiplier(SCORE_RULES.chill, g)), s.score));
      expect(now).toEqual(before(seq));
    }
  });

  it('through the judge at Chill, in and out of gold', () => {
    const target = coach({ r: [170, 0, 170, 0] });
    const hit = player({ r: [170, 0, 170, 0] });
    const w = { early: 0.15, late: 0.4 };
    const j = new BeatJudge(1, STRICTNESS.chill);
    for (let i = 0; i < 40; i++) {
      j.add(i + 1, [target], w, false, i >= 20);
      j.sample(i + 1, [hit]);
    }
    j.close(100, []);
    // 40 Perfects: x1..x5 as before, the last 20 gold (double).
    const want = before(Array.from({ length: 40 }, (_, i) => ({ r: RATINGS[0], gold: i >= 20 })));
    expect(j.scores[0].score).toBe(want[want.length - 1]);
  });
});

describe('the multiplier in and out of a gold section', () => {
  const target = coach({ r: [170, 0, 170, 0] });
  const hit = player({ r: [170, 0, 170, 0] });
  const w = { early: 0.15, late: 0.4 };
  /** n Perfect beats, gold where gold(i); the judgements in order. */
  function run(level: 'chill' | 'cardio' | 'sweaty', n: number, gold: (i: number) => boolean): { out: Judgement[]; judge: BeatJudge } {
    const judge = new BeatJudge(1, STRICTNESS[level]);
    for (let i = 0; i < n; i++) {
      judge.add(i + 1, [target], w, false, gold(i));
      judge.sample(i + 1, [hit]);
    }
    const out: Judgement[] = [];
    judge.close(n + 10, out);
    return { out, judge };
  }
  const mult = (j: Judgement) => j.points / 100 / (j.gold ? GOLD_BONUS : 1);

  it('climbs past the normal top only in gold, up to the level gold top', () => {
    // A long streak outside gold: Cardio stops at x5, Sweaty at x6.
    expect(Math.max(...run('cardio', 60, () => false).out.map(mult))).toBe(5);
    expect(Math.max(...run('sweaty', 60, () => false).out.map(mult))).toBe(6);
    // All gold: Cardio to x8, Sweaty to x10, Chill x5.
    expect(Math.max(...run('cardio', 60, () => true).out.map(mult))).toBe(8);
    expect(Math.max(...run('sweaty', 60, () => true).out.map(mult))).toBe(10);
    expect(Math.max(...run('chill', 60, () => true).out.map(mult))).toBe(5);
  });

  it('a long streak entering gold is at the step it has earned at once, and climbs on in it', () => {
    // 40 hits outside (Sweaty x6, the combo at 40), then gold: the first gold beat (combo 41) is x10.
    const { out } = run('sweaty', 50, (i) => i >= 40);
    expect(mult(out[39])).toBe(6);
    expect(mult(out[40])).toBe(10);
    // Cardio from 20 hits (x5, streak 20): a gold hit counts two, so the gold beats go x6 (22), x7 (24), x7, x8 (28)...
    const c = run('cardio', 40, (i) => i >= 20).out.map(mult);
    expect(c.slice(19, 33)).toEqual([5, 6, 7, 7, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8]);
  });

  it('settles back to the normal top as the section ends, keeping the combo (no miss)', () => {
    const { out, judge } = run('cardio', 50, (i) => i >= 10 && i < 40);
    expect(mult(out[39])).toBe(8);
    expect(mult(out[40])).toBe(5);
    expect(out[40].info.rating).toBe('perfect');
    expect(out[40].top).toBe(5);
    expect(out[39].top).toBe(8);
    expect(judge.scores[0].combo).toBe(50);
    expect(judge.scores[0].counts.miss).toBe(0);
    // ...and a next section has it straight back up.
    const r = run('cardio', 70, (i) => (i >= 10 && i < 40) || i >= 60).out;
    expect(mult(r[59])).toBe(5);
    expect(mult(r[60])).toBe(8);
  });
});
