/**
 * The scenarios of the move strip's layout audit (stripLayout.test.ts; also
 * run in a browser with real fonts): canvas sizes, one and two players,
 * camera scoring off and on, every quality tier, the countdown states, and
 * the longest / widest / shortest names and labels the app can produce
 * (found in the move catalogue and the style vocabulary with the metrics
 * of the document in use). The renderers draw through a geometry document
 * (fakeCanvas.ts); stripAudit.testutil.ts finds what overlaps.
 */

import { MAX_NAME, comboName, shortName, type SigStep } from '../choreo/generator';
import { ITUNES_GENRES, LIST_GENRES } from '../choreo/genreVocab.testutil';
import { IDLE_MOVE, MOVES } from '../choreo/moves';
import { getPool } from '../choreo/pool';
import { resolveSongStyle, styleLabel } from '../choreo/songStyle';
import type { CameraReserve } from './cameraLayout';
import { DuoRenderer2D, type DuoCard, type DuoSceneInfo, type DuoStripInfo } from './duoRenderer';
import { KIND_LABEL } from './duoTracks';
import type { FakeDocument } from './fakeCanvas';
import { StageRenderer2D, nameWidths, type SceneInfo, type StripCard, type StripInfo } from './renderer';
import { createPose, createSkeleton, solveSkeleton, type Skeleton } from './skeleton';
import { MIN_TEXT, audit, begin, collect, fmtBox, instrument, truncated, type Probe, type Violation } from './stripAudit.testutil';

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

export interface AuditOptions {
  sizes?: [number, number][];
  tiers?: { cached: boolean; sprites?: boolean }[];
  /** Full tier: every n-th state only. */
  every?: number;
}

// ---------------------------------------------------------------------------
// The extremes, found in the catalogue and the label vocabulary (measured with the test font metrics).

function measurer(doc: FakeDocument) {
  const c = doc.createElement('canvas').getContext('2d');
  return (t: string, weight: number) => {
    c.font = `${weight} 100px ${FONT}`;
    return c.measureText(t).width;
  };
}

export function extremes(doc: FakeDocument) {
  const m = measurer(doc);
  const names = [...new Set(MOVES.map((x) => x.name))];
  const by = (f: (n: string) => number) => names.reduce((a, b) => (f(b) > f(a) ? b : a));
  const wide = (n: string) => m(n, 900);
  const split = (n: string) => Math.min(...nameWidths(n, (w) => m(w, 900)).slice(0, 2));
  const word = (n: string) => Math.max(...n.split(' ').map((w) => m(w, 900)));
  const widest = by(wide);
  const widestSplit = by(split);
  const longestWord = by(word);
  const shortest = by((n) => -wide(n));
  // Song combos ("A + B", cut to fit): from the widest and longest-worded names.
  const cand = [...names].sort((a, b) => wide(b) - wide(a)).slice(0, 25).concat([...names].sort((a, b) => word(b) - word(a)).slice(0, 25));
  let combo = '';
  for (const a of cand) for (const b of cand) {
    if (a === b) continue;
    const ma = MOVES.find((x) => x.name === a)!, mb = MOVES.find((x) => x.name === b)!;
    const n = comboName([{ move: ma, mirror: false }, { move: mb, mirror: false }] as SigStep[]);
    if (n.includes(' + ') && wide(n) > wide(combo)) combo = n;
  }
  // Style labels (NOW · LABEL): every vocabulary genre alone, and the widest ones paired with every other.
  const labels = new Set<string>();
  const genres = [...ITUNES_GENRES, ...LIST_GENRES];
  for (const gn of genres) for (const info of [{ genre: gn }, { genres: [gn] }]) labels.add(styleLabel(resolveSongStyle(info)));
  const lw = (l: string) => m(l.toUpperCase(), 800);
  const top = genres.filter((gn) => lw(styleLabel(resolveSongStyle({ genres: [gn] }))) > 0).sort((a, b) => lw(styleLabel(resolveSongStyle({ genres: [b] }))) - lw(styleLabel(resolveSongStyle({ genres: [a] })))).slice(0, 6);
  for (const a of top) for (const b of genres) labels.add(styleLabel(resolveSongStyle({ genres: [a, b] })));
  const styleWidest = [...labels].reduce((a, b) => (lw(b) > lw(a) ? b : a));
  const styleShort = [...labels].reduce((a, b) => (lw(b) < lw(a) ? b : a));
  const single = [...labels].filter((l) => !l.includes(' · ')).reduce((a, b) => (lw(b) > lw(a) ? b : a));
  // ...and the widest with an accent over a capital (taller ink).
  const accent = [...labels].filter((l) => /[À-ÖØ-Þ]/.test(l.toUpperCase().replace(/[^À-ÖØ-Þ]/g, '')) ).reduce((a, b) => (lw(b) > lw(a) ? b : a), '');
  return { names: { widest, widestSplit, longestWord, shortest, combo, ready: 'Get ready' }, styles: [undefined, styleShort, single, styleWidest, ...(accent ? [accent] : [])] };
}

