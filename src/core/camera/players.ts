/**
 * Camera scoring: who is who, steadily. The pose tracker reports the people
 * it finds in each camera frame with no identity and with joints that flicker
 * in and out near the frame's edge or near its visibility threshold. This
 * keeps each person on one player slot while they are tracked, and gives a
 * steadied copy of each body whose joints only change in / out with a margin.
 *
 * - A tracked person keeps their slot while they stay in the picture (a gap
 *   up to LOST_MS is the same person). Where they stand doesn't move them.
 * - A new detection while someone is already tracked has to show up in
 *   CONFIRM_HITS results in a row before it takes a slot (a one-frame ghost
 *   never swaps anything).
 * - Two players: player 1 is the left person in the mirrored view. A lone
 *   person takes the slot of the side they stand on when first seen; two who
 *   arrive together are sorted left / right; two who stand the wrong way round
 *   for SWAP_MS (they crossed over, or the second arrived on the other side)
 *   swap slots.
 * - Joints: the tracker's visibility is eased over VIS_TAU_MS, and a joint in
 *   the frame stays in until its visibility drops under VIS_KEEP or it is
 *   EDGE_KEEP beyond the edge (it comes in at VIS_MIN / EDGE_MARGIN as before).
 *
 * - Left / right: a reading the tracker labelled mirror-wise for a moment
 *   (poseFilter.ts BodyGuard) gets its sides put back, for scoring and the
 *   drawn shape alike.
 * - The steadied copy's positions also go through a One-Euro filter
 *   (poseFilter.ts JointFilter): a held pose doesn't shiver.
 *
 * The raw bodies (`current`) are what scoring samples: apart from the
 * left / right fix only their slots are steadied, never their positions or
 * joints.
 *
 * Pure TypeScript (no DOM). Times in ms.
 */

import { BJ, NUM_BODY_JOINTS, EDGE_MARGIN, VIS_MIN, bodyCenterX, copyBody, createBody, type Body2D } from './body';
import { BodyGuard, FLIP_HOLD_MS, JointFilter, type TrackedBody } from './poseFilter';

/** A person not seen for this long is gone (their slot is free again). */
export const LOST_MS = 500;
/** A new person beside someone already tracked takes a slot after this many results in a row. */
export const CONFIRM_HITS = 2;
/** Two players standing the wrong way round (left one on slot 2) for this long swap slots. */
export const SWAP_MS = 1000;
/** ...when the wrong way round by more than this share of the frame width. */
const ORDER_MARGIN = 0.04;
/** A detection further than this (share of the frame width) from a tracked person is someone else. */
const MATCH_MAX = 0.3;
/** Visibility easing time constant. */
export const VIS_TAU_MS = 120;
/** A joint in the frame stays in down to this (eased) visibility... */
export const VIS_KEEP = 0.3;
/** ...and up to this far beyond the frame's edge (share of the frame). */
export const EDGE_KEEP = 0.03;

export interface Track {
  /** Unique per person tracked (a new number when someone is lost and found again). */
  readonly id: number;
  /** The last detection, as the tracker gave it (with a left / right swap put back). */
  readonly body: Body2D;
  /** The same with steadied joints (`ok` with hysteresis) and filtered positions. */
  readonly steady: Body2D;
  /** Puts back the tracker's left / right swaps. */
  readonly guard: BodyGuard;
  /** Smooths the steadied positions. */
  readonly filter: JointFilter;
  /** Eased visibility per joint. */
  readonly vis: Float64Array;
  cx: number;
  seenAt: number;
  hits: number;
  /** Player slot (0 / 1), or -1 while not confirmed. */
  slot: number;
  /** Seen in the latest result. */
  inResult: boolean;
}

export class PlayerTracker {
  private tracks: Track[] = [];
  private slots: (Track | null)[] = [];
  private wrongSince: number | null = null;
  private nextId = 1;
  private lastAt = -Infinity;
  /** Typical time between tracker results (eased), for holds that must outlast a gap between results. */
  interval = 100;
  private readonly wasOk = new Uint8Array(NUM_BODY_JOINTS);

