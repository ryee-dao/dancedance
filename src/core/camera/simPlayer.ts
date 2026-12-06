/**
 * A simulated player for camera scoring (the ?sim=1 demo, ui/camera/
 * simTracker.ts): a body made from the coach's own shape the way a decent
 * human would copy it, so the scoring and its effects can be watched over a
 * real song with nobody in front of a camera.
 *
 * - Late: the shape shown at song time t is the coach's at t - lagAt(t), a
 *   little under a quarter second, drifting slowly.
 * - Sloppy: every judged part (each limb segment, the torso's lean) points a
 *   little off the coach's, by a slowly wandering angle, with now and then a
 *   fumble (one part well off for a moment: an OK).
 * - Lost now and then: every 30-50 s (slips()) a few seconds of the wrong
 *   shape altogether (Misses: a built-up multiplier is lost and rebuilt).
 *   Slips mostly keep clear of the song's gold sections (now and then one
 *   comes inside one, as it would), and the player is tidier through them
 *   (goldCare), so gold sections are danced well and mostly hit.
 *
 * Everything comes from a seed (the song), and from the song time, never from
 * the clock: a replay of a song dances it the same way.
 *
 * Pure TypeScript (no DOM). Angles in degrees, times in s.
 */

import { pose } from '../coach/poses';
import { createSkeleton, solveSkeleton, type Skeleton } from '../coach/skeleton';
import { BJ, LIMBS, LM, NUM_LANDMARKS, NUM_PARTS, TORSO, bodyFromLandmarks, bodyFromSkeleton, copyBody, createBody, type Body2D, type Landmark } from './body';

export interface SimSkill {
  /** How late the player is (s), on average... */
  lag: number;
  /** ...give or take this much, drifting slowly. */
  lagWobble: number;
  /** Most a part wanders off the coach's direction (deg; each part its own slow wander). */
  wander: number;
  /** A small quick shake on top (deg). */
  jitter: number;
  /** Share of half-second slots in which one part fumbles (FUMBLE_DEG off for the slot). */
  fumbles: number;
  /** Time between slips (s): the first one somewhere in [min, max] into the song, each next one as far after the last. */
  slipEvery: readonly [number, number];
  /** How long a slip lasts (s). */
  slipLength: readonly [number, number];
}

/** Player 1: a decent follower. */
export const SIM_PLAYER: SimSkill = {
  lag: 0.2,
  lagWobble: 0.04,
  wander: 38,
  jitter: 3,
  fumbles: 0.14,
  slipEvery: [30, 50],
  slipLength: [2, 3.5],
};

/** Player 2 (two players): a little later, sloppier and more often lost, so the two cards differ. */
export const SIM_PLAYER_2: SimSkill = {
  lag: 0.25,
  lagWobble: 0.05,
  wander: 44,
  jitter: 4,
  fumbles: 0.14,
  slipEvery: [24, 40],
  slipLength: [2.5, 4],
};

/** A fumbling part is this far off (deg) at the middle of its slot. */
export const FUMBLE_DEG = 40;
/** Length of a fumble slot (s). */
const FUMBLE_SLOT = 0.5;
/** Slips keep at least this far (s) from a gold section... */
export const SLIP_GOLD_CLEAR = 3;
/** ...but for this share of them, left where they fall (a slip in a climax happens). */
export const SLIP_IN_GOLD = 0.2;
/** A slip comes in and goes out over this long (s). */
const SLIP_RAMP = 0.2;
/** How far off (deg) each segment is while lost: arms flung about, legs and torso less. */
const SLIP_ARM_DEG = 100;
const SLIP_LEG_DEG = 45;
const SLIP_TORSO_DEG = 15;

