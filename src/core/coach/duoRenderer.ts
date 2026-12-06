/**
 * Canvas 2D renderer for the two-player stage: two coaches side by side
 * (P1 left, P2 right) in the same look, as its female + male pair (P1 the
 * version chosen in Options, P2 the other), each with its own colour
 * identity (floor ring, "P1" / "P2" tag, tinted top), plus a duo now / next
 * strip that shows one shared card when both do the same move and split
 * P1 / P2 cards when they differ. Left / right limb colours stay as in
 * single player.
 *
 * Uses the shared FigurePainter with a per-player tint. The per-frame path
 * allocates nothing (gradients cached per resize).
 */

import { DUO_HOME } from '../choreo/duoMoves';
import { FAR_SCALE_DUO, cameraLayout, type CameraLayout, type CameraReserve } from './cameraLayout';
import { GOLD_LINE, drawGoldHalo, drawPartCue, type StageGold } from './cueDraw';
import { GoldGear, type FigureGear } from './goldGear';
import { drawSideMarks } from './sideMarks';
import { cueColor, type CoachCue } from '../camera/cue';
import { DirtyRects, MAX_SLOTS, makeLayer } from './dirty';
import { CARD_GAP, CARD_INSET, COLORS, FigurePainter, NameFitter, SPRITE_BUDGET, TEXT_ASCENT, TEXT_DESCENT, cardBox, dotsWidth, fitText, rowDots, inkCentre, lineStep, minChip, nameBaseline, nameColumn, textFloor, type StageQuality } from './renderer';
import { nullContext, sharedSpriteCache, type PieceArtist, type SpriteCache } from './sprites';
import { spriteBadge, spriteEllipse, spriteLine, spritePanel, spriteRing } from './spriteParts';
import { J, type Skeleton } from './skeleton';
import { CAM, DEFAULT_COACH_BUILD, duoBuilds, type CoachBuild, type CoachStyle } from './styles';

export const PLAYER_COLORS = {
  1: { main: '#ffb534', light: '#ffe2a6', dark: '#a86a00', top: '#ffe6ad', hood: '#ffd47a' },
  2: { main: '#4fc3ff', light: '#c4ecff', dark: '#1a77a8', top: '#bfe6ff', hood: '#8fd2ff' },
} as const;

/**
 * One on-stage figure: the shared FigurePainter in the pair's look, in its
 * own build (P1 the chosen version, P2 the other), with its top tinted in
 * the player's colour.
 */
export class DuoFigure {
  private fp = new FigurePainter();
  style: CoachStyle = 'classic';
  build: CoachBuild = 'female';
  /** Screen x / y of the head top after draw (tag placement). */
  headX = 0;
  headY = 0;
  /** Screen positions of the hands after draw: [rx, ry, lx, ly]. */
  readonly hands = new Float64Array(4);
  private lastScale = 1;
  private lastAlpha = 1;
  /** The figure's last draw scale (prewarming the strip's mini figures). */
  get scale(): number {
    return this.lastScale;
  }

  /** Sprite mode (sprites.ts) or null for paths. */
  set sprites(sp: SpriteCache | null) {
    this.fp.sprites = sp;
  }

  /** px per unit the sprites are made at (the stage's layout scale; 0 = draw scale). */
  set spriteRef(v: number) {
    this.fp.spriteRef = v;
  }

  /** A gold section's outfit (goldGear.ts) or null. */
  set gear(g: FigureGear | null) {
    this.fp.gear = g;
  }

  constructor(player: 1 | 2) {
    const c = PLAYER_COLORS[player];
    this.fp.tint = { top: c.top, hood: c.hood };
  }

  draw(ctx: CanvasRenderingContext2D, sk: Skeleton, cx: number, floorY: number, scale: number, t: number, mini = false, alpha = 1): void {
    this.lastScale = scale;
    this.lastAlpha = alpha;
    const fp = this.fp;
    fp.style = this.style;
    fp.build = this.build;
    fp.draw(ctx, sk, cx, floorY, scale, t, { mini, shadow: !mini, alpha });
    this.headX = fp.jx(J.HEAD);
    this.headY = fp.jy(J.HEAD) - (this.style === 'classic' ? 0.11 : 0.115) * scale;
    this.hands[0] = fp.jx(J.HA_R);
    this.hands[1] = fp.jy(J.HA_R);
    this.hands[2] = fp.jx(J.HA_L);
    this.hands[3] = fp.jy(J.HA_L);
  }

  /** Screen box that draw() with the same arguments (plus the P1 / P2 tag above the head) stays inside. */
  bounds(sk: Skeleton, cx: number, floorY: number, scale: number, out: Float64Array): void {
    const fp = this.fp;
    fp.style = this.style;
    fp.build = this.build;
    fp.bounds(sk, cx, floorY, scale, out, 0);
    // The tag pill + pointer sit above the head (see DuoRenderer2D.tag).
    out[1] = Math.min(out[1], fp.jy(J.HEAD) - 0.33 * scale);
  }

  /** Project the joints for a figure at (cx, floorY), `scale` px per unit (then jx / jy). */
  project(sk: Skeleton, cx: number, floorY: number, scale: number): void {
    this.fp.project(sk, cx, floorY, scale);
  }
  jx(j: number): number {
    return this.fp.jx(j);
  }
  jy(j: number): number {
    return this.fp.jy(j);
  }

  /** Redraw one forearm + hand on top (projection of the last draw). */
  redrawForearm(ctx: CanvasRenderingContext2D, sk: Skeleton, side: 1 | -1): void {
    this.fp.redrawForearm(ctx, sk, side, this.lastScale, this.lastAlpha);
  }
}

/**
 * Partner moves whose arms link through each other (elbow swing): after both
 * figures are drawn, the BACK figure's linking forearm is drawn again on top,
 * so each arm passes in front of the other's upper arm (the crooks interlock)
 * however the bodies are ordered.
 */
export function drawHook(c: CanvasRenderingContext2D, back: DuoFigure, sk: Skeleton, side: 1 | -1): void {
  back.redrawForearm(c, sk, side);
}

export interface DuoCard {
  /** One card for both (same move) or per player. */
  shared: boolean;
  name1: string;
  name2: string;
  /** Thumbnails (null = none). For a shared partner move both are drawn as a pair. */
  sk1: Skeleton | null;
  sk2: Skeleton | null;
  pair: boolean;
}

export interface DuoStripInfo {
  /** Phrase label (e.g. 'MIRROR EACH OTHER'). */
  label: string;
  sig: boolean;
  now: DuoCard;
  progress: number;
  beatsToChange: number;
  next: DuoCard | null;
  after: DuoCard | null;
}

export interface DuoSceneInfo {
  t: number;
  beat: number;
  half: boolean;
  energy: number;
  /** Depth offsets (toward the viewer) of each player, figure units. */
  z1: number;
  z2: number;
  /** Prop between the players (tug-of-war rope), or null. */
  prop: 'rope' | null;
  /** Linked arms (elbow swing): which arm (1 = right, -1 = left) hooks through the partner's, or 0. */
  hook?: 0 | 1 | -1;
  strip: DuoStripInfo | null;
}

export interface DuoLayout {
  w: number;
  h: number;
  cx: number;
  floorY: number;
  scale: number;
  /** `far`: camera scoring's far view (big NOW, no THEN; cameraLayout.ts). */
  strip: { x: number; y: number; w: number; h: number; vertical: boolean; far?: boolean } | null;
}

