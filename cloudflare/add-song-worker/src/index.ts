/**
 * DanceDance "add a song" relay: a Cloudflare Worker that starts the
 * repository's Beat maps workflow, so the web app doesn't need a GitHub token
 * in every browser.
 *
 *   POST /add      { "trackId": 1440936016,
 *                    "song"?:  { "artist": "...", "title": "...", "durationSec"?: 219 },
 *                    "video"?: "8O7yWgX6--4", "force"?: true,
 *                    "unlisted"?: "<22-character token>",
 *                    "queue"?: [123, { "trackId": 456, "song"?: { ... }, "video"?: "...", "force"?: true, "unlisted"?: "..." }] }
 *                  headers: Content-Type: application/json
 *                           X-Add-Passphrase: <passphrase>   (see "Free adds" below)
 *     200 { ok: true, source: 'apple' | 'client', song: { trackId, artist, title, durationSec?, artworkUrl }, video?, unlisted?: true, detail? }
 *                  `unlisted` (version 4+): "Only on this device": the job makes the beat map but
 *                  never lists the song; it answers in songs-status.json under "~<token>" (no names).
 *                  Strict: [A-Za-z0-9_-]{22} (else bad-request, detail unlisted / queue-unlisted);
 *                  forwarded as the workflow input add_unlisted (queue items: `unlisted` in add_queue).
 *                  The answer echoes `unlisted: true` when it was forwarded.
 *                  `video` (version 3+): a YouTube video the person chose (pasted link) for the
 *                  song, instead of a search; `force`: add it even if it doesn't look like the
 *                  song. Strict: video an 11-character ID, force a boolean and only with a video
 *                  (else bad-request, detail video / force / queue-video / queue-force). The answer
 *                  echoes `video` when it was forwarded, so the app can tell a relay that ignored it.
 *     4xx/5xx { ok: false, error: <code>, detail? }   codes: bad-origin, bad-request, passphrase,
 *         passphrase-needed (detail = the free allowance, e.g. "3"), not-found, daily-limit,
 *         lookup-failed, not-configured, github-<status>
 *
 *                  Free adds (version 4+): when ADD_PASSPHRASE is set, a request without the
 *                  passphrase header may still add FREE_ADDS different songs (default 3) per
 *                  client, counted in the FREE_ADDS_KV namespace under an HMAC of the client's
 *                  address (keyed with ADD_PASSPHRASE; never the address itself; IPv6 by /64).
 *                  A song already counted for the client (same track ID: a retry, "Send again",
 *                  "Use it anyway", a pasted link) is free again; queue items not counted for the
 *                  client are dropped. Beyond the allowance: 401 passphrase-needed. A wrong
 *                  passphrase is always refused (401 passphrase). A right one is never counted.
 *                  FREE_ADDS=0, or no FREE_ADDS_KV binding: the passphrase is needed for every
 *                  add, as before version 4. Without ADD_PASSPHRASE there is no limit at all.
 *   POST /remove   { "videoId": "8O7yWgX6--4" }   (version 4+) delete an added song for everyone
 *                  headers: Content-Type: application/json, X-Delete-Passphrase: <DELETE_PASSPHRASE>
 *                  Same origin check as /add. Refused unless the DELETE_PASSPHRASE secret is set
 *                  (503 not-configured, detail delete-passphrase); a wrong one is 401 passphrase
 *                  (detail delete). Starts the workflow with the input remove_video (run name
 *                  "Remove song"); soft limit REMOVE_DAILY_LIMIT a day.
 *     200 { ok: true, videoId }
 *     4xx/5xx { ok: false, error, detail? }  codes: bad-origin, bad-request (detail video-id / json /
 *                  content-type / too-large), not-configured, passphrase, daily-limit, github-<status>
 *   POST /map      a beat map a player's browser made (source 'tab': heard via
 *                  tab audio; 'device': analysed from a local download), as the
 *                  JSON body itself (max MAP_MAX_BYTES). Same origin check and
 *                  passphrase as /add. Validated strictly (validateSharedMap),
 *                  then forwarded as the workflow input map_json; the job
 *                  checks it again and decides whether the song needs it.
 *     200 { ok: true, videoId }
 *     4xx/5xx { ok: false, error, detail? }  codes as /add, plus bad-map (detail = the rule broken)
 *                  and daily-limit (MAP_DAILY_LIMIT contributed maps per 24 h)
 *   GET /health           { ok, repo, passphrase: <set?>, freeAdds: <adds without it, null = no limit>,
 *                           freeAddsStore: <KV bound?>, remove: <DELETE_PASSPHRASE set?>, dailyLimit,
 *                           mapDailyLimit, removeDailyLimit, version }   (never a secret)
 *   GET /health?probe=1   the same plus { apple: 'ok' | 'apple-<status>' | 'apple-timeout' | ... }
 *   GET /runs             read-only: the latest Beat maps and Deploy site runs on main, for the app's
 *                         "song adding" health check and progress (GitHub allows a browser without a
 *                         token only 60 API calls an hour). Each run is reduced to
 *                         { id, workflow, kind, status, conclusion, createdAt, startedAt, updatedAt, jobs? }
 *                         and each job to { name, part, status, conclusion, startedAt, completedAt,
 *                         phase?: 'setup' | 'work', phaseStartedAt?, failedAt?: 'tests' | 'build' |
 *                         'download' | 'other', signInRejected?: true } (flags worked out in runs.ts).
 *                         Never run titles, step names, logs, inputs or anything else. Cached for
 *                         RUNS_CACHE_MS. 200 { ok: true, runs: [...] }; 502 { ok: false, error: github-<status> }
 *
 * Artist, title and length come from Apple's lookup of the track ID when
 * Apple answers (source 'apple'). Only when the lookup itself fails (network
 * error, timeout, non-200, unreadable answer, after one retry) does the relay
 * fall back to the details the app took from its own iTunes search (source
 * 'client', `detail` says why). If Apple answers that the ID is not a song,
 * the answer is `not-found` whatever the app sent. Client details are
 * validated strictly: trimmed strings of 1-200 characters without control
 * characters or line breaks; durationSec an integer 20-900, or left out (the
 * cloud job then looks the length up itself). `queue` = other songs the app is
 * still waiting for (max 9), re-sent so a run GitHub dropped is retried.
 *
 * `detail` is a short diagnostic (e.g. apple-403, apple-timeout,
 * apple-bad-json, song-title); it never contains secrets or upstream bodies.
 *
 * Settings (wrangler.toml [vars] / `wrangler secret put`):
 *   GITHUB_REPO      var     "owner/repo"
 *   ALLOWED_ORIGINS  var     comma-separated, e.g. "https://jo.github.io,http://localhost:5173"
 *   DAILY_LIMIT      var     optional, default 30 (soft: counts workflow_dispatch runs in the last 24 h,
 *                            other than contributed-map runs)
 *   MAP_DAILY_LIMIT  var     optional, default 60 (soft: counts "Contributed beat map" runs in the last 24 h)
 *   REMOVE_DAILY_LIMIT var   optional, default 10 (soft: counts "Remove song" runs in the last 24 h)
 *   FREE_ADDS        var     optional, default 3: adds per client without ADD_PASSPHRASE (0 = always needed)
 *   FREE_ADDS_KV     KV      binding that keeps the per-client counts (wrangler.toml [[kv_namespaces]])
 *   GITHUB_TOKEN     secret  fine-grained token, this repository only, Actions: Read and write
 *   ADD_PASSPHRASE   secret  optional shared passphrase (needed beyond the free adds, and for /map)
 *   DELETE_PASSPHRASE secret optional; without it POST /remove is refused
 *
 * The token is only sent to api.github.com and never appears in a response;
 * upstream error bodies are never passed through.
 */

