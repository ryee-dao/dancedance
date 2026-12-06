/** Relay version 4: "only on this device" (unlisted), free adds before the passphrase, POST /remove. */
import { describe, expect, it } from 'vitest';
import { clientNet, freeAllowance, freeKey, handle, RELAY_VERSION, type Env, type KvLike } from './index';

const TOKEN = 'github_pat_SECRET_TOKEN_never_in_responses_0123456789';
const ORIGIN = 'https://jo.github.io';
const env: Env = { GITHUB_TOKEN: TOKEN, GITHUB_REPO: 'jo/dancedance', ALLOWED_ORIGINS: ORIGIN };
const NOW = () => new Date('2026-11-10T12:00:00.000Z');
const UNL = 'AbCdEfGhIjKlMnOpQrStUv';

const track = (id: number, title: string) => ({ wrapperType: 'track', kind: 'song', trackId: id, artistName: 'Artist', trackName: title, trackTimeMillis: 200000 });
const TRACKS = [1, 2, 3, 4, 5, 6, 7].map((id) => track(id, `Song ${id}`));

function upstream(o: { removes?: number; total?: number } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (url.startsWith('https://itunes.apple.com/lookup')) return new Response(JSON.stringify({ results: TRACKS }));
    if (url.includes('/runs?')) {
      const removes = Array.from({ length: o.removes ?? 0 }, () => ({ display_title: 'Remove song' }));
      return new Response(JSON.stringify({ total_count: (o.total ?? 0) + removes.length, workflow_runs: removes }));
    }
    if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
    throw new Error(`unexpected ${url}`);
  };
  return Object.assign(fn, { calls, dispatches: () => calls.filter((c) => c.url.endsWith('/dispatches')).map((c) => JSON.parse(c.init!.body as string)) });
}

function memoryKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => void data.set(k, v) };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://relay.example.workers.dev${path}`, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function read(res: Response) {
  const text = await res.text();
  expect(text).not.toContain(TOKEN);
  return { status: res.status, body: JSON.parse(text) };
}

describe('unlisted ("only on this device")', () => {
  it('forwards the token as add_unlisted, in the queue too, and echoes unlisted: true', async () => {
    const f = upstream();
    const r = await read(await handle(post('/add', { trackId: 1, unlisted: UNL, queue: [{ trackId: 2, unlisted: 'ZyXwVuTsRqPoNmLkJiHgFe' }, 3] }), env, f, NOW));
    expect(r.status).toBe(200);
    expect(r.body.unlisted).toBe(true);
    const inputs = f.dispatches()[0].inputs;
    expect(inputs.add_unlisted).toBe(UNL);
    expect(JSON.parse(inputs.add_queue)).toEqual([
      { artist: 'Artist', title: 'Song 2', duration: 200, unlisted: 'ZyXwVuTsRqPoNmLkJiHgFe' },
      { artist: 'Artist', title: 'Song 3', duration: 200 },
    ]);
  });

  it('a plain add sends no add_unlisted and no unlisted in the answer', async () => {
    const f = upstream();
    const r = await read(await handle(post('/add', { trackId: 1 }), env, f, NOW));
    expect(r.body.unlisted).toBeUndefined();
    expect(f.dispatches()[0].inputs.add_unlisted).toBeUndefined();
  });

  it.each<[unknown, string]>([
    [{ unlisted: 'short' }, 'unlisted'],
    [{ unlisted: true }, 'unlisted'],
    [{ unlisted: `${UNL}x` }, 'unlisted'],
    [{ unlisted: 'AbCdEfGhIjKlMnOpQrSt/v' }, 'unlisted'],
    [{ queue: [{ trackId: 2, unlisted: 'nope' }] }, 'queue-unlisted'],
  ])('refuses a malformed token %j without dispatching', async (extra, detail) => {
    const f = upstream();
    const r = await read(await handle(post('/add', { trackId: 1, ...(extra as object) }), env, f, NOW));
    expect(r).toMatchObject({ status: 400, body: { error: 'bad-request', detail } });
    expect(f.calls).toEqual([]);
  });

  it('reports version 4', () => {
    expect(RELAY_VERSION).toBe(4);
  });
});

