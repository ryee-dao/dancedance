/**
 * Gold outfits on the dancer (goldOutfit.ts says what is worn; goldPieces.ts
 * draws each piece): the figure's painter (renderer.ts FigurePainter, and
 * humanPainter.ts for the human looks) calls this between its body parts,
 * so a piece is layered like the part it sits on.
 *
 * Hooks (the painters' part ids): after each leg (shoes), after the torso or
 * the human looks' shirt (necklaces, jackets, belts), after the head (hats,
 * glasses, earrings), after each arm (wrist pieces, sleeves), and BACK
 * before any part (a cape or tailcoat tails behind the body). An arm drawn
 * in front of the chest is drawn after the torso hook, so it covers the
 * necklace; a far arm is drawn before it, so the jacket covers its sleeve.
 *
 * One design for every look: each piece is shapes anchored to the solved
 * skeleton in figure units: the head in the look's own head frame (the
 * painters' head model: centre, roll, radii, the face's turn), the torso on
 * a front surface hung off the chest and pelvis frames (it narrows as the
 * body twists, shows its back when the dancer turns away), the forearms and
 * shins along their bones, the feet in the shoe frame the painters use. A
 * small table per look and build (FITS) sizes them: the torso and limb
 * widths, where hats sit over the hair, the outline (the classic look's dark
 * line, the sticker's light cut-out line) and how much bigger jewellery is
 * drawn on the chunky classic figure.
 *
 * Paths, drawn per frame in every tier (a piece is a few fills and strokes):
 * nothing is drawn or allocated without an outfit, and the sprite tiers'
 * caches are not touched. A piece pops in (a quick overshoot) as its gold
 * section starts and shrinks / fades out with the section's gold level.
 */

import { FOOT_LEN, shoeAxis } from './foot';
import { faceDown, faceSide, type HumanLook } from './humanPainter';
import { BODY, J, type Skeleton } from './skeleton';
import { VIEW, depthScale, screenUp, type CoachBuild, type CoachStyle } from './styles';
import { GEAR, gearIsHat, outfitSeed, pickOutfit, type GearGenre, type GearId } from './goldOutfit';
import { GOLD, GOLD_DARK, PIECES, type GoldPiece } from './goldPieces';

/** Painter part ids (both painters' draw order) the gear is drawn after, and BACK before every part. */
export const GH = { LEG_L: 0, LEG_R: 1, TORSO: 2, HEAD: 3, ARM_L: 4, ARM_R: 5, SHIRT: 6, BACK: 7 } as const;

/** What a figure painter needs from the gear it draws. */
export interface FigureGear {
  /** A hat / wrap is on: the look leaves out the headwear it replaces (sticker puff, beanie). */
  readonly hatOn: boolean;
  /** Extra room round the figure's box (figure units) for brims, capes and tails. */
  readonly margin: number;
  /** The figure about to be drawn (after its joints are projected into px / ps). */
  begin(sk: Skeleton, px: Float64Array, ps: Float64Array, cx: number, floorY: number, scale: number, style: CoachStyle, build: CoachBuild, look: HumanLook | null, sprites?: boolean): void;
  /** Draw what goes at this point of the painter's part order. */
  at(ctx: CanvasRenderingContext2D, hook: number): void;
}


/** Per look and build: sizes the pieces hang on (figure units) and the line work. */
export interface GearFit {
  /** Outline (units, each side of a shape) and its colour. */
  ol: number;
  olCol: string;
  /** Jewellery scale (the chunky classic figure gets bigger, simpler pieces). */
  jw: number;
  /** Torso half-widths at the shoulder line, chest, waist and hips; front depth; neck half-width. */
  sw: number;
  cw: number;
  ww: number;
  hw: number;
  d: number;
  neck: number;
  /** Limb radii: upper arm, forearm at the wrist, shin at the ankle. */
  upper: number;
  wrist: number;
  ankle: number;
  /** Head: where a hat's band sits and the top of the hair (× the head's y radius, up negative). */
  hatBand: number;
  hairTop: number;
  /** The shoe in its frame (× px per unit): heel back, toe past the foot, sole below the ankle, top above it. */
  heel: number;
  toe: number;
  sole: number;
  top: number;
  /** Classic shoes are a fixed-length bar; the human looks' foreshorten with the foot. */
  fixedShoe: boolean;
}

