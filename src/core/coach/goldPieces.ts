/**
 * The gold pieces (goldOutfit.ts GEAR), each drawn once for every look from
 * the anchors goldGear.ts sets up:
 *
 *   head(g, c)       in the look's head frame (origin the head's centre,
 *                    rolled with it; px; y down): g.rx / g.ry the head's radii,
 *                    g.ex / g.ey / g.esp the eyes, g.fo the face's turn,
 *                    g.back a back view, g.fit.hatBand / hairTop where hats sit;
 *   torso(g, c)      on the torso surface (g.tM / tL / tQ: x across, y down
 *                    the chest frame from the shoulder line), after the torso;
 *                    g.backSide when the dancer is turned away;
 *   back(g, c)       the same, before every part (behind the body);
 *   arm(g, c, side)  after that arm (g.bandPath along hand -> elbow);
 *   leg(g, c, side)  after that leg (g.shoeFrame, then g.sM / sL / sQ).
 *
 * Shapes are gold with the look's outline (g.ink / g.cord), details in dark
 * gold, glints in light gold. Sizes are figure units (× g.u px) or head radii,
 * jewellery × the look's jewellery scale (g.ju).
 */

import { BODY, J } from './skeleton';
import type { GearId } from './goldOutfit';
import type { GoldGear } from './goldGear';

// The gold colours: the stage's gold (cueDraw.ts GOLD_LINE), a darker gold for shading, a deep one for lenses and stones, the screen's sweep highlight.
export const GOLD = '#ffc93c';
export const GOLD_DARK = '#a8730f';
export const GOLD_DEEP = '#6e4606';
export const GOLD_LIGHT = '#fff0be';

type C = CanvasRenderingContext2D;
type G = GoldGear;

export interface GoldPiece {
  head?(g: G, c: C, side: number): void;
  torso?(g: G, c: C, side: number): void;
  back?(g: G, c: C, side: number): void;
  arm?(g: G, c: C, side: number): void;
  leg?(g: G, c: C, side: number): void;
  /** Extra room round the figure (figure units). */
  margin?: number;
}

const TAU = Math.PI * 2;
/** The classic figure's skin is its white body colour (renderer.ts COLORS.body). */
const CLASSIC_SKIN = '#f7f3ff';

// ---------------------------------------------------------------------------
// Shape helpers (add to the current path)

function circle(c: C, x: number, y: number, r: number): void {
  c.moveTo(x + r, y);
  c.arc(x, y, r, 0, TAU);
}

function star(c: C, x: number, y: number, R: number, r: number, n: number, rot = -Math.PI / 2): void {
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * Math.PI) / n;
    const k = i % 2 ? r : R;
    if (i === 0) c.moveTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
    else c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  c.closePath();
}

/** A heart centred at (x, y), half-width w. */
function heart(c: C, x: number, y: number, w: number): void {
  const h = w * 0.95;
  c.moveTo(x, y + h * 0.75);
  c.bezierCurveTo(x - w * 0.3, y + h * 0.5, x - w * 1.05, y + h * 0.05, x - w * 0.95, y - h * 0.4);
  c.bezierCurveTo(x - w * 0.85, y - h * 0.85, x - w * 0.15, y - h * 0.85, x, y - h * 0.38);
  c.bezierCurveTo(x + w * 0.15, y - h * 0.85, x + w * 0.85, y - h * 0.85, x + w * 0.95, y - h * 0.4);
  c.bezierCurveTo(x + w * 1.05, y + h * 0.05, x + w * 0.3, y + h * 0.5, x, y + h * 0.75);
  c.closePath();
}

/** The control height that makes a cubic from base y `b` (both ends) peak at `peak`. */
function peakCtl(b: number, peak: number): number {
  return (peak - 0.25 * b) / 0.75;
}

function rrect(c: C, x: number, y: number, w: number, h: number, r: number): void {
  r = Math.min(r, w / 2, h / 2);
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

function lightning(c: C, x: number, y: number, h: number): void {
  const w = h * 0.45;
  c.moveTo(x + w * 0.25, y - h * 0.5);
  c.lineTo(x - w * 0.5, y + h * 0.06);
  c.lineTo(x - w * 0.02, y + h * 0.06);
  c.lineTo(x - w * 0.3, y + h * 0.5);
  c.lineTo(x + w * 0.55, y - h * 0.1);
  c.lineTo(x + w * 0.05, y - h * 0.1);
  c.lineTo(x + w * 0.45, y - h * 0.5);
  c.closePath();
}

/** Five round petals round (x, y). */
function flower(c: C, x: number, y: number, r: number, rot = 0): void {
  for (let i = 0; i < 5; i++) {
    const a = rot + (i * TAU) / 5 - Math.PI / 2;
    circle(c, x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, r * 0.45);
  }
}

/** A small four-point sparkle. */
function sparkle(c: C, x: number, y: number, r: number): void {
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.quadraticCurveTo(x, y, x, y + r);
  c.quadraticCurveTo(x, y, x - r, y);
  c.quadraticCurveTo(x, y, x, y - r);
  c.closePath();
}

// ---------------------------------------------------------------------------
// Head: glasses

type Lens = 'star' | 'heart' | 'aviator' | 'square' | 'round' | 'disco' | 'wayfarer';
interface GlassesStyle {
  lens: Lens;
  /** Lens size (× the head's x radius). */
  size: number;
  /** Lens fill: dark (sunglasses), tint (see-through gold) or none (clear). */
  fill: 'dark' | 'tint' | 'none';
  /** Rim width (× the head's x radius). */
  rim: number;
}

function lensPath(c: C, s: GlassesStyle, x: number, y: number, w: number, h: number, side: number): void {
  switch (s.lens) {
    case 'star':
      star(c, x, y + h * 0.06, w * 1.25, w * 0.6, 5);
      break;
    case 'heart':
      heart(c, x, y, w * 1.1);
      break;
    case 'aviator':
      // Teardrop: flat top, deep round bottom toward the nose.
      c.moveTo(x - w, y - h * 0.65);
      c.lineTo(x + w, y - h * 0.65);
      c.bezierCurveTo(x + w * 1.1, y + h * 0.2, x + w * 0.6 * -side + w * 0.2, y + h * 1.25, x - side * w * 0.1, y + h * 1.05);
      c.bezierCurveTo(x - side * w * 0.9, y + h * 0.9, x - w * 1.1, y + h * 0.1, x - w, y - h * 0.65);
      c.closePath();
      break;
    case 'square':
      rrect(c, x - w * 1.05, y - h * 0.75, w * 2.1, h * 1.5, h * 0.25);
      break;
    case 'wayfarer':
      // Wider at the top, a little cat-eye.
      c.moveTo(x - w * 1.1, y - h * 0.7);
      c.lineTo(x + w * 1.1, y - h * 0.7);
      c.quadraticCurveTo(x + w * 1.05, y + h * 0.75, x, y + h * 0.75);
      c.quadraticCurveTo(x - w * 1.0, y + h * 0.75, x - w * 1.1, y - h * 0.7);
      c.closePath();
      break;
    case 'disco':
    case 'round':
      c.moveTo(x + w, y);
      c.ellipse(x, y, w, h, 0, 0, TAU);
      break;
  }
}

function glasses(s: GlassesStyle): GoldPiece {
  return {
    head(g, c) {
      if (g.back) return;
      const r = g.rx;
      const turn = Math.max(0.3, Math.min(1, g.fz * 1.15));
      const big = g.classic ? 1.08 : 1;
      const h = r * s.size * big;
      // Lenses narrow as the head turns; the far one more.
      const near = g.fo >= 0 ? 1 : -1;
      const wL = h * (0.45 + 0.55 * turn) * (near === -1 ? 1 : 0.6 + 0.4 * turn);
      const wR = h * (0.45 + 0.55 * turn) * (near === 1 ? 1 : 0.6 + 0.4 * turn);
      const lx = g.ex - g.esp, rx = g.ex + g.esp, y = g.ey;
      const rim = Math.max(1, r * s.rim * big);
      // Frame: bridge and the temples on the sides that show.
      c.beginPath();
      c.moveTo(lx + wL * 0.8, y - h * 0.3);
      c.quadraticCurveTo(g.ex, y - h * 0.7, rx - wR * 0.8, y - h * 0.3);
      if (s.lens === 'aviator') {
        c.moveTo(lx + wL * 0.9, y - h * 0.62);
        c.lineTo(rx - wR * 0.9, y - h * 0.62);
      }
      for (const sd of [-1, 1]) {
        if (g.earHidden(sd)) continue;
        const ox = sd < 0 ? lx - wL * 0.95 : rx + wR * 0.95;
        c.moveTo(ox, y - h * 0.35);
        c.lineTo(g.earAt(sd) - sd * r * 0.05, g.earY - h * 0.2);
      }
      g.cord(c, rim * 0.7);
      // Lenses.
      c.beginPath();
      lensPath(c, s, lx, y, wL, h, -1);
      lensPath(c, s, rx, y, wR, h, 1);
      if (s.fill === 'none') {
        g.cord(c, rim);
      } else {
        c.strokeStyle = g.fit.olCol;
        c.lineWidth = rim + g.olPx * 2;
        c.stroke();
        c.strokeStyle = GOLD;
        c.lineWidth = rim;
        c.stroke();
        if (s.fill === 'dark') g.fill(c, GOLD_DEEP);
        else {
          const a = c.globalAlpha;
          c.globalAlpha = a * 0.55;
          g.fill(c, GOLD);
          c.globalAlpha = a;
        }
      }
      // Glints.
      c.beginPath();
      c.moveTo(lx - wL * 0.45, y - h * 0.15);
      c.lineTo(lx - wL * 0.15, y - h * 0.45);
      c.moveTo(rx - wR * 0.45, y - h * 0.15);
      c.lineTo(rx - wR * 0.15, y - h * 0.45);
      g.line(c, Math.max(1, rim * 0.6), GOLD_LIGHT);
      if (s.lens === 'disco') {
        // Sequins round the rims.
        c.beginPath();
        for (const [x0, w] of [[lx, wL], [rx, wR]] as const) {
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * TAU;
            circle(c, x0 + Math.cos(a) * (w + rim * 0.2), y + Math.sin(a) * (h + rim * 0.2), rim * 0.45);
          }
        }
        g.fill(c, GOLD_LIGHT);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Head: hats (sit on the band line g.fit.hatBand; crowns cover the hair to g.fit.hairTop)

/** Hat band (y px), crown top (y px, up negative) and the face-turn shift (px). */
function hatAt(g: G): { hb: number; top: number; f: number } {
  const hb = g.fit.hatBand * g.ry;
  const top = Math.min(g.fit.hairTop * g.ry, -1.0 * g.ry);
  return { hb, top, f: g.fo * 0.3 };
}

/** A brim seen nearly edge-on at eye level opens up as the head nods (we see its top) or tips back (its underside). */
function brimTilt(g: G): number {
  return 1 + 2.4 * Math.min(0.5, Math.abs(g.lift) / g.ry);
}

const bucketHat: GoldPiece = {
  margin: 0.04,
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    // Sloping brim all round.
    c.beginPath();
    c.moveTo(-rx * 0.98 + f, hb - ry * 0.12);
    c.lineTo(rx * 0.98 + f, hb - ry * 0.12);
    c.lineTo(rx * 1.42 + f, hb + ry * 0.3);
    c.quadraticCurveTo(f, hb + ry * 0.55, -rx * 1.42 + f, hb + ry * 0.3);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(-rx * 1.2 + f, hb + ry * 0.12);
    c.quadraticCurveTo(f, hb + ry * 0.36, rx * 1.2 + f, hb + ry * 0.12);
    g.line(c, g.thin);
    // Crown.
    c.beginPath();
    c.moveTo(-rx * 1.0 + f, hb + ry * 0.02);
    c.lineTo(-rx * 0.82 + f * 1.3, top - ry * 0.1);
    c.quadraticCurveTo(f * 1.3, top - ry * 0.3, rx * 0.82 + f * 1.3, top - ry * 0.1);
    c.lineTo(rx * 1.0 + f, hb + ry * 0.02);
    c.quadraticCurveTo(f, hb + ry * 0.12, -rx * 1.0 + f, hb + ry * 0.02);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(-rx * 0.97 + f, hb - ry * 0.12);
    c.quadraticCurveTo(f, hb - ry * 0.02, rx * 0.97 + f, hb - ry * 0.12);
    c.moveTo(-rx * 0.6 + f * 1.3, top + ry * 0.05);
    c.quadraticCurveTo(-rx * 0.75 + f * 1.2, (top + hb) / 2, -rx * 0.7 + f, hb - ry * 0.05);
    g.line(c, g.thin);
  },
};

const snapback: GoldPiece = {
  margin: 0.04,
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const b = hb + ry * 0.05;
    // Visor: out toward where the face points (a crescent seen from the front).
    if (!g.back) {
      const t = Math.max(-1, Math.min(1, g.fo / (rx * 0.55)));
      const vc = t * rx * 1.05 + f, vw = rx * (1.02 - 0.42 * Math.abs(t));
      c.beginPath();
      c.moveTo(vc - vw, b - ry * 0.02);
      c.quadraticCurveTo(vc + t * rx * 0.5, b + ry * (0.42 - 0.12 * Math.abs(t)), vc + vw, b - ry * 0.02);
      c.quadraticCurveTo(vc, b + ry * 0.1, vc - vw, b - ry * 0.02);
      c.closePath();
      g.ink(c);
    }
    // Crown: six-panel dome.
    c.beginPath();
    c.moveTo(-rx * 1.04 + f * 0.5, b);
    c.bezierCurveTo(-rx * 1.1 + f, top - ry * 0.2, rx * 1.1 + f, top - ry * 0.2, rx * 1.04 + f * 0.5, b);
    c.quadraticCurveTo(f * 0.5, b + ry * 0.1, -rx * 1.04 + f * 0.5, b);
    c.closePath();
    g.ink(c);
    const ty = top - ry * 0.05;
    c.beginPath();
    c.moveTo(f, ty);
    c.quadraticCurveTo(f * 1.3 - rx * 0.05, (ty + b) / 2, f * 0.7, b + ry * 0.06);
    c.moveTo(f, ty);
    c.quadraticCurveTo(-rx * 0.55 + f, ty + ry * 0.2, -rx * 0.7 + f * 0.5, b + ry * 0.04);
    c.moveTo(f, ty);
    c.quadraticCurveTo(rx * 0.55 + f, ty + ry * 0.2, rx * 0.7 + f * 0.5, b + ry * 0.04);
    if (g.back) {
      // The snap strap's opening.
      c.moveTo(-rx * 0.28, b + ry * 0.02);
      c.quadraticCurveTo(0, b - ry * 0.3, rx * 0.28, b + ry * 0.02);
    }
    g.line(c, g.thin);
    c.beginPath();
    circle(c, f, ty + ry * 0.02, rx * 0.1);
    g.ink(c);
  },
};

/** Fedora (wide brim) or trilby (short brim, tapered crown, tipped forward). */
function fedoraHat(brim: number, taper: number, tilt: number): GoldPiece {
  return {
    margin: 0.06,
    head(g, c) {
      const { hb, top, f } = hatAt(g);
      const rx = g.rx, ry = g.ry;
      const t = g.back ? 0 : Math.max(-1, Math.min(1, g.fo / (rx * 0.55)));
      c.save();
      c.translate(f, hb);
      c.rotate(tilt * (t === 0 ? 1 : t));
      // Brim: a flat ellipse, its front edge snapped down a little.
      c.beginPath();
      c.ellipse(0, 0, rx * brim, ry * 0.2 * brimTilt(g), 0, 0, TAU);
      g.ink(c);
      c.beginPath();
      c.ellipse(0, -ry * 0.02, rx * brim * 0.72, ry * 0.11, 0, Math.PI * 0.05, Math.PI * 0.95);
      g.line(c, g.thin);
      // Crown with a pinched top (the dent).
      const ct = top - hb - ry * 0.32;
      const w0 = rx * 0.86, w1 = rx * 0.86 * taper;
      c.beginPath();
      c.moveTo(-w0, -ry * 0.02);
      c.lineTo(-w1, ct + ry * 0.12);
      c.quadraticCurveTo(-w1 * 0.6, ct - ry * 0.04, -w1 * 0.2, ct + ry * 0.08);
      c.quadraticCurveTo(0, ct + ry * 0.16, w1 * 0.2, ct + ry * 0.08);
      c.quadraticCurveTo(w1 * 0.6, ct - ry * 0.04, w1, ct + ry * 0.12);
      c.lineTo(w0, -ry * 0.02);
      c.quadraticCurveTo(0, ry * 0.08, -w0, -ry * 0.02);
      c.closePath();
      g.ink(c);
      // Band.
      const bw = ry * 0.16;
      c.beginPath();
      c.moveTo(-w0 * 0.99, -ry * 0.04);
      c.quadraticCurveTo(0, ry * 0.05, w0 * 0.99, -ry * 0.04);
      c.lineTo(w0 * 0.97 - (w0 - w1) * 0.12, -ry * 0.04 - bw);
      c.quadraticCurveTo(0, -bw + ry * 0.03, -w0 * 0.97 + (w0 - w1) * 0.12, -ry * 0.04 - bw);
      c.closePath();
      g.fill(c, GOLD_DARK);
      // Crease down the front of the crown.
      if (!g.back) {
        c.beginPath();
        c.moveTo(t * w1 * 0.3, ct + ry * 0.2);
        c.lineTo(t * w1 * 0.35, -bw - ry * 0.1);
        g.line(c, g.thin);
      }
      c.restore();
    },
  };
}

const cowboyHat: GoldPiece = {
  margin: 0.08,
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const ct = top - ry * 0.32;
    // Crown (behind the brim's front edge): two lobes with a dent.
    c.beginPath();
    c.moveTo(-rx * 0.84 + f, hb);
    c.quadraticCurveTo(-rx * 0.92 + f, ct, -rx * 0.35 + f * 1.2, ct - ry * 0.02);
    c.quadraticCurveTo(f * 1.2, ct + ry * 0.2, rx * 0.35 + f * 1.2, ct - ry * 0.02);
    c.quadraticCurveTo(rx * 0.92 + f, ct, rx * 0.84 + f, hb);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(-rx * 0.84 + f, hb - ry * 0.02);
    c.lineTo(rx * 0.84 + f, hb - ry * 0.02);
    c.lineTo(rx * 0.86 + f, hb - ry * 0.2);
    c.lineTo(-rx * 0.86 + f, hb - ry * 0.2);
    c.closePath();
    g.fill(c, GOLD_DARK);
    if (!g.back) {
      c.beginPath();
      star(c, f * 1.1, hb - ry * 0.11, ry * 0.13, ry * 0.06, 5);
      g.fill(c, GOLD_LIGHT);
    }
    // Brim: sides curled up.
    c.beginPath();
    c.moveTo(-rx * 1.72 + f, hb - ry * 0.42);
    c.quadraticCurveTo(-rx * 1.45 + f, hb + ry * 0.05, -rx * 0.7 + f, hb + ry * 0.12);
    c.quadraticCurveTo(f, hb + ry * 0.24, rx * 0.7 + f, hb + ry * 0.12);
    c.quadraticCurveTo(rx * 1.45 + f, hb + ry * 0.05, rx * 1.72 + f, hb - ry * 0.42);
    c.quadraticCurveTo(rx * 1.4 + f, hb - ry * 0.08, rx * 0.8 + f, hb - ry * 0.04);
    c.quadraticCurveTo(f, hb + ry * 0.04, -rx * 0.8 + f, hb - ry * 0.04);
    c.quadraticCurveTo(-rx * 1.4 + f, hb - ry * 0.08, -rx * 1.72 + f, hb - ry * 0.42);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(-rx * 1.3 + f, hb - ry * 0.02);
    c.quadraticCurveTo(f, hb + ry * 0.2, rx * 1.3 + f, hb - ry * 0.02);
    g.line(c, g.thin);
  },
};

const wideBrimHat: GoldPiece = {
  margin: 0.1,
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const ct = top - ry * 0.12;
    c.beginPath();
    c.ellipse(f, hb, rx * 1.95, ry * 0.2 * brimTilt(g), 0, 0, TAU);
    g.ink(c);
    c.beginPath();
    c.ellipse(f, hb, rx * 1.6, ry * 0.13, 0, Math.PI * 0.08, Math.PI * 0.92);
    g.line(c, g.thin);
    // Flat-topped crown.
    c.beginPath();
    c.moveTo(-rx * 0.84 + f, hb);
    c.lineTo(-rx * 0.8 + f * 1.1, ct);
    c.quadraticCurveTo(f * 1.1, ct - ry * 0.12, rx * 0.8 + f * 1.1, ct);
    c.lineTo(rx * 0.84 + f, hb);
    c.quadraticCurveTo(f, hb + ry * 0.1, -rx * 0.84 + f, hb);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(-rx * 0.8 + f * 1.1, ct);
    c.quadraticCurveTo(f * 1.1, ct + ry * 0.12, rx * 0.8 + f * 1.1, ct);
    g.line(c, g.thin);
    c.beginPath();
    c.moveTo(-rx * 0.84 + f, hb - ry * 0.02);
    c.quadraticCurveTo(f, hb + ry * 0.08, rx * 0.84 + f, hb - ry * 0.02);
    c.lineTo(rx * 0.83 + f, hb - ry * 0.2);
    c.quadraticCurveTo(f, hb - ry * 0.1, -rx * 0.83 + f, hb - ry * 0.2);
    c.closePath();
    g.fill(c, GOLD_DARK);
  },
};

