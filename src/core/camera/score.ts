/**
 * Camera scoring maths: how close the player's body is to the coach's, the
 * Perfect / Good / OK / Miss ratings, combo multiplier, judging each beat on
 * the best match in a window around it, and which body parts cost a beat its
 * points (what lights up on the dancer).
 *
 * Pure TypeScript (no DOM).
 *
 * The judged parts (body.ts PART_NAMES) are each limb segment (upper arm,
 * forearm, thigh, shin) and the torso's lean (hips centre -> shoulders
 * centre). Each scores 1 while it points within the level's full-marks angle
 * of the way the coach's does (strictness.ts), falling linearly to 0 at its
 * zero angle. The match is the weighted mean of the judged parts, a part
 * weighing more the further the coach's (or the player's) is from standing
 * at rest (segmentWeight): what a move changes counts, what both leave
 * hanging counts little, so standing still does not pass for a move that
 * only differs in the arms, and a leg kicked out where the dancer stands
 * still is wrong.
 *
 * Left out: a part the coach points at the camera (too foreshortened to read
 * in 2D), a lower leg the camera can't see on the player (knees-up framing:
 * feet out of the bottom of the picture), and the part of a limb past the
 * picture's edge the way the dancer's points (a raised arm past the top). A
 * limb end just past the edge is followed with the tracker's estimate
 * (body.ts jointUsable). Any other part the camera can't see scores 0
 * (leaving the frame counts as misses).
 *
 * Leg lifts: a foot off the floor (legLift) is judged with the thigh, by how
 * much higher one foot is than the other, the dancer's real height against
 * the player's in the picture: a knee raised toward the camera hardly moves
 * the thigh in 2D but lifts the foot.
 *
 * Gold beats (gold.ts picks them: the first judged beat of each drop, or
 * of each chorus): hit Good or better, one scores GOLD_BONUS times its
 * points (on top of the multiplier); a Miss there is an ordinary Miss.
 *
 * The numbers were chosen by simulating players over the whole catalogue
 * (standing still, wrong poses, flailing, correct, late, sloppy, late on
 * move changes): on Cardio someone following the dancer a quarter second
 * late and 20-25° off lands mostly Good / Perfect, while standing still stays
 * mostly Miss and earns a few percent of a follower's points over a song.
 */

import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton } from '../coach/skeleton';
import { BJ, EDGE_MARGIN, LIMBS, NUM_PARTS, TORSO, angleGap, bodyFromSkeleton, jointUsable, segAngle, torsoAngle, torsoLength, torsoSeen, type Body2D } from './body';
import { rulesFor, topMultiplier, type ScoreRules } from './rules';
import { CARDIO, type Strictness } from './strictness';

/** Cardio's: a segment within this many degrees of the coach's scores full marks (tracking noise, a natural looseness)... */
export const LIMB_FULL_DEG = CARDIO.fullDeg;
/** ...and 0 from this far off. */
export const LIMB_ZERO_DEG = CARDIO.zeroDeg;
/** A coach part shows at least this fraction of its length to be judged (cos ~60°). */
export const FLAT_MIN = 0.5;
/** Weight of a coach part in its rest direction (standing, arms down, upright)... */
export const REST_WEIGHT = 0.03;
/** ...rising to 1 this far (deg) from it (a limb segment; the torso leans less, so sooner)... */
export const REST_FULL_DEG = 60;
export const TORSO_REST_FULL_DEG = 20;
/** The player's part counts toward its weight only from this far (deg) off rest (a sloppy hanging arm is not thrown out); the torso's in proportion. */
export const PLAYER_REST_SLACK = 45;
/** ...along this curve (> 1: parts a little off rest, where standing still is nearly right too, count little). */
export const REST_CURVE = 1.5;

/** Segments (limb * 2 + 0 upper, + 1 lower) the player may have out of the frame without it counting: the lower legs. */
export const OPTIONAL_SEGMENT: readonly boolean[] = LIMBS.map((_, l) => [false, l >= 2]).flat();

