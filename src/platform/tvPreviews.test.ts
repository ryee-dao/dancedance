import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupPreview, PREVIEW_GAP_MS, PREVIEW_RETRY_MS, PREVIEWS_PER_RUN, type PreviewLookup, type PreviewRequest } from '../../tools/beatmaps/previews';
import { paralyzer, stayinAlive } from '../../tools/beatmaps/previews.fixtures';
import { NEXT_RUN_MS, RETRY_FAILED_MS, TvPreviewRunner, type PreviewAnswer, type TvPreviewDeps, type TvPreviewSong } from './tvPreviews';

const NOW = new Date('2026-11-28T12:00:00Z');
const URL = (n: number | string) => `https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/x/mzaf_${n}.plus.aac.p.m4a`;
const song = (videoId: string, artist: string, title: string, extra: Partial<TvPreviewSong> = {}): TvPreviewSong => ({ videoId, artist, title, durationSec: 200, ...extra });

/** A fake shell: save() writes onto the song like AddedSongsStore.updatePreview (a miss never replaces a link). */
function setup(songs: TvPreviewSong[], o: Partial<TvPreviewDeps> & { answers?: (q: PreviewRequest) => PreviewLookup } = {}) {
  const asked: string[] = [];
  const saved: [string, PreviewAnswer][] = [];
  const deps: TvPreviewDeps = {
    songs: () => songs,
    known: () => false,
    save(videoId, answer) {
      saved.push([videoId, answer]);
      const s = songs.find((x) => x.videoId === videoId);
      if (!s) return false;
      if ('url' in answer) {
        s.previewUrl = answer.url;
        delete s.previewTried;
      } else if (!s.previewUrl) s.previewTried = answer.tried;
      return true;
    },
    busy: () => false,
    lookup: async (q) => {
      asked.push(`${q.artist} - ${q.title} @${q.officialSec}`);
      return o.answers?.(q) ?? { kind: 'found', url: URL(q.title), trackSec: q.officialSec ?? 0 };
    },
    now: () => NOW,
    ...o,
  };
  return { runner: new TvPreviewRunner(deps), asked, saved };
}

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

