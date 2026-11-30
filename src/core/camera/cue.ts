/**
 * Camera scoring's "what am I doing wrong" cue: which of the player's body
 * parts are wrong (lit on the dancer and on the player's shape) and one
 * steady overall match (the colour of the ring under the dancer).
 *
 * Pure TypeScript (no DOM).
 *
 * Two sources, so a rating and what lights up always agree:
 *
 * - A judged beat (MatchCue.judge). When a beat is rated OK or Miss, the
 *   parts that cost it its points (score.ts partsToLight, from the numbers
 *   that made the rating) light up solid, with a short pulse, and stay lit
 *   until the next judged beat or JUDGED_HOLD_MS. A Perfect or Good beat
 *   puts everything out for as long. Nothing else is shown meanwhile.
 * - Between judged beats (a long gap, a grace beat, the dancer turned away),
 *   the live match: each part's best against the dancer's shapes over the
 *   last CUE_LATE_SEC (RecentTargets; players follow, so they are a little
 *   late), smoothed and held so nothing flickers. A part lights only after
 *   staying under the level's cueOff for a moment and goes out once clearly
 *   right again, without a judged beat's pulse. A part the camera can't see
 *   shows nothing live.
 *
 * Handedness: limb l of the player (LIMBS order, the player's right = the
 * screen right in the mirrored view) is compared with limb l of the coach,
 * whose "R" joints are also drawn on the screen right (body.ts), so the
 * highlighted coach limb is on the same side of the screen as the player's
 * wrong limb in their mirror image.
 */

import { NUM_PARTS, copyBody, createBody, type Body2D } from './body';
import { createPartMatch, matchBodies } from './score';
import { CARDIO, type Strictness } from './strictness';

/** How far back (s) the live cue looks for the dancer's shape the player is copying. */
export const CUE_LATE_SEC = 0.4;
/** The dancer's recent shapes are kept at least this far apart (s). */
export const CUE_STEP_SEC = 0.05;
/** Smoothing time constants (ms): each part's match, and the overall match. */
export const LIMB_TAU_MS = 220;
export const MATCH_TAU_MS = 450;
/** A part lights up live once its smoothed match has stayed under the level's cueOff for this long (ms). */
export const LIMB_HOLD_MS = 300;
/**
 * How strongly a live-lit part shows. Solid like a judged beat's (a see-through
 * part reads as a smudge on the coloured clothes); the live cue is calmer in
 * coming on only after a moment and never pulsing.
 */
export const LIVE_STRENGTH = 1;
/** A judged beat's parts stay lit (or, after a Perfect / Good, everything stays out) this long at most (ms): about a beat. */
export const JUDGED_HOLD_MS = 900;
/** The pulse on a judged beat's parts (ms from full to none). */
export const PULSE_MS = 300;
/** Parts come on this fast (ms from 0 to 1)... */
export const RISE_MS = 80;
/** ...and fade, and the whole cue fades in and out, this fast. */
export const FADE_MS = 220;
/** The cue stays up this long (ms) after the last judgeable frame (a missed tracker result isn't leaving). */
export const CUE_HOLD_MS = 500;

/** What a renderer draws for one dancer. */
export interface CoachCue {
  /** 0..1: the whole cue's opacity (0 = draw nothing). */
  alpha: number;
  /** Smoothed overall match on Cardio's scale (0..1; see cueColor), whatever the level. */
  match: number;
  /** Per part (body.ts PART_NAMES: the 8 limb segments, then the torso), 0..1: how strongly it is lit (1 = solid). */
  parts: Float64Array;
  /** 0..1: the pulse of a judged beat's lit parts (1 on the beat, then fading). */
  pulse: number;
}

/** A match at a level's cut-offs onto Cardio's scale (so the ring's colours mean the same rating on every level). */
export function cardioScale(m: number, strict: Strictness): number {
  if (!Number.isFinite(m)) return m;
  const a = strict.cuts, b = CARDIO.cuts;
  const xs = [0, a[2], a[1], a[0], 1], ys = [0, b[2], b[1], b[0], 1];
  if (m <= 0) return m;
  for (let i = 1; i < xs.length; i++) if (m <= xs[i]) return ys[i - 1] + ((m - xs[i - 1]) / (xs[i] - xs[i - 1])) * (ys[i] - ys[i - 1]);
  return m;
}

/** The dancer's shapes over the last moments, to compare a (late) player with. */
export class RecentTargets {
  private readonly bodies: Body2D[];
  private readonly times: Float64Array;
  private n = 0;
  private head = 0;
  private readonly pm = createPartMatch();

