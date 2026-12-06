import { afterEach, describe, expect, it, vi } from 'vitest';
import { artistGroupKey, artistLetter, artistSortKey, groupByArtist, groupByBpm, groupByGenre, groupBySong, GENRE_MIN } from './homeSort';
import type { Song } from './library';

const song = (videoId: string, artist: string | null, title: string | null = videoId): Song => ({ videoId, title, artist, source: 'starter' });
const shape = (groups: { title: string; songs: Song[] }[]) => groups.map((g) => [g.title, g.songs.map((s) => s.videoId)]);

describe('groupBySong', () => {
  it('sorts by title under letter headings, skipping a leading "The" and accents', () => {
    const songs = [
      song('s', 'The Weeknd', 'Save Your Tears'),
      song('b', 'The Weeknd', 'Blinding Lights'),
      song('t', 'a-ha', 'The Sun Always Shines'),
      song('e', 'x', 'Éxtasis'),
      song('b2', 'ABBA', 'Bang-A-Boomerang'),
    ];
    expect(shape(groupBySong(songs))).toEqual([
      ['B', ['b2', 'b']],
      ['E', ['e']],
      ['S', ['s', 't']],
    ]);
  });

  it('puts digits and symbols under "#" first, and songs without a known title last', () => {
    const groups = groupBySong([song('x', 'A', null), song('m', 'A', 'Mood'), song('n', 'A', '7 rings'), song('y', 'A', '  ')]);
    expect(shape(groups)).toEqual([
      ['#', ['n']],
      ['M', ['m']],
      ['Title not known yet', ['x', 'y']],
    ]);
  });
});

describe('groupByArtist', () => {
  it('a heading per artist in alphabetical order, skipping a leading "The" and accents, songs by title', () => {
    const songs = [
      song('w1', 'The Weeknd', 'Save Your Tears'),
      song('w2', 'The Weeknd', 'Blinding Lights'),
      song('b1', 'Beyoncé', 'Crazy in Love'),
      song('a1', 'a-ha', 'Take On Me'),
      song('a2', 'ABBA', 'Dancing Queen'),
      song('b2', 'Bee Gees', "Stayin' Alive"),
      song('b3', 'beyonce', 'Halo'),
    ];
    expect(shape(groupByArtist(songs))).toEqual([
      ['a-ha', ['a1']],
      ['ABBA', ['a2']],
      ['Bee Gees', ['b2']],
      ['Beyoncé', ['b1', 'b3']],
      ['The Weeknd', ['w2', 'w1']],
    ]);
  });

  it('puts songs without a known artist last, with unique group IDs', () => {
    const groups = groupByArtist([song('x', null, 'Loading'), song('m', 'Meek Mill'), song('n', '21 Savage'), song('k', '방탄소년단'), song('y', '  ')]);
    expect(shape(groups)).toEqual([
      ['21 Savage', ['n']],
      ['Meek Mill', ['m']],
      ['방탄소년단', ['k']],
      ['Artist not known yet', ['x', 'y']],
    ]);
    expect(new Set(groups.map((g) => g.id)).size).toBe(groups.length);
  });

  it('keys and letters', () => {
    expect(artistSortKey('The Strokes')).toBe('Strokes');
    expect(artistSortKey('Theory of a Deadman')).toBe('Theory of a Deadman');
    expect(artistLetter('Ólafur')).toBe('O');
    expect(artistLetter('$uicideboy$')).toBe('#');
  });

  it('without a known primary artist: the credit without its featuring part, never split on "&" or ","', () => {
    const songs = [
      song('mr', 'Mark Ronson ft. Bruno Mars', 'Uptown Funk'),
      song('bm', 'Bruno Mars', '24K Magic'),
      song('ew', 'Earth, Wind & Fire', 'September'),
      song('ro', 'ROSÉ & Bruno Mars', 'APT.'),
      song('be1', 'Beyoncé ft. JAY-Z', 'Crazy in Love'),
      song('be2', 'Beyonce', 'Halo'),
      song('ty', 'Tyler, The Creator', 'EARFQUAKE'),
    ];
    expect(shape(groupByArtist(songs))).toEqual([
      ['Beyoncé', ['be1', 'be2']],
      ['Bruno Mars', ['bm']],
      ['Earth, Wind & Fire', ['ew']],
      ['Mark Ronson', ['mr']],
      ['ROSÉ & Bruno Mars', ['ro']],
      ['Tyler, The Creator', ['ty']],
    ]);
  });

  it('with the primary artist (one act each): one heading per act, spellings merged, titled by the most used spelling', () => {
    const primary: Record<string, string> = { ro: 'ROSÉ', nv: 'NAV', ok: 'OutKast', ok2: 'Outkast', ok3: 'OutKast', ah: 'a‐ha', ah2: 'a-ha', ew: 'Earth, Wind & Fire', ml: 'Macklemore & Ryan Lewis' };
    const songs = [
      song('ro', 'ROSÉ & Bruno Mars', 'APT.'),
      song('bm', 'Bruno Mars', '24K Magic'),
      song('nv', 'NAV & Gunna', 'Champion'),
      song('ok', 'Outkast', 'Hey Ya!'),
      song('ok2', 'Outkast', 'Ms. Jackson'),
      song('ok3', 'OutKast', 'Roses'),
      song('ah', 'a-ha', 'Take On Me'),
      song('ah2', 'a-ha', 'The Sun Always Shines on T.V.'),
      song('ew', 'Earth, Wind & Fire', 'September'),
      song('ml', 'Macklemore & Ryan Lewis', 'Thrift Shop'),
      song('x', null, 'Loading'),
    ];
    const groups = groupByArtist(songs, (s) => primary[s.videoId] ?? s.artist);
    expect(shape(groups)).toEqual([
      ['a‐ha', ['ah', 'ah2']],
      ['Bruno Mars', ['bm']],
      ['Earth, Wind & Fire', ['ew']],
      ['Macklemore & Ryan Lewis', ['ml']],
      ['NAV', ['nv']],
      ['OutKast', ['ok', 'ok2', 'ok3']],
      ['ROSÉ', ['ro']],
      ['Artist not known yet', ['x']],
    ]);
    expect(new Set(groups.map((g) => g.id)).size).toBe(groups.length);
    // Every heading is one act: no "&" / "ft." left except in the names of one-act groups.
    expect(groups.filter((g) => / & | ft\. /.test(g.title)).map((g) => g.title)).toEqual(['Earth, Wind & Fire', 'Macklemore & Ryan Lewis']);
  });

  it('keys spellings of one artist alike', () => {
    expect(artistGroupKey('Panic! At The Disco')).toBe(artistGroupKey('Panic! at the Disco'));
    expect(artistGroupKey('a-ha')).toBe(artistGroupKey('a‐ha'));
    expect(artistGroupKey('Beyoncé')).toBe(artistGroupKey('BEYONCE'));
    expect(artistGroupKey('The Weeknd')).toBe(artistGroupKey('Weeknd'));
    expect(artistGroupKey('ROSÉ')).not.toBe(artistGroupKey('ROSÉ & Bruno Mars'));
  });
});

