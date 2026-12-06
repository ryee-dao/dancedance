import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, type BeatMap, type Section } from '../analysis/beatmap';
import { BOOM_GAP, GOLD_BUDGET, GOLD_GRACE_BARS, GOLD_GRACE_S, KICK_SETTLE, MAX_BARS, MAX_MERGED_S, MIN_BARS, goldLimits, goldPlan, goldSectionAt, kickLevel, nextGold, reentries } from './gold';

/** A 120 bpm map (2 s bars) of `dur` seconds with these sections and bar drops; `energy` = the bars' energy and bass digits (default all 5). */
function map(sections: [number, number, Section['type'], number?][], drops?: number[], dur = 200, energy?: string): BeatMap {
  const beats: number[] = [];
  for (let t = 0; t < dur; t += 0.5) beats.push(t);
  const downbeats = beats.map((_, i) => i).filter((i) => i % 4 === 0);
  const m: BeatMap = {
    v: 1,
    analyzerVersion: '1.4.0',
    videoId: 'x',
    duration: dur,
    bpm: 120,
    beats,
    downbeats,
    sections: sections.map(([start, end, type, energy = 0.5]) => ({ start, end, type, energy })),
    source: 'cloud',
  };
  const n = downbeats.length;
  const e = energy === undefined ? undefined : energy.padEnd(n, energy[energy.length - 1]).slice(0, n);
  if (drops || e) m.bars = { energy: e ?? '5'.repeat(n), bass: e ?? '5'.repeat(n), change: '5'.repeat(n), drops: drops ?? [] };
  return m;
}

describe('goldPlan: the drops', () => {
  it('has nothing without a map (a beat learned live)', () => {
    expect(goldPlan(null)).toEqual({ drops: [], gold: [], sections: [] });
  });

  it("takes the drops from 'drop' sections and bar drops, one per moment, each opening a gold section", () => {
    // Bar 16 starts at 32 s, bar 50 at 100 s; the drop section at 32.4 s is the same drop as bar 16.
    const p = goldPlan(map([[0, 32.4, 'intro'], [32.4, 60, 'drop'], [60, 100, 'verse'], [100, 200, 'chorus']], [16, 50]));
    expect(p.drops).toEqual([32, 100]);
    expect(p.gold).toEqual([32, 100]);
    expect(p.sections.map((s) => s.drops)).toEqual([[32], [100]]);
  });

  it('counts a chorus that comes in harder than the section before it as a drop', () => {
    // The chorus at 45 s hits harder than its verse; the one at 120 s is no louder than the bridge before it.
    const p = goldPlan(map([[0, 20, 'intro', 0.4], [20, 45, 'verse', 0.6], [45, 90, 'chorus', 0.8], [90, 120, 'verse', 0.85], [120, 150, 'chorus', 0.8], [150, 200, 'drop', 0.9]]));
    expect(p.drops).toEqual([45, 150]);
    expect(p.gold).toEqual([45, 150]);
  });

  it('falls back to every chorus start when nothing in the song hits harder', () => {
    const p = goldPlan(map([[0, 20, 'intro'], [20, 50, 'chorus'], [50, 80, 'verse'], [80, 120, 'chorus'], [120, 200, 'outro']]));
    expect(p.gold).toEqual([20, 80]);
  });

  it('booms on every drop a few seconds apart, also a second one inside a section, and leaves out the very start', () => {
    const p = goldPlan(map([[0, 0.5, 'intro'], [0.5, 30, 'drop'], [30, 34, 'verse'], [34, 40, 'drop'], [40, 200, 'verse']], [0, 18, 20]));
    // Bar 0 (0 s) and the section at 0.5 s are the song starting; bar 18 (36 s) is the drop at 34 s again (closer than BOOM_GAP).
    expect(p.drops).toEqual([34, 40]);
    expect(36 - 34).toBeLessThan(BOOM_GAP);
    // The drop at 40 s is inside the section the one at 34 s opened: one section, two booms.
    expect(p.sections).toHaveLength(1);
    expect(p.sections[0].drops).toEqual([34, 40]);
  });
});