import { MAP_RUN_TITLE, REMOVE_RUN_TITLE, runsNeedingJobs, summarizeJobs, summarizeRuns, type RunJob, type RunSummary } from './runs';

export { MAP_RUN_TITLE, REMOVE_RUN_TITLE };

/** The part of a Workers KV namespace the relay uses. */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  ALLOWED_ORIGINS?: string;
  ADD_PASSPHRASE?: string;
  DELETE_PASSPHRASE?: string;
  DAILY_LIMIT?: string;
  MAP_DAILY_LIMIT?: string;
  REMOVE_DAILY_LIMIT?: string;
  FREE_ADDS?: string;
  FREE_ADDS_KV?: KvLike;
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface HandleOptions {
  /** Per-attempt time limit for Apple's lookup (default APPLE_TIMEOUT_MS). */
  appleTimeoutMs?: number;
}

/**
 * What GET /health reports as `version`. Bump it whenever the relay gains something the app
 * relies on; the app (RELAY_VERSION in src/platform/pipelineHealth.ts, kept equal by a test)
 * says "redeploy the relay" while the live one reports less. Relays from before this field = 1.
 */
export const RELAY_VERSION = 4;
/** The first version that forwards `unlisted`, counts free adds and has POST /remove. */
export const RELAY_UNLISTED_VERSION = 4;
export const WORKFLOW_FILE = 'beatmaps.yml';
export const WORKFLOW_REF = 'main';
export const DEFAULT_DAILY_LIMIT = 30;
export const DEFAULT_MAP_DAILY_LIMIT = 60;
export const DEFAULT_REMOVE_DAILY_LIMIT = 10;
export const DEFAULT_FREE_ADDS = 3;
/** How long a client's free-add count is kept (s): about a year. */
export const FREE_ADDS_TTL_S = 400 * 24 * 3600;
export const MAX_BODY_BYTES = 2048;
export const MAX_QUEUE = 9;
export const APPLE_TIMEOUT_MS = 4000;
/** A well-known song used by GET /health?probe=1. */
export const PROBE_TRACK_ID = 1573849255;
const GITHUB_API = 'https://api.github.com';
const APPLE_LOOKUP = 'https://itunes.apple.com/lookup';
const APPLE_HEADERS: Record<string, string> = {
  Accept: 'application/json',
  'User-Agent': 'Mozilla/5.0 (compatible; DanceDanceRelay/1.0)',
};
const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const PASS_HEADER = 'X-Add-Passphrase';
const DELETE_HEADER = 'X-Delete-Passphrase';
const UNLISTED_RE = /^[A-Za-z0-9_-]{22}$/;
/** C0/C1 control characters (incl. tab, CR, LF) and Unicode line/paragraph separators. */
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

export interface Song {
  trackId: number;
  artist: string;
  title: string;
  /** Absent only for client details without a length (the cloud job looks it up). */
  durationSec?: number;
  artworkUrl: string;
}

