/// <reference types="node" />
/**
 * "Only on this device" (unlisted adds: the map is made, the song is never listed, the answer
 * names no song) and "Delete for everyone" (remove mode: the song leaves the published lists,
 * a tombstone keeps later runs from bringing it back), run through the whole pipeline.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { synthClickTrack } from '../../src/core/analysis/synth.testutil';
import { parseSongsList, parseSongsStatus, unlistedKey } from '../../src/beat/cloud';
import { classifyYtDlpError } from './classify';
import { applyPipelineRules, keepNewTombstones } from './mergeData';
import { parseQueue } from './pick';
import { runBeatmaps, type Deps, type Paths, type RunOptions } from './pipeline';
import { parseArgs } from './run';
import { dropTombstoned, planRemoval } from './remove';
import { planAdds, renderSongs, renderSongsStatus, type AddRequest, type RequestStatus } from './songs';
import { renderAnnotations, renderSummary } from './summary';
import { ToolFailure } from './youtube';

const SONG = synthClickTrack({ bpm: 120, duration: 30, accent: true, pattern: 'pop', seed: 3 });
const NOW = new Date('2026-11-10T12:00:00Z');
const NO_AUDIO = 'ERROR: [youtube] x: Requested format is not available. Use --list-formats for a list of available formats';
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const ART_TRACK = {
  id: '8O7yWgX6--4',
  title: 'The 808 Track (feat. Mighty High Coup)',
  channel: 'Bassnectar',
  channel_is_verified: false,
  duration: 271,
  view_count: 40_000,
  live_status: 'not_live',
  availability: 'public',
  playable_in_embed: true,
  description: 'Provided to YouTube by Amorphous Music\n\nThe 808 Track (feat. Mighty High Coup) · Bassnectar · Mighty High Coup',
};
const FAN_UPLOAD = { ...ART_TRACK, id: '3Mq0VpLSnwc', title: 'The 808 Track (Bassnectar)', channel: 'PURPLETAC0S69', duration: 314, description: '' };
const REQ: AddRequest = { artist: 'Bassnectar', title: 'The 808 Track (feat. Mighty High Coup)', durationSec: 271, explicit: true };

let root: string;
let paths: Paths;
let downloads: string[];

function deps(download: Record<string, 'ok' | 'withheld'> = {}, clock = NOW): Deps {
  return {
    fetchPlaylist: async () => {
      throw new Error('no playlist here');
    },
    downloadAudio: async (id, dir) => {
      downloads.push(id);
      if (download[id] === 'withheld') throw new ToolFailure(classifyYtDlpError(NO_AUDIO), 'yt-dlp');
      const p = join(dir, `${id}.m4a`);
      await writeFile(p, 'fake audio');
      return { kind: 'file', path: p };
    },
    decode: async () => SONG.pcm,
    makeTempDir: () => mkdtemp(join(root, 'audio-')),
    removeDir: (d) => rm(d, { recursive: true, force: true }),
    sleep: async () => {},
    random: () => 0.5,
    now: () => clock,
    clock: () => 1,
    log: () => {},
    searchVideos: async () => ({ entries: [] }),
    checkEmbed: async () => 'ok',
    videoInfo: async (id) => [ART_TRACK, FAN_UPLOAD].find((x) => x.id === id),
    lookupOfficial: async () => null,
    lookupGenres: async () => ({ genres: ['bass music'], complete: true, at: NOW.toISOString(), sources: {} }) as never,
  };
}

const opts = (adds: AddRequest[], o: Partial<RunOptions> = {}): RunOptions => ({ limit: 25, force: false, dryRun: false, usedCookies: false, adds, ...o });
const text = async (p: string | undefined) => (p && existsSync(p) ? readFile(p, 'utf8') : '');
const statusOnDisk = async () => parseSongsStatus(await text(paths.songsStatusFile));
const songsOnDisk = async () => parseSongsList(await text(paths.songsFile));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dancedance-unlisted-'));
  paths = {
    beatmapsDir: join(root, 'beatmaps'),
    playlistFile: join(root, 'playlist.json'),
    starterFile: join(root, 'starter.json'),
    songsFile: join(root, 'songs.json'),
    songsStatusFile: join(root, 'songs-status.json'),
    genresFile: join(root, 'genres.json'),
  };
  await mkdir(paths.beatmapsDir);
  await writeFile(paths.starterFile, '[]');
  downloads = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Every published file the job writes, as one string (to check nothing names the song). */
