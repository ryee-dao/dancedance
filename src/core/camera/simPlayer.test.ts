import { describe, expect, it } from 'vitest';
import type { BeatMap } from '../analysis/beatmap';
import levitatingMap from '../../../public/beatmaps/1j_XvebOg4c.json';
import { PoseEvaluator } from '../coach/animator';
import { Plan } from '../coach/conductor';
import { pose } from '../coach/poses';
import { createPose, createSkeleton, solveSkeleton, type Skeleton } from '../coach/skeleton';
import { BJ, LIMBS, NUM_PARTS, bodyFromLandmarks, bodyFromSkeleton, copyBody, segAngle, angleGap, type Body2D } from './body';
import { checkFrame } from './framing';
import { goldPlan, goldSectionAt } from './gold';
import { PlayerTracker } from './players';
import { BeatJudge, MIN_BEAT_GAP, matchBodies, multiplier, rate, windowFor, type Judgement, type Rating } from './score';
import { GOLD_CARE, SIM_PLAYER, SIM_PLAYER_2, SLIP_GOLD_CLEAR, SimDancers, SimPlayer, bendBody, goldCare, landmarksOf, random, seedOf, slipAmount, slips } from './simPlayer';
import { beatsIn, moveStartAt, targetAt } from './target';

const coach = (spec: Parameters<typeof pose>[0]): Body2D => bodyFromSkeleton(solveSkeleton(pose(spec), createSkeleton()));
const seen = (b: Body2D) => bodyFromLandmarks(landmarksOf(b, { cx: 0.5, floor: 0.9, scale: 0.68 }, 4 / 3), 4 / 3);
const segLen = (b: Body2D, a: number, c: number) => Math.hypot(b.x[c] - b.x[a], b.y[c] - b.y[a]);

describe('seeding', () => {
  it('is the same for the same song and differs between songs', () => {
    expect(seedOf('abc')).toBe(seedOf('abc'));
    expect(seedOf('abc')).not.toBe(seedOf('abd'));
    const a = random(7), b = random(7);
    for (let i = 0; i < 5; i++) expect(a()).toBe(b());
  });
});

describe('slips', () => {
  it('come every 30-50 s, a few seconds long', () => {
    const list = slips(seedOf('song'), SIM_PLAYER, [], 600);
    expect(list.length).toBeGreaterThan(10);
    let prevEnd = 0;
    for (const s of list) {
      const len = s.end - s.start;
      expect(len).toBeGreaterThanOrEqual(SIM_PLAYER.slipLength[0]);
      expect(len).toBeLessThanOrEqual(SIM_PLAYER.slipLength[1]);
      expect(s.start - prevEnd).toBeGreaterThanOrEqual(SIM_PLAYER.slipEvery[0]);
      expect(s.start - prevEnd).toBeLessThanOrEqual(SIM_PLAYER.slipEvery[1]);
      prevEnd = s.end;
    }
  });

  it('mostly keep clear of gold sections, now and then one inside', () => {
    // A 20-second gold section every minute.
    const gold = Array.from({ length: 30 }, (_, i) => ({ start: 30 + i * 60, end: 50 + i * 60 }));
    let clear = 0, inside = 0;
    for (const s of slips(seedOf('song'), SIM_PLAYER, gold, 1800)) {
      if (gold.every((g) => s.end <= g.start - SLIP_GOLD_CLEAR + 1e-9 || s.start >= g.end + SLIP_GOLD_CLEAR - 1e-9)) clear++;
      else inside++;
    }
    expect(clear).toBeGreaterThan(inside * 2);
    expect(inside).toBeGreaterThan(0);
  });

  it('ramp in and out', () => {
    const list = [{ start: 10, end: 13 }];
    expect(slipAmount(list, 5)).toBe(0);
    expect(slipAmount(list, 11)).toBe(1);
    expect(slipAmount(list, 9.9)).toBeGreaterThan(0);
    expect(slipAmount(list, 9.9)).toBeLessThan(1);
    expect(slipAmount(list, 14)).toBe(0);
  });

  it('the player takes more care through a gold section, easing in as it comes', () => {
    const gold = [{ start: 30, end: 50 }];
    expect(goldCare(gold, 30)).toBe(GOLD_CARE);
    expect(goldCare(gold, 49)).toBe(GOLD_CARE);
    expect(goldCare(gold, 20)).toBe(1);
    expect(goldCare(gold, 51)).toBe(1);
    expect(goldCare(gold, 29)).toBeGreaterThan(GOLD_CARE);
    expect(goldCare(gold, 29)).toBeLessThan(1);
  });
});