/** Artist/title/length the app took from its own iTunes search. */
export interface ClientDetails {
  artist: string;
  title: string;
  durationSec?: number;
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': `Content-Type, ${PASS_HEADER}, ${DELETE_HEADER}`,
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(status: number, body: unknown, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

const fail = (status: number, error: string, cors: Record<string, string>, detail?: string) =>
  json(status, detail ? { ok: false, error, detail } : { ok: false, error }, cors);

/** Constant-time string comparison (length is not secret). */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function toTrackId(v: unknown): number | null {
  const n = typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
}

function cleanText(v: unknown): string | null {
  if (typeof v !== 'string' || CTRL_RE.test(v)) return null; // also a trailing line break
  const s = v.trim();
  return s.length >= 1 && s.length <= 200 ? s : null;
}

/**
 * Strictly validated client details. `undefined` = none sent; otherwise either
 * the cleaned details or the name of the bad field (for `detail`).
 */
export function parseClientDetails(v: unknown): { ok: true; details?: ClientDetails } | { ok: false; field: string } {
  if (v === undefined || v === null) return { ok: true };
  if (typeof v !== 'object' || Array.isArray(v)) return { ok: false, field: 'song' };
  const r = v as Record<string, unknown>;
  const artist = cleanText(r.artist);
  if (!artist) return { ok: false, field: 'song-artist' };
  const title = cleanText(r.title);
  if (!title) return { ok: false, field: 'song-title' };
  const d = r.durationSec;
  if (d === undefined || d === null) return { ok: true, details: { artist, title } };
  if (typeof d !== 'number' || !Number.isInteger(d) || d < 20 || d > 900) return { ok: false, field: 'song-duration' };
  return { ok: true, details: { artist, title, durationSec: d } };
}

/** A video the person chose for a song (version 3+), and "only on this device" (version 4+). */
export interface Choice {
  video?: string;
  force?: boolean;
  /** The request's token: the song is never listed (see the header). */
  unlisted?: string;
}

/** Strictly validated `video` / `force` / `unlisted`; the name of the bad field otherwise. */
export function parseChoice(video: unknown, force: unknown, unlisted?: unknown): { ok: true; choice: Choice } | { ok: false; field: string } {
  if (video !== undefined && (typeof video !== 'string' || !VIDEO_ID_RE.test(video))) return { ok: false, field: 'video' };
  if (force !== undefined && typeof force !== 'boolean') return { ok: false, field: 'force' };
  if (force === true && video === undefined) return { ok: false, field: 'force' };
  if (unlisted !== undefined && (typeof unlisted !== 'string' || !UNLISTED_RE.test(unlisted))) return { ok: false, field: 'unlisted' };
  return {
    ok: true,
    choice: { ...(video === undefined ? {} : { video, ...(force ? { force: true } : {}) }), ...(unlisted !== undefined ? { unlisted } : {}) },
  };
}

type AppleGet = { ok: true; data: unknown } | { ok: false; detail: string };

/** One GET to Apple with a hard time limit (covers the body too). Never throws. */
async function appleGet(url: string, fetchFn: FetchFn, timeoutMs: number): Promise<AppleGet> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<AppleGet>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, detail: 'apple-timeout' });
      ctl.abort();
    }, timeoutMs);
  });
  const attempt = (async (): Promise<AppleGet> => {
    let res: Response;
    try {
      res = await fetchFn(url, { headers: APPLE_HEADERS, signal: ctl.signal });
    } catch {
      return { ok: false, detail: 'apple-network' };
    }
    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {
        /* ignore */
      }
      return { ok: false, detail: `apple-${res.status}` };
    }
    let text: string;
    try {
      text = await res.text();
    } catch {
      return { ok: false, detail: 'apple-network' };
    }
    try {
      return { ok: true, data: JSON.parse(text) };
    } catch {
      return { ok: false, detail: 'apple-bad-json' };
    }
  })();
  try {
    return await Promise.race([attempt, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export type LookupResult =
  | { ok: true; songs: Map<number, Song>; /** why an ID is not a usable song */ reasons: Map<number, string> }
  | { ok: false; detail: string };

/** Apple's answer for these IDs (songs only, 20 s .. 15 min); null when it isn't a lookup answer. */
export function parseLookup(data: unknown, ids: number[]): { songs: Map<number, Song>; reasons: Map<number, string> } | null {
  const results = (data as { results?: unknown } | null)?.results;
  if (!data || typeof data !== 'object' || !Array.isArray(results)) return null;
  const songs = new Map<number, Song>();
  const reasons = new Map<number, string>();
  for (const raw of results) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (typeof r.trackId !== 'number' || !ids.includes(r.trackId) || songs.has(r.trackId)) continue;
    if (r.wrapperType !== 'track' || r.kind !== 'song' || typeof r.artistName !== 'string' || typeof r.trackName !== 'string') {
      reasons.set(r.trackId, 'apple-not-song');
      continue;
    }
    const durationSec = Math.round((typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : 0) / 1000);
    const artist = r.artistName.trim().slice(0, 200);
    const title = r.trackName.trim().slice(0, 200);
    if (durationSec < 20 || durationSec > 900) {
      reasons.set(r.trackId, 'apple-length');
      continue;
    }
    if (!artist || !title) {
      reasons.set(r.trackId, 'apple-not-song');
      continue;
    }
    const art = typeof r.artworkUrl100 === 'string' && r.artworkUrl100.startsWith('https://') ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/300x300bb.') : '';
    songs.set(r.trackId, { trackId: r.trackId, artist, title, durationSec, artworkUrl: art });
    reasons.delete(r.trackId);
  }
  for (const id of ids) if (!songs.has(id) && !reasons.has(id)) reasons.set(id, 'apple-not-listed');
  return { songs, reasons };
}

/**
 * Look the IDs up on Apple: `lookup?id=…&entity=song`, then on failure one
 * retry as `lookup?id=…&country=us`. Fails only when neither gave an answer.
 */
export async function lookupTracks(ids: number[], fetchFn: FetchFn, timeoutMs = APPLE_TIMEOUT_MS): Promise<LookupResult> {
  const list = ids.join(',');
  const urls = [`${APPLE_LOOKUP}?id=${list}&entity=song`, `${APPLE_LOOKUP}?id=${list}&country=us`];
  const details: string[] = [];
  for (const url of urls) {
    const got = await appleGet(url, fetchFn, timeoutMs);
    if (!got.ok) {
      details.push(got.detail);
      continue;
    }
    const parsed = parseLookup(got.data, ids);
    if (parsed) return { ok: true, ...parsed };
    details.push('apple-bad-shape');
  }
  return { ok: false, detail: [...new Set(details)].join('/') };
}

/** GET /health?probe=1: one lookup of a fixed, well-known song. */
async function probeApple(fetchFn: FetchFn, timeoutMs: number): Promise<string> {
  const got = await appleGet(`${APPLE_LOOKUP}?id=${PROBE_TRACK_ID}&entity=song`, fetchFn, timeoutMs);
  if (!got.ok) return got.detail;
  const parsed = parseLookup(got.data, [PROBE_TRACK_ID]);
  if (!parsed) return 'apple-bad-shape';
  return parsed.songs.has(PROBE_TRACK_ID) ? 'ok' : (parsed.reasons.get(PROBE_TRACK_ID) ?? 'apple-not-listed');
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'dancedance-add-song-relay',
  };
}

// ---------------------------------------------------------------------------
// POST /map: strict validation of a contributed beat map. A compact copy of
// validateBeatMap (src/core/analysis/beatmap.ts) plus the sharing rules
// (src/core/analysis/shared.ts); a test checks both agree.

export const MAP_MAX_BYTES = 40_000;
const MAP_KEYS = new Set(['v', 'analyzerVersion', 'videoId', 'duration', 'bpm', 'beats', 'downbeats', 'sections', 'source', 'partial', 'bars', 'traits']);
const SECTION_KEYS = new Set(['start', 'end', 'type', 'energy']);
/** Optional per-bar readings (analyser 1.2.0+): one digit per downbeat, plus drop bar indices. */
const BAR_KEYS = new Set(['energy', 'bass', 'change', 'drops']);
const BAR_DIGIT_KEYS = ['energy', 'bass', 'change'] as const;
/**
 * Optional song traits (analyser 1.3.0+): every TRAIT_KEYS key a number in 0..1, and the
 * OPTIONAL_TRAIT_KEYS (analyser 1.4.0+) too where present. Copies of src/core/analysis/traits.ts
 * TRAIT_KEYS / OPTIONAL_TRAIT_KEYS (map.test.ts checks they are equal, so a new trait there fails
 * the relay's tests until it is listed here).
 */
export const TRAIT_KEYS = ['calm', 'drive', 'fourFloor', 'halfFeel', 'bass', 'hats', 'swing', 'syncop', 'heavy', 'minor'] as const;
export const OPTIONAL_TRAIT_KEYS = ['intensity', 'halfTempo', 'doubleTempo'] as const;
const TRAIT_KEY_SET = new Set<string>([...TRAIT_KEYS, ...OPTIONAL_TRAIT_KEYS]);
const MAX_DROPS = 64;
const SECTION_TYPES = ['intro', 'verse', 'chorus', 'drop', 'outro'];
const MAP_SOURCES = ['tab', 'device'];
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,32}$/;

