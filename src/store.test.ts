import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh store module over a fake localStorage holding `initial`. */
async function freshStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
    addEventListener: () => {},
  });
  vi.resetModules();
  const mod = await import('./store');
  return { ...mod, data };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('settings.routineMode', () => {
  it("defaults to 'same' and keeps valid values", async () => {
    const { store } = await freshStore();
    expect(store.settings().routineMode).toBe('same');
    expect(store.updateSettings({ routineMode: 'fresh' }).routineMode).toBe('fresh');
    expect(store.settings().routineMode).toBe('fresh');
  });

  it('drops bad stored values without touching the other settings', async () => {
    const { store } = await freshStore({ 'dd.settings': JSON.stringify({ routineMode: 'random', intensity: 'sweaty' }) });
    expect(store.settings()).toMatchObject({ routineMode: 'same', intensity: 'sweaty' });
  });
});

describe('settings.coachBuild', () => {
  it("defaults to 'female' (today's figures), keeps a choice and persists it", async () => {
    const { store, data } = await freshStore();
    expect(store.settings().coachBuild).toBe('female');
    expect(store.updateSettings({ coachBuild: 'male' }).coachBuild).toBe('male');
    expect(JSON.parse(data.get('dd.settings') ?? '{}').coachBuild).toBe('male');
    const again = await freshStore(Object.fromEntries(data));
    expect(again.store.settings().coachBuild).toBe('male');
  });

  it('drops bad stored values without touching the other settings', async () => {
    const { store } = await freshStore({ 'dd.settings': JSON.stringify({ coachBuild: 'robot', coachStyle: 'human' }) });
    expect(store.settings()).toMatchObject({ coachBuild: 'female', coachStyle: 'human' });
  });
});

describe('play counts', () => {
  it('start at 0, count up, and persist', async () => {
    const { store, data } = await freshStore();
    expect(store.playCount('aaaaaaaaaaa')).toBe(0);
    store.bumpPlayCount('aaaaaaaaaaa');
    store.bumpPlayCount('aaaaaaaaaaa');
    store.bumpPlayCount('bbbbbbbbbbb');
    expect(store.playCount('aaaaaaaaaaa')).toBe(2);
    expect(store.playCount('bbbbbbbbbbb')).toBe(1);
    expect(JSON.parse(data.get('dd.plays')!)).toEqual({ aaaaaaaaaaa: 2, bbbbbbbbbbb: 1 });
    const again = await freshStore(Object.fromEntries(data));
    expect(again.store.playCount('aaaaaaaaaaa')).toBe(2);
  });

  it('sanitise what is stored', async () => {
    const { sanitizePlayCounts } = await freshStore();
    expect(sanitizePlayCounts({ a: 3, b: 2.7, c: -1, d: 'x', e: NaN, f: Infinity, g: 0, '': 4, h: 5e9 })).toEqual({ a: 3, b: 2, h: 1_000_000 });
    expect(sanitizePlayCounts([1, 2])).toEqual({});
    expect(sanitizePlayCounts(null)).toEqual({});
    const { store } = await freshStore({ 'dd.plays': '{"a": "lots", "b": 4}' });
    expect(store.playCount('a')).toBe(0);
    expect(store.playCount('b')).toBe(4);
    const broken = await freshStore({ 'dd.plays': 'not json' });
    expect(broken.store.playCount('b')).toBe(0);
  });

  it('keep at most MAX_PLAY_COUNTS songs, dropping the least recently played', async () => {
    const { MAX_PLAY_COUNTS } = await freshStore();
    const many = Object.fromEntries(Array.from({ length: MAX_PLAY_COUNTS }, (_, i) => [`v${i}`, 1]));
    const { store, data } = await freshStore({ 'dd.plays': JSON.stringify(many) });
    store.bumpPlayCount('v0'); // v0 becomes the most recent
    store.bumpPlayCount('new'); // pushes out v1, the oldest
    const saved = JSON.parse(data.get('dd.plays')!) as Record<string, number>;
    expect(Object.keys(saved).length).toBe(MAX_PLAY_COUNTS);
    expect(saved.v0).toBe(2);
    expect(saved.new).toBe(1);
    expect('v1' in saved).toBe(false);
    expect(store.playCount('v1')).toBe(0);
  });
});

