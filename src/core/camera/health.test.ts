import { describe, expect, it } from 'vitest';
import { ErrorStreak, REBUILD_AFTER, REBUILD_GAP_MS } from './health';

describe('ErrorStreak', () => {
  it('asks for a rebuild after a run of failures, not for scattered ones', () => {
    const e = new ErrorStreak();
    for (let i = 0; i < REBUILD_AFTER * 3; i++) {
      expect(e.fail('x', i * 30)).toBe(false);
      e.ok();
    }
    let asked = 0;
    for (let i = 0; i < REBUILD_AFTER; i++) if (e.fail('lost context', 1000 + i * 30)) asked++;
    expect(asked).toBe(1);
    expect(e.rebuilds).toBe(1);
    expect(e.lastError).toBe('lost context');
    expect(e.total).toBe(REBUILD_AFTER * 4);
  });

  it('rebuilds a tracker that keeps failing at most every few seconds', () => {
    const e = new ErrorStreak();
    let asked = 0;
    for (let t = 0; t < REBUILD_GAP_MS * 3; t += 33) if (e.fail('x', t)) asked++;
    expect(asked).toBe(3);
  });
});