export interface SharedSection {
  start: number;
  end: number;
  type: string;
  energy: number;
}

export interface SharedMap {
  v: 1;
  analyzerVersion: string;
  videoId: string;
  duration: number;
  bpm: number;
  beats: number[];
  downbeats: number[];
  sections: SharedSection[];
  source: 'tab' | 'device';
  bars?: SharedBars;
  traits?: SharedTraits;
}

export type SharedTraits = Record<(typeof TRAIT_KEYS)[number], number> & Partial<Record<(typeof OPTIONAL_TRAIT_KEYS)[number], number>>;

export interface SharedBars {
  energy: string;
  bass: string;
  change: string;
  drops: number[];
}

const ms = (t: number) => Math.round(t * 1000) / 1000;
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The map normalised like validateBeatMap (times to ms), or the name of the first rule it breaks. */
export function validateSharedMap(x: unknown): { ok: true; map: SharedMap } | { ok: false; rule: string } {
  const no = (rule: string) => ({ ok: false as const, rule });
  if (!obj(x)) return no('shape');
  for (const k of Object.keys(x)) if (!MAP_KEYS.has(k)) return no('extra-field');
  if (Array.isArray(x.sections)) {
    for (const s of x.sections) {
      if (!obj(s)) return no('sections');
      for (const k of Object.keys(s)) if (!SECTION_KEYS.has(k)) return no('extra-field');
    }
  }
  if (obj(x.bars)) for (const k of Object.keys(x.bars)) if (!BAR_KEYS.has(k)) return no('extra-field');
  if (obj(x.traits)) for (const k of Object.keys(x.traits)) if (!TRAIT_KEY_SET.has(k)) return no('extra-field');
  if (x.v !== 1) return no('version');
  if (typeof x.analyzerVersion !== 'string' || !VERSION_RE.test(x.analyzerVersion)) return no('analyzer-version');
  if (typeof x.videoId !== 'string' || !VIDEO_ID_RE.test(x.videoId)) return no('video-id');
  if (typeof x.source !== 'string' || !MAP_SOURCES.includes(x.source)) return no('source');
  if (x.partial !== undefined && typeof x.partial !== 'boolean') return no('invalid');
  if (x.partial === true) return no('partial');
  if (!fin(x.duration)) return no('invalid');
  if (!fin(x.bpm)) return no('invalid');
  const duration = ms(x.duration);
  const bpm = Math.round(x.bpm * 100) / 100;
  if (!(duration >= 30 && duration <= 900)) return no('duration');
  if (!(bpm >= 60 && bpm <= 220)) return no('bpm');
  if (!Array.isArray(x.beats) || !Array.isArray(x.downbeats) || !Array.isArray(x.sections)) return no('invalid');
  const raw = x.beats as unknown[];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    if (!fin(t) || t < -0.0015 || t > x.duration + 0.0015 || (i > 0 && t <= (raw[i - 1] as number))) return no('invalid');
  }
  const beats = (raw as number[]).map(ms);
  if (beats.length < 16) return no('beat-count');
  for (let i = 0; i < beats.length; i++) if (beats[i] < 0 || beats[i] > duration + 0.002 || (i > 0 && !(beats[i] > beats[i - 1]))) return no('beats');
  const span = beats[beats.length - 1] - beats[0];
  if (span < 0.6 * duration) return no('beat-span');
  const expected = (bpm * span) / 60;
  if (Math.abs(beats.length - 1 - expected) > 0.1 * expected) return no('beat-count');
  const iv = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b);
  const med = iv.length % 2 ? iv[(iv.length - 1) / 2] : (iv[iv.length / 2 - 1] + iv[iv.length / 2]) / 2;
  if (Math.abs(med - 60 / bpm) > 0.05 * (60 / bpm)) return no('beat-interval');
  const downbeats: number[] = [];
  for (const d of x.downbeats as unknown[]) {
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d >= beats.length || (downbeats.length && d <= downbeats[downbeats.length - 1])) return no('invalid');
    downbeats.push(d);
  }
  let bars: SharedBars | undefined;
  if (x.bars !== undefined) {
    if (!obj(x.bars)) return no('invalid');
    const b = x.bars;
    for (const k of BAR_DIGIT_KEYS) {
      const v = b[k];
      if (typeof v !== 'string' || !/^[0-9]*$/.test(v) || v.length !== downbeats.length) return no('invalid');
    }
    if (!Array.isArray(b.drops) || b.drops.length > MAX_DROPS) return no('invalid');
    const drops: number[] = [];
    for (const d of b.drops as unknown[]) {
      if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d >= downbeats.length || (drops.length && d <= drops[drops.length - 1])) return no('invalid');
      drops.push(d);
    }
    bars = { energy: b.energy as string, bass: b.bass as string, change: b.change as string, drops };
  }
  let traits: SharedMap['traits'];
  if (x.traits !== undefined) {
    if (!obj(x.traits)) return no('invalid');
    const t = {} as SharedTraits;
    for (const k of [...TRAIT_KEYS, ...OPTIONAL_TRAIT_KEYS]) {
      const v = x.traits[k];
      if (v === undefined && (OPTIONAL_TRAIT_KEYS as readonly string[]).includes(k)) continue;
      if (!fin(v) || v < 0 || v > 1) return no('invalid');
      t[k] = Math.round(v * 100) / 100;
    }
    traits = t;
  }
  const sections: SharedSection[] = [];
  const rs = x.sections as Record<string, unknown>[];
  if (!rs.length || rs.length > 64) return no(rs.length ? 'sections' : 'invalid');
  for (const r of rs) {
    if (!fin(r.start) || !fin(r.end) || !fin(r.energy) || typeof r.type !== 'string') return no('invalid');
    if (!(r.end > r.start) || r.start < -0.0015 || r.end > x.duration + 0.0015) return no('invalid');
    if (sections.length && r.start < sections[sections.length - 1].end - 0.0015) return no('invalid');
    if (!SECTION_TYPES.includes(r.type) || r.energy < 0 || r.energy > 1) return no('invalid');
    sections.push({ start: ms(r.start), end: ms(r.end), type: r.type, energy: Math.round(r.energy * 1000) / 1000 });
  }
  for (let i = 0; i < sections.length; i++) {
    const prevEnd = i === 0 ? 0 : sections[i - 1].end;
    if (Math.abs(sections[i].start - prevEnd) > 0.002) return no('sections');
  }
  if (Math.abs(sections[sections.length - 1].end - duration) > 0.002) return no('sections');
  const map: SharedMap = { v: 1, analyzerVersion: x.analyzerVersion, videoId: x.videoId, duration, bpm, beats, downbeats, sections, source: x.source as 'tab' | 'device' };
  if (bars) map.bars = bars;
  if (traits) map.traits = traits;
  return { ok: true, map };
}