// ---------------------------------------------------------------------------
// Scenarios.

export const SIZES: [number, number][] = [[1280, 720], [1920, 1080], [1024, 600], [2560, 1080], [800, 600], [720, 1280], [430, 900]];
export const TIERS = [{ cached: false }, { cached: true }, { cached: true, sprites: true }];
const tierName = (q: { cached: boolean; sprites?: boolean }) => (q.sprites ? 'sprites' : q.cached ? 'smooth' : 'full');
const BEATS = [8, 4, 3, 1, 0, -2, Infinity, NaN, -Infinity];
const PROGRESS = [0, 0.5, 1];
/** The play screen's HUD top (as the app passes it). */
const HUD = 0.9;

function posed(): Skeleton[] {
  // The rest pose and a few key poses that reach wide (arms out) or low.
  const out = [solveSkeleton(createPose(), createSkeleton())];
  for (const id of ['jumping-jack', 'star-jump', 'windmill', 'grapevine']) {
    const mv = MOVES.find((x) => x.id === id || x.id.startsWith(id));
    if (mv) out.push(solveSkeleton(mv.keys[0].pose, createSkeleton()));
  }
  return out;
}

export interface Finding {
  scenario: string;
  v: Violation;
}

function hudY(H: number) {
  return H * Math.max(0.7, Math.min(1, HUD)) - H * 0.015;
}

function runSingle(doc: FakeDocument, o: AuditOptions, X: ReturnType<typeof extremes>, sk: Skeleton[], findings: Finding[], cuts: Map<string, string>): number {
  const N = X.names;
  const nameList = [N.shortest, N.widest, N.widestSplit, N.longestWord, N.combo, N.ready];
  const card = (name: string, i: number): StripCard => ({ name, skeleton: sk[i % sk.length] });
  const states: StripInfo[] = [];
  let i = 0;
  // Every name in every countdown state (the rest varied along).
  for (const now of nameList) for (const b of BEATS) {
    states.push({ now, sig: i % 5 === 0, progress: PROGRESS[i % 3], beatsToChange: b, style: X.styles[i % X.styles.length], next: card(nameList[(i + 1) % nameList.length], i), after: i % 2 ? card(nameList[(i + 3) % nameList.length], i + 1) : null });
    i++;
  }
  // The label row: song combo or style (none, short, widest), every countdown state.
  for (const sig of [false, true]) for (const style of X.styles) for (const b of BEATS) {
    states.push({ now: N.widestSplit, sig, progress: PROGRESS[i % 3], beatsToChange: b, style, next: card(N.widest, i), after: card(N.longestWord, i + 1) });
    i++;
  }
  // NEXT / THEN: none, or each name.
  for (const nx of [null, ...nameList]) for (const af of [null, ...nameList]) {
    states.push({ now: N.widest, sig: false, progress: PROGRESS[i % 3], beatsToChange: BEATS[i % BEATS.length], style: X.styles[i % X.styles.length], next: nx === null ? null : card(nx, i), after: af === null ? null : card(af, i + 2) });
    i++;
  }
  let n = 0;
  for (const [W, H] of o.sizes ?? SIZES) for (const cam of [null, { players: 1, aspect: 4 / 3 } as CameraReserve]) for (const q of o.tiers ?? TIERS) {
    const cv = doc.createElement('canvas') as unknown as HTMLCanvasElement;
    const r = new StageRenderer2D(cv);
    r.quality = q;
    r.spriteBudget = 1e9;
    r.resize(W, H, true, HUD, cam);
    const probe = instrument(r, doc, (a) => a[4] as number);
    r.painter.draw = () => {}; // the coach itself isn't audited (time)
    const S = r.layout.strip!;
    const view = `${W}x${H} 1P ${cam ? 'camera' : 'no camera'} ${tierName(q)}${S.far ? ' far' : S.vertical ? ' vertical' : ' horizontal'}`;
    // The cached tiers draw the same layout another way (static layer, sprites): every other state.
    const every = q.cached ? 2 : o.every ?? 1;
    states.forEach((s, k) => {
      if ((k + W) % every) return;
      const scene: SceneInfo = { t: 1 + k * 0.1, beat: 2, half: false, energy: 0.4, strip: s };
      r.invalidate();
      n += frame(probe, () => r.render(sk[0], scene), { W, H, S, hudY: hudY(H) }, `${view} | beats=${s.beatsToChange} p=${s.progress} sig=${s.sig} style=${JSON.stringify(s.style ?? null)} now="${s.now}" next=${JSON.stringify(s.next?.name ?? null)} then=${JSON.stringify(s.after?.name ?? null)}`, findings, cuts);
    });
  }
  return n;
}