const CLASSIC_FIT: Record<CoachBuild, GearFit> = {
  female: { ol: 0.014, olCol: '#120e1f', jw: 1.5, sw: 0.135, cw: 0.112, ww: 0.098, hw: 0.084, d: 0.055, neck: 0.03, upper: 0.032, wrist: 0.029, ankle: 0.035, hatBand: -0.42, hairTop: -1.02, heel: 0.042, toe: 0.072, sole: 0.058, top: 0.012, fixedShoe: true },
  male: { ol: 0.014, olCol: '#120e1f', jw: 1.5, sw: 0.165, cw: 0.142, ww: 0.122, hw: 0.086, d: 0.06, neck: 0.03, upper: 0.037, wrist: 0.033, ankle: 0.037, hatBand: -0.42, hairTop: -1.4, heel: 0.042, toe: 0.072, sole: 0.058, top: 0.012, fixedShoe: true },
};

/** The fit of a human look (its own measurements). */
function humanFit(L: HumanLook, sticker: boolean, hatOn: boolean): GearFit {
  // Hair top: ponytail fringe / crop / beanie dome; the sticker's puff stands far above the head (gone under a hat).
  const hairTop = hatOn || L.hairStyle === 'crop' ? -1.22 : L.hairStyle === 'ponytail' ? -1.14 : L.hairStyle === 'beanie' ? -1.46 : -1.95;
  return {
    ol: L.ol,
    olCol: L.outline,
    jw: sticker ? 1.15 : 1,
    sw: L.shoulderW,
    cw: L.chestW,
    ww: L.waistW,
    hw: L.hipW,
    d: L.depth,
    neck: L.neckW,
    upper: L.arm[0],
    wrist: L.arm[3] * 0.6 + L.arm[2] * 0.4,
    ankle: L.leg[3],
    hatBand: -0.5,
    hairTop,
    heel: 0.032,
    toe: 0.03,
    sole: 0.036,
    top: 0.022,
    fixedShoe: false,
  };
}

/** The torso's half-width at chest-frame height y (0 = shoulder line, down negative). */
function halfWidth(f: GearFit, y: number): number {
  if (y >= 0) return f.sw;
  if (y >= -0.075) return f.sw + (f.cw - f.sw) * (-y / 0.075);
  if (y >= -0.185) return f.cw + (f.ww - f.cw) * ((-y - 0.075) / 0.11);
  if (y >= -0.25) return f.ww + (f.hw - f.ww) * ((-y - 0.185) / 0.065);
  return f.hw;
}

/** What the stage tells the gear (cueDraw.ts StageGold.dress): the song, the section's index and genre; `pop` = animate the pieces in. */
export interface GoldDress {
  song: string;
  section: number;
  genre: GearGenre;
  pop: boolean;
}

/** How long a piece pops in (s), and how far past full size it overshoots. */
const POP_S = 0.42;
const POP_OVER = 1.7;

const TAU = Math.PI * 2;

export class GoldGear implements FigureGear {
  /** The pieces worn now (resolved). */
  pieces: GoldPiece[] = [];
  ids: GearId[] = [];
  hatOn = false;
  margin = 0;
  /** The painter composes from sprites: its blits leave a transform set on an identity target. */
  private sprites = false;
  /** 0..1: how far in (the section's gold level); the pop's progress. */
  private level = 0;
  private popK = 1;
  private key = '';
  private shownAt = NaN;
  private lastT = NaN;

