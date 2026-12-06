import { describe, expect, it } from 'vitest';
import { GEAR, GEAR_GENRES, GEAR_IDS, GENRE_GEAR, gearGenre, genrePieces, outfitSeed, pickOutfit } from './goldOutfit';
import { PIECES } from './goldPieces';
import type { CoachBuild } from './styles';

const BUILDS: CoachBuild[] = ['female', 'male'];

describe('gold outfits: the sets', () => {
  it('every genre has pieces for both dancers', () => {
    for (const g of GEAR_GENRES) {
      for (const b of BUILDS) {
        const { head, body } = genrePieces(g, b);
        expect(head.length + body.length, `${g} ${b}`).toBeGreaterThan(0);
        expect(body.length, `${g} ${b} body`).toBeGreaterThan(0);
      }
    }
  });

  it('every piece is drawn and in some set; no set lists a piece twice', () => {
    const used = new Set<string>();
    for (const g of GEAR_GENRES) {
      const ids = GENRE_GEAR[g].map(([id]) => id);
      expect(new Set(ids).size, g).toBe(ids.length);
      ids.forEach((id) => used.add(id));
    }
    for (const id of GEAR_IDS) {
      expect(used.has(id), id).toBe(true);
      const p = PIECES[id];
      expect(!!(p.head || p.torso || p.back || p.arm || p.leg), id).toBe(true);
      // Head pieces draw in the head frame only.
      if (GEAR[id].slot === 'head') expect(!!p.head && !p.torso && !p.arm && !p.leg, id).toBe(true);
    }
  });

  it('F / M pieces only go to that dancer', () => {
    for (const g of GEAR_GENRES) {
      for (const [id, mark] of GENRE_GEAR[g]) {
        if (!mark) continue;
        const other: CoachBuild = mark === 'F' ? 'male' : 'female';
        const own: CoachBuild = mark === 'F' ? 'female' : 'male';
        const o = genrePieces(g, other), m = genrePieces(g, own);
        expect([...o.head, ...o.body], `${g} ${id}`).not.toContain(id);
        expect([...m.head, ...m.body], `${g} ${id}`).toContain(id);
      }
    }
  });

  it('genre headings map to sets: scenes are pop, unknown is other', () => {
    expect(gearGenre('rock')).toBe('rock');
    expect(gearGenre('scene-k-pop')).toBe('pop');
    expect(gearGenre(null)).toBe('other');
    expect(gearGenre(undefined)).toBe('other');
    expect(gearGenre('polka')).toBe('other');
  });
});

describe('gold outfits: the pick', () => {
  it('1 or 2 pieces, at most one head and one body, from the set, F / M respected', () => {
    let ones = 0, twos = 0;
    for (const g of GEAR_GENRES) {
      for (const b of BUILDS) {
        const { head, body } = genrePieces(g, b);
        for (let s = 0; s < 60; s++) {
          const o = pickOutfit(outfitSeed(`song${s}`, s % 5, s % 2, b), g, b);
          expect(o.length).toBeGreaterThanOrEqual(1);
          expect(o.length).toBeLessThanOrEqual(2);
          expect(o.filter((id) => GEAR[id].slot === 'head').length).toBeLessThanOrEqual(1);
          expect(o.filter((id) => GEAR[id].slot === 'body').length).toBeLessThanOrEqual(1);
          for (const id of o) expect([...head, ...body]).toContain(id);
          if (o.length === 1) ones++;
          else twos++;
        }
      }
    }
    expect(ones).toBeGreaterThan(200);
    expect(twos).toBeGreaterThan(200);
  });

  it('the same seed dresses the same; sections, songs and dancers differ', () => {
    const a = pickOutfit(outfitSeed('abc', 0, 0, 'female'), 'pop', 'female');
    expect(pickOutfit(outfitSeed('abc', 0, 0, 'female'), 'pop', 'female')).toEqual(a);
    const seen = new Set<string>();
    for (let sec = 0; sec < 12; sec++) seen.add(pickOutfit(outfitSeed('abc', sec, 0, 'female'), 'pop', 'female').join('+'));
    expect(seen.size).toBeGreaterThan(3);
    const players = new Set<string>();
    for (let s = 0; s < 12; s++) {
      const p0 = pickOutfit(outfitSeed(`s${s}`, 0, 0, 'female'), 'hiphop', 'female').join('+');
      const p1 = pickOutfit(outfitSeed(`s${s}`, 0, 1, 'male'), 'hiphop', 'male').join('+');
      players.add(p0 === p1 ? 'same' : 'diff');
    }
    expect(players.has('diff')).toBe(true);
  });

  it('a genre without head pieces (gospel) gives one body piece', () => {
    for (let s = 0; s < 20; s++) {
      const o = pickOutfit(`g${s}`, 'gospel', 'female');
      expect(o).toHaveLength(1);
      expect(GEAR[o[0]].slot).toBe('body');
    }
  });
});