  constructor(size = Math.ceil(CUE_LATE_SEC / CUE_STEP_SEC) + 2) {
    this.bodies = Array.from({ length: size }, createBody);
    this.times = new Float64Array(size);
  }

  /** Forget everything (a seek, a new song). */
  clear(): void {
    this.n = 0;
  }

  /** The dancer's shape at song time t (null: nothing to judge). Kept CUE_STEP_SEC apart; time going back clears. */
  push(t: number, target: Body2D | null): void {
    const last = this.n ? this.times[(this.head - 1 + this.times.length) % this.times.length] : -Infinity;
    if (t < last) this.n = 0;
    else if (t - last < CUE_STEP_SEC) return;
    if (!target) return;
    copyBody(target, this.bodies[this.head]);
    this.times[this.head] = t;
    this.head = (this.head + 1) % this.times.length;
    this.n = Math.min(this.n + 1, this.times.length);
  }

  /**
   * The player's best score per part (into `parts`, NaN = can't be judged)
   * against the shapes of the last CUE_LATE_SEC before t, and the best
   * overall match (null: nothing to compare). A part the camera doesn't see
   * on the player is NaN: the live cue doesn't point at what it can't see.
   */
  best(player: Body2D, t: number, parts: Float64Array, strict: Strictness = CARDIO): number | null {
    parts.fill(NaN);
    let best: number | null = null;
    const L = this.times.length;
    const pm = this.pm;
    for (let i = 0; i < this.n; i++) {
      const k = (this.head - 1 - i + L) % L;
      const age = t - this.times[k];
      if (age > CUE_LATE_SEC + 1e-9) break;
      if (age < -CUE_STEP_SEC) continue;
      const m = matchBodies(player, this.bodies[k], null, strict, pm);
      if (m !== null && (best === null || m > best)) best = m;
      for (let p = 0; p < NUM_PARTS; p++) {
        const v = pm.score[p];
        if (Number.isFinite(v) && !pm.unseen[p] && !(v <= parts[p])) parts[p] = v;
      }
    }
    return best;
  }
}

/** One player's cue: the live match smoothed with hysteresis, overridden by each judged beat for a moment. */
export class MatchCue {
  readonly cue: CoachCue = { alpha: 0, match: 0, parts: new Float64Array(NUM_PARTS), pulse: 0 };
  /** The level (thresholds of the live cue; the ring's scale). */
  strict: Strictness = CARDIO;
  private readonly smooth = new Float64Array(NUM_PARTS).fill(NaN);
  private readonly offFor = new Float64Array(NUM_PARTS);
  private readonly lit = new Uint8Array(NUM_PARTS);
  private readonly judged = new Uint8Array(NUM_PARTS);
  private judgedAny = false;
  private judgedAt = -Infinity;
  private judgedUntil = -Infinity;
  private match = NaN;
  private lastSeen = -Infinity;

  reset(): void {
    this.cue.alpha = 0;
    this.cue.pulse = 0;
    this.cue.parts.fill(0);
    this.smooth.fill(NaN);
    this.offFor.fill(0);
    this.lit.fill(0);
    this.judged.fill(0);
    this.judgedAny = false;
    this.judgedAt = this.judgedUntil = -Infinity;
    this.match = NaN;
    this.lastSeen = -Infinity;
  }

  /**
   * A judged beat at wall time `now` (ms): `lit` the parts to light (null or
   * none: a Perfect / Good, or nobody seen), `match` its match. Shown until
   * the next judged beat or `holdMs`.
   */
  judge(lit: Uint8Array | null, match: number, now: number, holdMs = JUDGED_HOLD_MS): void {
    let any = false;
    for (let p = 0; p < NUM_PARTS; p++) {
      const v = lit ? lit[p] : 0;
      this.judged[p] = v;
      if (v) any = true;
    }
    this.judgedAny = any;
    this.judgedAt = now;
    this.judgedUntil = now + holdMs;
    // The ring agrees with the rating at once, and the live cue starts again from what was judged.
    if (Number.isFinite(match)) this.match = cardioScale(match, this.strict);
    for (let p = 0; p < NUM_PARTS; p++) {
      this.offFor[p] = 0;
      this.lit[p] = this.judged[p];
    }
  }