  constructor(private players: 1 | 2 = 1) {
    this.reset(players);
  }

  /** Forget everyone (a new song, the camera restarted). */
  reset(players: 1 | 2 = this.players): void {
    this.players = players;
    this.tracks = [];
    this.slots = Array.from({ length: players }, () => null);
    this.wrongSince = null;
    this.lastAt = -Infinity;
    this.interval = 100;
  }

  /** `ms`, or longer when the tracker is slow: at least two and a half gaps between results. */
  hold(ms: number): number {
    return Math.max(ms, 2.5 * this.interval);
  }

  /** One tracker result: the people found (any order), at time `now`; `frameW` = frame width in body units (the aspect). */
  update(people: readonly Body2D[], now: number, frameW: number): void {
    if (!Number.isFinite(now)) return;
    const dt = Number.isFinite(this.lastAt) ? Math.max(0, now - this.lastAt) : Infinity;
    this.lastAt = now;
    if (dt < 2000) this.interval += (dt - this.interval) * 0.2;
    // Gone for too long: forget them.
    const lost = this.hold(LOST_MS);
    for (const t of this.tracks) if (now - t.seenAt > lost) this.drop(t);
    this.tracks = this.tracks.filter((t) => now - t.seenAt <= lost);
    for (const t of this.tracks) t.inResult = false;

    // (A position that isn't a number can't be matched with anyone: the middle of the frame.)
    const cxs = people.map((b) => {
      const x = bodyCenterX(b);
      return Number.isFinite(x) ? x : frameW / 2;
    });
    const pairs = bestMatch(this.tracks.map((t) => t.cx), cxs, MATCH_MAX * frameW);
    const matched = new Set<number>();
    for (const [ti, pi] of pairs) {
      const t = this.tracks[ti];
      matched.add(pi);
      this.see(t, people[pi], cxs[pi], now, dt);
    }
    // Unconfirmed detections that didn't show up again were ghosts.
    this.tracks = this.tracks.filter((t) => t.inResult || t.slot >= 0);
    const anySlotted = this.tracks.some((t) => t.slot >= 0);
    for (let i = 0; i < people.length; i++) {
      if (matched.has(i)) continue;
      const t: Track = { id: this.nextId++, body: createBody(), steady: createBody(), guard: new BodyGuard(), filter: new JointFilter(), vis: new Float64Array(NUM_BODY_JOINTS), cx: cxs[i], seenAt: now, hits: 0, slot: -1, inResult: false };
      this.tracks.push(t);
      this.see(t, people[i], cxs[i], now, Infinity);
    }

    // Free slots go to confirmed people: the first person ever seen at once, anyone after once they've shown up again.
    const waiting = this.tracks.filter((t) => t.slot < 0 && t.inResult && (t.hits >= CONFIRM_HITS || !anySlotted)).sort((a, b) => a.cx - b.cx);
    // One player can't be two people: someone confirmed while the player's track went unseen is the player, moved
    // further than a match reaches (walking right up to the camera and back): they take the slot at once.
    if (this.players === 1 && this.slots[0] && !this.slots[0].inResult && waiting.length) this.drop(this.slots[0]);
    const free = this.slots.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
    if (waiting.length && free.length) {
      if (this.players === 2 && free.length === 2 && waiting.length === 1) {
        this.give(waiting[0], waiting[0].cx < frameW / 2 ? 0 : 1);
      } else {
        // Left to right into the free slots in order.
        for (let k = 0; k < Math.min(waiting.length, free.length); k++) this.give(waiting[k], free[k]);
      }
    }
    // Drop extra people who will never get a slot (more detections than players).
    if (this.tracks.length > this.players + 1) this.tracks = this.tracks.filter((t) => t.slot >= 0 || t.inResult);

    // Two players the wrong way round for a while: swap.
    if (this.players === 2) {
      const [a, b] = this.slots;
      if (a && b && a.inResult && b.inResult) {
        if (a.cx > b.cx + ORDER_MARGIN * frameW) {
          this.wrongSince ??= now;
          if (now - this.wrongSince >= SWAP_MS) {
            this.slots = [b, a];
            a.slot = 1;
            b.slot = 0;
            this.wrongSince = null;
          }
        } else if (a.cx < b.cx) {
          this.wrongSince = null;
        }
      } else if (!a || !b) {
        this.wrongSince = null;
      }
    }
  }