async function published(): Promise<string> {
  const files = [paths.songsFile, paths.songsStatusFile, paths.genresFile, join(paths.beatmapsDir, 'index.json'), join(paths.beatmapsDir, 'status.json'), join(paths.beatmapsDir, `${ART_TRACK.id}.json`)];
  return (await Promise.all(files.map(text))).join('\n');
}

describe('unlisted add ("only on this device")', () => {
  it('makes the map, leaves songs.json and genres.json alone, and answers under the token without names', async () => {
    const out = await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id, unlisted: TOKEN }]), deps());
    expect(out.exitCode).toBe(0);
    expect(existsSync(join(paths.beatmapsDir, `${ART_TRACK.id}.json`))).toBe(true);
    expect(await songsOnDisk()).toEqual([]);
    expect(existsSync(paths.songsFile!)).toBe(false);
    expect(existsSync(paths.genresFile!)).toBe(false);
    const st = await statusOnDisk();
    expect(st).toEqual({
      [unlistedKey(TOKEN)]: { state: 'added', artist: '', title: '', durationSec: 271, videoId: ART_TRACK.id, attempts: 1, lastTried: NOW.toISOString(), hasMap: true, note: 'user-video' },
    });
    const all = await published();
    expect(all).not.toMatch(/Bassnectar|808|bassnectar/);
    // The run's summary and annotations don't name it either.
    expect(renderSummary(out.report) + renderAnnotations(out.report).join('\n')).not.toMatch(/Bassnectar|808/);
  });

  it('failures answer under the token too, without names, and keep the request unlisted ("Use it anyway")', async () => {
    await runBeatmaps(paths, opts([{ ...REQ, videoId: FAN_UPLOAD.id, unlisted: TOKEN }]), deps());
    const st = (await statusOnDisk())[unlistedKey(TOKEN)];
    expect(st).toMatchObject({ state: 'video-mismatch', artist: '', title: '', videoId: FAN_UPLOAD.id });
    expect(await published()).not.toMatch(/Bassnectar|808 Track/);
    await runBeatmaps(paths, opts([{ ...REQ, videoId: FAN_UPLOAD.id, force: true, unlisted: TOKEN }]), deps());
    expect(await songsOnDisk()).toEqual([]);
    expect((await statusOnDisk())[unlistedKey(TOKEN)]).toMatchObject({ state: 'added', videoId: FAN_UPLOAD.id, note: 'user-video-forced', hasMap: true });
  });

  it('a withheld download is answered with hasMap false, and a later regular run makes the map by video ID', async () => {
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id, unlisted: TOKEN }]), deps({ [ART_TRACK.id]: 'withheld' }));
    expect((await statusOnDisk())[unlistedKey(TOKEN)]).toMatchObject({ state: 'added', videoId: ART_TRACK.id, hasMap: false });
    expect(await songsOnDisk()).toEqual([]);
    const later = new Date(NOW.getTime() + 26 * 3600_000);
    downloads = [];
    await runBeatmaps(paths, opts([]), deps({}, later));
    expect(downloads).toEqual([ART_TRACK.id]);
    expect((await statusOnDisk())[unlistedKey(TOKEN)]).toMatchObject({ state: 'added', hasMap: true });
    expect(await songsOnDisk()).toEqual([]);
  });

  it('the answer is dropped after a month; a request already answered is not redone', async () => {
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id, unlisted: TOKEN }]), deps());
    downloads = [];
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id, unlisted: TOKEN, explicit: false }]), deps());
    expect(downloads).toEqual([]);
    await runBeatmaps(paths, opts([]), deps({}, new Date(NOW.getTime() + 31 * 24 * 3600_000)));
    expect(await statusOnDisk()).toEqual({});
  });

  it('a later normal add of the same song lists it for everyone', async () => {
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id, unlisted: TOKEN }]), deps());
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id }]), deps());
    expect((await songsOnDisk()).map((s) => s.videoId)).toEqual([ART_TRACK.id]);
    expect((await statusOnDisk())[unlistedKey(TOKEN)]).toMatchObject({ state: 'added', videoId: ART_TRACK.id });
  });

  it('the CLI and the queue take only a well-formed token; a bad one is never added as a listed song', () => {
    expect(parseArgs(['--add-artist', 'A', '--add-title', 'T', '--add-unlisted', TOKEN]).adds[0].unlisted).toBe(TOKEN);
    expect(parseArgs(['--add-artist', 'A', '--add-title', 'T', '--add-unlisted', '']).adds[0].unlisted).toBeUndefined();
    expect(() => parseArgs(['--add-artist', 'A', '--add-title', 'T', '--add-unlisted', 'bad'])).toThrow(/token/);
    expect(parseQueue(JSON.stringify([{ artist: 'A', title: 'T', unlisted: TOKEN }, { artist: 'B', title: 'U', unlisted: 'bad' }, { artist: 'C', title: 'V' }]))).toEqual([
      { artist: 'A', title: 'T', unlisted: TOKEN },
      { artist: 'C', title: 'V' },
    ]);
    const plan = planAdds([{ artist: 'A', title: 'T', explicit: true, unlisted: 'bad' }], [], {}, NOW);
    expect(plan.todo).toEqual([]);
  });

  it('the job never retries an unlisted failure by itself (its entry names no song)', () => {
    const status: Record<string, RequestStatus> = { [unlistedKey(TOKEN)]: { state: 'blocked', artist: '', title: '', attempts: 1, lastTried: '2026-11-01T00:00:00Z' } };
    expect(planAdds([], [], status, NOW, true).todo).toEqual([]);
  });
});

