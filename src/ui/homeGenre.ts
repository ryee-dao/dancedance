/**
 * The broad genre heading of a song for the home screen's "Sort by: Genre"
 * (homeSort.ts groupByGenre). Pure. Loaded on demand by the home screen: the
 * genre vocabulary it reads is large, and only this sort order needs it.
 *
 * The rule, from the genre machinery the choreographer already uses (no
 * per-song or per-artist table):
 *   - each of the song's genre names (best first) is placed in the broad
 *     families of the genre tree (genre/names.ts families(): "dance-pop" is
 *     pop and dance, "nu metal" is metal, rock and alternative);
 *   - the families are folded into a handful of headings people know
 *     (FAMILY_HEADING: metal and punk are under Rock, disco and funk share
 *     one heading ...); a name in a scene the choreographer recognises
 *     (songStyle.ts readGenre: K-pop, J-pop ...) counts for that scene;
 *   - the names VOTE: the first counts most (1, then 1/2, 1/3 ...), an
 *     album-level name half, and a name in several headings splits its vote.
 *     "Pop rock" alone says little; the rest of the list decides whether the
 *     song is more pop (Maroon 5's "Sugar") or more rock (Imagine Dragons'
 *     "Believer");
 *   - without the song's own names: its single store tag (iTunes), else the
 *     artist's usual genres at half weight; with nothing at all, null ("Genre
 *     not known yet").
 */

import type { GenreLevelName } from '../beat/cloud';
import { readGenre } from '../core/choreo/songStyle';
import { canonicalGenre, families, keyOf } from '../genre/names';
import type { GenreHeading } from './homeSort';

/** What is known of a song's genre (library.ts songGenres / songGenreLevels / songGenre / songArtistGenres). */
export interface GenreInfo {
  genres?: readonly string[];
  levels?: readonly GenreLevelName[];
  /** The single store tag (iTunes primary genre). */
  tag?: string;
  artistGenres?: readonly string[];
}

/** Headings: ID -> title. */
const HEADINGS = {
  pop: 'Pop',
  rock: 'Rock',
  hiphop: 'Hip-hop',
  rnb: 'R&B & soul',
  funk: 'Disco & funk',
  electronic: 'Electronic & dance',
  latin: 'Latin',
  reggae: 'Reggae & dancehall',
  country: 'Country',
  folk: 'Folk',
  jazz: 'Jazz & blues',
  classical: 'Classical',
  gospel: 'Gospel',
  world: 'World',
  other: 'Other',
} as const;
type HeadingId = keyof typeof HEADINGS;

/**
 * The broad families of the genre tree (its roots, names.ts) -> heading.
 * 'alternative' and 'dance' count only when nothing else places a name (WEAK_FAMILIES).
 */
const FAMILY_HEADING: ReadonlyMap<string, HeadingId> = new Map(
  Object.entries({
    pop: 'pop',
    rock: 'rock',
    metal: 'rock',
    punk: 'rock',
    alternative: 'rock',
    'hip hop': 'hiphop',
    'r&b': 'rnb',
    soul: 'rnb',
    funk: 'funk',
    disco: 'funk',
    electronic: 'electronic',
    dance: 'electronic',
    latin: 'latin',
    reggae: 'reggae',
    country: 'country',
    folk: 'folk',
    jazz: 'jazz',
    blues: 'jazz',
    classical: 'classical',
    gospel: 'gospel',
    world: 'world',
    novelty: 'other',
    'show tunes': 'other',
    "children's music": 'other',
  } satisfies Record<string, HeadingId>).map(([family, id]) => [keyOf(family), id]),
);

/**
 * Families that say how a song is marketed or used rather than what it sounds
 * like: 'alternative' ("indie pop" is pop) and 'dance' ("dance-pop" is pop,
 * "Euro disco" is disco; every song here is for dancing). They count only when
 * a name has no other family ("alternative" alone is Rock, "dance" alone is
 * Electronic & dance).
 */
const WEAK_FAMILIES: ReadonlySet<string> = new Set(['alternative', 'dance'].map(keyOf));

/** Weight of an album-level name next to a song-level one. */
const ALBUM_WEIGHT = 0.5;
/** Weight of the artist's usual genres, used only when the song has no names of its own. */
const ARTIST_WEIGHT = 0.5;

/** The headings one genre name votes for: a scene, else its families' headings. Empty when nothing places it. */
function headingsOf(name: string): { id: string; title: string }[] {
  const g = canonicalGenre(name);
  if (!g || g.form) return [];
  const scene = readGenre(name).scene;
  if (scene) return [{ id: `scene-${scene.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: scene }];
  const fams = families(g.key);
  const real = fams.filter((f) => !WEAK_FAMILIES.has(f));
  const ids = new Set<HeadingId>();
  for (const f of real.length ? real : fams) {
    const h = FAMILY_HEADING.get(f);
    if (h) ids.add(h);
  }
  return [...ids].map((id) => ({ id, title: HEADINGS[id] }));
}

/** The song's genre heading, or null when nothing is known. */
export function genreHeading(info: GenreInfo): GenreHeading | null {
  const votes = new Map<string, { title: string; w: number; first: number }>();
  let order = 0;
  const vote = (names: readonly string[], weightOf: (i: number) => number): void => {
    names.forEach((name, i) => {
      const hs = headingsOf(name);
      for (const h of hs) {
        const v = votes.get(h.id) ?? { title: h.title, w: 0, first: order++ };
        v.w += weightOf(i) / hs.length;
        votes.set(h.id, v);
      }
    });
  };
  const own = info.genres?.length ? info.genres : null;
  if (own) {
    const levels = info.levels?.length === own.length ? info.levels : undefined;
    vote(own, (i) => (levels?.[i] === 'album' ? ALBUM_WEIGHT : 1) / (i + 1));
  }
  if (!votes.size && info.tag) vote([info.tag], () => 1);
  if (!votes.size && info.artistGenres?.length) vote(info.artistGenres, (i) => ARTIST_WEIGHT / (i + 1));
  let best: [string, { title: string; w: number; first: number }] | null = null;
  for (const e of votes) {
    // Ties: the heading the better-ranked name voted for first.
    if (!best || e[1].w > best[1].w + 1e-9 || (Math.abs(e[1].w - best[1].w) <= 1e-9 && e[1].first < best[1].first)) best = e;
  }
  return best ? { id: best[0], title: best[1].title } : null;
}
