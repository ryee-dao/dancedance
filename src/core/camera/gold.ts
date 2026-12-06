/**
 * Gold sections and drops for camera scoring, from a song's beat map.
 *
 * A drop is where the song hits: a 'drop' section's start, a bar the
 * analyser marked as a drop (bars.drops), a chorus coming in harder than
 * what was before it (the analyser calls many a drop a chorus: the passage
 * comes back, so it reads as the song's chorus), or a re-entry (the bars'
 * intensity jumping back up after a bar or two's break in a passage that
 * was up before it). Marks closer than
 * BOOM_GAP are one drop. A song with none of these takes its chorus starts.
 * Every drop gets the boom, also the ones inside a gold section.
 *
 * Gold sections are the song's climaxes: a section opens on a drop and runs
 * for as long as the music stays up there. Every judged beat in one is a
 * gold beat: hit Good or better it scores double (score.ts GOLD_BONUS).
 *
 * Where a section ends: at the first point after its first MIN_BARS bars
 * where two bars in a row fall clearly below the level the drop came in at
 * (bar readings: energy with some bass, FALL_AWAY under the drop's first
 * bars, and never below the song's own middle), or where the analyser's
 * section the drop is in ends, whichever comes first; and at most MAX_BARS
 * bars / MAX_SECTION_S long, so a long chorus is not all gold. A map
 * without bar readings ends it with its section (capped the same way).
 *
 * A drop whose first bars are under the song's middle opens no section
 * (unless the song has no other). A later drop inside a section (or right
 * after it) carries it on: the
 * section then ends where that drop's own section would, up to
 * MAX_MERGED_S in all. A drop after a section starts a new one.
 *
 * Gold stays the song's high points: past GOLD_BUDGET of the song, the
 * longest sections are cut back (never under MIN_BARS), then the weakest
 * left out, one section always kept.
 *
 * The level (rules.ts goldLength) can let sections run longer: MAX_BARS,
 * MAX_SECTION_S and MAX_MERGED_S scaled by it (Sweaty: 1.25), with the level's own budget (rules.ts goldBudget; Sweaty: 45% of the song).
 * Longer only where the song stays up: a section still ends where the music
 * falls away or its analyser section ends. Which drops carry a section on is
 * decided at the normal length, so the extra length never joins two
 * sections; and a longer section ends at least GOLD_GRACE before the next
 * one starts (the "gold soon" cue and the multiplier settling back need
 * the room), never shorter than its normal length.
 *
 * Pure TypeScript (no DOM). A song with no map yet (its beat learned live)
 * has no drops and no gold.
 */

import type { BeatMap } from '../analysis/beatmap';
import type { Intensity } from '../choreo/generator';
import { rulesFor } from './rules';

/** Nothing counts this early in a song (s): the song is only just starting. */
export const MIN_MOMENT = 1;
/** Booms at least this far apart (s): marks closer than this are the same moment. */
export const BOOM_GAP = 4;
/** A chorus is a drop when its energy (0..1 within the song) is at least this much above the section before it. */
export const CHORUS_RISE = 0.05;
/** A re-entry: two bars' intensity (0..1) this much above the two bars before them... */
export const REENTRY_JUMP = 0.3;
/** A judged beat this much before a drop (s) is already in its gold section (section starts are not exactly on a beat). */
export const GOLD_EARLY = 0.1;

/** A gold section is at least this many bars long (unless the song's end comes sooner)... */
export const MIN_BARS = 4;
/** ...and from one drop at most this many bars... */
export const MAX_BARS = 8;
/** ...and this many seconds (slow songs' bars are long)... */
export const MAX_SECTION_S = 20;
/** ...and carried on by later drops inside it, at most this many seconds in all. */
export const MAX_MERGED_S = 32;
/** Most of a song (share of its length) that is gold. */
export const GOLD_BUDGET = 0.3;
/**
 * A section made longer by the level ends at least this long before the next
 * section starts: GOLD_GRACE_BARS bars, and never under GOLD_GRACE_S seconds
 * (the gold look fading out, the multiplier settling back, then the "gold
 * soon" cue's 2.5 s lead-in, cameraScoring.ts GOLD_CUE_AHEAD).
 */