/** The rest direction of every segment: the coach standing with its arms down. */
const REST: readonly number[] = (() => {
  const b = bodyFromSkeleton(solveSkeleton(pose({}), createSkeleton()));
  return LIMBS.flatMap((l) => [segAngle(b, l[0], l[1]), segAngle(b, l[1], l[2])]);
})();
/** Upright. */
const TORSO_REST = 180;

const restCurve = (off: number, full: number) => REST_WEIGHT + (1 - REST_WEIGHT) * Math.pow(Math.min(1, off / full), REST_CURVE);

/**
 * How much segment k (0 upper, 1 lower) of limb l counts: REST_WEIGHT at
 * rest, 1 from REST_FULL_DEG away, going by whichever of the coach's and the
 * player's (when given, less PLAYER_REST_SLACK) is further from rest. So a
 * part the move leaves hanging counts little while the player leaves it
 * (more or less) hanging too, standing still earning nothing for it, but
 * fully once the player throws it out.
 */
export function segmentWeight(target: Body2D, l: number, k: number, player?: Body2D | null): number {
  const a = LIMBS[l][k], b = LIMBS[l][k + 1], rest = REST[l * 2 + k];
  let off = angleGap(segAngle(target, a, b), rest);
  if (player) off = Math.max(off, angleGap(segAngle(player, a, b), rest) - PLAYER_REST_SLACK);
  return restCurve(off, REST_FULL_DEG);
}

/** How much the torso counts: REST_WEIGHT upright, 1 from TORSO_REST_FULL_DEG of lean (the coach's or the player's, as segmentWeight). */
export function torsoWeight(target: Body2D, player?: Body2D | null): number {
  let off = angleGap(torsoAngle(target), TORSO_REST);
  if (player) off = Math.max(off, angleGap(torsoAngle(player), TORSO_REST) - PLAYER_REST_SLACK * (TORSO_REST_FULL_DEG / REST_FULL_DEG));
  return restCurve(off, TORSO_REST_FULL_DEG);
}

/** A segment's score for pointing `off` degrees away from the coach's: 1 up to the level's full-marks angle, 0 from its zero angle. */
export function segmentScore(off: number, strict: Strictness = CARDIO): number {
  return Math.max(0, Math.min(1, 1 - (off - strict.fullDeg) / (strict.zeroDeg - strict.fullDeg)));
}

/** The torso's score for leaning `off` degrees away from the coach's. */
export function torsoScore(off: number, strict: Strictness = CARDIO): number {
  return Math.max(0, Math.min(1, 1 - (off - strict.torsoFullDeg) / (strict.torsoZeroDeg - strict.torsoFullDeg)));
}

/**
 * Segment a -> b can't be read on the player because its far end is past the
 * picture's edge, and the tracker's estimate of it (however unsure) points
 * the way the dancer's does: a raised arm past the top, a leg kicked out past
 * the side. Not wrong, only not visible: left out of the match rather than
 * scored 0. (One that points another way, or is lost inside the picture,
 * still scores 0.)
 */
function outTheWay(player: Body2D, target: Body2D, a: number, b: number, strict: Strictness): boolean {
  if (!jointUsable(player, a)) return false;
  if (!(player.inside[b] < EDGE_MARGIN) || !Number.isFinite(player.x[b]) || !Number.isFinite(player.y[b])) return false;
  return angleGap(segAngle(player, a, b), segAngle(target, a, b)) < strict.zeroDeg;
}

/** A foot (or knee) this much higher than the other (leg lengths) starts to count as a lifted leg... */
export const LIFT_MIN = 0.1;
/** ...and fully from this high. */
export const LIFT_FULL = 0.25;
/** How much a clearly lifted leg weighs in the match (a limb segment far from rest weighs 1). */
export const LIFT_WEIGHT = 2.5;
/** The player's lift counts toward that weight only beyond this (a step, a foot nearer the camera reading a little high or low). */
export const LIFT_SLACK = 0.15;
/** The player's leg, hip to ankle, at least this many torso lengths (when the legs are bent or out of the picture). */
export const LEG_PER_TORSO = 1.6;

