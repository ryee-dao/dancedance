/**
 * Choreography generator: BeatMap + intensity -> a timeline of move instances.
 *
 * Pure TypeScript (no DOM). Deterministic: seeded from the video ID and the
 * intensity, so the same song always gets the same routine.
 *
 * Structure:
 *   bars (from downbeats) -> section runs -> phrases (8 bars) -> holds
 *   (2, 4 or 8 bars on the phrase's grid) -> units (2 bars). A hold repeats
 *   ONE move (alternating sides, units returning to centre); a unit may
 *   instead play the signature combo. Every chorus / drop opens with the
 *   song's signature combo (one 8-beat sequence, shown as one move). The
 *   start warms up with a gentle move, the outro cools down.
 *
 * Tempo feasibility (speed.ts): every move has a speed limit derived from its
 * own keyframes. On a song faster than a move's limit (at the level's share
 * of it), THAT move is performed at half time (1 move beat = 2 song beats,
 * MoveInstance.half); a move too fast even at half time, or a jump that
 * would float at half time, is not used. Simple on-the-beat moves stay full
 * time, so fast songs still feel fast. The tempo weights use the tempo a
 * move is actually danced at. A half-time move's units are twice as long, so
 * its repeats still land on bar and phrase lines. Above HALF_TIME_BPM the
 * COUNT is halved instead (Routine.half: phrases of 16 bars, units doubled),
 * whatever each move does. When the evidence puts the song's step at another
 * octave (danceFeel: the audio's candidates, the genre's usual tempo, the
 * sound), the whole song is danced on that felt grid (Routine.feel, times);
 * a map with no grid at all gets a free-time flow on a nominal grid, or a
 * steady one at its genre's tempo when it is driving (Routine.freeTime).
 *
 * Coordination (coordination.ts, speed.ts COORD_LOAD): no move is danced with
 * legs and arms / torso busier at once, at the tempo it is danced at, than the
 * level allows. The routine is planned, drawn and cast as without the limit;
 * where a move over it would be danced (danceAs), the same move is danced as
 * a simpler form of itself at full time (the same footwork under calmer arms,
 * the same arms over simpler feet), else at half time, else another move from
 * the limit's own random stream; the song combo likewise (pickSignature),
 * with the routine around it cast around the combo as drawn. A routine with
 * nothing over the limit is exactly the routine drawn without it
 * (RoutineOpts.coordination: false), and one with such a move differs only
 * where it is danced.
 *
 * Assembly, in order (generateRoutine):
 *   1. plan the whole song: phrases, holds, and each hold's slot in the
 *      song's KIT (see "The song's kit" below: verse motif, chorus hook,
 *      power moves ...);
 *   2. choose the kit's genre accents on the planned time;
 *   3. dance it, casting each kit move on first use (soft weights + flow);
 *   4. the hard card rule (cards.ts enforceCards): no move the dancer sees
 *      lasts under a bar or 2 seconds; leftovers are parts of moves;
 *   5. no dash across the floor between moves (flow.ts smoothSteps).
 *
 * The music drives the phrasing (see "Phrasing" below): per-bar readings
 * from the beat map (energy, bass, groove change, drops; section energy for
 * older maps) decide how long each move is held (steady, loud passages and
 * drops hold longest; passages that keep changing switch sooner) and which
 * kit role a hold takes (loud verse passages build, soft ones break).
 *
 * Levels (shown to the user as Easy / Medium / Hard):
 *   chill  (Easy):   low impact (never a jump or a fast turn: the one hard
 *                    level rule), nearly all simple moves, 4-bar units (a
 *                    move lasts 4-8 bars).
 *   cardio (Medium): mostly easy / medium moves, 2-bar units.
 *   sweaty (Hard):   leans to hard, high-impact moves, shorter holds on
 *                    average, a longer verse motif and a four-move hook.
 * Difficulty, impact and tempo are soft weights (weights.ts, levelFactor):
 * they multiply with the style and energy lean, never exclude.
 *
 * Character (the song's calm, from the audio traits; songStyle.ts): a calm
 * song favours smooth, flowing, low-impact moves, loses percussive accents
 * and jumps (weights.ts calmFactor), holds moves longer, and its showpiece
 * genre sets close (genres.ts). The level still sets how hard the player
 * works: Hard on a ballad keeps big, deep, sustained moves (no jumps), Easy
 * on a banger keeps small moves on the beat (busyFactor, a stricter speed
 * limit).
 *
 * Tiers (genres.ts): genre-exclusive moves are used only when the song's
 * style opens their genre, for about half of the danced time
 * (GENRE_MIN..GENRE_MAX); global moves everywhere. Signature nods open their
 * own song's chorus regardless.
 *
 * Tone (calmTone, songEnergy): the calm-moves file's flows and ballet arms
 * stay in warm-ups, intros and the cool-down unless the song is calm. The
 * level sets how hard the workout is; the song's energy (audio intensity,
 * drive, the danced tempo, calm, softness; continuous) scales the
 * high-intensity and jump budgets within it (highCap, jumpCap) and steers
 * which moves are cast, global or of an open set (energyFit): aggressive moves
 * for energetic songs, smooth ones for gentle songs, and on Hard a gentle
 * song's workout through range, depth and travel (moveReach). No global kit
 * move takes more than GLOBAL_MOVE_CAP of the main sections (spreadGlobal).
 *
 * Live mode (no sections known) uses LivePlanner: the same phrase logic with
 * a repeating verse / verse / chorus phrase cycle.
 *
 * Song style (songStyle.ts) weights the kit's casting on top of section
 * energy and level: moves of the song's families, its focus and its title
 * themes are favoured, never to the point of emptying the pool. The pool is
 * the catalogue plus validated variations (pool.ts): Easy sees few (simple
 * ones), Hard the most. The seed is videoId + level + style; 'fresh'
 * routines add a play counter (a different kit), but the chorus combo
 * (signature) keeps the stable seed. Songs with a curated `signature` build
 * the chorus combo from those moves.
 */

import type { BeatMap, SectionType } from '../analysis/beatmap';
import type { Pose } from '../coach/skeleton';
import { BORROW_CLOSE, BORROW_MAX, FAMILY_GENRE, LATIN_DANCES, SUB_OPEN, THEME_GENRES, borrowShare, borrowSources, genreDepth, isSubStyle, genreOpenness as styleOpenness, songGenres, type Genre, type Lend, type SubStyle } from './genres';
import { IDLE_MOVE, MOVES, keysOf, type Level, type Move } from './moves';
import { getPool, warmPool } from './pool';
import { BALANCED_POP, readGenre, signatureMoveIds, styleKey, type SongStyle } from './songStyle';
import { busyFactor, calmFactor, difficultyFactor, impactFactor, isNovelty, moveAggression, moveReach, moveSmoothness, moveVigour, moveWeights, poseStepCost, tempoFactor } from './weights';
import { coordinationOk, dancedTempoMode, moveSpeed, moveTempoMode, readsAtHalf, type TempoMode } from './speed';
import { moveCoordination } from './coordination';
import { enforceCards, partOf, pauseOf, renamed, tileMove } from './cards';
import { smoothSteps } from './flow';
import { turnLead } from './catalog';

export { moveAggression, moveReach, moveVigour, moveWeights, tempoFactor } from './weights';
export { moveSpeed, moveTempoMode, speedLimit, type TempoMode } from './speed';

export type Intensity = 'chill' | 'cardio' | 'sweaty';

/**
 * Above this tempo the routine COUNTS in half time (Routine.half: phrases of
 * 16 bars, units doubled). Whether a move is danced at half time is its own
 * matter (speed.ts moveTempoMode, MoveInstance.half).
 */
export const HALF_TIME_BPM = 150;

export interface MoveInstance {
  move: Move;
  mirror: boolean;
  /** First beat index (into the plan's beat grid). */
  start: number;
  /** Song beats covered (move.beats, doubled at half time). */
  span: number;
  /** This move is danced at half time (1 move beat = 2 song beats): its tempo is above its speed limit. */
  half: boolean;
  /** Floor x origin at the start (travelling moves shift it). */
  origin: number;
  section: SectionType;
  /** Part of the signature combo. */
  sig: boolean;
  /** First instance of a unit (units start on downbeats). */
  unitStart: boolean;
  /** Phrase counter (for debugging / tests). */
  phrase: number;
  /** A short in-place move filling beats a unit's move doesn't divide (odd bars, pickups). */
  fill?: boolean;
  /**
   * Extra floor x the coach covers over this instance, spread evenly from its
   * start (0) to its end (`drift`): an unpaired travelling repeat dances in
   * place, two players walk in to a partner move and back out. The next
   * instance's origin includes it.
   */
  drift?: number;
}

export interface SigStep {
  move: Move;
  mirror: boolean;
}

export interface Routine {
  instances: MoveInstance[];
  signature: readonly SigStep[];
  /** The routine counts in half time (phrases and units doubled; HALF_TIME_BPM). Each instance has its own `half`. */
  half: boolean;
  /** Tempo the routine was planned for (the map's), when known. */
  bpm?: number;
  /** Number of beats covered (instances partition [0, beats)). */
  beats: number;
  /**
   * Beat times (s) the instances index into: the map's beats, or the grid the
   * routine was danced on when it differs from them (a tempo-feel grid at half
   * or twice the counted tempo, or a free-time grid). Players must time the
   * instances by these.
   */
  times?: readonly number[];
  /** The whole song is danced at this multiple of the map's counted tempo (0.5 / 2; danceFeel); absent = 1. */
  feel?: number;
  /**
   * The map has no beat grid: the routine is on a nominal grid (freeTimeMap; `times`), so the UI
   * can say so: a slow free-time flow, or a driving song's steady grid at its genre's tempo
   * (freeTimeDriving). Absent = a real grid.
   */
  freeTime?: boolean;
}

export interface Bar {
  start: number;
  len: number;
}

/** How a routine is personalised. */
export interface RoutineOpts {
  /** The song's style (default: balanced pop). */
  style?: SongStyle;
  /** 'fresh' routines: the play number mixed into the seed (chorus combo excluded). */
  fresh?: number;
  /** Use the variation pool (default true). */
  variations?: boolean;
  /** Thin genre sets borrow fitting moves from their neighbours (default true; genres.ts NEIGHBOURS). */
  borrow?: boolean;
  /** The song's energy 0..1 (default: songEnergy of the style at the tempo the song is danced at). */
  energy?: number;
  /** The tone gate (toneGate; default on). Off: the routine as drawn without it (tests and measurements). */
  toneGate?: boolean;
  /** The coordination limit (speed.ts COORD_LOAD; default on). Off: the routine as drawn without it (tests and measurements). */
  coordination?: boolean;
  /**
   * Measurements only: the coordination limit's order before Nov 2026 (a pick over it at full time danced at half time
   * before a simpler full-time form of it is looked for). Default: the full-time simpler form first.
   */
  coordinationHalfFirst?: boolean;
  /** Measurements only: each change the coordination limit makes to a pick is appended here. */
  coordinationLog?: CoordChange[];
}

/** A change the coordination limit made to one pick (RoutineOpts.coordinationLog). */
export interface CoordChange {
  from: string;
  to: string;
  /** 'form-full': a simpler form at full time; 'half': the move at half time; 'form': a simpler form; 'repick'; 'combo-*': the song combo. */
  how: string;
}

const LEVEL_RANK: Readonly<Record<Level, number>> = { low: 0, mid: 1, high: 2 };

/** Share of picks that may be variations, per level. */
const VARIATION_SHARE: Record<Intensity, number> = { chill: 0.06, cardio: 0.25, sweaty: 0.35 };
/** Chance a unit's last 4 beats become a phrase-end flourish (last unit of a phrase). */
const FLOURISH_P: Record<Intensity, number> = { chill: 0, cardio: 0.3, sweaty: 0.5 };

/** Style factor of a move for a song: families, focus and themes. */
export function styleFactor(m: Move, style: SongStyle): number {
  // A move's first family counts fully, its secondary tags at 60 % (so a
  // widely co-tagged family like pop doesn't swallow the mix).
  let fam = 0;
  m.families.forEach((f, i) => (fam = Math.max(fam, (style.families[f] ?? 0) * (i === 0 ? 1 : 0.6))));
  // Per move, a top-family move (weight ~0.5-1) is ~15-30x a non-matching one;
  // with every family in the pool that gives ~60-70 % of picks. Never 0.
  let w = 0.15 + 5 * fam;
  if (style.focus) {
    let fo = 1;
    for (const f of m.focus) fo = Math.max(fo, style.focus[f] ?? 1);
    w *= fo;
  }
  if (style.themes.length) {
    // A flavour theme (themeW) counts its weight.
    let n = 0;
    for (const t of m.themes) if (style.themes.includes(t)) n += style.themeW?.[t] ?? 1;
    if (n > 0) w *= n >= 2 ? 4 : n >= 1 ? 3 : 1 + 2 * n;
  }
  return w;
}

// ---------------------------------------------------------------------------
// Genre sets
//
// Every move is GLOBAL or exclusive to one GENRE set (genres.ts): headbangs
// for rock, salsa steps for Latin, line-dance steps for country ... A
// genre-exclusive move is only ever used on songs whose style opens its genre
// (songGenres: the style's tradition themes, and its leading families); there
// the genre sets take about GENRE_SHARE of the fresh picks' weight, so a rock
// song feels like rock (the global rock-tagged moves are favoured by the
// style weights too) without being all headbangs. Signature nods are the one
// exception: they open their own song's chorus whatever their tier.

/** Bounds of the factor that scales a genre set to its share (a tiny set isn't hammered). */
const GENRE_SCALE_MIN = 0.5;
const GENRE_SCALE_MAX = 4;

/** The genres a song's style opens. */
export function styleGenres(style: SongStyle): ReadonlySet<Genre> {
  return songGenres(style);
}

/** Whether a move may be used on a song with these open genres (global moves always may). */
export function genreFits(m: Move, open: ReadonlySet<Genre>): boolean {
  return !m.genre || open.has(m.genre);
}

/** How strongly a song opens each of its genres (genres.ts genreOpenness: themes, families, sub-styles, calm). */
function genreOpenness(style: SongStyle, open: ReadonlySet<Genre>): Map<Genre, number> {
  const all = styleOpenness(style);
  const out = new Map<Genre, number>();
  for (const g of open) out.set(g, all.get(g) ?? 1);
  return out;
}

// ---------------------------------------------------------------------------
// Borrowing: a thin set's accents topped up from its neighbours
//
// A genre set smaller than SUB_STANDALONE usable moves makes every song of
// its style dance the same few accents. Such a set's accent slots borrow, up
// to borrowShare (at most half, none from SUB_STANDALONE on), from the
// neighbour sets genres.ts NEIGHBOURS lists, move by move: a borrowed move
// must suit the song (borrowFit): its level, tempo and character, the
// borrower's own way of moving, and from a neighbour that isn't very close,
// no showpiece of its own style and families the song carries. The overall
// genre share (GENRE_MIN..GENRE_MAX) doesn't change: borrowing only decides
// which moves fill the thin set's slots.

/**
 * A borrowed move dances like the borrower: its smoothness and its impact
 * (flowing vs hard-hitting) lie within the range of the borrower's own usable
 * moves, widened by this much each way. Vigour is left to the level and the
 * slot (a thin set's own moves needn't cover every intensity).
 */
export const BORROW_NEAR = 0.15;
/** ... suits the song's families at least this well, relative to the borrower's own moves (median), from a neighbour below BORROW_CLOSE. */
const BORROW_STYLE = 0.5;
/** ... and its tempo weight at the tempo it is danced at is at least this. */
const BORROW_TEMPO = 0.6;
/** Easy borrows only gentle moves: not high intensity, impact at most this (no jumps: levelFactor; no difficulty 3 below Hard). */
const BORROW_EASY_IMPACT = 0.45;

/** What a song borrows for one thin set: the share of its slots, its own usable moves, and the fitting moves with their weights. */
export interface BorrowPlan {
  share: number;
  own: number;
  moves: Map<Move, number>;
}

/** Tonality of a move for the borrower match: [smoothness, impact]. */
function tonality(m: Move): [number, number] {
  return [moveSmoothness(m), moveWeights(m).impact];
}

let SIGNATURE_IDS: Set<string> | null = null;
/** Families whose genre words in a move name are dance names ("Salsa", "Merengue", "Disco"); rock / pop / hip-hop words ("Shoulder Rock", "Bounce") are not. */
const NAMING_FAMILIES = new Set(['latin', 'disco']);
const NAMED = new Map<string, Genre[]>();
/**
 * The genre sets a move's name names, read word by word (and word pairs:
 * "Cha Cha", "Samba No") with the song-genre lexicon (songStyle.ts
 * readGenre): a sub-style ("Drill Bounce", "Samba Basic"), a tradition
 * ("Reggae Skank"), else a Latin or disco dance name ("Salsa Basic", "Jazz
 * Walk Disco Point").
 */
function namedSets(m: Move): Genre[] {
  const hit = NAMED.get(m.name);
  if (hit) return hit;
  const out: Genre[] = [];
  const add = (g: Genre | undefined) => {
    if (g && !out.includes(g)) out.push(g);
  };
  const words = m.name.toLowerCase().split(/[^a-z\u00c0-\u024f]+/).filter(Boolean);
  const parts = [...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)];
  for (const part of parts) {
    const r = readGenre(part);
    if (!r.placed) continue;
    const before = out.length;
    for (const [sub, v] of Object.entries(r.subs)) if ((v ?? 0) >= SUB_OPEN) add(sub as Genre);
    for (const t of r.themes) add(THEME_GENRES[t]);
    if (out.length > before || r.themes.size) continue;
    let top: string | null = null, tv = 0;
    for (const [f, v] of Object.entries(r.fam)) if ((v ?? 0) > tv) (tv = v ?? 0), (top = f);
    if (top && NAMING_FAMILIES.has(top)) add(FAMILY_GENRE[top as keyof typeof FAMILY_GENRE]);
  }
  NAMED.set(m.name, out);
  return out;
}

/**
 * A showpiece of its own style, which only a very close neighbour lends: a
 * signature party dance (a song's curated nod, songStyle.ts), a party /
 * novelty move (the `party` family), or a move named for its own style but
 * not for the borrower's ("Salsa Basic" for Brazilian; "Samba Basic" names
 * Brazilian, so it may be borrowed).
 */
function showpiece(m: Move, host: Genre): boolean {
  SIGNATURE_IDS ??= new Set(signatureMoveIds());
  if (SIGNATURE_IDS.has(m.id) || SIGNATURE_IDS.has(m.base)) return true;
  if (m.families.includes('party')) return true;
  const named = namedSets(m);
  return !!m.genre && named.includes(m.genre) && !named.includes(host);
}

/**
 * How a lender's move fits a borrowing set on this song (0 = not borrowed):
 *   - it can be danced here: within its speed limit, or at half time when it
 *     reads there (speed.ts), with a tempo weight of at least BORROW_TEMPO;
 *     the level allows it (below Hard no difficulty 3; Easy: no jumps or
 *     fast turns, nothing high-intensity, impact <= BORROW_EASY_IMPACT);
 *   - the song's character: on a calm song (calm > 0.5) no jumps, only
 *     moves its calm favours (calmFactor >= 1: not percussive) and about as
 *     smooth as the borrower's typical move (its median smoothness -
 *     BORROW_NEAR);
 *   - it dances like the borrower: its smoothness and impact within the
 *     range of the borrower's own usable moves, +- BORROW_NEAR (`range`:
 *     [smooth lo, smooth hi, impact lo, impact hi, smooth median]);
 *   - from a set the song replaced (lending to the sub-style it is the
 *     parent of), only a move named for the borrower ("Samba Basic");
 *   - from a neighbour below BORROW_CLOSE: no showpiece of its own style,
 *     and it suits the song's families at least BORROW_STYLE as well as the
 *     borrower's own moves do (styleFactor, median).
 * The weight is the neighbour's closeness x the move's static weight here.
 */
function borrowFit(
  m: Move, host: Genre, lend: Lend, range: readonly number[], ownStyle: number,
  style: SongStyle, bpm: number | undefined, intensity: Intensity,
): number {
  if (moveTempoMode(m, bpm, intensity) === 'out' || levelFactor(m, intensity) <= 0) return 0;
  if (intensity !== 'sweaty' && m.difficulty > 2) return 0;
  if (intensity === 'chill' && (m.level === 'high' || moveWeights(m).impact > BORROW_EASY_IMPACT)) return 0;
  const [sm, imp] = tonality(m);
  const calm = style.calm;
  if (calm !== undefined && calm > 0.5 && (m.jump || calmFactor(m, calm, intensity) < 1 || sm < range[4] - BORROW_NEAR)) return 0;
  if (tempoFactor(m, dancedBpm(m, bpm, intensity)) < BORROW_TEMPO) return 0;
  if (sm < range[0] - BORROW_NEAR || sm > range[1] + BORROW_NEAR || imp < range[2] - BORROW_NEAR || imp > range[3] + BORROW_NEAR) return 0;
  if (lend.namedOnly && !namedSets(m).includes(host)) return 0;
  if (lend.w < BORROW_CLOSE && (showpiece(m, host) || styleFactor(m, style) < BORROW_STYLE * ownStyle)) return 0;
  return lend.w * staticWeight(m, style, bpm, new Map(), intensity);
}

/**
 * What a song borrows at a level and tempo, per thin open set (genres.ts
 * borrowSources: its lendable neighbours; borrowShare: how much, at most
 * k / (own + k) for k fitting moves). A set the
 * level can't dance at all borrows nothing (its slots go global), and so
 * does one with nothing that fits.
 */
export function borrowPlan(style: SongStyle, intensity: Intensity, bpm?: number): Map<Genre, BorrowPlan> {
  const out = new Map<Genre, BorrowPlan>();
  const src = borrowSources(style);
  if (!src.size) return out;
  const usable = (m: Move) => levelFactor(m, intensity) > 0 && moveTempoMode(m, bpm, intensity) !== 'out';
  for (const [host, lenders] of src) {
    const own = DANCE_MOVES.filter((m) => m.genre === host && usable(m));
    const share = borrowShare(own.length);
    if (share <= 0) continue;
    const sf = own.map((m) => styleFactor(m, style)).sort((a, b) => a - b);
    const ownStyle = sf[(sf.length - 1) >> 1];
    const range = [Infinity, -Infinity, Infinity, -Infinity, 0];
    const smooth: number[] = [];
    for (const m of own) {
      const [sm, imp] = tonality(m);
      range[0] = Math.min(range[0], sm);
      range[1] = Math.max(range[1], sm);
      range[2] = Math.min(range[2], imp);
      range[3] = Math.max(range[3], imp);
      smooth.push(sm);
    }
    smooth.sort((a, b) => a - b);
    range[4] = smooth[(smooth.length - 1) >> 1];
    const moves = new Map<Move, number>();
    for (const m of DANCE_MOVES) {
      const lend = m.genre ? lenders.get(m.genre) : undefined;
      if (lend === undefined) continue;
      const w = borrowFit(m, host, lend, range, ownStyle, style, bpm, intensity);
      if (w > 0) moves.set(m, w);
    }
    // A borrowed move is used no more than an own move on average: a pool of k fitting moves
    // takes at most k / (own + k) of the slots (one fitting move can't stand in for half a style).
    if (moves.size) out.set(host, { share: Math.min(share, moves.size / (own.length + moves.size)), own: own.length, moves });
  }
  return out;
}

