/**
 * Test helper: a canvas / 2D context stand-in for node that draws nothing
 * and counts draw calls per context (the sprite tiers' op accounting).
 *
 * With `geometry` it also follows what would be drawn, in canvas pixels:
 * the transform, the current path's extent and the clip, so every fill,
 * stroke, fillText and drawImage can be logged with the box it covers
 * (stripLayout.test.ts). Text is measured deterministically (`fakeMeasure`).
 * Each canvas keeps the boxes drawn on it ("ink"), so a drawImage from a
 * sprite atlas page logs the box of what that part of the page holds, not
 * the whole source rectangle. With `real` every call is also forwarded to a
 * real canvas (a browser check of the same audit with real font metrics).
 */

export interface OpCounts {
  beginPath: number;
  fill: number;
  stroke: number;
  clip: number;
  fillRect: number;
  clearRect: number;
  drawImage: number;
  fillText: number;
}

const zero = (): OpCounts => ({ beginPath: 0, fill: 0, stroke: 0, clip: 0, fillRect: 0, clearRect: 0, drawImage: 0, fillText: 0 });

/** An axis-aligned box in canvas pixels. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DrawEvent {
  canvas: FakeCanvas;
  op: 'fill' | 'stroke' | 'fillRect' | 'text' | 'image';
  /** What it covers (clipped). */
  box: Box;
  /** The clip in force (null: none). */
  clip: Box | null;
  /** The document's tag stack when it was drawn (innermost last). */
  tags: readonly string[];
  /** fillText: the text, its font size (px) and weight. */
  text?: string;
  size?: number;
  weight?: number;
  color?: string;
}

export interface FakeCanvas {
  width: number;
  height: number;
  ownerDocument: FakeDocument;
  ops: OpCounts;
  /** Boxes drawn on this canvas (geometry documents only). */
  ink: Box[];
  /** The real canvas calls are forwarded to (`real` documents). */
  real?: HTMLCanvasElement;
  getContext(kind: string): CanvasRenderingContext2D;
}

export interface FakeDocument {
  createElement(tag: string): FakeCanvas;
  /** Every canvas made so far. */
  canvases: FakeCanvas[];
  /** Geometry documents: draws are appended here while it is non-null. */
  log: DrawEvent[] | null;
  /** Labels the test pushes around the calls it wants to tell apart; copied onto each event. */
  tags: string[];
}

export interface FakeOptions {
  /** Follow the geometry (transform, path, clip, ink) and measure text by font size. */
  geometry?: boolean;
  /** Also draw on real canvases made by this (implies geometry; text measured by the real canvas). */
  real?: () => HTMLCanvasElement;
}

export function fakeDocument(opts: FakeOptions = {}): FakeDocument {
  const geometry = !!opts.geometry || !!opts.real;
  const doc: FakeDocument = {
    canvases: [],
    log: null,
    tags: [],
    createElement: () => {
      const c = fakeCanvas(doc, geometry, opts.real);
      doc.canvases.push(c);
      return c;
    },
  };
  return doc;
}

function fakeCanvas(doc: FakeDocument, geometry: boolean, makeReal?: () => HTMLCanvasElement): FakeCanvas {
  const ops = zero();
  let ctx: CanvasRenderingContext2D | null = null;
  const real = makeReal?.();
  let w = 300, h = 150;
  const c: FakeCanvas = {
    get width() {
      return w;
    },
    set width(v: number) {
      w = v;
      if (real) real.width = v;
    },
    get height() {
      return h;
    },
    set height(v: number) {
      h = v;
      if (real) real.height = v;
    },
    ownerDocument: doc,
    ops,
    ink: [],
    real,
    getContext: () => (ctx ??= geometry ? geoContext(c, ops, doc, real?.getContext('2d') ?? null) : fakeContext(c, ops)),
  };
  return c;
}

function fakeContext(canvas: FakeCanvas, ops: OpCounts): CanvasRenderingContext2D {
  const noop = (): void => {};
  const grad = { addColorStop: noop };
  const o: Record<string, unknown> = {
    canvas,
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'source-over',
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
  };
  for (const k of ['save', 'restore', 'translate', 'rotate', 'scale', 'setTransform', 'transform', 'resetTransform', 'moveTo', 'lineTo', 'arc', 'arcTo', 'ellipse', 'quadraticCurveTo', 'bezierCurveTo', 'closePath', 'rect', 'setLineDash', 'putImageData', 'strokeRect', 'strokeText']) o[k] = noop;
  for (const k of Object.keys(ops) as (keyof OpCounts)[]) {
    o[k] = () => {
      ops[k]++;
    };
  }
  return o as unknown as CanvasRenderingContext2D;
}

