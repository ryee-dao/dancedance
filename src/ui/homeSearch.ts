/**
 * The home screen's song search: which library songs a typed query matches,
 * by title and artist. Pure (the home screen filters with it as you type;
 * nothing is looked up online: adding a new song is songSearch.ts).
 *
 *   - accents, case and punctuation don't count ("beyonce" finds "Beyoncé",
 *     "acdc" finds "AC/DC", "dont" finds "Don't");
 *   - every word of the query must match, in any order ("weeknd blinding");
 *   - a query word matches from the start of a word of the title or artist, and
 *     may run on across words ("twentyone", "acdc"): "on" finds "One More
 *     Time" but not "Coldplay";
 *   - stylised letters read plainly too ("pink" finds "P!nk", "kesha" "Ke$ha"),
 *     and "and" matches "&".
 */

/** Accents off, lower case, "&" as "and". */
function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ');
}

/** "P!nk" -> "Pink", "Ke$ha" -> "Kesha" (a "!" or "$" between letters). */
function plainLetters(s: string): string {
  return s.replace(/(?<=\p{L})!(?=\p{L})/gu, 'i').replace(/(?<=\p{L})\$(?=\p{L})/gu, 's');
}

/** The words of a text: runs of letters and digits. */
function words(s: string): string[] {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The query's words, punctuation dropped inside a word ("don't" -> "dont", "ac/dc" -> "acdc"); [] for no query. */
export function searchTerms(query: string): string[] {
  return fold(query)
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]+/gu, ''))
    .filter(Boolean);
}

/** For each word of a field: the rest of the field from that word on, without spaces (prefix matching across words). */
function tails(text: string): string[] {
  const out: string[] = [];
  for (const variant of new Set([text, plainLetters(text)])) {
    const w = words(variant);
    for (let i = 0; i < w.length; i++) out.push(w.slice(i).join(''));
  }
  return out;
}

/** What a song is searched by: its title and artist (and any other names, such as its primary artist). */
export type SearchFields = readonly (string | null | undefined)[];

/** A song's searchable form; build once per song and reuse while the query changes. */
export function searchIndex(fields: SearchFields): string[] {
  return fields.flatMap((f) => (f ? tails(f) : []));
}

/** Whether every query word starts one of the indexed tails. No terms: everything matches. */
export function matchesTerms(terms: readonly string[], index: readonly string[]): boolean {
  return terms.every((t) => index.some((tail) => tail.startsWith(t)));
}

/** Whether a song's fields match a typed query. */
export function songMatches(query: string, fields: SearchFields): boolean {
  return matchesTerms(searchTerms(query), searchIndex(fields));
}