/** Whether a move may appear on a song: its genre is open, or it (or the move it ornaments) is borrowed by one of the song's thin sets at this level and tempo. */
export function moveAllowed(m: Move, open: ReadonlySet<Genre>, plan: ReadonlyMap<Genre, BorrowPlan>): boolean {
  if (genreFits(m, open)) return true;
  for (const p of plan.values()) for (const b of p.moves.keys()) if (b === m || b.id === m.base) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Seeded randomness

export function hashString(s: string): number {
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted<T>(rng: () => number, items: readonly T[], weights: ArrayLike<number>): T | null {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i] > 0 ? weights[i] : 0;
  if (sum <= 0) return null;
  let r = rng() * sum;
  for (let i = 0; i < items.length; i++) {
    const w = weights[i] > 0 ? weights[i] : 0;
    if (r < w) return items[i];
    r -= w;
  }
  return items[items.length - 1];
}

// ---------------------------------------------------------------------------
// Mix rules

type LevelWeights = Record<Level, number>;

function levelWeights(section: SectionType | 'warmup', intensity: Intensity, energy: number): LevelWeights {
  let w: LevelWeights;
  switch (section) {
    case 'warmup':
    case 'intro':
      w = { low: 1, mid: intensity === 'sweaty' ? 0.3 : 0.12, high: 0 };
      break;
    case 'verse':
      w = intensity === 'chill' ? { low: 2, mid: 1, high: 0.05 } : intensity === 'cardio' ? { low: 1, mid: 2, high: 0.55 } : { low: 0.35, mid: 2, high: 1.5 };
      break;
    case 'chorus':
      w = intensity === 'chill' ? { low: 1, mid: 2, high: 0.15 } : intensity === 'cardio' ? { low: 0.25, mid: 2, high: 1.3 } : { low: 0.05, mid: 1.3, high: 2.7 };
      break;
    case 'drop':
      w = intensity === 'chill' ? { low: 0.8, mid: 2, high: 0.25 } : intensity === 'cardio' ? { low: 0.1, mid: 1.6, high: 2 } : { low: 0, mid: 1, high: 3.3 };
      break;
    case 'outro':
    default:
      w = { low: 1, mid: 0.2, high: 0 };
  }
  const e = Math.min(1, Math.max(0, energy));
  return { low: w.low * (1.4 - 0.8 * e), mid: w.mid, high: w.high * (0.6 + 0.8 * e) };
}

/** Bars per unit (one move repeated) for a level. */
export function unitBarsFor(intensity: Intensity, half: boolean): number {
  const base = intensity === 'chill' ? 4 : 2;
  return half ? base * 2 : base;
}

/**
 * How well a move suits a level: its difficulty and impact weights
 * (weights.ts), soft everywhere, plus the one hard rule: Easy (chill) is low
 * impact, so it never jumps (and never turns fast). 0 = not allowed.
 */
export function levelFactor(m: Move, intensity: Intensity): number {
  if (intensity === 'chill' && (m.jump || m.fastTurn)) return 0;
  return difficultyFactor(m, intensity) * impactFactor(m, intensity);
}

/** Catalogue moves the generator may pick (idle and cooldown are special). */
const DANCE_MOVES = MOVES.filter((m) => !m.idle && !m.cooldown);
/** The outro draws from the stretches plus the calm flows of the cooldown file (tai chi, yoga shapes). */
const COOLDOWN_MOVES = MOVES.filter((m) => m.cooldown || (m.file === 'cooldown' && m.level === 'low' && !m.jump && !m.idle));

/** Longest display name a variation keeps (the NOW / NEXT cards fit about this much). */
export const MAX_NAME = 26;
/** Shorter forms of common variation suffixes. */
const SUFFIX_SHORT: Readonly<Record<string, string>> = { 'double time': 'double', 'half time': 'half', 'clap on 4': 'clap', 'hit on 4': 'hit', 'spin out': 'spin', 'alternating': 'alt' };
/** Style words a suffix can lose ("latin open break" -> "open break"). */
const SUFFIX_STYLE_WORDS = new Set(['latin', 'samba', 'bachata', 'salsa', 'disco', 'funk', 'funky', 'kpop', 'k-pop', 'hiphop', 'rock', 'pop', 'bhangra', 'bollywood', 'cha', 'merengue', 'cumbia', 'flamenco', 'aerobic', 'party']);

/**
 * A variation's display name within MAX_NAME characters: "Base · suffix"
 * with a shorter suffix (abbreviated, minus words the base already says or
 * style words), else the base name alone. Catalogue names are kept as written.
 */
export function shortName(name: string): string {
  if (name.length <= MAX_NAME) return name;
  const k = name.indexOf(' · ');
  if (k < 0) return name;
  const base = name.slice(0, k);
  let suf = name.slice(k + 3);
  const fits = (x: string) => base.length + 3 + x.length <= MAX_NAME && x.length > 0;
  if (SUFFIX_SHORT[suf] && fits(SUFFIX_SHORT[suf])) return `${base} · ${SUFFIX_SHORT[suf]}`;
  const baseWords = new Set(base.toLowerCase().split(/[\s-]+/));
  const words = suf.split(' ');
  const kept = words.filter((w) => !baseWords.has(w.toLowerCase()) && !SUFFIX_STYLE_WORDS.has(w.toLowerCase()));
  suf = kept.join(' ');
  if (kept.length && kept.length < words.length && fits(suf)) return `${base} · ${suf}`;
  return base;
}

const SHORT = new Map<Move, Move>();
/** `m`, or a copy with its shortened display name (cached, so identity is stable). */
function withShortName(m: Move): Move {
  if (m.name.length <= MAX_NAME || m.base === m.id) return m;
  let s = SHORT.get(m);
  if (!s) {
    s = { ...m, name: shortName(m.name) };
    SHORT.set(m, s);
  }
  return s;
}

let warmMoves: readonly Move[] | null = null;
let warmNext = 0;

/**
 * Fill the generator's caches ahead of the first routine, for about
 * `budgetMs` per call (idle time on the home screen): the variation pool,
 * then every pickable move's soft weights and speed limit. Only caches that the first
 * routine would otherwise fill itself, so routines are unchanged. True when done.
 */
export function warmGenerator(budgetMs: number): boolean {
  const until = performance.now() + budgetMs;
  if (!warmPool(budgetMs)) return false;
  const moves = (warmMoves ??= [...dancePool(true).moves, ...COOLDOWN_MOVES]);
  while (warmNext < moves.length) {
    const m = moves[warmNext++];
    moveWeights(m);
    moveSpeed(m);
    moveVigour(m);
    if ((warmNext & 15) === 0 && performance.now() >= until) break;
  }
  return warmNext >= moves.length;
}

/** Base moves + variations (variations get a per-level share). */
function dancePool(useVariations: boolean): { moves: readonly Move[]; isVar: Uint8Array } {
  const vars = useVariations ? getPool().variations.map(withShortName) : [];
  const moves = [...DANCE_MOVES, ...vars];
  const isVar = new Uint8Array(moves.length);
  for (let i = DANCE_MOVES.length; i < moves.length; i++) isVar[i] = 1;
  return { moves, isVar };
}

const PART_BIT: Readonly<Record<string, number>> = { arms: 1, legs: 2, torso: 4, hips: 8, jump: 16, turn: 32 };
const POPCOUNT = Uint8Array.from({ length: 64 }, (_, k) => (k & 1) + ((k >> 1) & 1) + ((k >> 2) & 1) + ((k >> 3) & 1) + ((k >> 4) & 1) + ((k >> 5) & 1));
/** A move's body parts as a bit mask (partsOverlap on masks: maskOverlap). */
function partsMask(m: Move): number {
  let b = 0;
  for (const p of m.parts) b |= PART_BIT[p] ?? 0;
  return b;
}
function maskOverlap(a: number, b: number): number {
  const u = POPCOUNT[a | b];
  return u ? POPCOUNT[a & b] / u : 0;
}

function partsOverlap(a: Move, b: Move): number {
  let inter = 0;
  for (const p of a.parts) if (b.parts.includes(p)) inter++;
  const union = a.parts.length + b.parts.length - inter;
  return union ? inter / union : 0;
}

/** How awkward is going from the end of `prev` into the start of `next`? */
export function transitionCost(prev: Pose, next: Pose): number {
  return poseStepCost(prev, next);
}

// ---------------------------------------------------------------------------
// Choreographer: shared unit / phrase logic for map and live planning

/** What the generator knows about one bar of the music. */
export interface BarFeel {
  /** 0..1 intensity, relative within the song. */
  energy: number;
  /** 0..1 bass level, relative within the song. */
  bass: number;
  /** 0..1 how new the bar's groove is (0 = a repeat of the last bars). */
  change: number;
  /** A drop starts on this bar. */
  drop: boolean;
}

/** Groove change assumed when a map has no bar readings (moderately steady). */
export const DEFAULT_CHANGE = 0.4;

export interface PhraseOpts {
  section: SectionType;
  energy: number;
  /** Low-intensity warm-up phrase. */
  warmup?: boolean;
  /** First phrase of a chorus/drop: open with the signature combo. */
  signature?: boolean;
  /** Units the signature combo opens with (default 2; Easy 1). */
  sigUnits?: number;
  /** Cooldown moves only. */
  cooldown?: boolean;
  /** Palette key (default: the section type): sections sharing it reuse the same few moves. */
  memoKey?: string;
  /** Per-bar readings, index-aligned with the phrase's bars (default: flat, from `energy`). */
  feels?: readonly BarFeel[];
  /** Which run of its section type this is (0 = the first verse / chorus ...): motifs develop, choruses intensify. */
  occ?: number;
  /** The last run of its section type (the final chorus). */
  last?: boolean;
  /** Typical target vigour of the whole section run: holds well above it build, well below it break. */
  typical?: number;
}

// ---------------------------------------------------------------------------
// Phrasing: how long a move is held, and which one
//
// A phrase (8 bars; 16 at half time) is cut into holds on its own grid: the
// whole phrase, its halves, or quarters, never below one unit (2 bars; Easy
// 4). Each candidate block is held whole with a seeded probability whose
// log-odds rise with how steady the groove is (low bar `change`), with
// energy (and, a little, in very quiet passages), at a drop and in peak
// sections, and fall when the block's two halves differ in energy; so a
// steady, loud drop holds one move for the whole phrase while a passage that
// keeps switching beats changes every unit or two. A drop always starts a
// new phrase and a new hold.
//
// Which move: the hold's slot in the song's kit (section scripts below). A
// hold well above its section's typical vigour builds, one well below it
// breaks; a drop takes the power moves. Each slot's move is cast leaning on
// the vigour its holds call for (loud, bassy bars and drops favour vigorous
// moves: jumps, big arms, headbangs, within the level's rules; soft bars
// gentle ones; vigourTilt). Recurring moves come back as a variation now and
// then, a later verse has a one-off or two, and long holds switch to a
// variation of the same move half-way, so nothing is a frozen loop.

/** Log-odds of holding a block whole, by level: [blocks of 2 units, blocks of 3+ units (a whole phrase)]. */
const HOLD_BIAS: Readonly<Record<Intensity, readonly [number, number]>> = {
  chill: [0.9, 0.9],
  cardio: [1.4, -0.2],
  sweaty: [0.8, -0.7],
};
/** Log-odds per unit of steadiness (1 - change) above STEADY_MID. */
const HOLD_STEADY_W = 5;
const STEADY_MID = 0.6;
/** Log-odds per unit of the block's target vigour above 0.5 (loud passages hold longer) ... */
const HOLD_ENERGY_W = 1.8;
/** ... and below HOLD_CALM_BELOW (so do quiet, gentle ones). */
const HOLD_CALM_W = 2;
const HOLD_CALM_BELOW = 0.35;
/** Extra log-odds per unit of the song's calm above 0.5 (x2): a ballad holds its moves longer. */
const HOLD_CALM_SONG_W = 1.6;
/** Extra log-odds when the block starts with a drop. */
const HOLD_DROP = 1.2;
/** Extra log-odds by section type. */
const HOLD_SECTION: Readonly<Record<SectionType, number>> = { intro: 0.4, verse: 0, chorus: 0.2, drop: 0.5, outro: 0.6 };
/** Log-odds lost per unit of energy contrast between a block's halves (beyond 0.15). */
const HOLD_CONTRAST_W = 5;
/** Target vigour shift by section type. */
const TARGET_SECTION: Readonly<Record<SectionType, number>> = { intro: -0.1, verse: -0.03, chorus: 0.05, drop: 0.12, outro: -0.2 };
/** Target vigour boost of a hold starting on a drop. */
const TARGET_DROP = 0.15;
/** Strength of the energy -> vigour lean (log weight ratio between the extremes is TILT / 4). */
const VIGOUR_TILT = 8;
/** Target vigour at / above which a hold is loud (it builds), at / below which it is soft (a break). */
const PALETTE_HEAVY = 0.62;
const PALETTE_SOFT = 0.38;
/** How far above / below its section's typical vigour a hold must be to build / break. */
const TIER_MARGIN = 0.12;
/** Chance a hold of a later verse is a one-off move (danced only there). */
const ONE_OFF_P: Record<Intensity, number> = { chill: 0.04, cardio: 0.12, sweaty: 0.2 };
/** Chance a recurring kit move comes back as a variation of itself in a later run of its section. */
const REPEAT_VARIANT_P: Record<Intensity, number> = { chill: 0.1, cardio: 0.3, sweaty: 0.45 };
/** Chance a long hold (a whole phrase) switches to a variation half-way. */
const MID_VARIANT_P: Record<Intensity, number> = { chill: 0.3, cardio: 0.6, sweaty: 0.7 };

/** Weight factor leaning move choice toward the target vigour (1 at a neutral target). */
export function vigourTilt(m: Move, target: number): number {
  return Math.exp(VIGOUR_TILT * (target - 0.5) * (moveVigour(m) - 0.5));
}

const mean = (xs: readonly BarFeel[], g: (f: BarFeel) => number, from = 0, to = xs.length) => {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, from); i < Math.min(xs.length, to); i++) (s += g(xs[i])), n++;
  return n ? s / n : 0;
};

/**
 * How steady the groove is over bars [from, to): 1 - the mean change, leaving
 * out the most changed bar (a fill) when there are 3 or more.
 */
export function steadiness(feels: readonly BarFeel[], from: number, to: number): number {
  const c: number[] = [];
  for (let i = Math.max(0, from); i < Math.min(feels.length, to); i++) c.push(feels[i].change);
  if (c.length === 0) return 1 - DEFAULT_CHANGE;
  c.sort((a, b) => a - b);
  if (c.length >= 3) c.pop();
  return 1 - c.reduce((a, b) => a + b, 0) / c.length;
}

/** Target vigour (0..1) of a stretch of bars. */
export function targetVigour(feels: readonly BarFeel[], section: SectionType, warmup = false): number {
  const e = mean(feels, (f) => f.energy);
  const b = mean(feels, (f) => f.bass);
  let t = 0.6 * e + 0.4 * b + TARGET_SECTION[section] + (feels[0]?.drop ? TARGET_DROP : 0);
  if (warmup) t = Math.min(t, 0.35);
  return Math.min(1, Math.max(0, t));
}

// ---------------------------------------------------------------------------
// The song's kit
//
// A routine is choreographed from a small CAST of moves picked once per song
// (deterministically from the seed, style, tempo, energy and level), each
// with a role, instead of drawing fresh moves hold by hold:
//
//   warm    the warm-up move (gentle)            intro   intro grooves (2)
//   groove  the verse motif (3, Hard 4) + one new move per later verse
//   build   loud verse passages (2)              hook    the chorus hook phrase (3)
//   power   drops (3)                            break   soft passages, a contrast (2)
//
// Section scripts say which role and motif position each hold takes:
//   verse    groove motif A B A C (Hard: A B A C D B D C); verse 2 = verse 1
//            with one position swapped for a new move; loud holds build,
//            soft holds break.
//   chorus   after the song combo, the hook phrase H1 H2 H3 H2, the same every
//            chorus; later choruses intensify H1 (a bigger variation of it),
//            the final chorus H2 as well.
//   drop     power motif P1 P2 P1 P3.
//   intro    the warm-up move, then the intro grooves; outro: cool-down flows.
// A move never follows itself across a hold boundary (a variation or an
// alternate steps in), so the motifs never collapse into a loop.
//
// Each role is cast with the soft weights (style, tempo, level, the vigour
// its passages call for, the section's level mix), plus FLOW: the pose
// distance from the move danced just before it (end pose -> start pose: arms,
// feet, height, facing; transitionCost), and contrast with the moves it plays
// against (a break doesn't use the groove's body parts). Flow and contrast
// are weights among the others, never filters.
//
// Tiers: on a song that opens genre sets, about half of the kit's time is
// genre moves, placed deliberately (GENRE_PRIORITY: the drop's power move
// first, then the hook's third move, the verse motif's C, the second build
// move ...), chosen so that genre moves get GENRE_MIN..GENRE_MAX (aiming at
// GENRE_TARGET) of the danced time; the verse motif's A and the hook's H1
// stay global where the song allows, so the first verse and the choruses
// open on familiar moves. No genre slot carries more than GENRE_SLOT_CAP of
// the genre time when the kit has room (several moves, not one for half of
// it; a big verse slot alternates two, Slot.odd), and a leading sub-style
// takes LEAD_SHARE of the genre beats (leadSubStyle).

type Role = 'warm' | 'intro' | 'groove' | 'build' | 'hook' | 'power' | 'break';

interface Slot {
  key: string;
  role: Role;
  /** Base slot this one is a variation of ('hook.0+' intensifies 'hook.0'). */
  of: string | null;
  /** Section type it is danced in (its level mix). */
  section: SectionType;
  genre: Genre | null;
  /** A thin genre set's slot filled with a move borrowed from a neighbour (borrowPlan). */
  borrow?: boolean;
  /**
   * Every other run of its section (odd `occ`) dances a second slot ('~b') of this genre: a genre slot too
   * big for one accent (GENRE_SLOT_CAP) alternates two moves of its set, and a global slot too big to be a
   * genre accent whole (a short song's verse motif) can still give its later runs to the set.
   */
  odd?: Genre;
  /** Planned beats and target vigour x beats of its odd runs' slot, set apart before its own were shared (spreadGlobal). */
  oddPlan?: readonly [number, number];
  /** Planned beats of its holds in odd runs of its section (what its '~b' slot really dances; exactGroupBeats). */
  oddBeats?: number;
  move: Move | null;
  /** Planned beats and target vigour x beats (map routines). */
  beats: number;
  tSum: number;
}

interface HoldItem {
  kind: 'hold';
  bars: Bar[];
  feels: BarFeel[];
  o: PhraseOpts;
  phraseNo: number;
  phraseEnd: boolean;
  /** Kit slot (null: cool-down, picked per hold). */
  slot: string | null;
  target: number;
}
interface SigItem {
  kind: 'sig';
  bars: Bar[];
  section: SectionType;
  phraseNo: number;
}
type Item = HoldItem | SigItem;

/** Verse motif (indices into the groove slots), by level. */
const VERSE_MOTIF: Readonly<Record<Intensity, readonly number[]>> = { chill: [0, 1, 0, 2], cardio: [0, 1, 2, 0], sweaty: [0, 1, 2, 0, 3, 1, 3, 2] };
/** Chorus hook phrase (indices into the hook slots), by level: Hard has a fourth move. */
const HOOK_MOTIF: Readonly<Record<Intensity, readonly number[]>> = { chill: [0, 1, 2, 0], cardio: [0, 1, 2, 0], sweaty: [0, 1, 2, 3] };
const POWER_MOTIF: Readonly<Record<Intensity, readonly number[]>> = { chill: [0, 1, 0, 2], cardio: [0, 1, 0, 2], sweaty: [0, 1, 2, 0] };
/** Build-ups and breaks: A B A C as well (never a long A B A B). */
const SIDE_MOTIF: readonly number[] = [0, 1, 0, 2];
/** Motif position the n-th later verse swaps for a new move. */
const SWAP_POS: readonly number[] = [3, 1, 2];
/** Slots that become genre accents first (base slots; their variations follow them). */
const GENRE_PRIORITY: readonly string[] = [
  'power.0', 'hook.2', 'groove.2', 'build.1', 'groove.s1', 'hook.3', 'groove.c1', 'groove.t1', 'hook.4', 'build.2', 'break.1', 'break.2', 'power.2', 'groove.s2', 'build.0', 'groove.c2', 'hook.1',
  'groove.3', 'groove.1', 'intro.1', 'power.1', 'break.0', 'groove.s3', 'groove.s4', 'intro.0',
];
/**
 * Most of the genre time aimed at (GENRE_TARGET) one kit slot may carry, so a
 * song's genre part is at least about 1 / GENRE_SLOT_CAP accents (a slot too
 * big for it stays global; the kit itself doesn't grow).
 */
export const GENRE_SLOT_CAP = 0.35;
/** Share of the genre slots a song's leading sub-style takes when other sets are open too (genres.ts SUB_STYLES; leadSubStyle). */
export const LEAD_SHARE = 0.65;

/**
 * The sub-style that leads a song's genre part: the most open sub-style set
 * the level can dance (lyrical, a mood, never leads), when the song opens
 * another set too; null otherwise (the sets split by openness).
 */
export function leadSubStyle(ok: readonly Genre[], openness: ReadonlyMap<Genre, number>): Genre | null {
  if (ok.length < 2) return null;
  let best: Genre | null = null, bw = 0;
  for (const g of ok) {
    if (!isSubStyle(g) || g === 'lyrical') continue;
    const w = openness.get(g) ?? 0;
    if (w > bw) (bw = w), (best = g);
  }
  return best;
}

/**
 * Most of the main sections' danced time one global kit move may carry, by level (spreadGlobal), and how many
 * moves a group spreads over at most. Measured Nov 2026 before it over the saved evaluation samples: the top global
 * move took 29 % of Easy's main sections on average (Ripple Wave 224 beats of one song, 36 %; Knee Lift Airplane
 * 42 %), Medium's 23 %, Hard's 20 %.
 */
export const GLOBAL_MOVE_CAP: Readonly<Record<Intensity, number>> = { chill: 0.2, cardio: 0.18, sweaty: 0.16 };
const GLOBAL_SPREAD_MAX = 3;
/** Exponent on a genre slot's pick weights (1 = as weighted): half the routine comes from a set's few moves. */
const GENRE_FLAT = 0.6;
/** Roles whose over-big genre slots split between two moves of the set (the hook and the power moves keep one identity). */
const SPLIT_ROLES: ReadonlySet<Role> = new Set(['groove', 'build', 'break']);
/** The verse motif's A and the hook's H1: global unless a song can't reach GENRE_MIN without them. */
const MOTIF_ANCHORS = new Set(['groove.0', 'hook.0']);
/** Genre accent slots of live plans (no song plan to measure). */
const LIVE_GENRE_SLOTS = new Set(['power.0', 'hook.2', 'groove.2', 'build.1', 'break.1', 'groove.1', 'hook.1', 'hook.3', 'groove.s1', 'groove.c1', 'groove.t1', 'build.2', 'break.2', 'power.2']);
/** Share of the danced time genre moves get on a song that opens a genre: aim, floor, ceiling. */
export const GENRE_TARGET = 0.5;
export const GENRE_MIN = 0.4;
export const GENRE_MAX = 0.6;
/** Kept for callers: the genre share aimed at. */
export const GENRE_SHARE = GENRE_TARGET;
/** Weight of a transition's pose distance (exp(-FLOW_W * mean cost)). */
const FLOW_W = 1.8;
/** Neighbouring kit moves a cast looks at, each way. */
const FLOW_NEIGHBOURS = 3;
/** Candidates below this share of the best weight skip the flow score (it can only lower them). */
const FLOW_PRUNE = 3e-4;

/** Whether a phrase is of the main sections (not the warm-up, the intro, the outro or the cool-down): the gate's floor applies. */
function mainOf(o: { warmup?: boolean; cooldown?: boolean; section: SectionType }): boolean {
  return !o.warmup && !o.cooldown && o.section !== 'intro' && o.section !== 'outro';
}