/**
 * Leg l's lift: how much higher its foot is than the other foot, the
 * dancer's (its real height, so a knee lifted toward the camera counts as
 * much as one to the side) against the player's (in the picture, in leg
 * lengths). That is what a 2D angle misses: a knee raised toward the camera
 * hardly changes the thigh's direction in the picture, but the foot leaves
 * the floor. With the feet out of the picture (knees-up framing) the knees'
 * heights are compared instead; with neither, null (not judged).
 *
 * Weight: none until the dancer's (or the player's, less LIFT_SLACK) lift
 * reaches LIFT_MIN, LIFT_WEIGHT from LIFT_FULL. Score: 1 within the level's
 * liftFull of the dancer's lift, 0 from liftZero.
 */
export function legLift(player: Body2D, target: Body2D, l: number, strict: Strictness = CARDIO): { w: number; s: number } | null {
  const o = l === 2 ? 3 : 2;
  const tips = [LIMBS[l][2], LIMBS[o][2], LIMBS[l][1], LIMBS[o][1]];
  let tip = -1, other = -1;
  if (jointUsable(player, tips[0]) && jointUsable(player, tips[1])) {
    tip = tips[0];
    other = tips[1];
  } else if (jointUsable(player, tips[2]) && jointUsable(player, tips[3])) {
    tip = tips[2];
    other = tips[3];
  } else return null;
  const dT = target.up[tip] - target.up[other];
  if (!Number.isFinite(dT)) return null;
  let scale = torsoLength(player) * LEG_PER_TORSO;
  for (const [h, an] of [
    [BJ.HIP_R, BJ.AN_R],
    [BJ.HIP_L, BJ.AN_L],
  ]) {
    if (jointUsable(player, h) && jointUsable(player, an)) scale = Math.max(scale, Math.hypot(player.x[an] - player.x[h], player.y[an] - player.y[h]));
  }
  if (!(scale > 1e-6)) return null;
  const dP = (player.y[tip] - player.y[other]) / scale;
  const t = Math.max(0, dT), p = Math.max(0, dP);
  const r = Math.max(t, p - LIFT_SLACK);
  if (!(r > LIFT_MIN)) return { w: 0, s: 1 };
  const w = LIFT_WEIGHT * Math.pow(Math.min(1, (r - LIFT_MIN) / (LIFT_FULL - LIFT_MIN)), REST_CURVE);
  const s = Math.max(0, Math.min(1, 1 - (Math.abs(t - p) - strict.liftFull) / (strict.liftZero - strict.liftFull)));
  return { w, s };
}

/** One comparison part by part (body.ts PART_NAMES order). */
export interface PartMatch {
  /** 0..1 per part; NaN = not judged. */
  score: Float64Array;
  /** Its weight in the match (0 = not judged). */
  weight: Float64Array;
  /** 1 = judged, but the camera didn't see it on the player (it scored 0). */
  unseen: Uint8Array;
}

export function createPartMatch(): PartMatch {
  return { score: new Float64Array(NUM_PARTS).fill(NaN), weight: new Float64Array(NUM_PARTS), unseen: new Uint8Array(NUM_PARTS) };
}

export function copyPartMatch(src: PartMatch, out: PartMatch): PartMatch {
  out.score.set(src.score);
  out.weight.set(src.weight);
  out.unseen.set(src.unseen);
  return out;
}

/**
 * The overall match (weighted mean of the judged parts), or null when
 * nothing can be judged. `player` null = nobody seen: every judged part
 * scores 0. Optional: the per-limb match into `out` (LIMBS order, NaN = not
 * judged), and every part's score and weight into `parts`.
 */
