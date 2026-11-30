import { describe, expect, it } from 'vitest';
import { TURN_REACH, turnLead, turnReach, type Track } from './catalog';
import { generateRoutine, instTurnLead, type Intensity } from './generator';
import { MOVES } from './moves';
import { getPool } from './pool';
import { publishedSongs } from './published.testutil';
import { songMap } from './testutil';
import { pose } from '../coach/poses';

/**
 * Turns go both ways: every move that turns has its other side (the turn the
 * other way round), and a routine picks each turning move's side against the
 * turns danced so far, so its turns lead clockwise and counter-clockwise about
 * equally (Nov 2026: before, a turn with symmetric feet had no other side and
 * every song turned one way only).
 */

const track = (spins: readonly number[]): Track => {
  const keys = spins.map((s, i) => ({ at: i, pose: pose({ spin: s }) }));
  return { keys, mirrorKeys: keys };
};
const otherSide = (t: Track): Track => ({ keys: t.mirrorKeys, mirrorKeys: t.keys });
const leadSum = (r: ReturnType<typeof generateRoutine>) => r.instances.reduce((s, i) => s + instTurnLead(i), 0);
const leads = (r: ReturnType<typeof generateRoutine>) => r.instances.map(instTurnLead).filter((l) => l !== 0);

describe('turn direction', () => {
  it('turnReach / turnLead follow the spin the short way round over the loop', () => {
    expect(turnReach(track([0, 60, 165, 270]))).toBeCloseTo(360);
    expect(turnLead(track([0, 60, 165, 270]))).toBe(1);
    expect(turnLead(track([0, -80, -180, -180, -100, 0]))).toBe(-1);
    // A root twist is not a turn.
    expect(turnLead(track([30, 0, -30, 0]))).toBe(0);
    // A quarter turn each way leads with its first.
    expect(turnLead(track([0, 45, 90, 45, 0, -45, -90, -45]))).toBe(1);
  });

  it('every move that turns has an other side that turns the other way (catalogue and pool)', () => {
    const bad: string[] = [];
    let turning = 0;
    for (const m of getPool().moves) {
      const t = m.tracks[0];
      if (turnReach(t) < TURN_REACH) continue;
      turning++;
      if (!m.mirror) bad.push(`${m.id}: no other side`);
      else if (turnLead(otherSide(t)) !== -turnLead(t)) bad.push(`${m.id}: other side leads ${turnLead(otherSide(t))}, own ${turnLead(t)}`);
    }
    expect(turning).toBeGreaterThan(30);
    expect(MOVES.filter((m) => turnReach(m.tracks[0]) >= TURN_REACH).every((m) => m.mirror)).toBe(true);
    expect(bad).toEqual([]);
  });

  it('a routine turns both ways about equally (synthetic songs)', () => {
    let withTurns = 0;
    const off: string[] = [];
    for (const bpm of [84, 104, 120, 128, 140, 160])
      for (const lv of ['cardio', 'sweaty'] as Intensity[])
        for (let s = 0; s < 4; s++) {
          const r = generateRoutine(songMap(bpm, `turns-${bpm}-${s}`), lv, {});
          if (leads(r).length) withTurns++;
          if (Math.abs(leadSum(r)) > 1) off.push(`${bpm} ${lv} ${s}: ${leads(r).join(' ')}`);
        }
    expect(withTurns).toBeGreaterThan(5);
    expect(off).toEqual([]);
  });

  it('no published song turns one way only (cardio, sweaty)', { timeout: 120_000 }, () => {
    let pos = 0;
    let neg = 0;
    const off: string[] = [];
    for (const song of publishedSongs()) {
      for (const lv of ['cardio', 'sweaty'] as Intensity[]) {
        const r = generateRoutine(song.map, lv, { style: song.style });
        const ls = leads(r);
        for (const l of ls) l > 0 ? pos++ : neg++;
        // At most one turn more one way than the other, but for the odd cut piece of a turn (enforceCards).
        if (Math.abs(leadSum(r)) > 3 || (ls.length >= 3 && ls.every((l) => l === ls[0]))) off.push(`${song.id} ${lv}: ${ls.join(' ')}`);
      }
    }
    expect(off).toEqual([]);
    expect(pos + neg).toBeGreaterThan(200);
    expect(Math.abs(pos - neg) / (pos + neg)).toBeLessThan(0.15);
  });
});
