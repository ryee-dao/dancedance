/**
 * Camera scoring: keeping the pose tracker alive. If the tracker starts
 * failing on every frame (its GPU context lost, an internal error that
 * repeats), nothing on screen would say so: the player's shape would just
 * vanish for the rest of the song. ErrorStreak notices a run of failures so
 * the worker can rebuild the tracker.
 *
 * Pure TypeScript (no DOM). Times in ms.
 */

/** Rebuild the tracker after this many failed frames in a row... */
export const REBUILD_AFTER = 10;
/** ...at most this often (a rebuild that keeps failing doesn't loop flat out). */
export const REBUILD_GAP_MS = 5000;
/** A frame handed to the worker with no reply for this long is given up on (the next one is sent). */
export const REPLY_TIMEOUT_MS = 5000;

export class ErrorStreak {
  /** Failed frames in a row. */
  run = 0;
  /** Failed frames in all (diagnostics). */
  total = 0;
  rebuilds = 0;
  lastError = '';
  private lastRebuild = -Infinity;

  /** A frame went through. */
  ok(): void {
    this.run = 0;
  }

  /** A frame failed at `now`: true when the tracker should be rebuilt now. */
  fail(message: string, now: number): boolean {
    this.run++;
    this.total++;
    this.lastError = message;
    if (this.run < REBUILD_AFTER || now - this.lastRebuild < REBUILD_GAP_MS) return false;
    this.lastRebuild = now;
    this.rebuilds++;
    this.run = 0;
    return true;
  }
}