function runDuo(doc: FakeDocument, o: AuditOptions, X: ReturnType<typeof extremes>, sk: Skeleton[], findings: Finding[], cuts: Map<string, string>): number {
  const N = X.names;
  const labels = [...new Set([...Object.values(KIND_LABEL), 'SONG COMBO', 'TWO PLAYERS', 'MIRROR EACH OTHER'])];
  const shared = (name: string, thumbs: 0 | 1 | 2): DuoCard => ({ shared: true, name1: name, name2: name, sk1: thumbs ? sk[1 % sk.length] : null, sk2: thumbs === 2 ? sk[2 % sk.length] : null, pair: thumbs === 2 });
  const diff = (a: string, b: string, thumbs: boolean): DuoCard => ({ shared: false, name1: a, name2: b, sk1: thumbs ? sk[3 % sk.length] : null, sk2: thumbs ? sk[1 % sk.length] : null, pair: false });
  const nows: DuoCard[] = [shared(N.shortest, 0), shared(N.widest, 0), shared(N.widestSplit, 0), shared(N.ready, 0), diff(N.widest, N.widestSplit, false), diff(N.shortest, N.widest, false), diff(N.longestWord, N.combo, false)];
  const nexts: (DuoCard | null)[] = [null, shared(N.widest, 1), shared(N.widestSplit, 2), diff(N.widest, N.widestSplit, true), shared(N.longestWord, 0), diff(N.combo, N.shortest, true)];
  const afters: (DuoCard | null)[] = [null, shared(N.widest, 0), diff(N.widestSplit, N.longestWord, false)];
  const states: DuoStripInfo[] = [];
  let i = 0;
  for (const label of labels) for (const b of BEATS) {
    states.push({ label, sig: label === 'SONG COMBO' || i % 7 === 0, now: nows[i % nows.length], progress: PROGRESS[i % 3], beatsToChange: b, next: nexts[1 + (i % (nexts.length - 1))], after: afters[i % afters.length] });
    i++;
  }
  for (const now of nows) for (const b of BEATS) {
    states.push({ label: labels[i % labels.length], sig: i % 4 === 0, now, progress: PROGRESS[i % 3], beatsToChange: b, next: nexts[i % nexts.length], after: afters[(i + 1) % afters.length] });
    i++;
  }
  for (const nx of nexts) for (const af of afters) for (const now of [nows[1], nows[4]]) {
    states.push({ label: labels[i % labels.length], sig: false, now, progress: PROGRESS[i % 3], beatsToChange: BEATS[i % BEATS.length], next: nx, after: af });
    i++;
  }
  let n = 0;
  for (const [W, H] of o.sizes ?? SIZES) for (const cam of [null, { players: 2, aspect: 4 / 3 } as CameraReserve]) for (const q of o.tiers ?? TIERS) {
    const cv = doc.createElement('canvas') as unknown as HTMLCanvasElement;
    const r = new DuoRenderer2D(cv);
    r.quality = q;
    r.spriteBudget = 1e9;
    r.resize(W, H, true, HUD, cam);
    const probe = instrument(r, doc, () => r.layout.h * 0.02);
    // The dancers, their floor markers and tags aren't audited (time).
    const ro = r as unknown as Record<string, { draw?: unknown } | unknown>;
    (ro.fig1 as { draw: unknown }).draw = (ro.fig2 as { draw: unknown }).draw = () => {};
    ro.marker = ro.tag = () => {};
    const S = r.layout.strip!;
    const view = `${W}x${H} 2P ${cam ? 'camera' : 'no camera'} ${tierName(q)}${S.far ? ' far' : S.vertical ? ' vertical' : ' horizontal'}`;
    const desc = (c: DuoCard | null) => (c ? (c.shared ? `"${c.name1}"${c.pair ? ' pair' : ''}` : `"${c.name1}" / "${c.name2}"`) : 'null');
    // The cached tiers draw the same layout another way (static layer, sprites): every other state.
    const every = q.cached ? 2 : o.every ?? 1;
    states.forEach((s, k) => {
      if ((k + W) % every) return;
      const scene: DuoSceneInfo = { t: 1 + k * 0.1, beat: 2, half: false, energy: 0.4, strip: s, z1: 0, z2: 0, prop: null };
      (r as unknown as { stripKey: string }).stripKey = '';
      n += frame(probe, () => r.render(sk[0], sk[0], scene), { W, H, S, hudY: hudY(H) }, `${view} | beats=${s.beatsToChange} p=${s.progress} sig=${s.sig} label="${s.label}" now=${desc(s.now)} next=${desc(s.next)} then=${desc(s.after)}`, findings, cuts);
    });
  }
  return n;
}