/** "PLAYER n" floor label: size, centre below the floor line, and its bottom edge (all × scale). */
const LABEL_SIZE = 0.065;
const LABEL_Y = 0.105;
const LABEL_BOTTOM = LABEL_Y + LABEL_SIZE * 0.6;

/**
 * How far a player's floor point moves down per unit of depth toward the
 * viewer (× scale): a slightly raised camera, so a partner passing behind
 * stands visibly higher and stays readable over the front one's shoulder.
 */
export const DEPTH_RISE = 0.5;

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

/** A P1 / P2 chip of size s is CHIP_H × s high, CHIP_UP of that above the baseline it is placed on and the rest below. */
const CHIP_H = 1.05;
const CHIP_UP = 0.78 * CHIP_H;
const CHIP_DOWN = CHIP_H - CHIP_UP;

/** Strip drawing passes (as in renderer.ts): everything, still parts only, moving parts only. */
const ALL = 0;
const STATIC = 1;
const MOVING = 2;
type Pass = typeof ALL | typeof STATIC | typeof MOVING;
/** Dirty-rectangle slots. */
const SLOT_FIG1 = 0;
const SLOT_FIG2 = 1;
const SLOT_MARK1 = 2;
const SLOT_MARK2 = 3;
const SLOT_STRIP = 4;
const SLOT_STRIP_DYN = 5;

export class DuoRenderer2D implements PieceArtist {
  private ctx: CanvasRenderingContext2D;
  /** The sprite cache in use this frame (sprite tiers), else null. */
  sprites: SpriteCache | null = null;
  /** New sprites a frame may make (the stage raises it while waiting for the song). */
  spriteBudget = SPRITE_BUDGET;
  // Prewarming draws upcoming poses with these (own spring state) onto a context that draws nothing.
  private warm1 = new DuoFigure(1);
  private warm2 = new DuoFigure(2);
  private warmMini1 = new DuoFigure(1);
  private warmMini2 = new DuoFigure(2);
  private readonly nullCtx = nullContext();
  /** Badge keys per layout (labels, tags). */
  private badgeKeys: string[] = ['', '', '', '', ''];
  private fig1 = new DuoFigure(1);
  private fig2 = new DuoFigure(2);
  /** Each dancer's gold outfit in a gold section (goldGear.ts). */
  private readonly gear1 = new GoldGear();
  private readonly gear2 = new GoldGear();
  private mini1 = new DuoFigure(1);
  private mini2 = new DuoFigure(2);
  private mini3 = new DuoFigure(1);
  private mini4 = new DuoFigure(2);
  private bgGrad: CanvasGradient | null = null;
  private glow1: CanvasGradient | null = null;
  private glow2: CanvasGradient | null = null;
  private energy = 0.4;
  private fontCache = new Map<string, { size: number; text: string }>();
  private readonly names = new NameFitter(FONT);
  layout: DuoLayout = { w: 1, h: 1, cx: 0, floorY: 0, scale: 1, strip: null };
  /** Camera scoring's boxes from the last resize (null: camera scoring off). */
  camera: CameraLayout | null = null;
  /** Camera scoring's live cue per player (null: none; set by the play screen every frame). */
  readonly cues: (CoachCue | null)[] = [null, null];
  /** Camera scoring's gold section (null: none; set by the play screen, read every frame): halos round the rings, gold panel borders. */
  gold: StageGold | null = null;
  /** The panels are drawn with gold borders (the gold section is more than half in). */
  private goldLines = false;
  private _style: CoachStyle = 'classic';
  private _build: CoachBuild = DEFAULT_COACH_BUILD;
  /** Set by the stage; 'cached' switches to the Smooth drawing (see quality.ts). */
  quality: StageQuality = { cached: false };
  private readonly mainCtx: CanvasRenderingContext2D;
  private base: ReturnType<typeof makeLayer> = null;
  private glowLayer: ReturnType<typeof makeLayer> = null;
  private staticLayer: ReturnType<typeof makeLayer> = null;
  private bakedEnergy = NaN;
  private stripKey = '';
  private needFull = true;
  private readonly dirty = new DirtyRects();
  private readonly box = new Float64Array(4);
  private readonly stripDyn = new Float64Array((MAX_SLOTS - SLOT_STRIP_DYN) * 4);
  private stripDynN = 0;
  private pass: Pass = ALL;
  /** Pixels copied back from the static layer last frame (diagnostics / tests). */
  restoredPx = 0;