describe('genre lookups of played songs', () => {
  it('notes a played song, keeps its lookup across plays (same artist + title), and drops the least recently played when full', async () => {
    const { store, data, MAX_GENRE_SONGS } = await freshStore();
    store.noteGenreSong('AAAAAAAAAAA', { artist: 'Pooh Shiesty', title: 'Back in Blood' }, 1);
    expect(store.setGenreLookup('AAAAAAAAAAA', { genres: ['trap', 'drill'] })).toBe(true);
    expect(store.setGenreLookup('BBBBBBBBBBB', { genres: [] })).toBe(false); // not noted
    store.noteGenreSong('AAAAAAAAAAA', { artist: 'Pooh Shiesty', title: 'Back in Blood' }, 2);
    expect(store.genreSongs().AAAAAAAAAAA).toMatchObject({ t: 2, lookup: { genres: ['trap', 'drill'] } });
    // A corrected title is another song: its old answer goes.
    store.noteGenreSong('AAAAAAAAAAA', { artist: 'Pooh Shiesty', title: 'Back In Blood (feat. Lil Durk)' }, 3);
    expect(store.genreSongs().AAAAAAAAAAA.lookup).toBeUndefined();
    for (let k = 0; k < MAX_GENRE_SONGS + 5; k++) store.noteGenreSong(`id${k}`, { artist: 'A', title: `T${k}` }, 10 + k);
    expect(Object.keys(store.genreSongs())).toHaveLength(MAX_GENRE_SONGS);
    expect(store.genreSongs().AAAAAAAAAAA).toBeUndefined();
    expect(JSON.parse(data.get('dd.genreLookups')!)[`id${MAX_GENRE_SONGS + 4}`]).toMatchObject({ artist: 'A' });
  });

  it('ignores malformed stored entries', async () => {
    const { store } = await freshStore({ 'dd.genreLookups': JSON.stringify({ X: { artist: 'A' }, Y: { artist: 'A', title: 'B', t: 1, durationSec: -3 } }) });
    expect(store.genreSongs()).toEqual({ Y: { artist: 'A', title: 'B', t: 1 } });
  });
});

describe('camera scoring settings', () => {
  it('is on by default', async () => {
    const { store } = await freshStore();
    expect(store.settings()).toMatchObject({ cameraScoring: true });
    expect(store.updateSettings({ cameraScoring: false })).toMatchObject({ cameraScoring: false });
  });

  it('drops bad stored values', async () => {
    const { store } = await freshStore({ 'dd.settings': JSON.stringify({ cameraScoring: 'no', intensity: 'chill' }) });
    expect(store.settings()).toMatchObject({ cameraScoring: true, intensity: 'chill' });
  });
});

describe('settings no longer kept', () => {
  it('a stored song-previews switch (previews are always on now) is dropped, the other settings kept', async () => {
    const { store, data } = await freshStore({ 'dd.settings': JSON.stringify({ songPreviews: false, showFps: true }) });
    expect(store.settings()).toMatchObject({ showFps: true });
    expect('songPreviews' in store.settings()).toBe(false);
    store.updateSettings({ intensity: 'chill' });
    expect(JSON.parse(data.get('dd.settings') ?? '{}')).not.toHaveProperty('songPreviews');
  });

  it('a stored camera shape-guide switch (the guide is gone) is dropped, the other settings kept', async () => {
    const { store, data } = await freshStore({ 'dd.settings': JSON.stringify({ cameraGuide: true, cameraScoring: false }) });
    expect(store.settings()).toMatchObject({ cameraScoring: false });
    expect('cameraGuide' in store.settings()).toBe(false);
    store.updateSettings({ intensity: 'chill' });
    expect(JSON.parse(data.get('dd.settings') ?? '{}')).not.toHaveProperty('cameraGuide');
  });
});

describe('best scores', () => {
  it('keeps only a better score per song and persists it', async () => {
    const { store, data } = await freshStore();
    expect(store.bestScore('aaaaaaaaaaa')).toBe(0);
    expect(store.noteScore('aaaaaaaaaaa', 1200)).toBe(true);
    expect(store.noteScore('aaaaaaaaaaa', 900)).toBe(false);
    expect(store.noteScore('aaaaaaaaaaa|2p', 300)).toBe(true);
    const again = await freshStore(Object.fromEntries(data));
    expect(again.store.bestScore('aaaaaaaaaaa')).toBe(1200);
    expect(again.store.bestScore('aaaaaaaaaaa|2p')).toBe(300);
  });

  it('keeps a best per level (Cardio under the key scores had before levels judged differently)', async () => {
    const { store, bestScoreKey } = await freshStore();
    expect(bestScoreKey('aaaaaaaaaaa', false, 'cardio')).toBe('aaaaaaaaaaa');
    expect(bestScoreKey('aaaaaaaaaaa', true, 'cardio')).toBe('aaaaaaaaaaa|2p');
    expect(bestScoreKey('aaaaaaaaaaa', true, 'sweaty')).toBe('aaaaaaaaaaa|2p|sweaty');
    expect(store.noteScore(bestScoreKey('aaaaaaaaaaa', false, 'chill'), 5000)).toBe(true);
    // A Chill score neither beats nor hides a Sweaty one.
    expect(store.bestScore(bestScoreKey('aaaaaaaaaaa', false, 'sweaty'))).toBe(0);
    expect(store.noteScore(bestScoreKey('aaaaaaaaaaa', false, 'sweaty'), 1000)).toBe(true);
    expect(store.bestScore(bestScoreKey('aaaaaaaaaaa', false, 'chill'))).toBe(5000);
  });

  it('ignores a broken stored value', async () => {
    const { store } = await freshStore({ 'dd.bestScores': JSON.stringify({ a: 'lots', b: 50 }) });
    expect(store.bestScore('a')).toBe(0);
    expect(store.bestScore('b')).toBe(50);
  });
});