function frame(probe: Probe, draw: () => void, f: Parameters<typeof audit>[1], scenario: string, findings: Finding[], cuts: Map<string, string>): number {
  begin(probe);
  draw();
  const els = collect(probe);
  for (const v of audit(els, f)) findings.push({ scenario, v });
  for (const t of truncated(els)) {
    const k = `${scenario.split(' | ')[0]}: "${t.wanted}" -> "${t.text}"`;
    if (!cuts.has(k)) cuts.set(k, scenario);
  }
  return 1;
}

/** Run every scenario on `doc` (a geometry document, set as the global document so sprite pages are made on it). */
export function runStripAudit(doc: FakeDocument, o: AuditOptions = {}): { scenarios: number; findings: Finding[]; ellipsized: string[]; extremes: ReturnType<typeof extremes> } {
  const X = extremes(doc);
  const sk = posed();
  const findings: Finding[] = [];
  const cuts = new Map<string, string>();
  const scenarios = runSingle(doc, o, X, sk, findings, cuts) + runDuo(doc, o, X, sk, findings, cuts);
  return { scenarios, findings, ellipsized: [...cuts.keys()], extremes: X };
}

// ---------------------------------------------------------------------------
// Every name the app can produce, on every card, in every layout.

/**
 * Every move name the strip can show: the catalogue's, the pool's variations and ornaments (as the generator
 * shortens them: withShortName), every song combo (comboName of any two dance moves; the duo's swap-roles combo
 * is the same pairs the other way round), "Get ready" and the idle move.
 */
export function appNames(): string[] {
  const p = getPool();
  const shown = (m: { name: string; base?: string; id: string }) => (m.name.length <= MAX_NAME || m.base === m.id ? m.name : shortName(m.name));
  const out = new Set<string>(['Get ready', IDLE_MOVE.name, 'Song Combo']);
  for (const m of MOVES) out.add(m.name);
  for (const m of p.variations) out.add(shown(m));
  for (const m of p.ornaments.all()) out.add(shown(m));
  const dance = MOVES.filter((m) => !m.idle && !m.cooldown);
  const step = (move: (typeof MOVES)[number]) => ({ move, mirror: false }) as SigStep;
  for (const a of dance) for (const b of dance) if (a !== b) out.add(comboName([step(a), step(b)]));
  return [...out];
}

/**
 * The names no other name beats: a name is left out when another one is at least as wide on one line, on its best
 * two lines and on its best three (nameWidths: the breaks the strip may make), and at least as tall in ink (accented
 * capitals, descenders). Whatever box the strip gives a name, a name left out fits at a size at least as large as
 * the one that beats it, so checking these checks every name.
 */
