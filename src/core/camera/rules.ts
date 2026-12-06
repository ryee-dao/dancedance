/**
 * How camera scoring rewards a streak, per difficulty level (the Chill /
 * Cardio / Sweaty pick for a song): the one table the score (score.ts), the
 * gold sections (gold.ts) and the score card (ui/camera/cameraScoring.ts)
 * all read. How strict the judging is lives beside it (strictness.ts).
 *
 * The multiplier steps up one every MULT_STEP hits in a row on every level
 * (every two in a gold section: a gold hit counts GOLD_STREAK, score.ts);
 * only where it stops differs:
 *
 * | level  | top normally | top in a gold section | gold sections      |
 * | chill  | x5           | x5                    | normal length      |
 * | cardio | x5           | x8                    | normal length      |
 * | sweaty | x6           | x10                   | up to 1.25x longer |
 *
 * The combo keeps counting past the cap, so a long streak is at the step it
 * has earned (up to the gold top) as soon as a gold section starts, and
 * settles back to the normal top when it ends: the combo is kept. A gold
 * beat hit Good or better still scores GOLD_BONUS (score.ts) on top.
 *
 * Pure TypeScript (no DOM).
 */

import type { Intensity } from '../choreo/generator';

export interface ScoreRules {
  level: Intensity;
  /** Highest multiplier outside a gold section... */
  top: number;
  /** ...and inside one (at least `top`). */
  goldTop: number;
  /** Gold sections may run this many times as long (gold.ts goldLimits; 1: the normal length). */
  goldLength: number;
  /** Most of a song (share of its length) that is gold. */
  goldBudget: number;
}

export const SCORE_RULES: Readonly<Record<Intensity, ScoreRules>> = {
  chill: { level: 'chill', top: 5, goldTop: 5, goldLength: 1, goldBudget: 0.3 },
  cardio: { level: 'cardio', top: 5, goldTop: 8, goldLength: 1, goldBudget: 0.3 },
  sweaty: { level: 'sweaty', top: 6, goldTop: 10, goldLength: 1.25, goldBudget: 0.45 },
};

/** A level's rules (no level: Cardio's, as strictness.ts strictnessFor). */
export function rulesFor(level: Intensity | null | undefined): ScoreRules {
  return (level && SCORE_RULES[level]) || SCORE_RULES.cardio;
}

/** The highest multiplier for a beat in a gold section (`gold`) or not. */
export function topMultiplier(rules: ScoreRules, gold: boolean): number {
  return gold ? Math.max(rules.top, rules.goldTop) : rules.top;
}
