import { describe, expect, it } from 'vitest';
import { MOVES } from '../choreo/moves';
import { PoseEvaluator } from '../coach/animator';
import { loopPlan } from '../coach/loop';
import { pose } from '../coach/poses';
import { createPose, createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, bodyFromLandmarks, bodyFromSkeleton, copyBody, type Body2D } from './body';
import { cameraLandmarks } from './camera.fixtures';
import { KNEES_IN_ADVICE, checkFrame, frameAdvice, gateAdvice } from './framing';
import { BeatJudge, GOLD_BONUS, REST_WEIGHT, WRONG_SCORE, addRating, earnsGold, createPartMatch, judgeBeats, matchBodies, multiplier, newPlayerScore, partsToLight, rate, segmentScore, segmentWeight, streakFill, torsoWeight, unseenShare, windowFor, type Judgement, type Rating } from './score';
import { STRICTNESS } from './strictness';
import { NUM_PARTS, TORSO } from './body';
import { targetAt } from './target';

const solve = (spec: Parameters<typeof pose>[0]) => solveSkeleton(pose(spec), createSkeleton());
const coach = (spec: Parameters<typeof pose>[0]) => bodyFromSkeleton(solve(spec));
const player = (spec: Parameters<typeof pose>[0]) => bodyFromLandmarks(cameraLandmarks(solve(spec)), 4 / 3);

/** Rotate one segment's far joints (and everything below it) of a body by `deg` about its root. */
function bend(b: Body2D, root: number, joints: number[], deg: number): Body2D {
  const o = copyBody(b);
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  for (const j of joints) {
    const dx = b.x[j] - b.x[root], dy = b.y[j] - b.y[root];
    o.x[j] = b.x[root] + dx * c - dy * s;
    o.y[j] = b.y[root] + dx * s + dy * c;
  }
  return o;
}