  // --- The figure being drawn (begin). ---
  sk!: Skeleton;
  p!: Float64Array;
  px!: Float64Array;
  ps!: Float64Array;
  cx = 0;
  floorY = 0;
  scale = 1;
  style: CoachStyle = 'classic';
  build: CoachBuild = 'female';
  look: HumanLook | null = null;
  fit: GearFit = CLASSIC_FIT.female;
  classic = true;
  /** Outline width (px, each side), torso px per unit. */
  olPx = 1;
  u = 1;
  /** Chest / pelvis facing the viewer (z of their forward axes): < 0 = turned away. */
  cf = 1;
  pf = 1;
  /** Torso pieces are drawn on the back of the body (turned away). */
  backSide = false;
  // Head model (the painter's): centre, roll, radii (px), face turn / lift (px), facing, back view, eyes, ears.
  hx = 0;
  hy = 0;
  roll = 0;
  rx = 1;
  ry = 1;
  fo = 0;
  lift = 0;
  fz = 1;
  back = false;
  ex = 0;
  ey = 0;
  /** How side-on the head is (0 = facing the viewer or away, 1 = profile). */
  sideness = 0;
  /** Swing of hanging pieces (earrings), radians, from the head's motion. */
  swing = 0;
  private swingV = 0;
  private lastHx = NaN;
  private lastSwingT = NaN;
  private t = 0;
  esp = 1;
  earX = 1;
  earY = 0;
  /** The eye (styles.ts VIEW) for rings' facing. */
  private eyeY = 0.95;
  private eyeZ = 2.6;
  // Scratch point (projected): x, y, px per unit at its depth.
  qx = 0;
  qy = 0;
  qs = 1;
  private readonly ax = new Float64Array(3);

  /**
   * The gear for one dancer this frame, or null (no gold section, no outfit):
   * `player` 0 / 1, `t` the stage's clock (s) for the pop.
   */
  use(gold: { level: number; dress?: GoldDress | null } | null, player: number, build: CoachBuild, t: number): GoldGear | null {
    const d = gold?.dress;
    if (!gold || !d || !(gold.level > 0.01)) {
      this.key = '';
      this.shownAt = NaN;
      return null;
    }
    const key = outfitSeed(d.song, d.section, player, build);
    if (key !== this.key) {
      this.key = key;
      this.ids = pickOutfit(key, d.genre, build);
      this.pieces = this.ids.map((id) => PIECES[id]);
      this.hatOn = this.ids.some(gearIsHat);
      this.margin = Math.max(0, ...this.pieces.map((p) => p.margin ?? 0));
      this.shownAt = t;
    }
    if (!(t >= this.shownAt) || t - this.lastT > 1 || t < this.lastT - 0.5) this.shownAt = Math.min(this.shownAt, t);
    this.lastT = t;
    this.t = t;
    this.level = gold.level;
    const a = d.pop ? Math.max(0, Math.min(1, (t - this.shownAt) / POP_S)) : 1;
    // Back-out ease: past full size, then settling.
    const b = a - 1;
    this.popK = a >= 1 ? 1 : 1 + (POP_OVER + 1) * b * b * b + POP_OVER * b * b;
    if (this.popK < 0.05) this.popK = 0.05;
    return this.pieces.length ? this : null;
  }