const beanie: GoldPiece = {
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const b = hb + ry * 0.2, dome = top - ry * 0.18;
    c.beginPath();
    c.moveTo(-rx * 1.08 + f * 0.4, b);
    c.bezierCurveTo(-rx * 1.15 + f, dome - ry * 0.25, rx * 1.15 + f, dome - ry * 0.25, rx * 1.08 + f * 0.4, b);
    c.closePath();
    g.ink(c);
    // Stripes across the dome.
    c.beginPath();
    for (const k of [0.3, 0.58]) {
      const y = b + (dome - b) * k;
      c.moveTo(-rx * 1.06 + f * 0.6, y + ry * 0.04);
      c.quadraticCurveTo(f * 0.6, y - ry * 0.08, rx * 1.06 + f * 0.6, y + ry * 0.04);
    }
    g.line(c, ry * 0.12, GOLD_DARK);
    // Folded cuff with ribs.
    c.beginPath();
    c.moveTo(-rx * 1.1 + f * 0.4, b - ry * 0.32);
    c.quadraticCurveTo(f * 0.5, b - ry * 0.44, rx * 1.1 + f * 0.4, b - ry * 0.32);
    c.lineTo(rx * 1.09 + f * 0.4, b + ry * 0.02);
    c.quadraticCurveTo(f * 0.5, b - ry * 0.08, -rx * 1.09 + f * 0.4, b + ry * 0.02);
    c.closePath();
    g.ink(c);
    c.beginPath();
    for (let i = -3; i <= 3; i++) {
      const x = i * rx * 0.27 + f * 0.45;
      const bow = ry * 0.05 * (1 - (i * i) / 12);
      c.moveTo(x, b - ry * 0.34 - bow);
      c.lineTo(x, b - ry * 0.04 - bow);
    }
    g.line(c, g.thin);
    // Pom-pom.
    c.beginPath();
    circle(c, f, dome - ry * 0.18, rx * 0.26);
    g.ink(c, GOLD_LIGHT);
  },
};

const flatCap: GoldPiece = {
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const t = g.back ? 0 : Math.max(-1, Math.min(1, g.fo / (rx * 0.55)));
    const ct = top + ry * 0.02;
    // Low, flat, swept forward (toward the face's side).
    c.beginPath();
    c.moveTo(-rx * 1.06 + f * 0.4, hb + ry * 0.12);
    const k = peakCtl(hb + ry * 0.12, ct - ry * 0.04);
    c.bezierCurveTo(-rx * 1.12 + t * rx * 0.3, k, rx * 1.12 + t * rx * 0.3, k, rx * 1.06 + f * 0.4, hb + ry * 0.12);
    c.quadraticCurveTo(f * 0.4, hb + ry * 0.2, -rx * 1.06 + f * 0.4, hb + ry * 0.12);
    c.closePath();
    g.ink(c);
    // Short peak.
    if (!g.back) {
      const vc = t * rx * 0.8 + f * 0.4;
      const vw = rx * (0.95 - 0.35 * Math.abs(t));
      c.beginPath();
      c.moveTo(vc - vw, hb + ry * 0.14);
      c.quadraticCurveTo(vc + t * rx * 0.3, hb + ry * 0.36, vc + vw, hb + ry * 0.14);
      c.quadraticCurveTo(vc, hb + ry * 0.2, vc - vw, hb + ry * 0.14);
      c.closePath();
      g.ink(c);
    }
    // Seam from the snap to the peak, and the snap.
    c.beginPath();
    c.moveTo(-rx * 0.85 + f * 0.4, hb + ry * 0.08);
    c.quadraticCurveTo(t * rx * 0.2, ct + ry * 0.12, rx * 0.85 + f * 0.4, hb + ry * 0.08);
    g.line(c, g.thin);
    c.beginPath();
    circle(c, t * rx * 0.45 + f * 0.4, (hb + ct) / 2 + ry * 0.02, rx * 0.08);
    g.fill(c, GOLD_DARK);
  },
};

const kufi: GoldPiece = {
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const b = hb + ry * 0.1, ct = top - ry * 0.04;
    c.beginPath();
    c.moveTo(-rx * 1.0 + f * 0.5, b);
    c.lineTo(-rx * 0.92 + f * 0.6, ct + ry * 0.1);
    c.quadraticCurveTo(f * 0.6, ct - ry * 0.12, rx * 0.92 + f * 0.6, ct + ry * 0.1);
    c.lineTo(rx * 1.0 + f * 0.5, b);
    c.quadraticCurveTo(f * 0.5, b + ry * 0.12, -rx * 1.0 + f * 0.5, b);
    c.closePath();
    g.ink(c);
    // Embroidery: a zigzag band and a row of dots.
    const m = (b + ct) / 2 + ry * 0.04;
    c.beginPath();
    for (let i = 0; i <= 8; i++) {
      const x = -rx * 0.92 + (i / 8) * rx * 1.84 + f * 0.55;
      const y = m + (i % 2 ? -ry * 0.1 : ry * 0.06);
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.moveTo(-rx * 0.96 + f * 0.5, b - ry * 0.08);
    c.quadraticCurveTo(f * 0.5, b + ry * 0.02, rx * 0.96 + f * 0.5, b - ry * 0.08);
    g.line(c, Math.max(1, g.thin * 1.2));
    c.beginPath();
    for (let i = 0; i < 5; i++) circle(c, -rx * 0.6 + i * rx * 0.3 + f * 0.6, ct + ry * 0.12, rx * 0.06);
    g.fill(c, GOLD_LIGHT);
  },
};

const crown: GoldPiece = {
  head(g, c) {
    const { hb, top } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const f = g.fo * 0.2;
    const base = Math.min(hb - ry * 0.12, top + ry * 0.5);
    const h = ry * 0.72;
    const w = rx * 0.95;
    c.beginPath();
    c.moveTo(-w + f, base);
    const n = 5;
    for (let i = 0; i <= n * 2; i++) {
      const x = -w + (i / (n * 2)) * w * 2 + f;
      const y = i % 2 === 0 ? base - h : base - h * 0.42;
      c.lineTo(x, y);
    }
    c.lineTo(w + f, base);
    c.quadraticCurveTo(f, base + ry * 0.12, -w + f, base);
    c.closePath();
    g.ink(c);
    // Balls on the points, gems on the band.
    c.beginPath();
    for (let i = 0; i <= n; i++) circle(c, -w + (i / n) * w * 2 + f, base - h - rx * 0.05, rx * 0.09);
    g.ink(c, GOLD_LIGHT);
    c.beginPath();
    c.moveTo(-w + f, base - ry * 0.2);
    c.quadraticCurveTo(f, base - ry * 0.1, w + f, base - ry * 0.2);
    g.line(c, g.thin);
    c.beginPath();
    for (let i = -1; i <= 1; i++) circle(c, i * w * 0.55 + f, base - ry * 0.06 + Math.abs(i) * -ry * 0.02, rx * 0.08);
    g.fill(c, GOLD_DEEP);
  },
};

// ---------------------------------------------------------------------------
// Head: wraps, bands, earrings and the rest