/** The workflow_dispatch body for a contributed map (compact JSON in the map_json input). */
export function mapDispatchBody(map: SharedMap): string {
  return JSON.stringify({ ref: WORKFLOW_REF, inputs: { map_json: JSON.stringify(map) } });
}

/**
 * workflow_dispatch runs of the Beat maps workflow in the last 24 h:
 * contributed-map runs (by run name) and all others. Soft: runs beyond the
 * first page of 100 count as add runs.
 */
async function countRuns(base: string, headers: Record<string, string>, fetchFn: FetchFn, now: Date): Promise<{ ok: true; adds: number; maps: number; removes: number } | { ok: false; error: string }> {
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  try {
    const res = await fetchFn(`${base}/runs?event=workflow_dispatch&per_page=100&created=${encodeURIComponent(`>=${since}`)}`, { headers });
    if (!res.ok) return { ok: false, error: `github-${res.status}` };
    const body = (await res.json()) as { total_count?: unknown; workflow_runs?: unknown };
    const total = Number(body.total_count);
    if (!Number.isFinite(total)) return { ok: false, error: 'github-count' };
    const runs = Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
    const titled = (t: string) => runs.filter((r) => typeof (r as { display_title?: unknown })?.display_title === 'string' && (r as { display_title: string }).display_title.startsWith(t)).length;
    const maps = titled(MAP_RUN_TITLE);
    const removes = titled(REMOVE_RUN_TITLE);
    return { ok: true, maps, removes, adds: Math.max(0, total - maps - removes) };
  } catch {
    return { ok: false, error: 'github-unreachable' };
  }
}

async function handleMap(req: Request, env: Env, fetchFn: FetchFn, now: Date, cors: Record<string, string>, repo: string): Promise<Response> {
  if (Number(req.headers.get('Content-Length') ?? '0') > MAP_MAX_BYTES) return fail(413, 'bad-request', cors, 'too-large');
  let text: string;
  try {
    text = await req.text();
  } catch {
    return fail(400, 'bad-request', cors, 'body');
  }
  if (new TextEncoder().encode(text).length > MAP_MAX_BYTES) return fail(413, 'bad-request', cors, 'too-large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, 'bad-request', cors, 'json');
  }
  const checked = validateSharedMap(body);
  if (!checked.ok) return fail(400, 'bad-map', cors, checked.rule);
  const base = `${GITHUB_API}/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`;
  const headers = githubHeaders(env.GITHUB_TOKEN!);
  const limit = Math.max(1, Math.floor(Number(env.MAP_DAILY_LIMIT) || DEFAULT_MAP_DAILY_LIMIT));
  const count = await countRuns(base, headers, fetchFn, now);
  if (!count.ok) return fail(502, count.error, cors);
  if (count.maps >= limit) return fail(429, 'daily-limit', cors);
  try {
    const res = await fetchFn(`${base}/dispatches`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: mapDispatchBody(checked.map),
    });
    if (res.status !== 204 && !res.ok) return fail(502, `github-${res.status}`, cors);
  } catch {
    return fail(502, 'github-unreachable', cors);
  }
  return json(200, { ok: true, videoId: checked.map.videoId }, cors);
}

