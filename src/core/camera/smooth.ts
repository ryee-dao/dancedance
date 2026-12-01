/**
 * Camera scoring: the player's shape as DRAWN, smoothed. The tracker reports
 * 5 to 15 times a second and the tile draws 60 times a second, so the drawn
 * joints ease toward each new result; a joint (or the whole body) that drops
 * out for a moment is held where it was, then faded, instead of blinking.
 *
 * A hand or foot just past the picture's edge is drawn where the tracker
 * estimates it (body.ts jointUsable), so a raised arm reaches out of the
 * tile instead of stopping at the elbow.
 *
 * Display only: scoring and the get-ready gate use the tracker's own bodies
 * (players.ts), never these.
 *
 * Pure TypeScript (no DOM). Times in ms.
 */

import { NUM_BODY_JOINTS, copyBody, createBody, jointUsable, type Body2D } from './body';

/** Easing time constant toward the latest result (the drawn lag). */
export const EASE_TAU_MS = 50;
/** A joint no longer seen is held this long before fading... */
export const JOINT_HOLD_MS = 250;
/** ...a body no longer seen this long. */
export const BODY_HOLD_MS = 300;
const FADE_IN_MS = 120;
const FADE_OUT_MS = 250;

export class ShapeSmoother {
  /** The drawn body: positions eased; ok = drawn at all (alpha > 0). */
  readonly body: Body2D = createBody();
  /** Per joint opacity 0..1 (already including the body's own fade). */
  readonly alpha = new Float64Array(NUM_BODY_JOINTS);
  /** The whole body's opacity 0..1. */
  bodyAlpha = 0;
  private readonly jointA = new Float64Array(NUM_BODY_JOINTS);
  private readonly okAt = new Float64Array(NUM_BODY_JOINTS).fill(-Infinity);
  private id = -1;

  /**
   * Advance to `now` (`dt` since the last step). `src` = the player's latest
   * (steadied) body or null, `id` = whose it is (a new id starts afresh),
   * `seenAt` = when it was last seen; it is held `holdMs` after that
   * (BODY_HOLD_MS, longer for a slow tracker) before fading.
   */
  step(src: Body2D | null, id: number, seenAt: number, now: number, dt: number, holdMs = BODY_HOLD_MS): void {
    const d = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 100) : 0;
    const ease = 1 - Math.exp(-d / EASE_TAU_MS);
    const b = this.body;
    if (src && id !== this.id) {
      // Someone else on this slot: start from their shape (no slide across the picture). A shape already
      // showing stays showing (no blink); one that wasn't fades in.
      this.id = id;
      copyBody(src, b);
      for (let j = 0; j < NUM_BODY_JOINTS; j++) if (!jointUsable(src, j)) this.jointA[j] = 0;
      this.okAt.fill(-Infinity);
    }
    const live = !!src && now - seenAt <= holdMs;
    this.bodyAlpha = approach(this.bodyAlpha, live ? 1 : 0, d / (live ? FADE_IN_MS : FADE_OUT_MS));
    if (src) {
      for (let j = 0; j < NUM_BODY_JOINTS; j++) {
        const has = jointUsable(src, j);
        if (has && Number.isFinite(src.x[j]) && Number.isFinite(src.y[j])) {
          if (this.jointA[j] <= 0 || !Number.isFinite(b.x[j]) || !Number.isFinite(b.y[j])) {
            b.x[j] = src.x[j];
            b.y[j] = src.y[j];
          } else {
            b.x[j] += (src.x[j] - b.x[j]) * ease;
            b.y[j] += (src.y[j] - b.y[j]) * ease;
          }
          this.okAt[j] = now; // the latest result still has it
        }
        const on = has || now - this.okAt[j] <= JOINT_HOLD_MS;
        this.jointA[j] = approach(this.jointA[j], on ? 1 : 0, d / (on ? FADE_IN_MS : FADE_OUT_MS));
      }
      if (Number.isFinite(src.headR)) b.headR = Number.isFinite(b.headR) ? b.headR + (src.headR - b.headR) * ease : src.headR;
    }
    for (let j = 0; j < NUM_BODY_JOINTS; j++) {
      this.alpha[j] = this.jointA[j] * this.bodyAlpha;
      b.ok[j] = this.alpha[j] > 0.01 ? 1 : 0;
    }
    if (this.bodyAlpha <= 0 && !src) this.id = -1;
  }

  /** Anything to draw. */
  get visible(): boolean {
    return this.bodyAlpha > 0.01;
  }

  reset(): void {
    this.id = -1;
    this.bodyAlpha = 0;
    this.jointA.fill(0);
    this.alpha.fill(0);
    this.body.ok.fill(0);
  }
}

function approach(v: number, to: number, step: number): number {
  return v < to ? Math.min(to, v + step) : Math.max(to, v - step);
}