  /**
   * One frame: `parts` (per part 0..1, NaN = not judged) and `overall` (null:
   * nothing to judge this frame) at wall time `now` (ms), `dt` ms since the
   * last call. Returns the cue to draw.
   */
  update(parts: Float64Array | null, overall: number | null, now: number, dt: number): CoachCue {
    const d = Math.max(0, Math.min(200, Number.isFinite(dt) ? dt : 0));
    const c = this.cue;
    const S = this.strict;
    const judged = overall !== null && Number.isFinite(overall);
    if (judged) {
      this.lastSeen = now;
      const m = cardioScale(overall, S);
      this.match = Number.isFinite(this.match) ? this.match + (m - this.match) * (1 - Math.exp(-d / MATCH_TAU_MS)) : m;
    }
    const holding = now < this.judgedUntil;
    const showJudged = holding && this.judgedAny;
    const on = (now - this.lastSeen <= CUE_HOLD_MS || showJudged) && Number.isFinite(this.match);
    const fade = d / FADE_MS, rise = d / RISE_MS;
    c.alpha = on ? Math.min(1, c.alpha + fade) : Math.max(0, c.alpha - fade);
    if (on) c.match = this.match;
    else if (c.alpha === 0) this.match = NaN;
    for (let p = 0; p < NUM_PARTS; p++) {
      const v = judged && parts ? parts[p] : NaN;
      if (Number.isFinite(v)) {
        const s = this.smooth[p];
        this.smooth[p] = Number.isFinite(s) ? s + (v - s) * (1 - Math.exp(-d / LIMB_TAU_MS)) : v;
      } else if (!judged && now - this.lastSeen <= CUE_HOLD_MS) {
        // A missed tracker result: hold what is shown.
      } else this.smooth[p] = NaN;
      const s = this.smooth[p];
      if (!Number.isFinite(s)) {
        this.lit[p] = 0;
        this.offFor[p] = 0;
      } else if (this.lit[p]) {
        if (s > S.cueOn) {
          this.lit[p] = 0;
          this.offFor[p] = 0;
        }
      } else if (s < S.cueOff) {
        this.offFor[p] += d;
        if (this.offFor[p] >= LIMB_HOLD_MS) this.lit[p] = 1;
      } else this.offFor[p] = 0;
      // While a judged beat holds, it alone decides; then the live cue, calmer.
      const want = !on ? 0 : holding ? this.judged[p] : this.lit[p] ? LIVE_STRENGTH : 0;
      const k = c.parts[p];
      c.parts[p] = want > k ? Math.min(want, k + rise) : Math.max(want, k - fade);
    }
    c.pulse = showJudged ? Math.max(0, 1 - (now - this.judgedAt) / PULSE_MS) : 0;
    return c;
  }
}

/** A wrong part's colour (on the dancer and on the player's shape): a hot red-orange that none of the looks or player tints wear... */
export const WRONG_COLOR = '#ff3d14';
/** ...inside a dark edge and a white rim, so it reads on light, dark and coloured clothes alike. */
export const WRONG_EDGE = '#120e1f';
export const WRONG_RIM = '#ffffff';

/** Ring colours from far off (pink) through close (yellow) to matching (teal), in CUE_COLOR_STEPS steps (few, so sprite caches stay small). */
export const CUE_COLOR_STEPS = 9;
const STOPS: readonly [number, readonly [number, number, number]][] = [
  [0.35, [0xff, 0x5c, 0x8a]],
  [0.575, [0xff, 0xd8, 0x4a]],
  [0.8, [0x4b, 0xe3, 0xc0]],
];
const COLORS: readonly string[] = Array.from({ length: CUE_COLOR_STEPS }, (_, i) => {
  const m = STOPS[0][0] + ((STOPS[2][0] - STOPS[0][0]) * i) / (CUE_COLOR_STEPS - 1);
  const j = m <= STOPS[1][0] ? 0 : 1;
  const [m0, c0] = STOPS[j], [m1, c1] = STOPS[j + 1];
  const u = Math.max(0, Math.min(1, (m - m0) / (m1 - m0)));
  const hex = (k: number) => Math.round(c0[k] + (c1[k] - c0[k]) * u).toString(16).padStart(2, '0');
  return `#${hex(0)}${hex(1)}${hex(2)}`;
});

/** The ring's colour for a match (0..1, Cardio's scale): pink when far off, yellow when close, teal when matching. */
export function cueColor(match: number): string {
  const m = Number.isFinite(match) ? match : 0;
  const u = (m - STOPS[0][0]) / (STOPS[2][0] - STOPS[0][0]);
  return COLORS[Math.max(0, Math.min(CUE_COLOR_STEPS - 1, Math.round(u * (CUE_COLOR_STEPS - 1))))];
}