describe('matchBodies', () => {
  it('is 1 for the same shape and within 15 degrees, and falls to 0 at 50 degrees off', () => {
    const t = coach({ r: [90, 0, 90, 0] });
    const per = new Float64Array(4);
    expect(matchBodies(t, t, per)).toBeCloseTo(1, 9);
    expect([0, 10, 15, 32.5, 50, 90].map((d) => segmentScore(d))).toEqual([1, 1, 1, 0.5, 0, 0]);
    // Whole right arm 32.5° off: that limb scores 0.5.
    matchBodies(bend(t, BJ.SH_R, [BJ.EL_R, BJ.HA_R], 32.5), t, per);
    expect(per[0]).toBeCloseTo(0.5, 6);
    expect(per[1]).toBeCloseTo(1, 6);
    // A little off (12°): full marks.
    matchBodies(bend(t, BJ.SH_R, [BJ.EL_R, BJ.HA_R], 12), t, per);
    expect(per[0]).toBeCloseTo(1, 6);
    // 50° or more: 0, never negative.
    matchBodies(bend(t, BJ.SH_R, [BJ.EL_R, BJ.HA_R], 80), t, per);
    expect(per[0]).toBe(0);
  });

  it('averages the upper and lower segment (a bent elbow is half off)', () => {
    const t = coach({ r: [90, 0, 90, 0] });
    const per = new Float64Array(4);
    matchBodies(bend(t, BJ.EL_R, [BJ.HA_R], 60), t, per);
    expect(per[0]).toBeCloseTo(0.5, 6);
  });

  it('leaves out segments the coach points at the camera', () => {
    const t = coach({ r: [90, 90, 90, 90] }); // right arm straight at the viewer
    const per = new Float64Array(4);
    const m = matchBodies(player({ r: [20, 0, 20, 0] }), t, per);
    expect(per[0]).toBeNaN();
    expect(m).not.toBeNull();
    expect(m!).toBeGreaterThan(0.85);
  });

  it('scores limbs the camera cannot see, and nobody at all, as 0', () => {
    const t = coach({});
    const p = player({});
    p.ok[BJ.EL_L] = p.ok[BJ.HA_L] = 0;
    const per = new Float64Array(4);
    matchBodies(p, t, per);
    expect(per[1]).toBe(0);
    expect(per[0]).toBeGreaterThan(0.9);
    expect(matchBodies(null, t)).toBe(0);
  });

  it('leaves out lower legs the camera cannot see, but still judges the thighs', () => {
    const t = coach({ rf: [0.3, 0.25, 0], r: [150, 0, 150, 0] }); // right leg lifted out to the side, arm up
    const right = player({ rf: [0.3, 0.25, 0], r: [150, 0, 150, 0] });
    right.ok[BJ.AN_R] = right.ok[BJ.AN_L] = 0; // feet below the picture
    const per = new Float64Array(4);
    expect(matchBodies(right, t, per)!).toBeGreaterThan(0.95);
    expect(per[2]).toBeGreaterThan(0.95);
    // Standing on both feet (the leg not lifted) still shows in the thigh.
    const flat = player({ r: [150, 0, 150, 0] });
    flat.ok[BJ.AN_R] = flat.ok[BJ.AN_L] = 0;
    matchBodies(flat, t, per);
    expect(per[2]).toBeLessThan(0.5);
    // A knee out of the frame is a miss for that leg.
    right.ok[BJ.KN_R] = 0;
    matchBodies(right, t, per);
    expect(per[2]).toBe(0);
  });

  it('weighs a segment by how far the coach has it from standing at rest', () => {
    const rest = coach({});
    for (let l = 0; l < 4; l++) for (let k = 0; k < 2; k++) expect(segmentWeight(rest, l, k)).toBeCloseTo(REST_WEIGHT, 6);
    const out = coach({ r: [90, 0, 90, 0] });
    expect(segmentWeight(out, 0, 0)).toBe(1);
    expect(segmentWeight(out, 0, 1)).toBe(1);
    expect(segmentWeight(out, 1, 0)).toBeCloseTo(REST_WEIGHT, 6);
  });

  it('does not rate standing still as a pose that only differs in the arms', () => {
    const still = player({});
    const specs: Parameters<typeof pose>[0][] = [{ r: [90, 0, 90, 0], l: [90, 0, 90, 0] }, { r: [170, 0, 175, 0] }, { r: [60, 0, 120, 0], l: [60, 0, 120, 0] }];
    for (const spec of specs) {
      expect(rate(matchBodies(still, coach(spec))!).rating).toBe('miss');
      expect(rate(matchBodies(player(spec), coach(spec))!).rating).toBe('perfect');
    }
  });

  it('rates standing still mostly Miss / OK across the catalogue, and the moves themselves Perfect', () => {
    const ev = new PoseEvaluator(), ps = createPose(), sk = createSkeleton();
    const still = player({});
    const counts: Record<Rating, number> = { perfect: 0, good: 0, ok: 0, miss: 0 };
    let n = 0, perfect = 0;
    for (let i = 0; i < MOVES.length; i += 7) {
      const m = MOVES[i];
      const plan = loopPlan(m, 0.5);
      for (let b = 1; b <= m.beats; b++) {
        if (!targetAt(ev, plan, plan.grid[b], ps, sk)) continue;
        const tg = bodyFromSkeleton(sk);
        counts[rate(matchBodies(still, tg)!).rating]++;
        if (rate(matchBodies(bodyFromLandmarks(cameraLandmarks(sk), 4 / 3), tg)!).rating === 'perfect') perfect++;
        n++;
      }
    }
    expect(n).toBeGreaterThan(300);
    expect((counts.miss + counts.ok) / n).toBeGreaterThan(0.85);
    expect(counts.miss / n).toBeGreaterThan(0.75);
    expect(perfect / n).toBeGreaterThan(0.98);
  });
});

