/**
 * Room on the stage for camera scoring, laid out for a player standing far
 * back (a laptop camera only sees head to feet from about 2 m): the
 * dancer(s) large, a big score card and move strip on the right, and the
 * player's own shape (the "You" tile) in a column of its own on the left, so
 * it never covers a dancer. One player (landscape): the tile is a tall
 * column as high as the dancer, so the player's shape stands beside the
 * dancer at about the same size; two players: a small tile in the corner.
 *
 * While getting ready the tile has the camera picture's shape (`aspect`), so
 * its edge is the edge of what the camera sees: shown large (`ready`), next
 * to the get-ready card (`card`). Once the song plays it moves to `you`,
 * where it follows the bodies (so it needn't have the picture's shape).
 *
 * Both renderers (renderer.ts, duoRenderer.ts) place their figures and strip
 * from it, and the play screen puts its DOM panels on the same boxes.
 *
 * Pure TypeScript (no DOM). All values are canvas pixels.
 */

/** What camera scoring needs room for. */
export interface CameraReserve {
  players: 1 | 2;
  /** The camera picture's width / height (4:3 until the camera says otherwise). */
  aspect: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraLayout {
  landscape: boolean;
  /** Left and right edge of the dancers' area. */
  figX0: number;
  figX1: number;
  /** The You tile while dancing. */
  you: Box;
  /** The You tile while getting ready (and during the 3-2-1): large. */
  ready: Box;
  /** The get-ready card (and its 3-2-1), beside the large tile. */
  card: Box;
  /** The score card (one row per player). */
  score: Box;
  /** The move strip (landscape: a column under the score card; portrait: null, the renderer's own). */
  strip: Box | null;
  /** Rating pops (their text goes up from the spot) stay at least this far down: on screen, and in portrait under the tile and score card. */
  popMinY: number;
}

/** Top of the right-hand column (landscape): clear of the status chip. */
export const STRIP_TOP = 0.15;
/** One player, landscape: the tile beside the dancer is this wide (× the stage width, and at most SIDE_TILE_H × the height). */
export const SIDE_TILE_W = 0.24;
export const SIDE_TILE_H = 0.42;
/** The dancer's size (× the stage height) with camera scoring on, one player... */
export const FAR_SCALE = 0.68;
/** ...and each of two. */
export const FAR_SCALE_DUO = 0.6;

/** The largest box of shape `aspect` (w / h) inside `area`, placed by `ax` / `ay` (0 = left / top, 0.5 = centre, 1 = right / bottom). */
export function fitAspect(area: Box, aspect: number, ax = 0.5, ay = 0.5): Box {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 4 / 3;
  const w = Math.min(area.w, area.h * a);
  const h = w / a;
  return { x: area.x + (area.w - w) * ax, y: area.y + (area.h - h) * ay, w, h };
}

/**
 * @param hudY Top of the page's bottom HUD in px (Infinity: none).
 */
export function cameraLayout(w: number, h: number, hudY: number, r: CameraReserve): CameraLayout {
  const landscape = w / h >= 1.2;
  const bottom = Math.min(h * 0.95, hudY);
  const two = r.players === 2;
  if (!landscape) {
    // Portrait (phones): the strip runs along the bottom. The tile sits top left under the title, the score card top right.
    const you = fitAspect({ x: w * 0.03, y: h * 0.13, w: w * (two ? 0.46 : 0.34), h: h * 0.2 }, r.aspect, 0, 0);
    const score = { x: w * 0.55, y: h * 0.13, w: w * 0.42, h: h * (two ? 0.11 : 0.065) };
    const ready = fitAspect({ x: w * 0.03, y: h * 0.1, w: w * 0.94, h: h * 0.42 }, r.aspect, 0.5, 0);
    const cardY = ready.y + ready.h + h * 0.02;
    const card = { x: w * 0.03, y: cardY, w: w * 0.94, h: bottom - cardY };
    const popMinY = Math.max(you.y + you.h, score.y + score.h) + h * 0.075;
    return { landscape, figX0: 0, figX1: w, you, ready, card, score, strip: null, popMinY };
  }
  const top = h * STRIP_TOP;
  // Right column: the score card, then the move strip down to the HUD (a little narrower for two, so the pair has room).
  const sx = w * (two ? 0.71 : 0.69);
  const sw = w * 0.97 - sx;
  const score = { x: sx, y: top, w: sw, h: h * (two ? 0.2 : 0.15) };
  const stripY = score.y + score.h + h * 0.02;
  const strip = { x: sx, y: stripY, w: sw, h: bottom - stripY };
  // The tile, in a column of its own on the left: two players, small in the corner (the picture's shape); one, beside the dancer and as tall.
  const you = two ? fitAspect({ x: w * 0.02, y: top, w: w * 0.17, h: bottom - top }, r.aspect, 0, 1) : { x: w * 0.02, y: top, w: Math.min(w * SIDE_TILE_W, h * SIDE_TILE_H), h: bottom - top };
  // Getting ready: the card on the left, the tile large on the right (over the strip, which has nothing to show yet).
  const rx = w * 0.36;
  const ready = fitAspect({ x: rx, y: top, w: w * 0.97 - rx, h: bottom - top }, r.aspect, 0.5, 0);
  const card = { x: w * 0.02, y: h * 0.17, w: ready.x - w * 0.04, h: bottom - h * 0.17 };
  return { landscape, figX0: you.x + you.w + w * 0.01, figX1: sx - w * 0.01, you, ready, card, score, strip, popMinY: h * 0.16 };
}