describe('bendBody', () => {
  it('turns each segment by its angle and keeps the lengths', () => {
    const b = coach({ r: [90, 0, 90, 0] });
    const before = copyBody(b);
    const offs = new Float64Array(NUM_PARTS);
    offs[0] = 30; // right upper arm
    offs[1] = -20; // right forearm (on top of the upper arm's turn)
    bendBody(b, offs);
    const [r, m, e] = LIMBS[0];
    expect(angleGap(segAngle(b, r, m), segAngle(before, r, m))).toBeCloseTo(30, 6);
    expect(angleGap(segAngle(b, m, e), segAngle(before, m, e))).toBeCloseTo(10, 6);
    expect(segLen(b, r, m)).toBeCloseTo(segLen(before, r, m), 9);
    expect(segLen(b, m, e)).toBeCloseTo(segLen(before, m, e), 9);
    // The other arm and the legs are untouched.
    for (const j of [BJ.HA_L, BJ.AN_R, BJ.AN_L]) expect([b.x[j], b.y[j]]).toEqual([before.x[j], before.y[j]]);
  });

  it('changes nothing with no angles', () => {
    const b = coach({ l: [120, 30, 60, 0] });
    const before = copyBody(b);
    bendBody(b, new Float64Array(NUM_PARTS));
    for (let j = 0; j < b.x.length; j++) {
      expect(b.x[j]).toBeCloseTo(before.x[j], 12);
      expect(b.y[j]).toBeCloseTo(before.y[j], 12);
    }
  });
});

describe('landmarksOf', () => {
  it('makes what the tracker would report: the same shape, in the frame', () => {
    for (const spec of [{}, { r: [170, 0, 175, 0], l: [170, 0, 175, 0] }, { r: [90, 0, 90, 0] }] as Parameters<typeof pose>[0][]) {
      const tg = coach(spec);
      const b = seen(tg);
      expect(rate(matchBodies(b, tg)!).rating).toBe('perfect');
      expect(checkFrame(b).full).toBe(true);
    }
  });
});

describe('SimPlayer', () => {
  it('is late by about a fifth of a second', () => {
    const s = new SimPlayer(seedOf('x'), SIM_PLAYER);
    for (let t = 0; t < 100; t += 0.37) {
      expect(s.lagAt(t)).toBeGreaterThanOrEqual(0.15);
      expect(s.lagAt(t)).toBeLessThanOrEqual(0.25);
    }
  });

  it('is sloppy within bounds, and wrong all over while lost', () => {
    const s = new SimPlayer(seedOf('x'), SIM_PLAYER);
    const offs = new Float64Array(NUM_PARTS);
    const tg = coach({ r: [90, 0, 90, 0], l: [150, 20, 150, 0] });
    let lostMiss = 0, n = 0;
    for (let t = 0; t < 60; t += 0.1) {
      s.offsets(t, 0, offs);
      for (const a of offs) expect(Math.abs(a)).toBeLessThan(SIM_PLAYER.wander + SIM_PLAYER.jitter + 41);
      const b = bendBody(copyBody(tg), s.offsets(t, 1, offs));
      if (rate(matchBodies(seen(b), tg)!).rating === 'miss') lostMiss++;
      n++;
    }
    expect(lostMiss / n).toBeGreaterThan(0.9);
  });

  it('is the same for the same song', () => {
    const a = new SimPlayer(seedOf('x'), SIM_PLAYER).offsets(12.3, 0, new Float64Array(NUM_PARTS));
    const b = new SimPlayer(seedOf('x'), SIM_PLAYER).offsets(12.3, 0, new Float64Array(NUM_PARTS));
    expect([...a]).toEqual([...b]);
  });

  it('player 2 is sloppier than player 1', () => {
    expect(SIM_PLAYER_2.wander).toBeGreaterThan(SIM_PLAYER.wander);
    expect(SIM_PLAYER_2.lag).toBeGreaterThan(SIM_PLAYER.lag);
  });
});