const durag: GoldPiece = {
  head(g, c) {
    const { top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const ct = top + ry * 0.02;
    // Tails hanging off the back of the head (side and back views).
    const t = g.back ? 0 : g.fo / (rx * 0.55);
    if (g.back || Math.abs(t) > 0.25) {
      const sd = g.back ? 1 : -Math.sign(t);
      c.beginPath();
      c.moveTo(sd * rx * 0.75, -ry * 0.3);
      c.quadraticCurveTo(sd * rx * 1.15, ry * 0.5, sd * rx * 0.95, ry * 1.35);
      c.lineTo(sd * rx * 0.72, ry * 1.3);
      c.quadraticCurveTo(sd * rx * 0.85, ry * 0.5, sd * rx * 0.45, -ry * 0.2);
      c.closePath();
      g.ink(c);
    }
    // A close cap over the hair, its edge across the forehead.
    c.beginPath();
    c.moveTo(-rx * 1.02, -ry * 0.1);
    const k = peakCtl(-ry * 0.1, ct - ry * 0.02);
    c.bezierCurveTo(-rx * 1.08 + f, k, rx * 1.08 + f, k, rx * 1.02, -ry * 0.1);
    if (g.back) c.quadraticCurveTo(0, ry * 0.12, -rx * 1.02, -ry * 0.1);
    else {
      c.quadraticCurveTo(rx * 0.7 + f, -ry * 0.52, f, -ry * 0.56);
      c.quadraticCurveTo(-rx * 0.7 + f, -ry * 0.52, -rx * 1.02, -ry * 0.1);
    }
    c.closePath();
    g.ink(c);
    // Centre seam, and the ties wrapping round to the back.
    c.beginPath();
    c.moveTo(f * 1.1, ct + ry * 0.04);
    c.quadraticCurveTo(f * 1.2, (ct - ry * 0.56) / 2, f, -ry * 0.58);
    c.moveTo(-rx * 0.98, -ry * 0.28);
    c.quadraticCurveTo(-rx * 0.5 + f, -ry * 0.62, -rx * 0.1 + f, -ry * 0.62);
    c.moveTo(rx * 0.98, -ry * 0.28);
    c.quadraticCurveTo(rx * 0.5 + f, -ry * 0.62, rx * 0.1 + f, -ry * 0.62);
    g.line(c, g.thin);
  },
};

const headWrap: GoldPiece = {
  head(g, c) {
    const { hb, top, f } = hatAt(g);
    const rx = g.rx, ry = g.ry;
    const ct = top - ry * 0.42;
    const b = hb + ry * 0.08;
    c.beginPath();
    c.moveTo(-rx * 1.1, -ry * 0.08);
    c.bezierCurveTo(-rx * 1.3 + f, ct, rx * 1.3 + f, ct, rx * 1.1, -ry * 0.08);
    if (g.back) c.quadraticCurveTo(0, ry * 0.12, -rx * 1.1, -ry * 0.08);
    else {
      c.quadraticCurveTo(rx * 0.7, b, f, b - ry * 0.06);
      c.quadraticCurveTo(-rx * 0.7, b, -rx * 1.1, -ry * 0.08);
    }
    c.closePath();
    g.ink(c);
    // Folds wrapping round, and the twist on top.
    c.beginPath();
    c.moveTo(-rx * 1.05, -ry * 0.3);
    c.quadraticCurveTo(f, ct + ry * 0.55, rx * 0.9, ct + ry * 0.28);
    c.moveTo(rx * 1.05, -ry * 0.35);
    c.quadraticCurveTo(f, ct + ry * 0.85, -rx * 0.8, ct + ry * 0.35);
    g.line(c, g.thin * 1.2);
    if (!g.back) {
      c.beginPath();
      c.ellipse(f * 1.2 - rx * 0.25, ct + ry * 0.2, rx * 0.3, ry * 0.2, -0.5, 0, TAU);
      c.moveTo(f * 1.2 + rx * 0.55, ct + ry * 0.2);
      c.ellipse(f * 1.2 + rx * 0.25, ct + ry * 0.2, rx * 0.3, ry * 0.2, 0.5, 0, TAU);
      g.ink(c);
    }
  },
};

/** The forehead band's arc (x radius, y radius, centre y) for the look: round the puff's base on the sticker. */
function bandArc(g: G): { ax: number; ay: number; cy: number } {
  const puff = g.look?.hairStyle === 'puff' && !g.hatOn;
  return puff ? { ax: g.rx * 0.98, ay: g.ry * 0.86, cy: -g.ry * 0.1 } : { ax: g.rx * 0.9, ay: g.ry * 0.9, cy: g.classic ? 0 : -g.ry * 0.05 };
}

/** A band across the forehead (ear to ear, over the brow), half-height h (× ry) -> path; f = shift with the face. */
function foreheadBand(g: G, c: C, h: number, f: number): void {
  const rx = g.rx, ry = g.ry;
  const yc = -0.53 * ry, ys = -0.2 * ry;
  c.moveTo(-rx * 1.03, ys - h * ry);
  c.quadraticCurveTo(f, yc - h * ry * 2.3, rx * 1.03, ys - h * ry);
  c.lineTo(rx * 1.02, ys + h * ry);
  c.quadraticCurveTo(f, yc + h * ry * 0.4, -rx * 1.02, ys + h * ry);
  c.closePath();
}

const bandanaBand: GoldPiece = {
  head(g, c) {
    const rx = g.rx, ry = g.ry;
    const f = g.fo * 0.6;
    // Knot and tails at the back of the head (the side away from the face).
    const sd = g.back ? 0.1 : g.fo > 0 ? -1 : 1;
    const kx = sd * rx * 0.98, ky = -0.2 * ry;
    c.beginPath();
    c.moveTo(kx, ky);
    c.lineTo(kx + sd * rx * 0.45, ky + ry * 0.62);
    c.lineTo(kx + sd * rx * 0.12, ky + ry * 0.66);
    c.closePath();
    c.moveTo(kx, ky);
    c.lineTo(kx + sd * rx * 0.62, ky + ry * 0.3);
    c.lineTo(kx + sd * rx * 0.45, ky + ry * 0.5);
    c.closePath();
    g.ink(c);
    c.beginPath();
    foreheadBand(g, c, 0.15, f);
    g.ink(c);
    // Paisley-ish dots.
    c.beginPath();
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const x = -rx * 1.0 + t * rx * 2.0;
      const y = -0.2 * ry + (-0.53 * ry * 1.0 - -0.2 * ry) * (1 - (2 * t - 1) * (2 * t - 1)) * 1.05 - ry * 0.02;
      circle(c, x + f * (1 - Math.abs(2 * t - 1)), y, ry * 0.05);
    }
    g.fill(c, GOLD_DARK);
    c.beginPath();
    circle(c, kx, ky, ry * 0.14);
    g.ink(c);
  },
};

const sequinBand: GoldPiece = {
  head(g, c) {
    const rx = g.rx, ry = g.ry;
    const f = g.fo * 0.6;
    c.beginPath();
    foreheadBand(g, c, 0.1, f);
    g.ink(c);
    c.beginPath();
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const x = -rx * 0.95 + t * rx * 1.9;
      const y = -0.2 * ry + (-0.53 * ry - -0.2 * ry) * (1 - (2 * t - 1) * (2 * t - 1)) * 1.05 - ry * 0.02;
      circle(c, x + f * (1 - Math.abs(2 * t - 1)), y, ry * (i % 2 ? 0.05 : 0.07));
    }
    g.fill(c, GOLD_LIGHT);
    // A feather plume tucked in at one side.
    if (!g.back) {
      const sd = g.fo > 0 ? -1 : 1;
      const x = sd * rx * 0.82, y = -0.36 * ry;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + sd * rx * 0.55, y - ry * 0.2, x + sd * rx * 1.05, y - ry * 0.75);
      c.quadraticCurveTo(x + sd * rx * 0.3, y - ry * 0.55, x, y);
      c.closePath();
      g.ink(c);
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + sd * rx * 0.5, y - ry * 0.35, x + sd * rx * 1.05, y - ry * 0.75);
      g.line(c, g.thin);
      c.beginPath();
      circle(c, x, y, ry * 0.12);
      g.ink(c, GOLD_LIGHT);
    }
  },
};

const hairBow: GoldPiece = {
  head(g, c) {
    const rx = g.rx, ry = g.ry;
    const sd = g.back ? -1 : 1;
    const top = Math.max(g.fit.hairTop, -1.3);
    const x = sd * rx * 0.48 + g.fo * 0.2, y = top * ry * 0.82;
    const w = ry * 0.55 * (g.classic ? 1.15 : 1.05);
    c.save();
    c.translate(x, y);
    c.rotate(sd * 0.35);
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-w * 0.5, -w * 0.75, -w * 1.15, -w * 0.45, -w * 1.05, 0);
    c.bezierCurveTo(-w * 1.15, w * 0.45, -w * 0.5, w * 0.75, 0, 0);
    c.moveTo(0, 0);
    c.bezierCurveTo(w * 0.5, -w * 0.75, w * 1.15, -w * 0.45, w * 1.05, 0);
    c.bezierCurveTo(w * 1.15, w * 0.45, w * 0.5, w * 0.75, 0, 0);
    g.ink(c);
    c.beginPath();
    c.moveTo(-w * 0.35, -w * 0.12);
    c.quadraticCurveTo(-w * 0.7, 0, -w * 0.35, w * 0.12);
    c.moveTo(w * 0.35, -w * 0.12);
    c.quadraticCurveTo(w * 0.7, 0, w * 0.35, w * 0.12);
    g.line(c, g.thin);
    c.beginPath();
    c.ellipse(0, 0, w * 0.24, w * 0.3, 0, 0, TAU);
    g.ink(c, GOLD_DARK);
    c.restore();
  },
};

/**
 * Earrings: 'hoop' rings (size × the head's y radius) or 'disc'. They hang
 * from the lobe in a plane along the side of the head: from the front a
 * narrow loop (nearly edge-on), opening to a full ring as the head turns to
 * profile; they hang straight down (not rolled with the head) and swing a
 * little with its motion.
 */
function earrings(kind: 'hoop' | 'disc', size: number): GoldPiece {
  return {
    head(g, c) {
      const ry = g.ry;
      const k = g.classic ? 1.25 : 1;
      const r = ry * size * k;
      // How much of the ring's face shows: 0 = edge-on (face to the viewer), 1 = full (profile / from behind it is edge-on again).
      const open = 0.2 + 0.8 * g.sideness;
      const w = Math.max(1.5, ry * (kind === 'hoop' ? (g.style === 'sticker' ? 0.1 : 0.075) : 0.04) * k);
      for (const sd of [-1, 1]) {
        if (g.earHidden(sd)) continue;
        const x = g.earAt(sd), y0 = g.earY + ry * (g.classic ? 0.05 : 0.2);
        c.save();
        c.translate(x, y0);
        // Undo the head's roll (gravity), then the swing.
        c.rotate(-g.roll + g.swing);
        c.beginPath();
        if (kind === 'hoop') {
          c.ellipse(0, r, r * open, r, 0, 0, Math.PI * 2);
          g.cord(c, w);
          c.beginPath();
          c.ellipse(0, r, r * open, r, 0, Math.PI * 0.6, Math.PI * 0.95);
          g.line(c, Math.max(1, w * 0.35), GOLD_LIGHT);
        } else {
          const dy = ry * (g.classic ? 0.1 : 0.1);
          c.moveTo(0, 0);
          c.lineTo(0, dy);
          g.cord(c, w);
          c.beginPath();
          c.ellipse(0, dy + r, r * open, r, 0, 0, Math.PI * 2);
          g.ink(c);
          c.beginPath();
          c.ellipse(0, dy + r, r * 0.55 * open, r * 0.55, 0, 0, Math.PI * 2);
          g.line(c, g.thin, GOLD_DARK);
        }
        c.restore();
      }
    },
  };
}

const flowerEar: GoldPiece = {
  head(g, c) {
    const ry = g.ry;
    // Behind the ear that shows (the screen-right one when facing front).
    let sd = 1;
    if (g.earHidden(1)) sd = -1;
    const x = g.earAt(sd) + sd * g.rx * 0.05, y = g.earY - ry * 0.4;
    const r = ry * 0.32 * (g.classic ? 1.15 : 1);
    // It faces out from the side of the head: foreshortened from the front.
    c.save();
    c.translate(x, y);
    c.scale(0.5 + 0.5 * g.sideness, 1);
    c.translate(-x, -y);
    c.beginPath();
    c.ellipse(x + sd * r * 0.9, y + r * 0.55, r * 0.55, r * 0.25, sd * 0.6, 0, TAU);
    g.ink(c, GOLD_DARK);
    c.beginPath();
    flower(c, x, y, r, 0.3);
    g.ink(c);
    c.beginPath();
    circle(c, x, y, r * 0.3);
    g.fill(c, GOLD_DEEP);
    c.restore();
  },
};

const flowerCrown: GoldPiece = {
  head(g, c) {
    const { ax, ay, cy } = bandArc(g);
    const f = g.fo * 0.25;
    const r = g.ry * 0.2 * (g.classic ? 1.2 : 1);
    c.beginPath();
    c.ellipse(f, cy, ax * 1.02, ay * 1.02, 0, Math.PI * 1.02, Math.PI * 1.98);
    g.cord(c, Math.max(1.5, r * 0.3), GOLD_DARK);
    // Leaves then flowers along the arc.
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI * (1.12 + (0.76 * (i + 0.5)) / 6);
      const x = f + Math.cos(a) * ax * 1.02, y = cy + Math.sin(a) * ay * 1.02;
      c.moveTo(x + r * 0.8, y);
      c.ellipse(x, y, r * 0.8, r * 0.35, a + Math.PI / 2, 0, TAU);
    }
    g.ink(c, GOLD_DARK);
    c.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI * (1.08 + (0.84 * i) / 6);
      flower(c, f + Math.cos(a) * ax * 1.02, cy + Math.sin(a) * ay * 1.02, r * (i % 2 ? 0.85 : 1.05), i);
    }
    g.ink(c);
    c.beginPath();
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI * (1.08 + (0.84 * i) / 6);
      circle(c, f + Math.cos(a) * ax * 1.02, cy + Math.sin(a) * ay * 1.02, r * 0.28);
    }
    g.fill(c, GOLD_LIGHT);
  },
};

const tiara: GoldPiece = {
  head(g, c) {
    const { ax, ay, cy } = bandArc(g);
    const f = g.fo * 0.3;
    const ry = g.ry;
    c.beginPath();
    c.ellipse(f, cy, ax, ay, 0, Math.PI * 1.15, Math.PI * 1.85);
    g.cord(c, ry * 0.1);
    if (g.back) return;
    // Points rising from the band, the middle one tallest, with a gem.
    c.beginPath();
    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = Math.PI * (1.3 + (0.4 * i) / (n - 1)) + (f / ax) * 0.4;
      const x = f + Math.cos(a) * ax, y = cy + Math.sin(a) * ay;
      const mid = 1 - Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
      const h = ry * (0.12 + 0.26 * mid);
      const nx = Math.cos(a), ny = Math.sin(a);
      c.moveTo(x - ny * ry * 0.09, y + nx * ry * 0.09);
      c.lineTo(x + nx * h, y + ny * h);
      c.lineTo(x + ny * ry * 0.09, y - nx * ry * 0.09);
      c.closePath();
    }
    g.ink(c);
    c.beginPath();
    const a = Math.PI * 1.5 + (f / ax) * 0.4;
    c.moveTo(f + Math.cos(a) * ax + ry * 0.12, cy + Math.sin(a) * ay - ry * 0.16);
    c.ellipse(f + Math.cos(a) * ax, cy + Math.sin(a) * ay - ry * 0.16, ry * 0.12, ry * 0.14, 0, 0, TAU);
    g.ink(c, GOLD_LIGHT);
  },
};