describe('free adds before the passphrase', () => {
  const withKv = () => ({ ...env, ADD_PASSPHRASE: 'disco ball', FREE_ADDS_KV: memoryKv() });

  it('the first three different songs pass without it, the fourth is refused with passphrase-needed', async () => {
    const e = withKv();
    for (const id of [1, 2, 3]) expect((await read(await handle(post('/add', { trackId: id }), e, upstream(), NOW))).status).toBe(200);
    const f = upstream();
    const r = await read(await handle(post('/add', { trackId: 4 }), e, f, NOW));
    expect(r).toEqual({ status: 401, body: { ok: false, error: 'passphrase-needed', detail: '3' } });
    expect(f.calls).toEqual([]);
    // The count is kept under a hash, never the address.
    expect([...e.FREE_ADDS_KV.data.keys()].join()).not.toContain('203.0.113');
    expect([...e.FREE_ADDS_KV.data.values()].join()).not.toContain('203.0.113');
  });

  it('a retry of an already counted song is free (send again, a pasted link, use it anyway, unlisted)', async () => {
    const e = withKv();
    for (const id of [1, 2, 3]) await handle(post('/add', { trackId: id }), e, upstream(), NOW);
    for (const extra of [{}, { video: '8O7yWgX6--4' }, { video: '8O7yWgX6--4', force: true }, { unlisted: UNL }]) {
      expect((await handle(post('/add', { trackId: 2, ...extra }), e, upstream(), NOW)).status).toBe(200);
    }
    expect(JSON.parse([...e.FREE_ADDS_KV.data.values()][0]).ids).toEqual([1, 2, 3]);
  });

  it('queued songs not counted for this client are dropped (no free songs through the queue)', async () => {
    const e = withKv();
    await handle(post('/add', { trackId: 1 }), e, upstream(), NOW);
    const f = upstream();
    await handle(post('/add', { trackId: 2, queue: [1, 5, 6] }), e, f, NOW);
    expect(JSON.parse(f.dispatches()[0].inputs.add_queue).map((q: { title: string }) => q.title)).toEqual(['Song 1']);
  });

  it('a correct passphrase passes and is never counted; a wrong one is refused even with adds left', async () => {
    const e = withKv();
    for (const id of [1, 2, 3]) await handle(post('/add', { trackId: id }), e, upstream(), NOW);
    expect((await handle(post('/add', { trackId: 4 }, { 'X-Add-Passphrase': 'disco ball' }), e, upstream(), NOW)).status).toBe(200);
    expect(JSON.parse([...e.FREE_ADDS_KV.data.values()][0]).ids).toEqual([1, 2, 3]);
    const fresh = withKv();
    const r = await read(await handle(post('/add', { trackId: 1 }, { 'X-Add-Passphrase': 'disco bal' }), fresh, upstream(), NOW));
    expect(r).toEqual({ status: 401, body: { ok: false, error: 'passphrase' } });
    expect(fresh.FREE_ADDS_KV.data.size).toBe(0);
  });

  it('another network has its own allowance; an IPv6 device counts by its /64', async () => {
    const e = withKv();
    for (const id of [1, 2, 3]) await handle(post('/add', { trackId: id }), e, upstream(), NOW);
    expect((await handle(post('/add', { trackId: 4 }, { 'CF-Connecting-IP': '198.51.100.7' }), e, upstream(), NOW)).status).toBe(200);
    expect(clientNet('2001:db8:aa:bb:1:2:3:4')).toBe(clientNet('2001:0db8:aa:bb::99'));
    expect(clientNet('2001:db8:aa:bb::1')).not.toBe(clientNet('2001:db8:aa:cc::1'));
    expect(await freeKey(e, '203.0.113.9')).toMatch(/^free:[0-9a-f]{32}$/);
  });

  it('a song refused for another reason (not found, daily limit) is not counted', async () => {
    const e = withKv();
    expect((await handle(post('/add', { trackId: 1 }), e, upstream({ total: 30 }), NOW)).status).toBe(429);
    expect(e.FREE_ADDS_KV.data.size).toBe(0);
  });

  it('without the KV binding (or FREE_ADDS=0) every add needs the passphrase, as before', async () => {
    const noKv = { ...env, ADD_PASSPHRASE: 'disco ball' };
    expect(freeAllowance(noKv)).toBe(0);
    expect((await read(await handle(post('/add', { trackId: 1 }), noKv, upstream(), NOW))).body).toEqual({ ok: false, error: 'passphrase' });
    const zero = { ...withKv(), FREE_ADDS: '0' };
    expect((await read(await handle(post('/add', { trackId: 1 }), zero, upstream(), NOW))).body.error).toBe('passphrase');
    const h = await read(await handle(new Request('https://relay.example/health', { headers: { Origin: ORIGIN } }), noKv, upstream(), NOW));
    expect(h.body).toMatchObject({ passphrase: true, freeAdds: 0, freeAddsStore: false });
  });

  it('a failing store falls back to needing the passphrase', async () => {
    const broken: KvLike = { get: async () => { throw new Error('kv down'); }, put: async () => {} };
    const r = await read(await handle(post('/add', { trackId: 1 }), { ...env, ADD_PASSPHRASE: 'p', FREE_ADDS_KV: broken }, upstream(), NOW));
    expect(r.body.error).toBe('passphrase');
  });

  it('without ADD_PASSPHRASE there is no limit and nothing is counted', async () => {
    const e = { ...env, FREE_ADDS_KV: memoryKv() };
    for (const id of [1, 2, 3, 4, 5]) expect((await handle(post('/add', { trackId: id }), e, upstream(), NOW)).status).toBe(200);
    expect(e.FREE_ADDS_KV.data.size).toBe(0);
    const h = await read(await handle(new Request('https://relay.example/health', { headers: { Origin: ORIGIN } }), e, upstream(), NOW));
    expect(h.body.freeAdds).toBeNull();
  });

  it('health reports the allowance, never a secret', async () => {
    const e = { ...withKv(), FREE_ADDS: '5', DELETE_PASSPHRASE: 'shred it' };
    const h = await read(await handle(new Request('https://relay.example/health', { headers: { Origin: ORIGIN } }), e, upstream(), NOW));
    expect(h.body).toMatchObject({ passphrase: true, freeAdds: 5, freeAddsStore: true, remove: true, removeDailyLimit: 10 });
    expect(JSON.stringify(h.body)).not.toMatch(/disco|shred/);
  });

  it('shared maps still need the passphrase when one is set', async () => {
    const r = await read(await handle(post('/map', { v: 1 }), withKv(), upstream(), NOW));
    expect(r.body.error).toBe('passphrase');
  });
});