export const GOLD_GRACE_BARS = 2;
export const GOLD_GRACE_S = 4;

/** How long gold sections may run: the constants above, scaled by the level's goldLength (rules.ts). */
export interface GoldLimits {
  maxBars: number;
  maxSectionS: number;
  maxMergedS: number;
  budget: number;
}
export function goldLimits(factor = 1, budget?: number): GoldLimits {
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return { maxBars: Math.round(MAX_BARS * f), maxSectionS: MAX_SECTION_S * f, maxMergedS: MAX_MERGED_S * f, budget: Math.min(1, budget ?? GOLD_BUDGET * f) };
}
const BASE_LIMITS = goldLimits(1);
/** The drop's level is its first this many bars' intensity... */
const LEVEL_BARS = 4;
/** ...and the section ends where two bars in a row fall this far (0..1) below it. */
export const FALL_AWAY = 0.2;
/** The song's "middle" intensity is this quantile of its bars (a drop under it is no climax, and a section never counts as up there below it). */
export const MIDDLE_Q = 0.35;
/** Bass's share of a bar's intensity (the rest is its energy reading). */
const BASS_SHARE = 1 / 3;

/** One gold section: song time from its first drop to its end (s). */
export interface GoldSection {
  start: number;
  end: number;
  /** The drops (booms) in it, the first one its start. */
  drops: number[];
}

export interface GoldPlan {
  /** Drop times (song time, s), increasing: where the booms go (inside gold sections and, rarely, outside after cuts). */
  drops: number[];
  /** Section start times (s), increasing: the "gold coming" cue. */
  gold: number[];
  /** The gold sections, in order, not overlapping. */
  sections: GoldSection[];
}

/** Times ascending, ones closer than `gap` to the last kept dropped. */
function thin(times: number[], gap: number): number[] {
  const out: number[] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    if (!Number.isFinite(t) || t < MIN_MOMENT) continue;
    if (out.length && t - out[out.length - 1] < gap) continue;
    out.push(t);
  }
  return out;
}

/** The drops and gold sections of a song from its map, at a level (its rules' goldLength; none: the normal length). */
export function goldPlan(map: BeatMap | null | undefined, level?: Intensity | null): GoldPlan {
  if (!map) return { drops: [], gold: [], sections: [] };
  const marks: number[] = [];
  map.sections.forEach((s, i) => {
    const before = map.sections[i - 1];
    if (s.type === 'drop' || (s.type === 'chorus' && before && s.energy - before.energy >= CHORUS_RISE)) marks.push(s.start);
  });
  for (const bar of map.bars?.drops ?? []) marks.push(barStart(map, bar));
  marks.push(...reentries(map));
  let drops = thin(marks.filter((t) => t < map.duration), BOOM_GAP);
  if (!drops.length) drops = thin(map.sections.filter((s) => s.type === 'chorus').map((s) => s.start), BOOM_GAP);
  const rules = level ? rulesFor(level) : null;
  const sections = goldSections(map, drops, rules?.goldLength ?? 1, rules?.goldBudget);
  // Booms only where gold is: a drop the budget left out of every section stays quiet.
  const kept = sections.flatMap((s) => s.drops);
  return { drops: kept, gold: sections.map((s) => s.start), sections };
}

/** Bars where the intensity jumps back up after a short break (re-entries; see REENTRY_JUMP), as song times. */
export function reentries(map: BeatMap): number[] {
  const out: number[] = [];
  const n = map.downbeats.length;
  if (!map.bars || map.bars.energy.length < n) return out;
  const middle = middleLevel(map);
  for (let k = 4; k + 1 < n; k++) {
    const now = (barLevel(map, k) + barLevel(map, k + 1)) / 2;
    const gap = (barLevel(map, k - 2) + barLevel(map, k - 1)) / 2;
    // (Back: the music was up before the break too, so an intro building up is not one.)
    const was = (barLevel(map, k - 4) + barLevel(map, k - 3)) / 2;
    if (now - gap >= REENTRY_JUMP && now >= middle && was >= middle) out.push(barStart(map, k));
  }
  return out;
}
/** A bar's intensity 0..1 from its readings (energy with some bass), or NaN without readings. */
function barLevel(map: BeatMap, k: number): number {
  const e = map.bars?.energy.charCodeAt(k), b = map.bars?.bass.charCodeAt(k);
  if (e === undefined || b === undefined || Number.isNaN(e) || Number.isNaN(b)) return NaN;
  return ((1 - BASS_SHARE) * (e - 48) + BASS_SHARE * (b - 48)) / 9;
}

