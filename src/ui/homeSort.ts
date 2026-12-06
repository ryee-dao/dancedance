/**
 * The home screen's "Sort by" orders other than Default: every song in one
 * list, grouped under headings. Pure (no DOM, no store): the caller passes
 * the songs and what is known about them (tempo, genre heading), so the same
 * rules are unit-tested here.
 *
 *   - Song (A–Z): by title, under letter headings ("A", "B", ... "#" for
 *     titles that start with a digit or symbol). A leading "The" is skipped.
 *     Songs whose title isn't known yet come last.
 *   - Artist (A–Z): one heading per primary artist (one act: "Mark Ronson ft.
 *     Bruno Mars" is under Mark Ronson, "Earth, Wind & Fire" stays whole; see
 *     genre/primaryArtist.ts), artists in alphabetical order (a leading "The"
 *     is skipped: "The Weeknd" is among the Ws), each artist's songs by title. Songs whose artist isn't known (a playlist video whose
 *     title is still loading) come last.
 *   - Genre: under broad genre headings (homeGenre.ts decides each song's);
 *     headings with fewer than GENRE_MIN songs are folded into "Other", and
 *     songs whose genre isn't known yet come last.
 *   - BPM: slowest to fastest under tempo ranges; songs whose tempo isn't
 *     known yet come last.
 */

import type { HomeSort } from '../store';
import { creditLead } from '../genre/primaryArtist';
import type { Song } from './library';

export interface SortGroup {
  id: string;
  title: string;
  songs: Song[];
}

/** The five orders, in the order the control shows them. */
export const SORT_CHOICES: readonly { value: HomeSort; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'song', label: 'Song (A–Z)' },
  { value: 'artist', label: 'Artist (A–Z)' },
  { value: 'genre', label: 'Genre' },
  { value: 'bpm', label: 'BPM' },
];

/** A genre heading with fewer songs than this is folded into "Other" (no long tail of one-song headings). */
export const GENRE_MIN = 3;

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** An artist name as it is sorted: no accents, no leading "The ", trimmed. */
export function artistSortKey(artist: string): string {
  return artist
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/^the\s+/i, '');
}

/** Artist, then title, then video ID (so the order never depends on the input order). */
function byArtistTitle(a: Song, b: Song): number {
  return (
    collator.compare(artistSortKey(a.artist ?? ''), artistSortKey(b.artist ?? '')) ||
    collator.compare(a.title ?? '', b.title ?? '') ||
    (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0)
  );
}

/** Title, then artist, then video ID. */
function byTitleArtist(a: Song, b: Song): number {
  return (
    collator.compare(artistSortKey(a.title ?? ''), artistSortKey(b.title ?? '')) ||
    collator.compare(artistSortKey(a.artist ?? ''), artistSortKey(b.artist ?? '')) ||
    (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0)
  );
}

/** The letter heading of a name (a title or an artist): "A".."Z", or "#" for a digit, symbol or non-Latin script. */
export function artistLetter(artist: string): string {
  const c = artistSortKey(artist).charAt(0).toUpperCase();
  return c >= 'A' && c <= 'Z' ? c : '#';
}

/** Song (A–Z): by title under letter headings ("#" first, as in a phone's contacts), unknown titles last. */
export function groupBySong(songs: readonly Song[]): SortGroup[] {
  const known = songs.filter((s) => s.title?.trim()).sort(byTitleArtist);
  const unknown = songs.filter((s) => !s.title?.trim()).sort(byTitleArtist);
  // "#" (digits, symbols, other scripts) is one group, first; the letters follow in order.
  const hash: Song[] = [];
  const letters: SortGroup[] = [];
  for (const s of known) {
    const letter = artistLetter(s.title!);
    if (letter === '#') {
      hash.push(s);
      continue;
    }
    const last = letters[letters.length - 1];
    if (last?.title === letter) last.songs.push(s);
    else letters.push({ id: `letter-${letter.toLowerCase()}`, title: letter, songs: [s] });
  }
  const groups: SortGroup[] = [];
  if (hash.length) groups.push({ id: 'letter-other', title: '#', songs: hash });
  groups.push(...letters);
  if (unknown.length) groups.push({ id: 'song-unknown', title: 'Title not known yet', songs: unknown });
  return groups;
}

/**
 * The key two spellings of one artist share: no accents, case, punctuation or
 * spaces, no leading "The" ("Beyoncé" / "Beyonce", "a-ha" / "a‐ha", "Panic! At
 * The Disco" / "Panic! at the Disco").
 */
