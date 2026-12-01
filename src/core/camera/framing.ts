/**
 * Camera scoring's "get ready" gate: is every joint the scoring needs inside
 * the camera frame, and if not, what to tell the player.
 *
 * Head, shoulders, hands, hips and knees must be in; the feet are welcome but
 * not needed (a laptop camera needs the player far back to see them): with
 * the knees in, the lower legs the camera can't see are left out of the score
 * (score.ts), and the advice suggests stepping back without holding anyone up.
 *
 * When the body is cut at only one end of the picture and there is room at
 * the other (a laptop on a low table, its camera looking at the player's
 * legs), the advice is to tilt the camera rather than step back. Hands may
 * leave the picture while dancing (score.ts follows a limb past the edge),
 * but the get-ready check still wants them in.
 *
 * Pure TypeScript (no DOM).
 */

import { BJ, NUM_BODY_JOINTS, type Body2D } from './body';

/** Body parts named in the guidance (R / L = the player's own right / left). */
export type BodyPart = 'head' | 'shoulders' | 'right hand' | 'left hand' | 'hips' | 'knees' | 'feet';

const PARTS: readonly (readonly [BodyPart, readonly number[]])[] = [
  ['head', [BJ.HEAD]],
  ['shoulders', [BJ.SH_R, BJ.SH_L]],
  ['right hand', [BJ.EL_R, BJ.HA_R]],
  ['left hand', [BJ.EL_L, BJ.HA_L]],
  ['hips', [BJ.HIP_R, BJ.HIP_L]],
  ['knees', [BJ.KN_R, BJ.KN_L]],
  ['feet', [BJ.AN_R, BJ.AN_L]],
];

export interface FrameCheck {
  /** Seen at all. */
  seen: boolean;
  /** Every needed joint inside the frame (down to the knees): scoring can start. */
  ok: boolean;
  /** ...and the feet too: every limb counts. */
  full: boolean;
  /** Parts out of the frame (in PARTS order). */
  missing: BodyPart[];
  /** Free picture above the top of the head (and raised hands), frame heights; NaN when the head isn't seen. */
  topRoom: number;
  /** Free picture below the feet, frame heights; NaN when the feet aren't seen. */
  bottomRoom: number;
}

/** Room (frame heights) at one end of the picture that makes tilting the camera the advice for a body cut at the other. */
export const TILT_ROOM = 0.15;
/** A head reaches this many head radii above the nose. */
const HEAD_TOP = 1.5;

export function checkFrame(b: Body2D | null): FrameCheck {
  if (!b) return { seen: false, ok: false, full: false, missing: [], topRoom: NaN, bottomRoom: NaN };
  const missing: BodyPart[] = [];
  for (const [name, joints] of PARTS) if (joints.some((j) => !b.ok[j])) missing.push(name);
  let any = false;
  for (let j = 0; j < NUM_BODY_JOINTS; j++) if (b.ok[j]) any = true;
  const ok = missing.every((p) => p === 'feet');
  // (Body2D y is up from the picture's bottom edge, in frame heights.)
  let top = -Infinity;
  for (let j = 0; j < NUM_BODY_JOINTS; j++) if (b.ok[j]) top = Math.max(top, b.y[j]);
  const topRoom = b.ok[BJ.HEAD] ? 1 - Math.max(top, b.y[BJ.HEAD] + HEAD_TOP * b.headR) : NaN;
  const bottomRoom = b.ok[BJ.AN_R] && b.ok[BJ.AN_L] ? Math.min(b.y[BJ.AN_R], b.y[BJ.AN_L]) : NaN;
  return { seen: any, ok, full: missing.length === 0, missing, topRoom, bottomRoom };
}

/** The advice for a player who is in down to the knees (not a blocker). */
export const KNEES_IN_ADVICE = 'Knees are in. Step back a little more to count your feet too';
/** ...with room above the head: tilting the camera down brings the feet in. */
export const KNEES_IN_TILT_ADVICE = 'Knees are in. Tilt the camera down a little (or step back) to count your feet too';

/** What one player should do, or null when they are fully in the frame (a hint, not a blocker, when only the feet are out). */
export function frameAdvice(c: FrameCheck): string | null {
  if (c.full) return null;
  const roomAbove = c.topRoom >= TILT_ROOM, roomBelow = c.bottomRoom >= TILT_ROOM;
  if (c.ok) return roomAbove ? KNEES_IN_TILT_ADVICE : KNEES_IN_ADVICE;
  if (!c.seen) return 'Step in front of the camera';
  const m = new Set(c.missing);
  const top = m.has('head') || m.has('shoulders');
  const bottom = m.has('knees') || m.has('hips');
  if (top && bottom) return 'Step back so your whole body is in the frame';
  if (bottom) {
    return `${roomAbove ? 'Tilt the camera down a little' : 'Step back'}: ${m.has('hips') ? 'your legs are' : 'your knees are'} out of the frame`;
  }
  if (top) return `${roomBelow ? 'Tilt the camera up a little' : 'Step back'}: your head is out of the frame`;
  const hands = c.missing.filter((p) => p === 'right hand' || p === 'left hand');
  if (hands.length === 2) return 'Step back: your hands are out of the frame';
  return `Move toward the middle: your ${hands[0]} is out of the frame`;
}

/**
 * The gate's guidance for all players: null when everyone is fully in. Two
 * players get "Player 1: ..." lines. With everyone in down to the knees
 * (every check ok) it is only a hint: the gate opens anyway.
 */
export function gateAdvice(checks: readonly FrameCheck[]): string[] | null {
  return adviceLines(checks.map(frameAdvice));
}

/** Each player's advice (null = fully in) as the card's lines: null when there is none. */
export function adviceLines(each: readonly (string | null)[]): string[] | null {
  if (each.every((a) => a === null)) return null;
  if (each.length === 1) return [each[0]!];
  const out: string[] = [];
  each.forEach((a, i) => {
    if (a) out.push(`Player ${i + 1} (${i === 0 ? 'left' : 'right'}): ${a.charAt(0).toLowerCase()}${a.slice(1)}`);
  });
  return out;
}

/** A new piece of advice replaces the shown one once the shown one has been out of date this long (ms)... */
export const ADVICE_SETTLE_MS = 400;
/** ...and the shown one has been up at least this long, to be read. */
export const ADVICE_MIN_SHOW_MS = 1200;

/**
 * One line of advice, held steady: it changes only when what it says has
 * been out of date for ADVICE_SETTLE_MS (then to whatever is true at that
 * moment), and never sooner than ADVICE_MIN_SHOW_MS after the last change.
 * The first advice shows at once. Calling it again with the same input is harmless.
 */
export class HeldAdvice {
  private shown: string | null = null;
  private started = false;
  private shownAt = -Infinity;
  private staleSince: number | null = null;

  update(want: string | null, now: number): string | null {
    if (!this.started) {
      this.started = true;
      this.set(want, now);
    } else if (want === this.shown) {
      this.staleSince = null;
    } else {
      this.staleSince ??= now;
      if (now - this.staleSince >= ADVICE_SETTLE_MS && now - this.shownAt >= ADVICE_MIN_SHOW_MS) this.set(want, now);
    }
    return this.shown;
  }

  reset(): void {
    this.started = false;
    this.shown = null;
    this.staleSince = null;
  }

  private set(want: string | null, now: number): void {
    this.shown = want;
    this.shownAt = now;
    this.staleSince = null;
  }
}
