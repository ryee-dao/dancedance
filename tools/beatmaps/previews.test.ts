/// <reference types="node" />
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { synthClickTrack } from '../../src/core/analysis/synth.testutil';
import { cleanPreviewUrl, parseSongsList } from '../../src/beat/cloud';
import { parseItunes, type ItunesTrack } from './itunes';
import { mergeAggregate } from './mergeData';
import { renderIndex } from './output';
import { fillPreviews, runBeatmaps, type Deps, type Paths, type RunOptions } from './pipeline';
import { duePreviews, lookupPreview, pickPreview, PREVIEW_RETRY_MS, previewStates, type PreviewCandidate, type PreviewLookup, type PreviewState } from './previews';
import { levitating, paralyzer, sorry, stayinAlive } from './previews.fixtures';
import { renderSummary } from './summary';

const tracks = (fixture: unknown): ItunesTrack[] => parseItunes(fixture);
const secs = (t: ItunesTrack | null) => (t ? Math.round(t.trackTimeMillis! / 1000) : null);

describe('pickPreview (real iTunes answers)', () => {
  it('with the official length: the album track, not the 93 s soundtrack edit, the 12" version, a remix or the live cut', () => {
    const t = pickPreview({ artist: 'Bee Gees', title: "Stayin' Alive", officialSec: 283 }, tracks(stayinAlive));
    expect(t?.artistName).toBe('Bee Gees');
    expect(t?.trackName).toBe("Stayin' Alive");
    expect(secs(t)).toBe(283);
  });

  it('skips the live track iTunes lists first, and the acoustic one, karaoke and covers at the right length', () => {
    const all = tracks(paralyzer);
    expect(all[0].trackName).toBe('Paralyzer (Live)');
    const t = pickPreview({ artist: 'Finger Eleven', title: 'Paralyzer', officialSec: 208 }, all);
    expect(t?.trackName).toBe('Paralyzer');
    expect(t?.collectionName).toBe('iTunes Originals: Finger Eleven');
    // Without that track nothing else is this recording: no preview rather than a wrong one.
    expect(pickPreview({ artist: 'Finger Eleven', title: 'Paralyzer', officialSec: 208 }, all.filter((x) => x !== t))).toBeNull();
  });

  it('a length that fits no version means no preview', () => {
    expect(pickPreview({ artist: 'Finger Eleven', title: 'Paralyzer', officialSec: 240 }, tracks(paralyzer))).toBeNull();
    expect(pickPreview({ artist: 'Bee Gees', title: "Stayin' Alive", officialSec: 200 }, tracks(stayinAlive))).toBeNull();
  });

  it("with only the video's length (starter pack): the plain album track over the remixes, live cuts and 'feat.' versions", () => {
    const t = pickPreview({ artist: 'Dua Lipa', title: 'Levitating', videoSec: 208 }, tracks(levitating));
    expect(t?.trackName).toBe('Levitating');
    expect(secs(t)).toBe(204);
    expect(cleanPreviewUrl(t?.previewUrl)).toMatch(/^https:\/\/audio-ssl\.itunes\.apple\.com\//);
  });

  it('never another artist with the same title (KIDZ BOP, Halsey) or a cover', () => {
    const t = pickPreview({ artist: 'Justin Bieber', title: 'Sorry', videoSec: 199 }, tracks(sorry));
    expect(t?.artistName).toBe('Justin Bieber');
    expect(t?.trackName).toBe('Sorry');
    const others = tracks(sorry).filter((x) => x.artistName !== 'Justin Bieber');
    expect(pickPreview({ artist: 'Justin Bieber', title: 'Sorry', videoSec: 199 }, others)).toBeNull();
  });

  it('a music video much longer than the track (a long intro) is no match; neither is a song of unknown length', () => {
    expect(pickPreview({ artist: 'Dua Lipa', title: 'Levitating', videoSec: 260 }, tracks(levitating))).toBeNull();
    expect(pickPreview({ artist: 'Dua Lipa', title: 'Levitating' }, tracks(levitating))).toBeNull();
  });

  it('only previews on Apple’s https hosts', () => {
    const t = tracks(levitating).map((x) => ({ ...x, previewUrl: x.previewUrl?.replace('https://audio-ssl.itunes.apple.com', 'https://evil.example') }));
    expect(pickPreview({ artist: 'Dua Lipa', title: 'Levitating', videoSec: 208 }, t)).toBeNull();
    expect(cleanPreviewUrl('http://audio-ssl.itunes.apple.com/x.m4a')).toBeUndefined();
    expect(cleanPreviewUrl('https://apple.com.evil.example/x.m4a')).toBeUndefined();
    expect(cleanPreviewUrl('https://audio-ssl.itunes.apple.com/x.m4a')).toBe('https://audio-ssl.itunes.apple.com/x.m4a');
  });
});

describe('lookupPreview', () => {
  const answer = (body: unknown, ok = true, status = 200) => async () => ({ ok, status, json: async () => body });
  const req = { artist: 'Dua Lipa', title: 'Levitating', videoSec: 208 };

  it('found / no confident match', async () => {
    const urls: string[] = [];
    const r = await lookupPreview(req, async (u) => {
      urls.push(u);
      return { ok: true, status: 200, json: async () => levitating };
    });
    expect(r).toMatchObject({ kind: 'found', trackSec: 204 });
    expect(urls).toEqual(['https://itunes.apple.com/search?term=Dua+Lipa+Levitating&entity=song&limit=25']);
    expect(await lookupPreview(req, answer({ resultCount: 0, results: [] }))).toEqual({ kind: 'none', results: 0 });
  });

  it('rate limit, network error, bad JSON or an odd answer: failed (never throws)', async () => {
    expect(await lookupPreview(req, answer(null, false, 429))).toEqual({ kind: 'failed', why: 'HTTP 429' });
    expect(await lookupPreview(req, answer(null, false, 403))).toEqual({ kind: 'failed', why: 'HTTP 403' });
    expect((await lookupPreview(req, async () => Promise.reject(new Error('ECONNRESET')))).kind).toBe('failed');
    expect(await lookupPreview(req, async () => ({ ok: true, json: async () => JSON.parse('<html>') }))).toEqual({ kind: 'failed', why: 'the answer was not JSON' });
    expect(await lookupPreview(req, answer({ errorMessage: 'Invalid value(s) for key(s): [term]' }))).toEqual({ kind: 'failed', why: 'unexpected answer' });
  });
});

const NOW = new Date('2026-11-27T12:00:00Z');
const cand = (i: number, extra: Partial<PreviewCandidate> = {}): PreviewCandidate => ({
  videoId: `video${String(i).padStart(6, '0')}`,
  key: `artist ${i} - song ${i}`,
  artist: `Artist ${i}`,
  title: `Song ${i}`,
  videoSec: 200,
  ...extra,
});

describe('duePreviews (backfill limits)', () => {
  it('at most `limit` songs; never-looked-up songs first, then old misses (oldest first); links and recent misses are left alone', () => {
    const catalog = Array.from({ length: 30 }, (_, i) => cand(i));
    const states = new Map<string, PreviewState>([
      [catalog[0].videoId, { url: 'https://audio-ssl.itunes.apple.com/a.m4a' }],
      [catalog[1].videoId, { tried: new Date(NOW.getTime() - 2 * 24 * 3600_000).toISOString() }], // recent miss
      [catalog[2].videoId, { tried: new Date(NOW.getTime() - PREVIEW_RETRY_MS - 1000).toISOString() }], // old miss
      [catalog[3].videoId, { tried: new Date(NOW.getTime() - PREVIEW_RETRY_MS - 9000).toISOString() }], // older miss
    ]);
    const due = duePreviews(catalog, states, NOW, 12);
    expect(due).toHaveLength(12);
    expect(due.map((d) => d.req.videoId)).toEqual(catalog.slice(4, 16).map((c) => c.videoId));
    const all = duePreviews(catalog, states, NOW, 100).map((d) => d.req.videoId);
    expect(all).toHaveLength(28);
    expect(all.slice(-2)).toEqual([catalog[3].videoId, catalog[2].videoId]);
    expect(all).not.toContain(catalog[0].videoId);
    expect(all).not.toContain(catalog[1].videoId);
  });

  it('one lookup per song for all its videos, using the official length when one video has it; songs of unknown length wait', () => {
    const a = cand(1, { videoId: 'starterAAAA', officialSec: undefined, videoSec: 230 });
    const b = cand(1, { videoId: 'addedBBBBBB', officialSec: 204, videoSec: undefined });
    const c = cand(2, { videoSec: undefined });
    const due = duePreviews([a, b, c], new Map(), NOW, 10);
    expect(due).toEqual([{ req: b, videoIds: ['starterAAAA', 'addedBBBBBB'] }]);
  });
});

describe('fillPreviews', () => {
  const run = (catalog: PreviewCandidate[], states: Map<string, PreviewState>, answer: (i: number) => PreviewLookup, limit = 12) => {
    const asked: string[] = [];
    const sleeps: number[] = [];
    return fillPreviews(catalog, states, {
      lookup: async (r) => {
        asked.push(r.title);
        return answer(asked.length - 1);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now: () => NOW,
      log: () => {},
      limit,
      gapMs: 3500,
    }).then((report) => ({ report, asked, sleeps }));
  };

  it('looks up at most `limit` songs, 3.5 s apart; a link or a remembered miss for each', async () => {
    const catalog = Array.from({ length: 20 }, (_, i) => cand(i));
    const states = new Map<string, PreviewState>();
    const { report, asked, sleeps } = await run(catalog, states, (i) => (i % 3 === 2 ? { kind: 'none', results: 4 } : { kind: 'found', url: `https://audio-ssl.itunes.apple.com/${i}.m4a`, trackSec: 200 }));
    expect(asked).toHaveLength(12);
    expect(sleeps).toEqual(Array(12).fill(3500));
    expect(report).toEqual({ looked: 12, found: 8, none: 4, left: 8 });
    expect(states.get(catalog[0].videoId)).toEqual({ url: 'https://audio-ssl.itunes.apple.com/0.m4a' });
    expect(states.get(catalog[2].videoId)).toEqual({ tried: NOW.toISOString() });
  });

  it('the first failed lookup (rate limit) stops the rest and remembers nothing for it', async () => {
    const catalog = Array.from({ length: 5 }, (_, i) => cand(i));
    const states = new Map<string, PreviewState>();
    const { report, asked } = await run(catalog, states, (i) => (i === 1 ? { kind: 'failed', why: 'HTTP 429' } : { kind: 'found', url: 'https://audio-ssl.itunes.apple.com/x.m4a', trackSec: 200 }));
    expect(asked).toHaveLength(2);
    expect(report).toEqual({ looked: 1, found: 1, none: 0, failed: 'HTTP 429', left: 4 });
    expect(states.has(catalog[1].videoId)).toBe(false);
    expect(renderSummary({ results: [], plan: { todo: 0, done: 0, waiting: 0, deferred: 0 }, playlist: { configured: false }, fatal: null, usedCookies: false, dryRun: false, previews: report })).toContain(
      'Preview links (iTunes): looked up 1, found 1, no confident match 0; stopped early: HTTP 429 (tried again next run). Still to look up: 4.',
    );
  });

  it('a lookup that throws counts as failed, never as an error of the run', async () => {
    const states = new Map<string, PreviewState>();
    const report = await fillPreviews([cand(1)], states, {
      lookup: async () => {
        throw new Error('boom');
      },
      sleep: async () => {},
      now: () => NOW,
      log: () => {},
      limit: 5,
      gapMs: 0,
    });
    expect(report.failed).toBe('boom');
    expect(states.size).toBe(0);
  });
});

describe('index.json and the merge after a rejected push', () => {
  const maps = new Map([['aaaaaaaaaaa', { analyzerVersion: 'v', bpm: 120, duration: 200 }]]);
  const URL1 = 'https://audio-ssl.itunes.apple.com/1.m4a';

  it('renderIndex writes the link (or the miss) and keeps the previous ones when not told', () => {
    const withLink = renderIndex(undefined, 'v', maps, 'T1', undefined, undefined, undefined, new Map([['aaaaaaaaaaa', { url: URL1 }]]));
    expect(JSON.parse(withLink).songs.aaaaaaaaaaa).toEqual({ bpm: 120, duration: 200, previewUrl: URL1 });
    expect(JSON.parse(renderIndex(withLink, 'v', maps, 'T2')).songs.aaaaaaaaaaa.previewUrl).toBe(URL1); // backfill scripts keep it
    expect(renderIndex(withLink, 'v', maps, 'T2')).toBe(withLink);
    expect(previewStates([], withLink).get('aaaaaaaaaaa')).toEqual({ url: URL1 });
  });

  it('songs.json: a link the tip found survives this run editing the same song, and the other way round', () => {
    const song = { videoId: 'aaaaaaaaaaa', title: 'T', artist: 'A', addedAt: '2026-11-01T00:00:00Z', durationSec: 200, hasMap: true };
    const doc = (s: object) => JSON.stringify({ updatedAt: '2026-11-27T00:00:00Z', songs: [s] });
    const merged = mergeAggregate('public/songs.json', {
      base: doc(song),
      ours: doc({ ...song, genre: 'Pop' }),
      theirs: doc({ ...song, previewUrl: URL1 }),
    })!;
    expect(parseSongsList(merged)[0]).toMatchObject({ genre: 'Pop', previewUrl: URL1 });
    const back = mergeAggregate('public/songs.json', {
      base: doc(song),
      ours: doc({ ...song, previewUrl: URL1 }),
      theirs: doc({ ...song, genre: 'Pop', previewTried: '2026-11-20T00:00:00Z' }),
    })!;
    const s = JSON.parse(back).songs[0];
    expect(s.previewUrl).toBe(URL1);
    expect(s.previewTried).toBeUndefined();
  });

  it('index.json entries likewise', () => {
    const idx = (songs: object) => JSON.stringify({ analyzerVersion: 'v', generatedAt: '2026-11-27T00:00:00Z', ids: ['aaaaaaaaaaa'], songs: { aaaaaaaaaaa: songs } });
    const merged = mergeAggregate('public/beatmaps/index.json', {
      base: idx({ bpm: 120, duration: 200 }),
      ours: idx({ bpm: 121, duration: 200 }),
      theirs: idx({ bpm: 120, duration: 200, previewUrl: URL1 }),
    })!;
    expect(JSON.parse(merged).songs.aaaaaaaaaaa).toEqual({ bpm: 121, duration: 200, previewUrl: URL1 });
  });
});

// --- The whole job with stubs -------------------------------------------------

const SONG = synthClickTrack({ bpm: 120, duration: 30, accent: true, pattern: 'pop', seed: 3 });
const LYRIC = { id: 'lyricvid001', title: 'Dua Lipa - Levitating (Lyrics)', channel: 'Lyrics Co', view_count: 9e6, duration: 204 };
const STARTER = Array.from({ length: 15 }, (_, i) => ({ videoId: `starter${String(i).padStart(4, '0')}`, title: `Song ${i}`, artist: `Artist ${i}` }));
let root: string;
let paths: Paths;
let asked: string[];

function deps(preview: (title: string) => Promise<PreviewLookup>): Deps {
  return {
    fetchPlaylist: async () => ({ id: 'PLx', entries: [] }),
    downloadAudio: async (id, dir) => {
      const p = join(dir, `${id}.m4a`);
      await writeFile(p, 'fake audio');
      return { kind: 'file', path: p };
    },
    decode: async () => SONG.pcm,
    makeTempDir: () => mkdtemp(join(root, 'audio-')),
    removeDir: (d) => rm(d, { recursive: true, force: true }),
    sleep: async () => {},
    random: () => 0.5,
    now: () => NOW,
    clock: () => 0,
    log: () => {},
    searchVideos: async () => ({ entries: [LYRIC] }),
    checkEmbed: async () => 'ok',
    lookupOfficial: async () => ({ artist: 'Dua Lipa', title: 'Levitating', durationSec: 203 }),
    lookupPreview: async (r) => {
      asked.push(`${r.artist} - ${r.title} ${r.officialSec ?? '-'}/${r.videoSec ?? '-'}`);
      return preview(r.title);
    },
  };
}
const opts = (o: Partial<RunOptions> = {}): RunOptions => ({ limit: 25, force: false, dryRun: false, usedCookies: false, ...o });
const ADD = { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203, explicit: true };
const LINK = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/x/mzaf_1.plus.aac.p.m4a';

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dancedance-preview-'));
  paths = {
    beatmapsDir: join(root, 'beatmaps'),
    playlistFile: join(root, 'playlist.json'),
    starterFile: join(root, 'starter.json'),
    songsFile: join(root, 'songs.json'),
    songsStatusFile: join(root, 'songs-status.json'),
  };
  await mkdir(paths.beatmapsDir);
  await writeFile(paths.starterFile, JSON.stringify(STARTER));
  asked = [];
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('the job', () => {
  it('an added song gets its link in songs.json and index.json, looked up with its official length; an add run does no backfill', async () => {
    const out = await runBeatmaps(paths, opts({ adds: [ADD] }), deps(async () => ({ kind: 'found', url: LINK, trackSec: 203 })));
    expect(out.exitCode).toBe(0);
    expect(asked).toEqual(['Dua Lipa - Levitating 203/30']);
    expect(parseSongsList(await readFile(paths.songsFile!, 'utf8'))[0]).toMatchObject({ videoId: 'lyricvid001', previewUrl: LINK });
    const index = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index.songs.lyricvid001.previewUrl).toBe(LINK);
  });

  it('a lookup that fails (or throws) never fails the job or holds up the add', async () => {
    const out = await runBeatmaps(paths, opts({ adds: [ADD] }), deps(async () => Promise.reject(new Error('getaddrinfo ENOTFOUND itunes.apple.com'))));
    expect(out.exitCode).toBe(0);
    expect(out.report.adds).toMatchObject([{ kind: 'added' }]);
    const s = parseSongsList(await readFile(paths.songsFile!, 'utf8'))[0];
    expect(s.previewUrl).toBeUndefined();
    expect(s.previewTried).toBeUndefined();
  });

  it('regular runs backfill 12 songs per run, remember misses, and leave the rest for the next run', async () => {
    const answer = async (title: string) => (title === 'Song 3' ? ({ kind: 'none', results: 2 } as const) : ({ kind: 'found', url: LINK, trackSec: 30 } as const));
    const first = await runBeatmaps(paths, opts(), deps(answer));
    expect(first.exitCode).toBe(0);
    expect(asked).toHaveLength(12);
    expect(asked[0]).toBe('Artist 0 - Song 0 -/30'); // starter songs: the map's length
    const index = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index.songs.starter0000.previewUrl).toBe(LINK);
    expect(index.songs.starter0003).toMatchObject({ previewTried: NOW.toISOString() });
    expect(index.songs.starter0003.previewUrl).toBeUndefined();
    expect(index.songs.starter0014.previewUrl).toBeUndefined();
    expect(first.report.previews).toEqual({ looked: 12, found: 11, none: 1, left: 3 });

    asked = [];
    const second = await runBeatmaps(paths, opts(), deps(answer));
    expect(asked).toEqual(['Artist 12 - Song 12 -/30', 'Artist 13 - Song 13 -/30', 'Artist 14 - Song 14 -/30']);
    expect(second.report.previews).toEqual({ looked: 3, found: 3, none: 0, left: 0 });

    asked = [];
    const third = await runBeatmaps(paths, opts(), deps(answer));
    expect(asked).toEqual([]); // nothing left; Song 3's miss waits 30 days
    expect(third.written).toEqual([]);
  });

  it('a dry run looks nothing up', async () => {
    await runBeatmaps(paths, opts({ dryRun: true }), deps(async () => ({ kind: 'found', url: LINK, trackSec: 30 })));
    expect(asked).toEqual([]);
  });
});