describe('TvPreviewRunner (previews for songs added on the TV)', () => {
  it("uses the cloud job's own matching: a real iTunes answer gives the album track's link, the live cut and covers never", async () => {
    const songs = [song('AAAAAAAAAAA', 'Bee Gees', "Stayin' Alive", { durationSec: 283 }), song('BBBBBBBBBBB', 'Finger Eleven', 'Paralyzer', { durationSec: 208 })];
    const fixtures: Record<string, unknown> = { 'Bee Gees': stayinAlive, 'Finger Eleven': paralyzer };
    const expected = await Promise.all([
      lookupPreview({ artist: 'Bee Gees', title: "Stayin' Alive", officialSec: 283 }, async () => ({ ok: true, json: async () => stayinAlive })),
      lookupPreview({ artist: 'Finger Eleven', title: 'Paralyzer', officialSec: 208 }, async () => ({ ok: true, json: async () => paralyzer })),
    ]);
    const { runner } = setup(songs, {
      lookup: (q) => lookupPreview(q, async () => ({ ok: true, json: async () => fixtures[q.artist] })),
    });
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 3);
    expect(await run).toBe(2);
    expect(expected.map((e) => e.kind)).toEqual(['found', 'found']);
    expect(songs.map((s) => s.previewUrl)).toEqual(expected.map((e) => (e.kind === 'found' ? e.url : undefined)));
  });

  it('one search per song, PREVIEW_GAP_MS apart; a miss is remembered with its date', async () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me'), song('BBBBBBBBBBB', 'Nobody', 'Unknown Song')];
    const { runner, asked } = setup(songs, { answers: (q) => (q.artist === 'Nobody' ? { kind: 'none', results: 3 } : { kind: 'found', url: URL(1), trackSec: 200 }) });
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS - 1);
    expect(asked).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked).toEqual(['a-ha - Take On Me @200']);
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 2);
    expect(await run).toBe(1);
    expect(songs[0].previewUrl).toBe(URL(1));
    expect(songs[1]).toMatchObject({ previewTried: NOW.toISOString() });
    expect(songs[1].previewUrl).toBeUndefined();
  });

  it('backfill: songs with a link or a recent miss are not asked again on the next launch; a miss is asked again after 30 days', async () => {
    const tried = new Date(NOW.getTime() - PREVIEW_RETRY_MS + 60_000).toISOString();
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me', { previewUrl: URL(1) }), song('BBBBBBBBBBB', 'ABBA', 'Dancing Queen', { previewTried: tried })];
    expect(setup(songs).runner.due(10)).toEqual([]);
    const later = setup(songs, { now: () => new Date(NOW.getTime() + 60_000) });
    expect(later.runner.due(10).map((x) => x.videoIds)).toEqual([['BBBBBBBBBBB']]);
  });

  it('songs another source already previews (the cloud data), and songs of unknown length, are not looked up', () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me'), song('BBBBBBBBBBB', 'ABBA', 'Dancing Queen', { durationSec: 0 }), song('CCCCCCCCCCC', 'Dua Lipa', 'Levitating')];
    const { runner } = setup(songs, { known: (id) => id === 'AAAAAAAAAAA' });
    expect(runner.due(10).map((x) => x.videoIds)).toEqual([['CCCCCCCCCCC']]);
  });

  it('two TV copies of one song share one search and both get the link', async () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me'), song('DDDDDDDDDDD', 'A-HA', 'take on me')];
    const { runner, asked } = setup(songs);
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 3);
    await run;
    expect(asked).toHaveLength(1);
    expect(songs.every((s) => s.previewUrl)).toBe(true);
  });

  it('a failed search (rate limit, offline) ends the run, records nothing, and is tried again later', async () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me'), song('BBBBBBBBBBB', 'ABBA', 'Dancing Queen')];
    let fail = true;
    const { runner, asked, saved } = setup(songs, { answers: () => (fail ? { kind: 'failed', why: 'HTTP 429' } : { kind: 'none', results: 0 }) });
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 5);
    expect(await run).toBe(0);
    expect(asked).toHaveLength(1);
    expect(saved).toEqual([]);
    fail = false;
    await vi.advanceTimersByTimeAsync(RETRY_FAILED_MS - PREVIEW_GAP_MS * 5);
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 3);
    expect(asked).toHaveLength(3);
    expect(songs.every((s) => s.previewTried)).toBe(true);
  });

  it('a just-added song goes first; a big backfill is spread over runs of PREVIEWS_PER_RUN', async () => {
    const songs = Array.from({ length: PREVIEWS_PER_RUN + 3 }, (_, i) => song(`SONG${String(i).padStart(7, '0')}`, 'Artist', `Song ${i}`));
    const { runner, asked } = setup(songs);
    runner.prioritize(songs[5].videoId, 0);
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * (PREVIEWS_PER_RUN + 1));
    expect(asked).toHaveLength(PREVIEWS_PER_RUN);
    expect(asked[0]).toBe('Artist - Song 5 @200');
    await vi.advanceTimersByTimeAsync(NEXT_RUN_MS - PREVIEW_GAP_MS);
    expect(asked).toHaveLength(PREVIEWS_PER_RUN);
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 4);
    expect(asked).toHaveLength(PREVIEWS_PER_RUN + 3);
    expect(songs.every((s) => s.previewUrl)).toBe(true);
  });

  it('waits while the app is busy (a song loading or playing)', async () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me')];
    let busy = true;
    const { runner, asked } = setup(songs, { busy: () => busy });
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 10);
    expect(asked).toEqual([]);
    busy = false;
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 3);
    await run;
    expect(asked).toHaveLength(1);
  });

  it('a lookup that throws never escapes: the add is never failed by it', async () => {
    const songs = [song('AAAAAAAAAAA', 'a-ha', 'Take On Me')];
    const { runner } = setup(songs, { lookup: (q) => lookupPreview(q, async () => Promise.reject(new Error('offline'))) });
    const run = runner.run();
    await vi.advanceTimersByTimeAsync(PREVIEW_GAP_MS * 2);
    expect(await run).toBe(0);
    expect(songs[0].previewTried).toBeUndefined();
  });
});