describe('gold sections', () => {
  const chorus: [number, number, Section['type']][] = [[0, 20, 'verse'], [20, 120, 'chorus'], [120, 200, 'verse']];

  it('run from the drop until the music falls away (two bars clearly lower)', () => {
    // Bars 0-9 quiet, 10-15 (20-32 s) up, then down again from bar 16 (32 s).
    const e = '3333333333' + '888888' + '3333';
    const [s] = goldPlan(map(chorus, [10], 200, e)).sections;
    expect(s).toEqual({ start: 20, end: 32, drops: [20] });
  });

  it('last at least MIN_BARS bars', () => {
    const e = '3333333333' + '88' + '3333';
    const [s] = goldPlan(map(chorus, [10], 200, e)).sections;
    expect(s.end - s.start).toBe(MIN_BARS * 2);
  });

  it('end with the analyser section the drop is in', () => {
    const e = '3333333333' + '8'.repeat(40);
    const [s] = goldPlan(map([[0, 20, 'verse'], [20, 30, 'drop'], [30, 200, 'verse']], [10], 200, e)).sections;
    // (Its MIN_BARS bars end at 28 s; the drop section goes on to 30 s and no further, though the music stays up.)
    expect(s.end).toBe(30);
  });

  it('are capped, so a long chorus is not all gold', () => {
    const e = '3333333333' + '8'.repeat(60);
    const [s] = goldPlan(map(chorus, [10], 200, e)).sections;
    expect(s.end - s.start).toBe(MAX_BARS * 2);
  });

  it('are carried on by a later drop inside them, up to MAX_MERGED_S', () => {
    const e = '3333333333' + '8'.repeat(60);
    // Drops every 12 s from 20 s: the ones at 32 and 44 s carry the first section on (to its 32 s at most); 56 s opens the next.
    const p = goldPlan(map(chorus, [10, 16, 22, 28], 400, e));
    expect(p.sections.map((s) => s.drops)).toEqual([[20, 32, 44], [56]]);
    const s = p.sections[0];
    expect(s.end - s.start).toBe(MAX_MERGED_S);
    expect(s.end - s.start).toBeGreaterThan(MAX_BARS * 2);
  });

  it('do not open on a drop that comes in under the song middle, unless there is nothing else', () => {
    // A strong drop at bar 30 (60 s) and a weak one at bar 10 (20 s).
    const e = '2222222222' + '3333' + '2'.repeat(16) + '9999999999' + '5'.repeat(30);
    expect(goldPlan(map([[0, 200, 'verse']], [10, 30], 200, e)).gold).toEqual([60]);
    expect(goldPlan(map([[0, 200, 'verse']], [10], 200, e)).gold).toEqual([20]);
  });

  it('stay within the budget: never more than GOLD_BUDGET of the song', () => {
    const e = '8'.repeat(100);
    const p = goldPlan(map([[0, 200, 'chorus']], [5, 20, 35, 50, 65, 80], 200, e));
    const total = p.sections.reduce((a, s) => a + s.end - s.start, 0);
    expect(total).toBeLessThanOrEqual(GOLD_BUDGET * 200 + 1e-9);
    expect(p.sections.length).toBeGreaterThan(0);
    // Booms only where gold is.
    for (const d of p.drops) expect(p.sections.some((s) => d >= s.start && d < s.end)).toBe(true);
  });
});

describe('reentries', () => {
  it('finds the music coming back after a short break, not an intro building up', () => {
    // Intro build-up into bar 4, up, a two-bar break (bars 20-21), back at bar 22.
    const e = '1111' + '8'.repeat(16) + '22' + '8'.repeat(20);
    const m = map([[0, 200, 'verse']], undefined, 200, e);
    expect(reentries(m)).toEqual([44]);
  });
});

describe('goldSectionAt', () => {
  const sections = [
    { start: 32, end: 48, drops: [32] },
    { start: 100, end: 120, drops: [100, 110] },
  ];

  it('is the section a judged beat is in, from a moment before its drop to its end', () => {
    expect(goldSectionAt(sections, 31.95)).toBe(sections[0]);
    expect(goldSectionAt(sections, 40)).toBe(sections[0]);
    expect(goldSectionAt(sections, 48)).toBeNull();
    expect(goldSectionAt(sections, 31.5)).toBeNull();
    expect(goldSectionAt(sections, 119.9)).toBe(sections[1]);
  });
});

describe('nextGold', () => {
  it('is the next section start, for the cue a little before it', () => {
    expect(nextGold([32, 100], 20)).toBe(32);
    expect(nextGold([32, 100], 32.3, 0.5)).toBe(32);
    expect(nextGold([32, 100], 33)).toBe(100);
    expect(nextGold([32, 100], 101)).toBeNull();
  });
});

describe('the published maps', () => {
  it('give every song gold sections: climaxes, a fifth or so of a song, never most of it', () => {
    const dir = 'public/beatmaps';
    const shares: number[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      let m: BeatMap;
      try {
        m = parse(readFileSync(join(dir, f), 'utf8'));
      } catch {
        continue; // not a beat map
      }
      const p = goldPlan(m);
      expect(p.sections.length).toBeGreaterThan(0);
      shares.push(p.sections.reduce((a, s) => a + s.end - s.start, 0) / m.duration);
    }
    expect(shares.length).toBeGreaterThan(10);
    shares.sort((a, b) => a - b);
    expect(shares[shares.length - 1]).toBeLessThanOrEqual(GOLD_BUDGET + 1e-9);
    const median = shares[Math.floor(shares.length / 2)];
    expect(median).toBeGreaterThan(0.15);
    expect(median).toBeLessThan(0.3);
  });

  it("read The 808 Track's climaxes: its big chorus and its drop", () => {
    const m = parse(readFileSync('public/beatmaps/IdnBTJiUVDQ.json', 'utf8'));
    const p = goldPlan(m);
    expect(p.gold.map(Math.round)).toEqual([45, 155]);
  });
});