describe('ratings and combo', () => {
  it('rates at the sketch thresholds', () => {
    expect(rate(0.8).rating).toBe('perfect');
    expect(rate(0.799).rating).toBe('good');
    expect(rate(0.62).rating).toBe('good');
    expect(rate(0.42).rating).toBe('ok');
    expect(rate(0.41).rating).toBe('miss');
    expect([rate(1).points, rate(0.7).points, rate(0.5).points, rate(0).points]).toEqual([100, 60, 30, 0]);
  });

  it('multiplies by 1 + min(4, floor(combo / 4))', () => {
    expect([0, 3, 4, 7, 8, 15, 16, 40].map((c) => multiplier(c))).toEqual([1, 1, 2, 2, 3, 4, 5, 5]);
    expect(streakFill(2)).toBe(0.5);
    expect(streakFill(16)).toBe(1);
  });

  it('grows the combo on hits, resets it on a miss, and keeps the best streak and counts', () => {
    const s = newPlayerScore();
    const pts = [1, 1, 1, 1, 1, 0, 0.5].map((m) => addRating(s, rate(m)));
    // The 4th hit in a row is already worth x2.
    expect(pts).toEqual([100, 100, 100, 200, 200, 0, 30]);
    expect(s.score).toBe(730);
    expect(s.combo).toBe(1);
    expect(s.bestCombo).toBe(5);
    expect(s.counts).toEqual({ perfect: 5, good: 0, ok: 1, miss: 1 });
  });

  it('scores a gold beat hit Good or better double (after the multiplier), OK and Miss as usual', () => {
    expect(GOLD_BONUS).toBe(2);
    expect([1, 0.7, 0.5, 0].map((m) => earnsGold(rate(m)))).toEqual([true, true, false, false]);
    const s = newPlayerScore();
    // Four hits: the 4th is x2, and gold doubles it again.
    const pts = [1, 1, 1].map((m) => addRating(s, rate(m)));
    pts.push(addRating(s, rate(1), true));
    expect(pts).toEqual([100, 100, 100, 400]);
    expect(addRating(s, rate(0.7), true)).toBe(240); // Good, x2, gold
    expect(addRating(s, rate(0.5), true)).toBe(90); // OK: no bonus (x3: gold hits count two toward the multiplier)
    expect(addRating(s, rate(0), true)).toBe(0); // Miss: an ordinary miss, the combo resets
    expect(s.combo).toBe(0);
    // The gold bonus doesn't change the combo or the counts.
    expect(s.counts).toEqual({ perfect: 4, good: 1, ok: 1, miss: 1 });
  });
});

describe('judgeBeats / windowFor', () => {
  it('thins out beats closer than the minimum gap', () => {
    const fast = [0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4];
    expect(judgeBeats(fast, -1, 2.4, [])).toEqual([0, 0.6, 1.2, 1.8, 2.4]);
    const normal = [0, 0.5, 1, 1.5];
    expect(judgeBeats(normal, 0, 1.2, [])).toEqual([0.5, 1]);
  });

  it('reaches a little before the beat and further after it (players follow, so are late), within the gap', () => {
    expect(windowFor(2)).toEqual({ early: 0.15, late: 0.4 });
    const w = windowFor(0.3);
    expect(w.early).toBeCloseTo(0.135, 9);
    expect(w.late).toBeCloseTo(0.24, 9);
  });
});