/** Copy and reset a canvas's counters. */
export function takeOps(c: FakeCanvas): OpCounts {
  const r = { ...c.ops };
  for (const k of Object.keys(c.ops) as (keyof OpCounts)[]) c.ops[k] = 0;
  return r;
}

// ---------------------------------------------------------------------------
// Text measuring without fonts.

/**
 * Advance of one character in em, a little wider than system-ui's bold
 * (San Francisco / Segoe UI / Roboto) so a fit here also fits there: the
 * browser check (scratch) compares it with real metrics.
 */
function advance(ch: string): number {
  if (ch === ' ') return 0.3;
  if ('iIl.,:;!|\'’`'.includes(ch)) return 0.32;
  if ('fjrtJ()[]-'.includes(ch)) return 0.42;
  if ('·'.includes(ch)) return 0.34;
  if ('MWmw@'.includes(ch)) return 0.98;
  if ('&%'.includes(ch)) return 0.82;
  if (ch === '…') return 1.02;
  if (ch === '+') return 0.66;
  if (/[0-9]/.test(ch)) return 0.66;
  if (/[A-Z]/.test(ch)) return 0.76;
  if (/[a-z]/.test(ch)) return 0.62;
  return 0.74; // accented and other letters
}

/** Width scale by weight: bold text is wider than regular. */
function weightK(weight: number): number {
  return 1 + Math.max(0, Math.min(500, weight - 400)) / 500 * 0.12;
}

/** Parse `${weight} ${size}px family` (the renderers' font strings). */
export function parseFont(font: string): { weight: number; size: number } {
  const m = /(?:(\d{3})\s+)?(\d+(?:\.\d+)?)px/.exec(font);
  return { weight: m?.[1] ? +m[1] : 400, size: m ? +m[2] : 10 };
}

// Ink in em (system-ui bold in Chromium measures up to 0.77 / 0.94 with an accented capital / 0.24 for a cedilla).
const ASCENT = 0.78;
const ASCENT_ACCENT_CAP = 0.96;
const DESCENT = 0.25;

/**
 * Deterministic TextMetrics: width and the ink box (actualBoundingBox*)
 * for the given alignment and baseline. Ascent covers capitals, ascenders
 * and accents; the descent only counts when a letter has a descender.
 */
export function fakeMeasure(text: string, font: string, align: string, baseline: string): TextMetrics {
  const { weight, size } = parseFont(font);
  let em = 0;
  for (const ch of text) em += advance(ch);
  const width = em * size * weightK(weight);
  const desc = /[gjpqyQ,;()[\]çÇşŞţŢąęįųĄĘĮŲ]/.test(text) ? DESCENT : 0.04;
  const asc = /[À-ÖØ-ÞĀ-ſ]/.test(text.replace(/[a-zà-ÿ]/g, '')) ? ASCENT_ACCENT_CAP : ASCENT;
  // Baseline offset: where the alphabetic baseline is relative to y.
  let base = 0;
  if (baseline === 'middle') base = 0.36 * size;
  else if (baseline === 'top' || baseline === 'hanging') base = 0.92 * size;
  else if (baseline === 'bottom' || baseline === 'ideographic') base = -0.24 * size;
  const left = align === 'center' ? width / 2 : align === 'right' || align === 'end' ? width : 0;
  return {
    width,
    actualBoundingBoxLeft: left,
    actualBoundingBoxRight: width - left,
    actualBoundingBoxAscent: asc * size - base,
    actualBoundingBoxDescent: desc * size + base,
    fontBoundingBoxAscent: 0.95 * size - base,
    fontBoundingBoxDescent: 0.25 * size + base,
  } as unknown as TextMetrics;
}

// ---------------------------------------------------------------------------
// The geometry-following context.

type Mat = [number, number, number, number, number, number];

interface State {
  m: Mat;
  clip: Box | null;
  props: Record<string, unknown>;
}

