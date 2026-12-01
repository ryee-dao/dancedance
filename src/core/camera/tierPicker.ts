/**
 * Camera scoring: which pose model this device runs. The lite model is
 * cheap but, with the player far from the camera, shivers and swaps sides
 * now and then; the full model (MediaPipe Pose Landmarker "full") is
 * steadier and costs about 1.4x as much per frame. A first visit starts on
 * lite (or the tier remembered for the device), so the start is never
 * delayed; the tracker's real cost per frame is measured, and a device with
 * clear headroom moves up a tier in the background, one with too little
 * moves down.
 *
 * Measured (webcam-like clips, the player at 35-45 % of the frame's height):
 * - per frame, lite / full / heavy: 8.5 / 12 / 18 ms on a fast GPU (Apple
 *   M4 Pro), 21 / 30 / 110 ms CPU-only, 70 / 204 ms on a software GPU;
 * - with the left / right guard (poseFilter.ts), full swaps sides in 0 % of
 *   frames (lite 0.17-0.67 %) and shivers 30-40 % less when holding a pose;
 *   heavy is no better than full far away (0.2-0.3 % swaps, more shiver),
 *   so it is not a tier: full is the top;
 * - scoring needs few results: ratings are the same as at 30 a second down
 *   to 8 a second on the strictest level (6 on Cardio), so MIN_RATE leaves
 *   room. The drawn shape is what wants many.
 *
 * Budgets (ms of tracker time per frame, as the worker measures it, in the
 * mode actually played: two players cost more and are measured as such):
 * - up: the next tier's expected cost (this one's x NEXT_COST[delegate]) at most
 *   UP_MS, so it still keeps up with a 30 fps camera (1000 / 30 = 33 ms per
 *   frame, less ~5 for scaling and messages), with the page on time (no
 *   frame pressure) the whole window. In the app the measured time includes
 *   handing the frame to the GPU and waiting for it: a fast GPU measures
 *   ~16 ms for lite and for full alike (it goes up, and full then holds),
 *   and a fast CPU (lite ~17 -> full 26-30) too; a device whose page runs
 *   late, or slower ones, stay on lite. The
 *   expectation only decides whether to try: the tier tried is then
 *   measured for real and steps back down if it is over budget.
 * - down: the cost over DOWN_MS (fewer than ~20 results a second), or the
 *   page under frame pressure (the tracker's slow flag) for DOWN_SLOW_MS,
 *   or fewer than MIN_RATE results a second: immediately one tier down.
 * - hysteresis: UP_MS and DOWN_MS are far apart (a full model expected at
 *   28 ms has to measure over 45 to come back down), each step needs a fresh
 *   window of WINDOW_MS, and a tier stepped down from (or that failed to
 *   load) is not tried again this session.
 *
 * Pure TypeScript (no DOM). Times in ms.
 */

export type Tier = 'lite' | 'full';
/** Cheapest first. */
export const TIERS: readonly Tier[] = ['lite', 'full'];

/**
 * Each tier is expected to cost this much more per frame than the one below, by how the tracker runs. Measured in
 * the app (the time includes handing the frame over): full / lite 1.0 (one player) to 1.2 (two) on a GPU, ~1.6 on
 * the CPU. (The model alone, benchmarked: 1.41 GPU, 1.43 CPU.) Only decides whether to try: the new tier is then
 * measured for real.
 */
export const NEXT_COST: Readonly<Record<'GPU' | 'CPU', number>> = { GPU: 1.2, CPU: 1.6 };
/** Step up when the next tier is expected to cost at most this per frame (it still keeps up with a 30 fps camera: 33 ms a frame less ~5 for scaling and messages)... */
export const UP_MS = 28;
/** ...step down when this one costs more than this (median over the window)... */
export const DOWN_MS = 45;
/** ...or the page is under frame pressure this long... */
export const DOWN_SLOW_MS = 3000;
/** ...or the tracker gives fewer results a second than this (scoring is stable down to 8). */
export const MIN_RATE = 10;
/** A decision needs this long of readings since the last change (and at least WINDOW_MIN of them). */
export const WINDOW_MS = 2500;
export const WINDOW_MIN = 20;
/** The page is on time while its frames average under this (tracker.ts FAST_FRAME_MS). */
export const PAGE_OK_MS = 18;

