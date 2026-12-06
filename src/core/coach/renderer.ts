/**
 * Canvas 2D renderer for the coach, its stage and the "next move" strip.
 *
 * Design: a chunky, rounded figure with thick dark outlines so it reads on a
 * washed-out projector from across a room. The coach is a mirror: the user's
 * RIGHT limbs are on the screen-right side and are coral; the LEFT limbs are
 * teal. A yellow headband with trailing tails gives the head some secondary
 * motion. The background is a calm dark stage whose glow follows section
 * energy with a gentle pulse (no flashing).
 *
 * The figure's look is a pluggable style (styles.ts): 'classic' is drawn
 * here; the human-proportioned styles live in humanPainter.ts. The stage
 * (background, shadow, now / next / then strip) is shared by every style.
 *
 * The per-frame path avoids allocations (gradients are cached per resize).
 */

import { findMove } from '../choreo/moves';
import { PoseEvaluator } from './animator';
import { HumanPainter, faceDown, faceSide, humanLook } from './humanPainter';
import { loopPlan, type LoopPlan } from './loop';
import { FAR_SCALE, cameraLayout, type CameraLayout, type CameraReserve } from './cameraLayout';
import { GOLD_LINE, cueRingBox, drawCueRing, drawGoldHalo, drawPartCue, goldHaloBox, type StageGold } from './cueDraw';
import { drawSideMarks } from './sideMarks';
import { GH, GoldGear, type FigureGear } from './goldGear';
import type { CoachCue } from '../camera/cue';
import { DirtyRects, MAX_SLOTS, makeLayer } from './dirty';
import { FOOT_TOE_Y, shoeAxis } from './foot';
import { BODY, J, NUM_JOINTS, createPose, createSkeleton, solveSkeleton, type Skeleton } from './skeleton';
import { DEFAULT_COACH_BUILD, DEFAULT_COACH_STYLE, VIEW, depthScale, screenUp, type CoachBuild, type CoachStyle } from './styles';
import { lookIdOf, nullContext, scaleOf, sharedSpriteCache, spriteKey, type PieceArtist, type SpriteCache, type SpriteEntry } from './sprites';
import { M, bandQuad, blitOrDraw, blitSegment, boneMatrix, fillClippedToQuad, fillGrown, flattenSegments, frameMatrix, qFigure, segBucket, segLength, spriteEllipse, spriteLine, spritePanel, spriteRing } from './spriteParts';

export const COLORS = {
  bg0: '#0f0d17',
  bg1: '#1b1430',
  floor: '#211a36',
  outline: '#120e1f',
  body: '#f7f3ff',
  shorts: '#8a6cff',
  right: '#ff5c8a',
  rightDark: '#c23462',
  rightLight: '#ffd0dc',
  left: '#33dcb4',
  leftDark: '#16967a',
  leftLight: '#c6fff0',
  band: '#ffd84a',
  ink: '#f7f4ff',
  muted: '#b5aed0',
  panel: 'rgba(30, 26, 44, 0.82)',
  panelLine: '#3a3452',
} as const;


/** Widths in figure units. */
/** How far the feet and their shadow reach below the floor line (× scale). */
// With the eye-height camera (styles.ts VIEW) a foot stepped toward the viewer
// lands up to ~0.1 below the floor line (lunges); most moves stay within 0.07.
const FEET_BELOW_FLOOR = 0.09;

const FONT_STACK = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

/**
 * Fit one line of text into maxW: shrink the font from `size` down to
 * `size * floor`, then (if still too wide) cut it with an ellipsis. Measures
 * at the whole-pixel size that is drawn and keeps a small margin (4%).
 */
export function fitText(
  c: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  size: number,
  weight: number,
  floor: number,
  font: string,
): { size: number; text: string } {
  const limit = Math.max(1, maxW * 0.96);
  const measure = (t: string, s: number) => {
    c.font = `${weight} ${s}px ${font}`;
    return c.measureText(t).width;
  };
  let s = Math.max(1, Math.round(size));
  let w = measure(text, s);
  if (w <= limit) return { size: s, text };
  const min = Math.max(1, Math.round(size * floor));
  s = Math.max(min, Math.floor((s * limit) / w));
  w = measure(text, s);
  while (w > limit && s > min) w = measure(text, --s);
  if (w <= limit) return { size: s, text };
  // Still too wide at the floor: ellipsize.
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(text.slice(0, mid).trimEnd() + '…', s) <= limit) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0) return { size: s, text: text.slice(0, lo).trimEnd() + '…' };
  // Not even the ellipsis fits: nothing (rather than drawing past the box).
  return { size: s, text: measure('…', s) <= limit ? '…' : '' };
}

// Card layout rules (both renderers): what they place is placed by these sizes, not per-layout constants.

/** A text line's ink above / below its baseline (× font size): capitals, ascenders, descenders (bold system-ui, a little generous). */
export const TEXT_ASCENT = 0.78;
export const TEXT_DESCENT = 0.24;
/** Least room between two things in a card (× stage height). */
export const CARD_GAP = 0.005;
/** Smallest text (× stage height): fitting ellipsizes rather than shrink below it. */
export const MIN_TEXT = 0.013;
/** Least room between a card's text and its edge (× stage height). */
export const CARD_INSET = 0.007;
/**
 * The widest line of any name the app makes laid out on its best one, two or three lines (fitName; "Shimmy Down +"
 * / "Hammer Stomp" ... : "Hammer Stomp", 9.05 em), in em at weight 900; stripLayout.test.ts checks every name.
 */
export const NAME_EM = 9.1;
/** Smallest text size (px) on a stage `H` high. */
export function minText(H: number): number {
  return Math.ceil(H * MIN_TEXT);
}
/** The width a name's column needs for every name to fit whole at MIN_TEXT (fitName keeps 4% of it free). */
export function nameColumn(H: number): number {
  return (NAME_EM * minText(H)) / 0.96;
}
/** The smallest P1 / P2 chip (its size; the "P1" in it is 0.72 of that): its letters MIN_TEXT. */
export function minChip(H: number): number {
  return minText(H) / 0.72;
}
/** The middle of a text line's ink (baseline `y`, drawn at `size` rounded as fitText draws it). */
export function inkCentre(y: number, size: number): number {
  return y + (Math.round(size) * (TEXT_DESCENT - TEXT_ASCENT)) / 2;
}
/** Width of the beat-countdown dots a progress bar of height h draws at its right end: four dots of radius h / 2, three radii apart. */
export function dotsWidth(h: number): number {
  return h * 5.5;
}
/** The countdown dots' size in a label row `rowW` wide: a bar of `barH`'s, or smaller, to leave "NOW" its room at MIN_TEXT (weight 800). */
export function rowDots(c: CanvasRenderingContext2D, barH: number, rowW: number, H: number, gap: number, font: string): number {
  c.font = `800 ${minText(H)}px ${font}`;
  return Math.max(0, Math.min(barH, (rowW - c.measureText('NOW').width / 0.96 - gap - 1) / 5.5));
}
/** Baseline to baseline of a name's lines at `size` (`k` × size as designed, but the lines' ink never closer than CARD_GAP). */
export function lineStep(size: number, H: number, k: number): number {
  return Math.max(size * k, size * (TEXT_ASCENT + TEXT_DESCENT) + H * CARD_GAP);
}
/** The shrink floor (× size) fitText gets for text of `size` on a stage `H` high: `floor`, but never below MIN_TEXT. */
export function textFloor(size: number, H: number, floor: number): number {
  const min = Math.ceil(H * MIN_TEXT);
  return size <= min ? 1 : Math.max(floor, min / size);
}

// A move's name in its box (both renderers, every card): fitName.

/** The words a name's parts are joined with ("Back Tap · freestyle swim", "Gallop + Lasso"): a line may end with one, never start with one. */
const NAME_SEPS = new Set(['·', '+']);
/** Most lines a name is laid out on. */
const NAME_LINES = 3;
/** How much larger (×) breaking a word after its hyphen must make a name's text to be worth it. */
const HYPHEN_GAIN = 1.25;

/** A name's pieces: its words, a hyphenated word cut after each hyphen ("Hands-", "in-", "Pockets"); `sp[i]`: a space follows piece i. */
function namePieces(text: string): { pieces: string[]; sp: boolean[] } {
  const pieces: string[] = [];
  const sp: boolean[] = [];
  for (const word of text.split(' ')) {
    const parts = word.split(/(?<=[^\s-]-)(?=[^\s-])/);
    parts.forEach((x, i) => {
      pieces.push(x);
      sp.push(i === parts.length - 1);
    });
  }
  return { pieces, sp };
}

/** The ways to break a name's pieces into `n` lines: the piece each later line starts with (never a separator). */
function nameCuts(pieces: readonly string[], n: number): number[][] {
  if (n === 1) return [[]];
  const out: number[][] = [];
  for (let i = 1; i < pieces.length; i++) {
    if (NAME_SEPS.has(pieces[i])) continue;
    if (n === 2) out.push([i]);
    else for (let j = i + 1; j < pieces.length; j++) if (!NAME_SEPS.has(pieces[j])) out.push([i, j]);
  }
  return out;
}

/** The widest line of pieces (widths `ww`; a space `space` wide after those `sp` marks) broken before the pieces in `cut`. */
function widestLine(ww: readonly number[], sp: readonly boolean[], space: number, cut: readonly number[]): number {
  let max = 0;
  for (let l = 0; l <= cut.length; l++) {
    const a = l ? cut[l - 1] : 0, b = l < cut.length ? cut[l] : ww.length;
    let w = 0;
    for (let i = a; i < b; i++) w += ww[i] + (i < b - 1 && sp[i] ? space : 0);
    if (w > max) max = w;
  }
  return max;
}

/** A name's widest line on its best one, two and three lines (Infinity: it can't break that often); `measure`: a piece's width. */
export function nameWidths(text: string, measure: (piece: string) => number): number[] {
  const { pieces, sp } = namePieces(text);
  const ww = pieces.map(measure);
  const space = measure(' ');
  const out: number[] = [];
  for (let n = 1; n <= NAME_LINES; n++) out.push(Math.min(Infinity, ...nameCuts(pieces, n).map((c) => widestLine(ww, sp, space, c))));
  return out;
}

export interface NameFit {
  /** Font size (px, whole) and the lines, all at that size. */
  size: number;
  lines: string[];
  /** Baseline to baseline (lineStep), and the lines' ink from the first's top to the last's bottom. */
  step: number;
  ink: number;
}

/**
 * Lay a name out in its box: `maxW` wide (less the 4% fitText keeps), `roomH` of height for its lines' ink. On one,
 * two or three lines (breaking at spaces, never before a " · " / " + " separator; after a hyphen only when that
 * makes the text a quarter larger, HYPHEN_GAIN, or nothing else fits at MIN_TEXT), all at one size: the largest whole size up to `size` at which the widest line
 * and the lines' ink fit; at equal sizes fewer lines, then fewer hyphen breaks, then more breaks after separators,
 * then the most even lines. A name that fits at `size` on one line is that line, as before. It shrinks as far as MIN_TEXT of the stage height `H`; past that (last resort) it is laid out at MIN_TEXT
 * on as many lines as the room holds and the drawing ellipsizes what is still too wide (fitText).
 * `k`: the line step (× size, lineStep).
 */
export function fitName(c: CanvasRenderingContext2D, text: string, maxW: number, size: number, roomH: number, H: number, k: number, weight: number, font: string): NameFit {
  const limit = Math.max(1, maxW * 0.96);
  const s0 = Math.max(1, Math.round(size));
  const min = Math.min(s0, Math.ceil(H * MIN_TEXT));
  const { pieces, sp } = namePieces(text);
  const ink = (z: number, n: number) => (n - 1) * lineStep(z, H, k) + z * (TEXT_ASCENT + TEXT_DESCENT);
  // The largest whole size whose n lines' ink fits the room.
  const tall = (n: number) => {
    let z = Math.floor(Math.min(roomH / ((n - 1) * k + TEXT_ASCENT + TEXT_DESCENT), (roomH - (n - 1) * H * CARD_GAP) / (n * (TEXT_ASCENT + TEXT_DESCENT))));
    while (z > 0 && ink(z, n) > roomH + 1e-9) z--;
    return Math.max(0, z);
  };
  c.font = `${weight} ${s0}px ${font}`;
  const ww = pieces.map((w) => c.measureText(w).width);
  const space = c.measureText(' ').width;
  type Pick = { z: number; n: number; hy: number; seps: number; w: number; cut: number[] };
  const none: Pick = { z: -1, n: 0, hy: 0, seps: 0, w: Infinity, cut: [] };
  // The best with breaks at spaces only, and with breaks after hyphens too.
  const picks: Pick[] = [];
  for (const hyphens of [false, true]) {
    let best = none;
    for (let n = 1; n <= Math.min(NAME_LINES, pieces.length); n++) {
      const zh = Math.min(s0, tall(n));
      for (const cut of nameCuts(pieces, n)) {
        let seps = 0, hy = 0;
        for (const i of cut) {
          if (!sp[i - 1]) hy++;
          else if (NAME_SEPS.has(pieces[i - 1])) seps++;
        }
        if (hy && !hyphens) continue;
        const w = widestLine(ww, sp, space, cut);
        const z = Math.min(zh, w <= limit ? s0 : Math.floor((s0 * limit) / w));
        const b = best;
        const better = z !== b.z ? z > b.z : n !== b.n ? n < b.n : hy !== b.hy ? hy < b.hy : seps !== b.seps ? seps > b.seps : w < b.w;
        if (better) best = { z, n, hy, seps, w, cut };
      }
    }
    picks.push(best);
  }
  // A word broken after its hyphen only for text a quarter larger, or to keep the name whole at all.
  const best = picks[1].z >= HYPHEN_GAIN * picks[0].z || (picks[0].z < min && picks[1].z > picks[0].z) ? picks[1] : picks[0];
  const linesOf = (cut: readonly number[]) =>
    [0, ...cut].map((a, l) => {
      const b = l < cut.length ? cut[l] : pieces.length;
      let t = '';
      for (let i = a; i < b; i++) t += pieces[i] + (i < b - 1 && sp[i] ? ' ' : '');
      return t;
    });
  let lines = linesOf(best.cut);
  let z = best.z;
  // Measured as drawn (whole sizes; real fonts don't scale exactly).
  const fits = (s: number) => {
    c.font = `${weight} ${s}px ${font}`;
    return lines.every((l) => c.measureText(l).width <= limit);
  };
  while (z >= min && !fits(z)) z--;
  if (z < min) {
    // Last resort: MIN_TEXT on as many lines as the room holds (at least one), the most even ones.
    z = min;
    let n = 1;
    while (n < Math.min(NAME_LINES, pieces.length) && ink(z, n + 1) <= roomH) n++;
    let cut: number[] = [];
    let w = Infinity;
    for (const c2 of nameCuts(pieces, n)) {
      const x = widestLine(ww, sp, space, c2);
      if (x < w) [w, cut] = [x, c2];
    }
    lines = linesOf(cut);
  }
  return { size: z, lines, step: lineStep(z, H, k), ink: ink(z, lines.length) };
}

/** The first baseline of a fitted name centred on `centre`, its ink kept within [top, bottom] (from the top when it can't be). */
export function nameBaseline(f: NameFit, centre: number, top: number, bottom: number): number {
  return Math.max(top, Math.min(bottom - f.ink, centre - f.ink / 2)) + TEXT_ASCENT * f.size;
}

/**
 * Where a card's figure and text go: the figure `figW` wide on the left and the text beside it (`side`: the card
 * width the text column loses besides the figure), or, where that column would be narrower than a name's
 * (nameColumn), the figure across the card's top and the text under it, the card's width less `pad2`: the text part
 * as tall as its label and three lines at MIN_TEXT need (`head`: its label's ink and the gap under it, with the
 * margins); no figure where the card has no room above that for one (H × 0.06).
 */
