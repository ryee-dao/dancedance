/**
 * Layout audit of the move strip (NOW / NEXT / THEN cards), shared by
 * stripLayout.test.ts and a browser run of the same checks with real fonts.
 *
 * `instrument` wraps a renderer's strip helpers so each draw a geometry
 * document (fakeCanvas.ts) logs is tagged with the helper that made it;
 * `collect` turns one frame's log into elements (card panels, text lines,
 * P1 / P2 chips, the progress bar, the countdown dots, thumbnail figures)
 * with the boxes actually drawn; `audit` checks them: nothing overlaps
 * within a card, everything stays inside its card, cards stay apart and
 * inside the strip, no text below a readable size.
 */

import { intersect, type Box, type DrawEvent, type FakeCanvas, type FakeDocument } from './fakeCanvas';

export type Kind = 'panel' | 'text' | 'chip' | 'bar' | 'dots' | 'figure' | 'other';

export interface Element {
  kind: Kind;
  box: Box;
  /** Panels: corner radius. */
  radius?: number;
  /** Text: what was drawn, at which size (px) and weight, and the size asked for. */
  text?: string;
  size?: number;
  asked?: number;
  weight?: number;
  /** Text: what the renderer asked to draw (before fitting / ellipsis). */
  wanted?: string;
}

export interface Violation {
  rule: 'overlap' | 'outside-card' | 'card-overlap' | 'outside-strip' | 'tiny-text' | 'strip-off-screen';
  a: Element;
  b?: Element;
  /** How far it is off (px; negative gap = overlap). */
  by: number;
}

/** Text smaller than this (× the canvas height) is too small to read from the couch. */
export const MIN_TEXT = 0.013;
/** Least room between two things in a card (× height; text, chips, bar, dots). */
export const GAP = 0.004;
/** Least room between a card's content and its edge (× height). */
export const INSET = 0.006;

interface Call {
  name: string;
  args: unknown[];
}

export interface Probe {
  doc: FakeDocument;
  calls: Map<number, Call>;
  /** Canvases the strip was drawn on (main, static layer). */
  targets: Set<FakeCanvas>;
  panels: Element[];
}

const HELPERS = ['strip', 'panel', 'text', 'chip', 'progress', 'card', 'thumbs'];

/**
 * Wrap the renderer's strip helpers (instance properties shadowing the
 * prototype's) so the draws they make are tagged `name#id`.
 * `panelRadius`: the corner radius a panel call draws with.
 */
export function instrument(r: object, doc: FakeDocument, panelRadius: (args: unknown[]) => number): Probe {
  const probe: Probe = { doc, calls: new Map(), targets: new Set(), panels: [] };
  let n = 0;
  const o = r as Record<string, unknown>;
  for (const name of HELPERS) {
    const orig = o[name] as ((...a: unknown[]) => unknown) | undefined;
    if (typeof orig !== 'function') continue;
    o[name] = function (this: unknown, ...args: unknown[]) {
      const id = ++n;
      probe.calls.set(id, { name, args });
      if (name === 'strip') probe.targets.add((o.ctx as CanvasRenderingContext2D).canvas as unknown as FakeCanvas);
      const before = doc.log?.length ?? 0;
      doc.tags.push(`${name}#${id}`);
      try {
        return orig.apply(this, args);
      } finally {
        doc.tags.pop();
        if (name === 'panel' && (doc.log?.length ?? 0) > before) {
          const [x, y, w, h] = args as number[];
          probe.panels.push({ kind: 'panel', box: { x0: x, y0: y, x1: x + w, y1: y + h }, radius: panelRadius(args) });
        }
      }
    };
  }
  return probe;
}

/** Start a frame's recording. */
export function begin(p: Probe): void {
  p.doc.log = [];
  p.calls.clear();
  p.targets.clear();
  p.panels = [];
}

const union = (a: Box | undefined, b: Box): Box => (a ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : { ...b });

