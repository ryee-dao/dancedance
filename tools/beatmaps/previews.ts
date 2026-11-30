/**
 * Song previews for the home screen: a licensed 30-second clip per song from the
 * iTunes Search API (`previewUrl`, an https link on audio-ssl.itunes.apple.com),
 * looked up once here so the app never asks Apple itself (the search is rate
 * limited, about 20 calls a minute, and the app would ask on every hover).
 *
 * Where it is kept, per video:
 *   songs.json   songs[].previewUrl, or previewTried (ISO: looked, no confident match)
 *   index.json   songs[id].previewUrl / previewTried, for every song with a map (the
 *                starter pack and playlist songs too, which are not in songs.json)
 * The app reads previewUrl from either; previewTried is only this job's memory.
 *
 * Matching is strict, so a wrong song is never previewed: same artist, same title
 * words, no live / remix / karaoke... version the request didn't ask for
 * (itunes.ts sameSongTracks), and a length close to the song's: within
 * OFFICIAL_TOLERANCE_S of its official length (songs.json), else inside
 * VIDEO_WINDOW of its video's length (the map's, for starter songs). No such
 * track: no preview.
 *
 * Each run looks up at most PREVIEWS_PER_RUN songs, PREVIEW_GAP_MS apart, songs
 * never looked up first; a miss is asked again after PREVIEW_RETRY_MS. A lookup
 * that fails (network, HTTP 403/429/5xx, bad JSON) changes nothing and ends the
 * lookups of that run (it is usually the rate limit). Pure except lookupPreview.
 */
import { cleanPreviewUrl, normalizeName, type AddedSong } from '../../src/beat/cloud';
import { itunesSearchUrl, parseItunes, sameSongTracks, type ItunesTrack } from './itunes';

/** What is known about one video's preview. */
export interface PreviewState {
  url?: string;
  /** ISO: looked up, nothing matched confidently. */
  tried?: string;
}

export interface PreviewRequest {
  artist: string;
  title: string;
  /** The official length (songs.json durationSec), when known. */
  officialSec?: number;
  /** The video's length (its beat map's), when known. */
  videoSec?: number;
}

/** A candidate track must be this close to the official length (s). */
export const OFFICIAL_TOLERANCE_S = 3;
/**
 * Without an official length: track length minus video length must fall in this
 * window (s). Videos run longer than the track (intros, outros), rarely shorter.
 */
export const VIDEO_WINDOW: readonly [number, number] = [-20, 4];
/** Songs looked up per regular run (at PREVIEW_GAP_MS apart, about 45 s). */
export const PREVIEWS_PER_RUN = 12;
/** Pause before each lookup: Apple allows about 20 searches a minute. */
export const PREVIEW_GAP_MS = 3500;
/** A song with no match is looked up again after this long (the catalog grows). */
export const PREVIEW_RETRY_MS = 30 * 24 * 3600_000;

const plain = (t: ItunesTrack, req: PreviewRequest) => normalizeName(t.trackName) === normalizeName(req.title);

/**
 * The track whose preview to use, or null. Among sameSongTracks with a usable
 * previewUrl and a length that fits: the closest in length, then a plain title
 * ("Take On Me" over "Take On Me (2015 Remaster)"), then the earliest release.
 */
export function pickPreview(req: PreviewRequest, tracks: ItunesTrack[]): ItunesTrack | null {
  const official = req.officialSec && req.officialSec > 0 ? req.officialSec : 0;
  const video = req.videoSec && req.videoSec > 0 ? req.videoSec : 0;
  const target = official || video;
  if (!target) return null;
  const fits = (sec: number) =>
    official ? Math.abs(sec - official) <= OFFICIAL_TOLERANCE_S : sec - video >= VIDEO_WINDOW[0] && sec - video <= VIDEO_WINDOW[1];
  const kindOk = (t: ItunesTrack) => {
    const k = (t as { kind?: unknown }).kind;
    return k === undefined || k === 'song';
  };
  const ok = sameSongTracks(req, tracks).filter((t) => kindOk(t) && cleanPreviewUrl(t.previewUrl) && fits(t.trackTimeMillis! / 1000));
  if (!ok.length) return null;
  const date = (t: ItunesTrack) => Date.parse(t.releaseDate ?? '') || Infinity;
  const off = (t: ItunesTrack) => Math.abs(t.trackTimeMillis! / 1000 - target);
  return [...ok].sort((a, b) => off(a) - off(b) || Number(plain(b, req)) - Number(plain(a, req)) || date(a) - date(b))[0];
}

export type PreviewLookup =
  | { kind: 'found'; url: string; trackSec: number }
  | { kind: 'none'; results: number }
  | { kind: 'failed'; why: string };

type Fetch = (url: string) => Promise<{ ok: boolean; status?: number; json(): Promise<unknown> }>;

/** One iTunes search for the song (25 results), matched by pickPreview. Never rejects. */
export async function lookupPreview(req: PreviewRequest, fetchFn: Fetch = (u) => fetch(u, { signal: AbortSignal.timeout(15_000) })): Promise<PreviewLookup> {
  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await fetchFn(itunesSearchUrl(`${req.artist} ${req.title}`, 25));
  } catch (e) {
    return { kind: 'failed', why: `network: ${String((e as Error)?.message ?? e).slice(0, 120)}` };
  }
  if (!res.ok) return { kind: 'failed', why: `HTTP ${res.status ?? '?'}` };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { kind: 'failed', why: 'the answer was not JSON' };
  }
  if (!Array.isArray((json as { results?: unknown } | null)?.results)) return { kind: 'failed', why: 'unexpected answer' };
  const tracks = parseItunes(json);
  const t = pickPreview(req, tracks);
  return t ? { kind: 'found', url: t.previewUrl!, trackSec: Math.round(t.trackTimeMillis! / 1000) } : { kind: 'none', results: tracks.length };
}