describe('POST /remove', () => {
  const del = { ...env, DELETE_PASSPHRASE: 'shred it', ADD_PASSPHRASE: 'disco ball' };
  const remove = (body: unknown, pass?: string, extra: Record<string, string> = {}) => post('/remove', body, { ...(pass !== undefined ? { 'X-Delete-Passphrase': pass } : {}), ...extra });

  it('with the delete passphrase: starts the workflow with remove_video only', async () => {
    const f = upstream();
    const r = await read(await handle(remove({ videoId: '8O7yWgX6--4' }, 'shred it'), del, f, NOW));
    expect(r).toEqual({ status: 200, body: { ok: true, videoId: '8O7yWgX6--4' } });
    expect(f.dispatches()).toEqual([{ ref: 'main', inputs: { remove_video: '8O7yWgX6--4' } }]);
  });

  it('is never open: refused when DELETE_PASSPHRASE is not set', async () => {
    const f = upstream();
    const r = await read(await handle(remove({ videoId: '8O7yWgX6--4' }, 'anything'), env, f, NOW));
    expect(r).toEqual({ status: 503, body: { ok: false, error: 'not-configured', detail: 'delete-passphrase' } });
    expect(f.calls).toEqual([]);
  });

  it('a wrong, missing or add passphrase is refused', async () => {
    for (const pass of ['shred i', '', undefined, 'disco ball']) {
      const f = upstream();
      const r = await read(await handle(remove({ videoId: '8O7yWgX6--4' }, pass, pass === 'disco ball' ? { 'X-Add-Passphrase': 'disco ball' } : {}), del, f, NOW));
      expect(r).toEqual({ status: 401, body: { ok: false, error: 'passphrase', detail: 'delete' } });
      expect(f.calls).toEqual([]);
    }
  });

  it.each<unknown>([{ videoId: 'short' }, { videoId: '8O7yWgX6--4x' }, { videoId: '../../etc/pw' }, { videoId: 12345678901 }, { videoId: '8O7yWgX6--4', extra: 1 }, [], 'nope'])(
    'refuses a bad body %j without dispatching',
    async (body) => {
      const f = upstream();
      const r = await read(await handle(remove(body, 'shred it'), del, f, NOW));
      expect(r.status).toBe(400);
      expect(r.body.error).toBe('bad-request');
      expect(f.calls).toEqual([]);
    },
  );

  it('checks the origin and stops at its own daily limit (not counted as adds)', async () => {
    const other = new Request('https://relay.example.workers.dev/remove', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json', 'X-Delete-Passphrase': 'shred it' }, body: '{"videoId":"8O7yWgX6--4"}' });
    expect((await read(await handle(other, del, upstream(), NOW))).body.error).toBe('bad-origin');
    const f = upstream({ removes: 10 });
    expect((await read(await handle(remove({ videoId: '8O7yWgX6--4' }, 'shred it'), del, f, NOW))).body.error).toBe('daily-limit');
    expect(f.dispatches()).toEqual([]);
    // Remove runs don't use up the add limit.
    expect((await handle(post('/add', { trackId: 1 }, { 'X-Add-Passphrase': 'disco ball' }), { ...del, DAILY_LIMIT: '1' }, upstream({ removes: 10 }), NOW)).status).toBe(200);
  });

  it('CORS allows the delete header', async () => {
    const res = await handle(new Request('https://relay.example.workers.dev/remove', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), del, upstream(), NOW);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Delete-Passphrase');
  });
});