const afroPick: GoldPiece = {
  head(g, c) {
    const rx = g.rx, ry = g.ry;
    const top = Math.max(g.fit.hairTop, -1.3) * ry;
    const sd = g.back ? -1 : 1;
    c.save();
    c.translate(sd * rx * 0.45 + g.fo * 0.2, top * 0.72);
    c.rotate(sd * 0.32);
    const w = rx * 0.4, k = g.classic ? 1.3 : 1.2;
    // Tines (into the hair), the bar, the handle and its fist.
    c.beginPath();
    for (let i = 0; i < 4; i++) {
      const x = (-w + (i + 0.5) * (w * 2) / 4) * k;
      c.moveTo(x, 0);
      c.lineTo(x, ry * 0.22 * k);
    }
    g.cord(c, Math.max(1, rx * 0.07 * k));
    c.beginPath();
    rrect(c, -w * k, -ry * 0.08 * k, w * 2 * k, ry * 0.12 * k, ry * 0.04);
    c.moveTo(-w * 0.32 * k, -ry * 0.06 * k);
    c.lineTo(-w * 0.32 * k, -ry * 0.6 * k);
    c.lineTo(w * 0.32 * k, -ry * 0.6 * k);
    c.lineTo(w * 0.32 * k, -ry * 0.06 * k);
    c.closePath();
    g.ink(c);
    c.beginPath();
    rrect(c, -w * 0.62 * k, -ry * 0.98 * k, w * 1.24 * k, ry * 0.44 * k, ry * 0.12 * k);
    g.ink(c);
    c.beginPath();
    for (let i = 1; i < 4; i++) {
      const x = (-w * 0.62 + (i * w * 1.24) / 4) * k;
      c.moveTo(x, -ry * 0.98 * k);
      c.lineTo(x, -ry * 0.78 * k);
    }
    g.line(c, g.thin);
    c.restore();
  },
};

const headphones: GoldPiece = {
  head(g, c) {
    const rx = g.rx, ry = g.ry;
    const top = Math.max(g.fit.hairTop, -2.05) * ry;
    const f = g.fo * 0.2;
    // Band over the head, ear to ear.
    c.beginPath();
    c.ellipse(f, g.earY - ry * 0.1, rx * 1.12, g.earY - ry * 0.1 - top + ry * 0.1, 0, Math.PI, TAU);
    g.cord(c, ry * 0.14);
    c.beginPath();
    c.ellipse(f, g.earY - ry * 0.1, rx * 1.12, g.earY - ry * 0.1 - top + ry * 0.1, 0, Math.PI * 1.15, Math.PI * 1.85);
    g.line(c, Math.max(1, ry * 0.04), GOLD_LIGHT);
    // Ear cups.
    c.beginPath();
    for (const sd of [-1, 1]) {
      if (g.earHidden(sd)) continue;
      const x = g.earAt(sd) + sd * rx * 0.08;
      // The cups face sideways: narrow from the front, round in profile.
      const cw = rx * 0.22 * (0.45 + 0.55 * g.sideness);
      rrect(c, x - cw, g.earY - ry * 0.32, cw * 2, ry * 0.62, Math.min(cw, rx * 0.18));
    }
    g.ink(c);
    c.beginPath();
    for (const sd of [-1, 1]) {
      if (g.earHidden(sd)) continue;
      const x = g.earAt(sd) + sd * rx * 0.08;
      c.moveTo(x + rx * 0.1 * (0.3 + 0.7 * g.sideness), g.earY - ry * 0.01);
      c.ellipse(x, g.earY - ry * 0.01, rx * 0.1 * (0.3 + 0.7 * g.sideness), ry * 0.18, 0, 0, TAU);
    }
    g.fill(c, GOLD_DEEP);
  },
};

// ---------------------------------------------------------------------------
// Neck pieces (torso hook, front only)

/** A necklace's curve on the chest: from the sides of the neck down to `drop` (units below the shoulder line) and back. */
function neckU(g: G, c: C, drop: number, spread = 1): void {
  const a = (g.fit.neck + 0.014) * spread, y0 = 0.03;
  g.tM(c, -a, y0);
  g.tQ(c, -a * 0.95, -drop, 0, -drop);
  g.tQ(c, a * 0.95, -drop, a, y0);
}

/**
 * A pendant hangs straight down (gravity) but its face turns with the chest:
 * squeeze the context sideways about the necklace's low point as the chest
 * turns side-on (call after neckLow; save the context first).
 */
function hang(g: G, c: C): void {
  const x = g.qx, y = g.qy;
  const k = 0.25 + 0.75 * Math.min(1, Math.abs(g.cf));
  c.translate(x, y);
  c.scale(k, 1);
  c.translate(-x, -y);
  g.qx = x;
  g.qy = y;
}

/** The point at the bottom of a necklace (-> g.qx, qy). */
function neckLow(g: G, drop: number): void {
  g.tp(0, -drop + 0.012, 0.004);
}

function front(g: G): boolean {
  return !g.backSide;
}

function chain(g: G, c: C, drop: number, w: number, links: boolean, spread = 1): void {
  c.beginPath();
  neckU(g, c, drop, spread);
  g.cord(c, w);
  if (links) {
    c.setLineDash([w * 0.9, w * 0.7]);
    g.line(c, w * 0.45, GOLD_DARK);
    c.setLineDash([]);
  }
}

const pendantChain: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const ju = g.ju;
    chain(g, c, 0.1, 0.01 * ju, true);
    neckLow(g, 0.1);
    c.save();
    hang(g, c);
    const x = g.qx, y = g.qy + 0.03 * ju, s = 0.034 * ju;
    c.beginPath();
    rrect(c, x - s, y - s, s * 2, s * 2.2, s * 0.5);
    g.ink(c);
    c.beginPath();
    star(c, x, y + s * 0.1, s * 0.62, s * 0.26, 5);
    g.fill(c, GOLD_DEEP);
    c.beginPath();
    c.moveTo(x - s * 0.7, y - s * 0.55);
    c.lineTo(x - s * 0.3, y - s * 0.8);
    g.line(c, g.thin, GOLD_LIGHT);
    c.restore();
  },
};

const boltNecklace: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const ju = g.ju;
    chain(g, c, 0.085, 0.006 * ju, false);
    neckLow(g, 0.085);
    c.save();
    hang(g, c);
    c.beginPath();
    lightning(c, g.qx, g.qy + 0.036 * ju, 0.075 * ju);
    g.ink(c);
    c.restore();
  },
};

const layeredNecklaces: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const ju = g.ju;
    c.beginPath();
    neckU(g, c, 0.04, 0.92);
    neckU(g, c, 0.07, 1.0);
    neckU(g, c, 0.1, 1.08);
    g.cord(c, 0.005 * ju);
    c.beginPath();
    neckLow(g, 0.07);
    c.save();
    hang(g, c);
    circle(c, g.qx, g.qy + 0.01 * ju, 0.012 * ju);
    neckLow(g, 0.1);
    c.moveTo(g.qx, g.qy - 0.006 * ju);
    c.lineTo(g.qx - 0.012 * ju, g.qy + 0.012 * ju);
    c.lineTo(g.qx, g.qy + 0.03 * ju);
    c.lineTo(g.qx + 0.012 * ju, g.qy + 0.012 * ju);
    c.closePath();
    g.ink(c);
    c.restore();
  },
};

/** Beads along a necklace curve: n beads of radius r (units), every other one `alt`. */
function beads(g: G, c: C, drop: number, n: number, r: number, fill: string, alt: string | null, spread = 1): void {
  const a = (g.fit.neck + 0.014) * spread, y0 = 0.03;
  const ju = g.ju;
  for (let pass = 0; pass < (alt ? 2 : 1); pass++) {
    c.beginPath();
    for (let i = 0; i < n; i++) {
      if (alt && i % 2 !== pass) continue;
      const t = i / (n - 1);
      // Along the curve: x from -a to a, y down to -drop (a parabola, as neckU's).
      const x = -a + t * 2 * a;
      const k = 1 - (2 * t - 1) * (2 * t - 1);
      g.tp(x * (1 - 0.05 * k), y0 + (-drop - y0) * k, 0.003);
      circle(c, g.qx, g.qy, r * ju);
    }
    g.ink(c, pass ? alt! : fill);
  }
}

const beadNecklace: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    beads(g, c, 0.085, 11, 0.0105, GOLD, GOLD_DARK, 1.05);
  },
};

const pearls: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    beads(g, c, 0.06, 13, 0.0078, '#ffe7a3', null);
    c.beginPath();
    const a = g.fit.neck + 0.014;
    for (let i = 0; i < 13; i += 2) {
      const t = i / 12;
      const k = 1 - (2 * t - 1) * (2 * t - 1);
      g.tp(-a + t * 2 * a, 0.03 + (-0.06 - 0.03) * k, 0.003);
      circle(c, g.qx - 0.003 * g.ju, g.qy - 0.003 * g.ju, 0.0025 * g.ju);
    }
    g.fill(c, '#ffffff');
  },
};

const glowNecklace: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const ju = g.ju;
    c.beginPath();
    neckU(g, c, 0.075, 1.05);
    const a = c.globalAlpha;
    c.globalAlpha = a * 0.35;
    g.line(c, 0.03 * ju, GOLD_LIGHT);
    c.globalAlpha = a;
    g.cord(c, 0.011 * ju);
    g.line(c, 0.004 * ju, GOLD_LIGHT);
  },
};

const pendant: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const ju = g.ju;
    chain(g, c, 0.075, 0.005 * ju, false);
    neckLow(g, 0.075);
    c.save();
    hang(g, c);
    const x = g.qx, y = g.qy + 0.02 * ju, s = 0.018 * ju;
    c.beginPath();
    c.moveTo(x, y - s);
    c.bezierCurveTo(x + s * 1.1, y - s * 0.1, x + s * 0.8, y + s * 1.1, x, y + s * 1.2);
    c.bezierCurveTo(x - s * 0.8, y + s * 1.1, x - s * 1.1, y - s * 0.1, x, y - s);
    c.closePath();
    g.ink(c);
    c.beginPath();
    circle(c, x, y + s * 0.35, s * 0.4);
    g.fill(c, GOLD_DEEP);
    c.restore();
  },
};

/** Collar wings (wide = the 70s wide collar; else a small open shirt collar). */
function collar(g: G, c: C, wide: boolean): void {
  const n = g.fit.neck;
  c.beginPath();
  for (const sd of [-1, 1]) {
    g.tM(c, sd * (n - 0.002), 0.04);
    if (wide) {
      g.tL(c, sd * (n + 0.085), 0.012);
      g.tL(c, sd * (n + 0.07), -0.1);
      g.tQ(c, sd * 0.03, -0.06, sd * 0.006, -0.045);
    } else {
      g.tL(c, sd * (n + 0.045), 0.02);
      g.tL(c, sd * (n + 0.03), -0.045);
      g.tL(c, sd * 0.012, -0.07);
    }
    c.closePath();
  }
  g.ink(c);
  c.beginPath();
  for (const sd of [-1, 1]) {
    g.tM(c, sd * (n + (wide ? 0.012 : 0.006)), 0.025);
    g.tL(c, sd * (n + (wide ? 0.05 : 0.025)), wide ? -0.06 : -0.035);
  }
  g.line(c, g.thin);
}

const wideCollar: GoldPiece = {
  torso(g, c) {
    if (!front(g)) {
      collarBack(g, c, true);
      return;
    }
    collar(g, c, true);
  },
};

/** A collar seen from behind: a band round the back of the neck. */
function collarBack(g: G, c: C, wide: boolean): void {
  const n = g.fit.neck;
  c.beginPath();
  g.tM(c, -(n + (wide ? 0.07 : 0.04)), 0.015);
  g.tQ(c, 0, 0.065, n + (wide ? 0.07 : 0.04), 0.015);
  g.tQ(c, 0, -0.01, -(n + (wide ? 0.07 : 0.04)), 0.015);
  c.closePath();
  g.ink(c);
}

const discoCollar: GoldPiece = {
  torso(g, c) {
    if (!front(g)) {
      collarBack(g, c, true);
      return;
    }
    collar(g, c, true);
    const ju = g.ju;
    chain(g, c, 0.12, 0.006 * ju, false, 0.8);
    neckLow(g, 0.12);
    c.save();
    hang(g, c);
    const x = g.qx, y = g.qy + 0.03 * ju, r = 0.032 * ju;
    c.beginPath();
    circle(c, x, y, r);
    g.ink(c);
    c.beginPath();
    star(c, x, y, r * 0.75, r * 0.32, 8, 0);
    g.fill(c, GOLD_DARK);
    c.beginPath();
    circle(c, x, y, r * 0.25);
    g.fill(c, GOLD_LIGHT);
    c.restore();
  },
};

const collarChain: GoldPiece = {
  torso(g, c) {
    if (!front(g)) {
      collarBack(g, c, false);
      return;
    }
    collar(g, c, false);
    const ju = g.ju;
    chain(g, c, 0.08, 0.006 * ju, true, 0.75);
    neckLow(g, 0.08);
    c.save();
    hang(g, c);
    c.beginPath();
    circle(c, g.qx, g.qy + 0.014 * ju, 0.014 * ju);
    g.ink(c);
    c.restore();
  },
};

/** A band round the neck itself at height y (chest frame), half-height h: -> path. */
function neckBand(g: G, c: C, y: number, h: number): void {
  const n = (g.look ? g.look.neckR : g.fit.neck * 0.95) + 0.003;
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const x = -n + (i / steps) * 2 * n;
    g.tp(x, y + h, 0);
    if (i === 0) c.moveTo(g.qx, g.qy);
    else c.lineTo(g.qx, g.qy);
  }
  for (let i = steps; i >= 0; i--) {
    const x = -n + (i / steps) * 2 * n;
    g.tp(x, y - h, 0);
    c.lineTo(g.qx, g.qy);
  }
  c.closePath();
}

const choker: GoldPiece = {
  torso(g, c) {
    c.beginPath();
    const y = g.classic ? 0.03 : 0.052;
    neckBand(g, c, y, 0.009 * g.fit.jw);
    g.ink(c);
    if (!front(g)) return;
    g.tp(0, y - 0.01, 0.006);
    const r = 0.013 * g.ju;
    c.beginPath();
    c.moveTo(g.qx, g.qy - r * 0.2);
    c.lineTo(g.qx - r, g.qy + r);
    c.lineTo(g.qx, g.qy + r * 2.2);
    c.lineTo(g.qx + r, g.qy + r);
    c.closePath();
    g.ink(c, GOLD_LIGHT);
  },
};

const neckBandana: GoldPiece = {
  torso(g, c) {
    const n = g.fit.neck;
    if (!front(g)) {
      c.beginPath();
      neckBand(g, c, 0.04, 0.013);
      g.ink(c);
      return;
    }
    // A folded triangle hanging on the chest, knot at the side of the neck.
    c.beginPath();
    g.tM(c, -(n + 0.026), 0.038);
    g.tQ(c, 0, 0.012, n + 0.026, 0.038);
    g.tL(c, 0.006, -0.11);
    g.tQ(c, -0.004, -0.115, -0.012, -0.105);
    c.closePath();
    g.ink(c);
    c.beginPath();
    g.tM(c, -(n + 0.014), 0.02);
    g.tQ(c, -0.01, -0.02, 0.004, -0.085);
    g.tM(c, n + 0.014, 0.02);
    g.tQ(c, 0.012, -0.02, 0.004, -0.085);
    g.line(c, g.thin);
    c.beginPath();
    for (const [x, y] of [[-0.02, -0.005], [0.022, -0.005], [0, -0.045], [-0.008, 0.015], [0.01, 0.018]] as const) {
      g.tp(x, y, 0.003);
      circle(c, g.qx, g.qy, 0.005 * g.u);
    }
    g.fill(c, GOLD_DARK);
    // Knot.
    g.tp(-(n + 0.018), 0.036, 0.004);
    c.beginPath();
    circle(c, g.qx, g.qy, 0.012 * g.u);
    g.ink(c);
  },
};