describe('BeatJudge', () => {
  it('takes the best match in the window, so being a little late still scores', () => {
    const j = new BeatJudge(1);
    const target = coach({ r: [170, 0, 170, 0] });
    j.add(10, [target], { early: 0.15, late: 0.4 });
    j.sample(9.8, [player({ r: [170, 0, 170, 0] })]); // too early: ignored
    j.sample(9.9, [player({})]); // not there yet
    j.sample(10.35, [player({ r: [170, 0, 170, 0] })]); // late but right
    j.sample(10.45, [player({ r: [170, 0, 170, 0] })]); // outside the window: ignored
    const out: Judgement[] = [];
    j.close(10.3, out);
    expect(out).toEqual([]); // still open
    j.close(10.45, out);
    expect(out.length).toBe(1);
    expect(out[0].info.rating).toBe('perfect');
    expect(j.scores[0].score).toBe(100);
  });

  it('counts frames with nobody in them as misses but drops beats no frame was tracked for', () => {
    const j = new BeatJudge(1);
    const target = coach({});
    j.add(1, [target], { early: 0.2, late: 0.2 });
    j.add(2, [target], { early: 0.2, late: 0.2 });
    j.sample(1.05, [null]);
    const out: Judgement[] = [];
    j.close(3, out);
    expect(out.map((x) => x.info.rating)).toEqual(['miss']);
    expect(j.scores[0].counts.miss).toBe(1);
  });

  it('judges two players separately and skips a player with no target', () => {
    const j = new BeatJudge(2);
    j.add(1, [coach({}), null], { early: 0.2, late: 0.2 });
    j.sample(1, [player({}), player({})]);
    const out: Judgement[] = [];
    j.close(2, out);
    expect(out.map((x) => x.player)).toEqual([0]);
    j.add(3, [null, null], { early: 0.2, late: 0.2 });
    expect(j.pending).toBe(0);
  });

  it('lets a Miss go on a grace beat (the first of a new move) but judges hits there as usual', () => {
    const j = new BeatJudge(1);
    const target = coach({ r: [170, 0, 170, 0] });
    const w = { early: 0.15, late: 0.4 };
    j.add(1, [target], w, true);
    j.add(2, [target], w, true);
    j.add(3, [target], w);
    j.sample(1, [player({})]); // wrong on the grace beat: let go
    j.sample(2, [player({ r: [170, 0, 170, 0] })]); // right on a grace beat: counted
    j.sample(3, [player({})]); // wrong on an ordinary beat: Miss
    const out: Judgement[] = [];
    j.close(4, out);
    expect(out.map((x) => [x.t, x.info.rating])).toEqual([
      [2, 'perfect'],
      [3, 'miss'],
    ]);
    expect(j.scores[0].counts).toEqual({ perfect: 1, good: 0, ok: 0, miss: 1 });
  });

  it("hands each judgement the parts that cost it its points, from the beat's own best frame", () => {
    const j = new BeatJudge(1);
    const target = coach({ r: [170, 0, 170, 0], l: [90, 0, 90, 0] });
    const w = { early: 0.15, late: 0.4 };
    j.add(1, [target], w);
    j.add(2, [target], w);
    j.add(3, [target], w);
    j.sample(1, [player({ l: [90, 0, 90, 0] })]); // right arm down: wrong
    j.sample(2, [player({ r: [170, 0, 170, 0], l: [90, 0, 90, 0] })]); // right
    j.sample(3, [null]); // nobody seen
    const out: Judgement[] = [];
    j.close(4, out);
    expect(out.map((x) => x.info.rating)).toEqual(['ok', 'perfect', 'miss']);
    expect(out[0].seen).toBe(true);
    expect(Array.from(out[0].lit.slice(0, 2))).toEqual([1, 1]); // the right upper arm and forearm
    expect(out[0].lit[2] + out[0].lit[3]).toBe(0);
    expect(out[1].lit.every((v) => v === 0)).toBe(true);
    // Not seen: nothing to point at, and it says so.
    expect(out[2].seen).toBe(false);
    expect(out[2].lit.every((v) => v === 0)).toBe(true);
  });

  it('marks the judgement of a gold beat hit Good or better, and scores it double', () => {
    const j = new BeatJudge(1);
    const target = coach({ r: [170, 0, 170, 0] });
    const w = { early: 0.15, late: 0.4 };
    j.add(1, [target], w, false, true);
    j.add(2, [target], w);
    j.add(3, [target], w, false, true);
    j.sample(1, [player({ r: [170, 0, 170, 0] })]); // right on the gold beat
    j.sample(2, [player({ r: [170, 0, 170, 0] })]); // right on an ordinary one
    j.sample(3, [player({})]); // wrong on a gold beat: just a Miss
    const out: Judgement[] = [];
    j.close(4, out);
    expect(out.map((x) => [x.info.rating, x.points, x.gold])).toEqual([
      ['perfect', 200, true],
      ['perfect', 100, false],
      ['miss', 0, false],
    ]);
    expect(j.scores[0].score).toBe(300);
  });

  it('judges at its level', () => {
    const target = coach({ r: [90, 0, 90, 0], l: [90, 0, 90, 0] });
    const p = player({ r: [58, 0, 58, 0], l: [58, 0, 58, 0] }); // both arms about 30° off
    const ratings = (['chill', 'cardio', 'sweaty'] as const).map((l) => {
      const j = new BeatJudge(1, STRICTNESS[l]);
      j.add(1, [target], { early: 0.15, late: 0.3 });
      j.sample(1, [p]);
      const out: Judgement[] = [];
      j.close(2, out);
      return out[0].info.rating;
    });
    const order = ['perfect', 'good', 'ok', 'miss'];
    expect(order.indexOf(ratings[0])).toBeLessThan(order.indexOf(ratings[1]));
    expect(order.indexOf(ratings[1])).toBeLessThan(order.indexOf(ratings[2]));
  });
});