  begin(sk: Skeleton, px: Float64Array, ps: Float64Array, cx: number, floorY: number, scale: number, style: CoachStyle, build: CoachBuild, look: HumanLook | null, sprites = false): void {
    this.sprites = sprites;
    this.sk = sk;
    this.p = sk.p;
    this.px = px;
    this.ps = ps;
    this.cx = cx;
    this.floorY = floorY;
    this.scale = scale;
    this.style = style;
    this.build = build;
    this.look = look;
    this.classic = style === 'classic' || !look;
    this.fit = this.classic ? CLASSIC_FIT[build] : humanFit(look!, style === 'sticker', this.hatOn);
    this.olPx = Math.max(1, this.fit.ol * scale);
    this.u = scale * ps[J.CHEST];
    this.cf = sk.rt[8];
    this.pf = sk.rp[8];
    this.backSide = this.cf < -0.15;
    this.eyeY = VIEW.piv;
    this.eyeZ = VIEW.cam;
    this.headModel();
    this.sideness = Math.sqrt(Math.max(0, 1 - this.fz * this.fz));
    // Hanging pieces swing against the head's motion (a damped spring), as the looks' ponytail / tails do.
    const dt = this.t - this.lastSwingT;
    if (dt > 0 && dt < 0.2) {
      const vx = (this.hx - this.lastHx) / scale / dt;
      const want = Math.max(-0.6, Math.min(0.6, -vx * 0.5));
      this.swingV += ((want - this.swing) * 80 - this.swingV * 8) * dt;
      this.swing += this.swingV * dt;
      if (this.swing > 0.6) this.swing = 0.6;
      if (this.swing < -0.6) this.swing = -0.6;
    } else if (!(dt >= 0 && dt < 1)) {
      this.swing = 0;
      this.swingV = 0;
    }
    this.lastHx = this.hx;
    this.lastSwingT = this.t;
  }