const PROPS = ['globalAlpha', 'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'font', 'textAlign', 'textBaseline', 'imageSmoothingEnabled', 'globalCompositeOperation', 'miterLimit', 'lineDashOffset', 'filter', 'shadowBlur', 'shadowColor'] as const;

const INK_CAP = 60000;

/** The tag stack as a shared frozen copy (a new one only when it changed: each pushed tag is unique). */
const snaps = new WeakMap<FakeDocument, readonly string[]>();
function tagSnapshot(doc: FakeDocument): readonly string[] {
  const t = doc.tags;
  const s = snaps.get(doc);
  if (s && s.length === t.length && s[s.length - 1] === t[t.length - 1]) return s;
  const n = Object.freeze(t.slice());
  snaps.set(doc, n);
  return n;
}

export function intersect(a: Box, b: Box | null): Box | null {
  if (!b) return a;
  const r = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
  return r.x1 > r.x0 && r.y1 > r.y0 ? r : null;
}

function geoContext(canvas: FakeCanvas, ops: OpCounts, doc: FakeDocument, real: CanvasRenderingContext2D | null): CanvasRenderingContext2D {
  const grad = { addColorStop: (): void => {} };
  let m: Mat = [1, 0, 0, 1, 0, 0];
  let clip: Box | null = null;
  const stack: State[] = [];
  // The current path's extent in canvas px.
  let px0 = Infinity, py0 = Infinity, px1 = -Infinity, py1 = -Infinity;
  let curX = 0, curY = 0;
  const o: Record<string, unknown> = {
    canvas,
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    filter: 'none',
    shadowBlur: 0,
    shadowColor: 'rgba(0,0,0,0)',
    font: '10px sans-serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    globalCompositeOperation: 'source-over',
  };
  const sync = () => {
    if (!real) return;
    const r = real as unknown as Record<string, unknown>;
    for (const k of PROPS) if (r[k] !== o[k] && o[k] !== undefined && typeof o[k] !== 'object') r[k] = o[k];
    if (typeof o.fillStyle === 'object') r.fillStyle = o.fillStyle;
    if (typeof o.strokeStyle === 'object') r.strokeStyle = o.strokeStyle;
  };
  const fwd = (k: string, args: unknown[]) => {
    if (!real) return undefined;
    sync();
    const a = args.map((x) => ((x as FakeCanvas)?.ownerDocument === doc && (x as FakeCanvas).real ? (x as FakeCanvas).real : x));
    return (real as unknown as Record<string, (...a: unknown[]) => unknown>)[k](...a);
  };
  const tx = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const addPt = (x: number, y: number) => {
    const [X, Y] = tx(x, y);
    if (X < px0) px0 = X;
    if (Y < py0) py0 = Y;
    if (X > px1) px1 = X;
    if (Y > py1) py1 = Y;
  };
  const boxOfLocal = (x0: number, y0: number, x1: number, y1: number): Box => {
    const p = [tx(x0, y0), tx(x1, y0), tx(x0, y1), tx(x1, y1)];
    return { x0: Math.min(...p.map((q) => q[0])), y0: Math.min(...p.map((q) => q[1])), x1: Math.max(...p.map((q) => q[0])), y1: Math.max(...p.map((q) => q[1])) };
  };
  const addInk = (b: Box) => {
    const ink = canvas.ink;
    if (ink.length >= INK_CAP) ink.splice(0, INK_CAP / 2);
    ink.push(b);
  };
  const covers = (b: Box) => b.x0 <= 0.5 && b.y0 <= 0.5 && b.x1 >= canvas.width - 0.5 && b.y1 >= canvas.height - 0.5;
  const emit = (op: DrawEvent['op'], raw: Box, extra?: Partial<DrawEvent>) => {
    const box = intersect(raw, clip);
    if (!box) return;
    if (covers(box) && op !== 'text') canvas.ink.length = 0;
    addInk(box);
    if (doc.log) doc.log.push({ canvas, op, box, clip, tags: tagSnapshot(doc), ...extra });
  };
  const sampleArc = (cx: number, cy: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw: boolean) => {
    const T = Math.PI * 2;
    const mod = (v: number) => ((v % T) + T) % T;
    let span: number;
    if (Math.abs(a1 - a0) >= T - 1e-9) span = ccw ? -T : T;
    else span = ccw ? -mod(a0 - a1) : mod(a1 - a0);
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const at = (a: number) => {
      const ex = Math.cos(a) * rx, ey = Math.sin(a) * ry;
      curX = cx + ex * cr - ey * sr;
      curY = cy + ex * sr + ey * cr;
      addPt(curX, curY);
    };
    // The ends, a few points between, and the (local) extremes within the span.
    const n = 6;
    for (let i = 0; i < n; i++) at(a0 + (span * i) / n);
    const lo = Math.min(a0, a0 + span), hi = Math.max(a0, a0 + span);
    for (const base of [Math.atan2(-ry * sr, rx * cr), Math.atan2(ry * cr, rx * sr)]) {
      for (let e = base + Math.ceil((lo - base) / Math.PI) * Math.PI; e <= hi; e += Math.PI) at(e);
    }
    at(a0 + span);
  };
  const lwPx = () => (Number(o.lineWidth) || 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const pathBox = (): Box | null => (px1 >= px0 && py1 >= py0 ? { x0: px0, y0: py0, x1: px1, y1: py1 } : null);
  const setM = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    m = [a, b, c, d, e, f];
  };
  const mul = (a: number, b: number, c: number, d: number, e: number, f: number) => {
    const [A, B, C, D, E, F] = m;
    m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  };
  const f: Record<string, (...a: never[]) => unknown> = {
    save: () => {
      stack.push({ m: [...m] as Mat, clip, props: Object.fromEntries(PROPS.map((k) => [k, o[k]])) });
      fwd('save', []);
    },
    restore: () => {
      const s = stack.pop();
      if (s) {
        m = s.m;
        clip = s.clip;
        for (const k of PROPS) o[k] = s.props[k];
      }
      fwd('restore', []);
    },
    translate: (x: number, y: number) => {
      mul(1, 0, 0, 1, x, y);
      fwd('translate', [x, y]);
    },
    scale: (x: number, y: number) => {
      mul(x, 0, 0, y, 0, 0);
      fwd('scale', [x, y]);
    },
    rotate: (a: number) => {
      mul(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0);
      fwd('rotate', [a]);
    },
    transform: (a: number, b: number, c: number, d: number, e: number, ff: number) => {
      mul(a, b, c, d, e, ff);
      fwd('transform', [a, b, c, d, e, ff]);
    },
    setTransform: (...a: unknown[]) => {
      if (typeof a[0] === 'object' && a[0]) {
        const t = a[0] as DOMMatrix2DInit;
        setM(t.a ?? 1, t.b ?? 0, t.c ?? 0, t.d ?? 1, t.e ?? 0, t.f ?? 0);
      } else if (a.length >= 6) setM(...(a as [number, number, number, number, number, number]));
      else setM(1, 0, 0, 1, 0, 0);
      fwd('setTransform', a);
    },
    resetTransform: () => {
      setM(1, 0, 0, 1, 0, 0);
      fwd('resetTransform', []);
    },
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    beginPath: () => {
      ops.beginPath++;
      px0 = py0 = Infinity;
      px1 = py1 = -Infinity;
      fwd('beginPath', []);
    },
    moveTo: (x: number, y: number) => {
      addPt(x, y);
      curX = x;
      curY = y;
      fwd('moveTo', [x, y]);
    },
    lineTo: (x: number, y: number) => {
      addPt(x, y);
      curX = x;
      curY = y;
      fwd('lineTo', [x, y]);
    },
    arc: (cx: number, cy: number, r: number, a0: number, a1: number, ccw = false) => {
      sampleArc(cx, cy, r, r, 0, a0, a1, ccw);
      fwd('arc', [cx, cy, r, a0, a1, ccw]);
    },
    ellipse: (cx: number, cy: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw = false) => {
      sampleArc(cx, cy, rx, ry, rot, a0, a1, ccw);
      fwd('ellipse', [cx, cy, rx, ry, rot, a0, a1, ccw]);
    },
    arcTo: (x1: number, y1: number, x2: number, y2: number, r: number) => {
      // The corner itself (a little outside the rounded path: conservative).
      addPt(curX, curY);
      addPt(x1, y1);
      curX = x1;
      curY = y1;
      fwd('arcTo', [x1, y1, x2, y2, r]);
    },
    quadraticCurveTo: (cx: number, cy: number, x: number, y: number) => {
      addPt(cx, cy);
      addPt(x, y);
      curX = x;
      curY = y;
      fwd('quadraticCurveTo', [cx, cy, x, y]);
    },
    bezierCurveTo: (c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) => {
      addPt(c1x, c1y);
      addPt(c2x, c2y);
      addPt(x, y);
      curX = x;
      curY = y;
      fwd('bezierCurveTo', [c1x, c1y, c2x, c2y, x, y]);
    },
    closePath: () => fwd('closePath', []),
    rect: (x: number, y: number, w: number, h: number) => {
      addPt(x, y);
      addPt(x + w, y);
      addPt(x, y + h);
      addPt(x + w, y + h);
      curX = x;
      curY = y;
      fwd('rect', [x, y, w, h]);
    },
    fill: (...a: unknown[]) => {
      ops.fill++;
      const b = pathBox();
      if (b) emit('fill', b, { color: String(o.fillStyle) });
      fwd('fill', a);
    },
    stroke: (...a: unknown[]) => {
      ops.stroke++;
      const b = pathBox();
      const e = lwPx() / 2;
      if (b) emit('stroke', { x0: b.x0 - e, y0: b.y0 - e, x1: b.x1 + e, y1: b.y1 + e }, { color: String(o.strokeStyle) });
      fwd('stroke', a);
    },
    clip: (...a: unknown[]) => {
      ops.clip++;
      const b = pathBox() ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
      clip = intersect(b, clip) ?? { x0: b.x0, y0: b.y0, x1: b.x0, y1: b.y0 };
      fwd('clip', a);
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      ops.fillRect++;
      emit('fillRect', boxOfLocal(x, y, x + w, y + h), { color: String(o.fillStyle) });
      fwd('fillRect', [x, y, w, h]);
    },
    strokeRect: (x: number, y: number, w: number, h: number) => {
      const e = lwPx() / 2;
      const b = boxOfLocal(x, y, x + w, y + h);
      emit('stroke', { x0: b.x0 - e, y0: b.y0 - e, x1: b.x1 + e, y1: b.y1 + e });
      fwd('strokeRect', [x, y, w, h]);
    },
    clearRect: (x: number, y: number, w: number, h: number) => {
      ops.clearRect++;
      const b = intersect(boxOfLocal(x, y, x + w, y + h), clip);
      if (b) {
        if (covers(b)) canvas.ink.length = 0;
        else canvas.ink = canvas.ink.filter((q) => !(q.x0 >= b.x0 && q.y0 >= b.y0 && q.x1 <= b.x1 && q.y1 <= b.y1));
      }
      fwd('clearRect', [x, y, w, h]);
    },
    measureText: (t: string) => {
      if (real) {
        sync();
        return real.measureText(t);
      }
      return fakeMeasure(t, String(o.font), String(o.textAlign), String(o.textBaseline));
    },
    fillText: (t: string, x: number, y: number, maxW?: number) => {
      ops.fillText++;
      const mt = (f.measureText as (t: string) => TextMetrics)(t);
      const b = boxOfLocal(x - mt.actualBoundingBoxLeft, y - mt.actualBoundingBoxAscent, x + mt.actualBoundingBoxRight, y + mt.actualBoundingBoxDescent);
      const { weight, size } = parseFont(String(o.font));
      emit('text', b, { text: t, size: size * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), weight, color: String(o.fillStyle) });
      fwd('fillText', maxW === undefined ? [t, x, y] : [t, x, y, maxW]);
    },
    strokeText: (...a: unknown[]) => fwd('strokeText', a),
    drawImage: (img: unknown, ...a: number[]) => {
      ops.drawImage++;
      const src = img as FakeCanvas;
      const sw0 = src?.width ?? 0, sh0 = src?.height ?? 0;
      let sx = 0, sy = 0, sw = sw0, sh = sh0, dx: number, dy: number, dw: number, dh: number;
      if (a.length >= 8) [sx, sy, sw, sh, dx, dy, dw, dh] = a;
      else if (a.length >= 4) [dx, dy, dw, dh] = a;
      else {
        [dx, dy] = a;
        dw = sw0;
        dh = sh0;
      }
      const ink = src?.ink;
      if (ink && sw > 0 && sh > 0) {
        const kx = dw / sw, ky = dh / sh;
        const area = { x0: sx, y0: sy, x1: sx + sw, y1: sy + sh };
        // Untagged copies (layers restored outside what a test looks at) and whole-canvas copies cover their
        // rectangle; tagged atlas parts map their own ink.
        if (!doc.tags.length || (sw * sh > 0.5 * sw0 * sh0 && ink.length > 64)) {
          emit('image', boxOfLocal(dx, dy, dx + dw, dy + dh));
        } else {
          let u: Box | null = null;
          for (const q of ink) {
            const r = intersect(q, area);
            if (!r) continue;
            const b = boxOfLocal(dx + (r.x0 - sx) * kx, dy + (r.y0 - sy) * ky, dx + (r.x1 - sx) * kx, dy + (r.y1 - sy) * ky);
            u = u ? { x0: Math.min(u.x0, b.x0), y0: Math.min(u.y0, b.y0), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) } : b;
          }
          if (u) emit('image', u);
        }
      }
      fwd('drawImage', [img, ...a]);
    },
    createLinearGradient: (...a: unknown[]) => (real ? fwd('createLinearGradient', a) : grad),
    createRadialGradient: (...a: unknown[]) => (real ? fwd('createRadialGradient', a) : grad),
    setLineDash: (...a: unknown[]) => fwd('setLineDash', a),
    getLineDash: () => [],
    putImageData: (...a: unknown[]) => fwd('putImageData', a),
  };
  Object.assign(o, f);
  return o as unknown as CanvasRenderingContext2D;
}
