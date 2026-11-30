/**
 * Song previews for songs added on the TV (bridge v8). The cloud job looks up
 * the iTunes preview of every song it publishes (tools/beatmaps/previews.ts);
 * songs added on the TV never pass through it, so the page looks them up here,
 * with the job's own code (duePreviews, lookupPreview, pickPreview: the same
 * strict matching, the same 30-day wait after a miss), and the shell stores the
 * answer with the song (setSongPreview). The matching rules exist once.
 *
 * Polite to Apple (about 20 searches a minute, shared with the genre lookup):
 * PREVIEW_GAP_MS before each search, at most PREVIEWS_PER_RUN per run with
 * NEXT_RUN_MS between runs, and a failed search (offline, rate limit) ends the
 * run and changes nothing; the songs are asked again RETRY_FAILED_MS later.
 * Nothing is searched while the app is busy (a song's audio loading, a dance
 * on screen, an app update downloading). A song another source already has a
 * preview for (the cloud's songs.json / index.json) is not looked up.
 */
import { songKey } from '../beat/cloud';
import { duePreviews, lookupPreview, PREVIEW_GAP_MS, PREVIEWS_PER_RUN, type PreviewCandidate, type PreviewLookup, type PreviewRequest, type PreviewState } from '../../tools/beatmaps/previews';

/** What the runner reads of a song added on the TV. */
export interface TvPreviewSong {
  videoId: string;
  artist: string;
  title: string;
  /** The official length (the iTunes hit tapped on the phone); 0 when unknown. */
  durationSec: number;
  previewUrl?: string;
  /** ISO: a lookup found no match. */
  previewTried?: string;
}

export type PreviewAnswer = { url: string } | { tried: string };

export interface TvPreviewDeps {
  songs(): TvPreviewSong[];
  /** A preview another source already has for this video (the cloud data). */
  known(videoId: string): boolean;
  /** Store the answer with the song; true when saved. */
  save(videoId: string, answer: PreviewAnswer): boolean;
  /** Something the user is waiting for is running: wait before the next search. */
  busy(): boolean;
  lookup?(req: PreviewRequest): Promise<PreviewLookup>;
  now?(): Date;
  log?(line: string): void;
}

/** Between runs while songs are still due. */
export const NEXT_RUN_MS = 60_000;
/** After a failed search. */
export const RETRY_FAILED_MS = 10 * 60_000;
/** How often a busy app is checked again. */
export const BUSY_POLL_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class TvPreviewRunner {
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the pending start is due (epoch ms). */
  private timerAt = 0;
  /** Songs to look up before the others (just added). */
  private first: string[] = [];

  constructor(private readonly d: TvPreviewDeps) {}

  /** Start a run after `delayMs`, unless one is due sooner (a running run picks new songs up itself). */
  kick(delayMs: number): void {
    if (this.running) return;
    const at = Date.now() + delayMs;
    if (this.timer !== null) {
      if (this.timerAt <= at) return;
      clearTimeout(this.timer);
    }
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delayMs);
  }

  /** A song just added: look it up first, soon. */
  prioritize(videoId: string, delayMs: number): void {
    this.first = [videoId, ...this.first.filter((id) => id !== videoId)];
    this.kick(delayMs);
  }

  /** The songs to look up now, the prioritized ones first (see duePreviews). */
  due(limit: number): { req: PreviewCandidate; videoIds: string[] }[] {
    const songs = this.d.songs().filter((s) => !this.d.known(s.videoId));
    const states = new Map<string, PreviewState>();
    for (const s of songs) {
      if (s.previewUrl) states.set(s.videoId, { url: s.previewUrl });
      else if (s.previewTried) states.set(s.videoId, { tried: s.previewTried });
    }
    const catalog: PreviewCandidate[] = songs.map((s) => ({
      videoId: s.videoId,
      key: songKey(s.artist, s.title),
      artist: s.artist,
      title: s.title,
      ...(s.durationSec > 0 ? { officialSec: s.durationSec } : {}),
    }));
    const all = duePreviews(catalog, states, this.now(), Infinity);
    const rank = (x: { videoIds: string[] }) => {
      const i = this.first.findIndex((id) => x.videoIds.includes(id));
      return i < 0 ? this.first.length : i;
    };
    return all
      .map((x, i) => ({ x, i }))
      .sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i)
      .map(({ x }) => x)
      .slice(0, limit);
  }

  /** One run; resolves with how many songs got a preview. */
  async run(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let found = 0;
    let failed = false;
    try {
      for (let n = 0; n < PREVIEWS_PER_RUN; n++) {
        await sleep(PREVIEW_GAP_MS);
        while (this.d.busy()) await sleep(BUSY_POLL_MS);
        // Read again each time: songs come and go, and a just-added one goes first.
        const item = this.due(1)[0];
        if (!item) break;
        const { req, videoIds } = item;
        const r = await (this.d.lookup ?? ((q) => lookupPreview(q, timedFetch)))({ artist: req.artist, title: req.title, officialSec: req.officialSec });
        if (r.kind === 'failed') {
          this.log(`preview lookup failed (${r.why}): ${req.artist} - ${req.title}; trying again later`);
          failed = true;
          break;
        }
        this.first = this.first.filter((id) => !videoIds.includes(id));
        const answer: PreviewAnswer = r.kind === 'found' ? { url: r.url } : { tried: this.now().toISOString() };
        for (const id of videoIds) this.d.save(id, answer);
        if (r.kind === 'found') found++;
        this.log(`preview ${r.kind === 'found' ? `found (${r.trackSec} s)` : `none (${r.results} results)`}: ${req.artist} - ${req.title}`);
      }
    } finally {
      this.running = false;
    }
    if (failed) this.kick(RETRY_FAILED_MS);
    else if (this.due(1).length) this.kick(NEXT_RUN_MS);
    return found;
  }

  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private log(line: string): void {
    this.d.log?.(`[dd:tv] ${line}`);
  }
}

/** fetch with a 15 s limit (AbortController: older TV WebViews lack AbortSignal.timeout). */
function timedFetch(url: string): Promise<Response> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 15_000);
  return fetch(url, { signal: c.signal }).finally(() => clearTimeout(t));
}
