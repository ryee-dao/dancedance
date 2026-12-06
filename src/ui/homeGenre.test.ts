import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { genreHeading, type GenreInfo } from './homeGenre';
import { groupByGenre } from './homeSort';
import type { Song } from './library';

const title = (info: GenreInfo) => genreHeading(info)?.title ?? null;

describe('genreHeading', () => {
  it('folds fine-grained names into broad headings', () => {
    expect(title({ genres: ['trap', 'southern hip hop', 'hip hop'] })).toBe('Hip-hop');
    expect(title({ genres: ['nu metal', 'alternative metal', 'rap rock'] })).toBe('Rock');
    expect(title({ genres: ['dance-pop', 'electropop', 'pop'] })).toBe('Pop');
    expect(title({ genres: ['disco', 'funk', 'soul'] })).toBe('Disco & funk');
    expect(title({ genres: ['progressive house', 'house', 'EDM'] })).toBe('Electronic & dance');
    expect(title({ genres: ['reggaeton', 'Latin pop', 'latin trap'] })).toBe('Latin');
  });

  it('a scene the choreographer knows is its own heading', () => {
    expect(genreHeading({ genres: ['K-pop', 'dance-pop', 'pop', 'disco'] })).toEqual({ id: 'scene-k-pop', title: 'K-pop' });
  });

  it('"dance" and "alternative" only decide when nothing else does', () => {
    expect(title({ genres: ['indie pop', 'alt-pop'] })).toBe('Pop');
    expect(title({ genres: ['Euro disco', 'europop', 'disco'] })).toBe('Disco & funk');
    expect(title({ genres: ['alternative'] })).toBe('Rock');
    expect(title({ genres: ['dance'] })).toBe('Electronic & dance');
  });

  it('the rest of the list decides an in-between name such as "pop rock"', () => {
    expect(title({ genres: ['pop rock', 'funk-pop', 'disco', 'pop', 'electropop'] })).toBe('Pop');
    expect(title({ genres: ['pop rock', 'alternative rock', 'indie rock', 'rock', 'pop'] })).toBe('Rock');
  });

  it('album-level names count half', () => {
    const genres = ['hip hop', 'rock', 'hard rock', 'rock and roll'];
    expect(title({ genres, levels: ['song', 'song', 'song', 'song'] })).toBe('Rock');
    expect(title({ genres, levels: ['song', 'album', 'album', 'album'] })).toBe('Hip-hop');
  });

  it('falls back to the store tag, then the artist, then nothing', () => {
    expect(title({ tag: 'Hip-Hop/Rap' })).toBe('Hip-hop');
    expect(title({ genres: [], tag: 'Country' })).toBe('Country');
    expect(title({ artistGenres: ['K-pop', 'dance-pop'] })).toBe('K-pop');
    expect(title({ genres: ['ballad'] })).toBeNull();
    expect(title({})).toBeNull();
  });
});

describe('Sort by Genre over the published catalogue (starter pack + added songs)', () => {
  // The app's sources for these songs: songs.json for added songs, the cloud index for the rest.
  const index = JSON.parse(readFileSync('public/beatmaps/index.json', 'utf8')).songs as Record<string, { genres?: string[]; genreLevels?: GenreInfo['levels']; genre?: string; artistGenres?: string[] }>;
  const starter = JSON.parse(readFileSync('src/data/starter.json', 'utf8')) as { videoId: string; title: string; artist: string }[];
  const added = JSON.parse(readFileSync('public/songs.json', 'utf8')).songs as { videoId: string; title: string; artist: string; genre?: string; genres?: string[]; genreLevels?: GenreInfo['levels']; artistGenres?: string[] }[];
  const info = new Map<string, GenreInfo>();
  const songs: Song[] = [];
  for (const s of added) {
    if (info.has(s.videoId)) continue;
    const e = index[s.videoId] ?? {};
    info.set(s.videoId, s.genres?.length ? { genres: s.genres, levels: s.genreLevels, tag: s.genre, artistGenres: s.artistGenres } : { genres: e.genres, levels: e.genreLevels, tag: s.genre ?? e.genre, artistGenres: s.artistGenres ?? e.artistGenres });
    songs.push({ videoId: s.videoId, title: s.title, artist: s.artist, source: 'added' });
  }
  for (const s of starter) {
    if (info.has(s.videoId)) continue;
    const e = index[s.videoId] ?? {};
    info.set(s.videoId, { genres: e.genres, levels: e.genreLevels, tag: e.genre, artistGenres: e.artistGenres });
    songs.push({ videoId: s.videoId, title: s.title, artist: s.artist, source: 'starter' });
  }
  const groups = groupByGenre(songs, (s) => genreHeading(info.get(s.videoId)!));

  it('a handful of headings, none a catch-all, every song placed', () => {
    expect(groups.length).toBeGreaterThanOrEqual(5);
    expect(groups.length).toBeLessThanOrEqual(12);
    for (const g of groups) expect(g.songs.length / songs.length).toBeLessThan(0.5);
    expect(groups.find((g) => g.id === 'genre-unknown')).toBeUndefined();
    const other = groups.find((g) => g.id === 'genre-other');
    expect(other?.songs.length ?? 0).toBeLessThan(songs.length * 0.1);
  });

  it('well-known songs land where people would look for them', () => {
    const where = (t: string) => groups.find((g) => g.songs.some((s) => s.title === t))?.title;
    expect(where('In the End')).toBe('Rock');
    expect(where('SICKO MODE')).toBe('Hip-hop');
    expect(where('Butter')).toBe('K-pop');
    expect(where('Uptown Funk')).toBe('Disco & funk');
    expect(where('Wake Me Up')).toBe('Electronic & dance');
    expect(where('Shake It Off')).toBe('Pop');
  });
});