const scarf: GoldPiece = {
  torso(g, c) {
    const n = g.fit.neck;
    const ju = g.u;
    c.beginPath();
    neckBand(g, c, 0.03, 0.02);
    g.ink(c);
    if (!front(g)) return;
    // Two ends hanging down the chest on one side, fringed.
    c.beginPath();
    g.tM(c, n * 0.2, 0.02);
    g.tQ(c, n + 0.01, -0.06, n + 0.008, -0.17);
    g.tL(c, n + 0.042, -0.165);
    g.tQ(c, n + 0.038, -0.06, n * 0.2 + 0.035, 0.02);
    c.closePath();
    g.tM(c, n * 0.5, 0.015);
    g.tQ(c, n + 0.045, -0.04, n + 0.055, -0.135);
    g.tL(c, n + 0.085, -0.125);
    g.tQ(c, n + 0.07, -0.03, n * 0.5 + 0.035, 0.015);
    c.closePath();
    g.ink(c);
    c.beginPath();
    for (let i = 0; i <= 3; i++) {
      g.tp(n + 0.01 + i * 0.01, -0.17 + i * 0.0015, 0.004);
      c.moveTo(g.qx, g.qy);
      c.lineTo(g.qx, g.qy + 0.016 * ju);
      g.tp(n + 0.057 + i * 0.009, -0.134 + i * 0.003, 0.006);
      c.moveTo(g.qx, g.qy);
      c.lineTo(g.qx, g.qy + 0.016 * ju);
    }
    g.line(c, Math.max(1, g.thin), GOLD_DARK);
    c.beginPath();
    g.tM(c, -n * 0.6, 0.04);
    g.tQ(c, 0, 0.0, n * 0.6, 0.04);
    g.line(c, g.thin);
  },
};

const boloTie: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    const n = g.fit.neck, ju = g.ju;
    c.beginPath();
    g.tM(c, -n * 0.9, 0.035);
    g.tQ(c, -0.006, 0.0, -0.002, -0.04);
    g.tL(c, -0.008, -0.13);
    g.tM(c, n * 0.9, 0.035);
    g.tQ(c, 0.006, 0.0, 0.002, -0.04);
    g.tL(c, 0.008, -0.13);
    g.cord(c, 0.004 * ju, GOLD_DARK);
    // Slide and the cord tips.
    g.tp(0, -0.035, 0.006);
    c.beginPath();
    c.ellipse(g.qx, g.qy, 0.02 * ju, 0.026 * ju, 0, 0, TAU);
    g.ink(c);
    c.beginPath();
    c.ellipse(g.qx, g.qy, 0.011 * ju, 0.015 * ju, 0, 0, TAU);
    g.fill(c, GOLD_DEEP);
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tp(sd * 0.008, -0.135, 0.004);
      rrect(c, g.qx - 0.005 * ju, g.qy - 0.004 * ju, 0.01 * ju, 0.02 * ju, 0.004 * ju);
    }
    g.ink(c);
  },
};

const bowTie: GoldPiece = {
  torso(g, c) {
    if (!front(g)) {
      c.beginPath();
      neckBand(g, c, 0.035, 0.008);
      g.ink(c, GOLD_DARK);
      return;
    }
    c.save();
    g.onSurface(c, 0, 0.022, 0.012);
    const x = 0, y = 0, w = 0.042 * g.ju, h = 0.026 * g.ju;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x - w, y - h);
    c.quadraticCurveTo(x - w * 1.15, y, x - w, y + h);
    c.closePath();
    c.moveTo(x, y);
    c.lineTo(x + w, y - h);
    c.quadraticCurveTo(x + w * 1.15, y, x + w, y + h);
    c.closePath();
    g.ink(c);
    c.beginPath();
    c.moveTo(x - w * 0.45, y - h * 0.3);
    c.lineTo(x - w * 0.75, y);
    c.moveTo(x + w * 0.45, y - h * 0.3);
    c.lineTo(x + w * 0.75, y);
    g.line(c, g.thin);
    c.beginPath();
    rrect(c, x - w * 0.24, y - h * 0.5, w * 0.48, h, h * 0.3);
    g.ink(c, GOLD_DARK);
    c.restore();
  },
};

const starBadge: GoldPiece = {
  torso(g, c) {
    if (!front(g)) return;
    c.save();
    g.onSurface(c, -0.065, -0.075, 0.004);
    const x = 0, y = 0, r = 0.032 * g.ju;
    c.beginPath();
    star(c, x, y, r, r * 0.5, 6);
    g.ink(c);
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      circle(c, x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.17);
    }
    g.ink(c);
    c.beginPath();
    circle(c, x, y, r * 0.3);
    g.line(c, g.thin);
    c.restore();
  },
};

// ---------------------------------------------------------------------------
// Torso: jackets, vests and the rest

/** The front panels of an open jacket / vest down to `hem` (y): [x outer at shoulder, at hem, inner edge]. */
function frontPanels(g: G, c: C, hem: number, sleeveless: boolean, vNeck = 0.13): void {
  const f = g.fit, n = f.neck;
  for (const sd of [-1, 1]) {
    g.tM(c, sd * (n + 0.006), 0.036);
    if (sleeveless) {
      g.tL(c, sd * (f.sw * 0.72), 0.016);
      g.tQ(c, sd * (f.cw * 0.7), -0.06, sd * (f.cw + 0.004), -0.1);
    } else {
      g.tL(c, sd * (f.sw + 0.012), 0.012);
      g.tL(c, sd * (f.cw + 0.008), -0.08);
    }
    g.tL(c, sd * (f.ww + 0.008), -0.185);
    g.tL(c, sd * (halfAt(g, hem) + 0.01), hem);
    g.tL(c, sd * 0.028, hem);
    g.tL(c, sd * 0.024, -vNeck);
    c.closePath();
  }
}

function halfAt(g: G, y: number): number {
  const f = g.fit;
  if (y >= -0.185) return f.ww;
  if (y >= -0.25) return f.ww + (f.hw - f.ww) * ((-y - 0.185) / 0.065);
  return f.hw;
}

/** The whole back of a jacket / vest down to `hem`. */
function backPanel(g: G, c: C, hem: number, sleeveless: boolean): void {
  const f = g.fit;
  const w = sleeveless ? f.sw * 0.72 : f.sw + 0.012;
  g.tM(c, -w, 0.016);
  g.tQ(c, 0, 0.05, w, 0.016);
  if (sleeveless) g.tQ(c, f.cw * 0.7, -0.06, f.cw + 0.004, -0.1);
  else g.tL(c, f.cw + 0.008, -0.08);
  g.tL(c, f.ww + 0.008, -0.185);
  g.tL(c, halfAt(g, hem) + 0.01, hem);
  g.tL(c, -(halfAt(g, hem) + 0.01), hem);
  g.tL(c, -(f.ww + 0.008), -0.185);
  if (sleeveless) g.tQ(c, -f.cw * 0.7, -0.06, -w, 0.016);
  else g.tL(c, -(f.cw + 0.008), -0.08);
  c.closePath();
}

/** Lapels on an open jacket. */
function lapels(g: G, c: C, wide: number): void {
  const n = g.fit.neck;
  c.beginPath();
  for (const sd of [-1, 1]) {
    g.tM(c, sd * (n + 0.004), 0.032);
    g.tL(c, sd * (n + 0.03 * wide), -0.02);
    g.tL(c, sd * (n + 0.02 * wide), -0.03);
    g.tL(c, sd * 0.026, -0.125);
  }
  g.line(c, Math.max(1, g.thin * 1.2));
}

/** A sleeve over the upper arm (shoulder to just above the elbow). */
function sleeve(g: G, c: C, side: number, len = 0.9): void {
  const sh = side === 1 ? J.SH_R : J.SH_L, el = side === 1 ? J.EL_R : J.EL_L;
  const r = g.fit.upper + 0.009;
  const p = g.p;
  const l = Math.hypot(p[el * 3] - p[sh * 3], p[el * 3 + 1] - p[sh * 3 + 1], p[el * 3 + 2] - p[sh * 3 + 2]);
  c.beginPath();
  g.bandPath(c, sh, el, -0.012, l * len, r);
  // The shoulder: round, over the look's shoulder cap / tee sleeve.
  g.along(sh, el, 0);
  circle(c, g.qx, g.qy, (r + (g.classic ? 0.01 : 0.006)) * g.qs);
  g.ink(c);
  c.beginPath();
  acrossLimb(g, c, sh, el, l * len - 0.012, r);
  g.line(c, g.thin);
}

const sparkleJacket: GoldPiece = {
  torso(g, c) {
    c.beginPath();
    if (g.backSide) backPanel(g, c, -0.27, false);
    else frontPanels(g, c, -0.27, false);
    g.ink(c);
    if (!g.backSide) lapels(g, c, 1.2);
    c.beginPath();
    const f = g.fit;
    const spots: readonly (readonly [number, number])[] = [[0.62, -0.05], [0.8, -0.15], [0.55, -0.22], [0.35, -0.1], [0.9, -0.04]];
    for (const [k, y] of spots) {
      for (const sd of [-1, 1]) {
        g.tp(sd * (0.03 + k * (halfWidth2(f, y) - 0.03)), y, 0.004);
        sparkle(c, g.qx, g.qy, 0.012 * g.u * (0.7 + 0.3 * ((k * 7) % 1)));
      }
    }
    g.fill(c, GOLD_LIGHT);
  },
  arm(g, c, side) {
    sleeve(g, c, side);
    const sh = side === 1 ? J.SH_R : J.SH_L, el = side === 1 ? J.EL_R : J.EL_L;
    c.beginPath();
    for (const d of [0.04, 0.09]) {
      g.along(sh, el, d);
      sparkle(c, g.qx, g.qy, 0.011 * g.u);
    }
    g.fill(c, GOLD_LIGHT);
  },
};

function halfWidth2(f: { sw: number; cw: number; ww: number; hw: number }, y: number): number {
  if (y >= -0.075) return f.sw + (f.cw - f.sw) * (-y / 0.075);
  if (y >= -0.185) return f.cw + (f.ww - f.cw) * ((-y - 0.075) / 0.11);
  return f.ww;
}

const leatherJacket: GoldPiece = {
  torso(g, c) {
    const f = g.fit, n = f.neck;
    c.beginPath();
    backPanelOrFront(g, c, -0.25);
    g.ink(c);
    if (g.backSide) {
      c.beginPath();
      g.tM(c, -(f.ww + 0.006), -0.215);
      g.tL(c, f.ww + 0.006, -0.215);
      g.line(c, g.thin);
      return;
    }
    // Wide lapels, the diagonal zip, the belt at the hem.
    c.beginPath();
    g.tM(c, -(n + 0.004), 0.035);
    g.tL(c, -(n + 0.06), -0.01);
    g.tL(c, -0.02, -0.09);
    g.tL(c, -0.004, 0.0);
    c.closePath();
    g.tM(c, n + 0.004, 0.035);
    g.tL(c, n + 0.05, -0.005);
    g.tL(c, 0.03, -0.07);
    g.tL(c, 0.012, 0.005);
    c.closePath();
    g.ink(c, GOLD_DARK);
    c.beginPath();
    g.tM(c, -0.02, -0.09);
    g.tQ(c, 0.03, -0.17, 0.05, -0.25);
    g.tM(c, -(f.ww + 0.006), -0.215);
    g.tL(c, f.ww + 0.006, -0.215);
    g.line(c, Math.max(1, g.thin * 1.3), GOLD_DEEP);
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tp(sd * (f.sw * 0.8), 0.006, 0.003);
      circle(c, g.qx, g.qy, 0.008 * g.u);
    }
    g.fill(c, GOLD_LIGHT);
  },
  arm(g, c, side) {
    sleeve(g, c, side);
  },
};

/** A closed jacket body (front) or its back. */
function backPanelOrFront(g: G, c: C, hem: number): void {
  if (g.backSide) {
    backPanel(g, c, hem, false);
    return;
  }
  const f = g.fit, n = f.neck;
  g.tM(c, -(n + 0.006), 0.036);
  g.tL(c, -(f.sw + 0.012), 0.012);
  g.tL(c, -(f.cw + 0.008), -0.08);
  g.tL(c, -(f.ww + 0.008), -0.185);
  g.tL(c, -(halfAt(g, hem) + 0.01), hem);
  g.tL(c, halfAt(g, hem) + 0.01, hem);
  g.tL(c, f.ww + 0.008, -0.185);
  g.tL(c, f.cw + 0.008, -0.08);
  g.tL(c, f.sw + 0.012, 0.012);
  g.tL(c, n + 0.006, 0.036);
  g.tQ(c, 0, 0.0, -(n + 0.006), 0.036);
  c.closePath();
}

const fringedVest: GoldPiece = {
  torso(g, c) {
    const f = g.fit;
    const hem = -0.24;
    c.beginPath();
    if (g.backSide) backPanel(g, c, hem, true);
    else frontPanels(g, c, hem, true, 0.16);
    g.ink(c);
    // Fringe off the hem and across the yoke.
    c.beginPath();
    const w = halfAt(g, hem) + 0.006;
    for (let i = 0; i <= 12; i++) {
      const x = -w + (i / 12) * 2 * w;
      if (!g.backSide && Math.abs(x) < 0.03) continue;
      g.tp(x, hem + 0.004, 0.004);
      c.moveTo(g.qx, g.qy);
      g.tp(x * 1.02, hem - 0.05, 0.004);
      c.lineTo(g.qx, g.qy);
    }
    g.cord(c, Math.max(1.2, 0.006 * g.u));
    c.beginPath();
    for (const sd of [-1, 1]) {
      if (!g.backSide && sd === 0) continue;
      g.tM(c, sd * 0.03, -0.06);
      g.tQ(c, sd * (f.cw * 0.6), -0.03, sd * (f.cw - 0.004), -0.085);
    }
    g.line(c, g.thin);
    c.beginPath();
    for (const sd of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const x = sd * (0.035 + (i / 4) * (f.cw - 0.045));
        g.tp(x, -0.045 - Math.abs(x) * 0.18, 0.004);
        c.moveTo(g.qx, g.qy);
        c.lineTo(g.qx, g.qy + 0.03 * g.u);
      }
    }
    g.line(c, Math.max(1, g.thin * 1.1), GOLD_DARK);
  },
};