export class Choreographer {
  readonly signature: SigStep[];
  /**
   * The song combo as drawn without the coordination limit (the same as `signature` unless the limit replaced a move
   * of it): what the rest of the routine is planned and cast around (budgets, genre share, flow), so a combo the limit
   * changes leaves the moves around it as they were.
   */
  private sigDrawn: SigStep[] = [];
  readonly half: boolean;
  readonly unitBars: number;
  readonly style: SongStyle;
  /** The genres the song opens. */
  readonly genres: ReadonlySet<Genre>;
  /** Song tempo (BPM) the tempo weights use (undefined: no tempo lean). */
  readonly bpm: number | undefined;
  /** Live plans: genre accents by slot name (no song plan to measure). */
  liveGenres = false;
  private rng: () => number;
  private planRng: () => number;
  private intensity: Intensity;
  private lastMove: Move | null = null;
  private lastMirror = false;
  /** The turns danced so far (turnTally): the routine they were counted in, how many of its instances, their sum. */
  private turnOut: MoveInstance[] | null = null;
  private turnSeen = 0;
  private turnSum = 0;
  private pool: readonly Move[];
  /** Per-move static weight: style x tempo x variation share (index-aligned with pool); 0 = never. */
  private base: Float64Array;
  /** levelFactor, vigour and body-part mask of each pool move (index-aligned with pool). */
  private levelF: Float64Array;
  private vig: Float64Array;
  private partsM: Uint8Array;
  /** Calm-toned pool moves (calmToned; index-aligned with pool). */
  private calmT: Uint8Array;
  /** Pick factor of each pool move's tone on this song: its punches (punchTone), novelty (noveltyTone). */
  private toneW: Float64Array;
  private ornaments: { get(base: string): readonly Move[] } | null;
  /** Genre-exclusive moves of genres the song doesn't open (never used). */
  private outside = new Set<Move>();
  /** The song's tone gate (toneGate): no move that fails it is danced, whatever set it comes from (retone). */
  readonly gate: ToneGate;
  /** The random stream of the gate's re-picks only (retone): the main stream draws exactly as without the gate. */
  private toneRng: () => number;
  /** Variations in the pool, by base move id. */
  private varsByBase = new Map<string, Move[]>();
  /** The coordination limit (danceAs) is on, and the random stream of its re-picks only (the main stream draws as without it). */
  private coordOn = true;
  private coordRng: () => number;
  /** The random stream of the Easy hard-move cap's re-picks in the cool-down (choose). */
  private capRng: () => number;
  /** How each picked move is danced with the coordination limit (speed.ts dancedTempoMode), cached. */
  private dmodes = new Map<Move, TempoMode>();
  /** What each move over the limit is danced as (danceAs), the same every time it comes back. */
  private danced = new Map<Move, { move: Move; mult: number }>();
  private formsUsed = new Set<Move>();
  /** Pool index of each pool move id, and the pool moves by footwork and by arm pattern (danceAs's simpler forms). */
  private poolAt: Map<string, number> | null = null;
  private byFoot: Map<string, Move[]> | null = null;
  private byArms: Map<string, Move[]> | null = null;
  /** The limit's order (RoutineOpts.coordinationHalfFirst) and its change log (coordinationLog). */
  private halfFirst = false;
  private coordLog: CoordChange[] | undefined;
  /** In-place 1- and 2-beat moves (a map with no whole bar at all). */
  private gapMoves: Move[] = [];
  private gapW: number[] = [];
  private phraseNo = 0;
  /** The kit: slots by key, and the moves / base moves cast so far. */
  private slots = new Map<string, Slot>();
  private kit = new Set<Move>();
  private kitBases = new Set<string>();
  private kitFeet = new Set<string>();
  /** The section run being planned, and its per-role hold counters. */
  private runKey = '';
  private counters = new Map<string, number>();
  /** Whether a slot comes back as its variation in a given section run. */
  private develop = new Map<string, boolean>();
  private oneOffs = 0;
  /** Slots the plan puts right before / after each slot (flow). */
  private before = new Map<string, Set<string>>();
  private after = new Map<string, Set<string>>();
  /** Open genres that have moves this level can dance, with how strongly the song opens them. */
  private genreOk: Genre[] = [];
  private openness: Map<Genre, number>;
  /** The song's leading sub-style when it opens other sets too (it takes LEAD_SHARE of the genre slots); null = split by openness. */
  private lead: Genre | null = null;
  /** Thin open sets that borrow: the share of their slots, and the borrowed moves' weights (index-aligned with pool). */
  private borrows = new Map<Genre, { share: number; own: number; w: Float64Array }>();
  /** Display name of the song combo (one card). */
  private comboName = '';
  /** How each move is danced on this song at this level (speed.ts), cached. */
  private modes = new Map<Move, TempoMode>();
  /** Song beats per move beat of the song combo (half time when any of its moves needs it). */
  private sigMult = 1;
  /** ... by the tempo modes alone: the song plan (phrases, holds) is laid out as without the coordination limit. */
  private sigPlanMult = 1;
  /** The song's leading Latin dance (danceOf): moves named for it are favoured (NAMED_DANCE). */
  private dance: SubStyle | null;
  /** Most of the danced time jumps may take on this song at this level (jumpCap), and the planned / cast jump beats. */
  readonly jumpCap: number;
  private plannedBeats = 0;
  private jumpBeats = 0;
  /** The song's calm tone for calm-toned moves (calmTone) and its energy (songEnergy). */
  private tone: number;
  readonly energy: number;
  /** Cast weight factor of each pool move for the song's energy at this level (energyFit; index-aligned with pool). */
  private fitW: Float64Array;
  /** Most of the danced time high-intensity moves may take (highCap), and the planned / cast high beats. */
  readonly highCap: number;
  private highBeats = 0;
  /** Easy's planned / cast beats of moves above difficulty 1 (EASY_HARD_CAP). */
  private hardBeats = 0;
  /** ... and the same with odd runs' slots at their exact beats (exactGroupBeats): what the cap is held to. */
  private hardExact = 0;
  /** The genre beats the plan chose (assignGenres), and the beats of borrowed moves cast so far. */
  private genrePlanned = 0;
  private lentBeats = 0;
  /** Share of the usual genre time the open sets carry (genres.ts genreDepth: 1 unless only flavour themes opened them). */
  private depth = 1;