describe('groupByGenre', () => {
  const heading = (map: Record<string, string | null>) => (s: Song) => {
    const t = map[s.videoId];
    return t ? { id: t.toLowerCase(), title: t } : null;
  };

  it('headings in alphabetical order, small ones folded into Other, unknown genres last', () => {
    const songs = ['p1', 'p2', 'p3', 'r1', 'r2', 'r3', 'r4', 'l1', 'f1', 'o1', 'u1'].map((id) => song(id, `Artist ${id}`));
    const groups = groupByGenre(
      songs,
      heading({ p1: 'Pop', p2: 'Pop', p3: 'Pop', r1: 'Rock', r2: 'Rock', r3: 'Rock', r4: 'Rock', l1: 'Latin', f1: 'Folk', o1: 'Other', u1: null }),
    );
    expect(GENRE_MIN).toBe(3);
    expect(shape(groups)).toEqual([
      ['Pop', ['p1', 'p2', 'p3']],
      ['Rock', ['r1', 'r2', 'r3', 'r4']],
      ['Other', ['f1', 'l1', 'o1']],
      ['Genre not known yet', ['u1']],
    ]);
    expect(groups.map((g) => g.id)).toEqual(['genre-pop', 'genre-rock', 'genre-other', 'genre-unknown']);
  });

  it('sorts songs inside a heading by artist, then title', () => {
    const songs = [song('2', 'Zedd'), song('1', 'Avicii', 'Wake Me Up'), song('0', 'Avicii', 'Levels')];
    expect(shape(groupByGenre(songs, () => ({ id: 'e', title: 'Electronic' }), 1))).toEqual([['Electronic', ['0', '1', '2']]]);
  });
});

describe('groupByBpm', () => {
  it('slowest to fastest under tempo ranges, empty ranges left out, unknown tempos last', () => {
    const bpm: Record<string, number | null> = { a: 128, b: 75, c: 160, d: 110, e: 89, f: null, g: 90 };
    const songs = Object.keys(bpm).map((id) => song(id, id));
    expect(shape(groupByBpm(songs, (s) => bpm[s.videoId]))).toEqual([
      ['Under 90 BPM', ['b', 'e']],
      ['90–109 BPM', ['g']],
      ['110–129 BPM', ['d', 'a']],
      ['150 BPM and up', ['c']],
      ['Tempo not known yet', ['f']],
    ]);
  });

  it('breaks tempo ties by artist', () => {
    const songs = [song('x', 'Zara'), song('y', 'Adele')];
    expect(shape(groupByBpm(songs, () => 100))).toEqual([['90–109 BPM', ['y', 'x']]]);
  });
});

describe('settings.homeSort', () => {
  afterEach(() => vi.unstubAllGlobals());
  async function freshStore(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    vi.stubGlobal('window', {
      localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) },
      addEventListener: () => {},
    });
    vi.resetModules();
    return (await import('../store')).store;
  }

  it("defaults to 'default' and is remembered", async () => {
    const store = await freshStore();
    expect(store.settings().homeSort).toBe('default');
    store.updateSettings({ homeSort: 'genre' });
    expect(store.settings().homeSort).toBe('genre');
  });

  it('drops bad stored values without touching the other settings', async () => {
    const store = await freshStore({ 'dd.settings': JSON.stringify({ homeSort: 'colour', intensity: 'chill' }) });
    expect(store.settings()).toMatchObject({ homeSort: 'default', intensity: 'chill' });
  });
});