const vestPocket: GoldPiece = {
  torso(g, c) {
    const f = g.fit, n = f.neck;
    c.beginPath();
    if (g.backSide) backPanel(g, c, -0.26, true);
    else {
      // A buttoned vest: armholes, a V neck, points at the hem.
      g.tM(c, -(n + 0.006), 0.034);
      g.tL(c, -(f.sw * 0.72), 0.016);
      g.tQ(c, -(f.cw * 0.7), -0.06, -(f.cw + 0.004), -0.1);
      g.tL(c, -(f.ww + 0.008), -0.185);
      g.tL(c, -(halfAt(g, -0.255) + 0.008), -0.255);
      g.tL(c, -0.03, -0.275);
      g.tL(c, 0, -0.255);
      g.tL(c, 0.03, -0.275);
      g.tL(c, halfAt(g, -0.255) + 0.008, -0.255);
      g.tL(c, f.ww + 0.008, -0.185);
      g.tL(c, f.cw + 0.004, -0.1);
      g.tQ(c, f.cw * 0.7, -0.06, f.sw * 0.72, 0.016);
      g.tL(c, n + 0.006, 0.034);
      g.tL(c, 0, -0.12);
      c.closePath();
    }
    g.ink(c);
    if (g.backSide) return;
    c.beginPath();
    for (const y of [-0.15, -0.19, -0.23]) {
      g.tp(0.004, y, 0.004);
      circle(c, g.qx, g.qy, 0.0065 * g.ju);
    }
    g.fill(c, GOLD_DEEP);
    // Pocket square peeking from the chest pocket (the body's left).
    c.beginPath();
    g.tM(c, -0.085, -0.085);
    g.tL(c, -0.04, -0.085);
    g.line(c, Math.max(1, g.thin * 1.2));
    c.beginPath();
    g.tM(c, -0.082, -0.084);
    g.tL(c, -0.074, -0.06);
    g.tL(c, -0.064, -0.074);
    g.tL(c, -0.055, -0.056);
    g.tL(c, -0.044, -0.084);
    c.closePath();
    g.ink(c, GOLD_LIGHT);
  },
};

/** Tailcoat tails: two long tails from the back of the waist. */
function tails(g: G, c: C): void {
  const f = g.fit;
  c.beginPath();
  for (const sd of [-1, 1]) {
    g.tM(c, sd * 0.012, -0.2, 0.01);
    g.tL(c, sd * (f.ww + 0.012), -0.2, 0.01);
    g.tQ(c, sd * (f.hw + 0.03), -0.36, sd * (f.hw + 0.01), -0.6, 0.02);
    g.tL(c, sd * 0.03, -0.56, 0.02);
    g.tQ(c, sd * 0.02, -0.4, sd * 0.012, -0.2, 0.01);
    c.closePath();
  }
  g.ink(c);
  c.beginPath();
  for (const sd of [-1, 1]) {
    g.tM(c, sd * (f.ww * 0.6), -0.24, 0.012);
    g.tQ(c, sd * (f.hw * 0.75), -0.38, sd * (f.hw * 0.6), -0.56, 0.02);
  }
  g.line(c, g.thin);
}

const tailcoat: GoldPiece = {
  margin: 0.04,
  back(g, c) {
    if (g.backSide) return;
    // Facing the viewer: the tails hang behind the body (drawn on its back surface).
    g.backSide = true;
    tails(g, c);
    g.backSide = false;
  },
  torso(g, c) {
    if (g.backSide) {
      tails(g, c);
      c.beginPath();
      for (const sd of [-1, 1]) {
        g.tp(sd * 0.03, -0.2, 0.012);
        circle(c, g.qx, g.qy, 0.008 * g.ju);
      }
      g.ink(c);
      return;
    }
    // From the front: the coat's waist cut-away and lapels at the sides.
    const f = g.fit, n = f.neck;
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tM(c, sd * (n + 0.006), 0.036);
      g.tL(c, sd * (f.sw + 0.012), 0.012);
      g.tL(c, sd * (f.cw + 0.008), -0.08);
      g.tL(c, sd * (f.ww + 0.008), -0.2);
      g.tL(c, sd * (f.ww - 0.025), -0.2);
      g.tQ(c, sd * (f.cw - 0.035), -0.1, sd * (n + 0.03), -0.01);
      c.closePath();
    }
    g.ink(c);
  },
  arm(g, c, side) {
    sleeve(g, c, side);
  },
};

/** The cape's outline from the shoulders down. */
function capeShape(g: G, c: C): void {
  const f = g.fit;
  const w = f.sw + 0.02;
  g.tM(c, -w, 0.02, 0.01);
  g.tQ(c, 0, 0.05, w, 0.02, 0.01);
  g.tQ(c, w + 0.06, -0.28, w + 0.08, -0.56, 0.05);
  g.tQ(c, w * 0.5, -0.53, 0, -0.57, 0.05);
  g.tQ(c, -w * 0.5, -0.53, -(w + 0.08), -0.56, 0.05);
  g.tQ(c, -(w + 0.06), -0.28, -w, 0.02, 0.01);
  c.closePath();
}

const cape: GoldPiece = {
  margin: 0.12,
  back(g, c) {
    if (g.backSide) return;
    g.backSide = true;
    c.beginPath();
    capeShape(g, c);
    g.ink(c);
    g.backSide = false;
  },
  torso(g, c) {
    const f = g.fit, n = f.neck;
    if (g.backSide) {
      c.beginPath();
      capeShape(g, c);
      g.ink(c);
      c.beginPath();
      for (const sd of [-1, 1]) {
        g.tM(c, sd * 0.05, -0.02, 0.02);
        g.tQ(c, sd * 0.1, -0.3, sd * 0.14, -0.53, 0.05);
      }
      g.line(c, g.thin * 1.2);
      return;
    }
    // From the front: the cape over the shoulders, its cord and clasp.
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tM(c, sd * (n + 0.004), 0.04);
      g.tQ(c, sd * (f.sw * 0.7), 0.04, sd * (f.sw + 0.02), 0.01);
      g.tL(c, sd * (f.sw + 0.012), -0.02);
      g.tQ(c, sd * (f.sw * 0.6), 0.01, sd * (n + 0.012), 0.012);
      c.closePath();
    }
    g.ink(c);
    c.beginPath();
    g.tM(c, -(n + 0.01), 0.022);
    g.tQ(c, 0, -0.01, n + 0.01, 0.022);
    g.cord(c, 0.006 * g.ju);
    g.tp(0, 0.002, 0.008);
    c.beginPath();
    circle(c, g.qx, g.qy, 0.014 * g.ju);
    g.ink(c);
  },
};

const suspenders: GoldPiece = {
  torso(g, c) {
    const f = g.fit, w = 0.009 * g.u;
    c.beginPath();
    if (g.backSide) {
      for (const sd of [-1, 1]) {
        g.tM(c, sd * (f.sw * 0.55), 0.02);
        g.tL(c, 0, -0.11);
      }
      g.tM(c, 0, -0.11);
      g.tL(c, 0, -0.245);
    } else {
      for (const sd of [-1, 1]) {
        g.tM(c, sd * (f.sw * 0.55), 0.02);
        g.tQ(c, sd * (f.cw * 0.55), -0.12, sd * (f.ww * 0.55), -0.245);
      }
    }
    g.cord(c, w * 2);
    c.beginPath();
    if (g.backSide) {
      g.tp(0, -0.11, 0.004);
      circle(c, g.qx, g.qy, 0.012 * g.u);
    } else {
      for (const sd of [-1, 1]) {
        g.tp(sd * (f.ww * 0.55), -0.235, 0.004);
        rrect(c, g.qx - w * 1.4, g.qy - w * 1.2, w * 2.8, w * 2.4, w * 0.5);
      }
    }
    g.ink(c, GOLD_DARK);
  },
};

const ruffleTrim: GoldPiece = {
  torso(g, c) {
    const f = g.fit, n = f.neck;
    // Scallops along each shoulder's top, from the neck to the shoulder's edge.
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tM(c, sd * (n + 0.004), 0.042);
      g.tL(c, sd * (f.sw + 0.016), 0.022);
      g.tL(c, sd * (f.sw + 0.014), -0.004);
      g.tL(c, sd * (n + 0.006), 0.016);
      c.closePath();
      for (let i = 0; i < 5; i++) {
        const t = (i + 0.5) / 5;
        const x = sd * (n + 0.006 + t * (f.sw + 0.012 - n - 0.006));
        g.tp(x, 0.012 - t * 0.018, 0.004);
        circle(c, g.qx, g.qy, 0.017 * g.u);
      }
    }
    g.ink(c);
    c.beginPath();
    for (const sd of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const t = (i + 0.5) / 5;
        const x = sd * (n + 0.006 + t * (f.sw + 0.012 - n - 0.006));
        g.tp(x, 0.012 - t * 0.018, 0.004);
        c.moveTo(g.qx, g.qy - 0.004 * g.u);
        c.lineTo(g.qx, g.qy + 0.012 * g.u);
      }
    }
    g.line(c, g.thin);
  },
};

const choirStole: GoldPiece = {
  torso(g, c) {
    const n = g.fit.neck;
    if (g.backSide) {
      collarBack(g, c, false);
      return;
    }
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tM(c, sd * (n - 0.004), 0.046);
      g.tL(c, sd * (n + 0.032), 0.03);
      g.tL(c, sd * 0.088, -0.3);
      g.tL(c, sd * 0.042, -0.3);
      g.tL(c, sd * 0.028, -0.01);
      c.closePath();
    }
    g.ink(c);
    // A band near each end and fringe.
    c.beginPath();
    for (const sd of [-1, 1]) {
      g.tM(c, sd * 0.04, -0.255);
      g.tL(c, sd * 0.084, -0.255);
      g.tM(c, sd * 0.038, -0.235);
      g.tL(c, sd * 0.082, -0.235);
      g.tM(c, sd * 0.058, -0.12);
      g.tL(c, sd * 0.058, -0.17);
      g.tM(c, sd * 0.044, -0.145);
      g.tL(c, sd * 0.072, -0.145);
    }
    g.line(c, Math.max(1, g.thin * 1.3), GOLD_DARK);
    c.beginPath();
    for (const sd of [-1, 1]) {
      for (let i = 0; i <= 4; i++) {
        g.tp(sd * (0.044 + i * 0.011), -0.3, 0.004);
        c.moveTo(g.qx, g.qy);
        c.lineTo(g.qx, g.qy + 0.018 * g.u);
      }
    }
    g.line(c, Math.max(1, g.thin), GOLD);
  },
};

const shoulderSash: GoldPiece = {
  torso(g, c) {
    const f = g.fit;
    const sd = g.backSide ? -1 : 1;
    // From the body's right shoulder across to the left hip (mirrored on the back).
    c.beginPath();
    g.tM(c, sd * (f.sw * 0.75), 0.03);
    g.tL(c, sd * (f.sw + 0.012), -0.012);
    g.tL(c, -sd * (f.hw + 0.006), -0.26);
    g.tL(c, -sd * (f.hw - 0.04), -0.29);
    c.closePath();
    g.ink(c);
    c.beginPath();
    g.tM(c, sd * (f.sw * 0.8), 0.012);
    g.tL(c, -sd * (f.hw - 0.02), -0.27);
    g.line(c, g.thin);
    if (g.backSide) return;
    // A rosette where it crosses the hip.
    g.tp(-(f.hw - 0.025), -0.255, 0.01);
    const x = g.qx, y = g.qy, r = 0.026 * g.ju;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x - r * 0.6, y + r * 1.9);
    c.lineTo(x - r * 0.15, y + r * 1.6);
    c.lineTo(x + r * 0.1, y + r * 2.0);
    c.lineTo(x + r * 0.5, y);
    c.closePath();
    g.ink(c, GOLD_DARK);
    c.beginPath();
    star(c, x, y, r, r * 0.8, 10);
    g.ink(c);
    c.beginPath();
    circle(c, x, y, r * 0.45);
    g.ink(c, GOLD_LIGHT);
  },
};

// ---------------------------------------------------------------------------
// Waist

const BELT_Y = -0.235;

/** A band round the waist at y (half-height h, units) -> path (front or back surface). */
function waistBand(g: G, c: C, y: number, h: number, grow = 0.008): void {
  const w = halfAt(g, y) + grow;
  const n = 8;
  for (let i = 0; i <= n; i++) {
    const x = -w + (i / n) * 2 * w;
    g.tp(x, y + h, 0.003);
    if (i === 0) c.moveTo(g.qx, g.qy);
    else c.lineTo(g.qx, g.qy);
  }
  for (let i = n; i >= 0; i--) {
    const x = -w + (i / n) * 2 * w;
    g.tp(x, y - h, 0.003);
    c.lineTo(g.qx, g.qy);
  }
  c.closePath();
}

function belt(g: G, c: C, h: number): void {
  c.beginPath();
  waistBand(g, c, BELT_Y, h);
  g.ink(c);
}

const studdedBelt: GoldPiece = {
  torso(g, c) {
    belt(g, c, 0.014);
    c.beginPath();
    const w = halfAt(g, BELT_Y);
    for (let i = 0; i <= 10; i++) {
      const x = -w + (i / 10) * 2 * w;
      if (!g.backSide && Math.abs(x) < 0.03) continue;
      g.tp(x, BELT_Y, 0.005);
      circle(c, g.qx, g.qy, 0.006 * g.ju);
    }
    g.fill(c, GOLD_LIGHT);
    g.line(c, g.thin * 0.8, GOLD_DARK);
    if (g.backSide) return;
    c.save();
    g.onSurface(c, 0, BELT_Y, 0.006);
    const s = 0.024 * g.ju;
    c.beginPath();
    rrect(c, -s, -s * 0.8, s * 2, s * 1.6, s * 0.2);
    g.ink(c);
    c.beginPath();
    rrect(c, -s * 0.55, -s * 0.4, s * 1.1, s * 0.8, s * 0.1);
    g.fill(c, GOLD_DEEP);
    c.restore();
  },
};

const starBelt: GoldPiece = {
  torso(g, c) {
    belt(g, c, 0.012);
    if (g.backSide) return;
    c.save();
    g.onSurface(c, 0, BELT_Y, 0.008);
    const r = 0.036 * g.ju;
    c.beginPath();
    star(c, 0, 0, r, r * 0.45, 5);
    g.ink(c);
    c.beginPath();
    star(c, 0, 0, r * 0.5, r * 0.22, 5);
    g.fill(c, GOLD_LIGHT);
    c.restore();
  },
};

const beltBuckle: GoldPiece = {
  torso(g, c) {
    belt(g, c, 0.01);
    if (g.backSide) return;
    c.save();
    g.onSurface(c, 0, BELT_Y, 0.008);
    const x = 0, y = 0, rx = 0.04 * g.ju, ry = 0.028 * g.ju;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    g.ink(c);
    c.beginPath();
    c.ellipse(x, y, rx * 0.72, ry * 0.65, 0, 0, TAU);
    g.line(c, g.thin * 1.2);
    c.beginPath();
    star(c, x, y, ry * 0.5, ry * 0.22, 5);
    g.fill(c, GOLD_DARK);
    c.setLineDash([g.thin * 1.5, g.thin * 1.5]);
    c.beginPath();
    c.ellipse(x, y, rx * 0.9, ry * 0.85, 0, 0, TAU);
    g.line(c, g.thin, GOLD_LIGHT);
    c.setLineDash([]);
    c.restore();
  },
};