// ---------------------------------------------------------------------------
// GET /runs: run status for the app's health check. The app turns GitHub's own
// answer into the same shape when it asks GitHub directly (src/platform/pipelineHealth.ts).

export const RUNS_CACHE_MS = 60_000;

let runsCache: { repo: string; at: number; runs: RunSummary[] } | null = null;
/** Finished runs never change: their jobs are kept (a few dozen at most). */
const doneJobs = new Map<number, RunJob[]>();

/** Tests: forget the cached /runs answer. */
export function resetRunsCache(): void {
  runsCache = null;
  doneJobs.clear();
}

async function handleRuns(env: Env, fetchFn: FetchFn, now: Date, cors: Record<string, string>, repo: string): Promise<Response> {
  if (runsCache && runsCache.repo === repo && now.getTime() - runsCache.at < RUNS_CACHE_MS) return json(200, { ok: true, runs: runsCache.runs }, cors);
  const headers = githubHeaders(env.GITHUB_TOKEN!);
  let runs: RunSummary[];
  try {
    const res = await fetchFn(`${GITHUB_API}/repos/${repo}/actions/runs?branch=${WORKFLOW_REF}&per_page=20&exclude_pull_requests=true`, { headers });
    if (!res.ok) return fail(502, `github-${res.status}`, cors);
    runs = summarizeRuns(await res.json());
  } catch {
    return fail(502, 'github-unreachable', cors);
  }
  for (const id of runsNeedingJobs(runs)) {
    const run = runs.find((r) => r.id === id)!;
    const known = doneJobs.get(id);
    if (known && run.status === 'completed') {
      run.jobs = known;
      continue;
    }
    try {
      const res = await fetchFn(`${GITHUB_API}/repos/${repo}/actions/runs/${id}/jobs?per_page=20`, { headers });
      if (!res.ok) continue; // the run list alone still helps
      run.jobs = summarizeJobs(await res.json());
      if (run.status === 'completed') {
        if (doneJobs.size > 50) doneJobs.clear();
        doneJobs.set(id, run.jobs);
      }
    } catch {
      /* the run list alone still helps */
    }
  }
  runsCache = { repo, at: now.getTime(), runs };
  return json(200, { ok: true, runs }, cors);
}

/**
 * The same workflow inputs the web app's direct-token path sends (src/platform/github.ts
 * dispatchRequest; an empty length is looked up by the job). add_video / add_video_force only
 * when a video was chosen, so a workflow from before them still takes plain adds.
 */
export function dispatchBody(song: Song & Choice, queue: (Song & Choice)[]): string {
  const inputs: Record<string, string> = {
    add_artist: song.artist,
    add_title: song.title,
    add_duration: song.durationSec !== undefined ? String(song.durationSec) : '',
  };
  if (song.video) {
    inputs.add_video = song.video;
    if (song.force) inputs.add_video_force = 'true';
  }
  if (song.unlisted) inputs.add_unlisted = song.unlisted;
  if (queue.length) {
    inputs.add_queue = JSON.stringify(
      queue.map((q) => ({
        artist: q.artist,
        title: q.title,
        duration: q.durationSec,
        ...(q.video ? { video: q.video, ...(q.force ? { force: true } : {}) } : {}),
        ...(q.unlisted ? { unlisted: q.unlisted } : {}),
      })),
    );
  }
  return JSON.stringify({ ref: WORKFLOW_REF, inputs });
}

interface Wanted {
  trackId: number;
  details?: ClientDetails;
  choice: Choice;
}