export function matchBodies(player: Body2D | null, target: Body2D, out?: Float64Array | null, strict: Strictness = CARDIO, parts?: PartMatch): number | null {
  let sum = 0, wsum = 0;
  if (parts) {
    parts.score.fill(NaN);
    parts.weight.fill(0);
    parts.unseen.fill(0);
  }
  for (let l = 0; l < LIMBS.length; l++) {
    const limb = LIMBS[l];
    let ls = 0, lw = 0;
    // The limb goes out of the picture the way the dancer's points: what is past the edge is left out.
    let goneOut = false;
    for (let k = 0; k < 2; k++) {
      const seg = l * 2 + k;
      const a = limb[k], b = limb[k + 1];
      // A leg's lift (a foot off the floor) is judged with its thigh, even when the thigh points at the camera.
      const lift = k === 0 && l >= 2 && player ? legLift(player, target, l, strict) : null;
      if (target.flat[seg] < FLAT_MIN && !lift) continue;
      const seen = !!player && jointUsable(player, a) && jointUsable(player, b);
      if (!seen && player && (goneOut || outTheWay(player, target, a, b, strict))) {
        goneOut = true;
        if (!lift) continue;
      }
      if (!seen && player && OPTIONAL_SEGMENT[seg]) continue;
      let w = 0, v = 0;
      if (target.flat[seg] >= FLAT_MIN && (seen || !goneOut)) {
        w = segmentWeight(target, l, k, seen ? player : null);
        v = seen ? segmentScore(angleGap(segAngle(player!, a, b), segAngle(target, a, b)), strict) : 0;
      }
      if (lift && lift.w > 0) {
        // Both: the worse of the two counts, as much as the more telling one.
        v = w > 0 ? Math.min(v, lift.s) : lift.s;
        w = Math.max(w, lift.w);
      }
      if (!(w > 0)) continue;
      const unseen = !seen && !goneOut;
      ls += w * v;
      lw += w;
      if (parts) {
        parts.score[seg] = v;
        parts.weight[seg] = w;
        parts.unseen[seg] = unseen ? 1 : 0;
      }
    }
    if (out) out[l] = lw > 0 ? ls / lw : NaN;
    sum += ls;
    wsum += lw;
  }
  if (target.flat[TORSO] >= FLAT_MIN) {
    const seen = !!player && torsoSeen(player);
    const w = torsoWeight(target, seen ? player : null);
    const v = seen ? torsoScore(angleGap(torsoAngle(player!), torsoAngle(target)), strict) : 0;
    sum += w * v;
    wsum += w;
    if (parts) {
      parts.score[TORSO] = v;
      parts.weight[TORSO] = w;
      parts.unseen[TORSO] = seen ? 0 : 1;
    }
  }
  return wsum > 0 ? sum / wsum : null;
}

/**
 * A part this far off (score at most this) lights up on an OK or Miss beat
 * even when the move hardly counts it (a leg the coach leaves hanging, kicked
 * out anyway): with the level's angles, about 40° off on Cardio.
 */
export const WRONG_SCORE = 0.25;

/**
 * The parts to light up for a beat rated OK or Miss, from the very numbers
 * that rated it (the best frame of its window): the parts that lost the most
 * points, in order, until putting them right would have made the beat Good;
 * and with them every part that is clearly wrong. So a Miss always shows
 * something, a worse beat shows more, and a body wrong all over lights all
 * of it. Into `out` (1 = light); returns how many.
 */