/** A sash round the waist with a knot and two tails on the body's left (`woven`: zigzag pattern and fringe). */
function sash(woven: boolean): GoldPiece {
  return {
    torso(g, c) {
      const y = BELT_Y + 0.004;
      c.beginPath();
      waistBand(g, c, y, 0.024, 0.012);
      g.ink(c);
      if (woven) {
        c.beginPath();
        const w = halfAt(g, y) + 0.01;
        for (let i = 0; i <= 14; i++) {
          g.tp(-w + (i / 14) * 2 * w, y + (i % 2 ? 0.012 : -0.012), 0.005);
          if (i === 0) c.moveTo(g.qx, g.qy);
          else c.lineTo(g.qx, g.qy);
        }
        g.line(c, Math.max(1, g.thin * 1.1), GOLD_DARK);
      } else {
        c.beginPath();
        waistBand(g, c, y + 0.008, 0.001, 0.012);
        g.line(c, g.thin);
      }
      if (g.backSide) return;
      const kx = -halfAt(g, y) * 0.55;
      // Tails.
      c.beginPath();
      g.tM(c, kx, y);
      g.tQ(c, kx - 0.03, y - 0.06, kx - 0.02, y - 0.13, 0.006);
      g.tL(c, kx + 0.008, y - 0.125, 0.006);
      g.tQ(c, kx, y - 0.06, kx + 0.012, y, 0.006);
      c.closePath();
      g.tM(c, kx + 0.006, y);
      g.tQ(c, kx + 0.03, y - 0.05, kx + 0.035, y - 0.11, 0.006);
      g.tL(c, kx + 0.06, y - 0.1, 0.006);
      g.tQ(c, kx + 0.045, y - 0.04, kx + 0.02, y, 0.006);
      c.closePath();
      g.ink(c);
      if (woven) {
        c.beginPath();
        for (let i = 0; i <= 3; i++) {
          g.tp(kx - 0.02 + i * 0.009, y - 0.13, 0.006);
          c.moveTo(g.qx, g.qy);
          c.lineTo(g.qx, g.qy + 0.02 * g.u);
          g.tp(kx + 0.035 + i * 0.008, y - 0.11, 0.006);
          c.moveTo(g.qx, g.qy);
          c.lineTo(g.qx, g.qy + 0.02 * g.u);
        }
        g.line(c, Math.max(1, g.thin), GOLD_DARK);
      }
      g.tp(kx + 0.006, y, 0.01);
      c.beginPath();
      c.ellipse(g.qx, g.qy, 0.02 * g.u, 0.016 * g.u, 0, 0, TAU);
      g.ink(c);
    },
  };
}

// ---------------------------------------------------------------------------
// Wrists (after the arm; from the hand toward the elbow, above the side band)

/** Hand and elbow joints of an arm. */
function armJ(side: number): [number, number] {
  return side === 1 ? [J.HA_R, J.EL_R] : [J.HA_L, J.EL_L];
}

function cuff(g: G, c: C, side: number, d0: number, d1: number, grow: number, fill = GOLD): void {
  const [ha, el] = armJ(side);
  c.beginPath();
  g.bandPath(c, ha, el, d0, d1, g.fit.wrist + grow);
  g.ink(c, fill);
}

/** A line across the forearm d units from the hand (for ribs and seams). */
function across(g: G, c: C, side: number, d: number, r: number): void {
  const [ha, el] = armJ(side);
  acrossLimb(g, c, ha, el, d, r);
}

/** A line across the limb tip -> base, d units from the tip. */
function acrossLimb(g: G, c: C, ha: number, el: number, d: number, r: number): void {
  // The ring's near half (a curve round the limb).
  g.ringAt(ha, el, d);
  g.ringArc(c, r, true);
}

/** A point on the forearm's surface at d from the hand, k from -1 to 1 across its near side -> g.qx, qy, qs. */
function onArm(g: G, side: number, d: number, k: number, r: number): void {
  const [ha, el] = armJ(side);
  g.ringAt(ha, el, d);
  g.ringPt(Math.acos(Math.max(-1, Math.min(1, k))), r);
}

const cuffs: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.05, 0.09, 0.008);
    c.beginPath();
    const r = g.fit.wrist + 0.008;
    across(g, c, side, 0.058, r);
    across(g, c, side, 0.082, r);
    g.line(c, g.thin);
  },
};

const chainBracelet: GoldPiece = {
  arm(g, c, side) {
    const [ha, el] = armJ(side);
    const r = g.fit.wrist + 0.006;
    c.beginPath();
    g.bandPath(c, ha, el, 0.052, 0.064, r);
    g.ink(c);
    c.beginPath();
    for (let i = -2; i <= 2; i++) {
      onArm(g, side, 0.058, i * 0.4, r);
      c.moveTo(g.qx + 0.005 * g.qs * g.fit.jw, g.qy);
      c.ellipse(g.qx, g.qy, 0.005 * g.qs * g.fit.jw, 0.0075 * g.qs * g.fit.jw, 0, 0, TAU);
    }
    g.line(c, g.thin, GOLD_DARK);
    void el;
  },
};

const studBands: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.05, 0.1, 0.01);
    const r = g.fit.wrist + 0.01;
    c.beginPath();
    for (const d of [0.064, 0.086]) {
      for (let i = -1; i <= 1; i++) {
        onArm(g, side, d, i * 0.6, r);
        circle(c, g.qx, g.qy, 0.0055 * g.qs * g.fit.jw);
      }
    }
    g.fill(c, GOLD_LIGHT);
    g.line(c, g.thin * 0.8, GOLD_DARK);
  },
};

const watch: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.052, 0.078, 0.006, GOLD_DARK);
    onArm(g, side, 0.065, 0, 0);
    const x = g.qx, y = g.qy, r = (g.fit.wrist + 0.006) * g.qs * 1.05;
    c.beginPath();
    circle(c, x, y, r);
    g.ink(c);
    c.beginPath();
    circle(c, x, y, r * 0.68);
    g.ink(c, GOLD_LIGHT);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x, y - r * 0.5);
    c.moveTo(x, y);
    c.lineTo(x + r * 0.35, y + r * 0.1);
    g.line(c, Math.max(1, g.thin), GOLD_DEEP);
  },
};

const wideBracelet: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.05, 0.105, 0.007);
    c.beginPath();
    const r = g.fit.wrist + 0.007;
    for (let i = 0; i <= 4; i++) {
      onArm(g, side, 0.056 + (i % 2) * 0.042, -1 + i * 0.5, r * 0.9);
      if (i === 0) c.moveTo(g.qx, g.qy);
      else c.lineTo(g.qx, g.qy);
    }
    g.line(c, g.thin);
    c.beginPath();
    onArm(g, side, 0.0775, 0, r);
    circle(c, g.qx, g.qy, 0.008 * g.qs * g.fit.jw);
    g.ink(c, GOLD_LIGHT);
  },
};

const flaredCuffs: GoldPiece = {
  arm(g, c, side) {
    const [ha, el] = armJ(side);
    const r = g.fit.wrist;
    // A cone round the forearm: narrow above, flaring out over the wrist.
    const ra = r + 0.006, rb = r + 0.034, len = 0.085;
    g.ringAt(ha, el, 0.03);
    c.beginPath();
    if (g.ringFaceOn) {
      const n = 16;
      for (let i = 0; i <= n; i++) {
        g.ringPt((Math.PI * 2 * i) / n, rb);
        if (i === 0) c.moveTo(g.qx, g.qy);
        else c.lineTo(g.qx, g.qy);
      }
      c.closePath();
      g.ink(c);
      return;
    }
    g.ringArc(c, rb, true);
    g.ringArc(c, ra, false, true, len);
    c.closePath();
    g.ink(c);
    c.beginPath();
    for (const a of [0.55, 1.1, 1.57, 2.05, 2.6]) {
      g.ringPt(a, ra, len);
      c.moveTo(g.qx, g.qy);
      g.ringPt(a, rb, 0);
      c.lineTo(g.qx, g.qy);
    }
    g.line(c, g.thin);
  },
};

const glowBracelets: GoldPiece = {
  arm(g, c, side) {
    const [ha, el] = armJ(side);
    const r = g.fit.wrist + 0.006;
    c.beginPath();
    for (const d of [0.056, 0.074, 0.092]) g.bandPath(c, ha, el, d - 0.005, d + 0.005, r);
    const a = c.globalAlpha;
    c.globalAlpha = a * 0.4;
    g.line(c, 0.014 * g.u, GOLD_LIGHT);
    c.globalAlpha = a;
    g.ink(c);
    c.beginPath();
    for (const d of [0.056, 0.074, 0.092]) across(g, c, side, d, r * 0.7);
    g.line(c, Math.max(1, g.thin), GOLD_LIGHT);
  },
};

const fringedCuffs: GoldPiece = {
  arm(g, c, side) {
    const r = g.fit.wrist + 0.008;
    // Fringe hanging down (screen) off the cuff, then the cuff over its roots.
    c.beginPath();
    for (let i = -2; i <= 2; i++) {
      onArm(g, side, 0.06, i * 0.45, r);
      c.moveTo(g.qx, g.qy);
      c.lineTo(g.qx + i * 0.004 * g.qs, g.qy + 0.035 * g.qs);
    }
    g.cord(c, Math.max(1.2, 0.0055 * g.qs));
    cuff(g, c, side, 0.055, 0.085, 0.008);
    c.beginPath();
    across(g, c, side, 0.07, r);
    g.line(c, g.thin);
  },
};

const beadBracelets: GoldPiece = {
  arm(g, c, side) {
    const r = g.fit.wrist + 0.006;
    for (let row = 0; row < 2; row++) {
      c.beginPath();
      for (let i = -2; i <= 2; i++) {
        onArm(g, side, 0.058 + row * 0.02, i * 0.48, r);
        circle(c, g.qx, g.qy, 0.0075 * g.qs * g.fit.jw);
      }
      g.ink(c, row ? GOLD_DARK : GOLD);
    }
  },
};

const wristbands: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.05, 0.095, 0.012);
    const [ha, el] = armJ(side);
    c.beginPath();
    g.bandPath(c, ha, el, 0.069, 0.076, g.fit.wrist + 0.0125);
    g.fill(c, GOLD_DARK);
  },
};

const wovenBracelet: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.052, 0.078, 0.006);
    const r = g.fit.wrist + 0.006;
    c.beginPath();
    for (let i = 0; i <= 6; i++) {
      onArm(g, side, 0.055 + (i % 2) * 0.02, -1 + i / 3, r * 0.95);
      if (i === 0) c.moveTo(g.qx, g.qy);
      else c.lineTo(g.qx, g.qy);
    }
    for (let i = 0; i <= 6; i++) {
      onArm(g, side, 0.075 - (i % 2) * 0.02, -1 + i / 3, r * 0.95);
      if (i === 0) c.moveTo(g.qx, g.qy);
      else c.lineTo(g.qx, g.qy);
    }
    g.line(c, g.thin, GOLD_DARK);
  },
};

const longGloves: GoldPiece = {
  arm(g, c, side) {
    const [ha, el] = armJ(side);
    const p = g.p;
    const l = Math.hypot(p[el * 3] - p[ha * 3], p[el * 3 + 1] - p[ha * 3 + 1], p[el * 3 + 2] - p[ha * 3 + 2]);
    c.beginPath();
    g.bandPath(c, ha, el, 0, l * 0.82, g.fit.wrist + 0.006);
    // The gloved hand.
    g.along(ha, el, 0);
    const hr = (g.classic ? BODY.handR * 1.05 : 0.034 * (g.look?.hand ?? 1)) * g.qs;
    circle(c, g.qx, g.qy, hr);
    g.ink(c);
    c.beginPath();
    across(g, c, side, l * 0.78, g.fit.wrist + 0.006);
    g.line(c, g.thin);
  },
};

const cufflinks: GoldPiece = {
  arm(g, c, side) {
    cuff(g, c, side, 0.048, 0.085, 0.011, GOLD_LIGHT);
    const r = g.fit.wrist + 0.011;
    c.beginPath();
    across(g, c, side, 0.06, r);
    g.line(c, g.thin);
    onArm(g, side, 0.066, side * 0.55, r);
    const s = 0.009 * g.qs * g.fit.jw;
    c.beginPath();
    rrect(c, g.qx - s, g.qy - s, s * 2, s * 2, s * 0.4);
    g.ink(c);
    c.beginPath();
    circle(c, g.qx, g.qy, s * 0.45);
    g.fill(c, GOLD_DEEP);
  },
};

const bangles: GoldPiece = {
  arm(g, c, side) {
    const [ha, el] = armJ(side);
    const r = g.fit.wrist + 0.007;
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      g.bandPath(c, ha, el, 0.052 + i * 0.015, 0.06 + i * 0.015, r + (i % 2) * 0.002);
      g.ink(c, i % 2 ? GOLD_LIGHT : GOLD);
    }
  },
};

// ---------------------------------------------------------------------------
// Feet (after the leg; the shoe frame: u along heel -> toe from the ankle, v up from the ankle)

/**
 * A shoe profile -> path: heel back (u0), toe (u1), sole (v0), top (v1), all
 * px in the shoe frame; `toeUp` rounds the toe box higher, `point` sharpens it.
 */
function shoePath(g: G, c: C, u0: number, u1: number, v0: number, v1: number, toeUp = 0.5, point = 0): void {
  const h = v1 - v0;
  g.sM(c, u0 + h * 0.2, v0);
  g.sL(c, u1 - h * 0.35 * (1 - point), v0);
  g.sQ(c, u1 + h * 0.05, v0, u1, v0 + h * (0.35 - point * 0.25));
  g.sQ(c, u1 - h * 0.05, v0 + h * toeUp * 1.2, (u0 + u1) * 0.5, v0 + h * toeUp + h * 0.15);
  g.sQ(c, u0 + (u1 - u0) * 0.2, v1, u0 + h * 0.15, v1);
  g.sQ(c, u0 - h * 0.15, v1, u0, v0 + h * 0.5);
  g.sQ(c, u0, v0, u0 + h * 0.2, v0);
  c.closePath();
}

/** The shoe box: heel / toe / sole / top (px) for the look. */
function shoeBox(g: G): [number, number, number, number] {
  return [-g.sfHeel, g.sfLen, -g.sfSole, g.sfTop];
}

/** A boot shaft up the shin from the ankle, `len` units, radius grow over the ankle. */
function shaft(g: G, c: C, side: number, len: number, grow: number): void {
  const an = side === 1 ? J.AN_R : J.AN_L, kn = side === 1 ? J.KN_R : J.KN_L;
  c.beginPath();
  g.bandPath(c, an, kn, -0.01, len, g.fit.ankle + grow);
  g.ink(c);
}

