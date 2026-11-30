import { describe, expect, it } from 'vitest';
import { ADVICE_MIN_SHOW_MS, ADVICE_SETTLE_MS, HeldAdvice, adviceLines } from './framing';

describe('HeldAdvice', () => {
  it('shows the first advice at once', () => {
    expect(new HeldAdvice().update('Step back', 0)).toBe('Step back');
  });

  it('ignores advice that flips back and forth faster than it settles', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    let changes = 0, last: string | null = 'A';
    // Flicker between A and B every 150 ms for 5 s (B never lasts ADVICE_SETTLE_MS).
    for (let t = 0; t < 5000; t += 50) {
      const shown = h.update(Math.floor(t / 150) % 2 ? 'B' : 'A', t);
      if (shown !== last) changes++;
      last = shown;
    }
    expect(changes).toBe(0);
  });

  it('switches once the shown advice has been out of date for a moment, and keeps it up long enough to read', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    // Out of date from 2000: changes at 2000 + settle.
    expect(h.update('B', 2000)).toBe('A');
    expect(h.update('B', 2000 + ADVICE_SETTLE_MS - 1)).toBe('A');
    expect(h.update('B', 2000 + ADVICE_SETTLE_MS)).toBe('B');
    const at = 2000 + ADVICE_SETTLE_MS;
    // C straight after: B stays at least ADVICE_MIN_SHOW_MS.
    expect(h.update('C', at + 10)).toBe('B');
    expect(h.update('C', at + ADVICE_SETTLE_MS + 20)).toBe('B');
    expect(h.update('C', at + ADVICE_MIN_SHOW_MS)).toBe('C');
  });

  it('settles on what is true when the situation keeps changing', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    h.update('B', 2000);
    h.update('C', 2200);
    expect(h.update('C', 2000 + ADVICE_SETTLE_MS)).toBe('C');
  });

  it('goes to "all in" (null) the same way', () => {
    const h = new HeldAdvice();
    h.update('A', 0);
    expect(h.update(null, 2000)).toBe('A');
    expect(h.update(null, 2000 + ADVICE_SETTLE_MS)).toBeNull();
  });
});

describe('adviceLines', () => {
  it('labels two players and leaves out whoever is fully in', () => {
    expect(adviceLines([null, null])).toBeNull();
    expect(adviceLines(['Step back', null])).toEqual(['Player 1 (left): step back']);
    expect(adviceLines([null, 'Step in front of the camera'])).toEqual(['Player 2 (right): step in front of the camera']);
    expect(adviceLines(['Step back'])).toEqual(['Step back']);
  });
});
