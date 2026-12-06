/**
 * The genre of the song being played, for the dancers' gold outfits
 * (core/coach/goldOutfit.ts): the home screen's genre heading for it
 * (homeGenre.ts genreHeading, from the same inputs home.ts gives it), as a
 * gear genre.
 *
 * The heading rule is loaded on demand (its genre vocabulary is large; the
 * same chunk the home screen's "Sort by: Genre" loads). warmGoldGenre()
 * starts that load when camera scoring starts, so it is normally there by
 * the first gold section; nothing waits for it. Until it is (or when the
 * song's genres are not known yet, or for a file), the answer is 'other'.
 * The song's genre lookups may land during the song: each gold section asks
 * again as it opens.
 */

import { gearGenre, type GearGenre } from '../../core/coach/goldOutfit';
import { songArtistGenres, songGenre, songGenreLevels, songGenres } from '../library';

let rule: Pick<typeof import('../homeGenre'), 'genreHeading'> | null = null;
let loading: Promise<void> | null = null;

/** Start loading the heading rule (once). */
export function warmGoldGenre(): void {
  loading ??= import('../homeGenre').then(
    (m) => {
      rule = m;
    },
    () => {
      // Couldn't load (offline, an old cached page): every song is 'other'; try again next time.
      loading = null;
    },
  );
}

/** The gear genre of a YouTube song (null id: a file) now: 'other' until its heading is known. */
export function goldGenreOf(videoId: string | null): GearGenre {
  warmGoldGenre();
  if (!videoId || !rule) return 'other';
  const h = rule.genreHeading({
    genres: songGenres(videoId),
    levels: songGenreLevels(videoId),
    tag: songGenre(videoId),
    artistGenres: songArtistGenres(videoId),
  });
  return gearGenre(h?.id);
}