  constructor(seedKey: string, intensity: Intensity, half: boolean, opts: RoutineOpts = {}, bpm?: number) {
    this.intensity = intensity;
    this.half = half;
    this.bpm = bpm;
    this.unitBars = unitBarsFor(intensity, half);
    this.style = opts.style ?? BALANCED_POP;
    const sk = styleKey(this.style);
    const fresh = opts.fresh !== undefined && opts.fresh > 0 ? `|play${opts.fresh}` : '';
    this.rng = mulberry32(hashString(`${seedKey}|${intensity}|${sk}${fresh}`));
    this.planRng = mulberry32(hashString(`${seedKey}|plan|${intensity}|${sk}${fresh}`));
    this.toneRng = mulberry32(hashString(`${seedKey}|tone|${intensity}|${sk}${fresh}`));
    this.coordRng = mulberry32(hashString(`${seedKey}|coord|${intensity}|${sk}${fresh}`));
    this.capRng = mulberry32(hashString(`${seedKey}|cap|${intensity}|${sk}${fresh}`));
    this.coordOn = opts.coordination !== false;
    this.halfFirst = !!opts.coordinationHalfFirst;
    this.coordLog = opts.coordinationLog;
    const useVars = opts.variations !== false;
    const { moves, isVar } = dancePool(useVars);
    this.pool = moves;
    const orn = useVars ? getPool().ornaments : null;
    this.ornaments = orn ? { get: (id: string) => orn.get(id).map(withShortName) } : null;
    const open = styleGenres(this.style);
    this.genres = open;
    this.openness = genreOpenness(this.style, open);
    this.depth = genreDepth(this.style);
    this.tone = calmTone(this.style, open);
    this.energy = opts.energy !== undefined && Number.isFinite(opts.energy) ? Math.min(1, Math.max(0, opts.energy)) : songEnergy(this.style, bpm);
    this.highCap = highCap(this.style, intensity, bpm, this.energy);
    this.gate = opts.toneGate === false ? { ceiling: 1, calm: this.tone } : toneGate(this.style, bpm, this.energy);
    const none = new Map<Genre, number>();
    // Static weight: style x tempo (the tier is the kit's choice), the variations scaled to their share.
    this.base = new Float64Array(moves.length);
    this.levelF = new Float64Array(moves.length);
    this.vig = new Float64Array(moves.length);
    this.partsM = new Uint8Array(moves.length);
    this.calmT = new Uint8Array(moves.length);
    this.toneW = new Float64Array(moves.length);
    this.fitW = new Float64Array(moves.length);
    let mb = 0, mv = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      this.levelF[i] = levelFactor(m, intensity);
      this.vig[i] = moveVigour(m);
      this.partsM[i] = partsMask(m);
      this.calmT[i] = calmToned(m) ? 1 : 0;
      this.toneW[i] = punchTone(m, this.tone) * noveltyTone(m, open);
      this.fitW[i] = energyFit(m, this.energy, intensity, this.mode(m) === 'half');
      if (!genreFits(m, open)) {
        this.outside.add(m);
        continue;
      }
      // Easy keeps to simple variations (base moves stay soft-weighted).
      if (isVar[i] && intensity === 'chill' && m.difficulty > 1) continue;
      this.base[i] = staticWeight(m, this.style, bpm, none, intensity);
      const w = this.base[i] * this.levelF[i];
      if (isVar[i]) mv += w;
      else mb += w;
    }
    const share = VARIATION_SHARE[intensity];
    const vw = mv > 0 ? Math.min(1, (share / (1 - share)) * (mb / mv)) : 0;
    for (let i = 0; i < moves.length; i++) {
      if (!isVar[i]) continue;
      this.base[i] *= vw;
      const m = moves[i];
      if (this.outside.has(m) || this.base[i] <= 0 || levelFactor(m, intensity) <= 0) continue;
      const list = this.varsByBase.get(m.base);
      if (list) list.push(m);
      else this.varsByBase.set(m.base, [m]);
    }
    for (const g of open) if (moves.some((m, i) => m.genre === g && this.base[i] > 0 && this.levelF[i] > 0)) this.genreOk.push(g);
    this.lead = leadSubStyle(this.genreOk, this.openness);
    const plan = opts.borrow !== false && this.genreOk.length ? borrowPlan(this.style, intensity, bpm) : null;
    if (plan?.size) {
      const at = new Map<Move, number>();
      moves.forEach((m, i) => at.set(m, i));
      for (const [g, p] of plan) {
        if (!this.genreOk.includes(g)) continue;
        const w = new Float64Array(moves.length);
        for (const [m, x] of p.moves) {
          const i = at.get(m);
          if (i !== undefined) w[i] = x;
        }
        this.borrows.set(g, { share: p.share, own: p.own, w });
      }
    }
    for (const m of DANCE_MOVES) {
      if (m.beats > 2 || m.travel !== 0 || m.genre || levelFactor(m, intensity) <= 0) continue;
      const w = staticWeight(m, this.style, bpm, none, intensity) * levelFactor(m, intensity) * (m.beats === 1 ? 2 : 1);
      if (!(w > 0)) continue;
      this.gapMoves.push(m);
      this.gapW.push(w);
    }
    // The chorus combo keeps the stable seed (same in 'fresh' mode).
    const genreK = genreScale(this.style, open, intensity, bpm);
    this.dance = danceOf(this.style);
    this.jumpCap = jumpCap(this.style, intensity, bpm, this.energy);
    const sig = pickSignature(mulberry32(hashString(`${seedKey}|sig|${intensity}|${sk}`)), intensity, this.style, open, bpm, genreK, this.jumpCap >= SIG_JUMP_CAP, this.tone, this.energy, this.gate, mulberry32(hashString(`${seedKey}|sig-tone|${intensity}|${sk}`)), this.coordOn, mulberry32(hashString(`${seedKey}|sig-coord|${intensity}|${sk}`)), this.halfFirst, this.coordLog);
    this.signature = sig.steps;
    this.sigDrawn = sig.drawn;
    this.comboName = comboName(this.signature);
    this.sigMult = this.signature.some((x) => this.dmode(x.move) === 'half') ? 2 : 1;
    this.sigPlanMult = this.sigDrawn.some((x) => this.mode(x.move) === 'half') ? 2 : 1;
  }

  /**
   * How a picked move is danced here: its tempo mode (speed limit) with the level's coordination load on top (speed.ts
   * dancedTempoMode: half time, or 'out' when even that is over it); the tempo mode alone with the limit off. Candidate
   * pools and weights use `mode`; this is for the move actually danced (danceAs).
   */
  dmode(m: Move): TempoMode {
    if (!this.coordOn) return this.mode(m);
    let x = this.dmodes.get(m);
    if (!x) this.dmodes.set(m, (x = dancedTempoMode(m, this.bpm, this.intensity)));
    return x;
  }

  /**
   * The coordination limit where a move is danced (fillUnit, filler): the routine is planned, drawn and cast as without
   * the limit, and only a move that would be danced over the level's load is danced otherwise, the same way every time
   * it comes back: a simpler form of it at full time (the same footwork under calmer arms, the same arms over simpler
   * feet: its catalogue move, its variations, any pool move on that footwork or with those arms; the closest one, the
   * most coordination left); else the move at half time; else a simpler form at any speed; else a move of the song's
   * pool from the limit's own random stream (coordRng). Nothing is drawn from the main stream and nothing it plans
   * around changes, so a routine with no move over the limit is exactly the routine drawn without it, and one with
   * such a move differs only where that move is danced. `allow` restricts the replacement (a fill's in-place moves).
   */
  private danceAs(m: Move, allow?: (x: Move) => boolean): { move: Move; mult: number } {
    const mult = this.multOf(m);
    if (!this.coordOn || m.idle || this.dmode(m) === this.mode(m)) return { move: m, mult };
    const hit = allow ? undefined : this.danced.get(m);
    if (hit) return hit;
    const dm = this.dmode(m);
    // Simpler in every way: no harder, no more intense, no jump where it had none (simplerForm), the song's tone (no
    // calm-toned move where it had none on a song without the calm for it).
    const fine = (x: Move) =>
      !x.idle && this.dmode(x) !== 'out' && this.fitsTone(x, false) && LEVEL_RANK[x.level] <= LEVEL_RANK[m.level] && (this.tone > 0 || !calmToned(x) || calmToned(m)) && (!allow || allow(x));
    const as = (x: Move, how: string) => {
      const r = { move: x, mult: this.dmode(x) === 'half' ? 2 : 1 };
      if (x !== m) this.formsUsed.add(x);
      this.coordLog?.push({ from: m.id, to: x.id, how: r.mult === 2 ? `${how}-half` : how });
      if (!allow) this.danced.set(m, r);
      return r;
    };
    // A form the routine doesn't already dance first (the kit's moves, earlier replacements), so variety holds.
    const fresh = (x: Move) => !this.kit.has(x) && !this.formsUsed.has(x);
    if (!this.halfFirst && this.mode(m) === 'full') {
      const ok = (x: Move) => fine(x) && this.mode(x) === 'full' && this.dmode(x) === 'full';
      const full = this.simplerForm(m, (x) => ok(x) && fresh(x), true) ?? this.simplerForm(m, ok, true);
      if (full) return as(full, 'form-full');
    }
    if (dm === 'half' && (!allow || allow(m))) return as(m, 'half');
    const simple = this.simplerForm(m, fine, true);
    if (simple) return as(simple, 'form');
    const list = allow ? this.gapMoves : this.pool;
    const w = list.map((x) => {
      const i = this.poolAt!.get(x.id);
      if (i === undefined || this.base[i] <= 0 || this.levelF[i] <= 0 || this.outside.has(x) || (x.jump && !m.jump) || x.difficulty > m.difficulty || !fine(x)) return 0;
      return this.base[i] * this.levelF[i];
    });
    // Of the same tier (the move's genre set, or global) while there is one.
    const tier = w.map((x, k) => ((list[k].genre ?? null) === (m.genre ?? null) ? x : 0));
    const r = pickWeighted(this.coordRng, list, tier.some((x) => x > 0) ? tier : w);
    if (r) return as(r, 'repick');
    // Nothing passes (never seen): the move at half time if it reads there, else held as the idle groove.
    return dm === 'half' ? as(m, 'half') : as(IDLE_MOVE, 'idle');
  }

  /**
   * A simpler form of `m` in the pool that is `fine` here (danceAs): its catalogue move, or a variation of it sharing
   * its footwork or arms, with less coordination; `wide`: any pool move on the same footwork (calmer arms) or with the
   * same arms (simpler feet). The closest one (the most coordination left) wins.
   */
  private simplerForm(m: Move, fine: (x: Move) => boolean, wide = false): Move | null {
    if (!this.poolAt) {
      this.poolAt = new Map();
      this.byFoot = new Map();
      this.byArms = new Map();
      this.pool.forEach((x, i) => {
        this.poolAt!.set(x.id, i);
        if (x.foot) (this.byFoot!.get(x.foot) ?? this.byFoot!.set(x.foot, []).get(x.foot)!).push(x);
        if (x.arms) (this.byArms!.get(x.arms) ?? this.byArms!.set(x.arms, []).get(x.arms)!).push(x);
      });
    }
    const own = moveCoordination(m).perBeat;
    const cands: Move[] = [];
    const b = m.base !== m.id ? this.poolAt.get(m.base) : undefined;
    if (b !== undefined) cands.push(this.pool[b]);
    for (const v of this.varsByBase.get(m.base) ?? []) if (v !== m && ((m.foot && v.foot === m.foot) || (m.arms && v.arms === m.arms))) cands.push(v);
    if (wide) {
      for (const v of (m.foot ? this.byFoot!.get(m.foot) : null) ?? []) if (v !== m) cands.push(v);
      for (const v of (m.arms ? this.byArms!.get(m.arms) : null) ?? []) if (v !== m) cands.push(v);
    }
    let best: Move | null = null, bc = -1;
    for (const v of cands) {
      const i = this.poolAt.get(v.id);
      if (i === undefined || this.base[i] <= 0 || this.levelF[i] <= 0 || this.outside.has(v) || v.genre !== m.genre || (v.jump && !m.jump) || v.difficulty > m.difficulty) continue;
      const c = moveCoordination(v).perBeat;
      if (c >= own || c <= bc || !fine(v)) continue;
      best = v;
      bc = c;
    }
    return best;
  }

  /** How a move is danced on this song at this level: 'full', 'half' or 'out' (speed.ts moveTempoMode; cached). */
  mode(m: Move): TempoMode {
    let x = this.modes.get(m);
    if (!x) this.modes.set(m, (x = moveTempoMode(m, this.bpm, this.intensity)));
    return x;
  }

  /** Whether a move fits the song's tone here: never too loud; in the main sections (`main`) not below the gate's floor. */
  private fitsTone(m: Move, main: boolean): boolean {
    if (m.idle) return true;
    const a = moveAggression(m);
    if (this.gate.ceiling < 1 && a > this.gate.ceiling + 1e-9) return false;
    return !(main && this.gate.floor && a < this.gate.floor - 1e-9);
  }

  /**
   * The tone gate at a pick: `m` (drawn as without the gate) when it fits the song's tone (fitsTone), else one of
   * `list` that fits, by `weights`, drawn from the gate's own stream (toneRng), or null when none fits. Nothing is
   * drawn from the main stream here, so a routine none of whose picks fails the gate is exactly the routine without
   * it; one that has such a pick changes from it on.
   */
  private retone(m: Move | null, list: readonly Move[], weights: ArrayLike<number> | null, main: boolean): Move | null {
    if (!m || this.fitsTone(m, main)) return m;
    const w = list.map((x, i) => (this.fitsTone(x, main) ? (weights ? weights[i] : 1) : 0));
    return pickWeighted(this.toneRng, list, w);
  }

  /** Song beats per move beat of a move here by its tempo mode (2 at half time): the plan and its draws; the coordination limit may dance it otherwise (danceAs). */
  multOf(m: Move): number {
    return this.mode(m) === 'half' ? 2 : 1;
  }

  /** Bars per unit of the song combo (twice as many when it is danced at half time). */
  private sigUnitBars(mult = this.sigMult): number {
    return mult === 2 && !this.half ? this.unitBars * 2 : this.unitBars;
  }

  /** Bars per unit of a move: a half-time move gets twice as many (its repeats are twice as long), unless the count is already halved. */
  private unitBarsOf(m: Move): number {
    return this.multOf(m) === 2 && !this.half ? this.unitBars * 2 : this.unitBars;
  }

  /** Whether the song combo is the song's curated signature nod (outside the tier accounting). */
  get nodCombo(): boolean {
    const ids = new Set(this.style.signature ?? []);
    return this.sigDrawn.length > 0 && this.sigDrawn.every((s) => ids.has(s.move.id));
  }

  /** Plan and dance one phrase at once (live plans). */
  phrase(out: MoveInstance[], bars: readonly Bar[], o: PhraseOpts): void {
    for (const it of this.plan(bars, o)) this.emit(out, it);
  }

  /**
   * Plan one phrase (contiguous bars): the signature combo first when asked,
   * then holds on the phrase's own grid (planHolds), each given its kit slot
   * by the section's script. Nothing is danced yet (emit).
   */
  plan(bars: readonly Bar[], o: PhraseOpts): Item[] {
    const items: Item[] = [];
    if (bars.length === 0) return items;
    const unitBars = this.unitBars;
    const phraseNo = this.phraseNo++;
    const flat: BarFeel = { energy: o.energy, bass: o.energy, change: DEFAULT_CHANGE, drop: false };
    const feels = o.feels && o.feels.length === bars.length ? o.feels : bars.map(() => flat);
    const run = `${o.memoKey ?? o.section}|${o.occ ?? 0}`;
    if (run !== this.runKey) {
      this.runKey = run;
      this.counters.clear();
    }
    let from = 0;
    if (o.signature && this.sigDrawn.length) {
      let take = Math.min(bars.length, Math.max(1, o.sigUnits ?? (this.intensity === 'chill' ? 1 : 2)) * this.sigUnitBars(this.sigPlanMult));
      if (bars.length - take < unitBars) take = bars.length;
      items.push({ kind: 'sig', bars: bars.slice(0, take), section: o.section, phraseNo });
      // The combo's jumps count against the song's jump budget.
      const sb = barsEnd(bars.slice(0, take)) - bars[0].start;
      this.plannedBeats += sb;
      this.jumpBeats += sb * this.sigShare((m) => m.jump);
      this.highBeats += sb * this.sigShare((m) => m.level === 'high');
      this.hardBeats += sb * this.sigShare((m) => m.difficulty > 1);
      this.hardExact += sb * this.sigShare((m) => m.difficulty > 1);
      from = take;
    }
    if (from >= bars.length) return items;
    const calm = !!(o.warmup || o.cooldown);
    for (const h of this.planHolds(feels, from, o)) {
      const hb = bars.slice(h.a, h.a + h.len);
      const hf = feels.slice(h.a, h.a + h.len);
      const target = targetVigour(hf, o.section, o.warmup);
      const drop = hf[0]?.drop ?? false;
      const t = drop ? Math.min(1, target + TARGET_DROP) : target;
      // Loud / soft relative to the section's own typical level (most of a loud song's verse is just the verse).
      const typ = o.typical;
      const heavy = typ === undefined ? t >= PALETTE_HEAVY : t >= Math.max(PALETTE_HEAVY, typ + TIER_MARGIN);
      const soft = typ === undefined ? t <= PALETTE_SOFT : t <= Math.min(PALETTE_SOFT, typ - TIER_MARGIN) || t <= PALETTE_SOFT - 0.15;
      const tier = heavy ? 'heavy' : soft ? 'soft' : 'mid';
      const slot = o.cooldown ? null : this.slotFor(o, tier, drop);
      const holdBeats = barsEnd(hb) - hb[0].start;
      if (!o.cooldown) this.plannedBeats += holdBeats;
      if (slot) {
        const s = this.slot(slot, o);
        s.beats += holdBeats;
        s.tSum += t * holdBeats;
        if ((o.occ ?? 0) % 2 === 1) s.oddBeats = (s.oddBeats ?? 0) + holdBeats;
      }
      items.push({ kind: 'hold', bars: hb, feels: hf, o, phraseNo, phraseEnd: h.a + h.len === bars.length && !calm, slot, target: t });
    }
    return items;
  }

  /** The kit slot of the next hold of the current section run (the section scripts above). */
  private slotFor(o: PhraseOpts, tier: 'soft' | 'mid' | 'heavy', drop: boolean): string {
    const k = this.scriptSlot(o, tier, drop);
    // Now and then a later verse hold is a one-off: a move danced only there (choruses keep their hook).
    if ((o.occ ?? 0) >= 1 && o.section === 'verse' && !o.warmup && !k.endsWith('+') && k !== 'groove.0' && this.planRng() < ONE_OFF_P[this.intensity]) return `${k.slice(0, k.indexOf('.'))}.o${this.oneOffs++}`;
    // In a later run of its section, a recurring move may come back as a variation of itself, decided once per run.
    const occ = o.occ ?? 0;
    if (occ < 1 || k.endsWith('+') || k.includes('.s') || k.startsWith('warm') || k.startsWith('intro')) return k;
    const dk = `${k}@${o.memoKey ?? o.section}|${occ}`;
    let d = this.develop.get(dk);
    if (d === undefined) this.develop.set(dk, (d = this.planRng() < REPEAT_VARIANT_P[this.intensity]));
    return d ? `${k}+` : k;
  }

  private scriptSlot(o: PhraseOpts, tier: 'soft' | 'mid' | 'heavy', drop: boolean): string {
    const next = (k: string) => {
      const n = this.counters.get(k) ?? 0;
      this.counters.set(k, n + 1);
      return n;
    };
    const occ = o.occ ?? 0;
    if (o.warmup) return `warm.${SIDE_MOTIF[next('warm') % SIDE_MOTIF.length]}`;
    if (o.section === 'intro') return `intro.${SIDE_MOTIF[next('intro') % SIDE_MOTIF.length]}`;
    // A motif's second time round in the same section develops: its first move as a variation, its last a new move.
    if (o.section === 'drop' || drop) {
      const motif = POWER_MOTIF[this.intensity];
      const j = next('power');
      const p = motif[j % motif.length];
      return j >= motif.length && p === 0 ? 'power.0+' : `power.${p}`;
    }
    if (o.section === 'chorus') {
      const motif = HOOK_MOTIF[this.intensity];
      const j = next('hook');
      const h = motif[j % motif.length];
      const again = j >= motif.length;
      if (h === 0 && (occ >= 1 || again)) return 'hook.0+';
      if (h === 1 && occ >= 2 && o.last) return 'hook.1+';
      if (h === 1 && again) return 'hook.4';
      return `hook.${h}`;
    }
    if (o.section === 'outro') return `intro.${SIDE_MOTIF[next('intro') % SIDE_MOTIF.length]}`;
    // Verse.
    if (tier === 'soft') return `break.${SIDE_MOTIF[(next('break') + occ) % SIDE_MOTIF.length]}`;
    if (tier === 'heavy') return `build.${SIDE_MOTIF[next('build') % SIDE_MOTIF.length]}`;
    const motif = VERSE_MOTIF[this.intensity];
    const j = next('groove');
    const pos = j % motif.length;
    if (occ >= 1 && pos === SWAP_POS[(occ - 1) % SWAP_POS.length] % motif.length) return `groove.s${occ}`;
    // Hard: a second swap in the motif's second half.
    if (occ >= 1 && motif.length > 4 && pos === 4 + (SWAP_POS[(occ - 1) % SWAP_POS.length] % 4)) return `groove.t${occ}`;
    const g = motif[pos];
    if (j >= motif.length) {
      if (g === 0) return 'groove.0+';
      if (pos === motif.length - 1) return `groove.c${Math.floor(j / motif.length)}`;
    }
    return `groove.${g}`;
  }

  private slot(key: string, o: PhraseOpts): Slot {
    let s = this.slots.get(key);
    if (!s) {
      const plus = key.endsWith('+');
      const role = key.slice(0, key.indexOf('.')) as Role;
      s = { key, role, of: plus ? key.slice(0, -1) : null, section: o.warmup ? 'intro' : o.section, genre: null, move: null, beats: 0, tSum: 0 };
      if (s.of) {
        const b = this.slot(s.of, o);
        s.genre = b.genre;
        s.borrow = b.borrow;
      } else if (this.liveGenres && LIVE_GENRE_SLOTS.has(key) && (this.depth >= 1 || this.planRng() < this.depth)) {
        s.genre = this.pickGenre();
        // Live plans can't measure the song: each thin-set slot borrows with its share's chance.
        const bp = s.genre ? this.borrows.get(s.genre) : undefined;
        if (bp) s.borrow = this.planRng() < bp.share;
      }
      this.slots.set(key, s);
    }
    return s;
  }

  private pickGenre(): Genre | null {
    if (!this.genreOk.length) return null;
    const w = this.genreOk.map((g) => this.openness.get(g) ?? 1);
    const lead = this.lead;
    if (lead) {
      // The leading sub-style takes LEAD_SHARE of the picks, the others the rest by openness.
      const i = this.genreOk.indexOf(lead);
      const rest = w.reduce((t, x, j) => (j === i ? t : t + x), 0);
      w[i] = (LEAD_SHARE / (1 - LEAD_SHARE)) * rest;
    }
    return pickWeighted(this.planRng, this.genreOk, w);
  }

  /**
   * Choose the kit's genre accents for a whole planned song: slots in
   * GENRE_PRIORITY order (with their variations) until genre moves have about
   * GENRE_TARGET of the danced time, never above GENRE_MAX, and at least
   * GENRE_MIN when the plan allows it. The song combo counts with its moves'
   * tiers, a curated signature nod not at all.
   */
  /** Remember which slots the plan puts next to each other (flow when casting). */
  link(items: readonly Item[]): void {
    const keyOf = (it: Item) => (it.kind === 'sig' ? 'SIG' : it.slot);
    for (let k = 1; k < items.length; k++) {
      const a = keyOf(items[k - 1]);
      const b = keyOf(items[k]);
      if (!a || !b || a === b) continue;
      const base = (x: string) => (x === 'SIG' ? x : (this.slots.get(x)?.of ?? x));
      const A = base(a), B = base(b);
      if (A === B) continue;
      if (!this.after.has(A)) this.after.set(A, new Set());
      if (!this.before.has(B)) this.before.set(B, new Set());
      this.after.get(A)!.add(B);
      this.before.get(B)!.add(A);
    }
  }

  assignGenres(items: readonly Item[]): void {
    if (!this.genreOk.length) return;
    const nod = this.nodCombo;
    let total = 0;
    let cur = 0;
    // The combo counts as tierBeats counts it: its curated nod steps are the song's own, in no tier.
    const nodIds = new Set(this.style.signature ?? []);
    const sigBeats = this.sigDrawn.reduce((t, s) => t + s.move.beats, 0);
    const sigCounted = sigBeats ? this.sigDrawn.reduce((t, s) => t + (nodIds.has(s.move.id) ? 0 : s.move.beats), 0) / sigBeats : 0;
    const sigGenre = sigBeats ? this.sigDrawn.reduce((t, s) => t + (s.move.genre && !nodIds.has(s.move.id) ? s.move.beats : 0), 0) / sigBeats : 0;
    const groups = new Map<string, number>();
    /** Beats of each group in the odd runs of its section (a slot's later runs alone: '<key>@odd'). */
    const odd = new Map<string, number>();
    for (const it of items) {
      const beats = barsEnd(it.bars) - it.bars[0].start;
      if (it.kind === 'sig') {
        if (nod) continue;
        total += beats * sigCounted;
        cur += beats * sigGenre;
        continue;
      }
      if (!it.slot) continue;
      total += beats;
      const k = this.slots.get(it.slot)!.of ?? it.slot;
      groups.set(k, (groups.get(k) ?? 0) + beats);
      if ((it.o.occ ?? 0) % 2 === 1) odd.set(k, (odd.get(k) ?? 0) + beats);
    }
    if (total <= 0) return;
    // Sets opened only by a flavour theme carry that share of the usual genre time (genreDepth).
    const target = GENRE_TARGET * this.depth;
    const minG = GENRE_MIN * this.depth;
    const maxG = GENRE_MAX * this.depth;
    // A selection of genre slots: GENRE_PRIORITY order until GENRE_TARGET, no slot above `cap`; with a
    // cap, then the other slots that fit it, smallest first (verse swaps, one-offs, side slots), never
    // the verse motif's A or the hook's H1 (verses and choruses are carried by global moves).
    const select = (cap: number) => {
      const left = new Map(groups);
      const keys: string[] = [];
      const kb = new Map<string, number>();
      let c = cur;
      const add = (k: string) => {
        const b = left.get(k)!;
        keys.push(k);
        kb.set(k, b);
        c += b;
        left.delete(k);
      };
      for (const k of GENRE_PRIORITY) {
        if (c >= target * total) break;
        const b = left.get(k);
        if (b !== undefined && b <= cap && c + b <= maxG * total) add(k);
      }
      if (cap < Infinity && c < target * total) {
        const rest = [...left.entries()].filter(([k, b]) => !k.startsWith('warm') && !MOTIF_ANCHORS.has(k) && b <= cap).sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1));
        for (const [k, b] of rest) {
          if (c >= target * total) break;
          if (c + b <= maxG * total) add(k);
        }
      }
      return { left, keys, kb, c };
    };
    // No one slot carries more than GENRE_SLOT_CAP of the genre time aimed at, so it spreads over
    // several accents (Easy's few, long slots made one genre move half a song's genre time) - when
    // the song's kit has room for that (the capped selection reaches GENRE_MIN); else as before.
    let sel = select(GENRE_SLOT_CAP * target * total);
    if (sel.c < minG * total) sel = select(Infinity);
    groups.clear();
    for (const [k, b] of sel.left) groups.set(k, b);
    const chosen = sel.keys;
    const chosenBeats = sel.kb;
    cur = sel.c;
    this.genrePlanned = cur;
    const take = (k: string) => {
      chosen.push(k);
      chosenBeats.set(k, groups.get(k)!);
      cur += groups.get(k)!;
      groups.delete(k);
    };
    if (cur < minG * total) {
      // Last resort, smallest first, the motif anchors last; a slot too big whole may give the set its odd runs.
      const rest = [...groups.entries()].filter(([k]) => !k.startsWith('warm')).sort((a, b) => +MOTIF_ANCHORS.has(a[0]) - +MOTIF_ANCHORS.has(b[0]) || a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
      for (const [k, b] of rest) {
        if (cur >= minG * total) break;
        if (cur + b <= maxG * total) take(k);
        else if ((odd.get(k) ?? 0) > 0 && cur + odd.get(k)! <= maxG * total) {
          groups.set(`${k}@odd`, odd.get(k)!);
          groups.delete(k);
          take(`${k}@odd`);
        }
      }
      this.genrePlanned = cur;
    }
    const genreOf = new Map<string, Genre | null>();
    const lead = this.lead;
    // With a leading sub-style: each slot (priority order) goes to the open set furthest below its
    // share of the chosen beats (the lead LEAD_SHARE, the others the rest by openness).
    const want = new Map<Genre, number>();
    const got = new Map<Genre, number>();
    if (lead) {
      const all = chosen.reduce((t, k) => t + chosenBeats.get(k)!, 0);
      let rest = 0;
      for (const g of this.genreOk) if (g !== lead) rest += this.openness.get(g) ?? 1;
      for (const g of this.genreOk) want.set(g, all * (g === lead ? LEAD_SHARE : ((1 - LEAD_SHARE) * (this.openness.get(g) ?? 1)) / rest));
    }
    for (const k of chosen) {
      let g: Genre | null;
      if (lead) {
        g = null;
        let best = -Infinity;
        for (const x of this.genreOk) {
          // Beats still owed to the set; a little noise so equal filling sets alternate song to song.
          const d = want.get(x)! - (got.get(x) ?? 0) + 1e-3 * this.planRng();
          if (d > best) (best = d), (g = x);
        }
        got.set(g!, (got.get(g!) ?? 0) + chosenBeats.get(k)!);
      } else g = this.pickGenre();
      genreOf.set(k, g);
      this.setGenre(k, g);
    }
    if (this.borrows.size) this.assignBorrowing(chosen, genreOf, chosenBeats);
    // A verse, build or break slot carrying more than its share of the genre time (Easy's few, long slots) splits:
    // its later runs alternate with a second move of its set, so one genre move doesn't stand for the style.
    const cap = GENRE_SLOT_CAP * target * total;
    for (const s of this.slots.values()) if (s.genre && !s.of && SPLIT_ROLES.has(s.role) && s.beats > cap) s.odd = s.genre;
  }

  /**
   * Which of a thin set's accent slots borrow: in a random order, each with
   * the chance that brings the set's expected borrowed beats to its share
   * (borrowPlan), while all borrowed beats stay within BORROW_MAX of the
   * song's genre beats (at most half: a song whose only genre slot belongs
   * to the thin set keeps it).
   */
  private assignBorrowing(chosen: readonly string[], genreOf: ReadonlyMap<string, Genre | null>, beats: ReadonlyMap<string, number>): void {
    let all = chosen.reduce((t, k) => t + (beats.get(k) ?? 0), 0);
    let lent = 0;
    const lentKeys: string[] = [];
    const setSlot = (k: string, f: (s: Slot) => void) => {
      for (const s of this.slots.values()) if (s.key === k || s.of === k) f(s);
    };
    for (const [g, bp] of this.borrows) {
      // A slot's odd runs ('@odd') dance the set's own moves (never borrowed).
      const keys = chosen.filter((k) => genreOf.get(k) === g && !k.endsWith('@odd'));
      if (!keys.length) continue;
      const total = keys.reduce((t, k) => t + (beats.get(k) ?? 0), 0);
      // Fisher-Yates on the plan's random stream.
      for (let i = keys.length - 1; i > 0; i--) {
        const j = Math.floor(this.planRng() * (i + 1));
        [keys[i], keys[j]] = [keys[j], keys[i]];
      }
      const target = bp.share * total;
      let cur = 0;
      const borrowed = new Set<string>();
      for (const k of keys) {
        const b = beats.get(k) ?? 0;
        if (b <= 0 || cur >= target - 1e-9 || lent + b > BORROW_MAX * all + 1e-9) continue;
        if (this.planRng() >= Math.min(1, (target - cur) / b)) continue;
        cur += b;
        lent += b;
        borrowed.add(k);
        lentKeys.push(k);
        setSlot(k, (s) => (s.borrow = true));
      }
      // The set can fill only as many of its plain slots as it has moves (a kit never casts a move twice: the
      // rest would fall to global moves when cast): release those now, the largest kept, so what is lent stays
      // a minority of what the song really dances of its genre.
      const plain = keys.filter((k) => !borrowed.has(k)).sort((x, y) => (beats.get(y) ?? 0) - (beats.get(x) ?? 0) || (x < y ? -1 : 1));
      for (const k of plain.slice(Math.max(1, bp.own))) {
        all -= beats.get(k) ?? 0;
        setSlot(k, (s) => (s.genre = null));
      }
    }
    // ... and give back borrowed slots, smallest first, while they are more than BORROW_MAX of it.
    lentKeys.sort((x, y) => (beats.get(x) ?? 0) - (beats.get(y) ?? 0) || (x < y ? -1 : 1));
    for (const k of lentKeys) {
      if (lent <= BORROW_MAX * all + 1e-9) break;
      const b = beats.get(k) ?? 0;
      lent -= b;
      all -= b;
      setSlot(k, (s) => {
        s.borrow = false;
        s.genre = null;
      });
    }
  }

  /** Dance one planned item. */
  emit(out: MoveInstance[], it: Item): void {
    if (it.kind === 'sig') {
      for (const ub of this.units(it.bars, this.sigUnitBars())) this.fillSig(out, ub[0].start, barsEnd(ub), it.section, it.phraseNo);
      return;
    }
    const move = it.slot ? this.moveFor(it) : this.choose(it.o, null, it.target, barsEnd(it.bars) - it.bars[0].start);
    this.emitHold(out, it.bars, move, it.o, it.phraseNo, it.phraseEnd);
  }

  /**
   * No one global move carries more than GLOBAL_MOVE_CAP of the main sections (verses, choruses, drops and the
   * combo; not the warm-up, the intro or the outro): a global slot group (a slot and its variations) planned for
   * more hands some of its holds to one or two further moves of its role ('~s1', '~s2'), and their planned time
   * moves with them (the jump and high budgets stay exact). Easy's verse motif A or chorus hook H1 (half of every
   * verse / chorus) no longer makes one filler a third of a song.
   * Genre slots have their own rule (GENRE_SLOT_CAP). Before link (the flow neighbours) and after assignGenres.
   */
  spreadGlobal(items: readonly Item[]): void {
    let total = 0;
    const group = new Map<string, HoldItem[]>();
    for (const it of items) {
      const beats = barsEnd(it.bars) - it.bars[0].start;
      if (it.kind === 'sig') {
        total += beats;
        continue;
      }
      if (!it.slot || it.o.warmup || it.o.cooldown || it.o.section === 'intro' || it.o.section === 'outro') continue;
      total += beats;
      const s = this.slots.get(it.slot)!;
      const key = s.of ?? s.key;
      const base = this.slots.get(key);
      // A slot's odd runs that dance a genre move (Slot.odd) are not its global time.
      if (!base || base.genre || key.includes('~') || (base.odd && (it.o.occ ?? 0) % 2 === 1)) continue;
      const list = group.get(key);
      if (list) list.push(it);
      else group.set(key, [it]);
    }
    const cap = GLOBAL_MOVE_CAP[this.intensity] * total;
    if (cap <= 0) return;
    const len = (it: Item) => barsEnd(it.bars) - it.bars[0].start;
    for (const [key, holds] of group) {
      const b = holds.reduce((t, it) => t + len(it), 0);
      if (b <= cap) continue;
      // The same way in every run of its section, so the motif stays a motif and every verse (chorus) is danced
      // alike: the k-th hold of the group in its run takes member k mod n (verse A B A C -> A B A' C every verse;
      // the hook H1 H2 H3 H1 -> H1 H2 H3 H1' every chorus). A group danced once per run (one long hold a verse) is
      // spread only on Easy, whose 4- and 8-bar holds make it the hog, and only a verse group (groove, build,
      // break): its runs take turns, and when that still leaves one move over the cap (a short song of a few long
      // holds), each hold goes to the move with the least time so far. The hook and the power moves keep the same
      // phrase every time, and Medium and Hard verses keep their motif verse to verse.
      const runOf = (it: HoldItem) => `${it.o.memoKey ?? it.o.section}|${it.o.occ ?? 0}`;
      const perRun = new Map<string, number>();
      for (const it of holds) perRun.set(runOf(it), (perRun.get(runOf(it)) ?? 0) + 1);
      const base = this.slots.get(key)!;
      const across = this.intensity === 'chill' && SPLIT_ROLES.has(base.role);
      const once = Math.max(...perRun.values()) < 2;
      // The slot's own move keeps two holds at least (it comes back).
      const n = Math.min(GLOBAL_SPREAD_MAX, Math.ceil(b / cap), across ? holds.length - 1 : Math.max(...perRun.values()));
      if (n < 2 || (once && !across) || (!across && perRun.size < 2 && holds.length <= n)) continue;
      // The odd runs' slot is planned from the base's whole time (oddOf): keep that estimate.
      if (base.odd) base.oddPlan = [base.beats / 2, base.tSum / 2];
      const members: Slot[] = [base];
      for (let k = 1; k < n; k++) {
        const sk = `${key}~s${k}`;
        const x: Slot = { key: sk, role: base.role, of: null, section: base.section, genre: null, move: null, beats: 0, tSum: 0 };
        this.slots.set(sk, x);
        members.push(x);
      }
      const runs = [...perRun.keys()];
      const seen = new Map<string, number>();
      const byRun = holds.map((it) => {
        const r = runOf(it);
        const k = seen.get(r) ?? 0;
        seen.set(r, k + 1);
        return (once ? runs.indexOf(r) : k) % n;
      });
      const got = members.map(() => 0);
      let baseHolds = 0;
      const least = holds.map((it) => {
        let j = 0;
        if (baseHolds >= 2) for (let k = 1; k < n; k++) if (got[k] < got[j]) j = k;
        if (j === 0) baseHolds++;
        got[j] += len(it);
        return j;
      });
      const most = (as: readonly number[]) => Math.max(...members.map((_, j) => holds.reduce((t, it, h) => t + (as[h] === j ? len(it) : 0), 0)));
      const pick = across && most(byRun) > cap + 1e-9 && most(least) < most(byRun) ? least : byRun;
      for (let h = 0; h < holds.length; h++) {
        const it = holds[h];
        const j = pick[h];
        const hb = len(it);
        if (j === 0) continue;
        const from = this.slots.get(it.slot!)!;
        from.beats -= hb;
        from.tSum -= it.target * hb;
        members[j].beats += hb;
        members[j].tSum += it.target * hb;
        if ((it.o.occ ?? 0) % 2 === 1) from.oddBeats = (from.oddBeats ?? 0) - hb;
        it.slot = members[j].key;
      }
    }
  }

  /** The kit move for a hold (cast on first use); never the move just danced (an alternate instead). */
  private moveFor(it: HoldItem): Move {
    let s = this.slots.get(it.slot!)!;
    if (s.odd && (it.o.occ ?? 0) % 2 === 1) s = this.oddOf(s, it);
    if (!s.move) s.move = this.cast(s, it);
    const prev = this.lastMove;
    let m = s.move;
    if (prev && m.base === prev.base) {
      // The same move again across a hold boundary (a section run ending where the next one starts): an alternate of the same role.
      const alt = this.slot(`${s.key}~alt`, it.o);
      alt.role = s.role;
      alt.genre = s.genre;
      alt.borrow = s.borrow;
      if (!alt.beats) alt.beats = barsEnd(it.bars) - it.bars[0].start;
      if (!alt.move || alt.move.base === prev.base) alt.move = this.cast(alt, it);
      m = alt.move;
    }
    return m;
  }

  /** A slot's genre ('<key>@odd': the genre of its odd runs), on it and its variations. */
  private setGenre(k: string, g: Genre | null): void {
    const odd = k.endsWith('@odd');
    const base = odd ? k.slice(0, -4) : k;
    for (const s of this.slots.values()) {
      if (s.key !== base && s.of !== base) continue;
      if (odd) s.odd = g ?? undefined;
      else s.genre = g;
    }
  }

  /** The slot an odd run of a slot's section dances ('~b', of its `odd` genre; cast on first use: the slot's own move when the set has nothing left). */
  private oddOf(s: Slot, it: HoldItem): Slot {
    const base = s.of ? this.slots.get(s.of)! : s;
    if (!base.move) base.move = this.cast(base, it);
    const key = `${base.key}~b`;
    let b = this.slots.get(key);
    if (!b) {
      const same = base.odd === base.genre;
      b = { key, role: base.role, of: null, section: base.section, genre: base.odd ?? null, ...(same && base.borrow ? { borrow: true } : {}), move: null, beats: base.oddPlan?.[0] ?? base.beats / 2, tSum: base.oddPlan?.[1] ?? base.tSum / 2 };
      this.slots.set(key, b);
      b.move = this.cast(b, it);
      if (!b.genre) b.move = base.move;
    }
    return b;
  }

  /** Cast a kit slot: a variation of its base slot, or a fresh weighted pick for its role. */
  private cast(s: Slot, it: HoldItem): Move {
    if (s.of) {
      const b = this.slots.get(s.of)!;
      if (!b.move) b.move = this.cast(b, it);
      const v = this.intensified(b.move, it.o);
      if (v) this.kit.add(v);
      return v ?? b.move;
    }
    const o = it.o;
    const t0 = s.beats > 0 ? s.tSum / s.beats : it.target;
    const target = s.role === 'power' ? Math.max(t0, 0.7) : s.role === 'break' || s.role === 'warm' ? Math.min(t0, 0.35) : t0;
    const lw = energyLean(levelWeights(s.role === 'warm' ? 'warmup' : s.section, this.intensity, target), this.energy);
    // Moves it plays against: a break and the hook contrast with the verse motif, the motif's moves with its first.
    const against: Move[] = [];
    const add = (k: string) => {
      const m = this.slots.get(k)?.move;
      if (m) against.push(m);
    };
    if (s.role === 'break' || s.role === 'hook') for (let n = 0; n < 4; n++) add(`groove.${n}`);
    if (s.role === 'groove' && s.key !== 'groove.0') add('groove.0');
    if (s.role === 'power') add('hook.0');
    const calm = s.role === 'warm' || s.role === 'intro';
    const develops = s.key === 'groove.0' || s.key === 'hook.0' || s.key === 'hook.1';
    const prev = this.lastMove;
    const prevPose = prev ? lastKeyPose(prev, this.lastMirror) : null;
    const tilt = s.role !== 'warm';
    const pool = this.pool;
    // The poses it must join: end poses of the slots planned before it, start poses of those after it.
    const ins: Pose[] = [];
    const outs: Pose[] = [];
    for (const k of this.before.get(s.key) ?? []) {
      const m = k === 'SIG' ? this.sigDrawn[this.sigDrawn.length - 1]?.move : this.slots.get(k)?.move;
      if (m && m !== prev && ins.length < FLOW_NEIGHBOURS) ins.push(lastKeyPose(m, false));
    }
    for (const k of this.after.get(s.key) ?? []) {
      const m = k === 'SIG' ? this.sigDrawn[0]?.move : this.slots.get(k)?.move;
      if (m && outs.length < FLOW_NEIGHBOURS) outs.push(keysOf(m, false)[0].pose);
    }
    const againstM = against.map(partsMask);
    const prevM = prev && !prev.idle ? partsMask(prev) : -1;
    const tiltK = VIGOUR_TILT * (target - 0.5);
    // The jump budget (jumpCap): a jump only while this slot's planned time (with its variations') still fits in it.
    const groupBeats = this.groupBeats(s);
    const jumpsOk = this.jumpRoom(groupBeats);
    // ... and the high-intensity budget (highCap) likewise; a genre slot may overrun it rather than go global.
    const highOk = this.highRoom(groupBeats);
    // Easy keeps to simple moves (EASY_HARD_CAP; a genre slot a little more, its set's simple moves first, else it goes
    // global); a thin set (one that borrows) keeps what it has, as its plan counts on (borrowPlan), up to EASY_HARD_CAP_THIN.
    const hardOk = (cap: number) => this.intensity !== 'chill' || this.hardBeats + groupBeats <= cap * this.plannedBeats + 1e-9;
    const hardFree = hardOk(EASY_HARD_CAP), hardGenre = hardOk(EASY_HARD_CAP_GENRE), hardThin = hardOk(EASY_HARD_CAP_THIN);
    // Calm-toned moves: a minor choice in the warm-up of a song without the calm for them, the main choice on a calm
    // one; in the main sections only as far as the song is calm (calmTone).
    const toneK = calm ? WARM_TONE + (WARM_TONE_CALM - WARM_TONE) * this.tone : this.tone;
    const dance = this.dance;
    // A genre's own moves, or (`lent`) the moves its slot borrows, weighted by their fit.
    const pick = (genre: Genre | null, lent?: Float64Array, budget = true, rng = this.rng, simple = false): Move | null => {
      const w = new Float64Array(pool.length);
      let max = 0;
      for (let i = 0; i < pool.length; i++) {
        const m = pool[i];
        let x = lent ? lent[i] : this.base[i];
        if (x <= 0 || m === prev) continue;
        if (!lent && (genre ? m.genre !== genre : !!m.genre)) continue;
        if (this.kit.has(m)) continue;
        if (m.jump && !jumpsOk) continue;
        if (budget && m.level === 'high' && !highOk) continue;
        if (m.difficulty > 1 && (simple || !(genre ? hardGenre || (this.borrows.has(genre) && hardThin) : hardFree))) continue;
        x *= lw[m.level] * this.levelF[i];
        if (x <= 0) continue;
        if (dance && namedSets(m).includes(dance)) x *= NAMED_DANCE;
        if (this.kitBases.has(m.base)) x *= 0.001;
        // ... and moves on the same footwork as one already cast look alike (three jazz walks).
        if (m.foot && this.kitFeet.has(m.foot)) x *= 0.3;
        // Moves that develop later (the motif's A, the hook's H1 / H2) start from a base move, so a variation can intensify them.
        if (develops && m.base !== m.id) x *= 0.1;
        if (this.calmT[i]) {
          x *= toneK;
          if (x <= 0) continue;
        }
        x *= this.toneW[i];
        // The song's energy: a genre slot's lean is applied after its flattening (below), at full strength.
        if (!genre) x *= this.fitW[i];
        const pm = this.partsM[i];
        for (const a of againstM) x *= 1 - 0.5 * maskOverlap(a, pm);
        if (prevM >= 0) {
          if (m.base === prev!.base) x *= 0.1;
          x *= 1 - 0.6 * maskOverlap(prevM, pm);
        }
        if (tilt) {
          const vt = Math.exp(tiltK * (this.vig[i] - 0.5));
          x *= this.intensity === 'chill' && m.impact ? Math.min(1, vt) : vt;
        }
        w[i] = x;
        if (x > max) max = x;
      }
      // Flow: how well it joins the moves around it (the one just danced, and the kit moves the
      // plan puts right before or after this slot): end pose -> start pose, the better side.
      // Only for the moves that can still matter (the flow factor is at most 1).
      if (prevPose || ins.length || outs.length) {
        const floor = max * FLOW_PRUNE;
        for (let i = 0; i < pool.length; i++) {
          if (w[i] <= floor) {
            w[i] = 0;
            continue;
          }
          const m = pool[i];
          const a = keysOf(m, false);
          const b = m.mirror ? keysOf(m, true) : null;
          const a0 = a[0].pose, a1 = a[a.length - 1].pose;
          const b0 = b ? b[0].pose : a0, b1 = b ? b[b.length - 1].pose : a1;
          const start = (q: Pose) => (b ? Math.min(transitionCost(q, a0), transitionCost(q, b0)) : transitionCost(q, a0));
          let c = 0, n = 0;
          if (prevPose) (c += start(prevPose)), n++;
          for (const q of ins) (c += start(q)), n++;
          for (const q of outs) (c += b ? Math.min(transitionCost(a1, q), transitionCost(b1, q)) : transitionCost(a1, q)), n++;
          w[i] *= Math.exp(-FLOW_W * (c / n));
        }
      }
      // A set's few fitting moves: flatter odds, so songs of one style don't all cast the same favourites
      // (the song's own Latin dance keeps its full lead).
      if (genre && GENRE_FLAT < 1) {
        for (let i = 0; i < pool.length; i++) {
          if (w[i] <= 0) continue;
          w[i] = Math.pow(w[i] / max, GENRE_FLAT) * this.fitW[i];
          if (dance && namedSets(pool[i]).includes(dance)) w[i] *= NAMED_DANCE ** (1 - GENRE_FLAT);
        }
      }
      // The tone gate (retone): a pick too loud for the song (or, in the main sections, below its floor) is re-picked.
      return this.retone(pickWeighted(rng, pool, w), pool, w, !calm);
    };
    const lent = s.genre && s.borrow ? this.borrows.get(s.genre)?.w : undefined;
    let m = lent ? pick(s.genre, lent) : null;
    if (!m && s.genre) m = pick(s.genre);
    if (!m && lent) m = pick(s.genre, lent, false);
    if (!m && s.genre) m = pick(s.genre, undefined, false);
    // A thin set out of moves that fit here borrows one rather than lose the slot, while what is lent stays
    // within BORROW_MAX of the song's genre time.
    const bw = s.genre && !lent ? this.borrows.get(s.genre)?.w : undefined;
    if (!m && bw && this.lentBeats + groupBeats <= BORROW_MAX * this.genrePlanned + 1e-9) m = pick(s.genre, bw, false);
    if (!m) {
      s.genre = null;
      m = pick(null) ?? pick(null, undefined, false);
    }
    if (!m) m = this.choose(o, prev, target);
    // Easy's hard-move cap on the beats the slot will really dance: an odd runs' slot ('~b') dances its section's odd
    // runs, which its planned estimate can fall short of. A move above difficulty 1 that would take the cast hard time
    // over the slot's cap that way is re-picked among the simple ones, from the cap's own random stream (capRng): a
    // routine whose casts stay within the cap is as before.
    const exact = this.intensity === 'chill' ? this.exactGroupBeats(s, groupBeats) : groupBeats;
    if (this.intensity === 'chill' && m.difficulty > 1) {
      const cap = s.genre ? (this.borrows.has(s.genre) ? EASY_HARD_CAP_THIN : EASY_HARD_CAP_GENRE) : EASY_HARD_CAP;
      if (this.hardExact + exact > cap * this.plannedBeats + 1e-9) {
        const r = (s.genre ? pick(s.genre, lent, false, this.capRng, true) ?? pick(s.genre, undefined, false, this.capRng, true) : null) ?? pick(null, undefined, false, this.capRng, true);
        if (r) m = r;
      }
    }
    if (m.difficulty > 1) this.hardExact += exact;
    this.kit.add(m);
    this.kitBases.add(m.base);
    if (m.foot) this.kitFeet.add(m.foot);
    if (m.jump) this.jumpBeats += groupBeats;
    if (m.level === 'high') this.highBeats += groupBeats;
    if (m.difficulty > 1) this.hardBeats += groupBeats;
    if (m.genre && !this.genres.has(m.genre)) this.lentBeats += groupBeats;
    return m;
  }

  /** groupBeats, with an odd runs' slot ('~b') at the beats its section's odd runs really hold (Slot.oddBeats) when more. */
  private exactGroupBeats(s: Slot, group: number): number {
    if (!s.key.endsWith('~b')) return group;
    const base = this.slots.get(s.key.slice(0, -2));
    if (!base) return group;
    let odd = 0;
    for (const x of this.slots.values()) if ((x === base || x.of === base.key) && x.odd) odd += x.oddBeats ?? 0;
    return Math.max(group, odd);
  }

  /** Planned beats of a base slot and the slots that are its variations ('hook.0+', alternates; not the moves it is spread over). */
  private groupBeats(s: Slot): number {
    let b = s.beats;
    for (const x of this.slots.values()) if (x !== s && (x.of === s.key || (x.key.startsWith(`${s.key}~`) && !x.key.startsWith(`${s.key}~s`)))) b += x.beats;
    return b;
  }

  /** Whether `beats` more of jumping still fit in the song's jump budget (jumpCap of the danced time planned so far). */
  private jumpRoom(beats: number): boolean {
    if (this.jumpCap <= 0) return false;
    return this.jumpBeats + beats <= this.jumpCap * this.plannedBeats + 1e-9;
  }

  /**
   * Whether `beats` more of high-intensity moves still fit in the song's high budget (highCap of the danced
   * time planned): at most half of them over it, so a long slot isn't all or nothing (the budget is met on average).
   */
  private highRoom(beats: number): boolean {
    return this.highBeats + HIGH_OVER * beats <= this.highCap * this.plannedBeats + 1e-9;
  }

  /** Share of the song combo's beats whose move is `f` (jumps, high intensity). */
  private sigShare(f: (m: Move) => boolean): number {
    let all = 0, j = 0;
    for (const x of this.sigDrawn) {
      all += x.move.beats;
      if (f(x.move)) j += x.move.beats;
    }
    return all ? j / all : 0;
  }

  /** A bigger version of `m` for a later chorus: a variation at least as vigorous, the most vigorous favoured. */
  private intensified(m: Move, o: PhraseOpts): Move | null {
    const list = this.variants(m, o).filter((v) => moveVigour(v) >= moveVigour(m) - 0.02 && (!v.jump || m.jump));
    if (!list.length) return this.variantOf(m, o);
    const w = list.map((v) => 0.2 + moveVigour(v));
    return this.retone(pickWeighted(this.rng, list, w), list, w, mainOf(o));
  }

  /** Variations of `m` allowed here, of the same tier, suiting the level at least half as well as `m`. */
  private variants(m: Move, o: PhraseOpts): Move[] {
    const list: Move[] = [];
    for (const v of this.ornaments?.get(m.id) ?? []) {
      const type = v.id.slice(v.id.lastIndexOf('~') + 1);
      if ((type === 'hips' || type === 'diag') && levelFactor(v, this.intensity) > 0) list.push(v);
    }
    for (const v of this.varsByBase.get(m.base) ?? []) if (v !== m && this.allowed(v, o)) list.push(v);
    const min = 0.5 * levelFactor(m, this.intensity);
    // A variation that jumps where its move doesn't would spend jump time the budget never gave it.
    // ... and one with the port de bras arms where its move has none would bring them into a song without the calm for them.
    return list.filter((v) => v.genre === m.genre && levelFactor(v, this.intensity) >= min && this.mode(v) !== 'out' && (!v.jump || m.jump) && (this.tone > 0 || !calmToned(v) || calmToned(m)));
  }

  /** One variation of `m` (evenly), or null. */
  private variantOf(m: Move, o: PhraseOpts): Move | null {
    const ok = this.variants(m, o);
    return ok.length ? this.retone(ok[Math.floor(this.rng() * ok.length)], ok, null, mainOf(o)) : null;
  }

  /** Bars cut into units of `unitBars` (a short tail joins the last unit). */
  private units(bars: readonly Bar[], unitBars = this.unitBars): Bar[][] {
    const units: Bar[][] = [];
    for (let i = 0; i < bars.length; i += unitBars) units.push(bars.slice(i, i + unitBars) as Bar[]);
    if (units.length > 1 && units[units.length - 1].length < unitBars / 2 + 0.5 && unitBars > 1) {
      const tail = units.pop()!;
      units[units.length - 1].push(...tail);
    }
    return units;
  }

  /**
   * Holds covering bars [from, n) of a phrase: the phrase's power-of-two
   * block grid (in units), each block held whole or halved (seeded, see
   * HOLD_*). Blocks never cross `from`, the phrase end or a drop; anything
   * shorter than a unit joins its neighbour.
   */
  private planHolds(feels: readonly BarFeel[], from: number, o: PhraseOpts): { a: number; len: number }[] {
    const n = feels.length;
    const minHold = this.unitBars;
    const out: { a: number; len: number }[] = [];
    // The warm-up is one gentle move.
    if (o.warmup && o.section !== 'intro') return [{ a: from, len: n - from }];
    const bias = HOLD_BIAS[this.intensity];
    const rec = (a: number, L: number) => {
      const lo = Math.max(a, from);
      const hi = Math.min(a + L, n);
      if (hi <= lo) return;
      if (L <= minHold || hi - lo <= minHold) {
        out.push({ a: lo, len: hi - lo });
        return;
      }
      // A block cut by the phrase end or across a drop must split; one cut
      // only by `from` (after the combo) may still hold its remainder.
      let forced = hi < a + L || (hi - lo) % minHold !== 0;
      for (let k = lo + 1; k < hi && !forced; k++) if (feels[k].drop) forced = true;
      if (!forced) {
        const units = (hi - lo) / minHold;
        const tv = targetVigour(feels.slice(lo, hi), o.section);
        const mid = lo + Math.floor((hi - lo) / 2);
        const contrast = Math.abs(mean(feels, (f) => f.energy, lo, mid) - mean(feels, (f) => f.energy, mid, hi));
        const x =
          (units >= 3 ? bias[1] : bias[0]) +
          HOLD_STEADY_W * (steadiness(feels, lo + 1, hi) - STEADY_MID) +
          HOLD_ENERGY_W * Math.max(0, tv - 0.5) +
          HOLD_CALM_W * Math.max(0, HOLD_CALM_BELOW - tv) +
          (feels[lo].drop ? HOLD_DROP : 0) +
          HOLD_SECTION[o.section] +
          HOLD_CALM_SONG_W * Math.max(0, (this.style.calm ?? 0.5) - 0.5) * 2 -
          HOLD_CONTRAST_W * Math.max(0, contrast - 0.15);
        if (this.planRng() < 1 / (1 + Math.exp(-x))) {
          out.push({ a: lo, len: hi - lo });
          return;
        }
      }
      const h = Math.max(minHold, L / 2);
      rec(a, h);
      rec(a + h, L - h);
    };
    let P = minHold;
    while (P < n) P *= 2;
    rec(0, P);
    // Fragments shorter than a unit join the previous hold (or the next).
    for (let i = 0; i < out.length; i++) {
      if (out.length > 1 && out[i].len < minHold) {
        if (i > 0) out[i - 1].len += out[i].len;
        else {
          out[1].a = out[0].a;
          out[1].len += out[0].len;
        }
        out.splice(i, 1);
        i--;
      }
    }
    return out;
  }

  /**
   * Which way round the routine `out` has turned so far: the sum of its instances' turn leads (instTurnLead), counted
   * as it grows. Each turning move's side is picked against it, so the song's turns go both ways about equally.
   */
  private turnTally(out: MoveInstance[]): number {
    if (out !== this.turnOut || out.length < this.turnSeen) {
      this.turnOut = out;
      this.turnSeen = 0;
      this.turnSum = 0;
    }
    for (; this.turnSeen < out.length; this.turnSeen++) this.turnSum += instTurnLead(out[this.turnSeen]);
    return this.turnSum;
  }

  /**
   * One hold: `move` repeated over the hold's units. A whole-phrase hold
   * may switch to a variation of the move half-way (a new card of 4+ bars);
   * a hold ending the phrase may close with a flourish, shown under the
   * move's own name (same card).
   */
  private emitHold(out: MoveInstance[], bars: readonly Bar[], move: Move, o: PhraseOpts, phraseNo: number, phraseEnd: boolean): void {
    const units = this.units(bars, this.unitBarsOf(move));
    const n = units.length;
    const calm = !!(o.warmup || o.cooldown);
    let second = move;
    const longHold = bars.length >= (this.half ? 16 : 8);
    if (!calm && longHold && n >= 2 && this.rng() < MID_VARIANT_P[this.intensity]) second = this.variantOf(move, o) ?? move;
    // Lead with the side that joins the last move best; a turning move, with the way round the song has turned less.
    const prev = this.lastMove;
    let side = false;
    const tally = this.turnTally(out);
    if (move.mirror && moveTurnLead(move) !== 0 && tally !== 0) side = moveTurnLead(move) * tally > 0;
    else if (prev && move.mirror) {
      const p = lastKeyPose(prev, this.lastMirror);
      side = transitionCost(p, keysOf(move, true)[0].pose) < transitionCost(p, keysOf(move, false)[0].pose);
    }
    for (let u = 0; u < n; u++) {
      const m = u >= Math.ceil(n / 2) ? second : move;
      const flourish = phraseEnd && u === n - 1 && n > 1 ? this.ornament(m, ['spin', 'hit4', 'clap4'], FLOURISH_P[this.intensity]) : null;
      // A unit holding an odd number of repeats (a half-time move) hands the next unit the other side.
      const last = this.fillUnit(out, units[u], m, o.section, phraseNo, flourish, side && m.mirror);
      if (m.mirror && last !== null) side = !last;
    }
  }

  /**
   * Fill a short gap [start, end) with an in-place 1- or 2-beat move of the
   * song's style, repeated (only a map with no whole bar at all needs it:
   * everywhere else leftover beats are danced as part of a move).
   */
  filler(out: MoveInstance[], start: number, end: number, section: SectionType): void {
    let b = start;
    const w = this.gapMoves.map((m, i) => (m.level === 'low' ? this.gapW[i] : 0));
    const main = section !== 'intro' && section !== 'outro';
    const g = this.retone(pickWeighted(this.rng, this.gapMoves, w), this.gapMoves, w, main);
    if (g) {
      const d = this.danceAs(g, (x) => this.gapMoves.includes(x));
      for (const i of tileMove(d.move, start, end, d.mult, [], { half: d.mult === 2, section, sig: false, phrase: -1, fill: true })) out.push(i);
      b = end;
    }
    for (; b < end; b++) out.push({ move: IDLE_MOVE, mirror: false, start: b, span: 1, half: false, origin: 0, section, sig: false, unitStart: false, phrase: -1, fill: true });
  }

  private allowed(m: Move, o: PhraseOpts): boolean {
    if (this.mode(m) === 'out') return false;
    if (o.cooldown) return COOLDOWN_MOVES.includes(m) && (m.cooldown || levelFactor(m, this.intensity) > 0);
    if (m.cooldown || m.idle) return false;
    if (this.outside.has(m)) return false;
    if (levelFactor(m, this.intensity) <= 0) return false;
    const lw = levelWeights(o.warmup ? 'warmup' : o.section, this.intensity, o.energy);
    return lw[m.level] > 0;
  }

  /** A per-hold pick (the cool-down flows, and the last resort). */
  private choose(o: PhraseOpts, avoid: Move | null, target = o.energy, holdBeats = 0): Move {
    const pool = o.cooldown ? COOLDOWN_MOVES : this.pool;
    const lw0 = levelWeights(o.warmup ? 'warmup' : o.section, this.intensity, target);
    const lw = o.cooldown ? lw0 : energyLean(lw0, this.energy);
    const toneK = o.warmup ? WARM_TONE + (WARM_TONE_CALM - WARM_TONE) * this.tone : this.tone;
    const prev = this.lastMove;
    const prevPose = prev ? lastKeyPose(prev, this.lastMirror) : null;
    const weights = pool.map((m, i) => {
      if (m === avoid || m === prev || this.mode(m) === 'out') return 0;
      // The cool-down: its stretches and calm flows alike, Easy its simple ones first (it keeps to simple moves).
      let w = o.cooldown ? (m.cooldown || levelFactor(m, this.intensity) > 0 ? (this.intensity === 'chill' && m.difficulty > 1 ? 0.2 : 1) : 0) : lw[m.level] * levelFactor(m, this.intensity) * this.base[i];
      if (w <= 0) return 0;
      if (!o.cooldown && (this.outside.has(m) || m.genre)) return 0;
      if (!o.cooldown && this.calmT[i]) w *= toneK;
      if (!o.cooldown) w *= this.toneW[i] * this.fitW[i];
      if (w <= 0) return 0;
      if (o.cooldown && this.kit.has(m)) w *= 0.15;
      if (prev && m.base === prev.base) w *= 0.1;
      if (prev && !prev.idle) w *= 1 - 0.6 * partsOverlap(prev, m);
      if (prevPose) w *= Math.exp(-FLOW_W * transitionCost(prevPose, keysOf(m, false)[0].pose));
      return w;
    });
    const main = mainOf(o);
    const drawn = pickWeighted(this.rng, pool, weights);
    let picked = drawn ? this.retone(drawn, pool, weights, main) : null;
    if (picked) {
      // Easy's hard-move cap holds over the cool-down too (EASY_HARD_CAP_THIN of the danced time at most): a move above
      // difficulty 1 that would take it over is re-picked among the simple ones, from the cap's own random stream.
      if (this.intensity === 'chill' && holdBeats > 0) {
        if (picked.difficulty > 1 && this.hardExact + holdBeats > EASY_HARD_CAP_THIN * this.plannedBeats + 1e-9) {
          picked = pickWeighted(this.capRng, pool, pool.map((m, i) => (m.difficulty === 1 && this.fitsTone(m, main) ? weights[i] : 0))) ?? picked;
        }
        if (picked.difficulty > 1) this.hardExact += holdBeats;
      }
      if (o.cooldown) this.kit.add(picked);
      return picked;
    }
    const fallback = pool.filter((m) => m !== prev && m !== avoid && !this.outside.has(m) && this.mode(m) !== 'out' && (o.cooldown || levelFactor(m, this.intensity) > 0));
    if (!fallback.length) return IDLE_MOVE;
    // The gate refused every weighted move: a fitting one of the rest, from the gate's own stream.
    if (drawn) return pickWeighted(this.toneRng, fallback, fallback.map((m) => (this.fitsTone(m, main) ? 1 : 0))) ?? IDLE_MOVE;
    return this.retone(fallback[Math.floor(this.rng() * fallback.length)], fallback, null, main) ?? IDLE_MOVE;
  }

  /** An ornamented version of `m` of one of the given types, or null. */
  private ornament(m: Move, types: readonly string[], p: number): Move | null {
    if (p <= 0 || this.rng() >= p) return null;
    const min = 0.5 * levelFactor(m, this.intensity);
    const list = (this.ornaments?.get(m.id) ?? []).filter(
      (v) => types.includes(v.id.slice(v.id.lastIndexOf('~') + 1)) && levelFactor(v, this.intensity) >= min && levelFactor(v, this.intensity) > 0 && this.mode(v) !== 'out' && this.multOf(v) === this.multOf(m),
    );
    // A flourish that breaks the song's tone is a fitting one, or none.
    return list.length ? this.retone(list[Math.floor(this.rng() * list.length)], list, null, true) : null;
  }

  /**
   * One unit of a hold: the move repeated (tileMove, at its own speed), its
   * last 4 move beats a flourish when given (same card name). Returns the side
   * of its last whole repeat (null: none).
   */
  private fillUnit(out: MoveInstance[], bars: readonly Bar[], m: Move, section: SectionType, phrase: number, flourish: Move | null, mirror = false): boolean | null {
    const mult = this.multOf(m);
    const start = bars[0].start;
    const end = barsEnd(bars);
    const cuts = bars.map((b) => b.start);
    const tiles = tileMove(m, start, end, mult, cuts, { half: mult === 2, section, sig: false, phrase }, { unitStart: true, mirror });
    // Phrase-end flourish: replaces the last 4 move beats when they are whole repeats of an in-place move.
    let spliced = false;
    if (flourish && m.travel === 0 && (4 / m.beats) % 1 === 0) {
      const fl = 4 / m.beats;
      const last = tiles.slice(-fl);
      const full = tiles.filter((i) => i.move === m).length;
      if (last.length === fl && last.every((i) => i.move === m) && full > fl && (full - fl) % (m.mirror ? 2 : 1) === 0) {
        // A turning flourish (a spin out) goes the way round the song has turned less.
        let tally = this.turnTally(out);
        for (let k = 0; k < tiles.length - fl; k++) tally += instTurnLead(tiles[k]);
        const fm = flourish.mirror && moveTurnLead(flourish) * tally > 0;
        tiles.splice(tiles.length - fl, fl, { ...last[0], move: renamed(flourish, m.name), mirror: fm, span: 4 * mult, unitStart: tiles.length === fl });
        spliced = true;
      }
    }
    // The coordination limit (danceAs): what is danced when the move (or its flourish) would be over the level's load;
    // the routine around it (lastMove, sides) goes on as drawn.
    const d = this.danceAs(m);
    if (d.move === m && d.mult === mult) {
      if (spliced && this.coordOn && this.bpm && !coordinationOk(flourish!, this.bpm / mult, this.intensity)) {
        this.coordLog?.push({ from: flourish!.id, to: m.id, how: 'flourish' });
        for (const i of tileMove(m, start, end, mult, cuts, { half: mult === 2, section, sig: false, phrase }, { unitStart: true, mirror })) out.push(i);
      } else for (const i of tiles) out.push(i);
    } else {
      const dm = d.move.idle ? IDLE_MOVE : d.move;
      for (const i of tileMove(dm, start, end, d.mult, cuts, { half: d.mult === 2, section, sig: false, phrase }, { unitStart: true, mirror: dm.mirror ? mirror : false })) out.push(i);
    }
    const lastI = tiles[tiles.length - 1];
    if (lastI) {
      this.lastMove = lastI.move.part ? m : lastI.move;
      this.lastMirror = lastI.mirror;
      if (lastI.move.part) this.lastMove = m;
    }
    let side: boolean | null = null;
    for (const i of tiles) if (i.move === m) side = i.mirror;
    return side;
  }

  /** The song combo over [start, end): whole combos while they fit, then its steps in order, the last one in part; one card. */
  private fillSig(out: MoveInstance[], start: number, end: number, section: SectionType, phrase: number): void {
    const mult = this.sigMult;
    let b = start;
    let origin = 0;
    let first = true;
    const name = this.comboName;
    // A combo with a turn in it is danced the other way round (all of it mirrored) when the song has turned more its way.
    let lead = 0;
    for (const s of this.signature) lead += s.move.mirror ? (s.mirror ? -1 : 1) * moveTurnLead(s.move) : 0;
    const flip = lead * this.turnTally(out) > 0;
    const side = (s: SigStep) => (flip && s.move.mirror ? !s.mirror : s.mirror);
    const push = (move: Move, mirror: boolean, span: number) => {
      out.push({ move: renamed(move, name), mirror, start: b, span, half: mult === 2, origin, section, sig: true, unitStart: first, phrase });
      first = false;
      b += span;
      this.lastMove = move;
      this.lastMirror = mirror;
    };
    let k = 0;
    let guard = 0;
    while (b < end && guard++ < 256) {
      const s = this.signature[k % this.signature.length];
      const span = s.move.beats * mult;
      if (b + span <= end) {
        push(s.move, side(s), span);
        origin += s.move.travel * (side(s) ? -1 : 1);
        k++;
        continue;
      }
      const rest = end - b;
      const piece = s.move.travel !== 0 ? pauseOf(s.move, rest / mult) : partOf(s.move, 0, rest / mult);
      push(piece, s.move.travel !== 0 ? false : side(s), rest);
    }
    // A combo the coordination limit changed: what follows joins the combo as drawn (sigDrawn), as it would without it.
    if (this.sigDrawn !== this.signature && this.sigDrawn.some((x, i) => x.move !== this.signature[i]?.move)) {
      const pm = this.sigPlanMult;
      let bb = start, kk = 0, g2 = 0;
      while (bb < end && g2++ < 256) {
        const s = this.sigDrawn[kk % this.sigDrawn.length];
        const span = s.move.beats * pm;
        if (bb + span <= end) {
          this.lastMove = s.move;
          this.lastMirror = side(s);
          bb += span;
          kk++;
          continue;
        }
        const rest = (end - bb) / pm;
        this.lastMove = s.move.travel !== 0 ? pauseOf(s.move, rest) : partOf(s.move, 0, rest);
        this.lastMirror = s.move.travel !== 0 ? false : side(s);
        bb = end;
      }
    }
    // A combo cut mid-travel: its last travelling step becomes a pause, so the coach ends at home.
    if (Math.abs(origin) > 1e-9) {
      for (let i = out.length - 1; i >= 0 && out[i].start >= start; i--) {
        if (out[i].move.travel === 0) continue;
        out[i].move = renamed(pauseOf(out[i].move, out[i].span / mult), name);
        out[i].mirror = false;
        for (let j = i + 1; j < out.length; j++) out[j].origin = out[i].origin;
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The song's own Latin dance

/**
 * Pick-weight factor of a move NAMED for the song's leading Latin dance
 * ("Merengue Side Walk" on a merengue, "Mambo Rock" on a salsa, "Bachata
 * Side Step" on a bachata), wherever it lives: its own set, the Latin set the
 * dance leans on, or a neighbour's lent moves. Merengue, cha-cha and mambo
 * share layers in the variation pool and so live together in the Latin set;
 * this is how a merengue still gets merengue first.
 */
export const NAMED_DANCE = 8;

/** The song's leading Latin dance: the strongest Latin-dance sub-style at / above SUB_OPEN (genres.ts LATIN_DANCES), or null. */
export function danceOf(style: SongStyle): SubStyle | null {
  let best: SubStyle | null = null, bv = SUB_OPEN - 1e-9;
  for (const d of LATIN_DANCES) {
    const v = style.subs?.[d] ?? 0;
    if (v > bv) (bv = v), (best = d);
  }
  return best;
}

// ---------------------------------------------------------------------------
// Jumps: how much of a routine may jump

/**
 * Most of the danced time jumps may take, by level (Easy never jumps), on a
 * driving song at a brisk felt tempo. Hard is hard through squats, lunges,
 * kicks and big arms as much as jumps: a third of the time in the air is a
 * trampoline (measured Nov 2026 on the 102 catalogue songs before the cap:
 * Hard's median 18 %, its top tenth 39-60 %; a nu-metal song at 98 BPM 41 %,
 * a hip-hop anthem counted at 150 BPM 63 %).
 */
export const JUMP_CAP: Readonly<Record<Intensity, number>> = { chill: 0, cardio: 0.14, sweaty: 0.3 };
/** The combo may jump (one of its two blocks) only where the song's jump budget is at least this (its jumps come back in every chorus). */
const SIG_JUMP_CAP = 0.25;

/** Song energy over which the jump budget goes from none to all of JUMP_CAP. */
export const JUMP_ENERGY: readonly [number, number] = [0.42, 0.85];

/**
 * The jump budget of a song at a level: JUMP_CAP x its energy x its character
 * x its felt tempo. Energy (songEnergy): none up to JUMP_ENERGY[0] (an
 * ordinary or gentle song is danced on the floor), all of it from
 * JUMP_ENERGY[1]. Character: none from calm 0.65 up (a calm song doesn't
 * jump; full below 0.3), and a soft-but-steady song keeps a fifth of it at
 * most. Tempo: a jump on every beat of a slow song is heavy and hangs, so the
 * budget falls from full at 118 BPM to 45 % at 92 and below (the tempo the
 * song is danced at: after danceFeel).
 */
export function jumpCap(style: SongStyle, intensity: Intensity, bpm: number | undefined, energy = songEnergy(style, bpm)): number {
  const base = JUMP_CAP[intensity];
  if (base <= 0) return 0;
  const calm = style.calm;
  const ch = (calm === undefined ? 1 : 1 - ramp(calm, 0.3, 0.65)) * (1 - 0.8 * Math.min(1, Math.max(0, style.soft ?? 0)));
  const tempo = bpm && Number.isFinite(bpm) && bpm > 0 ? 0.45 + 0.55 * ramp(bpm, 92, 118) : 1;
  return base * ramp(energy, JUMP_ENERGY[0], JUMP_ENERGY[1]) * ch * tempo;
}

// ---------------------------------------------------------------------------
// Tone: calm-toned fill and the song's drive
//
// The calm-moves file's flows (tai chi / qigong, standing yoga, warm-up
// circles, lyrical arms) and ballet's port de bras look like a gym class or a
// yoga mat in the middle of a driving song. They are for warm-ups, intros, the
// cool-down, and songs that are calm themselves: on any other song they stay
// out of the main sections (verses, choruses, drops, the combo) and are a
// minor choice in its warm-up. And the generic fill's intensity follows the
// song as well as the level: a soft song on Hard works through big, sustained
// moves more than high-intensity ones, a hard-hitting one gets more of them,
// within a budget of the danced time (highCap) as jumps have theirs; see "The
// song's energy" below.

const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));

/** Calm-toned moves: the calm-moves file's flows (not its stretches, which are the cool-down) and the port de bras arms. */
export function calmToned(m: Move): boolean {
  if (m.cooldown || m.idle) return false;
  if (m.file === 'cooldown') return true;
  return m.arms === 'popPortDeBras' || /(^|-)(port-de-bras|grand-plie)(-|$)/.test(m.base);
}

/**
 * How calm a song is for calm-toned moves in its main sections, 0..1: its
 * calm (from CALM_TONE), soft-but-steady character (from SOFT_TONE), or the
 * lyrical set open. 0 = not at all (they stay in the warm-up and outro).
 */
export function calmTone(style: SongStyle, open: ReadonlySet<Genre> = styleGenres(style)): number {
  if (open.has('lyrical')) return 1;
  return Math.max(style.calm === undefined ? 0 : ramp(style.calm, CALM_TONE[0], CALM_TONE[1]), style.soft === undefined ? 0 : ramp(style.soft, SOFT_TONE[0], SOFT_TONE[1]));
}
/** Calm over which calm-toned moves come into a song's main sections (none below, fully from the top). */
export const CALM_TONE: readonly [number, number] = [0.5, 0.65];
/** ... and the same by softness. */
export const SOFT_TONE: readonly [number, number] = [0.4, 0.6];
/** Punches (jabs, uppercuts, the speed bag) are fitness boxing: on a calm song they lose this much of their weight at calmTone 1. */
const PUNCH_TONE = 0.9;
/** Pick factor of a punch on a song of calm tone `tone`. */
export function punchTone(m: Move, tone: number): number {
  return m.themes.includes('punch') ? 1 - PUNCH_TONE * tone : 1;
}
/**
 * Novelty fill (cheerleading kicks, the Floss, mime and sports moves; weights.ts isNovelty) on a song that opens a
 * genre set: that set's own moves are its showpieces, so global novelty moves keep this share of their weight,
 * except on the party-friendly sets (hip-hop fads, K-pop, schlager).
 */
const NOVELTY_GENRE = 0.35;
const NOVELTY_SETS: ReadonlySet<Genre> = new Set(['hiphop', 'kpop', 'schlager', 'trap', 'drill']);
/** Pick factor of a global novelty move on a song opening these sets. */
export function noveltyTone(m: Move, open: ReadonlySet<Genre>): number {
  if (m.genre || !open.size || !isNovelty(m)) return 1;
  for (const g of open) if (NOVELTY_SETS.has(g)) return 1;
  return NOVELTY_GENRE;
}
// ---------------------------------------------------------------------------
// The tone gate
//
// Genre decides the FLAVOUR of a routine (which sets open, what they lend);
// the song's AUDIO decides its TONE, and the tone is a gate no genre result
// overrides, in both directions, from what the moves measure (not their
// names, sets or ids):
//   - too loud: a move whose aggression (weights.ts moveAggression: its
//     level, how sharp rather than flowing it is, jumps / stomps / kicks /
//     punches / impact) is above the song's ceiling (toneGate: from the
//     floor TONE_FLOOR on a quiet song, by its energy at the danced tempo
//     and its calm, to no limit on an ordinary one) is never danced:
//     not from a set, not lent, not in the combo, not as a variation;
//   - too gentle: a calm-toned move (calmToned) stays out of the main
//     sections and the combo of a song with no calm tone (calmTone 0).
// A set left with too few moves that fit borrows or goes global (borrowPlan
// counts only its fitting moves), never to a move that doesn't fit. Without
// audio intensity (an older map) the genre names carry the tone (their calm
// and softness hints) and nothing is too loud; with neither (no genre found,
// no audio read: "Mixed styles") the tone is unknown, and the routine keeps
// to the middle: nothing above TONE_NEUTRAL, and in the main sections
// nothing below TONE_SOFT (the waves, flowing arms and sways that read as
// a ballad's). The gate is only as good as the audio readings: a slow,
// heavy song read as quiet loses its loud moves.

/** Aggression ceiling of the quietest songs: the ballad set's own moves (lyrical: at most 0.50) all fit under it. */
export const TONE_FLOOR = 0.55;
/** Song energy (songEnergy, at the danced tempo) over which the ceiling rises from TONE_FLOOR to no limit ... */
export const TONE_ENERGY: readonly [number, number] = [0.12, 0.35];
/** ... and calm over which it comes back down to TONE_FLOOR (a ballad is quiet whatever its tempo). */
export const TONE_CALM: readonly [number, number] = [0.65, 0.85];
/**
 * How far a quiet reading is trusted: fully from calm TONE_TRUST_CALM[1] (not at all below [0]), or with a drive below
 * TONE_TRUST_DRIVE[0] (not at all from [1]); the more trusted of the two. Measured on the evaluation sets' consensus
 * descriptions (Nov 2026): songs called mid-tempo or upbeat gated 15 -> 9 of 54 (below 0.8: 12 -> 4), songs called calm
 * still gated 17 of 19.
 */
export const TONE_TRUST_CALM: readonly [number, number] = [0.45, 0.65];
export const TONE_TRUST_DRIVE: readonly [number, number] = [0.55, 0.8];
/** A ceiling from this up is none: it would only take the odd all-out move (a jumping high five) from an ordinary song. */
export const TONE_OPEN = 0.9;
/** A song of unknown tone (no genre, no audio): the most aggression a move may have (no jumps, stomps, kicklines) ... */
export const TONE_NEUTRAL = 0.6;
/** ... and the least a main-section move may have (aggression below it: a low, very smooth move with no accents). */
export const TONE_SOFT = 0.08;

/**
 * A song's tone gate: the most aggression a move may have here (1 = no limit), the least a move of the main sections
 * may have (0 = no limit), and its calm tone (calmTone).
 */
export interface ToneGate {
  ceiling: number;
  calm: number;
  floor?: number;
}

/**
 * The tone gate of a song: from its audio (energy at the danced tempo `bpm`, calm); without audio intensity no
 * ceiling, unless nothing at all is known of the song (no genre either: the neutral middle, TONE_NEUTRAL / TONE_SOFT).
 */
export function toneGate(style: SongStyle, bpm?: number, energy = songEnergy(style, bpm)): ToneGate {
  const calm = calmTone(style);
  if (style.intensity === undefined || !Number.isFinite(style.intensity)) {
    return style.unknown ? { ceiling: TONE_NEUTRAL, calm, floor: TONE_SOFT } : { ceiling: 1, calm };
  }
  const calmR = style.calm ?? 0;
  let loud = Math.min(ramp(energy, TONE_ENERGY[0], TONE_ENERGY[1]), 1 - ramp(calmR, TONE_CALM[0], TONE_CALM[1]));
  // A quiet reading is trusted as far as the song also reads calm, or its rhythm slack: a low intensity on a driving,
  // uncalm beat is a lively song the analysis reads low (a sparse mix, a tempo counted at half), not a quiet one.
  const trust = Math.max(ramp(calmR, TONE_TRUST_CALM[0], TONE_TRUST_CALM[1]), 1 - ramp(style.drive ?? 0.5, TONE_TRUST_DRIVE[0], TONE_TRUST_DRIVE[1]));
  loud = Math.max(loud, 1 - trust);
  const ceiling = TONE_FLOOR + (1 - TONE_FLOOR) * loud;
  return { ceiling: ceiling >= TONE_OPEN ? 1 : ceiling, calm };
}

/**
 * Whether a move fits a song's tone gate: not too loud (anywhere), and in the main sections (`main`) not too soft
 * (the gate's floor) and not a calm-toned move on a song with no calm tone. The idle groove always fits.
 */
export function toneFits(m: Move, gate: ToneGate, main = true): boolean {
  if (m.idle) return true;
  if (gate.ceiling < 1 && moveAggression(m) > gate.ceiling + 1e-9) return false;
  if (main && gate.floor && moveAggression(m) < gate.floor - 1e-9) return false;
  return !(main && gate.calm <= 0 && calmToned(m));
}

/** Pick factor of a calm-toned move in the warm-up / intro of a song with no calm tone (3 x less than a gentle dance move), up to WARM_TONE_CALM on a calm song. */
const WARM_TONE = 0.3;
const WARM_TONE_CALM = 2.5;

/**
 * How hard-driving a song's sound is, 0 (soft) .. 1 (hard-hitting); 0.5 = an
 * ordinary groove or unknown: its hard-hitting sound (songStyle.ts hard, from
 * the audio intensity) raises it, a soft one (soft: low intensity, or genre
 * names that say soft) lowers it. Calm is the character's other half and has
 * its own weights (weights.ts calmFactor: Hard on a ballad works through big,
 * sustained moves).
 */
export function songDrive(style: SongStyle): number {
  const d = 0.5 + 0.5 * (style.hard ?? 0) - 0.5 * (style.soft ?? 0);
  return Math.min(1, Math.max(0, d));
}

// ---------------------------------------------------------------------------
// The song's energy
//
// The level sets how hard the WORKOUT is; the song's energy sets what kind of
// material it is made of. One continuous reading, songEnergy, 0 (a gentle,
// slow, soft song) .. 1 (an all-out banger), from the audio's intensity, its
// drive and the tempo the song is danced at (after the tempo feel), lowered by
// calm and softness. It scales, within each level:
//   - the high-intensity budget (highCap) and the jump budget (jumpCap);
//   - the level mix (energyLean: high-intensity moves vs low ones);
//   - which moves are cast, global or of an open genre set (energyFit): a
//     set's aggressive moves (headbangs, pogo, krump, hops: moveAggression)
//     belong to its energetic songs, its smooth ones (slow drag, slow-jam
//     sway) to its gentle ones;
//   - on Hard (and a little on Medium) a gentle song's workout: big, deep,
//     travelling moves (moveReach) instead of aggressive or jumpy ones.

/** Weights of the song's energy: audio intensity, drive and the danced tempo (they sum to 1). */
export const ENERGY_W = { intensity: 0.6, drive: 0.15, tempo: 0.25 } as const;
/** Ranges over which each reading goes from 0 to 1 (intensity, drive; tempo in BPM). */
export const ENERGY_INTENSITY: readonly [number, number] = [0.2, 1];
const ENERGY_DRIVE: readonly [number, number] = [0.4, 0.95];
export const ENERGY_TEMPO: readonly [number, number] = [80, 128];
/** A calm song loses up to this much of it (calm over ENERGY_CALM), a soft one this much at softness 1. */
const ENERGY_CALM_K = 0.7;
const ENERGY_CALM: readonly [number, number] = [0.3, 0.9];
const ENERGY_SOFT_K = 0.35;
/** The energy of an ordinary song (Nov 2026, the saved evaluation samples with audio intensity: median 0.51, quartiles 0.14 / 0.69): the leans are neutral here. */
export const ENERGY_MID = 0.5;

/**
 * The song's energy 0..1 at the tempo it is danced at (`bpm`). Without the
 * audio's intensity (older maps), the genre names' softness and hardness
 * stand in for it (songDrive); without drive or tempo, a middle reading.
 */
export function songEnergy(style: SongStyle, bpm?: number): number {
  const i = style.intensity !== undefined && Number.isFinite(style.intensity) ? ramp(style.intensity, ENERGY_INTENSITY[0], ENERGY_INTENSITY[1]) : songDrive(style);
  const d = style.drive !== undefined && Number.isFinite(style.drive) ? ramp(style.drive, ENERGY_DRIVE[0], ENERGY_DRIVE[1]) : 0.5;
  const t = bpm !== undefined && Number.isFinite(bpm) && bpm > 0 ? ramp(bpm, ENERGY_TEMPO[0], ENERGY_TEMPO[1]) : 0.5;
  let e = ENERGY_W.intensity * i + ENERGY_W.drive * d + ENERGY_W.tempo * t;
  if (style.calm !== undefined && Number.isFinite(style.calm)) e *= 1 - ENERGY_CALM_K * ramp(style.calm, ENERGY_CALM[0], ENERGY_CALM[1]);
  if (style.soft !== undefined && Number.isFinite(style.soft)) e *= 1 - ENERGY_SOFT_K * Math.min(1, Math.max(0, style.soft));
  return Math.min(1, Math.max(0, e));
}

/** Strength of the energy lean on which moves are cast, by level: the log weight of the most aggressive move over a neutral one on a song at energy 1 (the smoothest one gains as much on a song at 0). */
const FIT_TILT: Readonly<Record<Intensity, number>> = { chill: 0.7, cardio: 2, sweaty: 2.2 };
/** Strength of the reach lean of a gentle song (energy below REACH_FROM, fully at REACH_FULL), by level. */
const FIT_REACH: Readonly<Record<Intensity, number>> = { chill: 0, cardio: 0.8, sweaty: 1.6 };
const REACH_FROM = 0.6;
const REACH_FULL = 0.15;

/**
 * Cast weight factor of a move on a song of energy `e` at a level: aggressive
 * moves gain on energetic songs and lose on gentle ones, smooth ones the other
 * way; on a gentle song Hard (Medium a little) favours big, deep, travelling
 * moves, so it is still a workout. A move danced at half time (`half`: over
 * its speed limit here) is that much less aggressive, and keeps a fifth of its
 * lean either way: a fast banger stays fast through simple on-the-beat moves
 * rather than half-time jumps. Never 0.
 */
export function energyFit(m: Move, e: number, intensity: Intensity, half = false): number {
  const a = half ? 0.5 + 0.2 * (moveAggression(m) - 0.5) : moveAggression(m);
  let x = FIT_TILT[intensity] * ((e - ENERGY_MID) / Math.max(ENERGY_MID, 1 - ENERGY_MID)) * (a - 0.5) * 2;
  const gentle = ramp(REACH_FROM - e, 0, REACH_FROM - REACH_FULL);
  if (gentle > 0 && FIT_REACH[intensity] > 0) x += FIT_REACH[intensity] * gentle * (moveReach(m) - 0.5) * 2;
  return Math.exp(x);
}

/**
 * Most of the danced time high-intensity moves may take, by level, at song
 * energy 0 / ENERGY_MID / 1 (linear between). Was by drive (soft / ordinary /
 * hard-hitting: Hard 30 / 45 / 60 %, Medium 14 / 25 / 36 %, Easy 5 / 10 / 15 %);
 * measured Nov 2026 over the saved evaluation samples before it: Hard 26 %
 * mean, Medium 10 %, and against the audio intensity only r = 0.49 / 0.42 (after:
 * Hard 23 %, Medium 9 %, r = 0.73 / 0.69; fill.ts over 353 song passes).
 */
export const HIGH_CAP: Readonly<Record<Intensity, readonly [number, number, number]>> = { chill: [0, 0.03, 0.06], cardio: [0.03, 0.15, 0.36], sweaty: [0.08, 0.36, 0.6] };

/**
 * Most of Easy's danced time moves above difficulty 1 may take (a weight keeps them rare; with half the time in
 * genre moves, this keeps it so), and how far a genre slot may take it (a set's simple moves come first, but a song
 * may still dance some of its set's harder steps rather than none; every set has at least 6 simple moves since the
 * basics files of Nov 2026, capoeira 4, where Latin had 2 of its 21 before).
 */
export const EASY_HARD_CAP = 0.08;
export const EASY_HARD_CAP_GENRE = 0.14;
/**
 * ... and how far a thin set (one that borrows) may take it keeping what it has: before, it had no ceiling, and with
 * the app's styles (genre lists and audio traits open more sets: On The Floor opens Latin, house and EDM) Easy came to
 * 18 % in harder moves.
 */
export const EASY_HARD_CAP_THIN = 2 * EASY_HARD_CAP;

/** Share of a slot that may lie past the high budget when it is cast (generator highRoom). */
const HIGH_OVER = 0.5;
/** The high-intensity budget of a song at a level (HIGH_CAP at its energy, songEnergy at the danced tempo `bpm`). */
export function highCap(style: SongStyle, intensity: Intensity, bpm?: number, energy = songEnergy(style, bpm)): number {
  const [a, b, c] = HIGH_CAP[intensity];
  const e = Math.min(1, Math.max(0, energy));
  return e <= ENERGY_MID ? a + (b - a) * (e / ENERGY_MID) : b + (c - b) * ((e - ENERGY_MID) / (1 - ENERGY_MID));
}

/**
 * The level mix leaned toward the song's energy: high-intensity moves lose
 * weight on a gentle song (x0.47 at energy 0) and gain on an energetic one
 * (x2.1 at 1), low ones the other way (x1.8 / x0.55).
 */
function energyLean(w: LevelWeights, energy: number): LevelWeights {
  const k = energy - ENERGY_MID;
  return { low: w.low * Math.exp(-1.2 * k), mid: w.mid, high: w.high * Math.exp(1.5 * k) };
}

// ---------------------------------------------------------------------------
// Tempo feel: the whole song at half or twice the counted tempo

/**
 * The other octaves of a song's tempo the analysis offers, as plausibility
 * 0..1 (analyser 1.4.0 traits halfTempo / doubleTempo). The hook for a later
 * tempo confidence or second candidate: anything that can say how plausible
 * bpm / 2 and bpm x 2 are fills this.
 */
export interface TempoCandidates {
  half?: number;
  double?: number;
  /**
   * The part of `half` that is a once-per-bar backbeat (traits halfFeel; halfTempo is the larger
   * of it and weak in-between beats). Absent: all of `half` may be one.
   */
  halfBackbeat?: number;
}

/** What the audio says of the song's sound (map traits), for the tempo feel: how hard and how busy it is. */
export interface FeelAudio {
  intensity?: number;
  drive?: number;
}

/** Plausibility from which the analysis supports another octave (recorded sets, Nov 2026: real octave errors read 0.75-1.0, songs counted right mostly 0-0.4, a few 0.6-0.7). */
export const FEEL_AUDIO = 0.5;
/** The other octave must sit this much closer (in octaves) to the genre's usual stepping tempo than the counted one (doubling; halving at FEEL_AUDIO). */
export const FEEL_MARGIN = 0.25;
/** A half candidate from FEEL_AUDIO to this is weighed in full (the margin falls to -FEEL_HALF_LEAN: half wins unless the count is clearly the genre's). */
const FEEL_AUDIO_FULL = 0.85;
const FEEL_HALF_LEAN = 0.55;
/** Without the audio's say, half needs this lead over the count (outside the fast genres) ... */
const FEEL_PRIOR_MARGIN = 0.45;
/** ... less as the count runs up through this range (BPM): almost nothing outside the fast genres is stepped at 170+ ... */
const FEEL_FAST_BPM: readonly [number, number] = [150, 180];
const FEEL_FAST_LEAN = 0.5;
/** ... and on a soft-sounding song counted in this range or above (Nov 2026: every soft-sounding song counted at 135+ with a researched tempo but a trap song was a double count). */
const FEEL_SOFT_BPM: readonly [number, number] = [125, 150];
const FEEL_SOFT_LEAN = 1.5;
/** Audio intensity over which a song goes from soft (1) to not (0), unless its rhythm is all-out (drive range). */
const FEEL_SOFT_INTENSITY: readonly [number, number] = [0.3, 0.55];
/**
 * A busy rhythm makes a song energetic whatever its timbre (Hey Ya!: intensity 0.43, drive 0.9, counted
 * and danced at 159; the soft double counts read drive 0.67-0.75).
 */
const FEEL_SOFT_DRIVE: readonly [number, number] = [0.75, 0.95];
/** A song this calm (style.calm) is not doubled on the audio's say (My Immortal: a busy piano, a ballad). */
const FEEL_DOUBLE_CALM: readonly [number, number] = [0.3, 0.6];
/** A half-time backbeat is what trap, drill and bass music are at their counted tempo: it counts this much less there. */
const FEEL_BACKBEAT_STYLE = 0.6;
/** Calm songs step slower than their genre's usual tempo (a ballad of any genre). */
const FEEL_CALM = 0.7;
/**
 * Sub-styles (and themes) whose genre names span genuinely fast dancing that their usual
 * tempo hides (thrash under metal's 120, bluegrass and two-step under country's 110, Lindy hop
 * under jazz's 135, footwork-speed drum and bass, hardcore, punk): a fast count of these is
 * halved only on the audio's say.
 */
const FAST_SUBS = ['punk', 'metal', 'bass', 'edm', 'trap', 'drill'] as const;
const FAST_THEMES: readonly string[] = ['country', 'swing'];
const FAST_STYLE = 0.5;

/** The analysis' tempo candidates of a map (its traits). */
export function tempoCandidates(map: BeatMap): TempoCandidates {
  const t = map.traits as { halfTempo?: unknown; doubleTempo?: unknown; halfFeel?: unknown } | undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const hb = num(t?.halfFeel);
  return { half: num(t?.halfTempo), double: num(t?.doubleTempo), ...(hb !== undefined ? { halfBackbeat: hb } : {}) };
}

/** The audio's intensity and drive of a map (its traits), for danceFeel. */
export function feelAudio(map: BeatMap): FeelAudio {
  const t = map.traits as { intensity?: unknown; drive?: unknown } | undefined;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const intensity = num(t?.intensity);
  const drive = num(t?.drive);
  return { ...(intensity !== undefined ? { intensity } : {}), ...(drive !== undefined ? { drive } : {}) };
}

/** A song this calm is not stepped fast whatever its genre (a cloud-rap ballad is not a trap banger). */
const FAST_CALM: readonly [number, number] = [0.6, 0.8];

/**
 * How much a song's genre names span fast dancing their usual tempo hides (FAST_SUBS, and with `themes` the
 * FAST_THEMES), 0..1, unless the song is calm. Album-level names aside (SongStyle.songLevel): a soundtrack's
 * "trap EDM" or a compilation's "punk" says nothing of how this song steps.
 */
function fastStyle(style: SongStyle, themes = true): number {
  const subs = style.songLevel ? style.songLevel.subs : style.subs;
  let f = 0;
  for (const s of FAST_SUBS) f = Math.max(f, subs?.[s] ?? 0);
  if (themes) for (const t of style.songLevel?.themes ?? style.themes) if (FAST_THEMES.includes(t)) f = Math.max(f, style.themeW?.[t] ?? 1);
  const calm = style.calm ?? 0;
  return f * (1 - Math.min(1, Math.max(0, (calm - FAST_CALM[0]) / (FAST_CALM[1] - FAST_CALM[0]))));
}

/**
 * A doubled count lands at most this far (octaves) above the genre's usual stepping tempo, outside the sub-styles
 * that span fast dancing (fastStyle without the traditions): pop at 112 doubles up to ~176, country pop at 115 to
 * ~180 (a duet counted 92 is not stepped at 185); skate punk at 187 is. The recorded doubles that step right land
 * 0.45-0.61 octave above their genre's tempo (I'm Still Standing 0.61); Kenny Rogers' duet would land 0.72.
 */
export const FEEL_DOUBLE_REACH = 0.65;

/**
 * Whether the whole song is danced at half (0.5) or twice (2) its counted
 * tempo, else 1, from where each octave lies against the tempo the song's
 * genre names are usually stepped to (SongStyle.bpm; a calm song's lower):
 * the octave that lies `lead` octaves closer to it than the count wins when
 * the lead beats a margin, and the evidence sets the margin.
 *
 * Half, on the lower of two margins:
 *   - the audio (TempoCandidates.half from FEEL_AUDIO): the margin falls from
 *     FEEL_MARGIN to -FEEL_HALF_LEAN at FEEL_AUDIO_FULL, so a strong candidate
 *     wins unless the count is clearly the genre's tempo (hip-hop counted at
 *     150 steps at 75; a country ballad counted at 146 with 0.75 at 73). A
 *     half-time backbeat counts less on trap, drill and bass music, which are
 *     that at their counted tempo (trap at 150 stays);
 *   - outside the genres that span fast dancing (fastStyle), the genre and the
 *     sound alone, from FEEL_PRIOR_MARGIN: less as the count runs up past 150
 *     (post-punk counted at 185 steps at 92), and much less on a soft-sounding
 *     song counted fast (a soft song counted at 156 steps at 78).
 * A song is soft-sounding by low audio intensity on a rhythm that isn't busy
 * (FEEL_SOFT_DRIVE: Hey Ya!'s 0.43 intensity on a 0.9 drive is not soft).
 * Twice: the audio must offer it (doubleTempo >= FEEL_AUDIO); from FEEL_MARGIN
 * the margin falls as for half with the candidate's strength, as far as the
 * song is energetic (not calm, not soft): drum and bass counted at 87, Shake
 * It Off at 80, Footloose at 87 with strong double candidates step at the
 * double; a ballad's busy piano doesn't. The margin falls only into a tempo
 * the genre is danced at (FEEL_DOUBLE_REACH above its usual tempo, any for
 * sub-styles that span fast dancing): a country-pop duet counted 92 is not
 * stepped at 185.
 * The genre exemptions (fast styles, the half-time backbeat of trap, drill and
 * bass music) read the song-level names (SongStyle.songLevel): an album's names
 * say nothing of how this song steps (a soundtrack's "trap EDM" on its ballad).
 * Without genre names nothing changes: the per-move speed limits (speed.ts)
 * still send fast moves to half time.
 */
export function danceFeel(style: SongStyle, bpm: number, cand: TempoCandidates, audio: FeelAudio = {}): number {
  if (!style.bpm || !usableBpm(bpm)) return 1;
  const center = style.bpm * ((style.calm ?? 0) >= FEEL_CALM && !style.still ? 0.8 : 1);
  const d = (x: number) => Math.abs(Math.log2(x / center));
  const r = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)));
  if (bpm / 2 >= 50) {
    const half = cand.half ?? 0;
    const backbeat = cand.halfBackbeat ?? half;
    // (Album-level names aside: SongStyle.songLevel.)
    const own = style.songLevel ? style.songLevel.subs : style.subs;
    const beatStyle = Math.max(own?.trap ?? 0, own?.drill ?? 0, own?.bass ?? 0);
    const a = half > backbeat ? half : half * (1 - FEEL_BACKBEAT_STYLE * beatStyle);
    let margin = a >= FEEL_AUDIO ? FEEL_MARGIN - (FEEL_MARGIN + FEEL_HALF_LEAN) * r(a, FEEL_AUDIO, FEEL_AUDIO_FULL) : Infinity;
    if (fastStyle(style) < FAST_STYLE) {
      const it = audio.intensity;
      const soundSoft = it === undefined ? 0 : (1 - r(it, FEEL_SOFT_INTENSITY[0], FEEL_SOFT_INTENSITY[1])) * (1 - r(audio.drive ?? 0.5, FEEL_SOFT_DRIVE[0], FEEL_SOFT_DRIVE[1]));
      const soft = Math.max(soundSoft, style.soft ?? 0);
      const lean = Math.max(FEEL_FAST_LEAN * r(bpm, FEEL_FAST_BPM[0], FEEL_FAST_BPM[1]), FEEL_SOFT_LEAN * soft * r(bpm, FEEL_SOFT_BPM[0], FEEL_SOFT_BPM[1]));
      margin = Math.min(margin, FEEL_PRIOR_MARGIN - lean);
    }
    if (d(bpm / 2) + margin < d(bpm)) return 0.5;
  }
  const dbl = cand.double ?? 0;
  if (dbl >= FEEL_AUDIO && bpm * 2 <= 210) {
    // A strong double candidate on an energetic song lowers the margin as a strong half candidate does: the
    // tracker counts many fast pop songs at half (Shake It Off 80 -> 160, Footloose 87 -> 174, skate punk 93
    // -> 187). Not on a calm or soft one (a ballad's busy accompaniment is not its step).
    const it = audio.intensity;
    const soundSoft = it === undefined ? 0 : (1 - r(it, FEEL_SOFT_INTENSITY[0], FEEL_SOFT_INTENSITY[1])) * (1 - r(audio.drive ?? 0.5, FEEL_SOFT_DRIVE[0], FEEL_SOFT_DRIVE[1]));
    // Only into a tempo the genre is danced at (FEEL_DOUBLE_REACH), unless its sub-styles span fast dancing.
    const reach = fastStyle(style, false) >= FAST_STYLE || Math.log2((bpm * 2) / center) <= FEEL_DOUBLE_REACH;
    const energy = reach ? (1 - r(style.calm ?? 0, FEEL_DOUBLE_CALM[0], FEEL_DOUBLE_CALM[1])) * (1 - Math.max(soundSoft, style.soft ?? 0)) : 0;
    const margin = FEEL_MARGIN - (FEEL_MARGIN + FEEL_HALF_LEAN) * r(dbl, FEEL_AUDIO, FEEL_AUDIO_FULL) * energy;
    if (d(bpm * 2) + margin < d(bpm)) return 2;
  }
  return 1;
}

