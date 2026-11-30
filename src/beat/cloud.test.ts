import { describe, expect, it } from 'vitest';
import { parseIndexSongs } from './bpmIndex';
import { absoluteBase, beatmapUrl, cleanPreviewFields, describeCloudStatus, fetchCloudMap, parseSongsList, parseStatus, statusUrl, type FetchLike } from './cloud';
import { mkMap } from './testMaps.testutil';

const page = 'https://host.example/app/index.html';

function fakeFetch(routes: Record<string, { status: number; body: string }>): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const f = (async (url: string) => {
    calls.push(url);
    const r = routes[url] ?? { status: 404, body: 'not found' };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body };
  }) as FetchLike & { calls: string[] };
  f.calls = calls;
  return f;
}

describe('cloud beat maps', () => {
  it('builds URLs from a relative or absolute base', () => {
    expect(absoluteBase('./', page)).toBe('https://host.example/app/');
    expect(beatmapUrl('./', 'abc', page)).toBe('https://host.example/app/beatmaps/abc.json');
    expect(beatmapUrl('https://me.github.io/dancedance', 'a-b_c', page)).toBe('https://me.github.io/dancedance/beatmaps/a-b_c.json');
    expect(statusUrl('https://me.github.io/dancedance/', page)).toBe('https://me.github.io/dancedance/beatmaps/status.json');
  });
  it('returns the map, or null for 404 / HTML fallback / another video', async () => {
    const base = 'https://x.test/';
    const f = fakeFetch({
      'https://x.test/beatmaps/ok.json': { status: 200, body: JSON.stringify(mkMap({ videoId: 'ok', source: 'cloud' })) },
      'https://x.test/beatmaps/html.json': { status: 200, body: '<!doctype html><html></html>' },
      'https://x.test/beatmaps/other.json': { status: 200, body: JSON.stringify(mkMap({ videoId: 'zzz' })) },
    });
    expect((await fetchCloudMap(base, 'ok', f))?.source).toBe('cloud');
    expect(await fetchCloudMap(base, 'missing', f)).toBeNull();
    expect(await fetchCloudMap(base, 'html', f)).toBeNull();
    expect(await fetchCloudMap(base, 'other', f)).toBeNull();
    const throwing: FetchLike = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await fetchCloudMap(base, 'ok', throwing)).toBeNull();
  });
  it('parses status.json tolerantly and phrases songs without a map calmly', () => {
    const s = parseStatus(
      JSON.stringify({
        videos: { a: { state: 'blocked', reason: 'blocked', message: 'bot check' }, b: { state: 'ok' }, c: { state: 'nope' }, d: 5, e: { state: 'error', reason: 'withheld' }, f: { state: 'error', reason: '<b>x</b>' } },
      }),
    );
    expect(s).toEqual({ a: { state: 'blocked', reason: 'blocked', message: 'bot check' }, b: { state: 'ok' }, e: { state: 'error', reason: 'withheld' }, f: { state: 'error' } });
    expect(parseStatus('not json')).toEqual({});
    expect(parseStatus('{"videos":[]}')).toEqual({});
    expect(describeCloudStatus(s.b)).toBeNull();
    // Retried by the job: the map is on its way. No failure wording, no technical words.
    for (const st of [s.a, s.e, { state: 'error' as const }, { state: 'error' as const, reason: 'outdated' }]) {
      const text = describeCloudStatus(st)!;
      expect(text).toMatch(/arrive on its own/);
      expect(text).not.toMatch(/fail|block|yt-dlp|cookie|format|YouTube/i);
    }
    // Never retried by itself (removed, private, too long): no promise of a map.
    expect(describeCloudStatus({ state: 'error', reason: 'unavailable' })).toMatch(/finds the beat by listening/);
    expect(describeCloudStatus({ state: 'error', reason: 'too-long' })).not.toMatch(/arrive/);
  });
  it('reads BPMs from index.json songs, tolerating its absence', () => {
    expect(parseIndexSongs(JSON.stringify({ ids: ['a'] }))).toEqual({});
    expect(parseIndexSongs('garbage')).toEqual({});
    expect(
      parseIndexSongs(JSON.stringify({ ids: ['a', 'b'], songs: { a: { bpm: 123.6, duration: 200 }, b: { bpm: 0 }, c: { duration: 3 } } })),
    ).toEqual({ a: { bpm: 123.6, duration: 200 } });
  });
  it('reads optional genres from index.json songs and songs.json', () => {
    expect(
      parseIndexSongs(JSON.stringify({ songs: { a: { bpm: 100, duration: 200, genre: ' Latin ' }, b: { bpm: 90, duration: 1, genre: 7 }, c: { bpm: 90, duration: 1, genre: '' } } })),
    ).toEqual({ a: { bpm: 100, duration: 200, genre: 'Latin' }, b: { bpm: 90, duration: 1 }, c: { bpm: 90, duration: 1 } });
    const songs = parseSongsList(
      JSON.stringify({
        songs: [
          { videoId: 'aaaaaaaaaaa', title: 'T', artist: 'A', addedAt: 'x', durationSec: 200, genre: 'Hip-Hop/Rap' },
          { videoId: 'bbbbbbbbbbb', title: 'T2', artist: 'A', addedAt: 'x', durationSec: 200, genre: 42 },
        ],
      }),
    );
    expect(songs[0].genre).toBe('Hip-Hop/Rap');
    expect('genre' in songs[1]).toBe(false);
  });
});