export function cardBox(x: number, y: number, w: number, h: number, figW: number, side: number, pad2: number, H: number, head: number) {
  if (figW <= 0 || w - figW - side >= nameColumn(H)) return { above: false, y, figW, figH: h, tx: x + figW + side - pad2 / 2, tw: w - figW - side, ty: y, th: h };
  const min = minText(H);
  const textH = head + (TEXT_ASCENT + TEXT_DESCENT) * min + 2 * lineStep(min, H, 1.15);
  const figH = h - textH >= H * 0.06 ? h - textH : 0;
  return { above: true, y, figW: figH > 0 ? w - 4 : 0, figH, tx: x + pad2 / 2, tw: w - pad2, ty: y + figH, th: h - figH };
}

/** fitName, cached (the strip is laid out every frame it changes; a card's box is the same from move to move). */
export class NameFitter {
  private cache = new Map<string, NameFit>();
  constructor(private font: string) {}
  fit(c: CanvasRenderingContext2D, text: string, maxW: number, size: number, roomH: number, H: number, k: number, weight: number): NameFit {
    const key = `${text}|${maxW.toFixed(1)}|${size.toFixed(2)}|${roomH.toFixed(2)}|${H}|${k}|${weight}`;
    let f = this.cache.get(key);
    if (f) return f;
    f = fitName(c, text, maxW, size, roomH, H, k, weight, this.font);
    if (this.cache.size > 400) this.cache.clear();
    this.cache.set(key, f);
    return f;
  }
  private labels = new Map<string, { size: number; text: string }>();
  label(c: CanvasRenderingContext2D, parts: readonly string[], sep: string, maxW: number, size: number, H: number, weight: number): { size: number; text: string } {
    const key = `${parts.join('\u0001')}|${sep}|${maxW.toFixed(1)}|${size.toFixed(2)}|${H}|${weight}`;
    let f = this.labels.get(key);
    if (f) return f;
    f = fitLabel(c, parts, sep, maxW, size, H, weight, this.font);
    if (this.labels.size > 200) this.labels.clear();
    this.labels.set(key, f);
    return f;
  }
}

/**
 * A label in `maxW` (NOW · POP, NOW · SONG COMBO · SWAP ROLES, NEXT): `parts` joined by `sep`, shrunk as far as
 * MIN_TEXT; where it still doesn't fit, its last parts dropped (the first, "NOW", kept). Never an ellipsis: what
 * can't fit even alone at MIN_TEXT isn't drawn ('').
 */
export function fitLabel(c: CanvasRenderingContext2D, parts: readonly string[], sep: string, maxW: number, size: number, H: number, weight: number, font: string): { size: number; text: string } {
  const min = minText(H);
  for (let k = parts.length; k > 0; k--) {
    const text = parts.slice(0, k).join(sep);
    const f = fitText(c, text, maxW, size, weight, Math.round(size) <= min ? 1 : min / size, font);
    if (f.text === text) return f;
  }
  return { size: Math.min(Math.round(size), min), text: '' };
}

const W_NECK = 0.055;

/**
 * Classic build per version. The female one is the original figure (pinched
 * waist, short shorts, headband with trailing tails); the male one is broader
 * across the shoulders, straighter, with thicker limbs, long shorts, a short
 * flat-top crop under a sweatband and a jersey stripe.
 */
interface ClassicBuild {
  upper: number;
  fore: number;
  thigh: number;
  shin: number;
  /** Extra shoulder width past the shoulder joints (units). */
  shoulderOut: number;
  /** Waist half-width as a fraction of the shoulder line (smaller = more pinched). */
  waist: number;
  capR: number;
  /** How far the shorts reach down the thigh (0..1). */
  shorts: number;
  male: boolean;
}
const CLASSIC: Record<CoachBuild, ClassicBuild> = {
  female: { upper: 0.06, fore: 0.054, thigh: 0.08, shin: 0.066, shoulderOut: 0, waist: 0.36, capR: 0.045, shorts: 0.3, male: false },
  male: { upper: 0.07, fore: 0.062, thigh: 0.086, shin: 0.071, shoulderOut: 0.03, waist: 0.47, capR: 0.054, shorts: 0.62, male: true },
};
const W_FOOT = 0.054;
/** Shoe axis scratch (foot.ts shoeAxis). */
const SHOE_AX = new Float64Array(3);
/** Hand ghost trail (VIEW.ghost): samples and the time they span. */
const GHOST_N = 14;
const GHOST_SEC = 0.45;
const GHOST_CHUNKS = 4;
/** Ghost: screen height per unit of depth (toward the viewer = lower). */
const GHOST_RISE = 0.6;
const OUTLINE = 0.014;

// Sprite mode (classic): bar width ids, piece kinds / artist ids, scratch.
const W_UPPER = 0; // + 1 = forearm
const W_THIGH = 2; // + 1 = shin
const W_NECK_ID = 4;
const W_SHORTS = 5;
const KC_BAR = 32;
const KC_HAND = 33;
const KC_SHOE = 34;
const KC_PIECE = 35;
const PC_BAR = 1;
const PC_HAND = 2;
const PC_SHOE = 3;
const PC_CAP = 4;
const PC_HEAD = 5;
const PC_BAND = 6;
const PC_HAIR = 7;
const PC_SMILE = 8;
const PC_BROW = 9;
const PC_MITT = 10;
const CHEST_CMDS = new Float64Array(18);
const BAND_Q = new Float64Array(8);

/**
 * How much the forearm el -> ha points at the viewer (0..1): 0 up to 35 %
 * of its length toward the camera, 1 from 90 %. Drives the foreshortened
 * pointing hand in every look.
 */
