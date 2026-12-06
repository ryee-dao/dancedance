import { describe, expect, it } from 'vitest';
import { MIN_TEXT, TEXT_ASCENT, TEXT_DESCENT, fitName, fitText, lineStep } from './renderer';

/** Canvas stand-in: every character is 0.5 em wide. */
function ctx() {
  let size = 10;
  return {
    set font(f: string) {
      size = Number(/(\d+(?:\.\d+)?)px/.exec(f)![1]);
    },
    get font() {
      return `${size}px`;
    },
    measureText: (t: string) => ({ width: t.length * size * 0.5 }),
  } as unknown as CanvasRenderingContext2D;
}

describe('fitText (strip / card names)', () => {
  it('leaves short text alone', () => {
    expect(fitText(ctx(), 'Lasso', 400, 40, 900, 0.55, 'x')).toEqual({ size: 40, text: 'Lasso' });
  });

  it('shrinks a long name to fit, with a margin, at a whole-pixel size', () => {
    const name = 'Booty Shake · bachata belly'; // 27 chars: 540 px at 40 px
    const r = fitText(ctx(), name, 440, 40, 900, 0.55, 'x');
    expect(r.text).toBe(name);
    expect(Number.isInteger(r.size)).toBe(true);
    expect(r.size).toBeLessThan(40);
    expect(name.length * r.size * 0.5).toBeLessThanOrEqual(440 * 0.96);
  });

  it('stops shrinking at the floor and ellipsizes', () => {
    const name = 'Booty Shake · bachata belly';
    const r = fitText(ctx(), name, 200, 40, 900, 0.55, 'x');
    expect(r.size).toBe(22);
    expect(r.text.endsWith('…')).toBe(true);
    expect(r.text.length * r.size * 0.5).toBeLessThanOrEqual(200 * 0.96);
    expect(name.startsWith(r.text.slice(0, -1).trimEnd())).toBe(true);
  });
});

describe('fitName (a name in its box: lines, one size)', () => {
  const H = 1000; // MIN_TEXT: 13 px
  const tall = 400;
  const fit = (name: string, w: number, size = 40, room = tall) => fitName(ctx(), name, w, size, room, H, 1.1, 900, 'x');
  const widest = (r: { size: number; lines: string[] }) => Math.max(...r.lines.map((l) => l.length * r.size * 0.5));

  it('leaves a name that fits alone: one line at the size asked for', () => {
    expect(fit('Lasso', 400)).toMatchObject({ size: 40, lines: ['Lasso'] });
    expect(fit('Booty Shake · bachata belly', 600)).toMatchObject({ size: 40, lines: ['Booty Shake · bachata belly'] });
  });

  it('takes more lines rather than smaller text, at the separator, all lines one size', () => {
    // 27 chars: 540 px at 40 px; on two lines at the " · " it is 40 px again.
    const r = fit('Booty Shake · bachata belly', 300);
    expect(r).toMatchObject({ size: 40, lines: ['Booty Shake ·', 'bachata belly'] });
    expect(r.step).toBe(lineStep(40, H, 1.1));
    expect(r.ink).toBeCloseTo(r.step + 40 * (TEXT_ASCENT + TEXT_DESCENT));
  });

  it('picks the line count that gives the largest text, and never starts a line with a separator', () => {
    const r = fit('Golden Rooster Stands on One Leg', 200);
    expect(r.lines.length).toBe(3);
    expect(widest(r)).toBeLessThanOrEqual(200 * 0.96);
    // Rooms that hold only one or two lines: smaller text.
    const room = (n: number) => (n - 1) * lineStep(r.size, H, 1.1) + r.size * (TEXT_ASCENT + TEXT_DESCENT) + 1;
    expect(fit('Golden Rooster Stands on One Leg', 200, 40, room(1)).size).toBeLessThan(r.size);
    expect(fit('Golden Rooster Stands on One Leg', 200, 40, room(2)).size).toBeLessThan(r.size);
    for (const name of ['Back Tap · freestyle swim', 'Step Touch + March & Punch', 'A · B · C · D']) for (const w of [60, 120, 200, 300]) {
      for (const l of fit(name, w).lines) expect(/^[·+]/.test(l)).toBe(false);
    }
  });

  it('keeps the lines inside the room: fewer, smaller lines in a short room', () => {
    const r = fit('Booty Shake · bachata belly', 300, 40, 50);
    expect(r.ink).toBeLessThanOrEqual(50);
    expect(r.lines.join(' ')).toBe('Booty Shake · bachata belly');
  });

  it('breaks after a hyphen only for much larger text, or to keep the name whole', () => {
    expect(fit('Hands-in-Pockets Nod', 500).lines).toEqual(['Hands-in-Pockets Nod']);
    expect(fit('Hands-in-Pockets Nod', 400).lines).toEqual(['Hands-in-Pockets', 'Nod']);
    // 18 chars × 0.5 em in 350 px: 37 px on two lines, not broken for 40 px...
    expect(fit('Hands-in-Pockets + Shmoney', 350)).toMatchObject({ size: 37, lines: ['Hands-in-Pockets +', 'Shmoney'] });
    // ...but in 200 px: "Hands-in-" / "Pockets +" / "Shmoney" at 40 px rather than two lines at 21 px.
    expect(fit('Hands-in-Pockets + Shmoney', 200)).toMatchObject({ size: 40, lines: ['Hands-in-', 'Pockets +', 'Shmoney'] });
    const r = fit('Hands-in-Pockets', 100);
    expect(r.lines.join('')).toBe('Hands-in-Pockets');
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.slice(0, -1).every((l) => l.endsWith('-'))).toBe(true);
  });

  it('shrinks as far as MIN_TEXT, and only then leaves a line too wide (for fitText to ellipsize)', () => {
    const r = fit('Rollercoaster', 120);
    expect(r.size).toBeGreaterThanOrEqual(Math.ceil(H * MIN_TEXT));
    expect(widest(r)).toBeLessThanOrEqual(120 * 0.96);
    const cut = fit('Rollercoaster', 60);
    expect(cut).toMatchObject({ size: Math.ceil(H * MIN_TEXT), lines: ['Rollercoaster'] });
    expect(widest(cut)).toBeGreaterThan(60 * 0.96);
  });
});