/** A sole stripe along the bottom of the shoe box (fraction `k` of its height). */
function soleStripe(g: G, c: C, u0: number, u1: number, v0: number, v1: number, k: number, col: string): void {
  const h = (v1 - v0) * k;
  c.beginPath();
  g.sM(c, u0 + (v1 - v0) * 0.15, v0);
  g.sL(c, u1 - (v1 - v0) * 0.25, v0);
  g.sQ(c, u1, v0, u1 - (v1 - v0) * 0.05, v0 + h);
  g.sL(c, u0 + (v1 - v0) * 0.02, v0 + h);
  g.sQ(c, u0, v0, u0 + (v1 - v0) * 0.15, v0);
  c.closePath();
  g.fill(c, col);
}

const sneakers: GoldPiece = {
  leg(g, c, side) {
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1);
    g.ink(c);
    soleStripe(g, c, u0, u1, v0, v1, 0.26, GOLD_DARK);
    // A swoosh along the side.
    const h = v1 - v0;
    c.beginPath();
    g.sM(c, u0 + (u1 - u0) * 0.15, v0 + h * 0.62);
    g.sQ(c, u0 + (u1 - u0) * 0.5, v0 + h * 0.3, u0 + (u1 - u0) * 0.78, v0 + h * 0.62);
    g.line(c, Math.max(1.5, h * 0.12), GOLD_LIGHT);
  },
};

const hiTops: GoldPiece = {
  leg(g, c, side) {
    shaft(g, c, side, 0.05, 0.013);
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1, 0.55);
    g.ink(c);
    soleStripe(g, c, u0, u1, v0, v1, 0.26, GOLD_LIGHT);
    // Laces up the front, and the round patch at the ankle.
    const h = v1 - v0;
    c.beginPath();
    for (let i = 0; i < 3; i++) {
      const u = u0 + (u1 - u0) * (0.42 + i * 0.1);
      g.sM(c, u - h * 0.12, v0 + h * (0.62 + i * 0.07));
      g.sL(c, u + h * 0.12, v0 + h * (0.72 + i * 0.07));
    }
    g.line(c, Math.max(1, g.thin), GOLD_DARK);
    c.beginPath();
    const px = g.sfx + g.sax * (u0 * 0.3) + g.snx * (v1 * 0.4), py = g.sfy + g.say * (u0 * 0.3) + g.sny * (v1 * 0.4);
    star(c, px, py, h * 0.16, h * 0.07, 5);
    g.fill(c, GOLD_DARK);
  },
};

const boots: GoldPiece = {
  leg(g, c, side) {
    shaft(g, c, side, 0.12, 0.012);
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1 + (v1 - v0) * 0.15, 0.45);
    g.ink(c);
    soleStripe(g, c, u0, u1, v0, v1, 0.24, GOLD_DEEP);
    const an = side === 1 ? J.AN_R : J.AN_L, kn = side === 1 ? J.KN_R : J.KN_L;
    c.beginPath();
    g.bandPath(c, an, kn, 0.1, 0.12, g.fit.ankle + 0.0125);
    g.fill(c, GOLD_DARK);
  },
};

const cowboyBoots: GoldPiece = {
  leg(g, c, side) {
    const an = side === 1 ? J.AN_R : J.AN_L, kn = side === 1 ? J.KN_R : J.KN_L;
    shaft(g, c, side, 0.15, 0.014);
    // Scalloped top: a V notch and the pull straps' stitching.
    c.beginPath();
    g.along(an, kn, 0.15);
    const tx = g.qx, ty = g.qy;
    g.along(an, kn, 0.11);
    c.moveTo(tx, ty);
    c.lineTo(g.qx, g.qy);
    g.along(an, kn, 0.03);
    const mx = g.qx, my = g.qy;
    g.along(an, kn, 0.1);
    c.moveTo(mx, my);
    c.quadraticCurveTo(g.qx + (g.qx - mx) * 0.2, g.qy, g.qx, g.qy);
    g.line(c, g.thin * 1.2);
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    const h = v1 - v0;
    // Heel block under the back.
    c.beginPath();
    g.sM(c, u0 + h * 0.05, v0 + h * 0.2);
    g.sL(c, u0 + h * 0.75, v0 + h * 0.2);
    g.sL(c, u0 + h * 0.6, v0 - h * 0.18);
    g.sL(c, u0 + h * 0.12, v0 - h * 0.18);
    c.closePath();
    g.ink(c, GOLD_DARK);
    c.beginPath();
    shoePath(g, c, u0, u1 + h * 0.3, v0 + h * 0.08, v1, 0.4, 1);
    g.ink(c);
    c.beginPath();
    g.sM(c, u0 + (u1 - u0) * 0.35, v0 + h * 0.7);
    g.sQ(c, u0 + (u1 - u0) * 0.6, v0 + h * 0.35, u1 + h * 0.1, v0 + h * 0.3);
    g.line(c, g.thin);
  },
};

const platforms: GoldPiece = {
  leg(g, c, side) {
    shaft(g, c, side, 0.03, 0.012);
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    const h = v1 - v0;
    // The thick sole is the lower half of the shoe; the upper sits on it.
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1 + h * 0.35, 0.6);
    g.ink(c);
    c.beginPath();
    g.sM(c, u0 + h * 0.05, v0);
    g.sL(c, u1 - h * 0.1, v0);
    g.sQ(c, u1 + h * 0.03, v0, u1 + h * 0.02, v0 + h * 0.45);
    g.sL(c, u0 - h * 0.04, v0 + h * 0.45);
    g.sQ(c, u0 - h * 0.05, v0, u0 + h * 0.05, v0);
    c.closePath();
    g.ink(c, GOLD_DARK);
    c.beginPath();
    g.sM(c, u0 + h * 0.1, v0 + h * 0.22);
    g.sL(c, u1 - h * 0.05, v0 + h * 0.22);
    g.line(c, g.thin, GOLD_LIGHT);
  },
};

const lightUpShoes: GoldPiece = {
  leg(g, c, side) {
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    const h = v1 - v0;
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1);
    g.ink(c);
    // A glowing sole with lights.
    c.beginPath();
    g.sM(c, u0 + h * 0.1, v0 + h * 0.12);
    g.sL(c, u1 - h * 0.15, v0 + h * 0.12);
    const a = c.globalAlpha;
    c.globalAlpha = a * 0.45;
    g.line(c, h * 0.55, GOLD_LIGHT);
    c.globalAlpha = a;
    g.line(c, h * 0.16, GOLD_LIGHT);
    c.beginPath();
    for (let i = 0; i < 4; i++) {
      const u = u0 + h * 0.2 + ((u1 - u0 - h * 0.4) * i) / 3;
      const x = g.sfx + g.sax * u + g.snx * (v0 + h * 0.12), y = g.sfy + g.say * u + g.sny * (v0 + h * 0.12);
      circle(c, x, y, h * 0.1);
    }
    g.fill(c, '#ffffff');
  },
};

const twoTones: GoldPiece = {
  leg(g, c, side) {
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    const h = v1 - v0;
    c.beginPath();
    shoePath(g, c, u0, u1, v0, v1, 0.45);
    g.ink(c, GOLD_LIGHT);
    // Toe cap and heel counter in the dark tone.
    c.beginPath();
    const tc = u0 + (u1 - u0) * 0.66;
    g.sM(c, tc, v0);
    g.sL(c, u1 - h * 0.35, v0);
    g.sQ(c, u1 + h * 0.05, v0, u1, v0 + h * 0.35);
    g.sQ(c, u1 - h * 0.05, v0 + h * 0.6, tc, v0 + h * 0.6);
    g.sQ(c, tc - h * 0.2, v0 + h * 0.3, tc, v0);
    c.closePath();
    g.sM(c, u0 + h * 0.2, v0);
    g.sL(c, u0 + h * 0.8, v0);
    g.sQ(c, u0 + h * 0.6, v0 + h * 0.6, u0 + h * 0.4, v1 - h * 0.02);
    g.sQ(c, u0 - h * 0.12, v1, u0, v0 + h * 0.5);
    g.sQ(c, u0, v0, u0 + h * 0.2, v0);
    c.closePath();
    g.fill(c, GOLD_DARK);
    soleStripe(g, c, u0, u1, v0, v1, 0.16, GOLD_DEEP);
  },
};

const sandals: GoldPiece = {
  leg(g, c, side) {
    g.shoeFrame(side);
    const [u0, u1, v0, v1] = shoeBox(g);
    const h = v1 - v0;
    // The bare foot (covers the sneaker), the sole, then the straps over it.
    c.beginPath();
    shoePath(g, c, u0 + h * 0.06, u1 - h * 0.05, v0 + h * 0.18, v1 - h * 0.12, 0.35);
    c.strokeStyle = g.fit.olCol;
    c.lineWidth = g.olPx * 2;
    c.stroke();
    g.fill(c, g.classic ? CLASSIC_SKIN : (g.look?.skin ?? CLASSIC_SKIN));
    c.beginPath();
    g.sM(c, u0, v0);
    g.sL(c, u1, v0);
    g.sL(c, u1, v0 + h * 0.2);
    g.sL(c, u0, v0 + h * 0.2);
    c.closePath();
    g.ink(c);
    c.beginPath();
    for (const k of [0.45, 0.75]) {
      const u = u0 + (u1 - u0) * k;
      g.sM(c, u - h * 0.18, v0 + h * 0.2);
      g.sL(c, u + h * 0.12, v0 + h * (k > 0.6 ? 0.6 : 0.78));
    }
    g.sM(c, u0 + h * 0.1, v0 + h * 0.2);
    g.sL(c, u0 + h * 0.2, v1 - h * 0.15);
    g.line(c, h * 0.13 + Math.max(1, g.olPx * 0.8), GOLD_DEEP);
    g.line(c, h * 0.13, GOLD);
    const an = side === 1 ? J.AN_R : J.AN_L, kn = side === 1 ? J.KN_R : J.KN_L;
    c.beginPath();
    g.bandPath(c, an, kn, 0.0, 0.012, g.fit.ankle + 0.006);
    g.ink(c);
  },
};

const ankleBangles: GoldPiece = {
  leg(g, c, side) {
    const an = side === 1 ? J.AN_R : J.AN_L, kn = side === 1 ? J.KN_R : J.KN_L;
    for (let i = 0; i < 2; i++) {
      c.beginPath();
      g.bandPath(c, an, kn, 0.074 + i * 0.016, 0.083 + i * 0.016, g.fit.ankle + 0.008);
      g.ink(c, i ? GOLD_LIGHT : GOLD);
    }
  },
};

// ---------------------------------------------------------------------------

export const PIECES: Readonly<Record<GearId, GoldPiece>> = {
  starShades: glasses({ lens: 'star', size: 0.24, fill: 'dark', rim: 0.07 }),
  heartShades: glasses({ lens: 'heart', size: 0.24, fill: 'dark', rim: 0.07 }),
  aviators: glasses({ lens: 'aviator', size: 0.23, fill: 'dark', rim: 0.05 }),
  squareShades: glasses({ lens: 'square', size: 0.22, fill: 'dark', rim: 0.09 }),
  tintedRound: glasses({ lens: 'round', size: 0.22, fill: 'tint', rim: 0.06 }),
  discoGlasses: glasses({ lens: 'disco', size: 0.27, fill: 'dark', rim: 0.08 }),
  roundGlasses: glasses({ lens: 'round', size: 0.22, fill: 'none', rim: 0.055 }),
  roundShades: glasses({ lens: 'round', size: 0.18, fill: 'dark', rim: 0.06 }),
  visorGlasses: {
    head(g, c) {
      if (g.back) return;
      const rx = g.rx, ry = g.ry;
      const turn = Math.max(0.3, Math.min(1, g.fz * 1.15));
      const w = (g.esp + rx * 0.32) * (0.6 + 0.4 * turn), h = ry * 0.2 * (g.classic ? 1.1 : 1);
      const x = g.ex, y = g.ey;
      c.beginPath();
      c.moveTo(x - w, y - h);
      c.quadraticCurveTo(x, y - h * 1.5, x + w, y - h);
      c.quadraticCurveTo(x + w * 1.08, y + h * 0.4, x + w * 0.9, y + h);
      c.quadraticCurveTo(x, y + h * 0.6, x - w * 0.9, y + h);
      c.quadraticCurveTo(x - w * 1.08, y + h * 0.4, x - w, y - h);
      c.closePath();
      g.ink(c, GOLD_DEEP);
      c.beginPath();
      c.moveTo(x - w * 0.9, y - h * 0.9);
      c.quadraticCurveTo(x, y - h * 1.35, x + w * 0.9, y - h * 0.9);
      g.line(c, Math.max(1.5, h * 0.35), GOLD);
      c.beginPath();
      c.moveTo(x - w * 0.6, y - h * 0.1);
      c.lineTo(x + w * 0.6, y - h * 0.1);
      g.line(c, Math.max(1, h * 0.14), GOLD_LIGHT);
      c.beginPath();
      for (const sd of [-1, 1]) {
        if (g.earHidden(sd)) continue;
        c.moveTo(x + sd * w, y - h * 0.6);
        c.lineTo(g.earAt(sd), g.earY - h * 0.3);
      }
      g.cord(c, Math.max(1.5, h * 0.3));
    },
  },
  shades: glasses({ lens: 'wayfarer', size: 0.22, fill: 'dark', rim: 0.08 }),
  hoops: earrings('hoop', 0.2),
  bigHoops: earrings('hoop', 0.32),
  discEarrings: earrings('disc', 0.2),
  hairBow,
  headWrap,
  bandanaBand,
  sequinBand,
  flowerEar,
  flowerCrown,
  tiara,
  afroPick,
  headphones,
  durag,
  bucketHat,
  snapback,
  fedora: fedoraHat(1.62, 0.92, 0.0),
  wideBrimHat,
  beanie,
  cowboyHat,
  flatCap,
  trilby: fedoraHat(1.22, 0.72, 0.12),
  kufi,
  crown,
  pendantChain,
  boltNecklace,
  layeredNecklaces,
  beadNecklace,
  glowNecklace,
  pearls,
  pendant,
  collarChain,
  discoCollar,
  wideCollar,
  choker,
  neckBandana,
  scarf,
  boloTie,
  bowTie,
  sparkleJacket,
  leatherJacket,
  fringedVest,
  vestPocket,
  tailcoat,
  cape,
  suspenders,
  ruffleTrim,
  choirStole,
  shoulderSash,
  starBadge,
  studdedBelt,
  starBelt,
  beltBuckle,
  waistSash: sash(false),
  wovenSash: sash(true),
  cuffs,
  chainBracelet,
  studBands,
  watch,
  wideBracelet,
  flaredCuffs,
  glowBracelets,
  fringedCuffs,
  beadBracelets,
  wristbands,
  wovenBracelet,
  longGloves,
  cufflinks,
  bangles,
  hiTops,
  boots,
  platforms,
  lightUpShoes,
  sandals,
  cowboyBoots,
  twoTones,
  sneakers,
  ankleBangles,
};
