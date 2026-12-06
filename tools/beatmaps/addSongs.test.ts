/// <reference types="node" />
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { synthClickTrack } from '../../src/core/analysis/synth.testutil';
import { parseSongsList, parseSongsStatus } from '../../src/beat/cloud';
import { classifyYtDlpError } from './classify';
import { runBeatmaps, type Deps, type Paths, type RunOptions } from './pipeline';
import { parseArgs } from './run';
import { planAdds, renderSongs, requestRetryDue, type AddRequest } from './songs';
import { renderAnnotations, renderSummary } from './summary';
import { ToolFailure, type EmbedCheck } from './youtube';

const SONG = synthClickTrack({ bpm: 120, duration: 30, accent: true, pattern: 'pop', seed: 3 });
/** What the signed-in cloud job got for two songs on 2026-11-15 (yt-dlp current, Deno installed). */
const ALL_HELD = { lyricvid001: 'withheld', lyricvid002: 'withheld', officialmv1: 'withheld' } as const;
const NO_AUDIO = 'ERROR: [youtube] lyricvid001: Requested format is not available. Use --list-formats for a list of available formats';
const NOW = new Date('2026-11-10T12:00:00Z');

/** Search results keyed by query; every request gets the same two lists. */
function results(...entries: Record<string, unknown>[]) {
  return { entries };
}
const LYRIC = { id: 'lyricvid001', title: 'Dua Lipa - Levitating (Lyrics)', channel: 'Lyrics Co', view_count: 9e6, duration: 204 };
const LYRIC2 = { id: 'lyricvid002', title: 'Levitating - Dua Lipa (Lyrics)', channel: 'Other Lyrics', view_count: 5e6, duration: 205 };
const OFFICIAL_MV = { id: 'officialmv1', title: 'Dua Lipa - Levitating (Official Music Video)', channel: 'Dua Lipa', channel_is_verified: true, view_count: 9e8, duration: 230 };
const REMIX = { id: 'remixvid001', title: 'Dua Lipa - Levitating (Remix) Lyrics', channel: 'Remixes', view_count: 9e7, duration: 204 };

let root: string;
let paths: Paths;
let downloads: string[];
let lightDownloads: string[];
let searches: string[];
let embedChecks: string[];
let audioDirs: string[];
let clock: number;

interface World {
  search?: (q: string) => Promise<unknown>;
  embed?: Record<string, EmbedCheck>;
  download?: Record<string, 'ok' | 'unavailable' | 'blocked' | 'withheld'>;
  itunes?: { artist: string; title: string; durationSec: number; genre?: string } | null;
  itunesThrows?: boolean;
}

function deps(w: World = {}): Deps {
  return {
    fetchPlaylist: async () => {
      throw new Error('playlist must not be read on an add run');
    },
    downloadAudio: async (id, dir, o) => {
      downloads.push(id);
      if (o?.light) lightDownloads.push(id);
      const how = w.download?.[id] ?? 'ok';
      if (how === 'unavailable') throw new ToolFailure(classifyYtDlpError('ERROR: [youtube] x: Video unavailable'), 'yt-dlp');
      if (how === 'blocked') throw new ToolFailure(classifyYtDlpError("ERROR: [youtube] x: Sign in to confirm you're not a bot"), 'yt-dlp');
      if (how === 'withheld') throw new ToolFailure(classifyYtDlpError(NO_AUDIO), 'yt-dlp');
      const p = join(dir, `${id}.m4a`);
      await writeFile(p, 'fake audio');
      return { kind: 'file', path: p };
    },
    decode: async () => SONG.pcm,
    makeTempDir: async () => {
      const d = await mkdtemp(join(root, 'audio-'));
      audioDirs.push(d);
      return d;
    },
    removeDir: (d) => rm(d, { recursive: true, force: true }),
    sleep: async () => {},
    random: () => 0.5,
    now: () => NOW,
    clock: () => (clock += 1),
    log: () => {},
    searchVideos: async (q) => {
      searches.push(q);
      return w.search ? w.search(q) : results(LYRIC, REMIX, LYRIC2, OFFICIAL_MV);
    },
    checkEmbed: async (id) => {
      embedChecks.push(id);
      return w.embed?.[id] ?? 'ok';
    },
    lookupOfficial: async () => {
      if (w.itunesThrows) throw new Error('offline');
      return w.itunes === undefined ? { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203 } : w.itunes;
    },
  };
}

const LEVITATING: AddRequest = { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203, explicit: true };
const opts = (o: Partial<RunOptions> = {}): RunOptions => ({ limit: 25, force: false, dryRun: false, usedCookies: false, adds: [LEVITATING], ...o });