export function partsToLight(pm: PartMatch, match: number, strict: Strictness, out: Uint8Array): number {
  out.fill(0);
  let W = 0;
  for (let i = 0; i < NUM_PARTS; i++) W += pm.weight[i];
  if (!(W > 0)) return 0;
  let n = 0;
  let gained = 0;
  const need = strict.cuts[1] - match;
  while (gained < need - 1e-9) {
    let bi = -1, bl = 0;
    for (let i = 0; i < NUM_PARTS; i++) {
      if (out[i] || !(pm.weight[i] > 0)) continue;
      const loss = (pm.weight[i] * (1 - pm.score[i])) / W;
      if (loss > bl) {
        bl = loss;
        bi = i;
      }
    }
    if (bi < 0) break;
    out[bi] = 1;
    n++;
    gained += bl;
  }
  for (let i = 0; i < NUM_PARTS; i++) {
    if (!out[i] && pm.weight[i] > 0 && pm.score[i] <= WRONG_SCORE) {
      out[i] = 1;
      n++;
    }
  }
  return n;
}

/** Share of a beat's lost points that came from parts the camera didn't see (0..1; 0 when nothing was lost). */
export function unseenShare(pm: PartMatch): number {
  let lost = 0, unseen = 0;
  for (let i = 0; i < NUM_PARTS; i++) {
    const l = pm.weight[i] * (1 - (Number.isFinite(pm.score[i]) ? pm.score[i] : 1));
    lost += l;
    if (pm.unseen[i]) unseen += l;
  }
  return lost > 1e-9 ? unseen / lost : 0;
}

// ---------------------------------------------------------------------------
// Ratings

export type Rating = 'perfect' | 'good' | 'ok' | 'miss';
export const RATING_ORDER: readonly Rating[] = ['perfect', 'good', 'ok', 'miss'];

export interface RatingInfo {
  rating: Rating;
  label: string;
  /** Lowest match for this rating. */
  min: number;
  /** Points before the multiplier. */
  points: number;
}

export const RATINGS: readonly RatingInfo[] = [
  { rating: 'perfect', label: 'Perfect', min: CARDIO.cuts[0], points: 100 },
  { rating: 'good', label: 'Good', min: CARDIO.cuts[1], points: 60 },
  { rating: 'ok', label: 'OK', min: CARDIO.cuts[2], points: 30 },
  { rating: 'miss', label: 'Miss', min: -Infinity, points: 0 },
];

/** The rating for a match, with the level's cut-offs (RATINGS' `min` are Cardio's). */
export function rate(match: number, strict: Strictness = CARDIO): RatingInfo {
  const c = strict.cuts;
  return RATINGS[match >= c[0] ? 0 : match >= c[1] ? 1 : match >= c[2] ? 2 : 3];
}

/** The multiplier steps up one every this many hits in a row... */
export const MULT_STEP = 4;
/** ...a hit on a gold beat counting as this many (gold sections are short: the multiplier climbs twice as fast in them)... */
export const GOLD_STREAK = 2;
/** ...up to this, unless the level allows more (rules.ts; Chill's, and Cardio's outside gold). */
export const MULT_TOP = 5;

/** Score multiplier for a streak (PlayerScore.streak): x1, then one more every MULT_STEP, at most `top` (rules.ts topMultiplier). */
export function multiplier(combo: number, top = MULT_TOP): number {
  return 1 + Math.max(0, Math.min(top - 1, Math.floor(combo / MULT_STEP)));
}

/** The streak bar: progress to the next multiplier step (full at the top one, `top` as multiplier()). */
export function streakFill(combo: number, top = MULT_TOP): number {
  return multiplier(combo, top) >= top ? 1 : (combo % MULT_STEP) / MULT_STEP;
}

export interface PlayerScore {
  score: number;
  /** Hits in a row. */
  combo: number;
  /** What the multiplier is read from: as `combo`, but a hit on a gold beat counts GOLD_STREAK. */
  streak: number;
  bestCombo: number;
  counts: Record<Rating, number>;
}

export function newPlayerScore(): PlayerScore {
  return { score: 0, combo: 0, streak: 0, bestCombo: 0, counts: { perfect: 0, good: 0, ok: 0, miss: 0 } };
}

/** A gold beat hit Good or better scores this many times its points (after the multiplier). */
export const GOLD_BONUS = 2;