/** A bar reading string resampled to new bars, each taking the reading of old bar `src[k]`. */
function pickDigits(s: string | undefined, src: readonly number[]): string {
  return s === undefined ? '' : src.map((k) => s[Math.min(s.length - 1, k)] ?? '5').join('');
}

/**
 * The map on its felt grid: every other beat (feel 0.5, keeping the downbeats'
 * beats; a felt bar is two counted bars) or a beat half-way between each two
 * (feel 2; a counted bar is two felt bars). Sections (seconds) are kept; bar
 * readings follow their bars.
 */
export function feelMap(map: BeatMap, feel: number): BeatMap {
  const b = map.beats;
  const db = map.downbeats ?? [];
  const bars = map.bars;
  if (feel === 0.5) {
    let odd = 0;
    for (const d of db) odd += d & 1;
    const p = db.length && odd > db.length / 2 ? 1 : 0;
    const beats = b.filter((_, i) => (i & 1) === p);
    const kept: number[] = [];
    let n = 0;
    db.forEach((d, j) => {
      if ((d & 1) !== p) return;
      if (n++ % 2 === 0) kept.push(j);
    });
    const downbeats = kept.map((j) => (db[j] - p) / 2);
    const out: BeatMap = { ...map, bpm: map.bpm / 2, beats, downbeats };
    if (bars) {
      const drops = new Set<number>();
      for (const k of bars.drops) {
        let i = kept.length - 1;
        while (i > 0 && kept[i] > k) i--;
        if (kept.length) drops.add(i);
      }
      out.bars = { energy: pickDigits(bars.energy, kept), bass: pickDigits(bars.bass, kept), change: pickDigits(bars.change, kept), drops: [...drops].sort((x, y) => x - y) };
    }
    return out;
  }
  if (feel === 2) {
    const beats: number[] = [];
    for (let i = 0; i < b.length; i++) {
      beats.push(b[i]);
      const next = i + 1 < b.length ? b[i + 1] : b[i] + (b[i] - (b[i - 1] ?? b[i] - 0.5));
      beats.push(Math.round(((b[i] + next) / 2) * 1000) / 1000);
    }
    const downbeats: number[] = [];
    const src: number[] = [];
    db.forEach((d, j) => {
      const end = j + 1 < db.length ? db[j + 1] : b.length;
      downbeats.push(2 * d);
      src.push(j);
      if (end - d >= 4) {
        downbeats.push(2 * d + 4);
        src.push(j);
      }
    });
    const out: BeatMap = { ...map, bpm: map.bpm * 2, beats, downbeats };
    if (bars) {
      const drops: number[] = [];
      src.forEach((j, k) => {
        if (bars.drops.includes(j) && (k === 0 || src[k - 1] !== j)) drops.push(k);
      });
      out.bars = { energy: pickDigits(bars.energy, src), bass: pickDigits(bars.bass, src), change: pickDigits(bars.change, src), drops };
    }
    return out;
  }
  return map;
}