export function nameFrontier(doc: FakeDocument, names: readonly string[]): string[] {
  const m = measurer(doc);
  const cache = new Map<string, number>();
  const wordW = (w: string) => {
    let v = cache.get(w);
    if (v === undefined) cache.set(w, (v = m(w, 900)));
    return v;
  };
  const tall = (n: string) => (/[À-ÖØ-ÞĀ-ſ]/.test(n.replace(/[a-zà-ÿ]/g, '')) ? 1 : 0);
  const deep = (n: string) => (/[gjpqyQ,;()[\]çÇşŞţŢąęįųĄĘĮŲ]/.test(n) ? 1 : 0);
  const pts = names.map((n) => {
    return { n, v: [...nameWidths(n, wordW), tall(n), deep(n)] };
  });
  pts.sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
  const front: typeof pts = [];
  for (const p of pts) if (!front.some((q) => q.v.every((x, i) => x >= p.v[i]))) front.push(p);
  return front.map((p) => p.n);
}

/** The name whose widest line, laid out on its best one, two or three lines (nameWidths), is the widest: that line's width in em at weight 900. */
export function widestName(doc: FakeDocument, names: readonly string[]): { name: string; em: number } {
  const m = measurer(doc);
  let best = { name: '', em: 0 };
  for (const n of names) {
    const em = Math.min(...nameWidths(n, (w) => m(w, 900))) / 100;
    if (em > best.em) best = { name: n, em };
  }
  return best;
}

export const NAME_SIZES: [number, number][] = [...SIZES, [390, 844], [844, 390], [1024, 768], [768, 1024]];

export interface NameAudit {
  frames: number;
  names: string[];
  findings: Finding[];
  /** Names (or their lines) drawn cut short: "layout: wanted -> drawn". */
  cut: string[];
  /** ...of those, the ones cut at a size above MIN_TEXT (the ellipsis is only for a name too wide at MIN_TEXT). */
  cutAboveMin: string[];
  /** Labels (NOW · …, NEXT, THEN, both) drawn cut short. */
  labelCut: string[];
  /** Layouts where a frame has no "NOW" label. */
  nowMissing: string[];
  /** Layouts whose cards' panels differ from one name to another (a card changing size with its name). */
  panelsVary: string[];
  /** Every name text drawn: scenario -> "text@x,y,size" lines (to compare two versions of the renderer). */
  draws: Map<string, string[]>;
}

const isLabel = (t: string) => /^(NOW|NEXT|THEN|both)\b/.test(t);