/** Per-video states: index.json's entries, overridden by songs.json's own fields. */
export function previewStates(songs: readonly AddedSong[], prevIndexText: string | undefined): Map<string, PreviewState> {
  const out = previewsFromIndex(prevIndexText);
  for (const s of songs) {
    const st = stateOf(s.previewUrl, s.previewTried);
    if (st) out.set(s.videoId, st);
  }
  return out;
}

function stateOf(url: unknown, tried: unknown): PreviewState | undefined {
  const u = cleanPreviewUrl(url);
  if (u) return { url: u };
  if (typeof tried === 'string' && Number.isFinite(Date.parse(tried))) return { tried };
  return undefined;
}

/** previewUrl / previewTried of each song in a previous index.json. */
export function previewsFromIndex(text: string | undefined): Map<string, PreviewState> {
  const out = new Map<string, PreviewState>();
  try {
    const songs = (JSON.parse(text ?? '{}') as { songs?: unknown }).songs;
    if (!songs || typeof songs !== 'object' || Array.isArray(songs)) return out;
    for (const [id, v] of Object.entries(songs as Record<string, { previewUrl?: unknown; previewTried?: unknown } | null>)) {
      const st = stateOf(v?.previewUrl, v?.previewTried);
      if (st) out.set(id, st);
    }
  } catch {
    // no previous index
  }
  return out;
}

/** A catalog song the lookup may ask about. */
export interface PreviewCandidate extends PreviewRequest {
  videoId: string;
  /** songKey(artist, title): videos of the same song share one lookup. */
  key: string;
}

/** Whether a video needs a lookup now: no link, and never looked up or its miss is old enough. */
export function previewDue(st: PreviewState | undefined, now: Date): boolean {
  if (st?.url) return false;
  if (!st?.tried) return true;
  const at = Date.parse(st.tried);
  return !Number.isFinite(at) || now.getTime() - at >= PREVIEW_RETRY_MS;
}

/**
 * The songs to look up this run, at most `limit`, each with every video it covers:
 * songs never looked up first, then old misses (oldest first), each in catalog
 * order. Songs with no known length are left out (nothing to check the match by).
 */
export function duePreviews(catalog: readonly PreviewCandidate[], states: ReadonlyMap<string, PreviewState>, now: Date, limit: number): { req: PreviewCandidate; videoIds: string[] }[] {
  const groups = new Map<string, PreviewCandidate[]>();
  for (const c of catalog) {
    if (!c.artist.trim() || !c.title.trim()) continue;
    const g = groups.get(c.key);
    if (g) {
      if (!g.some((x) => x.videoId === c.videoId)) g.push(c);
    } else groups.set(c.key, [c]);
  }
  const fresh: { req: PreviewCandidate; videoIds: string[] }[] = [];
  const retry: { req: PreviewCandidate; videoIds: string[]; at: number }[] = [];
  for (const g of groups.values()) {
    // A song another of its videos already has a link for: copy it, no lookup needed (see shareFound).
    if (g.some((c) => states.get(c.videoId)?.url)) continue;
    const due = g.filter((c) => previewDue(states.get(c.videoId), now));
    if (!due.length) continue;
    // The official length is the better check; else the first video with a known length.
    const req = g.find((c) => (c.officialSec ?? 0) > 0) ?? g.find((c) => (c.videoSec ?? 0) > 0);
    if (!req) continue;
    const item = { req, videoIds: g.map((c) => c.videoId) };
    const tried = g.map((c) => Date.parse(states.get(c.videoId)?.tried ?? '')).filter(Number.isFinite);
    if (!tried.length) fresh.push(item);
    else retry.push({ ...item, at: Math.max(...tried) });
  }
  retry.sort((a, b) => a.at - b.at);
  return [...fresh, ...retry.map(({ req, videoIds }) => ({ req, videoIds }))].slice(0, Math.max(0, limit));
}

/** Videos of a song whose other video has a link get it too (same artist and title, same recording). */
export function shareFound(catalog: readonly PreviewCandidate[], states: Map<string, PreviewState>): number {
  const byKey = new Map<string, string>();
  for (const c of catalog) {
    const u = states.get(c.videoId)?.url;
    if (u && !byKey.has(c.key)) byKey.set(c.key, u);
  }
  let n = 0;
  for (const c of catalog) {
    const u = byKey.get(c.key);
    if (u && !states.get(c.videoId)?.url) {
      states.set(c.videoId, { url: u });
      n++;
    }
  }
  return n;
}

/** Write each song's state onto its songs.json entry. */
export function applyPreviewStates(songs: AddedSong[], states: ReadonlyMap<string, PreviewState>): void {
  for (const s of songs) {
    const st = states.get(s.videoId);
    delete s.previewUrl;
    delete s.previewTried;
    if (st?.url) s.previewUrl = st.url;
    else if (st?.tried) s.previewTried = st.tried;
  }
}

/** What the run summary says about previews. */
export interface PreviewReport {
  looked: number;
  found: number;
  none: number;
  /** Why the lookups stopped early (the first failure), if they did. */
  failed?: string;
  /** Songs still waiting for a lookup after this run. */
  left: number;
}