describe('the torso', () => {
  it("judges the torso's lean, and counts it only when the coach leans", () => {
    const lean = coach({ lean: 25 });
    expect(torsoWeight(coach({}))).toBeCloseTo(REST_WEIGHT, 2);
    expect(torsoWeight(lean)).toBeGreaterThan(0.6);
    const pm = createPartMatch();
    matchBodies(player({ lean: 25 }), lean, null, undefined, pm);
    expect(pm.score[TORSO]).toBeGreaterThan(0.95);
    matchBodies(player({}), lean, null, undefined, pm);
    expect(pm.score[TORSO]).toBeLessThan(0.6);
    expect(pm.weight[TORSO]).toBeCloseTo(torsoWeight(lean), 9);
    // Standing upright against an upright coach: right.
    matchBodies(player({}), coach({}), null, undefined, pm);
    expect(pm.score[TORSO]).toBeGreaterThan(0.95);
  });

  it('scores an unseen torso 0 (hips out of the picture)', () => {
    const p = player({});
    p.ok[BJ.HIP_R] = 0;
    const pm = createPartMatch();
    matchBodies(p, coach({ lean: 25 }), null, undefined, pm);
    expect(pm.score[TORSO]).toBe(0);
    expect(pm.unseen[TORSO]).toBe(1);
  });
});

describe('levels', () => {
  it('Chill forgives more than Cardio, Sweaty less', () => {
    const t = coach({ r: [90, 0, 90, 0] });
    const p = player({ r: [60, 0, 60, 0] }); // the right arm 30° off
    const pm = createPartMatch();
    const per = ['chill', 'cardio', 'sweaty'].map((l) => {
      matchBodies(p, t, null, STRICTNESS[l as 'chill'], pm);
      return pm.score[0];
    });
    expect(per[0]).toBeGreaterThan(per[1]);
    expect(per[1]).toBeGreaterThan(per[2]);
    expect(rate(0.6, STRICTNESS.chill).rating).toBe('good');
    expect(rate(0.6).rating).toBe('ok');
    expect(rate(0.66, STRICTNESS.sweaty).rating).toBe('ok');
    expect(windowFor(2, undefined, STRICTNESS.chill).late).toBeGreaterThan(windowFor(2).late);
    expect(windowFor(2, undefined, STRICTNESS.sweaty).late).toBeLessThan(windowFor(2).late);
  });

  it('on every level a correct shape is Perfect and one wrong all over is a Miss', () => {
    const t = coach({ r: [120, 30, 120, 30], l: [60, 0, 60, 0], lean: 15 });
    const wrong = player({ r: [0, 0, 0, 0], l: [170, 90, 170, 90], lean: -15 });
    for (const s of Object.values(STRICTNESS)) {
      expect(rate(matchBodies(player({ r: [120, 30, 120, 30], l: [60, 0, 60, 0], lean: 15 }), t, null, s)!, s).rating).toBe('perfect');
      expect(rate(matchBodies(wrong, t, null, s)!, s).rating).toBe('miss');
    }
  });
});

