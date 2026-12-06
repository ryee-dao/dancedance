/**
 * Optional "add a song" relay (cloudflare/add-song-worker): the app sends the
 * iTunes track ID plus the artist/title/length it found in its own iTunes
 * search. The Worker prefers Apple's lookup of the ID and uses the app's
 * details only when that lookup fails; it starts the GitHub workflow with its
 * own token, so no token is needed in the browser.
 */

import { parseRunSummaries, type RunSummary } from '../../cloudflare/add-song-worker/src/runs';

export const PASS_HEADER ='X-Add-Passphrase';
/** The Worker's request size limit (bytes). */
export const RELAY_MAX_BODY_BYTES = 2048;
export const RELAY_MAX_QUEUE = 9;
/** The first relay version that forwards a chosen video (`video` / `force`); older ones drop it and search. */
export const RELAY_VIDEO_VERSION = 3;
/**
 * The first relay version that forwards `unlisted` ("Only on this device"), counts free adds and
 * has POST /remove. An older one would drop `unlisted` and list the song for everyone, so the app
 * never sends an unlisted request to one.
 */
export const RELAY_UNLISTED_VERSION = 4;
export const DELETE_HEADER = 'X-Delete-Passphrase';
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const UNLISTED_RE = /^[A-Za-z0-9_-]{22}$/;
/** Control characters and line breaks, which the Worker rejects. */
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** A relay address: https (or http on localhost), no query or fragment; normalised without a trailing slash. */
export function parseRelayUrl(input: string | null | undefined): string | null {
  const s = (input ?? '').trim();
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

/** A song as the app found it in its iTunes search. */
export interface RelaySong {
  trackId: number;
  artist: string;
  title: string;
  durationSec?: number;
  /** A YouTube video the person chose for the song (relay version 3+). */
  videoId?: string;
  /** With videoId: add it even if it doesn't look like the song. */
  force?: boolean;
  /** "Only on this device" (relay version 4+): the request's token; the song is never listed. */
  unlisted?: string;
}

type Item = { trackId: number; song?: RelayDetails; video?: string; force?: true; unlisted?: string };

/** `video` / `force` / `unlisted` for the body (only a well-formed ID or token; force only with a video). */
function choiceOf(s: RelaySong): { video?: string; force?: true; unlisted?: string } {
  const unl = s.unlisted && UNLISTED_RE.test(s.unlisted) ? { unlisted: s.unlisted } : {};
  if (!s.videoId || !VIDEO_ID_RE.test(s.videoId)) return unl;
  return { video: s.videoId, ...(s.force ? { force: true as const } : {}), ...unl };
}

export interface RelayDetails {
  artist: string;
  title: string;
  durationSec?: number;
}

/**
 * The details the Worker accepts (trimmed, 1-200 characters, no control
 * characters; length a whole number 20-900 or left out). Null when the names
 * can't be sent; the Worker then relies on Apple alone.
 */
export function relayDetails(s: { artist: string; title: string; durationSec?: number }): RelayDetails | null {
  const clean = (v: unknown) => {
    if (typeof v !== 'string' || CTRL_RE.test(v)) return null;
    const t = v.trim();
    return t.length >= 1 && t.length <= 200 ? t : null;
  };
  const artist = clean(s.artist);
  const title = clean(s.title);
  if (!artist || !title) return null;
  const d = typeof s.durationSec === 'number' && Number.isFinite(s.durationSec) ? Math.round(s.durationSec) : NaN;
  return d >= 20 && d <= 900 ? { artist, title, durationSec: d } : { artist, title };
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * The POST /add body: the song (with its details and chosen video) and as many waiting songs
 * as fit in the Worker's size limit (with details, else by ID only). A waiting song with a chosen
 * video never goes by ID only (the job would search instead): it goes with its video, or waits.
 * Nor does an unlisted one (the job would list it): it goes with its token, or waits.
 */
export function relayBody(song: RelaySong, queue: RelaySong[]): string {
  const withSong = (s: RelaySong): Item => {
    const d = relayDetails(s);
    return { trackId: s.trackId, ...(d ? { song: d } : {}), ...choiceOf(s) };
  };
  const body: Item & { queue?: (number | Item)[] } = withSong(song);
  const items: (number | Item)[] = [];
  const fits = (next: typeof items) => bytes(JSON.stringify({ ...body, queue: next })) <= RELAY_MAX_BODY_BYTES;
  for (const q of queue) {
    if (items.length >= RELAY_MAX_QUEUE || q.trackId === song.trackId) continue;
    const full = withSong(q);
    const choice = choiceOf(q);
    if (q.unlisted && !choice.unlisted) continue; // a malformed token: never sent as a listed song
    if (fits([...items, full])) items.push(full);
    else if (choice.video || choice.unlisted) {
      const bare = { trackId: q.trackId, ...choice };
      if (fits([...items, bare])) items.push(bare);
    } else if (fits([...items, q.trackId])) items.push(q.trackId);
  }
  if (items.length) body.queue = items;
  return JSON.stringify(body);
}

export type RelayError =
  | 'bad-origin'
  | 'passphrase'
  | 'passphrase-needed'
  | 'not-found'
  | 'daily-limit'
  | 'lookup-failed'
  | 'not-configured'
  | 'bad-request'
  | 'github'
  | 'network'
  | 'server';

export type RelayResult =
  | {
      ok: true;
      /** Where the relay took the names from: Apple's lookup, or (when that failed) the details the app sent. */
      source: 'apple' | 'client';
      /** Why the relay fell back to the app's details, e.g. apple-403. */
      detail?: string;
      song: { trackId: number; artist: string; title: string; durationSec?: number; artworkUrl: string };
      /** The chosen video the relay forwarded (version 3+); absent when none was sent, or an older relay dropped it. */
      video?: string;
      /** The relay forwarded "only on this device" (version 4+). */
      unlisted?: true;
    }
  | { ok: false; error: RelayError; code: string; detail?: string; message: string };

/** The relay's short diagnostic (e.g. apple-403), or undefined when absent or odd-looking. */
function cleanDetail(v: unknown): string | undefined {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9/-]{0,79}$/i.test(v) ? v : undefined;
}

const withDetail = (message: string, detail?: string) => (detail ? `${message} (Relay detail: ${detail}.)` : message);

/** What someone who has used up the free adds is told. */
export function freeAddsUsedMessage(free: number | null): string {
  const used = free === null ? 'the free songs' : free === 1 ? 'your free song' : `your ${free} free songs`;
  return `You’ve used ${used}. To add more, ask the site’s owner for the passphrase and type it here. This browser remembers it.`;
}

/** Plain-English message for a relay error code (and its optional detail). */
export function explainRelayError(code: string, detail?: string): { error: RelayError; message: string } {
  switch (code) {
    case 'bad-origin':
      return { error: 'bad-origin', message: 'The relay doesn’t accept requests from this site. Add this address to ALLOWED_ORIGINS in the Worker’s settings.' };
    case 'passphrase':
      if (detail === 'delete') return { error: 'passphrase', message: 'That isn’t the delete passphrase. Check it and try again.' };
      return { error: 'passphrase', message: 'The relay needs its passphrase. Type it once and this browser remembers it.' };
    case 'passphrase-needed':
      return { error: 'passphrase-needed', message: freeAddsUsedMessage(detail && /^\d{1,3}$/.test(detail) ? Number(detail) : null) };
    case 'not-found':
      return { error: 'not-found', message: withDetail('Apple’s music catalogue no longer lists this song, so the relay can’t add it.', detail) };
    case 'daily-limit':
      return { error: 'daily-limit', message: 'The relay has added as many songs as it allows today. Try again tomorrow.' };
    case 'lookup-failed':
      return {
        error: 'lookup-failed',
        message: withDetail(
          'The relay couldn’t look this song up in Apple’s music catalogue. Try again in a minute. If it keeps happening, the relay may be out of date: run npx wrangler deploy in cloudflare/add-song-worker.',
          detail,
        ),
      };
    case 'not-configured':
      if (detail === 'delete-passphrase') return { error: 'not-configured', message: 'Deleting songs isn’t switched on for this site: the relay has no delete passphrase.' };
      return { error: 'not-configured', message: 'The relay isn’t set up yet: it needs GITHUB_REPO and the GITHUB_TOKEN secret.' };
    case 'bad-request':
      if (detail && /^(?:queue-)?(?:video|force)$/.test(detail)) {
        return { error: 'bad-request', message: withDetail('The relay didn’t accept the YouTube link. Paste the video’s link again.', detail) };
      }
      if (detail && /^(?:queue-)?unlisted$/.test(detail)) {
        return { error: 'bad-request', message: withDetail('The relay didn’t accept the “Only on this device” request. Try adding the song again.', detail) };
      }
      if (detail === 'video-id') return { error: 'bad-request', message: withDetail('The relay didn’t accept this song’s video ID.', detail) };
      if (detail && /^(?:queue-)?song/.test(detail)) {
        return { error: 'bad-request', message: withDetail('The relay didn’t accept this song’s name or length. Search for the song again and pick it from the results.', detail) };
      }
      return { error: 'bad-request', message: withDetail('The relay didn’t understand the request. Check that its address is right.', detail) };
  }
  const gh = /^github-(\d+)$/.exec(code);
  if (gh) {
    const s = Number(gh[1]);
    if (s === 401) return { error: 'github', message: 'GitHub rejected the relay’s token. Make a new token and save it with wrangler secret put GITHUB_TOKEN.' };
    if (s === 403) return { error: 'github', message: 'The relay’s GitHub token can’t start the beat-map job. It needs Actions: Read and write on this repository.' };
    if (s === 404) return { error: 'github', message: 'GitHub couldn’t find the Beat maps workflow. Check GITHUB_REPO in the relay and that beatmaps.yml is on main.' };
    if (s === 422) return { error: 'github', message: 'GitHub refused the request. The Beat maps workflow on GitHub may be older than this app: push the latest one.' };
    return { error: 'github', message: `GitHub answered the relay with an error (${s}). Try again in a minute.` };
  }
  if (code.startsWith('github-')) return { error: 'github', message: 'The relay couldn’t reach GitHub. Try again in a minute.' };
  return { error: 'server', message: withDetail('The relay had a problem. Try again in a minute.', detail) };
}

type FetchFn = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;

export async function relayAdd(
  relay: string,
  song: RelaySong,
  queue: RelaySong[],
  passphrase: string | null,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<RelayResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (passphrase) headers[PASS_HEADER] = passphrase;
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(`${relay}/add`, {
      method: 'POST',
      headers,
      body: relayBody(song, queue),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    // Also what a CORS rejection looks like from inside the page.
    return { ok: false, error: 'network', code: 'network', message: 'Couldn’t reach the relay. Check your connection and the relay address.' };
  }
  let body: { ok?: unknown; error?: unknown; song?: unknown; source?: unknown; detail?: unknown; video?: unknown; unlisted?: unknown } = {};
  try {
    body = JSON.parse(await res.text()) as typeof body;
  } catch {
    /* not JSON */
  }
  if (!body || typeof body !== 'object') body = {};
  const detail = cleanDetail(body.detail);
  if (res.ok && body.ok === true && body.song && typeof body.song === 'object') {
    const s = body.song as Record<string, unknown>;
    if (typeof s.artist === 'string' && typeof s.title === 'string') {
      const durationSec = typeof s.durationSec === 'number' && s.durationSec > 0 ? s.durationSec : song.durationSec;
      return {
        ok: true,
        // A relay from before the fallback existed sends no source: it always used Apple.
        source: body.source === 'client' ? 'client' : 'apple',
        ...(detail ? { detail } : {}),
        ...(typeof body.video === 'string' && VIDEO_ID_RE.test(body.video) ? { video: body.video } : {}),
        ...(body.unlisted === true ? { unlisted: true as const } : {}),
        song: {
          trackId: song.trackId,
          artist: s.artist,
          title: s.title,
          ...(durationSec !== undefined ? { durationSec } : {}),
          artworkUrl: typeof s.artworkUrl === 'string' ? s.artworkUrl : '',
        },
      };
    }
  }
  const code = typeof body.error === 'string' ? body.error.slice(0, 40) : `http-${res.status}`;
  return { ok: false, code, ...(detail ? { detail } : {}), ...explainRelayError(code, detail) };
}

/** What GET /health says. */
export interface RelayHealth {
  ok: boolean;
  repo: string | null;
  passphrase: boolean;
  version: number;
  /**
   * Songs a person may add without the passphrase (version 4+); null when there is no limit (no
   * passphrase) or the relay is older (then a set passphrase is needed for every add).
   */
  freeAdds: number | null;
  /** Deleting songs for everyone is switched on (version 4+, DELETE_PASSPHRASE set). */
  remove: boolean;
}

/**
 * GET /health: whether the relay is set up, needs a passphrase, and which
 * version it is (relays from before the field report none: version 1). Null when unreachable.
 */
export async function relayHealth(relay: string, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<RelayHealth | null> {
  try {
    const res = await fetchFn(`${relay}/health`, { method: 'GET', credentials: 'omit', cache: 'no-store' });
    if (!res.ok) return null;
    const b = JSON.parse(await res.text()) as Record<string, unknown>;
    const v = b.version;
    return {
      ok: b.ok === true,
      repo: typeof b.repo === 'string' ? b.repo : null,
      passphrase: b.passphrase === true,
      version: typeof v === 'number' && Number.isInteger(v) && v >= 1 && v < 1000 ? v : 1,
      freeAdds: typeof b.freeAdds === 'number' && Number.isInteger(b.freeAdds) && b.freeAdds >= 0 && b.freeAdds <= 100 ? b.freeAdds : b.passphrase === true ? 0 : null,
      remove: b.remove === true,
    };
  } catch {
    return null;
  }
}

/**
 * GET /runs (relay version 2+): the latest Beat maps / Deploy site runs, already
 * reduced (cloudflare/add-song-worker/src/runs.ts). 'unsupported' when the relay
 * is older and has no such endpoint; null when it couldn't answer.
 */
export async function relayRuns(
  relay: string,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<RunSummary[] | 'unsupported' | null> {
  try {
    const res = await fetchFn(`${relay}/runs`, { method: 'GET', credentials: 'omit', cache: 'no-store' });
    if (res.status === 404 || res.status === 405) return 'unsupported';
    if (!res.ok) return null;
    const b = JSON.parse(await res.text()) as { ok?: unknown; runs?: unknown };
    if (b?.ok !== true) return null;
    return parseRunSummaries(b.runs);
  } catch {
    return null;
  }
}

/**
 * The map JSON without its newest optional field (song traits, else per-bar
 * readings), or null when it has neither.
 */
function withoutNewest(mapJson: string): string | null {
  try {
    const m = JSON.parse(mapJson) as Record<string, unknown>;
    if (!m || typeof m !== 'object') return null;
    const key = 'traits' in m ? 'traits' : 'bars' in m ? 'bars' : null;
    if (!key) return null;
    delete m[key];
    return JSON.stringify(m);
  } catch {
    return null;
  }
}

/**
 * POST /map: hand a beat map heard or analysed in this browser to the relay
 * (the body is the compact map JSON). `retry` says whether trying again later
 * could help (network, rate limits, GitHub hiccups) or not (the relay or the
 * job will never take this map).
 */
export async function relayShareMap(
  relay: string,
  mapJson: string,
  passphrase: string | null,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<{ ok: true } | { ok: false; code: string; retry: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (passphrase) headers[PASS_HEADER] = passphrase;
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(`${relay}/map`, { method: 'POST', headers, body: mapJson, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  } catch {
    return { ok: false, code: 'network', retry: true };
  }
  let body: { ok?: unknown; error?: unknown; detail?: unknown } = {};
  try {
    body = JSON.parse(await res.text()) as typeof body;
  } catch {
    /* not JSON */
  }
  if (res.ok && body && body.ok === true) return { ok: true };
  const code = body && typeof body.error === 'string' ? body.error.slice(0, 40) : `http-${res.status}`;
  // A relay deployed before maps carried song traits (or per-bar readings)
  // refuses the field: share the map without it, newest first (the app falls
  // back to section energy, and fills traits in where it has the audio).
  if (code === 'bad-map' && body.detail === 'extra-field') {
    const plain = withoutNewest(mapJson);
    if (plain) return relayShareMap(relay, plain, passphrase, fetchFn);
  }
  // bad-map / bad-request / bad-origin / not-configured / 404 (an older relay without /map): this map won't get in.
  const retry = !(code === 'bad-map' || code === 'bad-request' || code === 'bad-origin' || code === 'not-configured' || res.status === 404 || res.status === 413);
  return { ok: false, code, retry };
}

/**
 * POST /remove (relay version 4+): delete an added song for everyone, behind the relay's delete
 * passphrase. `old-relay`: the relay has no such endpoint yet.
 */
export async function relayRemove(
  relay: string,
  videoId: string,
  passphrase: string,
  fetchFn: FetchFn = (u, i) => fetch(u, i),
): Promise<{ ok: true } | { ok: false; error: RelayError | 'old-relay'; message: string }> {
  if (!VIDEO_ID_RE.test(videoId)) return { ok: false, error: 'bad-request', message: 'This song can’t be deleted: its video ID looks wrong.' };
  let res: Awaited<ReturnType<FetchFn>>;
  try {
    res = await fetchFn(`${relay}/remove`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DELETE_HEADER]: passphrase },
      body: JSON.stringify({ videoId }),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    return { ok: false, error: 'network', message: 'Couldn’t reach the relay. Check your connection and try again.' };
  }
  let body: { ok?: unknown; error?: unknown; detail?: unknown } = {};
  try {
    body = JSON.parse(await res.text()) as typeof body;
  } catch {
    /* not JSON */
  }
  if (!body || typeof body !== 'object') body = {};
  if (res.ok && body.ok === true) return { ok: true };
  const code = typeof body.error === 'string' ? body.error.slice(0, 40) : `http-${res.status}`;
  // An older relay answers 404 bad-request for a path it doesn't know.
  if (res.status === 404) return { ok: false, error: 'old-relay', message: OLD_RELAY_DELETE_MESSAGE };
  const detail = cleanDetail(body.detail);
  const e = explainRelayError(code, detail);
  if (e.error === 'daily-limit') return { ok: false, error: e.error, message: 'The relay has deleted as many songs as it allows today. Try again tomorrow.' };
  return { ok: false, ...e };
}

export const OLD_RELAY_DELETE_MESSAGE = 'Your relay is an older version that can’t delete songs. Redeploy it: npx wrangler deploy in cloudflare/add-song-worker.';