/** Song time where bar k starts (the song's end past the last bar). */
function barStart(map: BeatMap, k: number): number {
  const i = map.downbeats[k];
  return i === undefined ? map.duration : (map.beats[i] ?? map.duration);
}

/** The middle of the song's bar intensities (a section never counts as "up there" below it). */
function middleLevel(map: BeatMap): number {
  const n = map.downbeats.length;
  const v: number[] = [];
  for (let k = 0; k < n; k++) {
    const x = barLevel(map, k);
    if (Number.isFinite(x)) v.push(x);
  }
  if (!v.length) return NaN;
  v.sort((a, b) => a - b);
  return v[Math.floor(v.length * MIDDLE_Q)];
}

/** Where a section opened by drop `d` ends on its own (see the file comment), and the level it came in at (NaN without bar readings). */
function sectionFrom(map: BeatMap, d: number, middle: number, barS: number, lim: GoldLimits = BASE_LIMITS): { end: number; level: number } {
  const nBars = map.downbeats.length;
  const hasBars = !!map.bars && map.bars.energy.length >= nBars && nBars > 0;
  // The analyser's section the drop is in (a drop on a section's start is in that section).
  const sec = map.sections.find((s) => d >= s.start - 0.5 && d < s.end - 0.5);
  let end = Math.min(sec ? sec.end : map.duration, map.duration, d + lim.maxSectionS);
  // The bar the drop comes in on.
  let k0 = -1;
  for (let k = 0; k < nBars; k++) {
    if (barStart(map, k) >= d - 0.5) {
      k0 = k;
      break;
    }
  }
  if (!hasBars || k0 < 0) {
    end = Math.min(end, d + lim.maxBars * barS);
    return { end: Math.max(end, Math.min(d + MIN_BARS * barS, map.duration)), level: NaN };
  }
  let level = 0, n = 0;
  for (let k = k0; k < Math.min(nBars, k0 + LEVEL_BARS); k++) {
    level += barLevel(map, k);
    n++;
  }
  level /= Math.max(1, n);
  const floor = Math.max(level - FALL_AWAY, Number.isFinite(middle) ? middle : 0);
  end = Math.min(end, barStart(map, k0 + lim.maxBars));
  for (let k = k0 + MIN_BARS; k + 1 < nBars; k++) {
    const at = barStart(map, k);
    if (at >= end) break;
    if (barLevel(map, k) < floor && barLevel(map, k + 1) < floor) {
      end = at;
      break;
    }
  }
  // At least MIN_BARS, unless the song's end comes first.
  return { end: Math.max(end, Math.min(barStart(map, k0 + MIN_BARS), map.duration)), level };
}

/**
 * The gold sections opened (and carried on) by the drops, within the song's
 * budget (see the file comment). `factor`: the level's goldLength (1: the
 * normal length).
 */