// ---------------------------------------------------------------------------
// Free time: a song with no beat grid

/** Fewest beats that count as a grid (the analyser's own floor). */
const MIN_GRID_BEATS = 16;
/** Pace range of a free-time flow (BPM). */
export const FREE_TIME_BPM: readonly [number, number] = [56, 96];
/** A free-time flow is danced as at least this calm (smooth, held, no jumps), with the lyrical set this open. */
const FREE_TIME_CALM = 0.72;
const FREE_TIME_LYRICAL = 0.6;

/**
 * Whether a map is a finished analysis that found no beat grid (fewer than
 * MIN_GRID_BEATS beats) in a song of plausible length: it gets a free-time
 * routine. Bad grids (absurd tempo, broken beats) don't: those stay idle.
 */
export function hasFreeTime(map: BeatMap | null | undefined): boolean {
  if (!map || map.partial || !Array.isArray(map.beats) || map.beats.length >= MIN_GRID_BEATS) return false;
  const d = map.duration;
  return typeof d === 'number' && Number.isFinite(d) && d >= 20 && d <= 3 * 3600;
}

/**
 * A beatless map of a driving song (audio intensity hard from DRIVING_HARD, or
 * calm at most DRIVING_CALM: thrash whose blast beats the tracker could not
 * follow) gets a steady grid at its genre's tempo (STEADY_TIME_BPM) danced
 * with its own style, never the lyrical free-time flow.
 */