/** A 32-bit seed from a string (FNV-1a). */
export function seedOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A seeded random generator (mulberry32): numbers in [0, 1). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number in [0, 1) for integer `n` under `seed` (no state: the same n gives the same number). */
function hash01(seed: number, n: number): number {
  let h = (seed ^ Math.imul(n | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface Slip {
  start: number;
  end: number;
}

/**
 * When the player loses the plot, up to song time `until`: every
 * skill.slipEvery seconds or so, skill.slipLength long, moved on past any gold
 * section it would come within SLIP_GOLD_CLEAR of (but for SLIP_IN_GOLD of
 * them, chosen by the seed).
 */
export function slips(seed: number, skill: SimSkill, gold: readonly GoldSpan[], until: number): Slip[] {
  const rnd = random(seed ^ 0x51f15e);
  const between = () => skill.slipEvery[0] + rnd() * (skill.slipEvery[1] - skill.slipEvery[0]);
  const out: Slip[] = [];
  let t = between();
  while (t < until) {
    const len = skill.slipLength[0] + rnd() * (skill.slipLength[1] - skill.slipLength[0]);
    const stay = rnd() < SLIP_IN_GOLD;
    let start = t;
    // (Sections ascending: moving past one can only bring the next one near.)
    if (!stay) for (const g of gold) if (start < g.end + SLIP_GOLD_CLEAR && start + len > g.start - SLIP_GOLD_CLEAR) start = g.end + SLIP_GOLD_CLEAR;
    if (start >= until) break;
    out.push({ start, end: start + len });
    t = start + len + between();
  }
  return out;
}

/** A gold section's span (core/camera/gold.ts GoldSection). */
export interface GoldSpan {
  start: number;
  end: number;
}

/** Through a gold section (and this long into it, s, as it comes) the player takes more care... */
export const GOLD_CARE_REACH = 2;
/** ...showing this much of their usual sloppiness. */
export const GOLD_CARE = 0.6;

/** How much of their sloppiness the player shows at song time t: GOLD_CARE in a gold section, easing in over GOLD_CARE_REACH before it. */
export function goldCare(gold: readonly GoldSpan[], t: number): number {
  let near = 0;
  for (const g of gold) {
    if (t >= g.start && t < g.end) return GOLD_CARE;
    const d = g.start - t;
    if (d > 0 && d < GOLD_CARE_REACH) near = Math.max(near, 1 - d / GOLD_CARE_REACH);
    if (g.start > t + GOLD_CARE_REACH) break;
  }
  return 1 - (1 - GOLD_CARE) * near;
}

/** How far into a slip song time t is: 0 outside one, 1 inside, ramping at its ends. */
export function slipAmount(list: readonly Slip[], t: number): number {
  for (const s of list) {
    if (t < s.start - SLIP_RAMP) break;
    if (t > s.end + SLIP_RAMP) continue;
    const a = Math.min(1, (t - (s.start - SLIP_RAMP)) / SLIP_RAMP, (s.end + SLIP_RAMP - t) / SLIP_RAMP);
    return Math.max(0, a);
  }
  return 0;
}

/**
 * One simulated player: how late they are and how far off each part is at a
 * song time. Stateless in time (any t, any order), so a replay is the same.
 */
export class SimPlayer {
  private readonly freq: Float64Array;
  private readonly phase: Float64Array;
  private readonly slipSign: Float64Array;
  private readonly lagF: number;
  private readonly lagP: number;

  constructor(
    readonly seed: number,
    readonly skill: SimSkill,
  ) {
    const rnd = random(seed);
    // Per part two slow waves (periods of about 3-15 s) and a quick one for the shake.
    this.freq = new Float64Array(NUM_PARTS * 3);
    this.phase = new Float64Array(NUM_PARTS * 3);
    for (let i = 0; i < NUM_PARTS * 3; i++) {
      const quick = i % 3 === 2;
      this.freq[i] = quick ? 9 + rnd() * 6 : 0.4 + rnd() * 1.6;
      this.phase[i] = rnd() * Math.PI * 2;
    }
    this.slipSign = new Float64Array(NUM_PARTS);
    for (let i = 0; i < NUM_PARTS; i++) this.slipSign[i] = rnd() < 0.5 ? -1 : 1;
    this.lagF = 0.3 + rnd() * 0.4;
    this.lagP = rnd() * Math.PI * 2;
  }

  /** How late the player is at song time t (s). */
  lagAt(t: number): number {
    return this.skill.lag + this.skill.lagWobble * Math.sin(this.lagF * t + this.lagP);
  }

  /**
   * Each part's angle off the coach's at song time t (deg, + = turned
   * anticlockwise on the screen) into `out` (NUM_PARTS long); `lost` = how far
   * into a slip (slipAmount); `care` scales the sloppiness (goldCare: tidier
   * in a gold section).
   */
  offsets(t: number, lost: number, out: Float64Array, care = 1): Float64Array {
    const sk = this.skill;
    const slot = Math.floor(t / FUMBLE_SLOT);
    const fumbling = hash01(this.seed, slot) < sk.fumbles ? Math.floor(hash01(this.seed ^ 0xf00, slot) * NUM_PARTS) : -1;
    const fumbleSign = hash01(this.seed ^ 0xbad, slot) < 0.5 ? -1 : 1;
    // A fumble rises and falls within its slot.
    const fumble = FUMBLE_DEG * Math.sin(((t - slot * FUMBLE_SLOT) / FUMBLE_SLOT) * Math.PI);
    for (let i = 0; i < NUM_PARTS; i++) {
      const f = this.freq, p = this.phase, k = i * 3;
      const torso = i === TORSO;
      const scale = torso ? 0.4 : 1;
      let a = sk.wander * scale * (0.6 * Math.sin(f[k] * t + p[k]) + 0.4 * Math.sin(f[k + 1] * t + p[k + 1]));
      a += sk.jitter * Math.sin(f[k + 2] * t + p[k + 2]);
      if (i === fumbling) a += fumbleSign * fumble * scale;
      a *= care;
      if (lost > 0) {
        const leg = !torso && i >= 4;
        a += lost * this.slipSign[i] * (torso ? SLIP_TORSO_DEG : leg ? SLIP_LEG_DEG : SLIP_ARM_DEG);
      }
      out[i] = a;
    }
    return out;
  }
}

/** Turn joint j of `b` by `deg` about (cx, cy). */
function turn(b: Body2D, j: number, cx: number, cy: number, cos: number, sin: number): void {
  const dx = b.x[j] - cx, dy = b.y[j] - cy;
  b.x[j] = cx + dx * cos - dy * sin;
  b.y[j] = cy + dx * sin + dy * cos;
}

/** Where a simulated player stands in the camera's picture: across it (0..1), the floor's height (0..1 down) and body size (frame heights per figure unit). */
export interface SimPlace {
  cx: number;
  floor: number;
  scale: number;
}

const TO_LM: readonly (readonly [number, number])[] = [
  [BJ.HEAD, LM.NOSE],
  [BJ.SH_R, LM.SH_R],
  [BJ.EL_R, LM.EL_R],
  [BJ.HA_R, LM.WR_R],
  [BJ.SH_L, LM.SH_L],
  [BJ.EL_L, LM.EL_L],
  [BJ.HA_L, LM.WR_L],
  [BJ.HIP_R, LM.HIP_R],
  [BJ.KN_R, LM.KN_R],
  [BJ.AN_R, LM.AN_R],
  [BJ.HIP_L, LM.HIP_L],
  [BJ.KN_L, LM.KN_L],
  [BJ.AN_L, LM.AN_L],
];

/**
 * The landmarks a front camera would report for body `b` (a coach-made
 * Body2D: mirrored view, y up, figure units) standing at `at`: the camera is
 * not a mirror, so the body's screen-right side lands on the picture's left
 * (body.ts bodyFromLandmarks turns it back). Joints are as sure as a tracker
 * is of a clear view; ones that leave the picture are reported there, as a
 * tracker does.
 */
export function landmarksOf(b: Body2D, at: SimPlace, aspect: number, out: Landmark[] = []): Landmark[] {
  for (let i = 0; i < NUM_LANDMARKS; i++) out[i] ??= { x: 0.5, y: 0.5, visibility: 0 };
  for (const lm of out) {
    lm.x = 0.5;
    lm.y = 0.5;
    lm.visibility = 0;
  }
  const k = at.scale;
  for (const [j, i] of TO_LM) {
    const lm = out[i];
    lm.x = at.cx - (b.x[j] * k) / aspect;
    lm.y = at.floor - b.y[j] * k;
    lm.visibility = 0.98;
  }
  // The ears either side of the nose, about a head across.
  const n = out[LM.NOSE], ear = (b.headR * 0.7 * k) / aspect;
  Object.assign(out[LM.EAR_R], { x: n.x - ear, y: n.y, visibility: 0.9 });
  Object.assign(out[LM.EAR_L], { x: n.x + ear, y: n.y, visibility: 0.9 });
  return out;
}

const UPPER_BODY = [BJ.HEAD, BJ.NECK, BJ.SH_R, BJ.EL_R, BJ.HA_R, BJ.SH_L, BJ.EL_L, BJ.HA_L];

/**
 * Bend body `b` in place by per-part angles (deg, NUM_PARTS: limb segments
 * limb * 2 + 0 upper, + 1 lower, then the torso): the torso leans the upper
 * body about the hips' centre, then each limb's upper segment turns the limb
 * about its root and its lower segment the end about the middle joint.
 * Lengths stay as they were.
 */
export function bendBody(b: Body2D, deg: ArrayLike<number>): Body2D {
  const rad = Math.PI / 180;
  {
    const a = deg[TORSO] * rad, c = Math.cos(a), s = Math.sin(a);
    const cx = (b.x[BJ.HIP_R] + b.x[BJ.HIP_L]) / 2, cy = (b.y[BJ.HIP_R] + b.y[BJ.HIP_L]) / 2;
    for (const j of UPPER_BODY) turn(b, j, cx, cy, c, s);
  }
  for (let l = 0; l < LIMBS.length; l++) {
    const [r, m, e] = LIMBS[l];
    const a = deg[l * 2] * rad, c = Math.cos(a), s = Math.sin(a);
    turn(b, m, b.x[r], b.y[r], c, s);
    turn(b, e, b.x[r], b.y[r], c, s);
    const a2 = deg[l * 2 + 1] * rad;
    turn(b, e, b.x[m], b.y[m], Math.cos(a2), Math.sin(a2));
  }
  return b;
}

/** Slips are planned this far into a song (s; longer than any song). */
const PLAN_UNTIL = 1800;
/** Where each player stands: one in the middle; two side by side (player 1 the left one in the mirrored view, so the picture's right). */
const PLACES: Readonly<Record<1 | 2, readonly SimPlace[]>> = {
  1: [{ cx: 0.5, floor: 0.9, scale: 0.68 }],
  2: [
    { cx: 0.7, floor: 0.9, scale: 0.55 },
    { cx: 0.3, floor: 0.9, scale: 0.55 },
  ],
};

/**
 * The simulated players of one song: what a camera would report of them at a
 * song time, as tracked people (bodyFromLandmarks, as from the real tracker).
 *
 *   const sim = new SimDancers('song id', 1)
 *   sim.setGold(goldPlan(map, level).sections)   // when the song's map is known (or changes)
 *   sim.people(tag, delay, target, aspect)
 *
 * `target(t, p, out)` = the shape player p should make at song time t (the
 * stage's StageCamera.target); while it has none (before the song plays, the
 * dancer turned away) the player keeps their last shape (at first: standing).
 * `delay` = how long before `tag` a camera frame tagged `tag` was taken.
 */
export class SimDancers {
  readonly sims: SimPlayer[];
  private gold: readonly GoldSpan[] | null = null;
  private plans: Slip[][] = [];
  private readonly sk = createSkeleton();
  private readonly last: Body2D[];
  private readonly bodies: Body2D[];
  private readonly offs = new Float64Array(NUM_PARTS);
  private readonly lms: Landmark[] = [];

  constructor(
    key: string,
    readonly players: 1 | 2,
  ) {
    const seed = seedOf(key);
    this.sims = Array.from({ length: players }, (_, p) => new SimPlayer(seedOf(`${seed}:${p}`), p === 0 ? SIM_PLAYER : SIM_PLAYER_2));
    const rest = bodyFromSkeleton(solveSkeleton(pose({}), createSkeleton()));
    this.last = this.sims.map(() => copyBody(rest));
    this.bodies = this.sims.map(() => createBody());
    this.setGold([]);
  }

  /** The song's gold sections (gold.ts), which slips mostly keep clear of. */
  setGold(gold: readonly GoldSpan[]): void {
    if (gold === this.gold) return;
    this.gold = gold;
    this.plans = this.sims.map((s) => slips(s.seed, s.skill, gold, PLAN_UNTIL));
  }

  /** Each player's slips. */
  slips(p: number): readonly Slip[] {
    return this.plans[p] ?? [];
  }

  /** What the camera would see at song time `tag`: one tracked body per player (new objects each call). */
  people(tag: number, delay: number, target: (t: number, p: number, out: Skeleton) => boolean, aspect: number): Body2D[] {
    const out: Body2D[] = [];
    for (let p = 0; p < this.players; p++) {
      const sim = this.sims[p];
      // The frame shows the moment `delay` before its tag, and the player is late on top of that.
      const t = tag - delay;
      const b = this.bodies[p];
      if (target(t - sim.lagAt(t), p, this.sk)) copyBody(bodyFromSkeleton(this.sk, this.last[p]), b);
      else copyBody(this.last[p], b);
      bendBody(b, sim.offsets(t, slipAmount(this.plans[p], t), this.offs, goldCare(this.gold ?? [], t)));
      out.push(bodyFromLandmarks(landmarksOf(b, PLACES[this.players][p], aspect, this.lms), aspect));
    }
    return out;
  }
}