async function snapshot(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const f of (await readdir(paths.beatmapsDir)).sort()) out[`beatmaps/${f}`] = await readFile(join(paths.beatmapsDir, f), 'utf8');
  for (const f of [paths.songsFile!, paths.songsStatusFile!]) if (existsSync(f)) out[f.slice(root.length + 1)] = await readFile(f, 'utf8');
  return out;
}

const songsOnDisk = async () => parseSongsList(await readFile(paths.songsFile!, 'utf8'));
const statusOnDisk = async () => (existsSync(paths.songsStatusFile!) ? parseSongsStatus(await readFile(paths.songsStatusFile!, 'utf8')) : {});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dancedance-add-'));
  paths = {
    beatmapsDir: join(root, 'beatmaps'),
    playlistFile: join(root, 'playlist.json'),
    starterFile: join(root, 'starter.json'),
    songsFile: join(root, 'songs.json'),
    songsStatusFile: join(root, 'songs-status.json'),
  };
  await mkdir(paths.beatmapsDir);
  await writeFile(paths.starterFile, JSON.stringify([{ videoId: 'starter0001', title: 'S', artist: 'A' }]));
  downloads = [];
  lightDownloads = [];
  searches = [];
  embedChecks = [];
  audioDirs = [];
  clock = 0;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('add a song by search', () => {
  it('picks the best lyric video, analyses it and lists it in songs.json; nothing else is touched', async () => {
    const out = await runBeatmaps(paths, opts({ playlistUrl: 'https://www.youtube.com/playlist?list=PLx' }), deps());
    expect(out.exitCode).toBe(0);
    expect(searches).toEqual(['Dua Lipa Levitating lyrics', 'Dua Lipa Levitating official audio']);
    expect(embedChecks).toEqual(['lyricvid001']);
    expect(downloads).toEqual(['lyricvid001']); // not the starter song, not the playlist
    expect(await songsOnDisk()).toEqual([
      { videoId: 'lyricvid001', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203 },
    ]);
    expect(existsSync(join(paths.beatmapsDir, 'lyricvid001.json'))).toBe(true);
    const index = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index.ids).toEqual(['lyricvid001']);
    expect(existsSync(paths.songsStatusFile!)).toBe(false);
    expect(audioDirs.every((d) => !existsSync(d))).toBe(true);
    expect(out.report.adds).toMatchObject([{ kind: 'added', videoId: 'lyricvid001', tier: 'lyric', videoSeconds: 204, officialSeconds: 203 }]);
    expect(out.report.playlist.skipped).toBe(true);
    expect(renderSummary(out.report)).toContain('### Added by search');
  });

  it('a repeat add of the same song is a no-op (no search, no download, files byte-identical)', async () => {
    await runBeatmaps(paths, opts(), deps());
    const before = await snapshot();
    downloads = [];
    searches = [];
    const later = { ...deps(), now: () => new Date('2026-11-11T08:00:00Z') };
    const again = await runBeatmaps(paths, opts({ adds: [{ ...LEVITATING, artist: 'dua lipa', title: 'LEVITATING' }] }), later);
    expect(again.written).toEqual([]);
    expect(searches).toEqual([]);
    expect(downloads).toEqual([]);
    expect(await snapshot()).toEqual(before);
    expect(again.report.adds).toMatchObject([{ kind: 'already', videoId: 'lyricvid001' }]);
  });

  it('skips videos with embedding disabled, and downloads that are unavailable, then uses the next one', async () => {
    const out = await runBeatmaps(paths, opts(), deps({ embed: { lyricvid001: 'disabled' }, download: { lyricvid002: 'unavailable' } }));
    // lyric 1 not embeddable -> lyric 2 unavailable -> official music video (fallback)
    expect(embedChecks).toEqual(['lyricvid001', 'lyricvid002', 'officialmv1']);
    expect(downloads).toEqual(['lyricvid002', 'officialmv1']);
    expect(await songsOnDisk()).toMatchObject([{ videoId: 'officialmv1', note: 'music-video' }]);
    // The failed candidate is not recorded as a song failure in status.json.
    const st = JSON.parse(await readFile(join(paths.beatmapsDir, 'status.json'), 'utf8'));
    expect(Object.keys(st.videos)).toEqual(['officialmv1']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', tier: 'music-video' });
  });

  it('searches plain "Artist Title" when the two searches rank nothing, and asks again after a degraded answer', async () => {
    const stripped = results({ id: 'strippedv01', title: 'Dua Lipa - Levitating (Lyrics)', duration: 204 }); // no channel, no views
    let audioAsked = 0;
    const search = async (q: string) => {
      if (q.endsWith('lyrics')) return results(REMIX);
      if (q.endsWith('official audio')) return audioAsked++ ? results(REMIX) : stripped;
      return results(LYRIC);
    };
    const out = await runBeatmaps(paths, opts(), deps({ search }));
    expect(searches).toEqual([
      'Dua Lipa Levitating lyrics',
      'Dua Lipa Levitating official audio',
      'Dua Lipa Levitating official audio',
      'Dua Lipa Levitating',
    ]);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', videoId: 'lyricvid001' });
  });

  it('searches "<first artist> Title" last for a credit naming several artists; a third-party upload alone does not stop the searches', async () => {
    const req: AddRequest = { artist: 'Dua Lipa, DaBaby & Friend', title: 'Levitating', durationSec: 203, explicit: true };
    // Someone else's upload at the official length: the last resort, found by the first searches.
    const fan = { id: 'fanupload01', title: 'Dua Lipa - Levitating', channel: 'Some Fan', view_count: 5e4, duration: 204 };
    const search = async (q: string) => (q === 'Dua Lipa Levitating' ? results(LYRIC) : results(fan, REMIX));
    const out = await runBeatmaps(paths, opts({ adds: [req] }), deps({ search, itunes: null }));
    expect(searches).toEqual([
      'Dua Lipa, DaBaby & Friend Levitating lyrics',
      'Dua Lipa, DaBaby & Friend Levitating official audio',
      'Dua Lipa, DaBaby & Friend Levitating',
      'Dua Lipa Levitating',
    ]);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', videoId: 'lyricvid001', tier: 'lyric' });
  });

  it("uses someone else's upload at the official length when nothing else passes, and marks it in songs.json", async () => {
    const fan = { id: 'fanupload01', title: 'Dua Lipa - Levitating', channel: 'Some Fan', view_count: 5e4, duration: 204 };
    const out = await runBeatmaps(paths, opts(), deps({ search: async () => results(fan, REMIX) }));
    // The plain search ran too (third-party alone does not stop the searches); one artist: no fourth search.
    expect(searches).toEqual(['Dua Lipa Levitating lyrics', 'Dua Lipa Levitating official audio', 'Dua Lipa Levitating']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', videoId: 'fanupload01', tier: 'third-party' });
    expect(await songsOnDisk()).toMatchObject([{ videoId: 'fanupload01', note: 'third-party' }]);
  });

  it('says why nothing was found: wrong length, or no trusted source at the official length', async () => {
    const long = { ...LYRIC, duration: 260 };
    await runBeatmaps(paths, opts(), deps({ search: async () => results(long, REMIX) }));
    expect((await statusOnDisk())['dua lipa - levitating']?.message).toBe('Found a video of this song, but none at its official length (3:23).');
    const fewViews = { ...LYRIC, view_count: 1000, duration: 208 };
    await runBeatmaps(paths, opts(), deps({ search: async () => results(fewViews) }));
    expect((await statusOnDisk())['dua lipa - levitating']?.message).toMatch(/^Found an upload of this song at its official length, but not from a source the picker trusts/);
  });

  it('records "not found" for the app when nothing matches, and does not retry it by itself', async () => {
    const out = await runBeatmaps(paths, opts(), deps({ search: async () => results(REMIX) }));
    expect(out.exitCode).toBe(0);
    expect(existsSync(paths.songsFile!)).toBe(false);
    expect(await statusOnDisk()).toEqual({
      'dua lipa - levitating': {
        state: 'not-found',
        artist: 'Dua Lipa',
        title: 'Levitating',
        durationSec: 203,
        message: "Couldn't find a YouTube video of this song: the search results were other songs, other artists or other versions (live, remix, cover and so on).",
        attempts: 1,
        lastTried: NOW.toISOString(),
      },
    });
    // A regular (hourly) run leaves it alone.
    searches = [];
    await runBeatmaps(paths, opts({ adds: [] }), deps());
    expect(searches).toEqual([]);
    // Asking again explicitly tries again, and success clears the failure.
    await runBeatmaps(paths, opts(), deps());
    expect(searches).toHaveLength(2);
    expect(await statusOnDisk()).toEqual({});
    expect(await songsOnDisk()).toHaveLength(1);
  });

  it('a bot-blocked download still lists the song (no map yet); a later regular run makes its map', async () => {
    const out = await runBeatmaps(paths, opts({ stopAfter: 1 }), deps({ download: { lyricvid001: 'blocked' } }));
    expect(out.exitCode).toBe(1);
    expect(out.report.fatal).toBe('blocked');
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001' });
    expect(renderSummary(out.report)).toContain('Listed (beat map pending)');
    const listed = JSON.parse(await readFile(paths.songsFile!, 'utf8'));
    expect(listed.songs).toEqual([
      { videoId: 'lyricvid001', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203, hasMap: false },
    ]);
    expect(parseSongsList(JSON.stringify(listed))[0].hasMap).toBe(false);
    expect((await statusOnDisk())['dua lipa - levitating']).toMatchObject({ state: 'map-pending', videoId: 'lyricvid001', attempts: 1 });
    const vstat = JSON.parse(await readFile(join(paths.beatmapsDir, 'status.json'), 'utf8')).videos;
    expect(vstat.lyricvid001).toMatchObject({ state: 'blocked', reason: 'blocked', attempts: 1 });
    // The request is done: asking again doesn't search again.
    searches = [];
    await runBeatmaps(paths, opts(), deps());
    expect(searches).toEqual([]);
    // Within the backoff the hourly run leaves the video alone ...
    downloads = [];
    await runBeatmaps(paths, opts({ adds: [] }), { ...deps(), now: () => new Date('2026-11-10T12:30:00Z') });
    expect(downloads).not.toContain('lyricvid001');
    // ... two hours later it retries on its own and the song gets its map.
    const later = { ...deps(), now: () => new Date('2026-11-10T14:00:00Z') };
    const retry = await runBeatmaps(paths, opts({ adds: [] }), later);
    expect(retry.exitCode).toBe(0);
    expect(downloads).toContain('lyricvid001');
    expect(JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs).toMatchObject([{ videoId: 'lyricvid001', hasMap: true }]);
    expect(await statusOnDisk()).toEqual({});
    expect(existsSync(join(paths.beatmapsDir, 'lyricvid001.json'))).toBe(true);
  });

  it('no audio for any acceptable upload: the first choice is listed, the run stays green with a "beat map pending" warning, and later runs retry it by themselves', async () => {
    const out = await runBeatmaps(paths, opts(), deps({ download: ALL_HELD }));
    expect(out.exitCode).toBe(0);
    expect(out.report.fatal).toBeNull();
    expect(out.report.stoppedEarly).toBeUndefined();
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001', cause: 'withheld' });
    // Every acceptable upload was tried (the remix is not acceptable), the others with the light chain.
    expect(downloads).toEqual(['lyricvid001', 'lyricvid002', 'officialmv1']);
    expect(lightDownloads).toEqual(['lyricvid002', 'officialmv1']);
    const summary = renderSummary(out.report);
    expect(summary).toContain('Beat map pending (retried automatically):** Dua Lipa - Levitating');
    expect(summary).not.toMatch(/CAUTION|out of date/);
    const notes = renderAnnotations(out.report);
    expect(notes.filter((l) => l.startsWith('::error'))).toEqual([]);
    expect(notes).toEqual([expect.stringMatching(/^::warning title=Beat map pending%3A Dua Lipa - Levitating::.*try again by themselves/)]);
    expect(await songsOnDisk()).toMatchObject([{ videoId: 'lyricvid001', hasMap: false }]);
    expect(JSON.parse(await readFile(paths.songsStatusFile!, 'utf8')).requests['dua lipa - levitating']).toMatchObject({
      state: 'map-pending',
      videoId: 'lyricvid001',
      message: 'Added: you can dance to it now. A better beat map is being prepared and will arrive on its own.',
      refused: [
        { videoId: 'lyricvid002', lastTried: NOW.toISOString() },
        { videoId: 'officialmv1', lastTried: NOW.toISOString() },
      ],
    });
    // The app's own reader ignores the extra field (old app versions too).
    expect(parseSongsStatus(await readFile(paths.songsStatusFile!, 'utf8'))['dua lipa - levitating']).not.toHaveProperty('refused');
    const vstat = () => readFile(join(paths.beatmapsDir, 'status.json'), 'utf8').then((t) => JSON.parse(t).videos.lyricvid001);
    expect(await vstat()).toMatchObject({ state: 'error', reason: 'withheld', attempts: 1 });
    expect((await vstat()).message).toMatch(/no audio/);
    // A scheduled run an hour later (no add request: nobody does anything) tries again; still none: green again.
    downloads = [];
    const again = await runBeatmaps(paths, opts({ adds: [] }), { ...deps({ download: ALL_HELD }), now: () => new Date('2026-11-10T13:05:00Z') });
    expect(downloads).toContain('lyricvid001');
    // The other uploads were refused within the last 3 days: not downloaded again.
    expect(downloads).not.toContain('lyricvid002');
    expect(downloads).not.toContain('officialmv1');
    expect(again.exitCode).toBe(0);
    expect(renderSummary(again.report)).toContain('Beat map pending');
    expect(await vstat()).toMatchObject({ reason: 'withheld', attempts: 2 });
    // Two hours after that YouTube offers the audio again: the map arrives and the pending note goes.
    downloads = [];
    const ok = await runBeatmaps(paths, opts({ adds: [] }), { ...deps(), now: () => new Date('2026-11-10T15:10:00Z') });
    expect(downloads).toContain('lyricvid001');
    expect(ok.exitCode).toBe(0);
    expect(JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs).toMatchObject([{ videoId: 'lyricvid001', hasMap: true }]);
    expect(await statusOnDisk()).toEqual({});
  });

  it('an older map-pending note is reworded on the next run', async () => {
    await runBeatmaps(paths, opts(), deps({ download: ALL_HELD }));
    const text = await readFile(paths.songsStatusFile!, 'utf8');
    await writeFile(paths.songsStatusFile!, text.replace(/"message": "[^"]*"/, '"message": "Listed. YouTube refused the cloud download, so there is no beat map yet."'));
    await runBeatmaps(paths, opts({ adds: [] }), { ...deps({ download: ALL_HELD }), now: () => new Date('2026-11-10T12:20:00Z') });
    expect((await statusOnDisk())['dua lipa - levitating'].message).toBe('Added: you can dance to it now. A better beat map is being prepared and will arrive on its own.');
  });

  it('first choice withheld while adding: the next acceptable upload is used, with its own map, and the run is clean', async () => {
    const out = await runBeatmaps(paths, opts(), deps({ download: { lyricvid001: 'withheld' } }));
    expect(out.exitCode).toBe(0);
    expect(downloads).toEqual(['lyricvid001', 'lyricvid002']);
    expect(lightDownloads).toEqual(['lyricvid002']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', videoId: 'lyricvid002', tier: 'lyric' });
    expect(out.report.adds?.[0].message).toMatch(/YouTube withheld the first choice lyricvid001, so this upload is used/);
    // The app plays the upload the map was made from.
    expect(JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs).toMatchObject([{ videoId: 'lyricvid002', hasMap: true }]);
    expect(existsSync(join(paths.beatmapsDir, 'lyricvid002.json'))).toBe(true);
    expect(existsSync(join(paths.beatmapsDir, 'lyricvid001.json'))).toBe(false);
    expect(JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8')).ids).toEqual(['lyricvid002']);
    expect(await statusOnDisk()).toEqual({});
    const vids = JSON.parse(await readFile(join(paths.beatmapsDir, 'status.json'), 'utf8')).videos;
    expect(Object.keys(vids)).toEqual(['lyricvid002']); // nothing withheld left to show in "Is adding songs working?"
    expect(renderSummary(out.report)).not.toContain('Beat map pending');
    expect(renderAnnotations(out.report)).toEqual([]);
  });

  it('a first choice that downloads behaves exactly as before: one download, no alternates', async () => {
    await runBeatmaps(paths, opts(), deps());
    expect(downloads).toEqual(['lyricvid001']);
    expect(lightDownloads).toEqual([]);
    expect(searches).toHaveLength(2);
  });

  it('a listed song whose video is withheld again switches to another upload on a later run (refusals expire after 3 days)', async () => {
    await runBeatmaps(paths, opts(), deps({ download: ALL_HELD }));
    expect(await songsOnDisk()).toMatchObject([{ videoId: 'lyricvid001', hasMap: false }]);
    // Four days later: the first choice is due and still withheld; the earlier refusals have expired.
    downloads = [];
    lightDownloads = [];
    searches = [];
    const later = new Date('2026-11-14T12:00:00Z');
    const out = await runBeatmaps(paths, opts({ adds: [] }), { ...deps({ download: { lyricvid001: 'withheld' } }), now: () => later });
    expect(out.exitCode).toBe(0);
    expect(downloads).toEqual(['starter0001', 'lyricvid001', 'lyricvid002']);
    expect(lightDownloads).toEqual(['lyricvid002']);
    expect(searches.length).toBeGreaterThan(0);
    const songs = JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs;
    // Same song, same add time and genres; only the video (and its map) changed.
    expect(songs).toEqual([{ videoId: 'lyricvid002', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203, hasMap: true }]);
    expect(await statusOnDisk()).toEqual({});
    const vids = JSON.parse(await readFile(join(paths.beatmapsDir, 'status.json'), 'utf8')).videos;
    expect(vids.lyricvid001).toBeUndefined();
    expect(vids.lyricvid002).toMatchObject({ state: 'ok' });
    const first = out.report.results.find((x) => x.videoId === 'lyricvid001');
    expect(first).toMatchObject({ kind: 'withheld', replacedBy: 'lyricvid002' });
    expect(out.report.results.find((x) => x.videoId === 'lyricvid002')).toMatchObject({ kind: 'ok', why: 'alternate' });
    expect(renderSummary(out.report)).not.toContain('Beat map pending');
    expect(renderAnnotations(out.report).filter((l) => /Beat map pending|::error/.test(l))).toEqual([]);
  });

  it('at most 5 videos per song, never below the bar: rejected uploads are not tried at all', async () => {
    const lyric = (n: number) => ({ id: `lyricvid0${String(n).padStart(2, '0')}`, title: 'Dua Lipa - Levitating (Lyrics)', channel: `Lyrics ${n}`, view_count: 9e6 - n * 1e5, duration: 204 });
    const many = [lyric(1), lyric(2), lyric(3), lyric(4), lyric(5), lyric(6), lyric(7), REMIX, { ...LYRIC2, id: 'lowviews001', view_count: 1000, channel: 'Tiny' }];
    const held = Object.fromEntries(many.map((e) => [e.id, 'withheld' as const]));
    const out = await runBeatmaps(paths, opts(), deps({ search: async () => results(...many), download: held }));
    expect(out.exitCode).toBe(0);
    expect(downloads).toEqual(['lyricvid001', 'lyricvid002', 'lyricvid003', 'lyricvid004', 'lyricvid005']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001' });
    // Fewer acceptable uploads than 5: only those.
    downloads = [];
    await rm(paths.songsFile!);
    await rm(paths.songsStatusFile!);
    await runBeatmaps(paths, opts(), deps({ search: async () => results(lyric(1), lyric(2), REMIX), download: held }));
    expect(downloads).toEqual(['lyricvid001', 'lyricvid002']);
  });

  it('when the withheld video is the only acceptable upload (as for the Nightwish song), nothing else is tried and it stays listed', async () => {
    const w = { search: async () => results(LYRIC, REMIX), download: { lyricvid001: 'withheld' as const } };
    const out = await runBeatmaps(paths, opts(), deps(w));
    expect(downloads).toEqual(['lyricvid001']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001' });
    downloads = [];
    const again = await runBeatmaps(paths, opts({ adds: [] }), { ...deps(w), now: () => new Date('2026-11-10T13:05:00Z') });
    expect(downloads).toEqual(['starter0001', 'lyricvid001']);
    expect(again.exitCode).toBe(0);
    expect(await songsOnDisk()).toMatchObject([{ videoId: 'lyricvid001', hasMap: false }]);
  });

  it('alternates may be up to 3 s shorter; the first choice may not', async () => {
    const SHORT = { id: 'shortvid001', title: 'Dua Lipa - Levitating (Lyrics)', channel: 'Short Lyrics', view_count: 8e6, duration: 201 }; // -2 s
    const out = await runBeatmaps(paths, opts(), deps({ search: async () => results(LYRIC, SHORT), download: { lyricvid001: 'withheld' } }));
    expect(downloads).toEqual(['lyricvid001', 'shortvid001']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', videoId: 'shortvid001' });
    // As a first choice the same upload is still out of the window: not found, nothing downloaded.
    await rm(paths.songsFile!);
    downloads = [];
    const alone = await runBeatmaps(paths, opts(), deps({ search: async () => results(SHORT) }));
    expect(downloads).toEqual([]);
    expect(alone.report.adds?.[0]).toMatchObject({ kind: 'not-found' });
  });

  it('a bot check on an alternate stops the search: the first choice is listed', async () => {
    const out = await runBeatmaps(paths, opts(), deps({ download: { lyricvid001: 'withheld', lyricvid002: 'blocked' } }));
    expect(downloads).toEqual(['lyricvid001', 'lyricvid002']);
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001', cause: 'withheld' });
  });

  it('a song listed without a map (download blocked) keeps its iTunes genre, and index.json gets it with the map', async () => {
    const itunes = { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203, genre: 'Pop' };
    const out = await runBeatmaps(paths, opts({ stopAfter: 1 }), deps({ itunes, download: { lyricvid001: 'blocked' } }));
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'listed', videoId: 'lyricvid001' });
    expect(JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs).toEqual([
      { videoId: 'lyricvid001', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203, hasMap: false, genre: 'Pop' },
    ]);
    // Two hours later the hourly run makes the map: hasMap flips, the genre stays and reaches index.json.
    await runBeatmaps(paths, opts({ adds: [] }), { ...deps({ itunes }), now: () => new Date('2026-11-10T14:00:00Z') });
    expect(JSON.parse(await readFile(paths.songsFile!, 'utf8')).songs).toMatchObject([{ videoId: 'lyricvid001', hasMap: true, genre: 'Pop' }]);
    const index = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index.songs.lyricvid001.genre).toBe('Pop');
  });

  it('looks up the official length on iTunes when it is missing, and uses the canonical names', async () => {
    const out = await runBeatmaps(
      paths,
      opts({ adds: [{ artist: 'dua lipa', title: 'levitating', explicit: true }] }),
      deps({ itunes: { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203 } }),
    );
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', officialSeconds: 203 });
    expect((await songsOnDisk())[0]).toMatchObject({ artist: 'Dua Lipa', title: 'Levitating', durationSec: 203 });
    const missing = await runBeatmaps(paths, opts({ adds: [{ artist: 'Nobody', title: 'Nothing', explicit: true }] }), deps({ itunes: null }));
    expect(missing.report.adds?.[0]).toMatchObject({ kind: 'not-found' });
  });

  it('queued requests from the app: new ones are handled, earlier failures wait for their backoff', async () => {
    await writeFile(
      paths.songsStatusFile!,
      JSON.stringify({ updatedAt: NOW.toISOString(), requests: { 'abba - waterloo': { state: 'blocked', artist: 'ABBA', title: 'Waterloo', durationSec: 165, attempts: 1, lastTried: NOW.toISOString() } } }),
    );
    const queued: AddRequest[] = [
      { artist: 'ABBA', title: 'Waterloo', durationSec: 165, explicit: false },
      { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203, explicit: false },
    ];
    const out = await runBeatmaps(paths, opts({ adds: queued }), deps());
    expect(out.report.adds?.map((a) => `${a.title}:${a.kind}`)).toEqual(['Waterloo:skipped', 'Levitating:added']);
  });

  it('songs in songs.json without a current map are processed by regular runs', async () => {
    await writeFile(
      paths.songsFile!,
      renderSongs(undefined, [{ videoId: 'addedsong01', title: 'T', artist: 'A', addedAt: '2026-11-01T00:00:00Z', durationSec: 200 }], NOW.toISOString()),
    );
    await runBeatmaps(paths, opts({ adds: [] }), deps());
    expect(downloads).toContain('addedsong01');
  });

  it('records the iTunes genre in songs.json and index.json (length looked up, or genre only when the length was given)', async () => {
    const itunes = { artist: 'Dua Lipa', title: 'Levitating', durationSec: 999, genre: 'Pop' };
    const out = await runBeatmaps(paths, opts(), deps({ itunes }));
    expect(out.report.adds?.[0]).toMatchObject({ kind: 'added', officialSeconds: 203 });
    // The requested names and length win; only the genre comes from iTunes.
    expect(await songsOnDisk()).toEqual([
      { videoId: 'lyricvid001', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203, genre: 'Pop' },
    ]);
    const songsText = await readFile(paths.songsFile!, 'utf8');
    expect(songsText).toContain('"durationSec": 203,\n      "hasMap": true,\n      "genre": "Pop"\n');
    const index = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index.songs.lyricvid001.genre).toBe('Pop');
    // A later regular run (which also maps the starter song) keeps songs.json and the genre in index.json.
    await runBeatmaps(paths, opts({ adds: [] }), deps({ itunes }));
    expect(await readFile(paths.songsFile!, 'utf8')).toBe(songsText);
    const index2 = JSON.parse(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8'));
    expect(index2.songs.lyricvid001.genre).toBe('Pop');
    expect('genre' in index2.songs.starter0001).toBe(false);
  });

  it('looks up the genre with the length when the request has no length', async () => {
    await runBeatmaps(
      paths,
      opts({ adds: [{ artist: 'dua lipa', title: 'levitating', explicit: true }] }),
      deps({ itunes: { artist: 'Dua Lipa', title: 'Levitating', durationSec: 203, genre: 'Dance' } }),
    );
    expect((await songsOnDisk())[0]).toMatchObject({ artist: 'Dua Lipa', durationSec: 203, genre: 'Dance' });
  });

  it('a failed or genre-less genre lookup still adds the song, with no genre field', async () => {
    await runBeatmaps(paths, opts(), deps({ itunesThrows: true }));
    const text = await readFile(paths.songsFile!, 'utf8');
    expect(text).not.toContain('genre');
    expect(text).toBe(
      renderSongs(undefined, [{ videoId: 'lyricvid001', title: 'Levitating', artist: 'Dua Lipa', addedAt: NOW.toISOString(), durationSec: 203 }], NOW.toISOString()),
    );
    expect(await readFile(join(paths.beatmapsDir, 'index.json'), 'utf8')).not.toContain('genre');
  });

  it('dry run searches and picks but downloads and writes nothing', async () => {
    const out = await runBeatmaps(paths, opts({ dryRun: true }), deps());
    expect(downloads).toEqual([]);
    expect(out.written).toEqual([]);
    expect(existsSync(paths.songsFile!)).toBe(false);
    expect(out.report.adds).toMatchObject([{ kind: 'planned', videoId: 'lyricvid001' }]);
  });
});

describe('songs.json and add planning', () => {
  it('renders oldest first, stable timestamps', () => {
    const a = { videoId: 'aaaaaaaaaaa', title: 'B', artist: 'X', addedAt: '2026-11-02T00:00:00Z', durationSec: 200 };
    const b = { videoId: 'bbbbbbbbbbb', title: 'A', artist: 'X', addedAt: '2026-11-01T00:00:00Z', durationSec: 180, note: 'music-video' as const };
    const t1 = renderSongs(undefined, [a, b], '2026-11-03T00:00:00.000Z');
    expect(JSON.parse(t1).songs.map((s: { videoId: string }) => s.videoId)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa']);
    expect(t1.split('\n')[2]).toBe('  "songs": [');
    expect(renderSongs(t1, [b, a], '2026-11-04T00:00:00.000Z')).toBe(t1);
  });

  it('writes one field order (videoId, title, artist, addedAt, durationSec, hasMap, note?, genre?); no genre means no field', () => {
    const a = { videoId: 'aaaaaaaaaaa', title: 'B', artist: 'X', addedAt: '2026-11-02T00:00:00Z', durationSec: 200 };
    const t = '2026-11-03T00:00:00.000Z';
    const plain = renderSongs(undefined, [a], t);
    expect(plain).toBe(`{\n  "updatedAt": "${t}",\n  "songs": [\n    {\n      "videoId": "aaaaaaaaaaa",\n      "title": "B",\n      "artist": "X",\n      "addedAt": "2026-11-02T00:00:00Z",\n      "durationSec": 200,\n      "hasMap": true\n    }\n  ]\n}\n`);
    expect(renderSongs(undefined, [{ ...a, genre: undefined }], t)).toBe(plain);
    expect(renderSongs(undefined, [{ ...a, hasMap: true }], t)).toBe(plain);
    const g = renderSongs(undefined, [{ ...a, note: 'music-video' as const, genre: 'Rock' }], t);
    expect(Object.keys(JSON.parse(g).songs[0])).toEqual(['videoId', 'title', 'artist', 'addedAt', 'durationSec', 'hasMap', 'note', 'genre']);
    expect(parseSongsList(g)[0].genre).toBe('Rock');
    // Input key order doesn't matter, and a pending song keeps its genre.
    const pending = renderSongs(undefined, [{ genre: 'Rock', hasMap: false, ...a }], t);
    expect(Object.keys(JSON.parse(pending).songs[0])).toEqual(['videoId', 'title', 'artist', 'addedAt', 'durationSec', 'hasMap', 'genre']);
    expect(parseSongsList(pending)[0]).toMatchObject({ hasMap: false, genre: 'Rock' });
    expect(renderSongs(pending, parseSongsList(pending), '2026-11-04T00:00:00.000Z')).toBe(pending);
  });

  it('plans: dedupes, skips added songs, retries explicit ones, waits on backoff', () => {
    const songs = [{ videoId: 'aaaaaaaaaaa', title: 'Levitating', artist: 'Dua Lipa', addedAt: '', durationSec: 203 }];
    const status = {
      'abba - waterloo': { state: 'not-found' as const, artist: 'ABBA', title: 'Waterloo', attempts: 1, lastTried: NOW.toISOString() },
      'a - b': { state: 'error' as const, artist: 'A', title: 'B', durationSec: 100, attempts: 1, lastTried: '2026-11-10T10:00:00Z' },
    };
    const p = planAdds(
      [
        { artist: 'Dua Lipa', title: 'LEVITATING', explicit: true },
        { artist: 'ABBA', title: 'Waterloo', explicit: false },
        { artist: 'ABBA', title: 'waterloo', explicit: true },
        { artist: 'New', title: 'Song', explicit: false },
      ],
      songs,
      status,
      NOW,
    );
    expect(p.todo.map((t) => `${t.key}:${t.why}`)).toEqual(['abba - waterloo:again', 'new - song:new', 'a - b:retry']);
    expect(p.todo[2].req.durationSec).toBe(100);
    expect(p.skipped.map((s) => `${s.key}:${s.why}`)).toEqual(['dua lipa - levitating:already added']);
    expect(requestRetryDue({ state: 'blocked', artist: 'a', title: 't', attempts: 3, lastTried: '2026-11-10T09:00:00Z' }, NOW)).toBe(false); // 4 h backoff
    expect(requestRetryDue({ state: 'blocked', artist: 'a', title: 't', attempts: 3, lastTried: '2026-11-10T07:00:00Z' }, NOW)).toBe(true);
    // An unlisted request's entry names no song: the job can't search for it again by itself.
    expect(requestRetryDue({ state: 'blocked', artist: '', title: '', attempts: 3, lastTried: '2026-11-10T07:00:00Z' }, NOW)).toBe(false);
  });

  it('CLI and workflow arguments', () => {
    expect(parseArgs(['--add', 'a-ha - Take On Me', '--duration', '225']).adds).toEqual([{ artist: 'a-ha', title: 'Take On Me', durationSec: 225, explicit: true }]);
    expect(parseArgs(['--add-artist', 'Earth, Wind & Fire', '--add-title', 'September', '--add-duration', '', '--add-queue', '[{"artist":"A","title":"B","duration":"190"}]']).adds).toEqual([
      { artist: 'Earth, Wind & Fire', title: 'September', explicit: true },
      { artist: 'A', title: 'B', durationSec: 190, explicit: false },
    ]);
    expect(() => parseArgs(['--add', 'no separator'])).toThrow(/Artist - Title/);
    expect(() => parseArgs(['--add-title', 'x'])).toThrow(/both/);
    expect(() => parseArgs(['--add', 'a - b', '--only', 'abcdefghijk'])).toThrow(/cannot be combined/);
  });
});