describe('remove ("delete for everyone")', () => {
  const listed = { videoId: ART_TRACK.id, title: REQ.title, artist: REQ.artist, addedAt: '2026-11-01T00:00:00.000Z', durationSec: 271 };

  async function seed(o: { starter?: boolean } = {}) {
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id }]), deps());
    if (o.starter) await writeFile(paths.starterFile, JSON.stringify([{ videoId: ART_TRACK.id, title: REQ.title, artist: REQ.artist }]));
  }

  it('takes the song off songs.json, deletes its map and status, rebuilds index.json, and leaves a tombstone', async () => {
    await seed();
    expect((await songsOnDisk()).length).toBe(1);
    const out = await runBeatmaps(paths, opts([], { remove: ART_TRACK.id }), deps());
    expect(out.report.removal).toMatchObject({ outcome: 'removed', mapDeleted: true });
    expect(await songsOnDisk()).toEqual([]);
    expect(existsSync(join(paths.beatmapsDir, `${ART_TRACK.id}.json`))).toBe(false);
    expect(JSON.parse(await text(join(paths.beatmapsDir, 'index.json'))).ids).toEqual([]);
    expect(JSON.parse(await text(join(paths.beatmapsDir, 'status.json'))).videos).toEqual({});
    expect(JSON.parse(await text(paths.genresFile)).songs).toEqual({});
    expect(Object.values(await statusOnDisk())).toEqual([expect.objectContaining({ state: 'removed', videoId: ART_TRACK.id })]);
    expect(downloads).toEqual([ART_TRACK.id]); // only the seed's
  });

  it('is idempotent, and a video that was never added changes nothing', async () => {
    await seed();
    await runBeatmaps(paths, opts([], { remove: ART_TRACK.id }), deps());
    const again = await runBeatmaps(paths, opts([], { remove: ART_TRACK.id }), deps());
    expect(again.report.removal?.outcome).toBe('already-removed');
    expect(again.written).toEqual([]);
    const other = await runBeatmaps(paths, opts([], { remove: 'dQw4w9WgXcQ' }), deps());
    expect(other.report.removal?.outcome).toBe('not-listed');
    expect(other.written).toEqual([]);
    expect(() => parseArgs(['--remove', '../etc'])).toThrow();
    expect(() => parseArgs(['--remove', ART_TRACK.id, '--add', 'A - T'])).toThrow();
  });

  it('spares the map of a video the starter pack or the playlist uses, and of an unlisted answer', async () => {
    await seed({ starter: true });
    const out = await runBeatmaps(paths, opts([], { remove: ART_TRACK.id }), deps());
    expect(out.report.removal).toMatchObject({ outcome: 'removed', mapDeleted: false, keptMap: 'starter-or-playlist' });
    expect(await songsOnDisk()).toEqual([]);
    expect(existsSync(join(paths.beatmapsDir, `${ART_TRACK.id}.json`))).toBe(true);
    const plan = planRemoval({
      videoId: ART_TRACK.id,
      songs: [listed],
      songsStatus: { [unlistedKey(TOKEN)]: { state: 'added', artist: '', title: '', videoId: ART_TRACK.id, attempts: 1, lastTried: NOW.toISOString() } },
      videoStatus: {},
      genres: {},
      fixed: { ids: new Set(), keys: new Set() },
      hasMapFile: true,
      now: NOW.toISOString(),
    });
    expect(plan).toMatchObject({ outcome: 'removed', deleteMap: false, keptMap: 'still-used' });
  });

  it('a deleted song is not added back by later runs, queue re-sends or racing runs; an explicit add brings it back', async () => {
    await seed();
    await runBeatmaps(paths, opts([], { remove: ART_TRACK.id }), deps());
    const tombs = await statusOnDisk();
    // A queue re-send from a browser that still waits for it: skipped.
    const queued = planAdds([{ ...REQ, explicit: false }], [], tombs, NOW);
    expect(queued.todo).toEqual([]);
    expect(queued.skipped[0].why).toBe('removed for everyone');
    // A run that started before the delete lists it again: the next write drops it.
    expect(dropTombstoned([listed], tombs)).toEqual([]);
    await writeFile(paths.songsFile!, renderSongs(undefined, [listed], NOW.toISOString()));
    await runBeatmaps(paths, opts([]), deps());
    expect(await songsOnDisk()).toEqual([]);
    // The merge step keeps it deleted too.
    const merged = applyPipelineRules({ songs: renderSongs(undefined, [listed], NOW.toISOString()), songsStatus: renderSongsStatus(undefined, tombs, NOW.toISOString()) }, () => true, NOW.toISOString());
    expect(JSON.parse(merged.songs!).songs).toEqual([]);
    const m: Record<string, never> = {};
    keepNewTombstones(m, {}, tombs as never, { [Object.keys(tombs)[0]]: { state: 'map-pending' } } as never);
    expect(Object.values(m)).toEqual([expect.objectContaining({ state: 'removed' })]);
    // Someone adds it again on purpose: listed again, tombstone gone.
    await runBeatmaps(paths, opts([{ ...REQ, videoId: ART_TRACK.id }], { force: false }), deps({}, new Date(NOW.getTime() + 60_000)));
    expect((await songsOnDisk()).map((s) => s.videoId)).toEqual([ART_TRACK.id]);
    expect(Object.values(await statusOnDisk()).some((r) => r.state === 'removed')).toBe(false);
  });
});