  at(ctx: CanvasRenderingContext2D, hook: number): void {
    const n = this.pieces.length;
    if (!n) return;
    const torsoHook = this.classic ? GH.TORSO : GH.SHIRT;
    for (let i = 0; i < n; i++) {
      const pc = this.pieces[i];
      let f: ((g: GoldGear, c: CanvasRenderingContext2D, side: number) => void) | undefined;
      let side = 0;
      let ax = 0, ay = 0;
      if (hook === GH.HEAD) {
        f = pc.head;
        ax = this.hx;
        ay = this.hy;
      } else if (hook === torsoHook) {
        f = pc.torso;
        ax = this.px[J.CHEST * 2];
        ay = this.px[J.CHEST * 2 + 1];
      } else if (hook === GH.BACK) {
        f = pc.back;
        ax = this.px[J.CHEST * 2];
        ay = this.px[J.CHEST * 2 + 1];
      } else if (hook === GH.ARM_L || hook === GH.ARM_R) {
        f = pc.arm;
        side = hook === GH.ARM_R ? 1 : -1;
        const j = side === 1 ? J.HA_R : J.HA_L;
        ax = this.px[j * 2];
        ay = this.px[j * 2 + 1];
      } else if (hook === GH.LEG_L || hook === GH.LEG_R) {
        f = pc.leg;
        side = hook === GH.LEG_R ? 1 : -1;
        const j = side === 1 ? J.AN_R : J.AN_L;
        ax = this.px[j * 2];
        ay = this.px[j * 2 + 1];
      }
      if (!f) continue;
      ctx.save();
      if (this.sprites) ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha *= Math.min(1, this.level * 1.25);
      if (this.popK !== 1) {
        ctx.translate(ax, ay);
        ctx.scale(this.popK, this.popK);
        ctx.translate(-ax, -ay);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (hook === GH.HEAD) {
        ctx.translate(this.hx, this.hy);
        ctx.rotate(this.roll);
      }
      f(this, ctx, side);
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  // Geometry

  /** Project a world point: (qx, qy) px, qs px per unit at its depth. */
  proj(x: number, y: number, z: number): void {
    const s = depthScale(z);
    this.qs = s * this.scale;
    this.qx = this.cx + x * this.qs;
    this.qy = this.floorY - screenUp(y, z, s) * this.scale;
  }

  /** The head as the look's painter draws it (renderer.ts head / humanPainter.ts head). */
  private headModel(): void {
    const p = this.p, px = this.px;
    const fz = p[J.HEAD_FWD * 3 + 2] - p[J.HEAD * 3 + 2];
    this.fz = fz;
    this.back = fz < -0.25;
    const turn = Math.max(0.3, Math.min(1, fz * 1.15));
    if (this.classic) {
      const hx = px[J.HEAD * 2], hy = px[J.HEAD * 2 + 1];
      const r = BODY.headR * this.ps[J.HEAD] * this.scale;
      const ux = px[J.HEAD_UP * 2] - hx, uy = px[J.HEAD_UP * 2 + 1] - hy;
      const roll = Math.atan2(ux, -uy);
      const sx = (px[J.HEAD_FWD * 2] - hx) / this.scale, sy = (px[J.HEAD_FWD * 2 + 1] - hy) / this.scale;
      const fx = faceSide(roll, sx, -sy, fz), fy = faceDown(roll, sx, -sy, fz);
      this.hx = hx;
      this.hy = hy;
      this.roll = roll;
      this.rx = this.ry = r;
      this.fo = this.back ? 0 : Math.max(-0.5, Math.min(0.5, fx * 9)) * r;
      this.lift = Math.max(-0.4, Math.min(0.4, fy * 6)) * r;
      this.ex = this.fo * 0.8;
      this.ey = r * 0.12 + this.lift * 0.5;
      this.esp = r * 0.32 * turn;
      this.earX = r * 0.97;
      this.earY = r * 0.2;
      return;
    }
    const L = this.look!;
    const k = 1.2;
    this.proj(p[J.NECK * 3] + (p[J.HEAD * 3] - p[J.NECK * 3]) * k, p[J.NECK * 3 + 1] + (p[J.HEAD * 3 + 1] - p[J.NECK * 3 + 1]) * k, p[J.NECK * 3 + 2] + (p[J.HEAD * 3 + 2] - p[J.NECK * 3 + 2]) * k);
    this.hx = this.qx;
    this.hy = this.qy;
    const s = this.qs;
    const ux = p[J.HEAD_UP * 3] - p[J.HEAD * 3], uy = p[J.HEAD_UP * 3 + 1] - p[J.HEAD * 3 + 1];
    const roll = Math.atan2(ux, uy);
    const fx = p[J.HEAD_FWD * 3] - p[J.HEAD * 3], fy = p[J.HEAD_FWD * 3 + 1] - p[J.HEAD * 3 + 1];
    this.roll = roll;
    this.rx = L.headRx * s;
    this.ry = L.headRy * s;
    this.fo = this.back ? 0 : Math.max(-0.6, Math.min(0.6, faceSide(roll, fx, fy, fz) * 1.6)) * this.rx;
    this.lift = Math.max(-0.4, Math.min(0.4, faceDown(roll, fx, fy, fz) * 1.5)) * this.ry;
    this.ex = this.fo * 0.75;
    this.ey = this.ry * 0.06 + this.lift * 0.5;
    this.esp = this.rx * 0.4 * turn;
    this.earX = this.rx * 0.97;
    this.earY = this.ry * 0.08 + this.lift * 0.3;
  }

  /** The head turned far enough that the ear on `side` (-1 screen left, 1 right of the head frame) is behind it. */
  earHidden(side: number): boolean {
    return !this.back && side * this.fo > this.rx * 0.32;
  }
  /** Screen x (head frame) of the ear on `side`. */
  earAt(side: number): number {
    return side * this.earX - this.fo * 0.4;
  }

  /**
   * A point on the torso's surface -> (qx, qy, qs): x across (units, + the
   * body's right), y in the chest frame (0 = shoulder line, down negative;
   * below the ribs it follows the pelvis frame), on the front surface (the
   * back surface when the dancer is turned away), `dz` further out.
   */
  tp(x: number, y: number, dz = 0): void {
    const f = this.fit, p = this.p, RT = this.sk.rt, RP = this.sk.rp;
    const hw = halfWidth(f, y);
    const t = x / hw;
    const tt = t * t > 1 ? 1 : t * t;
    const z = (f.d * Math.sqrt(1 - tt) + dz) * (this.backSide ? -1 : 1);
    // Chest frame at the chest joint; pelvis frame at the pelvis (0.29 below the shoulder line).
    const cxw = p[J.CHEST * 3] + RT[0] * x + RT[1] * y + RT[2] * z;
    const cyw = p[J.CHEST * 3 + 1] + RT[3] * x + RT[4] * y + RT[5] * z;
    const czw = p[J.CHEST * 3 + 2] + RT[6] * x + RT[7] * y + RT[8] * z;
    let w = (-y - 0.1) / 0.16;
    if (w <= 0) {
      this.proj(cxw, cyw, czw);
      return;
    }
    if (w > 1) w = 1;
    w = w * w * (3 - 2 * w);
    const yp = y + BODY.torso;
    const pxw = p[0] + RP[0] * x + RP[1] * yp + RP[2] * z;
    const pyw = p[1] + RP[3] * x + RP[4] * yp + RP[5] * z;
    const pzw = p[2] + RP[6] * x + RP[7] * yp + RP[8] * z;
    this.proj(cxw + (pxw - cxw) * w, cyw + (pyw - cyw) * w, czw + (pzw - czw) * w);
  }

  /**
   * Lay the context on the torso's surface at (x, y) (as tp): origin there,
   * axes the surface's own (1 px = 1 px of a front-facing body), so a flat
   * piece drawn at the origin turns, leans and foreshortens with the body.
   * Save the context first.
   */
  onSurface(c: CanvasRenderingContext2D, x: number, y: number, dz = 0): void {
    const e = 0.01;
    this.tp(x + e, y, dz);
    const xx = this.qx, xy = this.qy;
    this.tp(x, y - e, dz);
    const yx = this.qx, yy = this.qy;
    this.tp(x, y, dz);
    const n = e * this.u;
    // On the back the surface's x runs the other way: keep pieces unmirrored.
    const sx = this.backSide ? -1 : 1;
    c.translate(this.qx, this.qy);
    c.transform(((xx - this.qx) / n) * sx, ((xy - this.qy) / n) * sx, (yx - this.qx) / n, (yy - this.qy) / n, 0, 0);
  }

  /** Path helpers on the torso surface. */
  tM(c: CanvasRenderingContext2D, x: number, y: number, dz = 0): void {
    this.tp(x, y, dz);
    c.moveTo(this.qx, this.qy);
  }
  tL(c: CanvasRenderingContext2D, x: number, y: number, dz = 0): void {
    this.tp(x, y, dz);
    c.lineTo(this.qx, this.qy);
  }
  tQ(c: CanvasRenderingContext2D, cx: number, cy: number, x: number, y: number, dz = 0): void {
    this.tp(cx, cy, dz);
    const kx = this.qx, ky = this.qy;
    this.tp(x, y, dz);
    c.quadraticCurveTo(kx, ky, this.qx, this.qy);
  }

  /** A point along a limb from joint a toward joint b, `d` units from a -> (qx, qy, qs). */
  along(a: number, b: number, d: number): void {
    const p = this.p;
    const dx = p[b * 3] - p[a * 3], dy = p[b * 3 + 1] - p[a * 3 + 1], dz = p[b * 3 + 2] - p[a * 3 + 2];
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    const k = d / l;
    this.proj(p[a * 3] + dx * k, p[a * 3 + 1] + dy * k, p[a * 3 + 2] + dz * k);
  }

  /**
   * The current path as a gold shape: the look's outline round it, the gold
   * fill. (Strokes the path: call before adding detail lines.)
   */
  ink(c: CanvasRenderingContext2D, fill = GOLD): void {
    c.strokeStyle = this.fit.olCol;
    c.lineWidth = this.olPx * 2;
    c.stroke();
    c.fillStyle = fill;
    c.fill();
  }

  /** Stroke the current path as a gold line `w` px wide with the outline round it. */
  cord(c: CanvasRenderingContext2D, w: number, col = GOLD): void {
    c.strokeStyle = this.fit.olCol;
    c.lineWidth = w + this.olPx * 2;
    c.stroke();
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  }

  /** Stroke the current path in `col`, `w` px. */
  line(c: CanvasRenderingContext2D, w: number, col = GOLD_DARK): void {
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  }

  /** Fill the current path in `col` (details: no outline). */
  fill(c: CanvasRenderingContext2D, col: string): void {
    c.fillStyle = col;
    c.fill();
  }

  /** Detail line width (px) for the look. */
  get thin(): number {
    return Math.max(1, this.olPx * 0.75);
  }

  /** Jewellery size (px per unit at the torso × the look's jewellery scale). */
  get ju(): number {
    return this.u * this.fit.jw;
  }

  /**
   * The shoe frame on `side` (the painters' sneaker frame, foot.ts shoeAxis):
   * origin at the ankle, along = heel -> toe, up = toward the knee; into
   * sf* (px). sfLen = heel-to-toe length past the ankle (px).
   */
  shoeFrame(side: number): void {
    const p = this.p;
    const an = side === 1 ? J.AN_R : J.AN_L, toe = side === 1 ? J.TOE_R : J.TOE_L, kn = side === 1 ? J.KN_R : J.KN_L;
    const ax = p[an * 3], ay = p[an * 3 + 1], az = p[an * 3 + 2];
    const FLOOR = 0.034;
    this.proj(ax, ay < FLOOR ? FLOOR : ay, az - 0.008);
    const hx = this.qx, hy = this.qy, s = this.qs;
    shoeAxis(p, an, toe, side, this.sk.spin, this.ax);
    const ux = this.ax[0], uy = this.ax[1];
    let nx = uy, ny = -ux;
    this.proj(p[kn * 3], p[kn * 3 + 1], p[kn * 3 + 2]);
    if (nx * (this.qx - hx) + ny * (this.qy - hy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const f = this.fit;
    this.sfx = hx;
    this.sfy = hy;
    this.sax = ux;
    this.say = uy;
    this.snx = nx;
    this.sny = ny;
    this.sS = s;
    this.sfLen = f.fixedShoe ? f.toe * s : Math.max(FOOT_LEN * 1.25 * this.ax[2] * s, 0.042 * s) + f.toe * s;
    this.sfHeel = f.heel * s;
    this.sfSole = f.sole * s;
    this.sfTop = f.top * s;
  }
  sfx = 0;
  sfy = 0;
  sax = 1;
  say = 0;
  snx = 0;
  sny = -1;
  sS = 1;
  sfLen = 1;
  sfHeel = 1;
  sfSole = 1;
  sfTop = 1;

  /** moveTo / lineTo / quadraticCurveTo in the shoe frame: u along (px from the ankle, toe +), v up (px). */
  sM(c: CanvasRenderingContext2D, u: number, v: number): void {
    c.moveTo(this.sfx + this.sax * u + this.snx * v, this.sfy + this.say * u + this.sny * v);
  }
  sL(c: CanvasRenderingContext2D, u: number, v: number): void {
    c.lineTo(this.sfx + this.sax * u + this.snx * v, this.sfy + this.say * u + this.sny * v);
  }
  sQ(c: CanvasRenderingContext2D, cu: number, cv: number, u: number, v: number): void {
    c.quadraticCurveTo(this.sfx + this.sax * cu + this.snx * cv, this.sfy + this.say * cu + this.sny * cv, this.sfx + this.sax * u + this.snx * v, this.sfy + this.say * u + this.sny * v);
  }

  // Rings round a limb (bands, cuffs, bracelets, sleeves, boot shafts): the
  // limb's axis d, and the ring's axes at a point: u toward the viewer (square
  // to d), w across. A ring is seen as an ellipse whose near half is in front
  // of the limb (the far half is behind it): u's half is the one drawn.
  private readonly rd = new Float64Array(3);
  private readonly ru = new Float64Array(3);
  private readonly rw = new Float64Array(3);
  private readonly rc = new Float64Array(3);
  /** The limb points (nearly) at the viewer: its rings are seen face-on. */
  ringFaceOn = false;

  /** Set the ring frame at `d` units from `tip` toward `base` (3D centre in rc). */
  ringAt(tip: number, base: number, d: number): void {
    const p = this.p;
    let dx = p[base * 3] - p[tip * 3], dy = p[base * 3 + 1] - p[tip * 3 + 1], dz = p[base * 3 + 2] - p[tip * 3 + 2];
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l;
    dy /= l;
    dz /= l;
    const cx = p[tip * 3] + dx * d, cy = p[tip * 3 + 1] + dy * d, cz = p[tip * 3 + 2] + dz * d;
    // Toward the eye (styles.ts VIEW: at x 0, height piv, distance cam).
    let vx = -cx, vy = this.eyeY - cy, vz = this.eyeZ - cz;
    const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
    vx /= vl;
    vy /= vl;
    vz /= vl;
    const k = vx * dx + vy * dy + vz * dz;
    let ux = vx - k * dx, uy = vy - k * dy, uz = vz - k * dz;
    const ul = Math.sqrt(ux * ux + uy * uy + uz * uz);
    this.ringFaceOn = ul < 0.2;
    if (ul < 1e-6) {
      // Any square axis.
      ux = -dy;
      uy = dx;
      uz = 0;
    }
    const un = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= un;
    uy /= un;
    uz /= un;
    const R = this.rd, U = this.ru, W = this.rw, C = this.rc;
    R[0] = dx; R[1] = dy; R[2] = dz;
    U[0] = ux; U[1] = uy; U[2] = uz;
    W[0] = dy * uz - dz * uy;
    W[1] = dz * ux - dx * uz;
    W[2] = dx * uy - dy * ux;
    C[0] = cx; C[1] = cy; C[2] = cz;
  }

  /** A point on the current ring at angle a (0 = across +w, pi/2 = nearest the viewer, pi = across -w), radius r, `off` units along the limb -> (qx, qy, qs). */
  ringPt(a: number, r: number, off = 0): void {
    const U = this.ru, W = this.rw, C = this.rc, D = this.rd;
    const cw = Math.cos(a) * r, su = Math.sin(a) * r;
    this.proj(C[0] + W[0] * cw + U[0] * su + D[0] * off, C[1] + W[1] * cw + U[1] * su + D[1] * off, C[2] + W[2] * cw + U[2] * su + D[2] * off);
  }

  /** The near half of the current ring (radius r) -> path (lineTo from the current point unless `move`). */
  ringArc(c: CanvasRenderingContext2D, r: number, move: boolean, reverse = false, off = 0): void {
    const n = 8;
    for (let i = 0; i <= n; i++) {
      const a = (Math.PI * (reverse ? n - i : i)) / n;
      this.ringPt(a, r, off);
      if (i === 0 && move) c.moveTo(this.qx, this.qy);
      else c.lineTo(this.qx, this.qy);
    }
  }

  /**
   * A band round a limb from joint `tip` toward joint `base`, d0..d1 units
   * from the tip, radius r (units) -> the current path: its near side, the
   * two edges curving round the limb (seen face-on: a ring).
   */
  bandPath(c: CanvasRenderingContext2D, tip: number, base: number, d0: number, d1: number, r: number): void {
    this.ringAt(tip, base, d0);
    if (this.ringFaceOn) {
      // Pointing at the viewer: the band's face-on rim.
      const n = 16;
      for (let i = 0; i <= n; i++) {
        this.ringPt((TAU * i) / n, r);
        if (i === 0) c.moveTo(this.qx, this.qy);
        else c.lineTo(this.qx, this.qy);
      }
      c.closePath();
      return;
    }
    this.ringArc(c, r, true);
    this.ringArc(c, r, false, true, d1 - d0);
    c.closePath();
  }

  /** A limb's screen direction at the tip (unit, from `tip` toward `base`) -> (qx, qy) as the direction. */
  limbDir(tip: number, base: number): void {
    const px = this.px;
    let dx = px[base * 2] - px[tip * 2], dy = px[base * 2 + 1] - px[tip * 2 + 1];
    const l = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= l;
    dy /= l;
    this.qx = dx;
    this.qy = dy;
  }
}

/** Names of the pieces (for sheets and tests). */
export function gearName(id: GearId): string {
  return GEAR[id].name;
}
