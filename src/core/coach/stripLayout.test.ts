import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeDocument, type FakeDocument } from './fakeCanvas';
import { setSharedSpriteCache } from './sprites';
import { audit, fmtViolation, type Element } from './stripAudit.testutil';
import { runStripAudit } from './stripScenarios.testutil';

/**
 * The move strip's layout, checked mechanically: every card of the strip is
 * drawn (headless, with geometry: fakeCanvas.ts) across canvas sizes, one and
 * two players, camera scoring off and on, every quality tier, the countdown
 * states and the longest / widest / shortest names and labels the app can
 * produce (stripScenarios.testutil.ts), and nothing may overlap or leave its
 * card (stripAudit.testutil.ts).
 *
 * STRIP_AUDIT_OUT=<file.json>: also write every finding and the ellipsized texts there.
 */

let doc: FakeDocument;
const g = globalThis as { document?: unknown };
const saved = g.document;
beforeAll(() => {
  doc = fakeDocument({ geometry: true });
  g.document = doc;
  setSharedSpriteCache(null);
});
afterAll(() => {
  g.document = saved;
  setSharedSpriteCache(null);
});

describe('the move strip layout', () => {
  it('keeps every card\'s text, chips, bar, dots and thumbnail apart and inside its card, in every layout', () => {
    const r = runStripAudit(doc);
    const out = process.env.STRIP_AUDIT_OUT;
    if (out) writeFileSync(out, JSON.stringify({ scenarios: r.scenarios, extremes: r.extremes, findings: r.findings.map((x) => ({ scenario: x.scenario, text: fmtViolation(x.v), v: x.v })), ellipsized: r.ellipsized }, null, 1));
    expect(r.scenarios).toBeGreaterThan(8000);
    expect(r.findings.length, `${r.findings.length} layout findings in ${r.scenarios} scenarios, e.g.\n${r.findings.slice(0, 25).map((x) => `${x.scenario}\n    ${fmtViolation(x.v)}`).join('\n')}`).toBe(0);
  });

  it('the audit itself: sees an overlap, a touch, an escape from the card and tiny text', () => {
    const H = 720;
    const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
    const panel: Element = { kind: 'panel', box: box(100, 100, 400, 300), radius: 16 };
    const label: Element = { kind: 'text', box: box(120, 110, 300, 130), text: 'NOW', size: 18, weight: 800 };
    const frame = { W: 1280, H, S: { x: 100, y: 100, w: 300, h: 300 }, hudY: 700 };
    expect(audit([panel, label, { kind: 'dots', box: box(320, 110, 380, 125) }], frame)).toEqual([]);
    const rules = (els: Element[]) => audit([panel, label, ...els], frame).map((v) => v.rule);
    expect(rules([{ kind: 'dots', box: box(290, 110, 380, 125) }])).toEqual(['overlap']);
    expect(rules([{ kind: 'bar', box: box(120, 131, 380, 140) }])).toEqual(['overlap']); // 1 px apart: touching
    expect(rules([{ kind: 'chip', box: box(102, 280, 140, 298) }])).toEqual(['outside-card']); // into the rounded corner
    expect(rules([{ kind: 'text', box: box(120, 200, 200, 210), text: 'x', size: 8, weight: 800 }])).toEqual(['tiny-text']);
    expect(rules([{ kind: 'panel', box: box(390, 100, 420, 200), radius: 4 }])).toEqual(expect.arrayContaining(['card-overlap', 'outside-strip']));
  });
});
