/**
 * A song's primary artist: the ONE act its credit is filed under (the home
 * screen's "Artist (A–Z)" headings). Pure.
 *
 * Text alone can't tell "one act with & in its name" (Earth, Wind & Fire,
 * Simon & Garfunkel, Tyler, The Creator, AC/DC, Florence + the Machine) from
 * "two acts billed together" (ROSÉ & Bruno Mars, NAV & Gunna). So:
 *
 *   - officialPrimary(): what the genre lookup's music databases credited.
 *     MusicBrainz's artist source (`musicbrainz-artist`) resolves the song's
 *     artist-credit, a list of separately credited artists, and stores the one
 *     it used in its ref: "artist/<mbid> (<name>; credited on the song)". The
 *     iTunes artist source stores the track's one primary artist the same way
 *     ("artist/<id> (<name>)"). No extra request: these answers are already in
 *     every stored lookup. A name is accepted only when it is the whole credit
 *     (one act) or the credit's first billed part, ending where the credit text
 *     has a joiner (",", "&", "+", "/", "x", "and", "with", "vs"), so a database
 *     answer about another artist is never taken.
 *   - creditLead(): the safe text rule when nothing is known yet: only a
 *     featuring part is cut ("ft.", "feat.", "featuring", "(with …)"); "&", ",",
 *     "x", "+", "/" and "and" are never split by text alone.
 */
import { normalizeName } from '../beat/cloud';

/** A trailing featuring part: " ft. X", " feat X", " featuring X", or bracketed "(feat. X)", "[ft. X]", "(with X)". */
const FEAT = /\s*[([]\s*(?:feat\.?|ft\.?|featuring|with)\s[\s\S]*$|\s+(?:feat\.?|ft\.?|featuring)\s[\s\S]*$/i;

/** Hyphen look-alikes (MusicBrainz writes "a‐ha" with U+2010) read as "-"; spaces collapsed. */
export function cleanArtistName(name: string): string {
  return name.replace(/[‐‑‒–−]/g, '-').replace(/\s+/g, ' ').trim();
}

/** The text rule: the credit without its featuring part ("Mark Ronson ft. Bruno Mars" -> "Mark Ronson"); "&", "," ... kept. */
export function creditLead(artist: string): string {
  const a = cleanArtistName(artist);
  const cut = a.replace(FEAT, '').trim();
  return cut || a;
}

/** Comparison key: no accents, case, punctuation or "and". */
function key(s: string): string {
  return normalizeName(s).replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Places where a credit's text bills a second act: before each joiner. */
const JOINER = /\s*(?:,|&|\+|\/|;|×|\band\b|\bx\b|\bwith\b|\bvs\.?)\s*/gi;

/** Whether `name` is the whole (featuring-less) credit, or its leading part up to a joiner. */
export function namesCredit(artist: string, name: string): boolean {
  const lead = creditLead(artist);
  const k = key(name);
  if (!k) return false;
  if (key(lead) === k) return true;
  for (const m of lead.matchAll(JOINER)) {
    if (m.index && key(lead.slice(0, m.index)) === k) return true;
  }
  return false;
}

/** Just enough of a stored source answer (src/genre SourceOutcome). */
type Said = { status?: unknown; ref?: unknown } | undefined;

/** "artist/<mbid> (<name>; <how>)" from the MusicBrainz artist source. */
const MB_REF = /^artist\/[0-9a-f-]{36} \((.+); (credited on the song|the only artist of this name)\)$/;
/** "artist/<id> (<name>)" from the iTunes artist source. */
const ITUNES_REF = /^artist\/\d+ \((.+)\)$/;

/**
 * The primary artist the lookup's databases credited, in their spelling, or
 * undefined when they don't say (not looked up yet, no match, a name that
 * isn't part of this credit).
 */
export function officialPrimary(artist: string, sources: Readonly<Record<string, Said>> | null | undefined): string | undefined {
  if (!sources || !artist.trim()) return undefined;
  const mb = sources['musicbrainz-artist'];
  const m = typeof mb?.ref === 'string' && mb.status !== 'failed' ? MB_REF.exec(mb.ref) : null;
  if (m) {
    const name = cleanArtistName(m[1]);
    // Credited on the song: the credit's own separately credited artist. Found by a name search only (the
    // song didn't confirm it): only when it is the whole credit, since the search asked the text's first part.
    if (m[2] === 'credited on the song' ? namesCredit(artist, name) : key(name) === key(creditLead(artist))) return name;
  }
  const it = sources['itunes-artist'];
  const i = typeof it?.ref === 'string' && it.status === 'found' ? ITUNES_REF.exec(it.ref) : null;
  if (i) {
    const name = cleanArtistName(i[1]);
    if (namesCredit(artist, name)) return name;
  }
  return undefined;
}