/** Whether a rating on a gold beat wins the gold bonus: Good or better (OK and Miss score as usual). */
export function earnsGold(r: RatingInfo): boolean {
  return r.rating === 'perfect' || r.rating === 'good';
}

/**
 * Count a rating: the combo grows on a hit (and the multiplier with it,
 * twice as fast on gold beats: GOLD_STREAK, up
 * to `top`: the level's for this beat, rules.ts topMultiplier) and resets on
 * a miss. On a gold beat (`gold`) a Good or better scores GOLD_BONUS times
 * as much. Returns the points won.
 */
export function addRating(s: PlayerScore, r: RatingInfo, gold = false, top = MULT_TOP): number {
  s.counts[r.rating]++;
  s.combo = r.points > 0 ? s.combo + 1 : 0;
  s.streak = r.points > 0 ? s.streak + (gold ? GOLD_STREAK : 1) : 0;
  if (s.combo > s.bestCombo) s.bestCombo = s.combo;
  const pts = r.points * multiplier(s.streak, top) * (gold && earnsGold(r) ? GOLD_BONUS : 1);
  s.score += pts;
  return pts;
}

// ---------------------------------------------------------------------------
// Judging beats

/**
 * How far a judging window reaches before its beat (s; Cardio's, the level
 * sets it), at most this share of the gap to the last judged beat...
 */
export const WINDOW_EARLY = CARDIO.early;
export const WINDOW_EARLY_SHARE = 0.45;
/**
 * ...and after it: further, since players follow the dancer and so are
 * late, not early (a window may overlap the next one's early part).
 */
export const WINDOW_LATE = CARDIO.late;
export const WINDOW_LATE_SHARE = CARDIO.lateShare;

/** A judging window: how far it reaches before and after its beat (s). */
export interface BeatWindow {
  early: number;
  late: number;
}
/** Beats closer together than this are thinned out (fast songs: every other beat). */
export const MIN_BEAT_GAP = 0.42;

/**
 * Beats to judge from a beat grid: the ones after `after` up to `until`,
 * keeping at least MIN_BEAT_GAP between judged beats. Appends to `out`.
 */
export function judgeBeats(grid: readonly number[], after: number, until: number, out: number[], minGap = MIN_BEAT_GAP): number[] {
  let last = after;
  for (const t of grid) {
    if (t <= after || t - last < minGap - 1e-9) continue;
    if (t > until) break;
    out.push(t);
    last = t;
  }
  return out;
}

export interface Judgement {
  player: number;
  /** The beat's time. */
  t: number;
  /** Best match in the window (0..1). */
  match: number;
  info: RatingInfo;
  points: number;
  /** The player was seen in some frame of the window (false: a Miss for not being in the picture). */
  seen: boolean;
  /** The best frame part by part (what the match was made of). */
  parts: PartMatch;
  /** The parts to light up (partsToLight; none for Perfect / Good or when not seen). */
  lit: Uint8Array;
  /** Share of the lost points from parts the camera didn't see (unseenShare). */
  unseen: number;
  /** A gold beat hit Good or better: its points carry the gold bonus. */
  gold: boolean;
  /** The highest multiplier this beat could score at (the level's, in a gold section or not; rules.ts). */
  top: number;
}

interface Window {
  t: number;
  early: number;
  late: number;
  /** The first judged beat of a new move: a Miss there is let go (nobody can know a move before seeing it). */
  grace: boolean;
  /** A gold beat: Good or better scores GOLD_BONUS times as much. */
  gold: boolean;
  targets: (Body2D | null)[];
  best: number[];
  /** Per player: the best frame's parts, and whether they were seen at all. */
  parts: PartMatch[];
  seen: boolean[];
  sampled: boolean;
}

