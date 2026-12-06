/**
 * "Only on this device" (unlisted adds), free adds before the relay's passphrase, and "Delete for
 * everyone": the app's side.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newUnlistedToken, songKey, unlistedKey, UNLISTED_TOKEN_RE, type AddedSong, type SongRequestStatus } from '../beat/cloud';
import { dispatchRequest, removeRequest } from '../platform/github';
import { explainRelayError, relayBody, relayRemove } from '../platform/relay';
import { webLocalSongs } from '../platform/web';
import { store, type PendingAdd } from '../store';
import { AddedSongs, mergeLocal, reconcile, removalPlan, type CloudFacts } from './addedSongs';
import { deleteBlocker } from './deleteSong';

const MIN = 60_000;
const SENT = Date.parse('2026-11-20T20:00:00Z');
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const iso = (t: number) => new Date(t).toISOString();
const pend = (o: Partial<PendingAdd> = {}): PendingAdd => ({ key: songKey('ABBA', 'Waterloo'), artist: 'ABBA', title: 'Waterloo', durationSec: 200, trackId: 1422648512, sentAt: SENT, unlisted: TOKEN, ...o });
const answer = (o: Partial<SongRequestStatus> = {}): Record<string, SongRequestStatus> => ({
  [unlistedKey(TOKEN)]: { state: 'added', artist: '', title: '', videoId: 'Sj_9CiNkkn4', durationSec: 201, attempts: 1, lastTried: iso(SENT + 3 * MIN), hasMap: true, ...o },
});
const facts = (o: Partial<CloudFacts> = {}): CloudFacts => ({ runs: [], repoSongs: [], inRepoSince: {}, runsAt: SENT + 4 * MIN, auto: { stopped: {} }, ...o });

describe('tokens', () => {
  it('are 22 URL-safe characters, different each time', () => {
    const a = newUnlistedToken();
    expect(a).toMatch(UNLISTED_TOKEN_RE);
    expect(newUnlistedToken()).not.toBe(a);
    expect(newUnlistedToken(() => new Uint8Array(16).fill(255))).toBe('_____________________w');
  });
});

describe('pending -> this device’s own song', () => {
  it('the job’s answer under the token becomes a local song with the names this browser asked for', () => {
    const r = reconcile([pend()], [], answer(), SENT + 5 * MIN);
    expect(r.views).toEqual([]);
    expect(r.appeared).toEqual([
      { pending: pend(), local: true, song: { videoId: 'Sj_9CiNkkn4', title: 'Waterloo', artist: 'ABBA', addedAt: iso(SENT + 3 * MIN), durationSec: 201 } },
    ]);
    // No map yet: the song plays by listening.
    expect(reconcile([pend()], [], answer({ hasMap: false, note: 'music-video' }), SENT + 5 * MIN).appeared[0].song).toMatchObject({ hasMap: false, note: 'music-video' });
  });

  it('a listed request never takes an unlisted answer, nor an unlisted request a song-key answer', () => {
    expect(reconcile([pend({ unlisted: undefined })], [], answer(), SENT + 5 * MIN).appeared).toEqual([]);
    const byKey = { [songKey('ABBA', 'Waterloo')]: { state: 'not-found', artist: 'ABBA', title: 'Waterloo', attempts: 1, lastTried: iso(SENT + MIN) } } as Record<string, SongRequestStatus>;
    expect(reconcile([pend()], [], byKey, SENT + 2 * MIN).views[0].state).toBe('waiting');
  });

  it('someone else listed the same song for everyone: it is that cloud song', () => {
    const cloud: AddedSong = { videoId: 'cloudvideo1', title: 'Waterloo', artist: 'ABBA', addedAt: iso(SENT), durationSec: 200 };
    const r = reconcile([pend()], [cloud], {}, SENT + 5 * MIN);
    expect(r.appeared).toEqual([{ pending: pend(), song: cloud }]);
  });

  it('failures under the token keep working: not found (paste a link), video mismatch, and a blocked job sent again by this browser', () => {
    const nf = reconcile([pend()], [], answer({ state: 'not-found', videoId: undefined, message: 'Nope.' }), SENT + 5 * MIN).views[0];
    expect(nf).toMatchObject({ state: 'failed', canPaste: true, message: 'Nope.' });
    const mm = reconcile([pend({ videoId: 'Xl8j9GLEdcE' })], [], answer({ state: 'video-mismatch', videoId: 'Xl8j9GLEdcE', message: 'Too long.' }), SENT + 5 * MIN).views[0];
    expect(mm).toMatchObject({ state: 'check', checkedVideo: 'Xl8j9GLEdcE' });
    const bl = reconcile([pend()], [], answer({ state: 'blocked', videoId: undefined }), SENT + 5 * MIN, facts()).views[0];
    expect(bl).toMatchObject({ state: 'retrying', dropped: 'failed' });
    expect(bl.autoAt).toBeGreaterThan(SENT + 3 * MIN);
    expect(bl.message).toContain('YouTube is blocking the cloud job');
  });

  it('an answer only the repository has (the site not rebuilt yet) counts as "in the repo", not as appeared', () => {
    const r = reconcile([pend()], [], {}, SENT + 5 * MIN, facts({ repoAdded: new Set([unlistedKey(TOKEN)]) }));
    expect(r.appeared).toEqual([]);
    expect(r.views[0].state).toBe('waiting');
  });
});

describe('the web keeps its own songs', () => {
  beforeEach(() => {
    store.setAddedHere([]);
    store.setPendingAdds([]);
  });

  it('webLocalSongs adds, lists and really removes them, telling listeners', () => {
    const local = webLocalSongs();
    const seen: number[] = [];
    local.onLocalAddedSongsChange!(() => seen.push(local.localAddedSongs!().length));
    const song: AddedSong = { videoId: 'Sj_9CiNkkn4', title: 'Waterloo', artist: 'ABBA', addedAt: iso(SENT), durationSec: 200 };
    local.addLocalAddedSongs!([song]);
    local.addLocalAddedSongs!([{ ...song, hasMap: false }]); // same video: replaced, not doubled
    expect(store.addedHere()).toEqual([{ ...song, hasMap: false }]);
    expect(local.removeLocalAddedSong!('Sj_9CiNkkn4')).toBe(true);
    expect(local.removeLocalAddedSong!('Sj_9CiNkkn4')).toBe(false);
    expect(seen).toEqual([1, 1, 0]);
  });

  it('AddedSongs stores an answered unlisted song and stops waiting for it', async () => {
    store.setPendingAdds([pend()]);
    const status = JSON.stringify({ updatedAt: iso(SENT), requests: answer() });
    const a = new AddedSongs(async (url) => ({ ok: true, text: async () => (url.includes('songs-status') ? status : JSON.stringify({ songs: [] })) }));
    const appeared: AddedSong[] = [];
    a.addEventListener('appeared', (e) => appeared.push((e as CustomEvent<AddedSong>).detail));
    a.start('https://site.test/');
    await a.refresh();
    expect(store.pendingAdds()).toEqual([]);
    expect(store.addedHere().map((s) => s.videoId)).toEqual(['Sj_9CiNkkn4']);
    expect(appeared.map((s) => s.title)).toEqual(['Waterloo']);
    expect(a.songs().map((s) => s.videoId)).toEqual(['Sj_9CiNkkn4']);
    expect(a.isShared('Sj_9CiNkkn4')).toBe(false);
    expect(a.isLocal('Sj_9CiNkkn4')).toBe(true);
  });

  it('later listed for everyone: shown once (the cloud entry); removing it removes this device’s copy and hides the cloud one', () => {
    const mine: AddedSong = { videoId: 'Sj_9CiNkkn4', title: 'Waterloo', artist: 'ABBA', addedAt: iso(SENT), durationSec: 200 };
    const cloud: AddedSong = { ...mine, videoId: 'otherupload', addedAt: iso(SENT + MIN) };
    expect(mergeLocal([cloud], [mine])).toEqual([cloud]);
    expect(removalPlan('otherupload', [cloud], [mine])).toEqual({ localIds: ['Sj_9CiNkkn4'], hideCloud: true });
    expect(removalPlan('Sj_9CiNkkn4', [], [mine])).toEqual({ localIds: ['Sj_9CiNkkn4'], hideCloud: false });
  });

  it('a stored pending song with a malformed token is dropped, never re-sent as a listed one', () => {
    store.setPendingAdds([pend(), { ...pend(), key: 'x', unlisted: 'bad' }, { ...pend({ unlisted: undefined }), key: 'y' }]);
    expect(store.pendingAdds().map((p) => [p.key, p.unlisted])).toEqual([
      [songKey('ABBA', 'Waterloo'), TOKEN],
      ['y', undefined],
    ]);
  });

  it('the "Only on this device" box is a setting, off by default', () => {
    expect(store.settings().addOnlyHere).toBe(false);
    store.updateSettings({ addOnlyHere: true });
    expect(store.settings().addOnlyHere).toBe(true);
  });
});

describe('the request carries the flag', () => {
  it('relay body: the token for the song and for waiting songs; a waiting unlisted song never goes by ID alone', () => {
    const body = JSON.parse(relayBody({ trackId: 5, artist: 'a', title: 't', unlisted: TOKEN }, [{ trackId: 6, artist: 'b', title: 'u', unlisted: TOKEN }, { trackId: 7, artist: 'c', title: 'v', unlisted: 'bad' }]));
    expect(body).toEqual({ trackId: 5, song: { artist: 'a', title: 't' }, unlisted: TOKEN, queue: [{ trackId: 6, song: { artist: 'b', title: 'u' }, unlisted: TOKEN }] });
    const long = 'x'.repeat(190);
    const many = Array.from({ length: 9 }, (_, i) => ({ trackId: 10 + i, artist: long, title: long, unlisted: TOKEN }));
    const q = JSON.parse(relayBody({ trackId: 5, artist: 'a', title: 't' }, many)).queue as unknown[];
    for (const item of q) expect(item).toMatchObject({ unlisted: TOKEN });
  });

  it('token path: add_unlisted and the queue’s unlisted; a malformed token is never sent', () => {
    const r = dispatchRequest('t', { owner: 'jo', repo: 'dd' }, { artist: 'a', title: 't', durationSec: 200, unlisted: TOKEN }, [{ artist: 'b', title: 'u', durationSec: 100, unlisted: TOKEN }, { artist: 'c', title: 'v', durationSec: 100, unlisted: 'bad' }]);
    const inputs = JSON.parse(r.init.body as string).inputs;
    expect(inputs.add_unlisted).toBe(TOKEN);
    expect(JSON.parse(inputs.add_queue)).toEqual([{ artist: 'b', title: 'u', duration: 100, unlisted: TOKEN }]);
    expect(() => dispatchRequest('t', { owner: 'jo', repo: 'dd' }, { artist: 'a', title: 't', durationSec: 200, unlisted: 'bad' }, [])).toThrow();
  });
});

describe('sendSong through the relay', () => {
  const posts: Record<string, unknown>[] = [];
  let health: Record<string, unknown> = {};
  let echo = true;
  let refuse: string | null = null;

  beforeEach(async () => {
    posts.length = 0;
    echo = true;
    refuse = null;
    store.setFreeAdds([]);
    store.setAddPassphrase(null);
    store.setAddedHere([]);
    vi.stubEnv('VITE_ADD_SONG_URL', 'https://relay.test');
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url === 'https://relay.test/health') return new Response(JSON.stringify(health));
      if (url === 'https://relay.test/add') {
        const body = JSON.parse(String(init?.body)) as { trackId: number; song: Record<string, unknown>; unlisted?: string };
        posts.push(body);
        if (refuse) return new Response(JSON.stringify({ ok: false, error: refuse, detail: '3' }), { status: 401 });
        return new Response(JSON.stringify({ ok: true, source: 'apple', ...(echo && body.unlisted ? { unlisted: true } : {}), song: { ...body.song, trackId: body.trackId, artworkUrl: '' } }));
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    store.setPendingAdds([]);
    (await import('./githubConnect')).resetRelayInfo();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    store.setPendingAdds([]);
  });

  const song = (o: Partial<PendingAdd> = {}) => {
    const { sentAt: _s, ...rest } = pend(o);
    return rest;
  };

  it('refuses to send an unlisted song to a relay older than version 4 (it would list it)', async () => {
    health = { ok: true, passphrase: false, version: 3 };
    const { sendSong } = await import('./githubConnect');
    const res = await sendSong(song());
    expect(res).toMatchObject({ ok: false, error: 'old-relay' });
    expect(posts).toEqual([]);
    expect(store.pendingAdds()).toEqual([]);
  });

  it('a waiting unlisted song doesn’t ride along to an older relay', async () => {
    health = { ok: true, passphrase: false, version: 3 };
    store.setPendingAdds([pend({ key: 'w', trackId: 9 })]);
    const { sendSong } = await import('./githubConnect');
    const { addedSongs } = await import('./addedSongs');
    addedSongs.setCloudFacts({ runs: null, repoSongs: null, repoRequests: null });
    expect((await sendSong(song({ key: songKey('a-ha', 'Take On Me'), unlisted: undefined, trackId: 1 }))).ok).toBe(true);
    expect(posts[0].queue).toBeUndefined();
  });

  it('version 4: sends the token and keeps it on the pending song; every resend keeps it', async () => {
    health = { ok: true, passphrase: false, version: 4, freeAdds: null };
    const { sendSong, resendRequest } = await import('./githubConnect');
    expect((await sendSong(song())).ok).toBe(true);
    expect(posts[0].unlisted).toBe(TOKEN);
    const p = store.pendingAdds()[0];
    expect(p.unlisted).toBe(TOKEN);
    for (const choice of ['same', 'search', { videoId: 'Xl8j9GLEdcE', force: true }] as const) expect(resendRequest(p, choice).unlisted).toBe(TOKEN);
    expect(resendRequest({ ...p, unlisted: undefined }, 'same')).not.toHaveProperty('unlisted');
  });

  it('a relay that says version 4 but doesn’t echo the flag: told plainly, and the song is followed as a listed one', async () => {
    health = { ok: true, passphrase: false, version: 4 };
    echo = false;
    const { sendSong } = await import('./githubConnect');
    const res = await sendSong(song());
    expect(res).toMatchObject({ ok: false, error: 'old-relay' });
    expect(store.pendingAdds()[0].unlisted).toBeUndefined();
  });

  it('free adds: counted in this browser, asks for the passphrase before sending a 4th song; a counted song is free', async () => {
    health = { ok: true, passphrase: true, version: 4, freeAdds: 3 };
    const { sendSong, freeAddsLeft, relayInfo } = await import('./githubConnect');
    for (const id of [1, 2, 3]) expect((await sendSong(song({ key: `k${id}`, trackId: id, unlisted: undefined }))).ok).toBe(true);
    expect(store.freeAdds()).toEqual([1, 2, 3]);
    await relayInfo('https://relay.test');
    expect(freeAddsLeft()).toEqual({ left: 0, of: 3 });
    const fourth = await sendSong(song({ key: 'k4', trackId: 4, unlisted: undefined }));
    expect(fourth).toMatchObject({ ok: false, error: 'passphrase-needed', needs: 'passphrase' });
    expect(fourth.ok === false && fourth.message).toContain('3 free songs');
    expect(posts.length).toBe(3);
    // "Send again" of a counted song needs no passphrase.
    expect((await sendSong(song({ key: 'k2', trackId: 2, unlisted: undefined }))).ok).toBe(true);
    // With the passphrase: sent, and not counted.
    store.setAddPassphrase('disco ball');
    expect((await sendSong(song({ key: 'k4', trackId: 4, unlisted: undefined }))).ok).toBe(true);
    expect(store.freeAdds()).toEqual([1, 2, 3]);
  });

  it('the relay’s answer is the truth: passphrase-needed asks for the passphrase', async () => {
    health = { ok: true, passphrase: true, version: 4, freeAdds: 3 };
    refuse = 'passphrase-needed';
    const { sendSong } = await import('./githubConnect');
    const res = await sendSong(song({ unlisted: undefined }));
    expect(res).toMatchObject({ ok: false, error: 'passphrase-needed', needs: 'passphrase' });
    expect(store.freeAdds()).toEqual([]);
  });
});

describe('passphraseGate (pure)', () => {
  it('free while the allowance lasts, used after, always for an older relay; no passphrase set = no limit', async () => {
    const { passphraseGate } = await import('./githubConnect');
    const info = { passphrase: true, freeAdds: 3 };
    expect(passphraseGate({ info, stored: null, counted: [1, 2], trackId: 3 })).toBe('free');
    expect(passphraseGate({ info, stored: null, counted: [1, 2, 3], trackId: 4 })).toBe('used');
    expect(passphraseGate({ info, stored: null, counted: [1, 2, 3], trackId: 2 })).toBe('free');
    expect(passphraseGate({ info, stored: 'p', counted: [1, 2, 3], trackId: 4 })).toBe('free');
    expect(passphraseGate({ info: { passphrase: true, freeAdds: 0 }, stored: null, counted: [], trackId: 1 })).toBe('always');
    expect(passphraseGate({ info: { passphrase: false, freeAdds: null }, stored: null, counted: [1, 2, 3, 4], trackId: 5 })).toBe('free');
    expect(passphraseGate({ info: null, stored: null, counted: [1, 2, 3], trackId: 5 })).toBe('free');
  });
});

describe('delete for everyone', () => {
  const fake = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fn = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
    };
    return Object.assign(fn, { calls });
  };

  it('sends the video ID with the delete passphrase in its own header', async () => {
    const f = fake(200, { ok: true, videoId: 'Sj_9CiNkkn4' });
    expect(await relayRemove('https://relay.test', 'Sj_9CiNkkn4', 'shred it', f)).toEqual({ ok: true });
    expect(f.calls[0].url).toBe('https://relay.test/remove');
    expect(f.calls[0].init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Delete-Passphrase': 'shred it' });
    expect(JSON.parse(f.calls[0].init.body as string)).toEqual({ videoId: 'Sj_9CiNkkn4' });
  });

  it('every refusal is a plain sentence', async () => {
    const msg = async (status: number, body: unknown) => {
      const r = await relayRemove('https://relay.test', 'Sj_9CiNkkn4', 'x', fake(status, body));
      return r.ok ? '' : r.message;
    };
    expect(await msg(401, { ok: false, error: 'passphrase', detail: 'delete' })).toBe('That isn’t the delete passphrase. Check it and try again.');
    expect(await msg(503, { ok: false, error: 'not-configured', detail: 'delete-passphrase' })).toMatch(/isn’t switched on/);
    expect(await msg(404, { ok: false, error: 'bad-request' })).toMatch(/older version/);
    expect(await msg(429, { ok: false, error: 'daily-limit' })).toMatch(/deleted as many songs/);
    const offline = await relayRemove('https://relay.test', 'Sj_9CiNkkn4', 'x', async () => {
      throw new TypeError('offline');
    });
    expect(offline).toMatchObject({ ok: false, error: 'network' });
    expect(await relayRemove('https://relay.test', 'bad', 'x', fake(200, { ok: true }))).toMatchObject({ ok: false, error: 'bad-request' });
    expect(deleteBlocker('off')).toMatch(/isn’t switched on/);
    expect(deleteBlocker('old-relay')).toMatch(/older version/);
    expect(deleteBlocker('relay')).toBeNull();
    expect(explainRelayError('passphrase-needed', '3').message).toContain('3 free songs');
  });

  it('token path: the remove_video input only', () => {
    const r = removeRequest('t', { owner: 'jo', repo: 'dd' }, 'Sj_9CiNkkn4');
    expect(r.url).toBe('https://api.github.com/repos/jo/dd/actions/workflows/beatmaps.yml/dispatches');
    expect(JSON.parse(r.init.body as string)).toEqual({ ref: 'main', inputs: { remove_video: 'Sj_9CiNkkn4' } });
    expect(() => removeRequest('t', { owner: 'jo', repo: 'dd' }, '../x')).toThrow();
  });
});