/** Each of `names` on every card (NOW, NEXT, THEN; one and two players; shared and per-player rows), in every layout. */
export function runNameAudit(doc: FakeDocument, names: readonly string[], sizes: [number, number][] = NAME_SIZES): NameAudit {
  const sk = posed();
  const findings: Finding[] = [];
  const cut = new Set<string>();
  const cutAboveMin = new Set<string>();
  const labelCut = new Set<string>();
  const nowMissing = new Set<string>();
  const panels = new Map<string, string>();
  const panelsVary = new Set<string>();
  const draws = new Map<string, string[]>();
  let frames = 0;
  const run = (probe: Probe, draw: () => void, f: Parameters<typeof audit>[1], scenario: string) => {
    begin(probe);
    draw();
    const els = collect(probe);
    for (const v of audit(els, f)) findings.push({ scenario, v });
    const [view, rest] = scenario.split(' | ');
    if (!els.some((e) => e.kind === 'text' && e.text!.startsWith('NOW'))) nowMissing.add(view);
    for (const t of truncated(els)) {
      if (isLabel(t.wanted!)) {
        labelCut.add(`${view}: "${t.wanted}" -> "${t.text}"`);
        continue;
      }
      cut.add(`${view}: "${t.wanted}" -> "${t.text}"`);
      if (t.size! > Math.ceil(f.H * MIN_TEXT)) cutAboveMin.add(`${view}: "${t.wanted}" -> "${t.text}" at ${t.size}px`);
    }
    // The same cards (the states differ in the countdown and the kind of card only) are the same panels for every name.
    const key = `${view} ${rest.replace(/ name=.*$/, '')}`;
    const boxes = els.filter((e) => e.kind === 'panel').map((e) => fmtBox(e.box)).join(' ');
    if ((panels.get(key) ?? boxes) !== boxes) panelsVary.add(key);
    panels.set(key, boxes);
    draws.set(scenario, els.filter((e) => e.kind === 'text' && !isLabel(e.wanted!)).map((e) => `${e.text}@${e.box.x0.toFixed(1)},${e.box.y1.toFixed(1)},${e.size}`));
    frames++;
  };
  for (const [W, H] of sizes) for (const cam of [false, true]) {
    {
      const cv = doc.createElement('canvas') as unknown as HTMLCanvasElement;
      const r = new StageRenderer2D(cv);
      r.quality = { cached: false };
      r.resize(W, H, true, HUD, cam ? { players: 1, aspect: 4 / 3 } : null);
      const probe = instrument(r, doc, (a) => a[4] as number);
      r.painter.draw = () => {};
      const S = r.layout.strip!;
      const view = `${W}x${H} 1P ${S.far ? 'far' : S.vertical ? 'vertical' : 'horizontal'}`;
      names.forEach((name, k) => {
        for (const beats of [Infinity, 2]) {
          const s: StripInfo = { now: name, sig: beats === 2, progress: 0.5, beatsToChange: beats, style: beats === 2 ? 'Pop' : undefined, next: { name, skeleton: sk[k % sk.length] }, after: { name, skeleton: sk[(k + 1) % sk.length] } };
          r.invalidate();
          run(probe, () => r.render(sk[0], { t: 1 + k * 0.1, beat: 2, half: false, energy: 0.4, strip: s }), { W, H, S, hudY: hudY(H) }, `${view} | beats=${beats} name="${name}"`);
        }
      });
    }
    {
      const cv = doc.createElement('canvas') as unknown as HTMLCanvasElement;
      const r = new DuoRenderer2D(cv);
      r.quality = { cached: false };
      r.resize(W, H, true, HUD, cam ? { players: 2, aspect: 4 / 3 } : null);
      const probe = instrument(r, doc, () => r.layout.h * 0.02);
      const ro = r as unknown as Record<string, { draw?: unknown } | unknown>;
      (ro.fig1 as { draw: unknown }).draw = (ro.fig2 as { draw: unknown }).draw = () => {};
      ro.marker = ro.tag = () => {};
      const S = r.layout.strip!;
      const view = `${W}x${H} 2P ${S.far ? 'far' : S.vertical ? 'vertical' : 'horizontal'}`;
      const shared = (n: string, thumbs: 0 | 1 | 2): DuoCard => ({ shared: true, name1: n, name2: n, sk1: thumbs ? sk[1] : null, sk2: thumbs === 2 ? sk[2] : null, pair: thumbs === 2 });
      const diff = (n: string, thumbs: boolean): DuoCard => ({ shared: false, name1: n, name2: n, sk1: thumbs ? sk[3] : null, sk2: thumbs ? sk[1] : null, pair: false });
      names.forEach((name, k) => {
        const sets: [DuoCard, DuoCard, DuoCard | null, number][] = [
          [shared(name, 0), shared(name, 1), shared(name, 0), Infinity],
          [diff(name, false), diff(name, true), diff(name, false), 2],
          [shared(name, 0), shared(name, 2), null, 2],
        ];
        sets.forEach(([now, next, after, beats], j) => {
          const s: DuoStripInfo = { label: j === 1 ? 'DIFFERENT MOVES' : 'TOGETHER', sig: false, now, progress: 0.5, beatsToChange: beats, next, after };
          (r as unknown as { stripKey: string }).stripKey = '';
          run(probe, () => r.render(sk[0], sk[0], { t: 1 + k * 0.1, beat: 2, half: false, energy: 0.4, strip: s, z1: 0, z2: 0, prop: null }), { W, H, S, hudY: hudY(H) }, `${view} | set=${j} name="${name}"`);
        });
      });
    }
  }
  return { frames, names: [...names], findings, cut: [...cut], cutAboveMin: [...cutAboveMin], labelCut: [...labelCut], nowMissing: [...nowMissing], panelsVary: [...panelsVary], draws };
}