export function artistGroupKey(artist: string): string {
  return artistSortKey(artist)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Artist (A–Z): one heading per primary artist, artists in alphabetical order,
 * each artist's songs by title, unknown artists last. `primaryOf` gives a
 * song's primary artist (one act: library.ts songPrimaryArtist); by default the
 * credit's text without its featuring part (genre/primaryArtist.ts creditLead).
 * A heading is titled with its most used spelling (the first, on a tie).
 */
export function groupByArtist(songs: readonly Song[], primaryOf: (song: Song) => string | null = (s) => (s.artist?.trim() ? creditLead(s.artist) : null)): SortGroup[] {
  const buckets = new Map<string, { names: Map<string, number>; songs: Song[] }>();
  const unknown: Song[] = [];
  for (const s of songs) {
    const name = s.artist?.trim() ? primaryOf(s)?.trim() : '';
    const key = name ? artistGroupKey(name) || name.toLowerCase() : '';
    if (!name || !key) {
      unknown.push(s);
      continue;
    }
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { names: new Map(), songs: [] }));
    b.names.set(name, (b.names.get(name) ?? 0) + 1);
    b.songs.push(s);
  }
  const byTitle = (a: Song, b: Song) => collator.compare(a.title ?? '', b.title ?? '') || (a.videoId < b.videoId ? -1 : a.videoId > b.videoId ? 1 : 0);
  const named = [...buckets.entries()].map(([key, b]) => {
    let title = '';
    let n = 0;
    for (const [name, c] of b.names) if (c > n) [title, n] = [name, c];
    return { key, title, songs: b.songs.sort(byTitle) };
  });
  named.sort((a, b) => collator.compare(artistSortKey(a.title), artistSortKey(b.title)) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const groups: SortGroup[] = named.map((g, i) => ({ id: `artist-${i}-${g.key.replace(/[^a-z0-9]+/g, '-') || 'x'}`, title: g.title, songs: g.songs }));
  if (unknown.length) groups.push({ id: 'artist-unknown', title: 'Artist not known yet', songs: unknown.sort(byArtistTitle) });
  return groups;
}

/** A song's genre heading: a stable ID and the title shown. */
export interface GenreHeading {
  id: string;
  title: string;
}

/**
 * Genre: headings in alphabetical order, then "Other" (headings smaller than
 * `min`), then "Genre not known yet". Songs inside a heading by artist, then title.
 */
export function groupByGenre(
  songs: readonly Song[],
  headingOf: (song: Song) => GenreHeading | null,
  min = GENRE_MIN,
): SortGroup[] {
  const byId = new Map<string, SortGroup>();
  const unknown: Song[] = [];
  /** Songs whose heading is "other" itself, and (below) those of headings too small to keep. */
  const other: Song[] = [];
  for (const s of songs) {
    const h = headingOf(s);
    if (!h) {
      unknown.push(s);
      continue;
    }
    if (h.id === 'other') {
      other.push(s);
      continue;
    }
    let g = byId.get(h.id);
    if (!g) byId.set(h.id, (g = { id: `genre-${h.id}`, title: h.title, songs: [] }));
    g.songs.push(s);
  }
  const named: SortGroup[] = [];
  for (const g of byId.values()) {
    if (g.songs.length >= min) named.push(g);
    else other.push(...g.songs);
  }
  named.sort((a, b) => collator.compare(a.title, b.title));
  const groups = [...named];
  if (other.length) groups.push({ id: 'genre-other', title: 'Other', songs: other });
  if (unknown.length) groups.push({ id: 'genre-unknown', title: 'Genre not known yet', songs: unknown });
  for (const g of groups) g.songs.sort(byArtistTitle);
  return groups;
}

/** Tempo ranges for BPM headings: [lowest BPM in the range, title]. */
export const BPM_RANGES: readonly (readonly [number, string])[] = [
  [0, 'Under 90 BPM'],
  [90, '90–109 BPM'],
  [110, '110–129 BPM'],
  [130, '130–149 BPM'],
  [150, '150 BPM and up'],
];

/** BPM: slowest to fastest under tempo ranges (empty ranges left out), then the songs whose tempo isn't known yet. */
export function groupByBpm(songs: readonly Song[], bpmOf: (song: Song) => number | null): SortGroup[] {
  const known: [Song, number][] = [];
  const unknown: Song[] = [];
  for (const s of songs) {
    const bpm = bpmOf(s);
    if (bpm !== null && bpm > 0) known.push([s, bpm]);
    else unknown.push(s);
  }
  known.sort((a, b) => a[1] - b[1] || byArtistTitle(a[0], b[0]));
  const groups: SortGroup[] = [];
  for (const [s, bpm] of known) {
    let r = 0;
    while (r + 1 < BPM_RANGES.length && bpm >= BPM_RANGES[r + 1][0]) r++;
    const id = `bpm-${BPM_RANGES[r][0]}`;
    const last = groups[groups.length - 1];
    if (last?.id === id) last.songs.push(s);
    else groups.push({ id, title: BPM_RANGES[r][1], songs: [s] });
  }
  if (unknown.length) groups.push({ id: 'bpm-unknown', title: 'Tempo not known yet', songs: unknown.sort(byArtistTitle) });
  return groups;
}