export function goldSections(map: BeatMap, drops: readonly number[], factor = 1, budgetShare?: number): GoldSection[] {
  const nBars = map.downbeats.length;
  const middle = middleLevel(map);
  const lim = goldLimits(factor, budgetShare);
  const longer = lim.maxBars > BASE_LIMITS.maxBars || lim.maxSectionS > BASE_LIMITS.maxSectionS || lim.maxMergedS > BASE_LIMITS.maxMergedS;
  // A typical bar (s).
  const barS = nBars > 1 ? (barStart(map, nBars - 1) - barStart(map, 0)) / (nBars - 1) : 2;
  // `base`: where the section ends at the normal length (which drops carry it on is decided by that).
  type Sec = GoldSection & { level: number; base: number };
  const out: Sec[] = [];
  const weak: Sec[] = [];
  for (const d of drops) {
    const own = sectionFrom(map, d, middle, barS);
    const long = longer ? sectionFrom(map, d, middle, barS, lim) : own;
    const cur = out[out.length - 1];
    // Inside the open section, or a bar or less after it: it carries the section on.
    if (cur && d <= cur.base + barS) {
      cur.drops.push(d);
      cur.base = Math.min(Math.max(cur.base, own.end), cur.start + MAX_MERGED_S);
      cur.end = Math.max(cur.base, Math.min(Math.max(cur.end, long.end), cur.start + lim.maxMergedS));
    } else if (!(own.level < middle)) out.push({ start: d, end: Math.max(own.end, long.end), base: own.end, drops: [d], level: own.level });
    else weak.push({ start: d, end: Math.max(own.end, long.end), base: own.end, drops: [d], level: own.level });
  }
  // A drop that comes in under the song's middle is no climax; a song with no other takes its strongest.
  if (!out.length && weak.length) out.push(weak.reduce((a, b) => (b.level > a.level ? b : a)));
  // The extra length stops a grace period short of the next section (never under the normal length).
  const grace = Math.max(GOLD_GRACE_S, GOLD_GRACE_BARS * barS);
  for (let i = 0; i + 1 < out.length; i++) {
    const s = out[i];
    if (s.end > s.base) s.end = Math.max(s.base, Math.min(s.end, out[i + 1].start - grace));
  }
  // The budget: cut the longest back a bar at a time, then leave out the weakest.
  const budget = lim.budget * map.duration;
  const total = () => out.reduce((a, s) => a + s.end - s.start, 0);
  const minLen = MIN_BARS * barS;
  while (total() > budget + 1e-6) {
    let longest: GoldSection | null = null;
    for (const s of out) if (s.end - s.start > minLen + 1e-6 && (!longest || s.end - s.start > longest.end - longest.start)) longest = s;
    if (!longest) break;
    longest.end = Math.max(longest.start + minLen, longest.end - barS, Math.min(longest.end, longest.start + minLen));
    longest.drops = longest.drops.filter((d) => d < longest!.end);
  }
  while (out.length > 1 && total() > budget + 1e-6) {
    let weakest = 0;
    for (let i = 1; i < out.length; i++) if (!(out[i].level >= out[weakest].level)) weakest = i;
    out.splice(weakest, 1);
  }
  return out.map(({ start, end, drops }) => ({ start, end, drops }));
}

/**
 * The gold section the judged beat at `t` is in, or null: from GOLD_EARLY
 * before its drop (a drop is not exactly on a beat) to its end.
 */
export function goldSectionAt(sections: readonly GoldSection[], t: number): GoldSection | null {
  for (const s of sections) {
    if (s.start - GOLD_EARLY > t) return null;
    if (t < s.end) return s;
  }
  return null;
}

/** The next gold moment at or after song time t less `after` (s), or null: for the "gold beat coming" cue. */
export function nextGold(gold: readonly number[], t: number, after = 0): number | null {
  for (const g of gold) if (g >= t - after) return g;
  return null;
}

/**
 * The pulse under a gold section's beats: full on a drop, fading over
 * KICK_SETTLE_S to KICK_SETTLE (nothing). It only carries the drop's weight
 * on for a bar or two: the app's clock and beat grid are not tight enough to
 * the song's own drums to play along with them for a whole section.
 */
export const KICK_SETTLE = 0;
export const KICK_SETTLE_S = 4;

/** How loud (0..1) the kick under the beat at `t` in section `s` is: from its latest drop at or before t, full there and settling. */
export function kickLevel(s: GoldSection, t: number): number {
  let from = s.start;
  for (const d of s.drops) if (d <= t + GOLD_EARLY) from = d;
  const k = Math.max(0, 1 - (t - from) / KICK_SETTLE_S);
  return KICK_SETTLE + (1 - KICK_SETTLE) * k;
}