describe('SimDancers', () => {
  it('shows the shape from a little before the frame, standing while there is none', () => {
    const sim = new SimDancers('song', 1);
    const asked: number[] = [];
    const none = sim.people(5, 0.06, (t) => (asked.push(t), false), 4 / 3);
    expect(checkFrame(none[0]).full).toBe(true);
    const lag = 5 - 0.06 - asked[0];
    expect(lag).toBeGreaterThanOrEqual(0.15);
    expect(lag).toBeLessThanOrEqual(0.25);
  });

  it('puts two players side by side, player 1 on the left of the mirrored view', () => {
    const sim = new SimDancers('song', 2);
    const sk = solveSkeleton(pose({}), createSkeleton());
    const ppl = sim.people(5, 0.06, (_t, _p, out: Skeleton) => (out.p.set(sk.p), true), 4 / 3);
    expect(ppl).toHaveLength(2);
    expect(ppl[0].x[BJ.NECK]).toBeLessThan(ppl[1].x[BJ.NECK]);
    for (const b of ppl) expect(checkFrame(b).full).toBe(true);
  });
});

/** A whole song, judged the way ui/camera/cameraScoring.ts does it, with the simulated player tracked by the real PlayerTracker. */
function playSong(map: BeatMap, key: string) {
  const plan = Plan.fromMap('map|t', map, 'cardio', null);
  const ev = new PoseEvaluator(), ps = createPose(), sk = createSkeleton();
  const target = (t: number, _p: number, out: Skeleton) => targetAt(ev, plan, t, ps, out);
  const gold = goldPlan(map).sections;
  const sim = new SimDancers(key, 1);
  sim.setGold(gold);
  const judge = new BeatJudge(1);
  const people = new PlayerTracker(1);
  const counts: Record<Rating, number> = { perfect: 0, good: 0, ok: 0, miss: 0 };
  const win = { early: 0, late: 0 };
  let last = -Infinity, nextFrame = 0, shown = 1, lost = 0, goldHits = 0, goldBeats = 0;
  const out: Judgement[] = [];
  for (let t = 0; t < map.duration; t += 1 / 60) {
    const beats = beatsIn(plan, Number.isFinite(last) ? last : t - 0.05, t + 0.35, []);
    for (const b of beats) {
      const gap = b - last;
      if (gap < MIN_BEAT_GAP - 1e-9) continue;
      const tg = target(b, 0, sk) ? bodyFromSkeleton(sk) : null;
      judge.add(b, [tg], { ...windowFor(Number.isFinite(gap) ? gap : MIN_BEAT_GAP * 1.2, win) }, moveStartAt(plan, b) > last + 1e-6, goldSectionAt(gold, b) !== null);
      last = b;
    }
    if (t >= nextFrame) {
      nextFrame += 1 / 30;
      people.update(sim.people(t, 0.06, target, 4 / 3), t * 1000, 4 / 3);
      judge.sample(t - 0.06, people.current());
    }
    out.length = 0;
    for (const j of judge.close(t, out)) {
      counts[j.info.rating]++;
      if (j.gold) goldHits++;
      if (goldSectionAt(gold, j.t)) goldBeats++;
    }
    const m = multiplier(judge.scores[0].combo);
    if (m < shown && shown > 1) lost++;
    shown = m;
  }
  return { counts, lost, goldHits, goldBeats, gold: gold.length, score: judge.scores[0].score, slips: sim.slips(0).filter((s) => s.start < map.duration).length };
}

describe('a whole song', () => {
  it('dances a believable mix, loses the multiplier now and then, hits gold, and replays the same', () => {
    const map = levitatingMap as unknown as BeatMap;
    const r = playSong(map, 'levitating');
    const n = r.counts.perfect + r.counts.good + r.counts.ok + r.counts.miss;
    expect(n).toBeGreaterThan(150);
    expect((r.counts.perfect + r.counts.good) / n).toBeGreaterThan(0.75);
    expect(r.counts.good).toBeGreaterThan(0);
    expect(r.counts.ok).toBeGreaterThan(0);
    expect(r.counts.miss / n).toBeLessThan(0.12);
    expect(r.slips).toBeGreaterThanOrEqual(3);
    expect(r.lost).toBeGreaterThanOrEqual(r.slips - 1);
    expect(r.gold).toBeGreaterThan(0);
    // Gold sections danced mostly clean: most of their beats hit Good or better.
    expect(r.goldBeats).toBeGreaterThan(10);
    expect(r.goldHits / r.goldBeats).toBeGreaterThan(0.8);
    expect(playSong(map, 'levitating').score).toBe(r.score);
  });
});