/** The frame's elements (stop recording). */
export function collect(p: Probe): Element[] {
  const log = p.doc.log ?? [];
  p.doc.log = null;
  const els = new Map<string, Element>();
  const put = (key: string, kind: Kind, e: DrawEvent, extra?: Partial<Element>) => {
    const cur = els.get(key);
    if (cur) cur.box = union(cur.box, e.box);
    else els.set(key, { kind, box: { ...e.box }, ...extra });
  };
  // What a tag stack says (stacks are shared between events: fakeCanvas.ts).
  const said = new Map<readonly string[], { helper: { name: string; id: number } | null; inCard: boolean; inStrip: boolean }>();
  const read = (tags: readonly string[]) => {
    let r = said.get(tags);
    if (r) return r;
    r = { helper: null, inCard: false, inStrip: false };
    for (let i = tags.length - 1; i >= 0; i--) {
      const [name, id] = tags[i].split('#');
      if (name === 'strip') r.inStrip = true;
      if (name === 'card' || name === 'thumbs') r.inCard = true;
      if (!r.helper && (name === 'text' || name === 'chip' || name === 'progress' || name === 'panel')) r.helper = { name, id: +id };
    }
    said.set(tags, r);
    return r;
  };
  for (const e of log) {
    if (!p.targets.has(e.canvas)) continue;
    const { helper, inCard, inStrip } = read(e.tags);
    if (!inStrip) continue;
    const ck = e.clip ? `${e.clip.x0.toFixed(1)},${e.clip.y0.toFixed(1)},${e.clip.x1.toFixed(1)},${e.clip.y1.toFixed(1)}` : 'none';
    if (!helper) {
      put(inCard ? `figure|${ck}` : `other|${ck}`, inCard ? 'figure' : 'other', e);
      continue;
    }
    const call = p.calls.get(helper.id)!;
    if (helper.name === 'panel') continue; // panels: their outline from the call
    if (helper.name === 'text') {
      if (e.op !== 'text') continue;
      put(`text#${helper.id}`, 'text', e, { text: e.text, size: e.size, weight: e.weight, asked: call.args[3] as number, wanted: call.args[0] as string });
    } else if (helper.name === 'chip') {
      put(`chip#${helper.id}`, 'chip', e);
    } else {
      // progress(x, y, w, h, s, soon, dotY): the bar, and the dots on the label row.
      const [x, y, , h] = call.args as number[];
      const dotY = call.args[6] as number;
      const cy = (e.box.y0 + e.box.y1) / 2;
      const kind = Math.abs(cy - dotY) < Math.abs(cy - (y + h / 2)) ? 'dots' : 'bar';
      put(`${kind}|${x.toFixed(1)},${y.toFixed(1)}`, kind, e);
    }
  }
  // Panels drawn twice (none should be) count once.
  const seen = new Set<string>();
  const panels = p.panels.filter((q) => {
    const k = `${q.box.x0.toFixed(1)},${q.box.y0.toFixed(1)},${q.box.x1.toFixed(1)},${q.box.y1.toFixed(1)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return [...panels, ...els.values()];
}

const area = (b: Box | null) => (b ? (b.x1 - b.x0) * (b.y1 - b.y0) : 0);

/** Gap between two boxes (negative: they overlap by that much on the less-overlapping axis). */
export function gapOf(a: Box, b: Box): number {
  return Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1);
}

/** Is (x, y) inside the rounded rectangle `p` shrunk by `inset`? */
function inRound(p: Element, inset: number, x: number, y: number): boolean {
  const b = p.box;
  const x0 = b.x0 + inset, y0 = b.y0 + inset, x1 = b.x1 - inset, y1 = b.y1 - inset;
  if (x < x0 - 0.01 || x > x1 + 0.01 || y < y0 - 0.01 || y > y1 + 0.01) return false;
  const r = Math.max(0, (p.radius ?? 0) - inset);
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : x;
  const cy = y < y0 + r ? y0 + r : y > y1 - r ? y1 - r : y;
  return Math.hypot(x - cx, y - cy) <= r + 0.01;
}

/** How far `e` is out of panel `p` shrunk by `inset` (0: inside). */
function outBy(p: Element, inset: number, e: Box): number {
  const b = p.box;
  let d = Math.max(b.x0 + inset - e.x0, b.y0 + inset - e.y0, e.x1 - (b.x1 - inset), e.y1 - (b.y1 - inset), 0);
  if (d === 0) for (const [x, y] of [[e.x0, e.y0], [e.x1, e.y0], [e.x0, e.y1], [e.x1, e.y1]]) if (!inRound(p, inset, x, y)) d = Math.max(d, 0.5);
  return d;
}

export interface AuditFrame {
  W: number;
  H: number;
  /** The strip's rectangle. */
  S: { x: number; y: number; w: number; h: number };
  /** The HUD's top (the strip stays above it). */
  hudY: number;
}

export function audit(els: Element[], f: AuditFrame): Violation[] {
  const out: Violation[] = [];
  const { H, S } = f;
  const gap = Math.max(1, H * GAP);
  const inset = H * INSET;
  const panels = els.filter((e) => e.kind === 'panel');
  const rest = els.filter((e) => e.kind !== 'panel');
  const strip: Element = { kind: 'other', box: { x0: S.x, y0: S.y, x1: S.x + S.w, y1: S.y + S.h } };
  if (S.x < -0.5 || S.y < -0.5 || S.x + S.w > f.W + 0.5 || S.y + S.h > Math.min(f.H, f.hudY) + 0.5) out.push({ rule: 'strip-off-screen', a: strip, by: Math.max(-S.x, -S.y, S.x + S.w - f.W, S.y + S.h - Math.min(f.H, f.hudY)) });
  for (const p of panels) {
    const d = outBy({ ...strip, radius: 0 }, 0, p.box);
    if (d > 0.5) out.push({ rule: 'outside-strip', a: p, b: strip, by: d });
  }
  for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) {
    const g = gapOf(panels[i].box, panels[j].box);
    if (g < 0) out.push({ rule: 'card-overlap', a: panels[i], b: panels[j], by: g });
  }
  // Each element belongs to the card it is (mostly) in.
  const home = new Map<Element, Element | null>();
  for (const e of rest) {
    let best: Element | null = null;
    let bestA = 0;
    for (const p of panels) {
      const a = area(intersect(e.box, p.box));
      if (a > bestA) {
        bestA = a;
        best = p;
      }
    }
    home.set(e, best);
    if (!best) {
      out.push({ rule: 'outside-card', a: e, by: Infinity });
      continue;
    }
    // A figure's box is its parts' boxes (not tight): checked against the card's straight edges only.
    const d = e.kind === 'figure' ? outBy({ ...best, radius: 0 }, 0, e.box) : outBy(best, inset, e.box);
    if (d > 0.25) out.push({ rule: 'outside-card', a: e, b: best, by: d });
  }
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
    const a = rest[i], b = rest[j];
    // Thumbnail parts may overlap each other (one figure's parts, or a pair dancing together).
    if (home.get(a) !== home.get(b) || (a.kind === 'figure' && b.kind === 'figure')) continue;
    // A thumbnail is clipped to its own box: it only has to stay clear of the rest.
    const need = a.kind === 'figure' || b.kind === 'figure' ? 0 : gap;
    const g = gapOf(a.box, b.box);
    if (g < need - 0.01) out.push({ rule: 'overlap', a, b, by: g });
  }
  for (const e of rest) if (e.kind === 'text' && (e.size ?? 0) < H * MIN_TEXT - 0.01) out.push({ rule: 'tiny-text', a: e, by: (e.size ?? 0) - H * MIN_TEXT });
  return out;
}

/** Texts the fitting cut short (ellipsis). */
export function truncated(els: Element[]): Element[] {
  return els.filter((e) => e.kind === 'text' && e.text !== e.wanted && e.text!.endsWith('…'));
}

const r1 = (v: number) => Math.round(v * 10) / 10;
export function fmtBox(b: Box): string {
  return `[${r1(b.x0)},${r1(b.y0)} → ${r1(b.x1)},${r1(b.y1)}]`;
}
export function fmtEl(e: Element): string {
  if (e.kind === 'text') return `text "${e.text}" (${e.weight} ${r1(e.size ?? 0)}px) ${fmtBox(e.box)}`;
  return `${e.kind} ${fmtBox(e.box)}`;
}
export function fmtViolation(v: Violation): string {
  return `${v.rule}: ${fmtEl(v.a)}${v.b ? ` × ${fmtEl(v.b)}` : ''} (${r1(v.by)}px)`;
}