export function towardViewer(p: Float64Array, el: number, ha: number): number {
  const dx = p[ha * 3] - p[el * 3], dy = p[ha * 3 + 1] - p[el * 3 + 1], dz = p[ha * 3 + 2] - p[el * 3 + 2];
  const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  const t = (dz / l - 0.35) / 0.55;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Small index of a classic colour for sprite keys. */
function classicColor(c: string): number {
  switch (c) {
    case COLORS.left:
      return 1;
    case COLORS.right:
      return 2;
    case COLORS.body:
      return 3;
    case COLORS.shorts:
      return 4;
    case COLORS.leftDark:
      return 5;
    case COLORS.rightDark:
      return 6;
    default:
      return 0;
  }
}

export interface FigureOptions {
  /** Simplified drawing for thumbnails (no face, thinner outline). */
  mini?: boolean;
  /** Floor shadow. */
  shadow?: boolean;
  alpha?: number;
}

/**
 * Draws a solved skeleton. Holds per-figure state (headband tails), so use one
 * painter per on-screen figure.
 */
export class FigurePainter implements PieceArtist {
  /** Look of the figure; 'classic' is the original cartoon. */
  style: CoachStyle = DEFAULT_COACH_STYLE;
  /** Female or male version of the look. */
  build: CoachBuild = DEFAULT_COACH_BUILD;
  /**
   * Sprite mode (the lighter graphics tiers): compose the figure from this
   * cache's pre-drawn pieces (sprites.ts). null = draw paths (Full). Needs an
   * identity transform on the target context.
   */
  sprites: SpriteCache | null = null;
  /**
   * Sprite mode: px per unit at which this figure's sprites are made (0 = its
   * draw scale). The duo sets its layout scale, so depth changes during
   * partner moves only change the blit scale, not the sprites.
   */
  spriteRef = 0;
  private mini = false;
  // Look id for sprite keys (cached per style / build / tint).
  private lkStyle: CoachStyle | null = null;
  private lkBuild: CoachBuild | null = null;
  private lkTint: { top: string; hood: string } | null = null;
  private lkId = 0;
  // Parameters of the classic piece being drawn into the cache.
  private pcW = 0;
  private pcColor = '#000';
  private pcLight = '#fff';
  private pcPass = 0;
  private pcLen = 0;
  private pcR = 1;
  private pcOl = 1;
  private pcOpen = 0;
  private pcForm = 0;
  private pcSide = 0;
  private pcAux = 0;
  private pcTw = 0;
  /**
   * Recolour the top (two-player identity): the classic torso, or the human
   * looks' shirt (+ hood). null = the look's own colours.
   */
  tint: { top: string; hood: string } | null = null;
  /** A gold section's outfit (goldGear.ts), drawn between the body parts; null = none. */
  gear: FigureGear | null = null;
  private tintedLook: { key: string; look: ReturnType<typeof humanLook> } | null = null;
  private human: HumanPainter | null = null;
  private readonly px = new Float64Array(NUM_JOINTS * 2);
  private readonly ps = new Float64Array(NUM_JOINTS);
  private readonly order = new Int8Array(6);
  private readonly zkey = new Float64Array(6);
  /** The figure being drawn: solved joints and turn (shoes). */
  private figP: Float64Array = new Float64Array(NUM_JOINTS * 3);
  private figSpin = 0;
  private readonly wide = new Float64Array(8);
  private sk3: Float64Array | null = null;
  // Headband tail state (spring).
  private tailA = 0;
  private tailV = 0;
  private lastHx = NaN;
  private lastHy = NaN;
  private lastT = NaN;
  // Hand ghost trail (ring buffer: [rx, ry, lx, ly] per sample, figure units).
  private readonly ghP = new Float64Array(GHOST_N * 4);
  private readonly ghZ = new Float64Array(GHOST_N * 2);
  private ghHead = 0;
  private ghN = 0;
  private ghT = NaN;

  /** Project the skeleton for a figure standing at (cx, floorY) with `scale` px per unit. */
  project(sk: Skeleton, cx: number, floorY: number, scale: number): void {
    const p = sk.p;
    for (let j = 0; j < NUM_JOINTS; j++) {
      const x = p[j * 3], y = p[j * 3 + 1], z = p[j * 3 + 2];
      const s = depthScale(z);
      this.ps[j] = s;
      this.px[j * 2] = cx + x * s * scale;
      this.px[j * 2 + 1] = floorY - screenUp(y, z, s) * scale;
    }
  }

  /**
   * Screen box (x0, y0, x1, y1 into out[o..o+3]) that draw() with the same
   * arguments stays inside: the projected joints plus room for the look's
   * outlines, hair, hands, feet and floor shadow. For dirty-rectangle redraws.
   */
  bounds(sk: Skeleton, cx: number, floorY: number, scale: number, out: Float64Array, o = 0): void {
    this.project(sk, cx, floorY, scale);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, smax = 1;
    for (let j = 0; j < NUM_JOINTS; j++) {
      const x = this.px[j * 2], y = this.px[j * 2 + 1];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (this.ps[j] > smax) smax = this.ps[j];
    }
    const m = ((this.style === 'classic' ? 0.24 : 0.27) + (this.gear?.margin ?? 0)) * scale * smax + 4;
    out[o] = x0 - m;
    out[o + 1] = y0 - m;
    out[o + 2] = x1 + m;
    // The floor shadow sits a little below the floor line.
    out[o + 3] = Math.max(y1 + m, floorY + 0.06 * scale);
  }

  /** Screen position of joint j after project(). */
  jx(j: number): number {
    return this.px[j * 2];
  }
  jy(j: number): number {
    return this.px[j * 2 + 1];
  }

  draw(ctx: CanvasRenderingContext2D, sk: Skeleton, cx: number, floorY: number, scale: number, t: number, o: FigureOptions = {}): void {
    this.project(sk, cx, floorY, scale);
    this.sk3 = sk.p;
    const mini = !!o.mini;
    this.mini = mini;
    if (this.style !== 'classic') {
      const look = this.lookNow();
      if (!this.human) this.human = new HumanPainter(look);
      else if (this.human.look !== look) this.human.setLook(look);
      this.human.sprites = this.sprites;
      if (this.sprites) {
        this.human.spriteLook = this.lookKey();
        this.human.spriteRef = this.spriteRef;
      }
      ctx.save();
      if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (o.shadow !== false) this.shadow(ctx, sk, cx, floorY, scale);
    if (!mini) this.ghost(ctx, sk, cx, floorY, scale, t);
      if (!mini) this.ghost(ctx, sk, cx, floorY, scale, t);
      const gear = mini ? null : this.gear;
      if (gear) gear.begin(sk, this.px, this.ps, cx, floorY, scale, this.style, this.build, look, !!this.sprites);
      this.human.gear = gear;
      this.human.draw(ctx, sk, this.px, this.ps, cx, floorY, scale, t, mini);
      ctx.restore();
      return;
    }
    const ol = (mini ? OUTLINE * 0.8 : OUTLINE) * scale;
    ctx.save();
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (o.shadow !== false) this.shadow(ctx, sk, cx, floorY, scale);

    // Draw order: 0 legL, 1 legR, 2 torso, 3 head, 4 armL, 5 armR.
    const p = sk.p;
    this.figP = p;
    this.figSpin = sk.spin;
    const zArm = (e: number, h: number) => (p[e * 3 + 2] + p[h * 3 + 2]) * 0.5;
    const zLeg = (k: number, a: number) => (p[k * 3 + 2] + p[a * 3 + 2]) * 0.5;
    const zk = this.zkey;
    const lz = zLeg(J.KN_L, J.AN_L), rz = zLeg(J.KN_R, J.AN_R);
    zk[0] = lz > 0.1 ? 0.15 + lz : -1 + lz;
    zk[1] = rz > 0.1 ? 0.15 + rz : -1 + rz;
    zk[2] = 0;
    zk[3] = 0.05;
    const al = zArm(J.EL_L, J.HA_L), ar = zArm(J.EL_R, J.HA_R);
    zk[4] = al < -0.04 ? -0.5 + al : 0.5 + al;
    zk[5] = ar < -0.04 ? -0.5 + ar : 0.5 + ar;
    const ord = this.order;
    for (let i = 0; i < 6; i++) ord[i] = i;
    for (let i = 1; i < 6; i++) {
      const v = ord[i];
      let j = i - 1;
      while (j >= 0 && zk[ord[j]] > zk[v]) {
        ord[j + 1] = ord[j];
        j--;
      }
      ord[j + 1] = v;
    }
    const gear = mini ? null : this.gear;
    if (gear) {
      gear.begin(sk, this.px, this.ps, cx, floorY, scale, this.style, this.build, null, !!this.sprites);
      gear.at(ctx, GH.BACK);
    }
    for (let i = 0; i < 6; i++) {
      switch (ord[i]) {
        case 0:
          this.leg(ctx, J.HIP_L, J.KN_L, J.AN_L, J.TOE_L, COLORS.left, COLORS.leftDark, scale, ol);
          break;
        case 1:
          this.leg(ctx, J.HIP_R, J.KN_R, J.AN_R, J.TOE_R, COLORS.right, COLORS.rightDark, scale, ol);
          break;
        case 2:
          this.torso(ctx, scale, ol);
          break;
        case 3:
          this.head(ctx, scale, ol, t, mini);
          break;
        case 4:
          this.arm(ctx, J.SH_L, J.EL_L, J.HA_L, COLORS.left, COLORS.leftLight, sk.handL, scale, ol, sk.formL);
          break;
        case 5:
          this.arm(ctx, J.SH_R, J.EL_R, J.HA_R, COLORS.right, COLORS.rightLight, sk.handR, scale, ol, sk.formR);
          break;
      }
      // Classic part ids are the gear's hooks (goldGear.ts GH).
      if (gear) gear.at(ctx, ord[i]);
    }
    ctx.restore();
  }

  /**
   * Redraw one forearm + hand over whatever was drawn since this figure's
   * last draw() (same projection): a partner's arm hooked through yours
   * (elbow swing) passes in front of your upper arm although the partner's
   * body is behind you. side: 1 = right, -1 = left.
   */
  redrawForearm(ctx: CanvasRenderingContext2D, sk: Skeleton, side: 1 | -1, scale: number, alpha = 1): void {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (this.style !== 'classic' && this.human) {
      this.human.redrawForearm(ctx, sk, side);
      ctx.restore();
      return;
    }
    const ol = OUTLINE * scale;
    const el = side === 1 ? J.EL_R : J.EL_L, ha = side === 1 ? J.HA_R : J.HA_L;
    const col = side === 1 ? COLORS.right : COLORS.left, light = side === 1 ? COLORS.rightLight : COLORS.leftLight;
    const px = this.px, w = CLASSIC[this.build].fore * ((this.ps[el] + this.ps[ha]) * 0.5) * scale;
    if (this.sprites) {
      this.mini = false;
      const pm = (this.ps[el] + this.ps[ha]) * 0.5;
      for (let pass = 0; pass < 2; pass++) this.barC(ctx, px[el * 2], px[el * 2 + 1], px[ha * 2], px[ha * 2 + 1], pm, CLASSIC[this.build].fore, W_UPPER + 1, col, pass, scale, ol);
      const open = side === 1 ? sk.handR : sk.handL;
      this.pcLight = light;
      this.pcOpen = Math.round(Math.max(0, Math.min(1, open)) * 16) / 16;
      this.pieceC(ctx, PC_MITT, side === 1 ? 1 : 0, this.ps[ha], scale, ol, 1, 0, 0, 1, 0, 0, px[ha * 2], px[ha * 2 + 1], Math.round(this.pcOpen * 16));
      ctx.restore();
      return;
    }
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass === 0 ? COLORS.outline : col;
      ctx.lineWidth = w + (pass === 0 ? ol * 2 : 0);
      ctx.beginPath();
      ctx.moveTo(px[el * 2], px[el * 2 + 1]);
      ctx.lineTo(px[ha * 2], px[ha * 2 + 1]);
      ctx.stroke();
    }
    const open = side === 1 ? sk.handR : sk.handL;
    const r = BODY.handR * this.ps[ha] * scale * (0.92 + 0.22 * Math.max(0, Math.min(1, open)));
    ctx.fillStyle = light;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = ol * 1.6;
    ctx.beginPath();
    ctx.arc(px[ha * 2], px[ha * 2 + 1], r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** The human look for the current style / build / tint (cached, so the per-frame path allocates nothing). */
  private lookNow(): ReturnType<typeof humanLook> {
    const base = humanLook(this.style as 'human' | 'sticker', this.build);
    if (!this.tint) return base;
    const key = `${this.style}|${this.build}|${this.tint.top}|${this.tint.hood}`;
    if (this.tintedLook?.key !== key) this.tintedLook = { key, look: { ...base, top: this.tint.top, ...(base.hood ? { hood: this.tint.hood } : {}) } };
    return this.tintedLook.look;
  }

  /**
   * Motion cue (VIEW.ghost, off by default): a faint fading trail of each
   * hand over the last GHOST_SEC, behind the figure, so a circle the flat
   * figure collapses to a line (a lasso overhead, stirring at the waist)
   * shows as a loop. Positions are kept in figure units relative to the
   * figure's floor point, so travel and resizes don't smear it. Call after
   * project(); t = seconds (monotonic while dancing).
   */
  private ghost(ctx: CanvasRenderingContext2D, sk: Skeleton, cx: number, floorY: number, scale: number, t: number): void {
    if (!VIEW.ghost) return;
    this.recordHands(sk, cx, floorY, scale, t);
    const n = this.ghN;
    if (n < 3) return;
    const g = this.ghP;
    const a0 = ctx.globalAlpha;
    ctx.lineCap = 'round';
    for (let h = 0; h < 2; h++) {
      // Skip a hand that hardly moved (no cue for small jitters).
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < n; i++) {
        const k = (this.ghHead - 1 - i + GHOST_N) % GHOST_N;
        const o = (k * 2 + h) * 2;
        const y = g[o + 1] - this.ghZ[k * 2 + h] * GHOST_RISE;
        x0 = Math.min(x0, g[o]); x1 = Math.max(x1, g[o]);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (Math.max(x1 - x0, y1 - y0) < 0.1) continue;
      ctx.strokeStyle = h === 0 ? COLORS.rightLight : COLORS.leftLight;
      ctx.lineWidth = 0.02 * scale;
      // Depth shown as height (a view from above), relative to the hand's
      // depth now, so the newest point sits on the hand: a horizontal
      // circle draws as an open ellipse instead of a line.
      const zNow = this.ghZ[(((this.ghHead - 1 + GHOST_N) % GHOST_N) * 2) + h];
      // Fading: a few chunks, each one path (no overlapping round caps).
      for (let c = 0; c < GHOST_CHUNKS; c++) {
        const i0 = Math.floor((c * (n - 1)) / GHOST_CHUNKS), i1 = Math.floor(((c + 1) * (n - 1)) / GHOST_CHUNKS);
        if (i1 <= i0) continue;
        ctx.globalAlpha = a0 * 0.4 * (1 - c / GHOST_CHUNKS);
        ctx.beginPath();
        for (let i = i0; i <= i1; i++) {
          const k = (this.ghHead - 1 - i + GHOST_N) % GHOST_N;
          const o = (k * 2 + h) * 2;
          const y = floorY - (g[o + 1] - (this.ghZ[k * 2 + h] - zNow) * GHOST_RISE) * scale;
          if (i === i0) ctx.moveTo(cx + g[o] * scale, y);
          else ctx.lineTo(cx + g[o] * scale, y);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = a0;
  }

  /** Remember the projected hands (at most every GHOST_SEC / GHOST_N s); a jump back in time or a long gap restarts the trail. */
  recordHands(sk: Skeleton, cx: number, floorY: number, scale: number, t: number): void {
    const dt = t - this.ghT;
    if (!(dt >= 0) || dt > 0.5) this.ghN = 0;
    else if (dt < GHOST_SEC / GHOST_N) return;
    this.ghT = t;
    const o = this.ghHead * 4, g = this.ghP, px = this.px;
    g[o] = (px[J.HA_R * 2] - cx) / scale;
    g[o + 1] = (floorY - px[J.HA_R * 2 + 1]) / scale;
    g[o + 2] = (px[J.HA_L * 2] - cx) / scale;
    g[o + 3] = (floorY - px[J.HA_L * 2 + 1]) / scale;
    const p = sk.p;
    this.ghZ[this.ghHead * 2] = p[J.HA_R * 3 + 2];
    this.ghZ[this.ghHead * 2 + 1] = p[J.HA_L * 3 + 2];
    this.ghHead = (this.ghHead + 1) % GHOST_N;
    if (this.ghN < GHOST_N) this.ghN++;
  }

  private shadow(ctx: CanvasRenderingContext2D, sk: Skeleton, cx: number, floorY: number, scale: number): void {
    const air = sk.air;
    const p = sk.p;
    const spread = Math.abs(p[J.AN_R * 3] - p[J.AN_L * 3]);
    const k = Math.max(0.35, 1 - air * 3.2);
    const feet = VIEW.feet;
    // The body's soft pool (fainter when each foot also casts its own spot).
    const mz = (p[J.AN_L * 3 + 2] + p[J.AN_R * 3 + 2]) * 0.5;
    const ms = depthScale(mz);
    this.ellipse(ctx, cx + (p[J.AN_L * 3] + p[J.AN_R * 3]) * 0.5 * ms * scale, floorY - (screenUp(0, mz, ms) - 0.01) * scale, (0.2 + spread * 0.5) * k * scale, 0.035 * k * scale, (feet ? 0.32 : 0.55) * k);
    if (!feet) return;
    // A contact spot under each foot, on the floor where the foot is: it moves
    // up / down the screen with the foot's depth (a step toward the viewer
    // lands lower) and shrinks and fades as the foot lifts, so a lifted foot
    // and a foot stepped back (both higher on screen) read differently.
    for (let s = 0; s < 2; s++) {
      const an = s === 0 ? J.AN_R : J.AN_L, to = s === 0 ? J.TOE_R : J.TOE_L;
      const fx = (p[an * 3] + p[to * 3]) * 0.5, fz = (p[an * 3 + 2] + p[to * 3 + 2]) * 0.5;
      const lift = Math.max(0, Math.min(p[an * 3 + 1] - BODY.ankleY, p[to * 3 + 1] - FOOT_TOE_Y));
      const f = Math.max(0, 1 - lift * 3.5);
      if (f <= 0.05) continue;
      const fs = depthScale(fz);
      const r = (0.62 + 0.38 * f) * fs * scale;
      this.ellipse(ctx, cx + fx * fs * scale, floorY - (screenUp(0, fz, fs) - 0.01) * scale, 0.085 * r, 0.026 * r, 0.75 * f * f);
    }
  }

  /** One shadow ellipse (path or sprite) at alpha `a` × the current alpha. */
  private ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, a: number): void {
    const a0 = ctx.globalAlpha;
    ctx.globalAlpha = a0 * a;
    if (this.sprites) spriteEllipse(this.sprites, ctx, '#05040a', 1, 0, 0, 1, 0, 0, x, y, rx, ry, 0);
    else {
      ctx.fillStyle = '#05040a';
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = a0;
  }

  private seg2(ctx: CanvasRenderingContext2D, a: number, b: number, c: number, w1: number, w2: number, color: string, ol: number, scale: number, wid = 0): void {
    if (this.sprites) {
      this.seg2S(ctx, a, b, c, w1, w2, wid, color, ol, scale);
      return;
    }
    const px = this.px, ps = this.ps;
    const s1 = (ps[a] + ps[b]) * 0.5 * scale;
    const s2 = (ps[b] + ps[c]) * 0.5 * scale;
    // Outline pass for the whole chain, then fills (no seam at the joint).
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = w1 * s1 + ol * 2;
    ctx.beginPath();
    ctx.moveTo(px[a * 2], px[a * 2 + 1]);
    ctx.lineTo(px[b * 2], px[b * 2 + 1]);
    ctx.stroke();
    ctx.lineWidth = w2 * s2 + ol * 2;
    ctx.beginPath();
    ctx.moveTo(px[b * 2], px[b * 2 + 1]);
    ctx.lineTo(px[c * 2], px[c * 2 + 1]);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = w1 * s1;
    ctx.beginPath();
    ctx.moveTo(px[a * 2], px[a * 2 + 1]);
    ctx.lineTo(px[b * 2], px[b * 2 + 1]);
    ctx.stroke();
    ctx.lineWidth = w2 * s2;
    ctx.beginPath();
    ctx.moveTo(px[b * 2], px[b * 2 + 1]);
    ctx.lineTo(px[c * 2], px[c * 2 + 1]);
    ctx.stroke();
  }

  private arm(ctx: CanvasRenderingContext2D, sh: number, el: number, ha: number, color: string, light: string, open: number, scale: number, ol: number, form = 0): void {
    const B = CLASSIC[this.build];
    this.seg2(ctx, sh, el, ha, B.upper, B.fore, color, ol, scale, W_UPPER);
    // Hand: a round mitt, bigger when open.
    const px = this.px;
    if (form > 0) open = form === 3 ? 1 : 0;
    const oc = open < 0 ? 0 : open > 1 ? 1 : open;
    const x = px[ha * 2], y = px[ha * 2 + 1];
    let dx = 1, dy = 0, tw = 0;
    if (form > 0) {
      dx = x - px[el * 2];
      dy = y - px[el * 2 + 1];
      const dl = Math.sqrt(dx * dx + dy * dy) || 1;
      dx /= dl;
      dy /= dl;
      tw = towardViewer(this.sk3!, el, ha);
    }
    if (this.sprites) {
      this.handC(ctx, x, y, this.ps[ha], oc, form, dx, dy, color, light, scale, ol, tw);
      return;
    }
    this.classicHand(ctx, x, y, BODY.handR * this.ps[ha] * scale * (0.92 + 0.22 * oc), dx, dy, form, color, light, ol, tw);
  }

  /** Classic hand at (x, y): mitt of radius r, cuff ring, pointing finger / horns along (dx, dy). */
  /**
   * tw (0..1): how much the finger(s) point at the viewer. Foreshortened:
   * shorter, and past 0.5 drawn over the mitt, thicker, with a round
   * fingertip pad (the "pointing at you" hand).
   */
  private classicHand(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, dx: number, dy: number, form: number, color: string, light: string, ol: number, tw = 0): void {
    const front = tw > 0.5;
    // Behind the mitt: the whole finger; in front: its outline goes under the mitt, its fill over it.
    if (form > 0) this.classicFingers(ctx, x, y, r, dx, dy, form, light, ol, tw, front ? 0 : 2);
    ctx.fillStyle = light;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = ol * 1.6;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Cuff ring in the limb colour (helps tell the side at a glance).
    ctx.strokeStyle = color;
    ctx.lineWidth = ol * 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    if (form > 0 && front) this.classicFingers(ctx, x, y, r, dx, dy, form, light, ol, tw, 1);
  }

  /** Pointing index finger / rock horns out along (dx, dy), foreshortened by tw (see classicHand). */
  /** which: 0 = outline only, 1 = fill (+ thin outline, nail crease), 2 = both. */
  private classicFingers(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, dx: number, dy: number, form: number, light: string, ol: number, tw: number, which: number): void {
    const front = tw > 0.5;
    const spread = form === 2 ? 0.42 : form === 3 ? 0.3 : 0;
    const full = form === 2 ? 1.95 : form === 3 ? 1.75 : 2.25;
    // Screen length: the full finger in the picture plane, a stub when it points at the viewer.
    const len = front ? 1.15 + 0.3 * (1 - tw) : full - (full - 1.2) * tw * 2;
    const w = r * (form === 3 ? 0.36 : front ? (form === 2 ? 0.5 : 0.56) + 0.12 * tw : 0.62);
    // Four spread fingers: -1.5 .. 1.5 steps of `spread`; one or two otherwise.
    const a0 = form === 3 ? -1.5 * spread : -spread, a1 = -a0 + 1e-9, da = form === 3 ? spread : spread || 1;
    for (let pass = which === 1 ? 1 : 0; pass < (which === 0 ? 1 : 2); pass++) {
      if (pass === 1 && which === 1) {
        // Over the mitt: a thin outline of its own so the finger separates from it.
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = w + ol * 1.1;
        ctx.beginPath();
        for (let a = a0; a <= a1; a += da) {
          const c = Math.cos(a), s = Math.sin(a);
          const fx = dx * c - dy * s, fy = dx * s + dy * c;
          ctx.moveTo(x + fx * r * 0.45, y + fy * r * 0.45);
          ctx.lineTo(x + fx * r * len, y + fy * r * len);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = pass === 0 ? COLORS.outline : light;
      ctx.lineWidth = w + (pass === 0 ? ol * 3.2 : 0);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let a = a0; a <= a1; a += da) {
        const c = Math.cos(a), s = Math.sin(a);
        const fx = dx * c - dy * s, fy = dx * s + dy * c;
        ctx.moveTo(x + fx * r * (front ? 0.45 : 0.4), y + fy * r * (front ? 0.45 : 0.4));
        ctx.lineTo(x + fx * r * len, y + fy * r * len);
      }
      ctx.stroke();
    }
    if (!front || which === 0) return;
    // Fingertip pad: a nail crease at each tip.
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = ol;
    ctx.beginPath();
    for (let a = a0; a <= a1; a += da) {
      const c = Math.cos(a), s = Math.sin(a);
      const fx = dx * c - dy * s, fy = dx * s + dy * c;
      const ang = Math.atan2(fy, fx);
      const cx = x + fx * r * (len - 0.12), cy = y + fy * r * (len - 0.12);
      ctx.moveTo(cx + Math.cos(ang - 1.1) * w * 0.3, cy + Math.sin(ang - 1.1) * w * 0.3);
      ctx.arc(cx, cy, w * 0.3, ang - 1.1, ang + 1.1);
    }
    ctx.stroke();
  }

  private leg(ctx: CanvasRenderingContext2D, hip: number, kn: number, an: number, toe: number, color: string, dark: string, scale: number, ol: number): void {
    const B = CLASSIC[this.build];
    this.seg2(ctx, hip, kn, an, B.thigh, B.shin, color, ol, scale, W_THIGH);
    // Shoe: sole level on a flat foot in every view, tilted only by the
    // foot's real pitch (foot.ts shoeAxis); "down" is square to it, away from the knee.
    const px = this.px;
    const s = this.ps[an] * scale;
    shoeAxis(this.figP, an, toe, an === J.AN_R ? 1 : -1, this.figSpin, SHOE_AX);
    const qx = SHOE_AX[0], qy = SHOE_AX[1];
    let sx = -qy, sy = qx;
    if (sx * (px[kn * 2] - px[an * 2]) + sy * (px[kn * 2 + 1] - px[an * 2 + 1]) > 0) {
      sx = -sx;
      sy = -sy;
    }
    const bx = px[an * 2] + sx * 0.024 * s, by = px[an * 2 + 1] + sy * 0.024 * s;
    if (this.sprites) {
      this.shoeC(ctx, bx, by, sx, sy, qx, qy, this.ps[an], dark, scale, ol);
      return;
    }
    this.classicShoe(ctx, bx, by, sx, sy, qx, qy, s, dark, ol);
  }

  /** Classic shoe at b: a thick bar across the shin direction s, toes toward q, sole stripe. */
  private classicShoe(ctx: CanvasRenderingContext2D, bx: number, by: number, sx: number, sy: number, qx: number, qy: number, s: number, dark: string, ol: number): void {
    const ax = bx - qx * 0.012 * s, ay = by - qy * 0.012 * s;
    const tx = bx + qx * 0.042 * s, ty = by + qy * 0.042 * s;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = W_FOOT * s + ol * 2;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.strokeStyle = dark;
    ctx.lineWidth = W_FOOT * s;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    // Sole stripe.
    const o = W_FOOT * s * 0.3;
    ctx.strokeStyle = COLORS.body;
    ctx.lineWidth = W_FOOT * s * 0.26;
    ctx.beginPath();
    ctx.moveTo(ax + sx * o, ay + sy * o);
    ctx.lineTo(tx + sx * o, ty + sy * o);
    ctx.stroke();
  }

  /**
   * Screen points of joints a / b (left / right) into wide[o..o+3], spread to
   * at least `minHalf` px from their midpoint across the body axis.
   */
  private widen(a: number, b: number, o: number, minHalf: number): void {
    const px = this.px, W = this.wide;
    const ax = px[a * 2], ay = px[a * 2 + 1], bx = px[b * 2], by = px[b * 2 + 1];
    W[o] = ax; W[o + 1] = ay; W[o + 2] = bx; W[o + 3] = by;
    const dx = bx - ax, dy = by - ay;
    const half = Math.sqrt(dx * dx + dy * dy) * 0.5;
    if (half >= minHalf) return;
    // Across the body: perpendicular to pelvis -> chest, signed like a -> b.
    let qx = px[J.PELVIS * 2 + 1] - px[J.CHEST * 2 + 1], qy = px[J.CHEST * 2] - px[J.PELVIS * 2];
    const ql = Math.sqrt(qx * qx + qy * qy) || 1;
    qx /= -ql;
    qy /= -ql;
    if (qx * dx + qy * dy < 0) {
      qx = -qx;
      qy = -qy;
    }
    const mx = (ax + bx) * 0.5, my = (ay + by) * 0.5;
    W[o] = mx - qx * minHalf;
    W[o + 1] = my - qy * minHalf;
    W[o + 2] = mx + qx * minHalf;
    W[o + 3] = my + qy * minHalf;
  }

  private torso(ctx: CanvasRenderingContext2D, scale: number, ol: number): void {
    const px = this.px, ps = this.ps;
    // Shorts over the thigh tops.
    const hl = J.HIP_L, hr = J.HIP_R;
    const kl = J.KN_L, kr = J.KN_R;
    const B = CLASSIC[this.build];
    const k = B.shorts;
    const lx = px[hl * 2] + (px[kl * 2] - px[hl * 2]) * k, ly = px[hl * 2 + 1] + (px[kl * 2 + 1] - px[hl * 2 + 1]) * k;
    const rx = px[hr * 2] + (px[kr * 2] - px[hr * 2]) * k, ry = px[hr * 2 + 1] + (px[kr * 2 + 1] - px[hr * 2 + 1]) * k;
    const sw = (B.thigh + (B.male ? 0.02 : 0.008)) * ps[hl] * scale;
    if (this.sprites) {
      // The thick polyline = three round-capped segments (outline pass, then fill).
      const sh = B.thigh + (B.male ? 0.02 : 0.008);
      for (let pass = 0; pass < 2; pass++) {
        this.barC(ctx, lx, ly, px[hl * 2], px[hl * 2 + 1], ps[hl], sh, W_SHORTS, COLORS.shorts, pass, scale, ol);
        this.barC(ctx, px[hl * 2], px[hl * 2 + 1], px[hr * 2], px[hr * 2 + 1], ps[hl], sh, W_SHORTS, COLORS.shorts, pass, scale, ol);
        this.barC(ctx, px[hr * 2], px[hr * 2 + 1], rx, ry, ps[hl], sh, W_SHORTS, COLORS.shorts, pass, scale, ol);
      }
      for (let pass = 0; pass < 2; pass++) this.barC(ctx, px[J.CHEST * 2], px[J.CHEST * 2 + 1], px[J.NECK * 2], px[J.NECK * 2 + 1], ps[J.NECK], W_NECK, W_NECK_ID, COLORS.body, pass, scale, ol);
    } else {
      ctx.strokeStyle = COLORS.outline;
      ctx.lineWidth = sw + ol * 2;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(px[hl * 2], px[hl * 2 + 1]);
      ctx.lineTo(px[hr * 2], px[hr * 2 + 1]);
      ctx.lineTo(rx, ry);
      ctx.stroke();
      ctx.strokeStyle = COLORS.shorts;
      ctx.lineWidth = sw;
      ctx.stroke();

      // Neck.
      ctx.strokeStyle = COLORS.outline;
      ctx.lineWidth = W_NECK * ps[J.NECK] * scale + ol * 2;
      ctx.beginPath();
      ctx.moveTo(px[J.CHEST * 2], px[J.CHEST * 2 + 1]);
      ctx.lineTo(px[J.NECK * 2], px[J.NECK * 2 + 1]);
      ctx.stroke();
      ctx.strokeStyle = COLORS.body;
      ctx.lineWidth = W_NECK * ps[J.NECK] * scale;
      ctx.stroke();
    }

    // Chest: a rounded trapezoid from the shoulders to the hips. Turned side-on
    // (spins) the shoulder / hip lines collapse: keep a minimum body depth.
    const sl = J.SH_L, sr = J.SH_R;
    const wx = px[J.WAIST * 2], wy = px[J.WAIST * 2 + 1];
    const W = this.wide;
    this.widen(J.SH_L, J.SH_R, 0, 0.062 * scale);
    this.widen(hl, hr, 4, 0.05 * scale);
    let slx = W[0], sly = W[1], srx = W[2], sry = W[3];
    const hlx = W[4], hly = W[5], hrx = W[6], hry = W[7];
    // Waist half-width follows the shoulder line direction.
    const dx = srx - slx, dy = sry - sly;
    const len = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / len, uy = dy / len;
    const ww = len * B.waist;
    if (B.shoulderOut > 0) {
      // Broader shoulders: the torso reaches past the shoulder joints (scaled with the visible width, so a turned body stays narrow).
      const o = B.shoulderOut * scale * Math.min(1, len / (0.25 * scale));
      slx -= ux * o;
      sly -= uy * o;
      srx += ux * o;
      sry += uy * o;
    }
    if (!this.sprites) {
      ctx.beginPath();
      ctx.moveTo(slx - ux * 0.01 * scale, sly - 0.012 * scale);
      ctx.lineTo(srx + ux * 0.01 * scale, sry - 0.012 * scale);
      ctx.quadraticCurveTo(wx + ux * ww * 1.05, wy + uy * ww, hrx + ux * 0.012 * scale, hry - 0.01 * scale);
      ctx.lineTo(hlx - ux * 0.012 * scale, hly - 0.01 * scale);
      ctx.quadraticCurveTo(wx - ux * ww * 1.05, wy - uy * ww, slx - ux * 0.01 * scale, sly - 0.012 * scale);
      ctx.closePath();
    }
    ctx.fillStyle = this.tint ? this.tint.top : COLORS.body;
    if (this.sprites) {
      // Outline as the chest grown by ol (one fill, no stroke), then the chest.
      const C = CHEST_CMDS;
      C[0] = slx - ux * 0.01 * scale;
      C[1] = sly - 0.012 * scale;
      C[2] = 0;
      C[3] = srx + ux * 0.01 * scale;
      C[4] = sry - 0.012 * scale;
      C[5] = 1;
      C[6] = wx + ux * ww * 1.05;
      C[7] = wy + uy * ww;
      C[8] = hrx + ux * 0.012 * scale;
      C[9] = hry - 0.01 * scale;
      C[10] = 0;
      C[11] = hlx - ux * 0.012 * scale;
      C[12] = hly - 0.01 * scale;
      C[13] = 1;
      C[14] = wx - ux * ww * 1.05;
      C[15] = wy - uy * ww;
      C[16] = C[0];
      C[17] = C[1];
      flattenSegments(C, 18);
      const fill = ctx.fillStyle;
      fillGrown(ctx, ol, COLORS.outline);
      ctx.beginPath();
      ctx.moveTo(C[0], C[1]);
      ctx.lineTo(C[3], C[4]);
      ctx.quadraticCurveTo(C[6], C[7], C[8], C[9]);
      ctx.lineTo(C[11], C[12]);
      ctx.quadraticCurveTo(C[14], C[15], C[16], C[17]);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    } else {
      ctx.strokeStyle = COLORS.outline;
      ctx.lineWidth = ol * 2;
      ctx.stroke();
      ctx.fill();
    }
    if (B.male) {
      // Jersey stripe across the chest, clipped to the torso.
      const cy = 0.42;
      const ax = slx + (wx - ux * ww - slx) * cy, ay = sly + (wy - uy * ww - sly) * cy;
      const bx = srx + (wx + ux * ww - srx) * cy, by = sry + (wy + uy * ww - sry) * cy;
      if (this.sprites) {
        bandQuad(BAND_Q, ax - ux * scale, ay - uy * scale, bx + ux * scale, by + uy * scale, 0.04 * scale);
        fillClippedToQuad(ctx, BAND_Q, COLORS.band);
      } else {
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = COLORS.band;
        ctx.lineCap = 'butt';
        ctx.lineWidth = 0.04 * scale;
        ctx.beginPath();
        ctx.moveTo(ax - ux * scale, ay - uy * scale);
        ctx.lineTo(bx + ux * scale, by + uy * scale);
        ctx.stroke();
        ctx.restore();
        ctx.lineCap = 'round';
      }
    }
    // Shoulder caps in the side colours (the arm colour starts at the shoulder).
    const capR = B.capR * scale;
    if (this.sprites) {
      this.capC(ctx, px[sl * 2], px[sl * 2 + 1], ps[sl], -1, scale, ol);
      this.capC(ctx, px[sr * 2], px[sr * 2 + 1], ps[sr], 1, scale, ol);
    } else {
      ctx.lineWidth = ol * 1.4;
      ctx.fillStyle = COLORS.left;
      ctx.beginPath();
      ctx.arc(px[sl * 2], px[sl * 2 + 1], capR * ps[sl], 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = COLORS.right;
      ctx.beginPath();
      ctx.arc(px[sr * 2], px[sr * 2 + 1], capR * ps[sr], 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Shorts top over the lower torso, with a waistband.
    const k2 = 0.42;
    if (this.sprites) ctx.setTransform(1, 0, 0, 1, 0, 0);
    const blx = hlx + (wx - ux * ww * 0.95 - hlx) * k2, bly = hly + (wy - uy * ww - hly) * k2;
    const brx = hrx + (wx + ux * ww * 0.95 - hrx) * k2, bry = hry + (wy + uy * ww - hry) * k2;
    ctx.beginPath();
    ctx.moveTo(hlx - ux * 0.012 * scale, hly - 0.01 * scale);
    ctx.lineTo(blx, bly);
    ctx.lineTo(brx, bry);
    ctx.lineTo(hrx + ux * 0.012 * scale, hry - 0.01 * scale);
    ctx.closePath();
    ctx.fillStyle = COLORS.shorts;
    ctx.fill();
    if (this.sprites) {
      spriteLine(this.sprites, ctx, COLORS.band, blx + ux * ol, bly + uy * ol, brx - ux * ol, bry - uy * ol, 0.02 * scale, scale);
      return;
    }
    ctx.strokeStyle = COLORS.band;
    ctx.lineWidth = 0.02 * scale;
    ctx.beginPath();
    ctx.moveTo(blx + ux * ol, bly + uy * ol);
    ctx.lineTo(brx - ux * ol, bry - uy * ol);
    ctx.stroke();
  }

  private head(ctx: CanvasRenderingContext2D, scale: number, ol: number, t: number, mini: boolean): void {
    const px = this.px, ps = this.ps;
    const hx = px[J.HEAD * 2], hy = px[J.HEAD * 2 + 1];
    const r = BODY.headR * ps[J.HEAD] * scale;
    // Head orientation from the projected up / forward helper points.
    const ux = px[J.HEAD_UP * 2] - hx, uy = px[J.HEAD_UP * 2 + 1] - hy;
    const roll = Math.atan2(ux, -uy);
    // Facing the viewer (1) .. side-on (0) .. back to the viewer (< 0), from the 3D forward axis.
    const p3 = this.sk3;
    const fz = p3 ? p3[J.HEAD_FWD * 3 + 2] - p3[J.HEAD * 3 + 2] : 1;
    // A side-on head's facing in the rolled head frame the face is drawn in (faceSide / faceDown; screen y is down here).
    const sx = (px[J.HEAD_FWD * 2] - hx) / scale, sy = (px[J.HEAD_FWD * 2 + 1] - hy) / scale;
    const fx = faceSide(roll, sx, -sy, fz); // + = facing the head's right (screen right when upright)
    const fy = faceDown(roll, sx, -sy, fz); // + = looking down
    const back = fz < -0.25;
    if (this.sprites) {
      this.headC(ctx, hx, hy, r, roll, fx, fy, fz, back, scale, ol, t, mini);
      return;
    }

    ctx.fillStyle = COLORS.body;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = ol * 2;
    ctx.beginPath();
    ctx.arc(hx, hy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(roll);
    const male = CLASSIC[this.build].male;
    // Headband tails (behind the face side), swinging with head motion (the female version).
    if (!mini && !male) {
      this.tailSpring(hx, hy, scale, t);
      // Back to the viewer: the knot and both tails hang at the back of the head.
      const side = back ? 0.08 : fx >= 0 ? -1 : 1;
      const bx = side * r * 0.92, by = back ? -r * 0.62 : -r * 0.3;
      const a = back ? 1.25 + this.tailA * 0.3 : 0.35 + this.tailA * side;
      ctx.strokeStyle = COLORS.outline;
      ctx.lineWidth = 0.034 * scale + ol * 1.6;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + side * Math.cos(a) * r * 0.85, by + Math.sin(a) * r * 0.85);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + side * Math.cos(a + 0.5) * r * 0.7, by + Math.sin(a + 0.5) * r * 0.7);
      ctx.stroke();
      ctx.strokeStyle = COLORS.band;
      ctx.lineWidth = 0.034 * scale;
      ctx.stroke();
    }
    // Band across the forehead.
    const fo = Math.max(-0.5, Math.min(0.5, fx * 9)) * r;
    const lift = Math.max(-0.4, Math.min(0.4, fy * 6)) * r;
    if (male) {
      this.maleHair(ctx, r, ol, back ? 0 : fo, back);
      ctx.restore();
      if (!back && !mini) this.face(ctx, hx, hy, roll, r, fo, lift, fz);
      return;
    }
    this.classicBand(ctx, r, ol, back);
    ctx.restore();
    if (!back && !mini) this.face(ctx, hx, hy, roll, r, fo, lift, fz);
  }

  /** The headband tails' spring (follows head motion). */
  private tailSpring(hx: number, hy: number, scale: number, t: number): void {
    if (!Number.isNaN(this.lastT) && t > this.lastT && t - this.lastT < 0.2) {
      const dt = t - this.lastT;
      const vx = (hx - this.lastHx) / scale / dt;
      const vy = (hy - this.lastHy) / scale / dt;
      const target = Math.max(-0.9, Math.min(0.9, -vx * 0.6 + vy * 0.25));
      this.tailV += ((target - this.tailA) * 90 - this.tailV * 9) * dt;
      this.tailA += this.tailV * dt;
    }
    this.lastHx = hx;
    this.lastHy = hy;
    this.lastT = t;
  }

  /** The female classic's band across the forehead (local head frame); back view: darker crown + the band again. */
  private classicBand(ctx: CanvasRenderingContext2D, r: number, ol: number, back: boolean): void {
    ctx.strokeStyle = COLORS.band;
    ctx.lineWidth = r * 0.34;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.ellipse(0, 0, r - r * 0.17, r - r * 0.17, 0, Math.PI * 1.06, Math.PI * 1.94);
    ctx.stroke();
    ctx.lineCap = 'round';
    if (back) {
      // Back of the head: no face; a darker crown and the band's knot in the middle.
      ctx.fillStyle = COLORS.muted;
      ctx.beginPath();
      ctx.arc(0, 0, r - ol, Math.PI * 1.12, Math.PI * 1.88);
      ctx.lineTo(0, -r * 0.05);
      ctx.closePath();
      ctx.globalAlpha *= 0.35;
      ctx.fill();
      ctx.globalAlpha /= 0.35;
      ctx.strokeStyle = COLORS.band;
      ctx.lineWidth = r * 0.34;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.ellipse(0, 0, r - r * 0.17, r - r * 0.17, 0, Math.PI * 1.06, Math.PI * 1.94);
      ctx.stroke();
      ctx.lineCap = 'round';
    }
  }

  /** Eyes + smile, shifted toward where the face points; closer together side-on. */
  private face(ctx: CanvasRenderingContext2D, hx: number, hy: number, roll: number, r: number, fo: number, lift: number, fz: number): void {
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(roll);
    const ex = fo * 0.8, ey = r * 0.12 + lift * 0.5;
    const sp = r * 0.32 * Math.max(0.3, Math.min(1, fz * 1.15));
    ctx.fillStyle = COLORS.outline;
    ctx.beginPath();
    ctx.ellipse(ex - sp, ey, r * 0.1, r * 0.15, 0, 0, Math.PI * 2);
    ctx.ellipse(ex + sp, ey, r * 0.1, r * 0.15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = r * 0.09;
    ctx.beginPath();
    this.classicSmile(ctx, ex, ey, r);
    ctx.stroke();
    if (CLASSIC[this.build].male) {
      // Straight, heavier brows.
      ctx.lineWidth = r * 0.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      this.classicBrow(ctx, ex - sp, ey, r, -1);
      this.classicBrow(ctx, ex + sp, ey, r, 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private classicSmile(ctx: CanvasRenderingContext2D, ax: number, ay: number, r: number): void {
    ctx.arc(ax, ay + r * 0.22, r * 0.26, Math.PI * 0.2, Math.PI * 0.8);
  }

  /** A male classic brow over the eye at (ax, ay); side -1 = screen left. */
  private classicBrow(ctx: CanvasRenderingContext2D, ax: number, ay: number, r: number, side: number): void {
    if (side < 0) {
      ctx.moveTo(ax - r * 0.14, ay - r * 0.27);
      ctx.lineTo(ax + r * 0.12, ay - r * 0.3);
    } else {
      ctx.moveTo(ax - r * 0.12, ay - r * 0.3);
      ctx.lineTo(ax + r * 0.14, ay - r * 0.27);
    }
  }

  // -------------------------------------------------------------------------
  // Sprite mode (classic): the same parts in the same order, from cached
  // pieces drawn by the code above. Round-capped bars (limb segments, neck,
  // shorts) keyed by length; hands by openness / form; shoes, shoulder caps,
  // head, band, hair (by face turn), smile and brows rigid. Classic outlines
  // are a fixed px width while sizes follow perspective, so these keys also
  // carry the perspective factor (2 % steps). Per frame still filled: the
  // chest (grown by the outline width instead of stroked) and the shorts top.

  private lookKey(): number {
    if (this.lkStyle !== this.style || this.lkBuild !== this.build || this.lkTint !== this.tint) {
      this.lkStyle = this.style;
      this.lkBuild = this.build;
      this.lkTint = this.tint;
      this.lkId = lookIdOf(`${this.style}|${this.build}|${this.tint ? `${this.tint.top}|${this.tint.hood}` : ''}`);
    }
    return this.lkId;
  }

  private ckey(kind: number, qs: number, f1: number, f2: number, f3: number, main: number): number {
    return spriteKey(kind, this.lookKey(), qs, f1, f2, f3, main + (this.mini ? 1024 : 0));
  }

  /**
   * Classic outline width in sprite px for a part at perspective ps: sizes
   * follow perspective (the blit scales by it) but the outline is a fixed px
   * width, so sprites are made per 5 % perspective step.
   */
  private olFor(ps: number, R: number, ol: number, scale: number): { qp: number; olS: number } {
    const qp = Math.max(0, Math.min(63, Math.round((ps - 0.6) / 0.05)));
    this.olOut.qp = qp;
    this.olOut.olS = ((ol / scale) * R) / (0.6 + qp * 0.05);
    return this.olOut;
  }

  /** Sprite px per unit and blit scale for a part at perspective ps (sprites at the figure's scale). */
  private partScale(ps: number, scale: number): number {
    const R = scaleOf(qFigure(this.spriteRef || scale));
    this.kOut = (ps * scale) / R;
    return R;
  }
  private kOut = 1;
  private readonly olOut = { qp: 0, olS: 0 };

  /** A round-capped bar (limb segment, neck, shorts) from A to B: outline pass 0, fill pass 1. */
  private barC(ctx: CanvasRenderingContext2D, ax: number, ay: number, bx: number, by: number, ps: number, w: number, wid: number, color: string, pass: number, scale: number, ol: number): void {
    const sp = this.sprites!;
    const R = this.partScale(ps, scale), k = this.kOut, qs = qFigure(this.spriteRef || scale);
    const { qp, olS } = this.olFor(ps, R, ol, scale);
    const dx = bx - ax, dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy) / k;
    const cut = (w * R) / 2 + (pass === 0 ? olS : 0) + 1;
    const b = segBucket(len, cut, true);
    const lq = segLength(b);
    // A fill bar has no outline: the same sprite serves every perspective.
    const key = this.ckey(KC_BAR, qs, wid * 2 + pass, classicColor(color), pass === 0 ? qp : 0, b);
    this.pcW = w;
    this.pcColor = color;
    this.pcPass = pass;
    this.pcLen = lq;
    this.pcR = R;
    this.pcOl = olS;
    let e: SpriteEntry | null = sp.get(key);
    if (!e) e = sp.miss(key, -cut - 1, -cut - 1, lq + cut + 1, cut + 1, this, PC_BAR, lq);
    if (e) {
      blitSegment(ctx, e, ax, ay, bx, by, k, lq, cut, true);
      return;
    }
    this.pcLen = len;
    boneMatrix(M, ax, ay, bx, by, k, len, cut);
    blitOrDraw(sp, ctx, null, this, PC_BAR);
  }

  /** seg2 in sprite mode: both bars' outlines, then both fills (no seam at the joint). */
  private seg2S(ctx: CanvasRenderingContext2D, a: number, b: number, c: number, w1: number, w2: number, wid1: number, color: string, ol: number, scale: number): void {
    const px = this.px, ps = this.ps;
    for (let pass = 0; pass < 2; pass++) {
      this.barC(ctx, px[a * 2], px[a * 2 + 1], px[b * 2], px[b * 2 + 1], (ps[a] + ps[b]) * 0.5, w1, wid1, color, pass, scale, ol);
      this.barC(ctx, px[b * 2], px[b * 2 + 1], px[c * 2], px[c * 2 + 1], (ps[b] + ps[c]) * 0.5, w2, wid1 + 1, color, pass, scale, ol);
    }
  }

  private handC(ctx: CanvasRenderingContext2D, x: number, y: number, ps: number, oc: number, form: number, dx: number, dy: number, color: string, light: string, scale: number, ol: number, tw = 0): void {
    const sp = this.sprites!;
    const R = this.partScale(ps, scale), k = this.kOut, qs = qFigure(this.spriteRef || scale);
    const { qp, olS } = this.olFor(ps, R, ol, scale);
    const ob = Math.round(oc * 8);
    const f = form < 0 ? 0 : form > 3 ? 3 : form;
    // Fingers (fist or, spread, an open mitt): the open slot carries the toward-the-viewer step instead.
    const tb = f > 0 ? Math.round(tw * 6) : 0;
    const key = this.ckey(KC_HAND, qs, f, classicColor(color), qp, f > 0 ? 16 + tb : ob);
    this.pcTw = tb / 6;
    this.pcOpen = ob / 8;
    this.pcForm = f;
    this.pcColor = color;
    this.pcLight = light;
    this.pcR = R;
    this.pcOl = olS;
    const r = BODY.handR * R * 1.14;
    const m = (f > 0 ? r * 2.6 : r) + olS * 3 + 2;
    let e: SpriteEntry | null = sp.get(key);
    if (!e) e = sp.miss(key, -m, -m, m, m, this, PC_HAND);
    frameMatrix(M, 1, 0, 0, 1, 0, 0, x, y, f > 0 ? Math.atan2(dy, dx) : 0, k, k);
    blitOrDraw(sp, ctx, e, this, PC_HAND);
  }

  private shoeC(ctx: CanvasRenderingContext2D, bx: number, by: number, sx: number, sy: number, qx: number, qy: number, ps: number, dark: string, scale: number, ol: number): void {
    const sp = this.sprites!;
    const R = this.partScale(ps, scale), k = this.kOut, qs = qFigure(this.spriteRef || scale);
    const { qp, olS } = this.olFor(ps, R, ol, scale);
    const key = this.ckey(KC_SHOE, qs, 0, classicColor(dark), qp, 0);
    this.pcColor = dark;
    this.pcR = R;
    this.pcOl = olS;
    const hw = (W_FOOT * R) / 2 + olS + 2;
    let e: SpriteEntry | null = sp.get(key);
    if (!e) e = sp.miss(key, -0.012 * R - hw, -hw, 0.042 * R + hw, W_FOOT * R * 0.3 + hw, this, PC_SHOE);
    // Sprite x = toe direction q, y = down the shin s (a mirrored foot flips with q).
    M[0] = qx * k;
    M[1] = qy * k;
    M[2] = sx * k;
    M[3] = sy * k;
    M[4] = bx;
    M[5] = by;
    blitOrDraw(sp, ctx, e, this, PC_SHOE);
  }

  /** Shoulder cap (side -1 left, 1 right). */
  private capC(ctx: CanvasRenderingContext2D, x: number, y: number, ps: number, side: number, scale: number, ol: number): void {
    this.pieceC(ctx, PC_CAP, side, ps, scale, ol, 1, 0, 0, 1, x, y, 0, 0);
  }

  /** A rigid classic piece at (px, py) in frame F, turned by rot (`var` = a small variant, `main` = its bucket). */
  private pieceC(ctx: CanvasRenderingContext2D, id: number, variant: number, ps: number, scale: number, ol: number, fa: number, fb: number, fc: number, fd: number, fe: number, ff: number, px: number, py: number, main = 0, rot = 0): void {
    const sp = this.sprites!;
    const R = this.partScale(ps, scale), k = this.kOut, qs = qFigure(this.spriteRef || scale);
    const { qp, olS } = this.olFor(ps, R, ol, scale);
    const key = this.ckey(KC_PIECE, qs, id, variant + 4, qp, main);
    this.pcSide = variant;
    this.pcAux = main;
    this.pcR = R;
    this.pcOl = olS;
    let e: SpriteEntry | null = sp.get(key);
    if (!e) {
      const r = BODY.headR * R;
      const m = id === PC_CAP ? CLASSIC[this.build].capR * R + olS + 2 : r * 1.6 + olS * 2 + 2;
      e = sp.miss(key, -m, -m, m, m, this, id);
    }
    frameMatrix(M, fa, fb, fc, fd, fe, ff, px, py, rot, k, k);
    blitOrDraw(sp, ctx, e, this, id);
  }

  private headC(ctx: CanvasRenderingContext2D, hx: number, hy: number, r: number, roll: number, fx: number, fy: number, fz: number, back: boolean, scale: number, ol: number, t: number, mini: boolean): void {
    const sp = this.sprites!;
    const ps = this.ps[J.HEAD];
    this.pieceC(ctx, PC_HEAD, 0, ps, scale, ol, 1, 0, 0, 1, 0, 0, hx, hy);
    const c = Math.cos(roll), s = Math.sin(roll);
    const male = CLASSIC[this.build].male;
    if (!mini && !male) {
      this.tailSpring(hx, hy, scale, t);
      const side = back ? 0.08 : fx >= 0 ? -1 : 1;
      const bx = side * r * 0.92, by = back ? -r * 0.62 : -r * 0.3;
      const a = back ? 1.25 + this.tailA * 0.3 : 0.35 + this.tailA * side;
      const x0 = hx + c * bx - s * by, y0 = hy + s * bx + c * by;
      const e1x = bx + side * Math.cos(a) * r * 0.85, e1y = by + Math.sin(a) * r * 0.85;
      const e2x = bx + side * Math.cos(a + 0.5) * r * 0.7, e2y = by + Math.sin(a + 0.5) * r * 0.7;
      const x1 = hx + c * e1x - s * e1y, y1 = hy + s * e1x + c * e1y;
      const x2 = hx + c * e2x - s * e2y, y2 = hy + s * e2x + c * e2y;
      const wo = 0.034 * scale + ol * 1.6, wb = 0.034 * scale;
      spriteLine(sp, ctx, COLORS.outline, x0, y0, x1, y1, wo, scale);
      spriteLine(sp, ctx, COLORS.outline, x0, y0, x2, y2, wo, scale);
      spriteLine(sp, ctx, COLORS.band, x0, y0, x1, y1, wb, scale);
      spriteLine(sp, ctx, COLORS.band, x0, y0, x2, y2, wb, scale);
    }
    const phi = Math.max(-0.5, Math.min(0.5, fx * 9));
    const fo = phi * r;
    const lift = Math.max(-0.4, Math.min(0.4, fy * 6)) * r;
    if (male) this.pieceC(ctx, PC_HAIR, back ? 1 : 0, ps, scale, ol, c, s, -s, c, hx, hy, 0, 0, back ? 10 : Math.round((phi + 0.5) / 0.05));
    else this.pieceC(ctx, PC_BAND, back ? 1 : 0, ps, scale, ol, c, s, -s, c, hx, hy, 0, 0);
    if (back || mini) return;
    const ex = fo * 0.8, ey = r * 0.12 + lift * 0.5;
    const spc = r * 0.32 * Math.max(0.3, Math.min(1, fz * 1.15));
    spriteEllipse(sp, ctx, COLORS.outline, c, s, -s, c, hx, hy, ex - spc, ey, r * 0.1, r * 0.15, 0);
    spriteEllipse(sp, ctx, COLORS.outline, c, s, -s, c, hx, hy, ex + spc, ey, r * 0.1, r * 0.15, 0);
    this.pieceC(ctx, PC_SMILE, 0, ps, scale, ol, c, s, -s, c, hx, hy, ex, ey);
    if (male) {
      this.pieceC(ctx, PC_BROW, 0, ps, scale, ol, c, s, -s, c, hx, hy, ex - spc, ey);
      this.pieceC(ctx, PC_BROW, 1, ps, scale, ol, c, s, -s, c, hx, hy, ex + spc, ey);
    }
  }

  /** Draw a cached classic piece around its anchor at pcR px per unit (PieceArtist). */
  drawPiece(ctx: CanvasRenderingContext2D, id: number): void {
    const R = this.pcR, olS = this.pcOl;
    const r = BODY.headR * R;
    switch (id) {
      case PC_BAR:
        ctx.strokeStyle = this.pcPass === 0 ? COLORS.outline : this.pcColor;
        ctx.lineWidth = this.pcW * R + (this.pcPass === 0 ? olS * 2 : 0);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(this.pcLen, 0);
        ctx.stroke();
        break;
      case PC_HAND:
        this.classicHand(ctx, 0, 0, BODY.handR * R * (0.92 + 0.22 * this.pcOpen), 1, 0, this.pcForm, this.pcColor, this.pcLight, olS, this.pcTw);
        break;
      case PC_MITT:
        ctx.fillStyle = this.pcLight;
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = olS * 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, BODY.handR * R * (0.92 + 0.22 * this.pcOpen), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      case PC_SHOE:
        this.classicShoe(ctx, 0, 0, 0, 1, 1, 0, R, this.pcColor, olS);
        break;
      case PC_CAP:
        ctx.fillStyle = this.pcSide < 0 ? COLORS.left : COLORS.right;
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = olS * 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, CLASSIC[this.build].capR * R, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      case PC_HEAD:
        ctx.fillStyle = COLORS.body;
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = olS * 2;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        break;
      case PC_BAND:
        this.classicBand(ctx, r, olS, this.pcSide === 1);
        break;
      case PC_HAIR:
        this.maleHair(ctx, r, olS, (this.pcAux * 0.05 - 0.5) * r, this.pcSide === 1);
        break;
      case PC_SMILE:
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = r * 0.09;
        ctx.beginPath();
        this.classicSmile(ctx, 0, 0, r);
        ctx.stroke();
        break;
      case PC_BROW:
        ctx.strokeStyle = COLORS.outline;
        ctx.lineWidth = r * 0.1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        this.classicBrow(ctx, 0, 0, r, this.pcSide === 1 ? 1 : -1);
        ctx.stroke();
        break;
    }
  }

  /**
   * The male classic's hair (local head frame, y down): a short flat-top crop
   * standing a little above the head, under a narrow sweatband (no tails).
   * Back view: the crop covers the back of the head, the band goes round.
   */
  private maleHair(ctx: CanvasRenderingContext2D, r: number, ol: number, fo: number, back: boolean): void {
    const f = fo * 0.35;
    ctx.beginPath();
    ctx.moveTo(-r * 0.99, back ? r * 0.2 : -r * 0.1);
    ctx.lineTo(-r * 0.97, -r * 0.82);
    // Spiky crop: a few short tufts along the crown.
    const tufts = MALE_TUFTS;
    for (let i = 0; i < tufts.length; i += 2) ctx.lineTo(tufts[i] * r + f * (1 - Math.abs(tufts[i])), tufts[i + 1] * r);
    ctx.lineTo(r * 0.97, -r * 0.82);
    ctx.lineTo(r * 0.99, back ? r * 0.2 : -r * 0.1);
    if (back) ctx.quadraticCurveTo(0, r * 0.45, -r * 0.99, r * 0.2);
    else {
      // Hairline across the forehead.
      ctx.quadraticCurveTo(r * 0.5 + f, -r * 0.62, f, -r * 0.6);
      ctx.quadraticCurveTo(-r * 0.5 + f, -r * 0.62, -r * 0.99, -r * 0.1);
    }
    ctx.closePath();
    ctx.fillStyle = CLASSIC_HAIR;
    ctx.strokeStyle = COLORS.outline;
    ctx.lineWidth = ol * 2;
    ctx.stroke();
    ctx.fill();
    // Sweatband over the hairline.
    ctx.strokeStyle = COLORS.band;
    ctx.lineWidth = r * 0.2;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.ellipse(f * 0.5, -r * 0.08, r * 0.97, r * 0.6, 0, Math.PI * 1.04, Math.PI * 1.96);
    ctx.stroke();
    ctx.lineCap = 'round';
  }
}

/** Hair of the male classic coach (mid-tone so it reads on the dark stage). */
const CLASSIC_HAIR = '#b06a3b';
/** Crown outline of the male classic's spiky crop (x, y pairs × head radius, left to right). */
const MALE_TUFTS = [-0.8, -1.22, -0.55, -1.02, -0.3, -1.34, -0.05, -1.08, 0.22, -1.36, 0.45, -1.06, 0.72, -1.26, 0.86, -0.98];

// ---------------------------------------------------------------------------
// Stage

export interface StripCard {
  name: string;
  /** Solved skeleton for the thumbnail, or null. */
  skeleton: Skeleton | null;
}

export interface StripInfo {
  now: string;
  sig: boolean;
  /** 0..1 progress through the current move group. */
  progress: number;
  /** Beats until the change (Infinity = none planned). */
  beatsToChange: number;
  next: StripCard | null;
  after: StripCard | null;
  /** The song's resolved style ("Latin groove"), shown subtly on the NOW label. */
  style?: string;
}

export interface SceneInfo {
  t: number;
  /** Fractional beat index (for the beat-reactive background). */
  beat: number;
  half: boolean;
  /** 0..1 section energy. */
  energy: number;
  strip: StripInfo | null;
}

export interface Layout {
  w: number;
  h: number;
  figX: number;
  floorY: number;
  scale: number;
  /** `far`: camera scoring's far view (big NOW, no THEN; cameraLayout.ts). */
  strip: { x: number; y: number; w: number; h: number; vertical: boolean; far?: boolean } | null;
}

/** Strip drawing passes: everything (Full), only the still parts (into the static layer), only the moving parts. */
const ALL = 0;
const STATIC = 1;
const MOVING = 2;
type Pass = typeof ALL | typeof STATIC | typeof MOVING;

/** Dirty-rectangle slots (dirty.ts). */
const SLOT_FIG = 0;
const SLOT_RINGS = 1;
const SLOT_STRIP = 2;
/** Camera scoring's floor ring (cueDraw.ts). */
const SLOT_CUE = 3;
/** First slot of the strip's moving parts (progress bar, countdown dots, NEXT figure). */
const SLOT_STRIP_DYN = 4;

/** Cached-tier knobs, set by the stage (quality.ts). */
export interface StageQuality {
  /** Glows baked into a cached background; only moving parts redrawn. */
  cached: boolean;
  /**
   * With `cached`: compose the coaches, the NEXT / THEN figures and the
   * strip's moving parts from pre-drawn sprites (sprites.ts) instead of
   * paths. No effect on its own (Full never uses it).
   */
  sprites?: boolean;
}

/** New sprite entries a playing frame may make (path drawing is the slow part on weak chips). */
export const SPRITE_BUDGET = 3;

export class StageRenderer2D {
  readonly painter = new FigurePainter();
  private readonly nextPainter = new FigurePainter();
  private readonly afterPainter = new FigurePainter();
  private ctx: CanvasRenderingContext2D;
  private readonly mainCtx: CanvasRenderingContext2D;
  private bgGrad: CanvasGradient | null = null;
  private floorGrad: CanvasGradient | null = null;
  private glowGrad: CanvasGradient | null = null;
  private glowGrad2: CanvasGradient | null = null;
  layout: Layout = { w: 1, h: 1, figX: 0, floorY: 0, scale: 1, strip: null };
  /** Camera scoring's boxes from the last resize (null: camera scoring off). */
  camera: CameraLayout | null = null;
  /** Camera scoring's live cue for the dancer (null: none; set by the play screen every frame). */
  cue: CoachCue | null = null;
  /** Camera scoring's gold section (null: none; set by the play screen, read every frame): a halo round the ring, gold panel borders. */
  gold: StageGold | null = null;
  /** The panels are drawn with gold borders (the gold section is more than half in). */
  private goldLines = false;
  /** The dancer's gold outfit in a gold section (goldGear.ts). */
  private readonly goldGear = new GoldGear();
  private energy = 0.4;
  private fontCache = new Map<string, { size: number; text: string }>();
  private readonly names = new NameFitter(FONT_STACK);
  /** Set by the stage; 'cached' switches to the Smooth drawing (see quality.ts). */
  quality: StageQuality = { cached: false };
  /** The sprite cache in use this frame (sprite tiers), else null. */
  sprites: SpriteCache | null = null;
  /** Entries a frame may make (the stage raises it while waiting for the song). */
  spriteBudget = SPRITE_BUDGET;
  private readonly warmPainter = new FigurePainter();
  private readonly warmMini = new FigurePainter();
  private readonly nullCtx = nullContext();
  // Layers: the background (gradient + floor), the baked glows on top of it, and that plus the strip's still parts.
  private base: ReturnType<typeof makeLayer> = null;
  private glowLayer: ReturnType<typeof makeLayer> = null;
  private staticLayer: ReturnType<typeof makeLayer> = null;
  private bakedEnergy = NaN;
  private stripKey = '';
  private needFull = true;
  private readonly dirty = new DirtyRects();
  private readonly box = new Float64Array(4);
  /** Moving strip parts recorded by the last STATIC pass: x0, y0, x1, y1 each. */
  private readonly stripDyn = new Float64Array((MAX_SLOTS - SLOT_STRIP_DYN) * 4);
  private stripDynN = 0;
  private pass: Pass = ALL;
  /** Pixels copied back from the static layer last frame (diagnostics / tests). */
  restoredPx = 0;

  constructor(readonly canvas: HTMLCanvasElement, style: CoachStyle = DEFAULT_COACH_STYLE, build: CoachBuild = DEFAULT_COACH_BUILD) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.mainCtx = ctx;
    this.style = style;
    this.build = build;
  }

  /** The coach's look (also used by the next / then thumbnails). */
  get style(): CoachStyle {
    return this.painter.style;
  }
  set style(s: CoachStyle) {
    if (s !== this.painter.style) this.invalidate();
    this.painter.style = s;
    this.nextPainter.style = s;
    this.afterPainter.style = s;
    this.warmPainter.style = s;
    this.warmMini.style = s;
  }

  /** Female or male version of the look (also the thumbnails). */
  get build(): CoachBuild {
    return this.painter.build;
  }
  set build(b: CoachBuild) {
    if (b !== this.painter.build) this.invalidate();
    this.painter.build = b;
    this.nextPainter.build = b;
    this.afterPainter.build = b;
    this.warmPainter.build = b;
    this.warmMini.build = b;
  }

  /** Forget the cached strip (its THEN figure shows the look) and redraw everything next frame. */
  invalidate(): void {
    this.stripKey = '';
    this.needFull = true;
  }

  /**
   * Set the internal resolution (device px) and recompute layout.
   * @param hudTop Where the play screen's bottom HUD (progress bar + time)
   *   starts, as a fraction of the height: the feet, their shadow and the
   *   strip stay above it. Omitted (previews, demo bench): layout as before.
   * @param cam Camera scoring is on: make room for the You tile and the score
   *   card (cameraLayout.ts; the result is in `camera`).
   */
  resize(w: number, h: number, showStrip = true, hudTop?: number, cam: CameraReserve | null = null): void {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const landscape = w / h >= 1.2;
    // A little air above the HUD; Infinity = no HUD to avoid.
    const hudY = hudTop === undefined ? Infinity : h * Math.max(0.7, Math.min(1, hudTop)) - h * 0.015;
    let figX: number, floorY: number, scale: number;
    let strip: Layout['strip'] = null;
    if (landscape) {
      scale = h * 0.6;
      // Feet / shadow reach about 0.05 x scale below the floor line.
      floorY = Math.min(h * 0.86, hudY - scale * FEET_BELOW_FLOOR);
      figX = showStrip ? w * 0.4 : w * 0.5;
      if (showStrip) strip = { x: w * 0.69, y: h * 0.15, w: w * 0.28, h: Math.min(h * 0.64, hudY - h * 0.15), vertical: true };
      if (cam && showStrip) {
        // Camera scoring, seen from far back: the coach large in what the You tile leaves, the strip under the score card.
        const cl = cameraLayout(w, h, hudY, cam);
        figX = (cl.figX0 + cl.figX1) / 2;
        scale = Math.min(h * FAR_SCALE, (cl.figX1 - cl.figX0) / 1.25);
        floorY = Math.min(h * 0.86, hudY - scale * FEET_BELOW_FLOOR);
        strip = { ...cl.strip!, vertical: true, far: true };
      }
    } else {
      scale = Math.min(h * 0.46, w * 0.7);
      floorY = h * (showStrip ? 0.65 : 0.84); // strip from 0.71: room for a foot stepped toward the viewer
      if (!showStrip) floorY = Math.min(floorY, hudY - scale * FEET_BELOW_FLOOR);
      figX = w * 0.5;
      if (showStrip) strip = { x: w * 0.05, y: h * 0.71, w: w * 0.9, h: Math.max(h * 0.12, Math.min(h * 0.2, hudY - h * 0.71)), vertical: false };
    }
    this.layout = { w, h, figX, floorY, scale, strip };
    this.camera = cam ? cameraLayout(w, h, hudY, cam) : null;
    const c = this.ctx;
    this.bgGrad = c.createLinearGradient(0, 0, 0, h);
    this.bgGrad.addColorStop(0, COLORS.bg0);
    this.bgGrad.addColorStop(0.75, COLORS.bg1);
    this.bgGrad.addColorStop(1, COLORS.bg0);
    this.floorGrad = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    this.floorGrad.addColorStop(0, 'rgba(120, 96, 220, 0.30)');
    this.floorGrad.addColorStop(1, 'rgba(120, 96, 220, 0)');
    this.glowGrad = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    this.glowGrad.addColorStop(0, 'rgba(255, 92, 138, 0.55)');
    this.glowGrad.addColorStop(0.55, 'rgba(255, 92, 138, 0.12)');
    this.glowGrad.addColorStop(1, 'rgba(255, 92, 138, 0)');
    this.glowGrad2 = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    this.glowGrad2.addColorStop(0, 'rgba(75, 227, 192, 0.45)');
    this.glowGrad2.addColorStop(1, 'rgba(75, 227, 192, 0)');
    // The still background, drawn once per size and copied every frame (cheaper than a full-screen gradient).
    this.base = makeLayer(this.canvas, w, h);
    if (this.base) {
      const b = this.base.ctx;
      b.fillStyle = this.bgGrad;
      b.fillRect(0, 0, w, h);
      b.fillStyle = COLORS.floor;
      b.fillRect(0, floorY, w, h - floorY);
    }
    this.glowLayer = null;
    this.staticLayer = null;
    this.bakedEnergy = NaN;
    this.stripKey = '';
    this.needFull = true;
    this.dirty.reset(w, h);
  }

  render(sk: Skeleton, scene: SceneInfo): void {
    const c = this.ctx;
    const L = this.layout;
    // Smooth the energy so section changes fade in over a couple of seconds.
    this.energy += (scene.energy - this.energy) * 0.03;
    const sp = this.quality.cached && this.quality.sprites && this.base ? sharedSpriteCache() : null;
    if (sp !== this.sprites) {
      this.sprites = sp;
      this.painter.sprites = this.nextPainter.sprites = this.afterPainter.sprites = sp;
      this.invalidate(); // the strip's still parts (THEN figure, panels) are drawn the other way
    }
    if (sp) sp.beginFrame(this.spriteBudget);
    this.goldLines = (this.gold?.level ?? 0) > 0.5;
    this.painter.gear = this.goldGear.use(this.gold, 0, this.build, scene.t);
    if (this.quality.cached && this.base && this.cachedRender(sk, scene)) return;
    this.needFull = true; // back to cached drawing later: start from a clean copy
    this.background(scene);
    this.cueUnder(c, sk);
    this.painter.draw(c, sk, L.figX, L.floorY, L.scale, scene.t);
    this.cueOver(c, sk);
    if (scene.strip && L.strip) this.strip(scene.strip, scene.t);
  }

  /** Background with the glows following the beat (Full). */
  private background(scene: SceneInfo): void {
    const c = this.ctx;
    const L = this.layout;
    c.globalAlpha = 1;
    if (this.base) c.drawImage(this.base.canvas, 0, 0);
    else {
      c.fillStyle = this.bgGrad!;
      c.fillRect(0, 0, L.w, L.h);
      // Floor plane.
      c.fillStyle = COLORS.floor;
      c.fillRect(0, L.floorY, L.w, L.h - L.floorY);
    }
    // Beat pulse: smooth, at most once per beat (every 2 at half time), small.
    const ph = scene.half ? scene.beat / 2 : scene.beat;
    const f = ph - Math.floor(ph);
    const pulse = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * f), 3);
    this.glows(c, this.energy, pulse, scene.t);
    this.rings(c, ph);
    c.globalAlpha = 1;
  }

  /** Camera scoring's cue under the dancer: the floor ring (cueDraw.ts). */
  private cueUnder(c: CanvasRenderingContext2D, _sk: Skeleton): void {
    const L = this.layout;
    if (this.gold) drawGoldHalo(c, this.gold, L.figX, L.floorY, L.scale, this.sprites);
    const q = this.cue;
    if (!q || !(q.alpha > 0.01)) return;
    drawCueRing(c, q, L.figX, L.floorY, L.scale, this.sprites);
    c.globalAlpha = 1;
  }

  /** Camera scoring's cue over the dancer just drawn: each wrong part coloured over (cueDraw.ts), and the side bands. */
  private cueOver(c: CanvasRenderingContext2D, sk: Skeleton): void {
    const q = this.cue;
    if (q && q.alpha > 0.01) {
      drawPartCue(c, this.painter, q, this.layout.scale);
      c.globalAlpha = 1;
    }
    // While camera scoring is on: the side bands at wrists and ankles, over the wash (sideMarks.ts).
    if (this.camera) drawSideMarks(c, this.painter, sk, this.layout.scale);
  }

  /** Back glows + floor spotlight onto `c` at energy `e` and beat pulse `pulse` (0..1). */
  private glows(c: CanvasRenderingContext2D, e: number, pulse: number, t: number): void {
    const L = this.layout;
    // Back glow behind the coach.
    const gx = L.figX, gy = L.floorY - L.scale * 0.6;
    const gr = L.scale * (0.85 + 0.25 * e);
    c.save();
    c.translate(gx, gy);
    c.scale(gr * 1.15, gr);
    c.globalAlpha = 0.18 + 0.32 * e + 0.08 * e * pulse;
    c.fillStyle = this.glowGrad!;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
    // A second, slowly drifting teal glow for depth in high-energy sections.
    if (e > 0.35) {
      const drift = Math.sin(t * 0.25) * L.scale * 0.5;
      c.save();
      c.translate(gx + drift, gy - L.scale * 0.15);
      c.scale(gr * 0.9, gr * 0.75);
      c.globalAlpha = (e - 0.35) * 0.45;
      c.fillStyle = this.glowGrad2!;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    // Floor spotlight.
    c.save();
    c.translate(L.figX, L.floorY);
    c.scale(L.scale * 0.75, L.scale * 0.12);
    c.globalAlpha = 0.8 + 0.2 * pulse * e;
    c.fillStyle = this.floorGrad!;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  /** Bar rings on the floor in energetic sections (one per bar: slow). `ph` = beat phase. */
  private rings(c: CanvasRenderingContext2D, ph: number): void {
    const e = this.energy;
    if (e <= 0.5) return;
    const L = this.layout;
    const bar = ph / 4;
    const bf = bar - Math.floor(bar);
    if (this.sprites) {
      c.globalAlpha = (e - 0.5) * 0.9 * (1 - bf) * (1 - bf);
      spriteRing(this.sprites, c, COLORS.band, L.figX, L.floorY, L.scale * (0.25 + bf * 0.9), L.scale * (0.04 + bf * 0.14), Math.max(1, L.scale * 0.006));
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      return;
    }
    c.save();
    c.globalAlpha = (e - 0.5) * 0.9 * (1 - bf) * (1 - bf);
    c.strokeStyle = COLORS.band;
    c.lineWidth = Math.max(1, L.scale * 0.006);
    c.beginPath();
    c.ellipse(L.figX, L.floorY, L.scale * (0.25 + bf * 0.9), L.scale * (0.04 + bf * 0.14), 0, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }

  /**
   * Smooth tiers: copy back only what changed from the static layer, then
   * draw the moving parts. False when a layer couldn't be made (Full instead).
   */
  private cachedRender(sk: Skeleton, scene: SceneInfo): boolean {
    const L = this.layout;
    const main = this.mainCtx;
    // (Re)bake the glows when the section energy has moved on (a few times a song).
    if (!this.glowLayer || !(Math.abs(this.energy - this.bakedEnergy) < 0.08)) {
      this.glowLayer ??= makeLayer(this.canvas, L.w, L.h);
      if (!this.glowLayer) return false;
      const g = this.glowLayer.ctx;
      g.globalAlpha = 1;
      g.drawImage(this.base!.canvas, 0, 0);
      // The beat pulse's average brightness (mean of the cubed cosine is 5/16), no drift.
      this.glows(g, this.energy, 5 / 16, 0);
      g.globalAlpha = 1;
      this.bakedEnergy = this.energy;
      this.stripKey = '';
      this.needFull = true;
    }
    this.staticLayer ??= makeLayer(this.canvas, L.w, L.h);
    if (!this.staticLayer) return false;
    const st = this.staticLayer;
    const s = scene.strip && L.strip ? scene.strip : null;
    // (Gold borders are part of the strip's still parts: a gold section coming or going redraws them once.)
    const key = s ? stripKey(s) + (this.goldLines ? '\u0001gold' : '') : '';
    const D = this.dirty;
    if (key !== this.stripKey || this.needFull) {
      // The strip's still parts changed (new move, countdown): redraw them into the static layer.
      if (this.needFull) st.ctx.drawImage(this.glowLayer.canvas, 0, 0);
      else if (L.strip) {
        const r = stripBox(L.strip);
        st.ctx.drawImage(this.glowLayer.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1], r[0], r[1], r[2] - r[0], r[3] - r[1]);
      }
      this.stripDynN = 0;
      if (s && L.strip) {
        this.ctx = st.ctx;
        this.pass = STATIC;
        this.strip(s, scene.t);
        this.pass = ALL;
        this.ctx = main;
        const r = stripBox(L.strip);
        D.add(SLOT_STRIP, r[0], r[1], r[2], r[3]);
      }
      this.stripKey = key;
    }
    // This frame's moving parts.
    const ph = scene.half ? scene.beat / 2 : scene.beat;
    const b = this.box;
    this.painter.bounds(sk, L.figX, L.floorY, L.scale, b);
    D.add(SLOT_FIG, b[0], b[1], b[2], b[3]);
    if (this.energy > 0.5) {
      const bar = ph / 4;
      const bf = bar - Math.floor(bar);
      const rx = L.scale * (0.25 + bf * 0.9) + L.scale * 0.006 + 2, ry = L.scale * (0.04 + bf * 0.14) + L.scale * 0.006 + 2;
      D.add(SLOT_RINGS, L.figX - rx, L.floorY - ry, L.figX + rx, L.floorY + ry);
    }
    if (s) for (let i = 0; i < this.stripDynN; i++) D.add(SLOT_STRIP_DYN + i, this.stripDyn[i * 4], this.stripDyn[i * 4 + 1], this.stripDyn[i * 4 + 2], this.stripDyn[i * 4 + 3]);
    if ((this.cue && this.cue.alpha > 0.01) || (this.gold && this.gold.level > 0.01)) {
      // (The halo's box holds the ring's.)
      if (this.gold && this.gold.level > 0.01) goldHaloBox(L.figX, L.floorY, L.scale, b);
      else cueRingBox(L.figX, L.floorY, L.scale, b);
      D.add(SLOT_CUE, b[0], b[1], b[2], b[3]);
    }
    main.globalAlpha = 1;
    if (this.needFull) {
      main.drawImage(st.canvas, 0, 0);
      this.restoredPx = L.w * L.h;
      this.needFull = false;
    } else {
      this.restoredPx = D.restore(main, st.canvas);
    }
    D.swap();
    this.rings(main, ph);
    main.globalAlpha = 1;
    this.cueUnder(main, sk);
    this.painter.draw(main, sk, L.figX, L.floorY, L.scale, scene.t);
    this.cueOver(main, sk);
    if (s) {
      this.pass = MOVING;
      this.strip(s, scene.t);
      this.pass = ALL;
    }
    return true;
  }

  /** In a STATIC pass: remember a moving part's box so every frame repaints it. */
  private dyn(x0: number, y0: number, x1: number, y1: number): void {
    if (this.pass !== STATIC || this.stripDynN >= this.stripDyn.length / 4) return;
    const o = this.stripDynN++ * 4;
    this.stripDyn[o] = x0 - 2;
    this.stripDyn[o + 1] = y0 - 2;
    this.stripDyn[o + 2] = x1 + 2;
    this.stripDyn[o + 3] = y1 + 2;
  }

  /**
   * Fit text to a box: shrink the font (down to a floor), then ellipsize.
   * Measured at the rounded size actually drawn, with a small safety margin
   * so long names never run up against a card edge. Cached.
   */
  private fitFont(text: string, maxW: number, size: number, weight: number): { size: number; text: string } {
    const key = `${text}|${Math.round(maxW)}|${Math.round(size)}|${weight}|${this.layout.h}`;
    const hit = this.fontCache.get(key);
    if (hit !== undefined) return hit;
    const fit = fitText(this.ctx, text, maxW, size, weight, textFloor(size, this.layout.h, 0.55), FONT_STACK);
    if (this.fontCache.size > 400) this.fontCache.clear();
    this.fontCache.set(key, fit);
    return fit;
  }

  private text(text: string, x: number, y: number, size: number, weight: number, color: string, maxW: number): void {
    if (this.pass === MOVING) return;
    const c = this.ctx;
    const fit = this.fitFont(text, maxW, size, weight);
    if (!fit.text) return;
    c.font = `${weight} ${fit.size}px ${FONT_STACK}`;
    c.fillStyle = color;
    c.fillText(fit.text, x, y);
  }

  /** A label (fitLabel: smaller as far as MIN_TEXT, then without its last parts; never cut). */
  private label(parts: readonly string[], sep: string, x: number, y: number, size: number, weight: number, color: string, maxW: number): void {
    if (this.pass === MOVING) return;
    const f = this.names.label(this.ctx, parts, sep, maxW, size, this.layout.h, weight);
    if (f.text) this.text(f.text, x, y, f.size, weight, color, maxW);
  }

  /** A name laid out in its box (fitName): `maxW` wide, its lines' ink within [top, bottom], centred on `centre` (the ink centre of its design line, so a name that fits at `size` stays where it was). */
  private name(text: string, x: number, maxW: number, size: number, top: number, bottom: number, centre: number, k: number, weight: number, color: string): void {
    if (this.pass === MOVING) return;
    const f = this.names.fit(this.ctx, text, maxW, size, bottom - top, this.layout.h, k, weight);
    let y = nameBaseline(f, centre, top, bottom);
    for (const line of f.lines) {
      this.text(line, x, y, f.size, weight, color, maxW);
      y += f.step;
    }
  }

  private panel(x: number, y: number, w: number, h: number, r: number, line0: string): void {
    if (this.pass === MOVING) return;
    const c = this.ctx;
    const line = this.goldLines ? GOLD_LINE : line0;
    if (this.sprites) {
      spritePanel(this.sprites, c, x, y, w, h, r, COLORS.panel, line, Math.max(2, this.layout.h * 0.003));
      c.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
    c.fillStyle = COLORS.panel;
    c.fill();
    c.strokeStyle = line;
    c.lineWidth = Math.max(2, this.layout.h * 0.003);
    c.stroke();
  }

  private strip(s: StripInfo, t: number): void {
    const c = this.ctx;
    const S = this.layout.strip!;
    const H = this.layout.h;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    const pad = H * 0.022;
    const rad = H * 0.022;
    const gap = H * CARD_GAP;
    const soon = s.beatsToChange <= 4;
    const dots = soon && Number.isFinite(s.beatsToChange);
    // The NOW card's label row: the label, and at its right end the countdown dots, as wide as this bar's dots
    // are. The row's bottom (where the name may start) counts the dots whether shown or not, so nothing jumps.
    const labelRow = (w: number, y: number, size: number, barH: number, dotY: number, sep: string, combo: string): number => {
      const parts = s.sig ? ['NOW', combo] : s.style ? ['NOW', ...s.style.toUpperCase().split(' · ')] : ['NOW'];
      this.label(parts, sep, S.x + pad, y, size, 800, s.sig ? COLORS.band : COLORS.muted, w - pad * 2 - (dots ? dotsWidth(dotsH(w, barH)) + gap : 0));
      return rowBottom(y, size, barH, dotY);
    };
    const rowBottom = (y: number, size: number, barH: number, dotY: number) => Math.max(y + size * TEXT_DESCENT, dotY + barH / 2);
    // The dots' size in a card `w` wide (rowDots).
    const dotsH = (w: number, barH: number) => rowDots(c, barH, w - pad * 2, H, gap, FONT_STACK);

    if (S.vertical && S.far) {
      // Camera scoring's far view: NOW large (the name on up to two big lines), NEXT under it, no THEN.
      const nowH = Math.max(S.h * 0.56, H * 0.24);
      const barH = H * 0.03;
      const dotY = S.y + pad + H * 0.016;
      const barY = S.y + nowH - pad - barH;
      const tw = S.w - pad * 2;
      this.panel(S.x, S.y, S.w, nowH, rad, COLORS.panelLine);
      const top = labelRow(S.w, S.y + pad + H * 0.026, H * 0.026, barH, dotY, '  ·  ', 'SONG COMBO');
      // The name, centred between the label row and the bar (fitName: on up to three lines, all at one size).
      const room0 = top + gap, room1 = barY - gap;
      this.name(s.now, S.x + pad, tw, Math.floor(Math.min(H * 0.085, nowH * 0.3)), room0, room1, (room0 + room1) / 2, 1.08, 900, COLORS.ink);
      this.progress(S.x + pad, barY, tw, barH, s, soon, dotY, dotsH(S.w, barH));
      const cardGap = H * 0.02;
      this.card(s.next, 'NEXT', S.x, S.y + nowH + cardGap, S.w, S.h - nowH - cardGap, soon, this.nextPainter, t, 1, 1.35);
    } else if (S.vertical) {
      // NOW: the label row, the name, the bar (a little over the bottom padding); the card as tall as designed
      // or as its content needs (the name's descenders clear of the bar).
      const barH = H * 0.022, below = H * 0.008;
      const dotY = S.y + pad + H * 0.013;
      const labelY = S.y + pad + H * 0.022, labelSize = H * 0.024;
      const nameSize = H * 0.048;
      const nameY = Math.max(S.y + pad + H * 0.075, rowBottom(labelY, labelSize, barH, dotY) + gap + nameSize * TEXT_ASCENT);
      const nowH = Math.max(S.h * 0.25, H * 0.16, nameY + nameSize * TEXT_DESCENT + gap + barH + below + pad - S.y);
      const barY = S.y + nowH - pad - below - barH;
      this.panel(S.x, S.y, S.w, nowH, rad, COLORS.panelLine);
      const top = labelRow(S.w, labelY, labelSize, barH, dotY, '  ·  ', 'SONG COMBO');
      // The name in the room between the label row and the bar, centred where its design line is.
      this.name(s.now, S.x + pad, S.w - pad * 2, nameSize, top + gap, barY - gap, inkCentre(nameY, nameSize), 1.08, 900, COLORS.ink);
      this.progress(S.x + pad, barY, S.w - pad * 2, barH, s, soon, dotY, dotsH(S.w, barH));
      // NEXT (animated) and THEN (static) cards.
      const cardGap = H * 0.02;
      const nextY = S.y + nowH + cardGap;
      const nextH = S.h * 0.4;
      this.card(s.next, 'NEXT', S.x, nextY, S.w, nextH, soon, this.nextPainter, t, 1);
      const afterY = nextY + nextH + cardGap;
      const afterH = S.h - (afterY - S.y);
      if (afterH > H * 0.06 && s.after) this.card(s.after, 'THEN', S.x, afterY, S.w, afterH, false, this.afterPainter, t, 0.85);
    } else {
      // Across the bottom: NOW as wide as designed, or as a name's column needs (nameColumn); NEXT and THEN share
      // the rest while each gets a name's column (the figure above its text, card()), else NEXT alone.
      const col = nameColumn(H), cardPad = H * 0.018;
      const wNow = Math.min(S.w, Math.max(S.w * 0.42, col + pad * 2));
      const barH = H * 0.02, below = H * 0.01;
      const dotY = S.y + pad + H * 0.012;
      const labelY = S.y + pad + H * 0.02, labelSize = H * 0.022;
      const barY = S.y + S.h - pad - below - barH;
      // The name at its design size and baseline; smaller (and up) only when the strip is too short for it between the label row and the bar.
      const top = rowBottom(labelY, labelSize, barH, dotY) + gap;
      const nameSize = Math.min(H * 0.04, (barY - gap - top) / (TEXT_ASCENT + TEXT_DESCENT));
      const nameY = Math.min(Math.max(S.y + pad + H * 0.065, top + nameSize * TEXT_ASCENT), barY - gap - nameSize * TEXT_DESCENT);
      this.panel(S.x, S.y, wNow, S.h, rad, COLORS.panelLine);
      labelRow(wNow, labelY, labelSize, barH, dotY, ' · ', 'COMBO');
      this.name(s.now, S.x + pad, wNow - pad * 2, nameSize, top, barY - gap, inkCentre(nameY, nameSize), 1.08, 900, COLORS.ink);
      this.progress(S.x + pad, barY, wNow - pad * 2, barH, s, soon, dotY, dotsH(wNow, barH));
      const cardGap = S.w * 0.02;
      const two = (S.w - wNow - cardGap * 2) / 2 >= col + cardPad * 2;
      const cw = two ? (S.w - wNow - cardGap * 2) / 2 : S.w - wNow - cardGap;
      this.card(s.next, 'NEXT', S.x + wNow + cardGap, S.y, cw, S.h, soon, this.nextPainter, t, 1);
      if (two && s.after) this.card(s.after, 'THEN', S.x + wNow + cardGap * 2 + cw, S.y, cw, S.h, false, this.afterPainter, t, 0.85);
    }
  }

  /** `dh`: the countdown dots' size (a bar's height; the bar's own unless the label row is short of room). */
  private progress(x: number, y: number, w: number, h: number, s: StripInfo, soon: boolean, dotY: number, dh = h): void {
    const c = this.ctx;
    const r = h / 2;
    if (this.pass === STATIC) {
      // Moving every frame: the bar, and the countdown dots at the end of the label row.
      this.dyn(x, y, x + w, y + h);
      this.dyn(x + w - dh * 5.5, dotY - dh * 0.5, x + w, dotY + dh * 0.5);
      // Sprite tiers: the bar's track and the unlit dots are still, so they live in the static layer.
      if (this.sprites) this.progressS(x, y, w, h, s, soon, dotY, dh, true);
      return;
    }
    if (this.sprites) {
      this.progressS(x, y, w, h, s, soon, dotY, dh);
      return;
    }
    c.fillStyle = 'rgba(255,255,255,0.14)';
    c.beginPath();
    c.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5);
    c.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
    c.closePath();
    c.fill();
    const p = Math.max(0, Math.min(1, s.progress));
    if (p > 0) {
      const fw = Math.max(h, w * p);
      c.fillStyle = soon ? COLORS.band : COLORS.left;
      c.beginPath();
      c.arc(x + r, y + r, r, Math.PI / 2, Math.PI * 1.5);
      c.arc(x + fw - r, y + r, r, -Math.PI / 2, Math.PI / 2);
      c.closePath();
      c.fill();
    }
    // Beat countdown dots for the last 4 beats before a change.
    if (soon && Number.isFinite(s.beatsToChange)) {
      const left = Math.ceil(s.beatsToChange - 1e-6);
      const dr = dh * 0.5;
      const y2 = dotY;
      for (let i = 0; i < 4; i++) {
        const cx = x + w - dr - i * dr * 3;
        c.beginPath();
        c.arc(cx, y2, dr, 0, Math.PI * 2);
        c.fillStyle = i < left ? COLORS.band : 'rgba(255,255,255,0.18)';
        c.fill();
      }
    }
  }

  /**
   * Progress bar + countdown dots in sprite tiers: `still` (static layer) =
   * the track and the unlit dots; else the fill (end-cap discs + a rect) and
   * the lit dots. Same shapes as the path drawing.
   */
  private progressS(x: number, y: number, w: number, h: number, s: StripInfo, soon: boolean, dotY: number, dh: number, still = false): void {
    const c = this.ctx;
    const sp = this.sprites!;
    const r = h / 2;
    const dots = soon && Number.isFinite(s.beatsToChange);
    const dr = dh * 0.5;
    if (still) {
      spritePanel(sp, c, x, y, w, h, r, 'rgba(255,255,255,0.14)', null, 0);
      if (dots) for (let i = 0; i < 4; i++) spriteEllipse(sp, c, 'rgba(255,255,255,0.18)', 1, 0, 0, 1, 0, 0, x + w - dr - i * dr * 3, dotY, dr, dr, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    const p = Math.max(0, Math.min(1, s.progress));
    if (p > 0) {
      const fw = Math.max(h, w * p);
      const col = soon ? COLORS.band : COLORS.left;
      spriteEllipse(sp, c, col, 1, 0, 0, 1, 0, 0, x + r, y + r, r, r, 0);
      spriteEllipse(sp, c, col, 1, 0, 0, 1, 0, 0, x + fw - r, y + r, r, r, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (fw > h) {
        c.fillStyle = col;
        c.fillRect(x + r, y, fw - h, h);
      }
    }
    if (dots) {
      const left = Math.ceil(s.beatsToChange - 1e-6);
      for (let i = 0; i < 4 && i < left; i++) spriteEllipse(sp, c, COLORS.band, 1, 0, 0, 1, 0, 0, x + w - dr - i * dr * 3, dotY, dr, dr, 0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Where the NEXT card's figure was last drawn (prewarming draws its poses there). */
  private readonly nextFig = { x: 0, floorY: 0, scale: 0 };

  /**
   * Prewarm (sprite tiers): make the sprites the main coach needs for pose
   * `sk`, within the frame's remaining budget. Draws nothing.
   */
  warm(sk: Skeleton, t: number): void {
    const sp = this.sprites;
    if (!sp || sp.budget <= 0) return;
    const L = this.layout;
    this.warmPainter.sprites = sp;
    this.warmPainter.draw(this.nullCtx, sk, L.figX, L.floorY, L.scale, t);
  }

  /** Prewarm the NEXT card's figure for pose `sk` (once the card has been drawn at its size). */
  warmNext(sk: Skeleton, t: number): void {
    const sp = this.sprites;
    const f = this.nextFig;
    if (!sp || sp.budget <= 0 || !(f.scale > 0)) return;
    this.warmMini.sprites = sp;
    this.warmMini.draw(this.nullCtx, sk, f.x - sk.p[J.PELVIS * 3] * f.scale, f.floorY, f.scale, t, { mini: true, shadow: false });
  }

  /** `k`: text size factor (the far view's NEXT card reads from across the room). */
  private card(card: StripCard | null, label: string, x: number, y: number, w: number, h: number, hot: boolean, painter: FigurePainter, t: number, alpha: number, k = 1): void {
    const H = this.layout.h;
    const pad = H * 0.018;
    const labelSize = H * 0.022 * k;
    this.panel(x, y, w, h, H * 0.022, hot ? COLORS.band : COLORS.panelLine);
    if (!card) {
      this.label([label], '', x + pad, y + pad + H * 0.02 * k, labelSize, 800, COLORS.muted, w - pad * 2);
      return;
    }
    // Figure on the left, label + name on the right; where that leaves the text narrower than a name's column
    // (nameColumn), the figure above the text, which gets the card's width (no figure in a card too short for both).
    const size = Math.min(H * 0.036 * k, h * 0.2);
    const m = H * CARD_INSET;
    const lead = (z: number) => H * 0.008 + lineStep(z, H, 1.12) - TEXT_ASCENT * z; // label baseline to the name's ink top
    const box = cardBox(x, y, w, h, Math.min(w * 0.42, h * 0.8), pad * 1.5, pad * 2, H, TEXT_ASCENT * labelSize + lead(size) + 2 * m);
    const { figW, figH } = box;
    const tx = box.tx, tw = box.tw;
    // The label and the name's lines as one block, centred in its part of the card (kept `m` inside its edges): the
    // name gets that height less the label's and the space between them (fitName).
    y = box.ty;
    h = box.th;
    const f = this.names.fit(this.ctx, card.name, tw, size, h - 2 * m - TEXT_ASCENT * labelSize - lead(size), H, 1.12, 850);
    // (The label to the first line spaced by the size asked for when the name is at that size, as the card always
    // has been; the lines by the size drawn.)
    const z = f.size === Math.round(size) ? size : f.size;
    const n = f.lines.length;
    const blockH = H * 0.03 * k + lineStep(z, H, 1.12) + (n - 1) * f.step;
    let ty = y + (h - blockH) / 2 + labelSize;
    // (Where the block reaches past the margin, it moves in: its ink is TEXT_ASCENT × the label size above the label's baseline.)
    const inkH = TEXT_ASCENT * labelSize + lead(z) + f.ink;
    ty = Math.max(y + m, Math.min(y + h - m - inkH, ty - TEXT_ASCENT * labelSize)) + TEXT_ASCENT * labelSize;
    this.label([label], '', tx, ty, labelSize, 800, hot ? COLORS.band : COLORS.muted, tw);
    ty += H * 0.008 + lineStep(z, H, 1.12);
    for (const line of f.lines) {
      this.text(line, tx, ty, f.size, 850, COLORS.ink, tw);
      ty += f.step;
    }
    if (card.skeleton && figW > 0) {
      // The NEXT figure dances (moving part); THEN's is a still pose (part of the static layer).
      // Its box: the card's left part (beside the text), or its top part (above it).
      const fy = box.y, fh = figH;
      const moving = painter === this.nextPainter;
      if (this.pass === STATIC && moving) {
        this.dyn(x + 2, fy + 2, x + 2 + figW, fy + fh - 2);
        return;
      }
      if (this.pass === MOVING && !moving) return;
      const top = fy + pad * 0.6;
      const bottom = fy + fh - pad * (box.above ? 0.2 : 0.8);
      const sc = (bottom - top) / 1.18;
      const cx = box.above ? x + w / 2 : x + pad * 0.5 + figW / 2;
      if (moving) {
        this.nextFig.x = cx;
        this.nextFig.floorY = bottom - sc * 0.02;
        this.nextFig.scale = sc;
      }
      this.ctx.save();
      if (this.sprites) this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.beginPath();
      this.ctx.rect(x + 2, fy + 2, figW, fh - 4);
      this.ctx.clip();
      painter.draw(this.ctx, card.skeleton, cx, bottom - sc * 0.02, sc, t, { mini: true, shadow: false, alpha });
      this.ctx.restore();
    }
  }
}

/** What the strip's still parts show: when it changes, the static layer's strip is redrawn. */
function stripKey(s: StripInfo): string {
  const soon = s.beatsToChange <= 4;
  const dots = soon && Number.isFinite(s.beatsToChange);
  const card = (c: StripCard | null) => (c ? `${c.name}|${c.skeleton ? 1 : 0}` : '-');
  return `${s.now}\u0001${s.sig ? 1 : 0}${soon ? 1 : 0}${dots ? 1 : 0}\u0001${s.style ?? ''}\u0001${card(s.next)}\u0001${card(s.after)}`;
}

/** The strip's rectangle with room for the panel outlines. */
function stripBox(S: { x: number; y: number; w: number; h: number }): [number, number, number, number] {
  return [Math.floor(S.x - 6), Math.floor(S.y - 6), Math.ceil(S.x + S.w + 6), Math.ceil(S.y + S.h + 6)];
}

// ---------------------------------------------------------------------------
// Preview (style chooser cards): one figure dancing a move, no stage / strip.

export interface CoachPreviewOptions {
  /** Catalogue move to loop (default 'step-clap'). */
  moveId?: string;
  /** Clock in seconds (e.g. performance.now() / 1000); the move loops on it. */
  timeSec?: number;
  /** Tempo of the loop (default 120). */
  bpm?: number;
  /** Fill the canvas with the stage colours first (default true). */
  background?: boolean;
  /** Female or male version (default female). */
  build?: CoachBuild;
}

const PREVIEW_MOVE = 'step-clap';
const preview = {
  ev: new PoseEvaluator(),
  pose: createPose(),
  sk: createSkeleton(),
  plans: new Map<string, LoopPlan>(),
  painters: new WeakMap<HTMLCanvasElement, FigurePainter>(),
};

/**
 * Draw one frame of the coach in `style` dancing a looping move onto
 * `canvas` (its full pixel size). Call it per animation frame for a live
 * card, or once with a fixed `timeSec` for a still. Reuses per-canvas state,
 * so the per-frame path allocates nothing.
 */
export function drawCoachPreview(canvas: HTMLCanvasElement, style: CoachStyle, opts: CoachPreviewOptions = {}): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  const bpm = opts.bpm ?? 120;
  const id = opts.moveId ?? PREVIEW_MOVE;
  const key = `${id}@${bpm}`;
  let plan = preview.plans.get(key);
  if (!plan) {
    const move = findMove(id) ?? findMove(PREVIEW_MOVE)!;
    plan = loopPlan(move, 60 / bpm);
    preview.plans.set(key, plan);
  }
  const loop = plan.loopBeats * plan.period;
  const t = opts.timeSec ?? 0;
  preview.ev.evaluate(plan, ((t % loop) + loop) % loop, preview.pose, { energy: 0.5 });
  const sk = solveSkeleton(preview.pose, preview.sk);
  let painter = preview.painters.get(canvas);
  if (!painter) {
    painter = new FigurePainter();
    preview.painters.set(canvas, painter);
  }
  painter.style = style;
  painter.build = opts.build ?? DEFAULT_COACH_BUILD;
  const floorY = h * 0.93;
  const scale = Math.min(h * 0.8, w * 1.2);
  if (opts.background !== false) {
    ctx.fillStyle = COLORS.bg1;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = COLORS.floor;
    ctx.fillRect(0, floorY, w, h - floorY);
  }
  // Keep a travelling move centred on the card.
  painter.draw(ctx, sk, w / 2 - sk.p[J.PELVIS * 3] * scale, floorY, scale, t, { shadow: true });
}
