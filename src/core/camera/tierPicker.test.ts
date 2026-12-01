import { describe, expect, it } from 'vitest';
import { DOWN_MS, DOWN_SLOW_MS, MIN_RATE, TierPicker, UP_MS, WINDOW_MS, networkCap, parseTier, type Tier } from './tierPicker';

/** Feed `secs` of tracker results at `rate` a second costing `ms` each; returns the wanted tier at the end. */
function run(p: TierPicker, from: number, secs: number, ms: number, opt: { rate?: number; pageMs?: number; slow?: boolean } = {}): { now: number; want: Tier } {
  const rate = opt.rate ?? 25;
  let now = from;
  let want = p.tier;
  for (let i = 0; i < secs * rate; i++) {
    now += 1000 / rate;
    p.sample(now, ms, opt.pageMs ?? 16.7, opt.slow ?? false);
    want = p.want(now);
  }
  return { now, want };
}

describe('TierPicker', () => {
  it('starts where it is told and decides nothing before a full window', () => {
    const p = new TierPicker('lite', 'full', 0);
    const { want } = run(p, 0, (WINDOW_MS / 1000) * 0.6, 8);
    expect(want).toBe('lite');
  });

  it('steps up on a fast GPU (lite 16 ms in the app: full expected under UP_MS)', () => {
    const p = new TierPicker('lite', 'full', 0, 'GPU');
    expect(16 * 1.2).toBeLessThanOrEqual(UP_MS);
    expect(run(p, 0, 3, 16).want).toBe('full');
  });

  it('stays on lite on a slow device (software GPU 70 ms, or CPU 21 ms -> ~34 expected)', () => {
    expect(run(new TierPicker('lite', 'full', 0, 'GPU'), 0, 5, 70, { rate: 12 }).want).toBe('lite');
    expect(run(new TierPicker('lite', 'full', 0, 'CPU'), 0, 5, 21).want).toBe('lite');
  });

  it('does not step up while the page is late, even with a cheap tracker', () => {
    const p = new TierPicker('lite', 'full', 0);
    expect(run(p, 0, 5, 10, { pageMs: 24 }).want).toBe('lite');
    expect(run(p, 5000, 5, 10, { slow: true }).want).toBe('lite');
  });

  it('respects the cap (data saver)', () => {
    const p = new TierPicker('lite', 'lite', 0);
    expect(run(p, 0, 5, 5).want).toBe('lite');
    // A cap lowered under the running tier steps down.
    const q = new TierPicker('full', 'full', 0);
    q.setCap('lite');
    expect(q.want(1)).toBe('lite');
  });

  it('hysteresis: a tier that went up stays while it measures between the up and down budgets', () => {
    const p = new TierPicker('lite', 'full', 0, 'GPU');
    let { now, want } = run(p, 0, 3, 16);
    expect(want).toBe('full');
    p.switched('full', now);
    // Full measures 30 ms: more than full's own up budget would allow, less than DOWN_MS.
    expect(30).toBeGreaterThan(UP_MS);
    expect(30).toBeLessThan(DOWN_MS);
    ({ now, want } = run(p, now, 20, 30));
    expect(want).toBe('full');
  });

  it('steps down when the measured cost goes over DOWN_MS, and never goes back up that session', () => {
    const p = new TierPicker('full', 'full', 0, 'GPU');
    let { now, want } = run(p, 0, 4, 60, { rate: 14 });
    expect(want).toBe('lite');
    p.switched('lite', now);
    // Now cheap again: no flapping back up.
    ({ now, want } = run(p, now, 30, 10));
    expect(want).toBe('lite');
  });

  it('steps down under sustained frame pressure, not a brief one', () => {
    const p = new TierPicker('full', 'full', 0);
    let r = run(p, 0, 3, 20);
    expect(r.want).toBe('full');
    r = run(p, r.now, (DOWN_SLOW_MS / 1000) * 0.5, 20, { slow: true });
    expect(r.want).toBe('full');
    r = run(p, r.now, 1, 20); // back on time
    r = run(p, r.now, (DOWN_SLOW_MS / 1000) * 1.2, 20, { slow: true });
    expect(r.want).toBe('lite');
  });

  it('steps down when results come too rarely for scoring', () => {
    const p = new TierPicker('full', 'full', 0);
    expect(run(p, 0, 5, 20, { rate: MIN_RATE - 3 }).want).toBe('lite');
  });

  it('a tier that failed to load is not tried again that session', () => {
    const p = new TierPicker('lite', 'full', 0);
    let r = run(p, 0, 3, 10);
    expect(r.want).toBe('full');
    p.failed('full', r.now);
    r = run(p, r.now, 10, 10);
    expect(r.want).toBe('lite');
  });

  it('settles after a full window without stepping down (worth remembering)', () => {
    const p = new TierPicker('lite', 'lite', 0);
    expect(p.settled).toBe(false);
    run(p, 0, 3, 20);
    expect(p.settled).toBe(true);
    p.restart(5000);
    expect(p.settled).toBe(false);
  });

  it('two players: measured as played (a restart drops one-player readings)', () => {
    const p = new TierPicker('lite', 'full', 0, 'GPU');
    let r = run(p, 0, 2, 12);
    p.restart(r.now);
    r = run(p, r.now, 3, 27, { rate: 15 }); // two people cost more: 27 * 1.2 > UP_MS
    expect(r.want).toBe('lite');
  });
});

describe('networkCap / parseTier', () => {
  it('caps downloads on data saver and very slow connections', () => {
    expect(networkCap(undefined)).toBe('full');
    expect(networkCap({ effectiveType: '4g' })).toBe('full');
    expect(networkCap({ effectiveType: '3g' })).toBe('full');
    expect(networkCap({ effectiveType: '2g' })).toBe('lite');
    expect(networkCap({ effectiveType: 'slow-2g' })).toBe('lite');
    expect(networkCap({ saveData: true, effectiveType: '4g' })).toBe('lite');
  });

  it('reads only known tiers', () => {
    expect(parseTier('full')).toBe('full');
    expect(parseTier('heavy')).toBeNull();
    expect(parseTier(null)).toBeNull();
  });
});