const DRIVING_HARD = 0.5;
const DRIVING_CALM = 0.3;
export const STEADY_TIME_BPM: readonly [number, number] = [100, 150];

/** Whether a song with no beat grid is driving (DRIVING_HARD, DRIVING_CALM): a steady grid, not the free-time flow. */
export function freeTimeDriving(style: SongStyle): boolean {
  return (style.hard ?? 0) >= DRIVING_HARD || (style.calm !== undefined && style.calm <= DRIVING_CALM);
}

/**
 * The nominal pace of a free-time flow: a slow version of the tempo the
 * song's genre is usually stepped to (more so the calmer the song), within
 * FREE_TIME_BPM; 76 BPM when nothing is known. A driving song
 * (freeTimeDriving) is paced at its genre's tempo, a little brisker the
 * harder it sounds, within STEADY_TIME_BPM (120 BPM's genre: 120-132).
 */
export function freeTimePace(style: SongStyle): number {
  const center = style.bpm ?? 100;
  if (freeTimeDriving(style)) return Math.round(Math.min(STEADY_TIME_BPM[1], Math.max(STEADY_TIME_BPM[0], (style.bpm ?? 120) * (1 + 0.1 * (style.hard ?? 0)))));
  const calm = style.calm ?? 0.5;
  return Math.round(Math.min(FREE_TIME_BPM[1], Math.max(FREE_TIME_BPM[0], center * (0.55 + 0.25 * (1 - calm)))));
}

/** A nominal 4/4 grid at freeTimePace over the song (its sections when it has any, else a verse / chorus template, livelier for a driving song). */
export function freeTimeMap(map: BeatMap, style: SongStyle): BeatMap {
  const bpm = freeTimePace(style);
  const per = 60 / bpm;
  const beats: number[] = [];
  const downbeats: number[] = [];
  for (let t = 0.5, k = 0; t < map.duration - 0.5 && k < MAX_MAP_BEATS; t += per, k++) {
    beats.push(Math.round(t * 1000) / 1000);
    if (k % 4 === 0) downbeats.push(k);
  }
  const d = map.duration;
  const e = freeTimeDriving(style) ? 0.25 : 0;
  const secs = Array.isArray(map.sections) && map.sections.length ? map.sections : [
    { start: 0, end: 0.12 * d, type: 'intro' as const, energy: 0.3 + e }, { start: 0.12 * d, end: 0.4 * d, type: 'verse' as const, energy: 0.45 + e },
    { start: 0.4 * d, end: 0.6 * d, type: 'chorus' as const, energy: 0.6 + e }, { start: 0.6 * d, end: 0.88 * d, type: 'verse' as const, energy: 0.5 + e },
    { start: 0.88 * d, end: d, type: 'outro' as const, energy: 0.3 + e },
  ];
  const { bars: _bars, ...rest } = map;
  void _bars;
  return { ...rest, bpm, beats, downbeats, sections: secs };
}

/** The style a free-time flow is danced with: at least FREE_TIME_CALM calm, the lyrical set open; a driving song keeps its own. */
function freeTimeStyle(style: SongStyle): SongStyle {
  if (freeTimeDriving(style)) return style;
  return { ...style, calm: Math.max(style.calm ?? 0, FREE_TIME_CALM), subs: { ...style.subs, lyrical: Math.max(style.subs?.lyrical ?? 0, FREE_TIME_LYRICAL) } };
}

/**
 * Danced time of a routine by tier, as the kit accounts for it (GENRE_MIN ..
 * GENRE_MAX): every instance but the idle groove, the cool-down (outro) and a
 * curated signature nod's combo.
 */
export function tierBeats(r: Routine, style: SongStyle = BALANCED_POP): { global: number; genre: number } {
  const nod = new Set(style.signature ?? []);
  const nodCombo = r.signature.length > 0 && r.signature.every((x) => nod.has(x.move.id));
  let global = 0;
  let genre = 0;
  for (const i of r.instances) {
    // A signature nod belongs to its song whatever tier its move is in: never counted as genre time.
    if (i.move.idle || i.move.cooldown || i.section === 'outro' || (i.sig && (nodCombo || nod.has(i.move.id) || nod.has(i.move.base)))) continue;
    if (i.move.genre) genre += i.span;
    else global += i.span;
  }
  return { global, genre };
}

/** The combo's name on the NOW card: "Gallop + Lasso", or the first move's name + "combo" when that is too long. */
export function comboName(sig: readonly SigStep[]): string {
  const names: string[] = [];
  for (const s of sig) if (!names.includes(s.move.name)) names.push(s.move.name);
  if (!names.length) return 'Song Combo';
  const both = names.join(' + ');
  if (both.length <= MAX_NAME) return both;
  // Too long: drop the longer name's last words ("Stomp Kick + Hammer Fist") while each keeps a word.
  const words = names.map((n) => n.split(' '));
  const join = () => words.map((w) => w.join(' ')).join(' + ');
  while (join().length > MAX_NAME) {
    let k = -1;
    words.forEach((w, i) => {
      if (w.length > 1 && (k < 0 || w.join(' ').length > words[k].join(' ').length)) k = i;
    });
    if (k < 0) break;
    words[k].pop();
  }
  const short = words.map((w) => w.join(' '));
  if (join().length <= MAX_NAME && new Set(short).size === short.length) return join();
  const one = `${names[0]} Combo`;
  return one.length <= MAX_NAME ? one : 'Song Combo';
}

/** Beat just past the last of `bars`. */
function barsEnd(bars: readonly Bar[]): number {
  const l = bars[bars.length - 1];
  return l.start + l.len;
}

const TURN_LEADS = new WeakMap<Move, number>();

/** Which way a move's body turn leads on its own side (catalog turnLead; 0: not a turning move). */
export function moveTurnLead(m: Move): number {
  let l = TURN_LEADS.get(m);
  if (l === undefined) TURN_LEADS.set(m, (l = turnLead(m.tracks[0])));
  return l;
}

/** Which way an instance's turn leads (its side's): +1, -1, or 0 when it doesn't turn. */
export function instTurnLead(i: MoveInstance): number {
  const l = moveTurnLead(i.move);
  return i.mirror && i.move.mirror ? -l : l;
}

function lastKeyPose(m: Move, mirror: boolean): Pose {
  const k = keysOf(m, mirror);
  return k[k.length - 1].pose;
}

/**
 * Per open genre, the factor that brings its moves to their share of the
 * pick weight: GENRE_SHARE in all, split between the open genres by how
 * strongly the song opens each, measured on the base moves' level-weighted
 * mass (bounded, so a tiny set isn't repeated endlessly).
 */
function genreScale(style: SongStyle, open: ReadonlySet<Genre>, intensity: Intensity, bpm: number | undefined): Map<Genre, number> {
  const out = new Map<Genre, number>();
  if (open.size === 0) return out;
  const mass = new Map<Genre, number>();
  let global = 0;
  for (const m of DANCE_MOVES) {
    if (!genreFits(m, open)) continue;
    const w = staticWeight(m, style, bpm, new Map(), intensity) * levelFactor(m, intensity);
    if (m.genre) mass.set(m.genre, (mass.get(m.genre) ?? 0) + w);
    else global += w;
  }
  const openness = genreOpenness(style, open);
  // Sets opened only by a flavour theme take that share of the usual genre time (genreDepth).
  const all = GENRE_SHARE * genreDepth(style);
  let sum = 0;
  for (const g of open) if ((mass.get(g) ?? 0) > 0) sum += openness.get(g) ?? 1;
  for (const g of open) {
    const mg = mass.get(g) ?? 0;
    if (mg <= 0 || sum <= 0) continue;
    const share = (all * (openness.get(g) ?? 1)) / sum;
    const k = (share / (1 - all)) * (global / mg);
    out.set(g, Math.min(GENRE_SCALE_MAX, Math.max(GENRE_SCALE_MIN, k)));
  }
  return out;
}

/** The tempo a move is danced at on a song of `bpm` (half of it at half time); undefined when the tempo is unknown. */
export function dancedBpm(m: Move, bpm: number | undefined, intensity: Intensity): number | undefined {
  if (!bpm || !Number.isFinite(bpm)) return undefined;
  return moveTempoMode(m, bpm, intensity) === 'half' ? bpm / 2 : bpm;
}

/**
 * A move's static weight for a song: style x tempo (at the tempo it is
 * danced at) x the song's character (calm) x Easy's on-the-beat lean x its
 * genre set's scale; 0 when it can't be danced at this tempo (speed.ts).
 */
function staticWeight(m: Move, style: SongStyle, bpm: number | undefined, genreK: ReadonlyMap<Genre, number>, intensity: Intensity = 'cardio'): number {
  if (moveTempoMode(m, bpm, intensity) === 'out') return 0;
  const eff = dancedBpm(m, bpm, intensity);
  return styleFactor(m, style) * tempoFactor(m, eff) * calmFactor(m, style.calm, intensity, style.soft, style.hard) * busyFactor(m, eff, intensity) * (m.genre ? (genreK.get(m.genre) ?? 1) : 1);
}

/**
 * One 8-move-beat combo per song: two 4-beat blocks of different moves. A
 * song's curated `signature` (move ids) supplies the blocks when those moves
 * suit the level (a signature nod belongs to its song, so its genre doesn't
 * matter); otherwise they're picked with the song's style weights, from the
 * moves its genres allow.
 */