  /** Each player's body in the latest result (the tracker's own, for scoring), null when they weren't in it. */
  current(): (Body2D | null)[] {
    return this.slots.map((t) => (t && t.inResult ? t.body : null));
  }

  /** Each player's steadied body while seen within `holdMs` of `now` (see hold()), else null. */
  steady(now: number, holdMs: number): (Body2D | null)[] {
    const h = this.hold(holdMs);
    return this.slots.map((t) => (t && now - t.seenAt <= h ? t.steady : null));
  }

  /** The person on a player slot (null when free). */
  track(p: number): Track | null {
    return this.slots[p] ?? null;
  }

  private see(t: Track, b: Body2D, cx: number, now: number, dt: number): void {
    const first = t.hits === 0;
    const was = this.wasOk;
    was.set(t.steady.ok);
    copyBody(b, t.body);
    t.guard.step(t.body, now, this.hold(FLIP_HOLD_MS), (b as TrackedBody).world);
    const body = t.body;
    copyBody(body, t.steady);
    const k = Number.isFinite(dt) ? 1 - Math.exp(-dt / VIS_TAU_MS) : 1;
    for (let j = 0; j < NUM_BODY_JOINTS; j++) {
      t.vis[j] = first ? body.vis[j] : t.vis[j] + (body.vis[j] - t.vis[j]) * k;
      t.steady.ok[j] = steadyJointOk(!first && was[j] === 1, t.vis[j], body.inside[j]) ? 1 : 0;
    }
    t.steady.ok[BJ.NECK] = t.steady.ok[BJ.SH_R] & t.steady.ok[BJ.SH_L];
    t.filter.step(t.steady, now);
    t.cx = cx;
    t.seenAt = now;
    t.hits++;
    t.inResult = true;
  }

  private give(t: Track, slot: number): void {
    t.slot = slot;
    this.slots[slot] = t;
  }

  private drop(t: Track): void {
    if (t.slot >= 0 && this.slots[t.slot] === t) this.slots[t.slot] = null;
    t.slot = -1;
  }
}

/**
 * Pair tracked positions with detected ones: as many pairs as possible within
 * `maxDist`, then the least total distance. Returns [track index, detection index] pairs.
 */
export function bestMatch(tracked: readonly number[], found: readonly number[], maxDist: number): [number, number][] {
  let best: [number, number][] = [];
  let bestCost = Infinity;
  const used = new Set<number>();
  const cur: [number, number][] = [];
  const go = (ti: number, cost: number) => {
    if (ti === tracked.length) {
      if (cur.length > best.length || (cur.length === best.length && cost < bestCost)) {
        best = cur.map((p) => [p[0], p[1]] as [number, number]);
        bestCost = cost;
      }
      return;
    }
    go(ti + 1, cost); // this track unmatched
    for (let fi = 0; fi < found.length; fi++) {
      if (used.has(fi)) continue;
      const d = Math.abs(tracked[ti] - found[fi]);
      if (d > maxDist) continue;
      used.add(fi);
      cur.push([ti, fi]);
      go(ti + 1, cost + d);
      cur.pop();
      used.delete(fi);
    }
  };
  go(0, 0);
  return best;
}

/** Joint `j` is in the frame, with hysteresis: `was` = it was in last time; `vis` = eased visibility. */
export function steadyJointOk(was: boolean, vis: number, inside: number): boolean {
  return was ? vis >= VIS_KEEP && inside >= -EDGE_KEEP : vis >= VIS_MIN && inside >= EDGE_MARGIN;
}