/**
 * Open windows around judged beats. Every tracked camera frame is compared
 * with each window it falls in (against the shape at the beat); a window
 * closes once the song is past it and gives each player a rating for their
 * best match. A window no camera frame fell in (the camera was stopped, the
 * tab hidden) is dropped unjudged; a player missing from frames that were
 * tracked scores 0 (Miss). A grace window (the first beat of a new move)
 * judges hits as usual but lets a Miss go: no rating, the combo stays. A
 * gold window scores a Good or better GOLD_BONUS times as much, and its
 * multiplier may go up to the level's gold top (rules.ts).
 */
export class BeatJudge {
  private open: Window[] = [];
  readonly scores: PlayerScore[];

  private readonly scratch = createPartMatch();

  constructor(
    readonly players: number,
    readonly strict: Strictness = CARDIO,
    readonly rules: ScoreRules = rulesFor(strict.level),
  ) {
    this.scores = Array.from({ length: players }, newPlayerScore);
  }

  /** A beat to judge at song time t, with each player's target (null = not judged for that player), its window, whether it is a grace beat and whether it is a gold one. */
  add(t: number, targets: (Body2D | null)[], win: BeatWindow, grace = false, gold = false): void {
    if (targets.every((x) => !x)) return;
    this.open.push({ t, early: win.early, late: win.late, grace, gold, targets, best: targets.map(() => -1), parts: targets.map(createPartMatch), seen: targets.map(() => false), sampled: false });
  }

  /** Beats waiting to close. */
  get pending(): number {
    return this.open.length;
  }

  /** A tracked frame at song time t: bodies[p] = player p as seen (null = not seen). */
  sample(t: number, bodies: readonly (Body2D | null)[]): void {
    for (const win of this.open) {
      if (t < win.t - win.early || t > win.t + win.late) continue;
      win.sampled = true;
      for (let p = 0; p < this.players; p++) {
        const tg = win.targets[p];
        if (!tg) continue;
        const body = bodies[p] ?? null;
        if (body) win.seen[p] = true;
        const m = matchBodies(body, tg, null, this.strict, this.scratch) ?? 0;
        if (m > win.best[p]) {
          win.best[p] = m;
          copyPartMatch(this.scratch, win.parts[p]);
        }
      }
    }
  }

  /** Close the windows that end before song time t; their judgements are appended to `out`, oldest first. */
  close(t: number, out: Judgement[]): Judgement[] {
    // Windows close in beat order (they all reach the same time past their beat, but for the share of a short gap: close the first only).
    while (this.open.length && this.open[0].t + this.open[0].late < t) {
      const win = this.open.shift()!;
      if (!win.sampled) continue;
      for (let p = 0; p < this.players; p++) {
        if (!win.targets[p]) continue;
        const match = Math.max(0, win.best[p]);
        const info = rate(match, this.strict);
        if (win.grace && info.points === 0) continue;
        const top = topMultiplier(this.rules, win.gold);
        const points = addRating(this.scores[p], info, win.gold, top);
        const parts = win.parts[p], seen = win.seen[p];
        const lit = new Uint8Array(NUM_PARTS);
        if (seen && (info.rating === 'ok' || info.rating === 'miss')) partsToLight(parts, match, this.strict, lit);
        out.push({ player: p, t: win.t, match, info, points, seen, parts, lit, unseen: seen ? unseenShare(parts) : 1, gold: win.gold && earnsGold(info), top });
      }
    }
    return out;
  }

  /** Forget the open windows (a seek / restart). */
  drop(): void {
    this.open.length = 0;
  }
}

/** The judging window of a beat judged `gap` seconds after the last judged beat, at the level's strictness. */
export function windowFor(gap: number, out: BeatWindow = { early: 0, late: 0 }, strict: Strictness = CARDIO): BeatWindow {
  const g = Number.isFinite(gap) && gap > 0 ? gap : 1;
  out.early = Math.min(strict.early, g * WINDOW_EARLY_SHARE);
  out.late = Math.min(strict.late, g * strict.lateShare);
  return out;
}