describe('song preview links (songs.json / index.json previewUrl)', () => {
  const URL1 = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/36/ed/d6/x/mzaf_1.plus.aac.p.m4a';
  it('are read when they are https links on Apple’s hosts, and dropped otherwise', () => {
    const song = (extra: object) => ({ videoId: 'AAAAAAAAAAA', title: 'T', artist: 'A', addedAt: '2026-11-01T00:00:00Z', durationSec: 200, ...extra });
    expect(parseSongsList(JSON.stringify({ songs: [song({ previewUrl: URL1 })] }))[0].previewUrl).toBe(URL1);
    for (const bad of ['http://audio-ssl.itunes.apple.com/x.m4a', 'https://evil.example/x.m4a', 'javascript:alert(1)', 42]) {
      expect(parseSongsList(JSON.stringify({ songs: [song({ previewUrl: bad })] }))[0].previewUrl).toBeUndefined();
    }
    expect(parseSongsList(JSON.stringify({ songs: [song({ previewTried: '2026-11-20T00:00:00Z' })] }))[0].previewTried).toBe('2026-11-20T00:00:00Z');
    const idx = parseIndexSongs(JSON.stringify({ songs: { AAAAAAAAAAA: { bpm: 120, duration: 200, previewUrl: URL1 }, BBBBBBBBBBB: { bpm: 120, duration: 200, previewUrl: 'https://x.example/a' } } }));
    expect(idx.AAAAAAAAAAA.previewUrl).toBe(URL1);
    expect(idx.BBBBBBBBBBB.previewUrl).toBeUndefined();
  });

  it("cleanPreviewFields: the TV shell's songs keep a link only on Apple's https hosts, a miss date only without a link", () => {
    const base = { videoId: 'AAAAAAAAAAA', title: 'T', artist: 'A', addedAt: '2026-11-01T00:00:00Z', durationSec: 200, tier: 'lyric' };
    expect(cleanPreviewFields({ ...base, previewUrl: URL1, previewTried: '2026-11-20T00:00:00Z' })).toEqual({ ...base, previewUrl: URL1 });
    expect(cleanPreviewFields({ ...base, previewUrl: 'http://audio-ssl.itunes.apple.com/x.m4a' })).toEqual(base);
    expect(cleanPreviewFields({ ...base, previewUrl: 'https://evil.example/x.m4a', previewTried: '2026-11-20T00:00:00Z' })).toEqual({ ...base, previewTried: '2026-11-20T00:00:00Z' });
    expect(cleanPreviewFields({ ...base, previewTried: 'soon' } as typeof base)).toEqual(base);
  });
});