/** What the network allows downloading: 'lite' when the person asked to save data or the connection is very slow. */
export function networkCap(conn: { saveData?: boolean; effectiveType?: string } | null | undefined): Tier {
  if (!conn) return 'full';
  if (conn.saveData) return 'lite';
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return 'lite';
  return 'full';
}

export const tierIndex = (t: Tier): number => TIERS.indexOf(t);
export const parseTier = (v: unknown): Tier | null => (TIERS.includes(v as Tier) ? (v as Tier) : null);

interface Reading {
  at: number;
  ms: number;
  pageMs: number;
  slow: boolean;
}

export class TierPicker {
  /** The tier running now. */
  tier: Tier;
  /** Highest tier allowed. */
  private cap: Tier;
  private readings: Reading[] = [];
  private since: number;
  private slowSince = -Infinity;
  /** Tiers not to try again this session (stepped down from, or failed to load). */
  private readonly blocked = new Set<Tier>();
  /** The tier ran a full window without stepping down: worth remembering. */
  settled = false;

  constructor(
    start: Tier,
    cap: Tier = 'full',
    now = 0,
    /** How the tracker runs: its next tier's expected extra cost (NEXT_COST). */
    private readonly delegate: 'GPU' | 'CPU' = 'GPU',
  ) {
    this.cap = cap;
    this.tier = tierIndex(start) <= tierIndex(cap) ? start : cap;
    this.since = now;
  }

  /** One tracker result at `now`: the tracker's time for the frame (ms; NaN unknown), the page's frame time, its frame-pressure flag. */
  sample(now: number, ms: number, pageMs: number, slow: boolean): void {
    if (Number.isFinite(ms)) this.readings.push({ at: now, ms, pageMs, slow });
    // (Only the last window matters.)
    while (this.readings.length > 0 && now - this.readings[0].at > WINDOW_MS) this.readings.shift();
    if (slow) {
      if (this.slowSince === -Infinity) this.slowSince = now;
    } else this.slowSince = -Infinity;
  }

  /** Start measuring afresh (the tier changed, the number of players changed, the camera restarted). */
  restart(now: number): void {
    this.readings = [];
    this.since = now;
    this.slowSince = -Infinity;
    this.settled = false;
  }

  /** The tier wanted now: this one, the one above (headroom) or the one below (over budget). */
  want(now: number): Tier {
    const i = tierIndex(this.tier);
    const r = this.readings;
    if (i > tierIndex(this.cap)) return TIERS[i - 1];
    // Too slow for a while: one down at once (nothing to download: the lower tier was loaded before).
    if (i > 0 && this.slowSince > -Infinity && now - this.slowSince >= DOWN_SLOW_MS) return TIERS[i - 1];
    if (now - this.since < WINDOW_MS || r.length < 5) return this.tier;
    // Results too rare for scoring (judged on readings spanning most of the window, however few).
    const span = r[r.length - 1].at - r[0].at;
    if (i > 0 && span >= WINDOW_MS * 0.8 && ((r.length - 1) * 1000) / span < MIN_RATE) return TIERS[i - 1];
    if (r.length < WINDOW_MIN) return this.tier;
    const ms = median(r.map((x) => x.ms));
    if (i > 0 && ms > DOWN_MS) return TIERS[i - 1];
    this.settled = true;
    const up = TIERS[i + 1];
    if (!up || tierIndex(up) > tierIndex(this.cap) || this.blocked.has(up)) return this.tier;
    const pageOk = r.every((x) => !x.slow) && mean(r.map((x) => x.pageMs)) < PAGE_OK_MS;
    return pageOk && ms * NEXT_COST[this.delegate] <= UP_MS ? up : this.tier;
  }

  /** The tracker now runs `tier` (after a step up or down). */
  switched(tier: Tier, now: number): void {
    if (tierIndex(tier) < tierIndex(this.tier)) this.blocked.add(this.tier); // never back up this session
    this.tier = tier;
    this.restart(now);
  }

  /** `tier` couldn't be loaded (download or start failed): stay, and don't try it again this session. */
  failed(tier: Tier, now: number): void {
    this.blocked.add(tier);
    this.restart(now);
  }

  /** Change the highest tier allowed (stepping down to it if above). */
  setCap(cap: Tier): void {
    this.cap = cap;
  }

  get capped(): Tier {
    return this.cap;
  }
}

function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : NaN;
}

function mean(a: number[]): number {
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
}