export async function handle(
  req: Request,
  env: Env,
  fetchFn: FetchFn = (i, init) => fetch(i, init),
  now: () => Date = () => new Date(),
  opts: HandleOptions = {},
): Promise<Response> {
  const url = new URL(req.url);
  const origin = req.headers.get('Origin');
  const cors = corsHeaders(origin, env);
  const originOk = Object.keys(cors).length > 0;
  const repo = (env.GITHUB_REPO ?? '').trim();
  const configured = REPO_RE.test(repo) && !!env.GITHUB_TOKEN;
  const limit = Math.max(1, Math.floor(Number(env.DAILY_LIMIT) || DEFAULT_DAILY_LIMIT));
  const timeoutMs = opts.appleTimeoutMs ?? APPLE_TIMEOUT_MS;

  if (req.method === 'OPTIONS') {
    return originOk ? new Response(null, { status: 204, headers: cors }) : fail(403, 'bad-origin', {});
  }
  if (url.pathname === '/health') {
    if (req.method !== 'GET') return fail(405, 'bad-request', cors);
    const health: Record<string, unknown> = {
      ok: configured,
      repo: REPO_RE.test(repo) ? repo : null,
      passphrase: !!env.ADD_PASSPHRASE,
      // Adds without the passphrase per client: null = no limit (no passphrase set at all).
      freeAdds: env.ADD_PASSPHRASE ? freeAllowance(env) : null,
      freeAddsStore: !!env.FREE_ADDS_KV,
      remove: !!env.DELETE_PASSPHRASE,
      dailyLimit: limit,
      mapDailyLimit: Math.max(1, Math.floor(Number(env.MAP_DAILY_LIMIT) || DEFAULT_MAP_DAILY_LIMIT)),
      removeDailyLimit: removeLimit(env),
      version: RELAY_VERSION,
    };
    if (url.searchParams.get('probe') === '1') health.apple = await probeApple(fetchFn, timeoutMs);
    return json(200, health, cors);
  }
  if (url.pathname === '/runs') {
    if (req.method !== 'GET') return fail(405, 'bad-request', cors);
    if (!configured) return fail(500, 'not-configured', cors);
    return handleRuns(env, fetchFn, now(), cors, repo);
  }
  if (url.pathname !== '/add' && url.pathname !== '/map' && url.pathname !== '/remove') return fail(404, 'bad-request', cors);
  if (req.method !== 'POST') return fail(405, 'bad-request', cors);
  if (!originOk) return fail(403, 'bad-origin', {});
  if (!/^application\/json\b/i.test(req.headers.get('Content-Type') ?? '')) return fail(415, 'bad-request', cors, 'content-type');
  if (url.pathname === '/remove') return handleRemove(req, env, fetchFn, now(), cors, repo, configured);
  // The add passphrase: a wrong one is always refused; none at all may still add a few songs (free adds, below).
  const sentPass = req.headers.get(PASS_HEADER) ?? '';
  const passOk = !env.ADD_PASSPHRASE || (sentPass !== '' && safeEqual(sentPass, env.ADD_PASSPHRASE));
  if (env.ADD_PASSPHRASE && sentPass !== '' && !passOk) return fail(401, 'passphrase', cors);
  const free = passOk ? null : freeAllowance(env);
  if (!passOk && (url.pathname !== '/add' || !free)) return fail(401, 'passphrase', cors);
  if (!configured) return fail(500, 'not-configured', cors);
  if (url.pathname === '/map') return handleMap(req, env, fetchFn, now(), cors, repo);
  if (Number(req.headers.get('Content-Length') ?? '0') > MAX_BODY_BYTES) return fail(413, 'bad-request', cors, 'too-large');

  let text: string;
  try {
    text = await req.text();
  } catch {
    return fail(400, 'bad-request', cors, 'body');
  }
  if (text.length > MAX_BODY_BYTES) return fail(413, 'bad-request', cors, 'too-large');
  let body: { trackId?: unknown; song?: unknown; queue?: unknown; video?: unknown; force?: unknown; unlisted?: unknown };
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    return fail(400, 'bad-request', cors, 'json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'bad-request', cors, 'json');
  const trackId = toTrackId(body.trackId);
  if (!trackId) return fail(400, 'bad-request', cors, 'track-id');
  const main = parseClientDetails(body.song);
  if (!main.ok) return fail(400, 'bad-request', cors, main.field);
  const mainChoice = parseChoice(body.video, body.force, body.unlisted);
  if (!mainChoice.ok) return fail(400, 'bad-request', cors, mainChoice.field);
  if (body.queue !== undefined && !Array.isArray(body.queue)) return fail(400, 'bad-request', cors, 'queue');

  const queued: Wanted[] = [];
  for (const raw of (body.queue as unknown[] | undefined) ?? []) {
    const isObj = !!raw && typeof raw === 'object' && !Array.isArray(raw);
    const id = toTrackId(isObj ? (raw as Record<string, unknown>).trackId : raw);
    const r = isObj ? (raw as Record<string, unknown>) : {};
    const d = parseClientDetails(r.song);
    if (!d.ok) return fail(400, 'bad-request', cors, `queue-${d.field}`);
    const c = parseChoice(r.video, r.force, r.unlisted);
    if (!c.ok) return fail(400, 'bad-request', cors, `queue-${c.field}`);
    if (id === null || id === trackId || queued.some((q) => q.trackId === id)) continue;
    if (queued.length < MAX_QUEUE) queued.push({ trackId: id, details: d.details, choice: c.choice });
  }

  // Free adds: a song new to this client uses one up; beyond the allowance the passphrase is needed.
  let counted: FreeCount | null = null;
  if (free) {
    counted = await readFreeCount(env, req);
    if (!counted) return fail(401, 'passphrase', cors); // the count can't be read: as without free adds
    if (!counted.ids.includes(trackId) && counted.ids.length >= free) return fail(401, 'passphrase-needed', cors, String(free));
    // Waiting songs ride along only when this client's own free adds already counted them.
    for (let i = queued.length - 1; i >= 0; i--) if (!counted.ids.includes(queued[i].trackId)) queued.splice(i, 1);
  }

  const looked = await lookupTracks([trackId, ...queued.map((q) => q.trackId)], fetchFn, timeoutMs);
  let song: Song;
  let queue: (Song & Choice)[];
  let source: 'apple' | 'client';
  let detail: string | undefined;
  if (looked.ok) {
    const s = looked.songs.get(trackId);
    if (!s) return fail(404, 'not-found', cors, looked.reasons.get(trackId) ?? 'apple-not-listed');
    song = s;
    queue = queued.flatMap((q) => {
      const s = looked.songs.get(q.trackId);
      return s ? [{ ...s, ...q.choice }] : [];
    });
    source = 'apple';
  } else {
    // Apple gave no usable answer: use what the app found in its own iTunes search.
    if (!main.details) return fail(502, 'lookup-failed', cors, looked.detail);
    const fromClient = (id: number, d: ClientDetails): Song => ({ trackId: id, ...d, artworkUrl: '' });
    song = fromClient(trackId, main.details);
    queue = queued.filter((q) => q.details).map((q) => ({ ...fromClient(q.trackId, q.details!), ...q.choice }));
    source = 'client';
    detail = looked.detail;
  }

  const base = `${GITHUB_API}/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`;
  const headers = githubHeaders(env.GITHUB_TOKEN!);

  // Soft daily cap: workflow_dispatch runs of this workflow created in the last 24 h (contributed-map runs have their own).
  const count = await countRuns(base, headers, fetchFn, now());
  if (!count.ok) return fail(502, count.error, cors);
  if (count.adds >= limit) return fail(429, 'daily-limit', cors);

  try {
    const res = await fetchFn(`${base}/dispatches`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: dispatchBody({ ...song, ...mainChoice.choice }, queue),
    });
    if (res.status !== 204 && !res.ok) return fail(502, `github-${res.status}`, cors);
  } catch {
    return fail(502, 'github-unreachable', cors);
  }
  if (counted && !counted.ids.includes(trackId)) await writeFreeCount(env, counted, trackId);
  const video = mainChoice.choice.video;
  const unlisted = !!mainChoice.choice.unlisted;
  return json(200, { ok: true, source, song, ...(video ? { video } : {}), ...(unlisted ? { unlisted: true } : {}), ...(detail ? { detail } : {}) }, cors);
}