  constructor(readonly canvas: HTMLCanvasElement, style: CoachStyle = 'classic', build: CoachBuild = DEFAULT_COACH_BUILD) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.mainCtx = ctx;
    this._build = build;
    this.style = style;
  }

  /** The pair's look: both players dance in it. */
  get style(): CoachStyle {
    return this._style;
  }
  set style(s: CoachStyle) {
    if (s !== this._style) this.needFull = true;
    this._style = s;
    for (const f of [this.fig1, this.fig2, this.mini1, this.mini2, this.mini3, this.mini4, this.warm1, this.warm2, this.warmMini1, this.warmMini2]) f.style = s;
    this.build = this._build;
  }

  /** The chosen version: P1 dances it, P2 the other one (a female + male pair). */
  get build(): CoachBuild {
    return this._build;
  }
  set build(b: CoachBuild) {
    if (b !== this._build) this.needFull = true;
    this._build = b;
    const [b1, b2] = duoBuilds(b);
    this.fig1.build = this.mini1.build = this.mini3.build = this.warm1.build = this.warmMini1.build = b1;
    this.fig2.build = this.mini2.build = this.mini4.build = this.warm2.build = this.warmMini2.build = b2;
  }

  /**
   * @param hudTop Where the page's bottom HUD (song progress bar + time)
   *   starts, as a fraction of the height: the floor labels and the strip
   *   stay above it. Omitted (previews, demo bench): layout as before.
   * @param cam Camera scoring is on: make room for the You tile and the score
   *   card (cameraLayout.ts; the result is in `camera`).
   */
  resize(w: number, h: number, showStrip = true, hudTop?: number, cam: CameraReserve | null = null): void {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    const landscape = w / h >= 1.2;
    // A little air above the HUD; Infinity = no HUD to avoid (layout as before).
    const hudY = hudTop === undefined ? Infinity : h * Math.max(0.7, Math.min(1, hudTop)) - h * 0.015;
    let strip: DuoLayout['strip'] = null;
    let cx: number, floorY: number, scale: number;
    if (landscape) {
      scale = Math.min(h * 0.54, (showStrip ? w * 0.66 : w) / 2.15);
      // The "PLAYER n" label sits under the ring: raise the floor so it clears the HUD.
      floorY = Math.min(h * 0.86, hudY - scale * LABEL_BOTTOM);
      cx = showStrip ? w * 0.345 : w * 0.5;
      // Top aligned with the single-player strip (0.15): clear of the status chip.
      if (showStrip) strip = { x: w * 0.69, y: h * 0.15, w: w * 0.29, h: Math.min(h * 0.69, hudY - h * 0.15), vertical: true };
      if (cam && showStrip) {
        // Camera scoring, seen from far back: the pair as large as what the You tile leaves allows, the strip under the score card.
        const cl = cameraLayout(w, h, hudY, cam);
        cx = (cl.figX0 + cl.figX1) / 2;
        scale = Math.min(h * FAR_SCALE_DUO, (cl.figX1 - cl.figX0) / 2.15);
        floorY = Math.min(h * 0.86, hudY - scale * LABEL_BOTTOM);
        strip = { ...cl.strip!, vertical: true, far: true };
      }
    } else {
      scale = Math.min(h * 0.36, w / 2.3);
      floorY = h * (showStrip ? 0.62 : 0.84);
      if (!showStrip) floorY = Math.min(floorY, hudY - scale * LABEL_BOTTOM);
      cx = w * 0.5;
      if (showStrip) {
        const y = Math.max(h * 0.67, floorY + scale * LABEL_BOTTOM + h * 0.015);
        strip = { x: w * 0.04, y, w: w * 0.92, h: Math.max(h * 0.12, Math.min(h * 0.96 - y, hudY - y)), vertical: false };
      }
    }
    this.layout = { w, h, cx, floorY, scale, strip };
    this.camera = cam ? cameraLayout(w, h, hudY, cam) : null;
    const c = this.ctx;
    this.bgGrad = c.createLinearGradient(0, 0, 0, h);
    this.bgGrad.addColorStop(0, COLORS.bg0);
    this.bgGrad.addColorStop(0.75, COLORS.bg1);
    this.bgGrad.addColorStop(1, COLORS.bg0);
    this.glow1 = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    this.glow1.addColorStop(0, 'rgba(255, 181, 52, 0.42)');
    this.glow1.addColorStop(1, 'rgba(255, 181, 52, 0)');
    this.glow2 = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    this.glow2.addColorStop(0, 'rgba(79, 195, 255, 0.42)');
    this.glow2.addColorStop(1, 'rgba(79, 195, 255, 0)');
    // The still background, drawn once per size and copied every frame (cheaper than a full-screen gradient).
    this.base = makeLayer(this.canvas, w, h);
    if (this.base) {
      const b = this.base.ctx;
      b.fillStyle = this.bgGrad;
      b.fillRect(0, 0, w, h);
      b.fillStyle = COLORS.floor;
      b.fillRect(0, floorY, w, h - floorY);
    }
    this.glowLayer = null;
    this.staticLayer = null;
    this.bakedEnergy = NaN;
    this.stripKey = '';
    this.needFull = true;
    this.dirty.reset(w, h);
    for (const f of [this.fig1, this.fig2, this.warm1, this.warm2]) f.spriteRef = scale;
    const ls = Math.round(scale * LABEL_SIZE), ts = Math.round(scale * 70);
    this.badgeKeys = ['', `duo-label|1|${ls}`, `duo-label|2|${ls}`, `duo-tag|1|${ts}`, `duo-tag|2|${ts}`];
  }

  /** Screen x of a player's home spot. */
  homeX(p: 1 | 2): number {
    const L = this.layout;
    return L.cx + (p === 1 ? -1 : 1) * (DUO_HOME / 2) * L.scale;
  }

  render(sk1: Skeleton, sk2: Skeleton, scene: DuoSceneInfo): void {
    const c = this.mainCtx;
    const L = this.layout;
    this.energy += (scene.energy - this.energy) * 0.03;
    const sp = this.quality.cached && this.quality.sprites && this.base ? sharedSpriteCache() : null;
    if (sp !== this.sprites) {
      this.sprites = sp;
      for (const f of [this.fig1, this.fig2, this.mini1, this.mini2, this.mini3, this.mini4]) f.sprites = sp;
      this.needFull = true;
      this.stripKey = '';
    }
    if (sp) sp.beginFrame(this.spriteBudget);
    this.goldLines = (this.gold?.level ?? 0) > 0.5;
    this.fig1.gear = this.gear1.use(this.gold, 0, this.fig1.build, scene.t);
    this.fig2.gear = this.gear2.use(this.gold, 1, this.fig2.build, scene.t);
    const cached = this.quality.cached && !!this.base && this.prepareCached(sk1, sk2, scene);
    if (!cached) {
      this.needFull = true; // back to cached drawing later: start from a clean copy
      this.background(scene);
    }
    // Floor markers at home (fixed: where each player stands).
    this.marker(1, sk1, scene);
    this.marker(2, sk2, scene);
    // Figures: back one first.
    const order = scene.z1 > scene.z2 ? ORDER_21 : ORDER_12;
    for (const p of order) {
      const sk = p === 1 ? sk1 : sk2;
      const z = p === 1 ? scene.z1 : scene.z2;
      const k = CAM / (CAM - z);
      const fig = p === 1 ? this.fig1 : this.fig2;
      const hx = this.homeX(p);
      const cue = this.cues[p - 1];
      fig.draw(c, sk, L.cx + (hx - L.cx) * k, L.floorY + z * L.scale * DEPTH_RISE, L.scale * k, scene.t);
      if (cue && cue.alpha > 0.01) {
        // Camera scoring: this player's wrong parts coloured over.
        drawPartCue(c, fig, cue, L.scale * k);
        c.globalAlpha = 1;
      }
      // While camera scoring is on: the side bands at wrists and ankles (sideMarks.ts).
      if (this.camera) drawSideMarks(c, fig, sk, L.scale * k);
    }
    if (scene.hook) drawHook(c, order[0] === 1 ? this.fig1 : this.fig2, order[0] === 1 ? sk1 : sk2, scene.hook);
    if (scene.prop === 'rope') {
      if (this.sprites) ropeS(this.sprites, c, this.fig1, this.fig2, L.scale);
      else drawRope(c, this.fig1, this.fig2, L.scale);
    }
    for (const p of order) this.tag(p);
    if (this.sprites) c.setTransform(1, 0, 0, 1, 0, 0);
    if (scene.strip && L.strip) {
      if (cached) this.pass = MOVING;
      this.strip(scene.strip, scene.t);
      this.pass = ALL;
    }
  }

  /**
   * Smooth tiers: bring the static layer up to date and copy back the parts
   * that move (last frame's and this frame's boxes). The caller then draws
   * the moving parts. False when a layer couldn't be made (Full instead).
   */
  private prepareCached(sk1: Skeleton, sk2: Skeleton, scene: DuoSceneInfo): boolean {
    const L = this.layout;
    const main = this.mainCtx;
    if (!this.glowLayer || !(Math.abs(this.energy - this.bakedEnergy) < 0.08)) {
      this.glowLayer ??= makeLayer(this.canvas, L.w, L.h);
      if (!this.glowLayer) return false;
      const g = this.glowLayer.ctx;
      g.globalAlpha = 1;
      g.drawImage(this.base!.canvas, 0, 0);
      // The beat pulse's average brightness (mean of the cubed cosine is 5/16).
      this.glows(g, this.energy, 5 / 16);
      g.globalAlpha = 1;
      this.bakedEnergy = this.energy;
      this.needFull = true;
    }
    this.staticLayer ??= makeLayer(this.canvas, L.w, L.h);
    if (!this.staticLayer) return false;
    const st = this.staticLayer;
    const D = this.dirty;
    const s = scene.strip && L.strip ? scene.strip : null;
    // (Gold borders are part of the strip's still parts: a gold section coming or going redraws them once.)
    const key = s ? duoStripKey(s) + (this.goldLines ? '\u0001gold' : '') : '';
    if (key !== this.stripKey || this.needFull) {
      if (this.needFull) st.ctx.drawImage(this.glowLayer.canvas, 0, 0);
      else if (L.strip) {
        const r = boxOf(L.strip);
        st.ctx.drawImage(this.glowLayer.canvas, r[0], r[1], r[2] - r[0], r[3] - r[1], r[0], r[1], r[2] - r[0], r[3] - r[1]);
      }
      this.stripDynN = 0;
      if (s && L.strip) {
        this.ctx = st.ctx;
        this.pass = STATIC;
        this.strip(s, scene.t);
        this.pass = ALL;
        this.ctx = main;
        const r = boxOf(L.strip);
        D.add(SLOT_STRIP, r[0], r[1], r[2], r[3]);
      }
      this.stripKey = key;
    }
    const b = this.box;
    for (const p of ORDER_12) {
      const sk = p === 1 ? sk1 : sk2;
      const z = p === 1 ? scene.z1 : scene.z2;
      const k = CAM / (CAM - z);
      const hx = this.homeX(p);
      (p === 1 ? this.fig1 : this.fig2).bounds(sk, L.cx + (hx - L.cx) * k, L.floorY + z * L.scale * DEPTH_RISE, L.scale * k, b);
      if (scene.prop === 'rope') {
        // The rope's slack hangs a little past the hands.
        b[0] -= 0.14 * L.scale;
        b[2] += 0.14 * L.scale;
        b[3] += 0.1 * L.scale;
      }
      D.add(p === 1 ? SLOT_FIG1 : SLOT_FIG2, b[0], b[1], b[2], b[3]);
      // (Wider with a gold section's halo round the ring.)
      const mx = L.scale * (this.gold && this.gold.level > 0.01 ? 0.42 : 0.36), my = L.scale * (this.gold && this.gold.level > 0.01 ? 0.09 : 0.06);
      D.add(p === 1 ? SLOT_MARK1 : SLOT_MARK2, hx - mx, L.floorY - my, hx + mx, L.floorY + L.scale * (LABEL_BOTTOM + 0.03));
    }
    if (s) for (let i = 0; i < this.stripDynN; i++) D.add(SLOT_STRIP_DYN + i, this.stripDyn[i * 4], this.stripDyn[i * 4 + 1], this.stripDyn[i * 4 + 2], this.stripDyn[i * 4 + 3]);
    main.globalAlpha = 1;
    if (this.needFull) {
      main.drawImage(st.canvas, 0, 0);
      this.restoredPx = L.w * L.h;
      this.needFull = false;
    } else {
      this.restoredPx = D.restore(main, st.canvas);
    }
    D.swap();
    return true;
  }

  /** In a STATIC pass: remember a moving part's box so every frame repaints it. */
  private dyn(x0: number, y0: number, x1: number, y1: number): void {
    if (this.pass !== STATIC || this.stripDynN >= this.stripDyn.length / 4) return;
    const o = this.stripDynN++ * 4;
    this.stripDyn[o] = x0 - 2;
    this.stripDyn[o + 1] = y0 - 2;
    this.stripDyn[o + 2] = x1 + 2;
    this.stripDyn[o + 3] = y1 + 2;
  }

  private background(scene: DuoSceneInfo): void {
    const c = this.ctx;
    const L = this.layout;
    c.globalAlpha = 1;
    if (this.base) c.drawImage(this.base.canvas, 0, 0);
    else {
      c.fillStyle = this.bgGrad!;
      c.fillRect(0, 0, L.w, L.h);
      c.fillStyle = COLORS.floor;
      c.fillRect(0, L.floorY, L.w, L.h - L.floorY);
    }
    const ph = scene.half ? scene.beat / 2 : scene.beat;
    const f = ph - Math.floor(ph);
    const pulse = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * f), 3);
    this.glows(c, this.energy, pulse);
    c.globalAlpha = 1;
  }

  /** Each player's back glow at energy `e` and beat pulse `pulse` (0..1). */
  private glows(c: CanvasRenderingContext2D, e: number, pulse: number): void {
    const L = this.layout;
    for (const p of ORDER_12) {
      const gx = this.homeX(p), gy = L.floorY - L.scale * 0.6;
      const gr = L.scale * (0.6 + 0.2 * e);
      c.save();
      c.translate(gx, gy);
      c.scale(gr, gr * 1.1);
      c.globalAlpha = 0.14 + 0.26 * e + 0.08 * e * pulse;
      c.fillStyle = p === 1 ? this.glow1! : this.glow2!;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
  }

  private marker(p: 1 | 2, _sk: Skeleton, scene: DuoSceneInfo): void {
    const c = this.ctx;
    const L = this.layout;
    const x = this.homeX(p);
    const col = PLAYER_COLORS[p];
    const ph = scene.half ? scene.beat / 2 : scene.beat;
    const f = ph - Math.floor(ph);
    // Camera scoring: inside the player's ring, a pool coloured by how close they are (cueDraw.ts); the ring keeps the player's colour.
    const cue = this.cues[p - 1];
    const ca = cue ? cue.alpha : 0;
    // A gold section: a gold halo round the ring (the ring and its pool keep their colours inside it).
    if (this.gold) drawGoldHalo(c, this.gold, x, L.floorY, L.scale, this.sprites, 0.27, 0.045);
    if (this.sprites) {
      const sp = this.sprites;
      const y = L.floorY + L.scale * 0.012;
      c.globalAlpha = 0.85;
      spriteRing(sp, c, col.main, x, y, L.scale * 0.27, L.scale * 0.045, Math.max(2, L.scale * 0.012));
      c.globalAlpha = (0.18 + 0.12 * (1 - f)) * (1 - ca);
      spriteEllipse(sp, c, col.main, 1, 0, 0, 1, 0, 0, x, y, L.scale * 0.27, L.scale * 0.045, 0);
      if (cue && ca > 0.01) {
        c.globalAlpha = ca * 0.45;
        spriteEllipse(sp, c, cueColor(cue.match), 1, 0, 0, 1, 0, 0, x, y, L.scale * 0.255, L.scale * 0.04, 0);
      }
      c.globalAlpha = 1;
      const s = L.scale * LABEL_SIZE;
      spriteBadge(sp, c, this.badgeKeys[p], this, p, -s * 3.4, -s, s * 3.4, s, x, L.floorY + L.scale * LABEL_Y);
      c.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    c.save();
    c.globalAlpha = 0.85;
    c.strokeStyle = col.main;
    c.lineWidth = Math.max(2, L.scale * 0.012);
    c.beginPath();
    c.ellipse(x, L.floorY + L.scale * 0.012, L.scale * 0.27, L.scale * 0.045, 0, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = (0.18 + 0.12 * (1 - f)) * (1 - ca);
    c.fillStyle = col.main;
    c.fill();
    if (cue && ca > 0.01) {
      c.globalAlpha = ca * 0.45;
      c.fillStyle = cueColor(cue.match);
      c.beginPath();
      c.ellipse(x, L.floorY + L.scale * 0.012, L.scale * 0.255, L.scale * 0.04, 0, 0, Math.PI * 2);
      c.fill();
    }
    // Label on the floor in front of the ring.
    c.globalAlpha = 1;
    c.font = `900 ${Math.round(L.scale * LABEL_SIZE)}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = col.main;
    c.fillText(p === 1 ? 'PLAYER 1' : 'PLAYER 2', x, L.floorY + L.scale * LABEL_Y);
    c.restore();
  }

  /** "P1" / "P2" pill over the figure's head. */
  private tag(p: 1 | 2): void {
    const c = this.ctx;
    const L = this.layout;
    const fig = p === 1 ? this.fig1 : this.fig2;
    const s = L.scale * 0.07;
    const w = s * 1.9, hgt = s * 1.15;
    const x = fig.headX, y = Math.max(hgt, fig.headY - s * 0.9);
    if (this.sprites) {
      spriteBadge(this.sprites, c, this.badgeKeys[p + 2], this, p + 2, -w / 2 - s * 0.2, -hgt / 2 - s * 0.2, w / 2 + s * 0.2, hgt / 2 + s * 0.5, x, y, false);
      return;
    }
    this.tagAt(p, x, y);
  }

  /** The P1 / P2 pill centred at (x, y). */
  private tagAt(p: 1 | 2, x: number, y: number): void {
    const c = this.ctx;
    const col = PLAYER_COLORS[p];
    const s = this.layout.scale * 0.07;
    const w = s * 1.9, hgt = s * 1.15;
    c.save();
    c.fillStyle = col.main;
    c.strokeStyle = COLORS.outline;
    c.lineWidth = Math.max(2, s * 0.12);
    this.round(x - w / 2, y - hgt / 2, w, hgt, hgt / 2);
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(x - s * 0.25, y + hgt / 2 - 1);
    c.lineTo(x + s * 0.25, y + hgt / 2 - 1);
    c.lineTo(x, y + hgt / 2 + s * 0.35);
    c.closePath();
    c.fill();
    c.font = `900 ${Math.round(s * 0.8)}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#16111f';
    c.fillText(p === 1 ? 'P1' : 'P2', x, y + s * 0.04);
    c.restore();
  }

  /** Badges for sprite tiers (PieceArtist): 1 / 2 = "PLAYER n" floor label, 3 / 4 = the P1 / P2 tag; drawn around (0, 0). */
  drawPiece(ctx: CanvasRenderingContext2D, id: number): void {
    const prev = this.ctx;
    this.ctx = ctx;
    if (id <= 2) {
      ctx.font = `900 ${Math.round(this.layout.scale * LABEL_SIZE)}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = PLAYER_COLORS[id as 1 | 2].main;
      ctx.fillText(id === 1 ? 'PLAYER 1' : 'PLAYER 2', 0, 0);
    } else this.tagAt((id - 2) as 1 | 2, 0, 0);
    this.ctx = prev;
  }

  /** Progress bar + countdown dots in sprite tiers (`still`: the track + unlit dots, for the static layer). */
  private progressS(x: number, y: number, w: number, h: number, s: DuoStripInfo, soon: boolean, dotY: number, still: boolean, dh: number): void {
    const c = this.ctx;
    const sp = this.sprites!;
    const r = h / 2, dr = dh / 2;
    const dots = soon && Number.isFinite(s.beatsToChange);
    if (still) {
      spritePanel(sp, c, x, y, w, h, r, 'rgba(255,255,255,0.14)', null, 0);
      if (dots) for (let i = 0; i < 4; i++) spriteEllipse(sp, c, 'rgba(255,255,255,0.18)', 1, 0, 0, 1, 0, 0, x + w - dr - i * dr * 3, dotY, dr, dr, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    const p = Math.max(0, Math.min(1, s.progress));
    if (p > 0) {
      const fw = Math.max(h, w * p);
      const col = soon ? COLORS.band : COLORS.left;
      spriteEllipse(sp, c, col, 1, 0, 0, 1, 0, 0, x + r, y + r, r, r, 0);
      spriteEllipse(sp, c, col, 1, 0, 0, 1, 0, 0, x + fw - r, y + r, r, r, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (fw > h) {
        c.fillStyle = col;
        c.fillRect(x + r, y, fw - h, h);
      }
    }
    if (dots) {
      const left = Math.ceil(s.beatsToChange - 1e-6);
      for (let i = 0; i < 4 && i < left; i++) spriteEllipse(sp, c, COLORS.band, 1, 0, 0, 1, 0, 0, x + w - dr - i * dr * 3, dotY, dr, dr, 0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Mini-figure scales drawn recently (prewarming draws upcoming poses at them). */
  private readonly miniScales = new Float64Array(3);

  private noteMini(scale: number): void {
    const m = this.miniScales;
    for (let i = 0; i < m.length; i++) if (Math.abs(m[i] - scale) < 0.5) return;
    m[2] = m[1];
    m[1] = m[0];
    m[0] = scale;
  }

  /**
   * Prewarm (sprite tiers): make the sprites both coaches need for these
   * poses (depths z1 / z2, hooked arms), and their strip thumbnails, within
   * the frame's remaining budget. Draws nothing.
   */
  warm(sk1: Skeleton, sk2: Skeleton, z1: number, z2: number, hook: 0 | 1 | -1, t: number): void {
    const sp = this.sprites;
    if (!sp || sp.budget <= 0) return;
    const L = this.layout;
    const c = this.nullCtx;
    this.warm1.sprites = this.warm2.sprites = this.warmMini1.sprites = this.warmMini2.sprites = sp;
    for (const p of ORDER_12) {
      const z = p === 1 ? z1 : z2;
      const k = CAM / (CAM - z);
      const hx = this.homeX(p);
      (p === 1 ? this.warm1 : this.warm2).draw(c, p === 1 ? sk1 : sk2, L.cx + (hx - L.cx) * k, L.floorY + z * L.scale * DEPTH_RISE, L.scale * k, t);
    }
    if (hook) drawHook(c, z1 > z2 ? this.warm2 : this.warm1, z1 > z2 ? sk2 : sk1, hook);
    for (const m of this.miniScales) {
      if (!(m > 0) || sp.budget <= 0) continue;
      this.warmMini1.draw(c, sk1, 0, 0, m, t, true);
      this.warmMini2.draw(c, sk2, 0, 0, m, t, true);
    }
  }

  private round(x: number, y: number, w: number, h: number, r: number): void {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  private panel(x: number, y: number, w: number, h: number, line0: string): void {
    if (this.pass === MOVING) return;
    const c = this.ctx;
    const line = this.goldLines ? GOLD_LINE : line0;
    if (this.sprites) {
      spritePanel(this.sprites, c, x, y, w, h, this.layout.h * 0.02, COLORS.panel, line, Math.max(2, this.layout.h * 0.003));
      c.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }
    this.round(x, y, w, h, this.layout.h * 0.02);
    c.fillStyle = COLORS.panel;
    c.fill();
    c.strokeStyle = line;
    c.lineWidth = Math.max(2, this.layout.h * 0.003);
    c.stroke();
  }

  private fit(text: string, maxW: number, size: number, weight: number): { size: number; text: string } {
    const key = `${text}|${Math.round(maxW)}|${Math.round(size)}|${weight}|${this.layout.h}`;
    const hit = this.fontCache.get(key);
    if (hit !== undefined) return hit;
    const fit = fitText(this.ctx, text, maxW, size, weight, textFloor(size, this.layout.h, 0.5), FONT);
    if (this.fontCache.size > 400) this.fontCache.clear();
    this.fontCache.set(key, fit);
    return fit;
  }

  private text(text: string, x: number, y: number, size: number, weight: number, color: string, maxW: number): void {
    if (this.pass === MOVING) return;
    const c = this.ctx;
    const fit = this.fit(text, maxW, size, weight);
    if (!fit.text) return;
    c.font = `${weight} ${fit.size}px ${FONT}`;
    c.fillStyle = color;
    c.fillText(fit.text, x, y);
  }

  /** A label (fitLabel: smaller as far as MIN_TEXT, then without its last parts; never cut). */
  private label(parts: readonly string[], sep: string, x: number, y: number, size: number, weight: number, color: string, maxW: number): void {
    if (this.pass === MOVING) return;
    const f = this.names.label(this.ctx, parts, sep, maxW, size, this.layout.h, weight);
    if (f.text) this.text(f.text, x, y, f.size, weight, color, maxW);
  }

  /** A name laid out in its box (fitName): `maxW` wide, its lines' ink within [top, bottom], centred on `centre` (the ink centre of its design line, so a name that fits at `size` stays where it was). */
  private name(text: string, x: number, maxW: number, size: number, top: number, bottom: number, centre: number, k: number, weight: number, color: string): void {
    if (this.pass === MOVING) return;
    const f = this.names.fit(this.ctx, text, maxW, size, bottom - top, this.layout.h, k, weight);
    let y = nameBaseline(f, centre, top, bottom);
    for (const line of f.lines) {
      this.text(line, x, y, f.size, weight, color, maxW);
      y += f.step;
    }
  }

  /** A coloured "P1" / "P2" chip (its box: CHIP_UP / CHIP_DOWN × size above / below `y`); returns its width. */
  private chip(p: 1 | 2, x: number, y: number, size: number): number {
    const c = this.ctx;
    const w = size * 1.7, h = size * CHIP_H;
    if (this.pass === MOVING) return w;
    c.fillStyle = PLAYER_COLORS[p].main;
    this.round(x, y - size * CHIP_UP, w, h, h / 2);
    c.fill();
    c.font = `900 ${Math.round(size * 0.72)}px ${FONT}`;
    c.fillStyle = '#16111f';
    c.textAlign = 'center';
    c.fillText(p === 1 ? 'P1' : 'P2', x + w / 2, y - h * 0.08);
    c.textAlign = 'left';
    return w;
  }

  private strip(s: DuoStripInfo, t: number): void {
    const c = this.ctx;
    const S = this.layout.strip!;
    const H = this.layout.h;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    const pad = H * 0.02;
    const gap = H * CARD_GAP;
    const soon = s.beatsToChange <= 4;
    const dots = soon && Number.isFinite(s.beatsToChange);
    const vertical = S.vertical;
    // Camera scoring's far view: the NOW text half as large again, NEXT under it, no THEN.
    const far = vertical && !!S.far;
    const k = far ? 1.5 : 1;
    // Across the bottom: NOW as wide as designed, or as a P1 / P2 row needs (the smallest chip, a name's column).
    const col = nameColumn(H), cardPad = H * 0.016;
    const nowW = vertical ? S.w : Math.min(S.w, Math.max(S.w * 0.4, col + pad * 2 + minChip(H) * 1.7 + H * 0.012));
    const barH = H * 0.02 * k, below = H * 0.002 * k;
    // What the NOW card holds, top down (y from the panel top): the label row, then one name and the P1 / P2
    // chips with "both" (same move), or a chip + name row per player; the bar at the bottom.
    const labelY = pad + H * 0.02 * k, labelSize = H * (far ? 0.026 : 0.022);
    const dotY = pad + H * 0.013 * k;
    const nameY = pad + H * (0.02 + 0.058 * k), nameSize = H * 0.046 * k;
    const chipY = pad + H * (0.02 + 0.098 * k), chipSize = H * 0.024 * k, bothSize = H * 0.022 * k;
    const rowY = pad + H * (0.02 + 0.05 * k), rowLH = H * 0.05 * k, rowSize = H * 0.036 * k;
    // (The rows' chips smaller, as far as minChip, where the name's column would be narrower than a name needs.)
    const rowChip = Math.min(H * 0.026 * k, Math.max(minChip(H), (nowW - pad * 2 - H * 0.012 - col) / 1.7));
    // Its content's bottom, the taller of the two kinds (the card doesn't change height with the kind of move).
    const sharedBottom = Math.max(nameY + nameSize * TEXT_DESCENT, chipY + chipSize * CHIP_DOWN, chipY + bothSize * TEXT_DESCENT);
    const splitBottom = rowY + rowLH + Math.max(rowSize * TEXT_DESCENT, rowChip * CHIP_DOWN);
    // Above the bar: room enough not to touch, and in the far view a bar's height of air (it reads from across the room).
    const content = Math.max(sharedBottom, splitBottom) + (far ? barH : gap) + barH + below + pad;
    // As tall as designed, or as the content needs (the strip's own height across the bottom).
    const nowH = far ? Math.max(S.h * 0.45, H * 0.25, content) : vertical ? Math.max(S.h * 0.3, H * 0.2, content) : S.h;
    const cardGap = H * 0.018;
    // NOW
    this.panel(S.x, S.y, nowW, nowH, s.sig ? COLORS.band : COLORS.panelLine);
    // The label keeps clear of the countdown dots at the row's right end (as wide as this bar's dots are).
    // (The dots smaller where the row would otherwise not hold "NOW" at MIN_TEXT: rowDots.)
    const dh = rowDots(c, barH, nowW - pad * 2, H, gap, FONT);
    this.label(['NOW', ...s.label.split(' · ')], ' · ', S.x + pad, S.y + labelY, labelSize, 800, s.sig ? COLORS.band : COLORS.muted, nowW - pad * 2 - (dots ? dotsWidth(dh) + gap : 0));
    const n = s.now;
    const right = S.x + nowW - pad;
    const barY = S.y + nowH - pad - below - barH;
    // The names' room: under the label row (and the countdown dots, shown or not), over the chips or the bar.
    const room0 = S.y + Math.max(labelY + labelSize * TEXT_DESCENT, dotY + barH / 2) + gap;
    if (n.shared) {
      this.name(n.name1, S.x + pad, nowW - pad * 2, nameSize, room0, S.y + chipY - Math.max(chipSize * CHIP_UP, bothSize * TEXT_ASCENT) - gap, inkCentre(S.y + nameY, nameSize), 1.08, 900, COLORS.ink);
      const cy = S.y + chipY;
      let x = S.x + pad;
      x += this.chip(1, x, cy, chipSize) + H * 0.006 * k;
      x += this.chip(2, x, cy, chipSize) + H * 0.0092 * k;
      this.label(['both'], '', x, cy, bothSize, 700, COLORS.muted, right - x);
    } else {
      // Each player's row has the room from the one above to halfway to the next (the bar under P2's).
      const y1 = S.y + rowY, y2 = y1 + rowLH;
      const mid = (y1 + rowSize * TEXT_DESCENT + y2 - rowSize * TEXT_ASCENT) / 2;
      for (const p of [1, 2] as const) {
        const y = p === 1 ? y1 : y2;
        const cw = this.chip(p, S.x + pad, y, rowChip);
        this.name(p === 1 ? n.name1 : n.name2, S.x + pad + cw + H * 0.012, nowW - pad * 2 - cw - H * 0.012, rowSize, p === 1 ? room0 : mid + gap / 2, p === 1 ? mid - gap / 2 : barY - gap, inkCentre(y, rowSize), 1.08, 900, p === 1 ? PLAYER_COLORS[1].light : PLAYER_COLORS[2].light);
      }
    }
    this.progress(S.x + pad, barY, nowW - pad * 2, barH, s, soon, S.y + dotY, dh);
    // NEXT / THEN
    if (far) {
      this.card(s.next, 'NEXT', S.x, S.y + nowH + cardGap, S.w, S.h - nowH - cardGap, soon, t, true, 1.3);
    } else if (vertical) {
      const nextY = S.y + nowH + cardGap;
      const nextH = S.h * 0.44;
      this.card(s.next, 'NEXT', S.x, nextY, S.w, nextH, soon, t, true);
      const afterY = nextY + nextH + cardGap;
      const afterH = S.y + S.h - afterY;
      if (s.after && afterH > H * 0.05) this.card(s.after, 'THEN', S.x, afterY, S.w, afterH, false, t, false);
    } else {
      // NEXT and THEN share the rest while each holds a P1 / P2 row (the smallest chip, a name's column), else NEXT alone.
      const two = (S.w - nowW - cardGap * 2) / 2 >= col + cardPad * 2.5 + minChip(H) * 1.7;
      const cw = two ? (S.w - nowW - cardGap * 2) / 2 : S.w - nowW - cardGap;
      this.card(s.next, 'NEXT', S.x + nowW + cardGap, S.y, cw, S.h, soon, t, true);
      if (two && s.after) this.card(s.after, 'THEN', S.x + nowW + cardGap * 2 + cw, S.y, cw, S.h, false, t, false);
    }
  }

  /** `dh`: the countdown dots' size (a bar's height; the bar's own unless the label row is short of room). */
  private progress(x: number, y: number, w: number, h: number, s: DuoStripInfo, soon: boolean, dotY: number, dh = h): void {
    const c = this.ctx;
    const r = h / 2;
    if (this.pass === STATIC) {
      this.dyn(x, y, x + w, y + h);
      this.dyn(x + w - dh * 5.5, dotY - dh * 0.5, x + w, dotY + dh * 0.5);
      if (this.sprites) this.progressS(x, y, w, h, s, soon, dotY, true, dh);
      return;
    }
    if (this.sprites) {
      this.progressS(x, y, w, h, s, soon, dotY, false, dh);
      return;
    }
    c.fillStyle = 'rgba(255,255,255,0.14)';
    this.round(x, y, w, h, r);
    c.fill();
    const p = Math.max(0, Math.min(1, s.progress));
    if (p > 0) {
      c.fillStyle = soon ? COLORS.band : COLORS.left;
      this.round(x, y, Math.max(h, w * p), h, r);
      c.fill();
    }
    if (soon && Number.isFinite(s.beatsToChange)) {
      const left = Math.ceil(s.beatsToChange - 1e-6);
      const dr = dh * 0.5;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(x + w - dr - i * dr * 3, dotY, dr, 0, Math.PI * 2);
        c.fillStyle = i < left ? COLORS.band : 'rgba(255,255,255,0.18)';
        c.fill();
      }
    }
  }

  /** `k`: text size factor (the far view's NEXT card reads from across the room). */
  private card(card: DuoCard | null, label: string, x: number, y: number, w: number, h: number, hot: boolean, t: number, figures: boolean, k = 1): void {
    const H = this.layout.h;
    const pad = H * 0.016;
    const gap = H * CARD_GAP;
    this.panel(x, y, w, h, hot ? COLORS.band : COLORS.panelLine);
    const c = this.ctx;
    if (!card) {
      this.label([label], '', x + pad, y + pad + H * 0.02, H * 0.022, 800, COLORS.muted, w - pad * 2);
      return;
    }
    const alpha = figures ? 1 : 0.85;
    if (card.shared) {
      // The figures on the left and the text beside them, or above it where the text would be narrower than a
      // name's column (cardBox).
      const size = Math.min(H * 0.034 * k, h * 0.2);
      const labelSize = H * 0.02 * k;
      const m = H * CARD_INSET;
      const lead = (z: number) => lineStep(z, H, 1.15) - TEXT_ASCENT * z; // label baseline to the name's ink top
      const fig0 = figures && (card.sk1 || card.sk2) ? Math.min(w * (card.pair ? 0.5 : 0.36), h * (card.pair ? 1.2 : 0.75)) : 0;
      const box = cardBox(x, y, w, h, fig0, pad * 2, pad * 2, H, TEXT_ASCENT * labelSize + lead(size) + 2 * m);
      const figW = box.figW, tx = box.tx, tw = box.tw;
      const fy = y, figH = box.figH;
      // The label and the name's lines as one block, centred in its part of the card (kept `m` inside its edges):
      // the name gets that height less the label's and the space between them (fitName).
      y = box.ty;
      h = box.th;
      const f = this.names.fit(c, card.name1, tw, size, h - 2 * m - TEXT_ASCENT * labelSize - lead(size), H, 1.15, 850);
      // (The label to the first line spaced by the size asked for when the name is at that size, as the card always
      // has been; the lines by the size drawn.)
      const z = f.size === Math.round(size) ? size : f.size;
      let ty = y + h / 2 - z * 0.4 - (f.lines.length - 1) * f.step / 2;
      // (Where the block reaches past the margin, it moves in: its ink is TEXT_ASCENT × the label size above the label's baseline.)
      const inkH = TEXT_ASCENT * labelSize + lead(z) + f.ink;
      ty = Math.max(y + m, Math.min(y + h - m - inkH, ty - TEXT_ASCENT * labelSize)) + TEXT_ASCENT * labelSize;
      this.label([label], '', tx, ty, labelSize, 800, hot ? COLORS.band : COLORS.muted, tw);
      ty += lineStep(z, H, 1.15);
      for (const line of f.lines) {
        this.text(line, tx, ty, f.size, 850, COLORS.ink, tw);
        ty += f.step;
      }
      if (figW > 0) this.thumbs(card, box.above ? x : x + pad * 0.5, fy, figW, figH, t, alpha);
    } else {
      // Two rows: P1 then P2, each in its half of the card; the text rows below the label, clear of each other
      // and of the bottom (smaller in a card too short for them at their size).
      const rowH = h / 2;
      const labelY = y + pad + H * 0.018 * k, labelSize = H * 0.02 * k;
      this.label([label], '', x + pad, labelY, labelSize, 800, hot ? COLORS.band : COLORS.muted, w - pad * 2);
      const top = labelY + labelSize * TEXT_DESCENT + gap, bottom = y + h - pad;
      // A row's ink: the name's (taller than its chip, CHIP_UP / CHIP_DOWN × 0.8 of the size).
      const rowInk = TEXT_ASCENT + TEXT_DESCENT;
      const size = Math.min(H * 0.03 * k, rowH * 0.3, (bottom - top - gap) / (2 * rowInk));
      const by1 = Math.max(y + rowH / 2 + size * 0.75, top + size * TEXT_ASCENT);
      const by2 = Math.min(Math.max(y + rowH * 1.5 + size * 0.45, by1 + size * rowInk + gap), bottom - size * TEXT_DESCENT);
      // Each player's name has the room from the label (P1) or halfway between the rows (P2) on.
      const mid = (by1 + size * TEXT_DESCENT + by2 - size * TEXT_ASCENT) / 2;
      // Each row: figure, chip, name; no figure where the name would then be narrower than a name's column (nameColumn),
      // and the chip smaller (as far as minChip) where it still would.
      const col = nameColumn(H);
      const fig0 = figures && (card.sk1 || card.sk2) ? Math.min(w * 0.26, rowH * 0.8) : 0;
      const rowFig = w - pad * 2.5 - fig0 - pad * 0.3 - size * 0.8 * 1.7 >= col ? fig0 : 0;
      const chipS = Math.min(size * 0.8, Math.max(minChip(H), (w - pad * 2.5 - (rowFig ? rowFig + pad * 0.3 : 0) - col) / 1.7));
      for (const p of [1, 2] as const) {
        const ry = y + (p - 1) * rowH;
        const sk = p === 1 ? card.sk1 : card.sk2;
        const figW = sk ? rowFig : 0;
        const tx = x + pad + figW + (figW ? pad * 0.3 : 0);
        const by = p === 1 ? by1 : by2;
        const cw = this.chip(p, tx, by, chipS);
        this.name(p === 1 ? card.name1 : card.name2, tx + cw + pad * 0.5, x + w - pad - tx - cw - pad * 0.5, size, p === 1 ? top : mid + gap / 2, p === 1 ? mid - gap / 2 : bottom, inkCentre(by, size), 1.08, 850, PLAYER_COLORS[p].light);
        if (figW > 0 && sk && this.pass === STATIC) this.dyn(x + 2, ry + 2, x + 2 + figW + pad, ry + rowH - 2);
        else if (figW > 0 && sk) {
          const top = ry + pad * (p === 1 ? 1.8 : 0.4);
          const bottom = ry + rowH - pad * 0.4;
          const sc = (bottom - top) / 1.2;
          c.save();
          if (this.sprites) c.setTransform(1, 0, 0, 1, 0, 0);
          c.beginPath();
          c.rect(x + 2, ry + 2, figW + pad, rowH - 4);
          c.clip();
          (p === 1 ? this.mini1 : this.mini2).draw(c, sk, x + pad * 0.5 + figW / 2 - sk.p[J.PELVIS * 3] * sc, bottom - sc * 0.02, sc, t, true, alpha);
          this.noteMini(sc);
          c.restore();
        }
      }
    }
  }

  private thumbs(card: DuoCard, x: number, y: number, figW: number, h: number, t: number, alpha: number): void {
    if (this.pass === STATIC) {
      this.dyn(x + 2, y + 2, x + 2 + figW, y + h - 2);
      return;
    }
    const c = this.ctx;
    const H = this.layout.h;
    const pad = H * 0.012;
    const top = y + pad;
    const bottom = y + h - pad;
    c.save();
    if (this.sprites) c.setTransform(1, 0, 0, 1, 0, 0);
    c.beginPath();
    c.rect(x + 2, y + 2, figW, h - 4);
    c.clip();
    if (card.pair && card.sk1 && card.sk2) {
      const sc = Math.min((bottom - top) / 1.2, figW / (DUO_HOME + 0.75));
      const mid = x + figW / 2;
      this.mini3.draw(c, card.sk1, mid - (DUO_HOME / 2) * sc, bottom - sc * 0.02, sc, t, true, alpha);
      this.noteMini(sc);
      this.mini4.draw(c, card.sk2, mid + (DUO_HOME / 2) * sc, bottom - sc * 0.02, sc, t, true, alpha);
    } else {
      const sk = card.sk1 ?? card.sk2!;
      const sc = (bottom - top) / 1.2;
      this.mini3.draw(c, sk, x + figW / 2 - sk.p[J.PELVIS * 3] * sc, bottom - sc * 0.02, sc, t, true, alpha);
      this.noteMini(sc);
    }
    c.restore();
  }
}

const ORDER_12: readonly (1 | 2)[] = [1, 2];

/** The rope from sprites: its curve flattened into short round-capped segments (dark pass, then the light one). */
function ropeS(sp: SpriteCache, c: CanvasRenderingContext2D, f1: DuoFigure, f2: DuoFigure, scale: number): void {
  const x1 = f1.hands[2], y1 = f1.hands[3];
  const x2 = f2.hands[0], y2 = f2.hands[1];
  const dx = x2 - x1, dy = y2 - y1;
  const ext = 0.12 * scale;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const P = ROPE_PTS;
  let n = 0;
  const quad = (ax: number, ay: number, cx: number, cy: number, bx: number, by: number, first: boolean) => {
    for (let i = first ? 0 : 1; i <= 4; i++) {
      const t = i / 4, u = 1 - t;
      P[n++] = u * u * ax + 2 * u * t * cx + t * t * bx;
      P[n++] = u * u * ay + 2 * u * t * cy + t * t * by;
    }
  };
  quad(x1 - ux * ext, y1 - uy * ext + ext * 0.5, x1 - ux * ext * 0.5, y1, x1, y1, true);
  quad(x2, y2, x2 + ux * ext * 0.5, y2, x2 + ux * ext, y2 + uy * ext + ext * 0.5, false);
  // P now holds the left hook (5 points) then the right hook (4 more after x2, y2 is implied by the line).
  const pts = n / 2;
  for (let pass = 0; pass < 2; pass++) {
    const col = pass === 0 ? '#120e1f' : '#e8c27a';
    const w = pass === 0 ? Math.max(3, scale * 0.03) : Math.max(2, scale * 0.018);
    for (let i = 0; i < 4; i++) spriteLine(sp, c, col, P[i * 2], P[i * 2 + 1], P[i * 2 + 2], P[i * 2 + 3], w, scale);
    spriteLine(sp, c, col, x1, y1, x2, y2, w, scale);
    for (let i = 5; i < pts - 1; i++) spriteLine(sp, c, col, P[i * 2], P[i * 2 + 1], P[i * 2 + 2], P[i * 2 + 3], w, scale);
    spriteLine(sp, c, col, x2, y2, P[10], P[11], w, scale);
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
}
const ROPE_PTS = new Float64Array(32);
const ORDER_21: readonly (1 | 2)[] = [2, 1];

/** What the strip's still parts show: when it changes, the static layer's strip is redrawn. */
function duoStripKey(s: DuoStripInfo): string {
  const soon = s.beatsToChange <= 4;
  const card = (c: DuoCard | null) => (c ? `${c.shared ? 1 : 0}${c.pair ? 1 : 0}${c.sk1 ? 1 : 0}${c.sk2 ? 1 : 0}|${c.name1}|${c.name2}` : '-');
  return `${s.label}\u0001${s.sig ? 1 : 0}${soon ? 1 : 0}${soon && Number.isFinite(s.beatsToChange) ? 1 : 0}\u0001${card(s.now)}\u0001${card(s.next)}\u0001${card(s.after)}`;
}

/** A strip rectangle with room for the panel outlines. */
function boxOf(S: { x: number; y: number; w: number; h: number }): [number, number, number, number] {
  return [Math.floor(S.x - 6), Math.floor(S.y - 6), Math.ceil(S.x + S.w + 6), Math.ceil(S.y + S.h + 6)];
}

/** A rope from P1's back (left) hand through both grips to P2's back (right) hand, with a little slack beyond. */
export function drawRope(c: CanvasRenderingContext2D, f1: DuoFigure, f2: DuoFigure, scale: number): void {
  const x1 = f1.hands[2], y1 = f1.hands[3];
  const x2 = f2.hands[0], y2 = f2.hands[1];
  const dx = x2 - x1, dy = y2 - y1;
  const ext = 0.12 * scale;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  c.save();
  c.lineCap = 'round';
  c.strokeStyle = '#120e1f';
  c.lineWidth = Math.max(3, scale * 0.03);
  c.beginPath();
  c.moveTo(x1 - ux * ext, y1 - uy * ext + ext * 0.5);
  c.quadraticCurveTo(x1 - ux * ext * 0.5, y1, x1, y1);
  c.lineTo(x2, y2);
  c.quadraticCurveTo(x2 + ux * ext * 0.5, y2, x2 + ux * ext, y2 + uy * ext + ext * 0.5);
  c.stroke();
  c.strokeStyle = '#e8c27a';
  c.lineWidth = Math.max(2, scale * 0.018);
  c.stroke();
  c.restore();
}