function pickSignature(
  rng: () => number, intensity: Intensity, style: SongStyle = BALANCED_POP, open: ReadonlySet<Genre> = styleGenres(style),
  bpm?: number, genreK: ReadonlyMap<Genre, number> = new Map(), jumps = true, tone = calmTone(style, open), energy = songEnergy(style, bpm),
  gate: ToneGate = toneGate(style, bpm, energy), toneRng: () => number = mulberry32(1), coord = true, coordRng: () => number = mulberry32(2),
  halfFirst = false, log?: CoordChange[],
): { steps: SigStep[]; drawn: SigStep[] } {
  const mode = (m: Move) => moveTempoMode(m, bpm, intensity);
  const fitsAny = (m: Move) => m.beats <= 4 && levelFactor(m, intensity) > 0 && !(m.travel !== 0 && m.beats === 4) && mode(m) !== 'out';
  // A curated nod keeps its jumps (it is the song's own move); picked combos jump only where the song's jump budget is ample.
  // The combo opens every chorus: a calm-toned move only on a song with the calm for it (calmTone).
  const fits = (m: Move) => fitsAny(m) && (jumps || !m.jump) && (tone > 0 || !calmToned(m));
  // The tone gate, as at every pick (Choreographer.retone): a move of the combo that breaks the song's tone (too loud;
  // below the floor: the combo is danced in the main sections), a curated nod too, is re-picked from the gate's own
  // stream, so a combo that fits is the one drawn without the gate.
  const toneOk = (m: Move) => {
    const x = moveAggression(m);
    return !(gate.ceiling < 1 && x > gate.ceiling + 1e-9) && !(gate.floor && x < gate.floor - 1e-9);
  };
  const retone = (m: Move | null, list: readonly Move[], w: (m: Move) => number): Move | null =>
    !m || toneOk(m) ? m : pickWeighted(toneRng, list, list.map((x) => (toneOk(x) ? w(x) : 0)));
  const pool = DANCE_MOVES.filter((m) => fits(m) && genreFits(m, open) && (m.level !== 'low' || intensity === 'chill'));
  const lean = energyLean({ low: 1, mid: 1, high: 1 }, energy);
  const weight = (m: Move) =>
    (m.level === 'high' ? (intensity === 'chill' ? 0.3 : intensity === 'cardio' ? 1 : 1.8) * lean.high : 1.2) * (m.beats === 2 ? 2 : 1) * levelFactor(m, intensity) * staticWeight(m, style, bpm, genreK, intensity) * (calmToned(m) ? tone : 1) * punchTone(m, tone) * noveltyTone(m, open) * energyFit(m, energy, intensity, mode(m) === 'half');
  // The combo is danced at one speed: half time when either move needs it, so a full-time move in it must read at half time.
  const together = (a: Move, b: Move) => mode(a) === mode(b) || (mode(a) === 'full' ? readsAtHalf(a, bpm ?? 0) : readsAtHalf(b, bpm ?? 0));
  const nods = (style.signature ?? []).map((id) => DANCE_MOVES.find((m) => m.id === id)).filter((m): m is Move => !!m && fitsAny(m));
  const a0 = retone(nods[0] ?? pickWeighted(rng, pool, pool.map(weight)), pool, weight);
  if (!a0) return { steps: [], drawn: [] };
  // At most one of its two blocks jumps (it comes back in every chorus: the jump budget counts it).
  const rest = pool.filter((m) => m !== a0 && together(a0, m) && !(a0.jump && m.jump));
  const nb = nods[1] && nods[1] !== a0 && together(a0, nods[1]) ? nods[1] : null;
  const wb = (m: Move) => weight(m) * (1 - 0.7 * partsOverlap(a0, m)) * (mode(m) === mode(a0) ? 1 : 0.3);
  const b0 = retone(nb ?? pickWeighted(rng, rest, rest.map(wb)) ?? rest[0] ?? a0, rest, wb) ?? a0;
  const stepsOf = (a: Move, b: Move) => {
    const steps: SigStep[] = [];
    for (const m of [a, b]) {
      const reps = 4 / m.beats;
      for (let i = 0; i < reps; i++) steps.push({ move: m, mirror: m.mirror ? i % 2 === 1 : false });
    }
    return steps;
  };
  const drawn = stepsOf(a0, b0);
  // The coordination limit (as Choreographer.danceAs): the combo as drawn when each move is danced within the level's
  // load at its tempo mode. A move over it is replaced so the combo keeps its length (its tempo mode): a simpler form
  // of it at that speed (the same footwork under calmer arms, the same arms over simpler feet), else another move from
  // the limit's own stream; its half-time form only when neither exists (or in the earlier order, first).
  const dm = (m: Move) => (coord ? dancedTempoMode(m, bpm, intensity) : mode(m));
  // Within the load at the speed the drawn combo is danced at (half time for both when either needs it).
  const drawnHalf = mode(a0) === 'half' || mode(b0) === 'half';
  const keeps = (m: Move) => (drawnHalf ? mode(m) !== 'out' && (mode(m) === 'half' || readsAtHalf(m, bpm ?? 0)) && coordinationOk(m, (bpm ?? 0) / 2, intensity) : dm(m) === mode(m));
  if (!coord || !bpm || (keeps(a0) && keeps(b0))) return { steps: drawn, drawn };
  const fix = (m: Move, list: readonly Move[], w: (m: Move) => number, ok: (x: Move) => boolean): Move => {
    if (keeps(m) && ok(m)) return m;
    // Simpler in every way: no harder, no more intense, no jump or calm-toned move where it had none.
    const simpler = (x: Move) => x.difficulty <= m.difficulty && LEVEL_RANK[x.level] <= LEVEL_RANK[m.level] && !(x.jump && !m.jump) && (tone > 0 || !calmToned(x) || calmToned(m));
    const same = (x: Move) => x !== m && toneOk(x) && keeps(x) && (drawnHalf || mode(x) === mode(m)) && simpler(x) && ok(x);
    if (!halfFirst) {
      const own = moveCoordination(m).perBeat;
      let best: Move | null = null, bc = -1;
      for (const x of list) {
        if (!((m.foot && x.foot === m.foot) || (m.arms && x.arms === m.arms)) || !same(x)) continue;
        const c = moveCoordination(x).perBeat;
        if (c < own && c > bc) (best = x), (bc = c);
      }
      if (best) {
        log?.push({ from: m.id, to: best.id, how: 'combo-form-full' });
        return best;
      }
      const r = pickWeighted(coordRng, list, list.map((x) => (same(x) ? w(x) : 0)));
      if (r) {
        log?.push({ from: m.id, to: r.id, how: 'combo-repick' });
        return r;
      }
    }
    if (dm(m) !== 'out' && ok(m)) {
      log?.push({ from: m.id, to: m.id, how: 'combo-half' });
      return m;
    }
    const r = pickWeighted(coordRng, list, list.map((x) => (toneOk(x) && dm(x) !== 'out' && simpler(x) && ok(x) ? w(x) : 0)));
    if (r) log?.push({ from: m.id, to: r.id, how: 'combo-repick' });
    return r ?? m;
  };
  const a = fix(a0, pool, weight, () => true);
  // The combo is danced at one speed (as the moves are danced: dmode): a full-time one must read at half time beside a half-time one.
  const along = (x: Move) => x !== a && !(a.jump && x.jump) && (dm(x) === dm(a) || (dm(a) === 'full' ? readsAtHalf(a, bpm ?? 0) : readsAtHalf(x, bpm ?? 0)));
  const b = b0 === a0 ? a : fix(b0, pool, wb, along);
  return { steps: stepsOf(a, b), drawn };
}

// ---------------------------------------------------------------------------
// Map -> bars -> routine

/** Bars from downbeats, covering [firstDownbeat, beatCount). */
export function buildBars(beatCount: number, downbeats: readonly number[]): { pickup: number; bars: Bar[] } {
  const db = downbeats.filter((d) => d >= 0 && d < beatCount);
  const starts: number[] = [];
  if (db.length === 0) {
    for (let b = 0; b < beatCount; b += 4) starts.push(b);
  } else {
    // Beats before the first downbeat: whole bars of 4 if there's room, else pickup.
    let first = db[0];
    while (first - 4 >= 0) first -= 4;
    if (first > 0 && first < db[0]) {
      for (let b = first; b < db[0]; b += 4) starts.push(b);
    } else if (first === 0 && db[0] !== 0) {
      for (let b = 0; b < db[0]; b += 4) starts.push(b);
    }
    for (const d of db) if (starts.length === 0 || d > starts[starts.length - 1]) starts.push(d);
  }
  const bars: Bar[] = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    const e = i + 1 < starts.length ? starts[i + 1] : beatCount;
    let len = e - s;
    if (len <= 0) continue;
    // Split over-long gaps (missed downbeats) into 4-beat bars.
    let b = s;
    while (len > 6) {
      bars.push({ start: b, len: 4 });
      b += 4;
      len -= 4;
    }
    if (len > 0) {
      // Merge a 1-beat fragment into the previous bar.
      if (len === 1 && bars.length && bars[bars.length - 1].start + bars[bars.length - 1].len === b) bars[bars.length - 1].len += 1;
      else bars.push({ start: b, len });
    }
  }
  return { pickup: bars.length ? bars[0].start : beatCount, bars };
}

function medianInterval(beats: readonly number[]): number {
  if (beats.length < 2) return 0.5;
  const d: number[] = [];
  for (let i = 1; i < beats.length; i++) d.push(beats[i] - beats[i - 1]);
  d.sort((a, b) => a - b);
  return d[d.length >> 1];
}

/** Whether a tempo counts in half time (phrases and units doubled; HALF_TIME_BPM). Moves decide their own speed (speed.ts). */
export function isHalfTime(bpm: number): boolean {
  return bpm > HALF_TIME_BPM;
}

/** Effective tempo of a map (bpm field, or from the beats). */
export function mapTempo(map: BeatMap): number {
  if (map.bpm > 0 && Number.isFinite(map.bpm)) return map.bpm;
  const iv = medianInterval(map.beats);
  return iv > 0 && Number.isFinite(iv) ? 60 / iv : 120;
}

/** Tempo range the coach can dance to; anything outside is treated as bad data. */
export const MIN_DANCE_BPM = 30;
export const MAX_DANCE_BPM = 300;
/** Longest beat grid accepted from a map (about 30 minutes at 300 BPM). */
export const MAX_MAP_BEATS = 10000;

/** A tempo the coach can dance to (finite, within MIN..MAX_DANCE_BPM). */
export function usableBpm(bpm: number): boolean {
  return Number.isFinite(bpm) && bpm >= MIN_DANCE_BPM && bpm <= MAX_DANCE_BPM;
}

/**
 * Whether a beat map is sane enough to choreograph: 2..MAX_MAP_BEATS finite,
 * strictly increasing beat times, and a tempo (bpm field when set, and the
 * beats' median interval) the coach can dance to. Callers fall back to the
 * idle groove otherwise.
 */
export function isUsableBeatMap(map: BeatMap | null | undefined): boolean {
  if (!map || !Array.isArray(map.beats)) return false;
  // The play screen asks every frame: answer from the last check while the beats are unchanged.
  const b = map.beats;
  const n = b.length;
  const hit = USABLE.get(map);
  if (hit && hit.beats === b && hit.n === n && hit.first === b[0] && hit.last === b[n - 1] && hit.bpm === map.bpm) return hit.ok;
  const ok = checkBeatMap(map);
  USABLE.set(map, { beats: b, n, first: b[0], last: b[n - 1], bpm: map.bpm, ok });
  return ok;
}

const USABLE = new WeakMap<BeatMap, { beats: readonly number[]; n: number; first: number; last: number; bpm: number | undefined; ok: boolean }>();

function checkBeatMap(map: BeatMap): boolean {
  const b = map.beats;
  const n = b.length;
  if (n < 2 || n > MAX_MAP_BEATS) return false;
  if (typeof b[0] !== 'number' || !Number.isFinite(b[0])) return false;
  for (let i = 1; i < n; i++) {
    const v = b[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= b[i - 1]) return false;
  }
  if (map.bpm !== 0 && map.bpm !== undefined && !usableBpm(map.bpm)) return false;
  return usableBpm(60 / medianInterval(b));
}

interface Run {
  bars: Bar[];
  type: SectionType;
  energy: number;
}

function sectionRuns(map: BeatMap, bars: readonly Bar[]): Run[] {
  const runs: Run[] = [];
  let lastIdx = -2;
  for (const bar of bars) {
    const t = map.beats[bar.start];
    let idx = -1;
    for (let i = 0; i < map.sections.length; i++) {
      const s = map.sections[i];
      if (t >= s.start - 0.05 && t < s.end - 0.05) {
        idx = i;
        break;
      }
    }
    if (idx === -1 && map.sections.length && t >= map.sections[map.sections.length - 1].end - 0.05) idx = map.sections.length - 1;
    const sec = idx >= 0 ? map.sections[idx] : null;
    if (idx !== lastIdx || runs.length === 0) {
      runs.push({ bars: [bar], type: sec?.type ?? 'verse', energy: sec?.energy ?? 0.5 });
      lastIdx = idx;
    } else {
      runs[runs.length - 1].bars.push(bar);
    }
  }
  // Merge tiny runs (< 2 bars) into a neighbour so no section is a fragment.
  for (let i = 0; i < runs.length; i++) {
    if (runs.length > 1 && runs[i].bars.length < 2) {
      if (i > 0) {
        runs[i - 1].bars.push(...runs[i].bars);
      } else {
        runs[1].bars.unshift(...runs[0].bars);
      }
      runs.splice(i, 1);
      i--;
    }
  }
  return runs;
}

/** Whether a map's bar readings line up with its downbeats (one digit per downbeat). */
function barsUsable(map: BeatMap): boolean {
  const b = map.bars;
  const n = map.downbeats?.length ?? 0;
  if (!b || n === 0) return false;
  for (const s of [b.energy, b.bass, b.change]) if (typeof s !== 'string' || s.length !== n || !/^[0-9]*$/.test(s)) return false;
  return Array.isArray(b.drops);
}

/**
 * What the generator knows about each bar. With the map's bar readings, a
 * bar takes the reading of the downbeat it starts at or after (bars before
 * the first downbeat take the first one), its energy smoothed a little
 * toward its section's; a drop counts on the bar that starts on that
 * downbeat. Without them (older maps), every bar of a section gets the
 * section's energy, a moderately steady groove, and drop sections start
 * with a drop.
 */
export function barFeels(map: BeatMap, bars: readonly Bar[], runs: readonly { bars: readonly Bar[]; type: SectionType; energy: number }[]): Map<Bar, BarFeel> {
  const out = new Map<Bar, BarFeel>();
  const data = barsUsable(map);
  const db = map.downbeats;
  const digit = (s: string, k: number) => (s.charCodeAt(k) - 48) / 9;
  const drops = data ? new Set(map.bars!.drops) : null;
  for (const run of runs) {
    run.bars.forEach((bar, i) => {
      if (!data) {
        out.set(bar, { energy: run.energy, bass: run.energy, change: DEFAULT_CHANGE, drop: i === 0 && run.type === 'drop' });
        return;
      }
      // Last downbeat at or before the bar start.
      let lo = 0;
      let hi = db.length - 1;
      let k = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (db[mid] <= bar.start) (k = mid), (lo = mid + 1);
        else hi = mid - 1;
      }
      const b = map.bars!;
      out.set(bar, {
        energy: 0.75 * digit(b.energy, k) + 0.25 * run.energy,
        bass: digit(b.bass, k),
        change: digit(b.change, k),
        drop: db[k] === bar.start && drops!.has(k),
      });
    });
  }
  for (const bar of bars) if (!out.has(bar)) out.set(bar, { energy: 0.5, bass: 0.5, change: DEFAULT_CHANGE, drop: false });
  return out;
}

/** Generate the full routine for a beat map. */
export function generateRoutine(songMap: BeatMap, intensity: Intensity, opts: RoutineOpts = {}): Routine {
  let map = songMap;
  let tempoFeel = 1;
  let freeTime = false;
  const style0 = opts.style ?? BALANCED_POP;
  if (!isUsableBeatMap(songMap) && hasFreeTime(songMap)) {
    // No beat grid at all: a slow free-time flow on a nominal grid, or a driving song's steady one (Routine.freeTime, times).
    map = freeTimeMap(songMap, style0);
    freeTime = true;
    opts = { ...opts, style: freeTimeStyle(style0) };
  } else if (isUsableBeatMap(songMap) && !songMap.partial) {
    // The whole song at another octave when the evidence says so (danceFeel).
    tempoFeel = danceFeel(style0, mapTempo(songMap), tempoCandidates(songMap), feelAudio(songMap));
    const fm = tempoFeel !== 1 ? feelMap(songMap, tempoFeel) : null;
    if (fm && isUsableBeatMap(fm)) map = fm;
    else tempoFeel = 1;
  }
  const extra = { ...(tempoFeel !== 1 ? { feel: tempoFeel } : {}), ...(freeTime ? { freeTime: true } : {}) };
  // Bad data (absurd tempo, non-increasing or non-finite beats): no routine;
  // the conductor dances the idle groove instead.
  const N = isUsableBeatMap(map) ? map.beats.length : 0;
  const bpm = mapTempo(map);
  const half = isHalfTime(bpm);
  const ch = new Choreographer(map.videoId, intensity, half, opts, bpm);
  const out: MoveInstance[] = [];
  if (N === 0) return { instances: out, signature: ch.signature, half, bpm, beats: 0 };

  const { pickup, bars } = buildBars(N, map.downbeats);
  const firstType = map.sections[0]?.type ?? 'intro';
  if (bars.length === 0) {
    if (pickup > 0) ch.filler(out, 0, pickup, firstType);
    return { instances: out, signature: ch.signature, half, bpm, beats: N, times: map.beats, ...extra };
  }

  const runs = sectionRuns(map, bars);
  const phraseBars = half ? 16 : 8;
  const unitBars = ch.unitBars;
  const hasOutro = runs.some((r) => r.type === 'outro');

  // No outro section: cool down over the last few bars of a long enough song.
  if (!hasOutro && bars.length >= 24) {
    const last = runs[runs.length - 1];
    const take = Math.min(half ? 8 : 4, last.bars.length - 2);
    if (take >= 2) {
      const tail = last.bars.splice(last.bars.length - take, take);
      runs.push({ bars: tail, type: 'outro', energy: 0.2 });
    }
  }
  const feel = barFeels(map, bars, runs);
  // A drop in a section's last bars (too few for a move of their own) starts the next section early.
  for (let k = 0; k + 1 < runs.length; k++) {
    const bs = runs[k].bars;
    if (runs[k + 1].type === 'outro') continue;
    for (let j = Math.max(unitBars, bs.length - unitBars + 1); j < bs.length; j++) {
      if (feel.get(bs[j])!.drop) {
        runs[k + 1].bars.unshift(...bs.splice(j));
        break;
      }
    }
  }
  const feelsOf = (bs: readonly Bar[]) => bs.map((b) => feel.get(b)!);

  // 1. Plan the whole song (phrases, holds, kit slots), so the kit's genre
  //    accents can be measured on the danced time before anything is cast.
  const items: ReturnType<Choreographer['plan']> = [];
  const runsOf = new Map<SectionType, number>();
  for (const run of runs) runsOf.set(run.type, (runsOf.get(run.type) ?? 0) + 1);
  const seen = new Map<SectionType, number>();
  let warmedUp = false;
  for (const run of runs) {
    let barsLeft = run.bars.slice();
    let firstPhrase = true;
    const occ = seen.get(run.type) ?? 0;
    seen.set(run.type, occ + 1);
    const last = occ === (runsOf.get(run.type) ?? 1) - 1;
    const isPeak = run.type === 'chorus' || run.type === 'drop';
    const cooldown = run.type === 'outro';
    const typical = targetVigour(feelsOf(run.bars), run.type);
    // Warm-up: the song's first few bars stay gentle (unless it's already intro/outro).
    if (!warmedUp) {
      warmedUp = true;
      if (run.type !== 'intro' && !cooldown && barsLeft.length >= unitBars * 2 + 2) {
        const w = barsLeft.splice(0, unitBars * 2);
        items.push(...ch.plan(w, { section: run.type, energy: run.energy, warmup: true, memoKey: 'warmup', feels: feelsOf(w) }));
      }
    }
    while (barsLeft.length > 0) {
      let take = Math.min(phraseBars, barsLeft.length);
      if (barsLeft.length - take > 0 && barsLeft.length - take < unitBars) take = barsLeft.length;
      // A drop starts a new phrase (so its hold can run a whole phrase).
      for (let j = unitBars; j < take; j++) {
        if (feel.get(barsLeft[j])!.drop) {
          take = j;
          break;
        }
      }
      const pb = barsLeft.slice(0, take);
      barsLeft = barsLeft.slice(take);
      const pf = feelsOf(pb);
      // An intro warms up in its first phrase; a drop inside a (long) intro
      // means the song has properly started: dance it like a verse.
      const introDrop = run.type === 'intro' && !firstPhrase && !!pf[0]?.drop;
      items.push(...ch.plan(pb, {
        section: introDrop ? 'verse' : run.type,
        energy: run.energy,
        warmup: run.type === 'intro' && firstPhrase,
        cooldown,
        signature: isPeak && firstPhrase,
        // A drop opens with one unit of the combo, then gets to the heavy move.
        sigUnits: intensity === 'chill' ? 1 : run.type === 'drop' || pf[0]?.drop ? 1 : 2,
        memoKey: run.type,
        occ,
        last,
        typical,
        feels: pf,
      }));
      firstPhrase = false;
    }
  }
  // 2. The kit's genre accents; 3. dance it, casting each kit move on first use.
  ch.assignGenres(items);
  ch.spreadGlobal(items);
  ch.link(items);
  for (const it of items) ch.emit(out, it);
  // 4. The hard rule: no card under a bar / MIN_CARD_SEC (the pickup before the
  //    first bar becomes a lead-in of the first move, leftovers parts of moves).
  if (pickup > 0) out.unshift({ move: IDLE_MOVE, mirror: false, start: 0, span: pickup, half: false, origin: 0, section: firstType, sig: false, unitStart: false, phrase: -1, fill: true });
  const drops = new Set<number>();
  for (const b of bars) if (feel.get(b)!.drop) drops.add(b.start);
  const instances = enforceCards(out, { times: map.beats, bars: bars.map((b) => b.start), drops, mult: half ? 2 : 1 });
  // 5. No dash across the floor from one move into the next.
  smoothSteps(instances, map.beats);
  return { instances, signature: ch.signature, half, bpm, beats: N, times: map.beats, ...extra };
}

// ---------------------------------------------------------------------------
// Live planning

const LIVE_CYCLE: readonly { type: SectionType; energy: number }[] = [
  { type: 'verse', energy: 0.45 },
  { type: 'verse', energy: 0.55 },
  { type: 'chorus', energy: 0.8 },
];

/**
 * Extends a routine phrase by phrase while beats arrive. No sections are
 * known, so it uses a repeating verse / verse / chorus cycle at medium
 * intensity (the chorus phrases are the "bigger" ones and open with the
 * signature combo).
 */
/** Live planning work bound per extend() call (bad tempo data can't run away). */
const MAX_EXTEND_BEATS = 512;

export class LivePlanner {
  readonly half: boolean;
  private ch: Choreographer;
  private nextBeat: number;
  private k = 0;

  constructor(seedKey: string, intensity: Intensity, bpm: number, startBeat: number, opts: RoutineOpts = {}) {
    this.half = isHalfTime(bpm);
    // The level still sets difficulty; the verse/verse/chorus cycle keeps the
    // exertion at a medium level with periodic bigger phrases.
    this.ch = new Choreographer(`${seedKey}|live`, intensity, this.half, opts, bpm);
    this.ch.liveGenres = true;
    this.nextBeat = startBeat;
  }

  get signature(): readonly SigStep[] {
    return this.ch.signature;
  }

  /** Beat index where the next phrase will start. */
  get end(): number {
    return this.nextBeat;
  }

  /** Append phrases until the plan covers `untilBeat` (at most MAX_EXTEND_BEATS per call). */
  extend(out: MoveInstance[], untilBeat: number): void {
    const limit = Math.min(untilBeat, this.nextBeat + MAX_EXTEND_BEATS);
    while (this.nextBeat < limit) {
      const barLen = 4;
      const warm = this.k === 0;
      const nBars = warm ? (this.half ? 8 : 4) : this.half ? 16 : 8;
      const bars: Bar[] = [];
      for (let i = 0; i < nBars; i++) bars.push({ start: this.nextBeat + i * barLen, len: barLen });
      const c = LIVE_CYCLE[(this.k + 2) % LIVE_CYCLE.length];
      // Each cycle of the verse / verse / chorus loop counts as a new section run (motifs develop, choruses intensify).
      const occ = Math.floor((this.k + 2) / LIVE_CYCLE.length);
      this.ch.phrase(out, bars, warm
        ? { section: 'intro', energy: 0.3, warmup: true }
        : { section: c.type, energy: c.energy, signature: c.type === 'chorus', memoKey: c.type === 'chorus' ? 'chorus' : 'live-verse', occ });
      this.nextBeat += nBars * barLen;
      this.k++;
    }
  }
}