// ---------------------------------------------------------------------------
// Free adds: how many songs a client may add without the passphrase.

/** FREE_ADDS (default 3, 0..100) when its store is bound; 0 without one (the passphrase is then always needed). */
export function freeAllowance(env: Env): number {
  if (!env.FREE_ADDS_KV) return 0;
  const raw = (env.FREE_ADDS ?? '').trim();
  const n = raw === '' ? DEFAULT_FREE_ADDS : Number(raw);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 100) : DEFAULT_FREE_ADDS;
}

/**
 * The part of the client's address that identifies it: an IPv4 address as it is, an IPv6 one
 * by its /64 (devices on one network change the rest at will). Never stored as it is.
 */
export function clientNet(ip: string): string {
  const s = ip.trim().toLowerCase();
  if (!s.includes(':')) return s;
  const [head, tail = ''] = s.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const groups = s.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/** The KV key for a client: an HMAC of its network keyed with ADD_PASSPHRASE (hex, 32 characters). */
export async function freeKey(env: Env, ip: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(`dancedance-free-adds:${env.ADD_PASSPHRASE ?? ''}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(clientNet(ip))));
  return `free:${[...mac.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

interface FreeCount {
  key: string;
  /** Track IDs this client has added without the passphrase. */
  ids: number[];
}

async function readFreeCount(env: Env, req: Request): Promise<FreeCount | null> {
  const kv = env.FREE_ADDS_KV;
  if (!kv) return null;
  try {
    const key = await freeKey(env, req.headers.get('CF-Connecting-IP') ?? 'unknown');
    const raw = await kv.get(key);
    let ids: number[] = [];
    if (raw) {
      const v = JSON.parse(raw) as { ids?: unknown };
      if (Array.isArray(v?.ids)) ids = v.ids.filter((x): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0).slice(0, 200);
    }
    return { key, ids };
  } catch {
    return null;
  }
}

async function writeFreeCount(env: Env, c: FreeCount, trackId: number): Promise<void> {
  try {
    await env.FREE_ADDS_KV?.put(c.key, JSON.stringify({ ids: [...c.ids, trackId] }), { expirationTtl: FREE_ADDS_TTL_S });
  } catch {
    // The song was sent; at worst this client gets one more free add.
  }
}

// ---------------------------------------------------------------------------
// POST /remove: delete an added song for everyone (behind DELETE_PASSPHRASE).

export const REMOVE_MAX_BYTES = 256;

function removeLimit(env: Env): number {
  return Math.max(1, Math.floor(Number(env.REMOVE_DAILY_LIMIT) || DEFAULT_REMOVE_DAILY_LIMIT));
}

/** The workflow_dispatch body for a removal. */
export function removeDispatchBody(videoId: string): string {
  return JSON.stringify({ ref: WORKFLOW_REF, inputs: { remove_video: videoId } });
}

async function handleRemove(req: Request, env: Env, fetchFn: FetchFn, now: Date, cors: Record<string, string>, repo: string, configured: boolean): Promise<Response> {
  // Never open: without its own secret, deleting is switched off.
  if (!env.DELETE_PASSPHRASE) return fail(503, 'not-configured', cors, 'delete-passphrase');
  if (!safeEqual(req.headers.get(DELETE_HEADER) ?? '', env.DELETE_PASSPHRASE)) return fail(401, 'passphrase', cors, 'delete');
  if (!configured) return fail(500, 'not-configured', cors);
  if (Number(req.headers.get('Content-Length') ?? '0') > REMOVE_MAX_BYTES) return fail(413, 'bad-request', cors, 'too-large');
  let text: string;
  try {
    text = await req.text();
  } catch {
    return fail(400, 'bad-request', cors, 'body');
  }
  if (text.length > REMOVE_MAX_BYTES) return fail(413, 'bad-request', cors, 'too-large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, 'bad-request', cors, 'json');
  }
  if (!obj(body) || Object.keys(body).some((k) => k !== 'videoId')) return fail(400, 'bad-request', cors, 'json');
  const videoId = body.videoId;
  if (typeof videoId !== 'string' || !VIDEO_ID_RE.test(videoId)) return fail(400, 'bad-request', cors, 'video-id');
  const base = `${GITHUB_API}/repos/${repo}/actions/workflows/${WORKFLOW_FILE}`;
  const headers = githubHeaders(env.GITHUB_TOKEN!);
  const count = await countRuns(base, headers, fetchFn, now);
  if (!count.ok) return fail(502, count.error, cors);
  if (count.removes >= removeLimit(env)) return fail(429, 'daily-limit', cors);
  try {
    const res = await fetchFn(`${base}/dispatches`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: removeDispatchBody(videoId) });
    if (res.status !== 204 && !res.ok) return fail(502, `github-${res.status}`, cors);
  } catch {
    return fail(502, 'github-unreachable', cors);
  }
  return json(200, { ok: true, videoId }, cors);
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
};