describe('kickLevel', () => {
  it('is full on a drop, settles, and comes back up on a later drop in the section', () => {
    const s = { start: 10, end: 40, drops: [10, 26] };
    expect(kickLevel(s, 10)).toBe(1);
    expect(kickLevel(s, 12)).toBeLessThan(1);
    expect(kickLevel(s, 12)).toBeGreaterThan(KICK_SETTLE);
    expect(kickLevel(s, 20)).toBe(KICK_SETTLE);
    expect(kickLevel(s, 26)).toBe(1);
  });
});

describe('gold sections per level (rules.ts goldLength)', () => {
  const chorus: [number, number, Section['type']][] = [[0, 20, 'verse'], [20, 120, 'chorus'], [120, 200, 'verse']];
  const lengths = (p: ReturnType<typeof goldPlan>) => p.sections.map((s) => [s.start, s.end]);

  it('run longer on Sweaty where the song stays up; Chill and Cardio as before', () => {
    const e = '3333333333' + '8'.repeat(60);
    const m = map(chorus, [10], 200, e);
    expect(lengths(goldPlan(m, 'chill'))).toEqual(lengths(goldPlan(m)));
    expect(lengths(goldPlan(m, 'cardio'))).toEqual(lengths(goldPlan(m)));
    const [s] = goldPlan(m, 'sweaty').sections;
    expect(s.end - s.start).toBe(goldLimits(1.25).maxBars * 2);
    expect(goldLimits(1.25).maxBars).toBe(MAX_BARS * 1.25);
  });

  it('still end where the music falls away', () => {
    const e = '3333333333' + '888888' + '3333';
    expect(goldPlan(map(chorus, [10], 200, e), 'sweaty').sections[0]).toEqual({ start: 20, end: 32, drops: [20] });
  });

  it('stop a grace period short of the next section rather than joining it', () => {
    const e = '3333333333' + '8'.repeat(60);
    // Drops at 20 s and 44 s: 20-36 and 44-60 normally. Sweaty's first would run to 44: it stops GOLD_GRACE_S (4 s, two 2 s bars) before.
    const m = map(chorus, [10, 22], 200, e);
    expect(lengths(goldPlan(m, 'cardio'))).toEqual([[20, 36], [44, 60]]);
    const p = goldPlan(m, 'sweaty');
    expect(p.sections.map((s) => s.drops)).toEqual([[20], [44]]);
    expect(p.sections[0].end).toBe(44 - Math.max(GOLD_GRACE_S, GOLD_GRACE_BARS * 2));
    expect(p.sections[1].end).toBe(44 + goldLimits(1.25).maxBars * 2);
  });

  it('are never cut below their normal length by the grace period', () => {
    const e = '3333333333' + '8'.repeat(60);
    // Drops at 20 s and 40 s: 4 s apart normally (just the grace): Sweaty's first gains nothing, and loses nothing.
    const m = map(chorus, [10, 20], 200, e);
    expect(goldPlan(m, 'sweaty').sections[0]).toEqual(goldPlan(m, 'cardio').sections[0]);
  });

  it('on the published maps: Sweaty keeps every section, none shorter, none joined, a lengthened one never closer than the grace to the next', () => {
    const dir = 'public/beatmaps';
    let longer = 0;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      let m: BeatMap;
      try {
        m = parse(readFileSync(join(dir, f), 'utf8'));
      } catch {
        continue;
      }
      const base = goldPlan(m, 'cardio').sections, sw = goldPlan(m, 'sweaty').sections;
      const barS = m.downbeats.length > 1 ? (m.beats[m.downbeats[m.downbeats.length - 1]] - m.beats[m.downbeats[0]]) / (m.downbeats.length - 1) : 2;
      const grace = Math.max(GOLD_GRACE_S, GOLD_GRACE_BARS * barS);
      const total = sw.reduce((a, s) => a + s.end - s.start, 0);
      expect(total).toBeLessThanOrEqual(0.45 * m.duration + 1e-6);
      for (const b of base) {
        const s = sw.find((x) => Math.abs(x.start - b.start) < 1e-6);
        expect(s, `${f} ${b.start}`).toBeTruthy();
        expect(s!.end).toBeGreaterThanOrEqual(b.end - 1e-6);
        if (s!.end > b.end + 1e-6) longer++;
      }
      sw.forEach((s, i) => {
        const nx = sw[i + 1];
        if (!nx) return;
        expect(nx.start).toBeGreaterThan(s.end);
        // Lengthened by the level past its normal length: the grace is kept. (Only where Cardio's budget cut nothing: a cut makes
        // Cardio's end shorter than the normal length, which Sweaty's bigger budget may keep.)
        const normal = base.find((x) => Math.abs(x.start - s.start) < 1e-6);
        const cardioCut = base.reduce((a, x) => a + x.end - x.start, 0) > GOLD_BUDGET * m.duration - barS - 1e-6; // (cut a bar at a time: it ends within a bar under the budget)
        if (!cardioCut && normal && s.end > normal.end + 1e-6 && nx.start - normal.end >= grace) expect(nx.start - s.end).toBeGreaterThanOrEqual(grace - 1e-6);
      });
    }
    expect(longer).toBeGreaterThan(100);
  });
});