describe('partsToLight', () => {
  const pmOf = (score: number[], weight: number[]) => {
    const pm = createPartMatch();
    score.forEach((v, i) => (pm.score[i] = v));
    weight.forEach((v, i) => (pm.weight[i] = v));
    return pm;
  };
  const lit = (pm: ReturnType<typeof createPartMatch>, m: number) => {
    const out = new Uint8Array(NUM_PARTS);
    partsToLight(pm, m, STRICTNESS.cardio, out);
    return Array.from(out).flatMap((v, i) => (v ? [i] : []));
  };

  it('lights the parts that cost the most points until fixing them would have made the beat Good', () => {
    // Right arm wrong (both segments), the rest right; legs and torso weigh little.
    const pm = pmOf([0.1, 0.3, 1, 1, 0.9, 0.9, 0.9, 0.9, 1], [1, 1, 1, 1, 0.05, 0.05, 0.05, 0.05, 0.03]);
    const m = 0.6; // OK
    expect(lit(pm, m)).toEqual([0]);
    // A worse beat lights more.
    expect(lit(pm, 0.3)).toEqual([0, 1]);
  });

  it('also lights a clearly wrong part that weighs little (a leg the move leaves hanging, kicked out anyway)', () => {
    const pm = pmOf([0.5, 0.5, 1, 1, 0, 0.1, 1, 1, 1], [1, 1, 1, 1, 0.03, 0.03, 0.03, 0.03, 0.03]);
    expect(lit(pm, 0.55)).toEqual([0, 4, 5]);
    expect(WRONG_SCORE).toBeGreaterThan(0.1);
  });

  it('lights everything for a body wrong all over, and nothing it cannot judge', () => {
    const pm = pmOf([0, 0, 0, 0, 0, 0, NaN, NaN, 0], [1, 1, 1, 1, 0.5, 0.5, 0, 0, 0.2]);
    expect(lit(pm, 0)).toEqual([0, 1, 2, 3, 4, 5, 8]);
  });

  it("says how much of the loss came from parts the camera didn't see", () => {
    const pm = pmOf([0, 1, 1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(unseenShare(pm)).toBe(0);
    pm.unseen[0] = 1;
    expect(unseenShare(pm)).toBe(1);
  });
});

describe('framing', () => {
  it('passes a whole body and names what is cut off', () => {
    expect(checkFrame(player({}))).toMatchObject({ ok: true, full: true });
    expect(frameAdvice(checkFrame(player({})))).toBeNull();
    const p = player({});
    p.ok[BJ.AN_R] = p.ok[BJ.AN_L] = 0;
    // Feet out, knees in: through, with a hint to step back.
    expect(checkFrame(p)).toMatchObject({ ok: true, full: false });
    expect(frameAdvice(checkFrame(p))).toBe(KNEES_IN_ADVICE);
    p.ok[BJ.KN_L] = 0;
    expect(checkFrame(p).ok).toBe(false);
    expect(frameAdvice(checkFrame(p))).toBe('Step back: your knees are out of the frame');
    // Waist up only never passes.
    p.ok[BJ.KN_R] = 0;
    expect(checkFrame(p).ok).toBe(false);
    p.ok[BJ.HEAD] = 0;
    expect(frameAdvice(checkFrame(p))).toBe('Step back so your whole body is in the frame');
    const q = player({});
    q.ok[BJ.HA_R] = 0;
    expect(frameAdvice(checkFrame(q))).toBe('Move toward the middle: your right hand is out of the frame');
    expect(frameAdvice(checkFrame(null))).toBe('Step in front of the camera');
  });

  it('needs both players in for two players', () => {
    const p = player({});
    expect(gateAdvice([checkFrame(p), checkFrame(p)])).toBeNull();
    expect(gateAdvice([checkFrame(p), checkFrame(null)])).toEqual(['Player 2 (right): step in front of the camera']);
    const k = player({});
    k.ok[BJ.AN_R] = 0;
    expect(gateAdvice([checkFrame(p), checkFrame(k)])).toEqual([`Player 2 (right): ${KNEES_IN_ADVICE.charAt(0).toLowerCase()}${KNEES_IN_ADVICE.slice(1)}`]);
  });
});
