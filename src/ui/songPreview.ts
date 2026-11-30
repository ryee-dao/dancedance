/**
 * Song previews on the home screen: the tile the user is on (pointer or focus)
 * plays a short clip of its song, Apple's 30-second preview that the cloud job
 * looked up (songs.json / index.json `previewUrl`, tools/beatmaps/previews.ts),
 * or, for songs added on a TV, the TV's own lookup with the same rules
 * (platform/tvPreviews.ts). Always on: there is no setting.
 * YouTube is never touched, and nothing is fetched until a tile is rested on.
 *
 *   hover(id)  the user is on this tile now (null: on none). After PREVIEW_DELAY_MS
 *              on the same tile its clip starts, fading in over FADE_IN_MS; moving on
 *              fades the old one out over FADE_OUT_MS. Sweeping across tiles faster
 *              than the delay plays nothing.
 *   stop()     silence now, no fade (a song was chosen, the tab was hidden, the
 *              menu was left).
 *   gesture()  a click or key press happened. Browsers refuse sound until the page
 *              has had one, so a refused play() is remembered quietly; the first
 *              gesture after it unlocks the element (a silent clip played inside the
 *              gesture, which Safari needs) and starts the tile the user is on.
 *
 * One audio element for the whole app, so two previews can never overlap.
 */

export const PREVIEW_DELAY_MS = 500;
export const FADE_IN_MS = 1200;
export const FADE_OUT_MS = 100;
/** Previews play a little under full volume. */
export const PREVIEW_VOLUME = 0.7;
const FADE_STEP_MS = 25;

/** The parts of HTMLAudioElement used here. */
export interface PreviewAudio {
  src: string;
  volume: number;
  preload: string;
  play(): Promise<void> | void;
  pause(): void;
  removeAttribute(name: string): void;
  load(): void;
  addEventListener(type: 'ended' | 'error', fn: () => void): void;
}

export interface PreviewOptions {
  createAudio(): PreviewAudio;
  /** The song's preview link, if it has one. */
  urlFor(videoId: string): string | undefined;
}

/** A 1-sample silent WAV, played inside a gesture to unlock the element. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

export class SongPreview {
  private audio: PreviewAudio | null = null;
  /** The tile the user is on. */
  private wanted: string | null = null;
  /** The song whose clip is loaded and starting or playing. */
  private current: string | null = null;
  private delay: ReturnType<typeof setTimeout> | null = null;
  private fade: ReturnType<typeof setInterval> | null = null;
  /** Bumped on every start and stop, so a late play() answer for an old clip is ignored. */
  private token = 0;
  /** The browser refused to play (no user gesture yet). */
  private blocked = false;
  private priming = false;
  /** The element has been played inside a gesture once. */
  private unlocked = false;

  constructor(private readonly o: PreviewOptions) {}

  /** The song being previewed (starting or playing), if any. */
  playing(): string | null {
    return this.current;
  }

  hover(id: string | null): void {
    if (id === this.wanted) return;
    this.wanted = id;
    this.clearDelay();
    if (this.current && this.current !== id) this.fadeOut();
    if (id && id !== this.current) this.schedule();
  }

  stop(): void {
    this.wanted = null;
    this.clearDelay();
    this.halt();
  }

  gesture(): void {
    if (!this.unlocked) {
      this.unlocked = true;
      this.prime();
    }
    if (!this.blocked) return;
    this.blocked = false;
    if (!this.current) this.prime();
    if (this.wanted && this.wanted !== this.current) {
      this.clearDelay();
      this.schedule();
    }
  }

  private schedule(): void {
    const id = this.wanted;
    if (!id || this.blocked || !this.o.urlFor(id)) return;
    this.delay = setTimeout(() => {
      this.delay = null;
      if (this.wanted === id) this.start(id);
    }, PREVIEW_DELAY_MS);
  }

  private start(id: string): void {
    const url = this.o.urlFor(id);
    if (!url) return;
    const a = this.element();
    this.clearFade();
    const tok = ++this.token;
    this.current = id;
    this.priming = false;
    a.pause();
    a.volume = 0;
    a.src = url;
    let p: Promise<void> | void;
    try {
      p = a.play();
    } catch (e) {
      p = Promise.reject(e);
    }
    Promise.resolve(p).then(
      () => {
        if (tok === this.token) this.fadeTo(PREVIEW_VOLUME, FADE_IN_MS);
      },
      (e: unknown) => {
        if (tok !== this.token) return;
        // Refused (no gesture yet), or the clip could not load: quietly nothing.
        this.current = null;
        if ((e as { name?: string } | null)?.name === 'NotAllowedError') this.blocked = true;
      },
    );
  }

  /** Fade the playing clip out, then unload it. */
  private fadeOut(): void {
    const tok = ++this.token;
    this.current = null;
    this.fadeTo(0, FADE_OUT_MS, () => {
      if (tok === this.token) this.unload();
    });
  }

  /** Silence now. */
  private halt(): void {
    ++this.token;
    this.current = null;
    this.clearFade();
    if (this.audio) this.unload();
  }

  private unload(): void {
    const a = this.audio;
    if (!a) return;
    a.pause();
    a.volume = 0;
    // Drop the source so the clip stops downloading.
    a.removeAttribute('src');
    a.load();
  }

  private fadeTo(target: number, ms: number, done?: () => void): void {
    this.clearFade();
    const a = this.audio;
    if (!a) return done?.();
    const from = a.volume;
    const steps = Math.max(1, Math.round(ms / FADE_STEP_MS));
    let i = 0;
    this.fade = setInterval(() => {
      i++;
      const v = from + ((target - from) * i) / steps;
      a.volume = Math.max(0, Math.min(1, v));
      if (i >= steps) {
        this.clearFade();
        done?.();
      }
    }, FADE_STEP_MS);
  }

  /** Inside a gesture: play silence on the element once, so later play() calls are allowed (Safari). */
  private prime(): void {
    if (this.current) return;
    const a = this.element();
    this.priming = true;
    a.volume = 0;
    a.src = SILENCE;
    try {
      void Promise.resolve(a.play()).then(
        () => {
          if (this.priming && !this.current) a.pause();
          this.priming = false;
        },
        () => {
          this.priming = false;
        },
      );
    } catch {
      this.priming = false;
    }
  }

  private element(): PreviewAudio {
    if (!this.audio) {
      const a = this.o.createAudio();
      a.preload = 'auto';
      // The clip ran out (or could not load): nothing is playing. Late events of an older clip are ignored.
      const over = () => {
        if (!this.priming && this.current && a.src === this.o.urlFor(this.current)) this.current = null;
      };
      a.addEventListener('ended', over);
      a.addEventListener('error', over);
      this.audio = a;
    }
    return this.audio;
  }

  private clearDelay(): void {
    if (this.delay !== null) clearTimeout(this.delay);
    this.delay = null;
  }

  private clearFade(): void {
    if (this.fade !== null) clearInterval(this.fade);
    this.fade = null;
  }
}

let shared: SongPreview | null = null;

/**
 * The app's one preview player, created on the first call with these options (the
 * home screen passes the same ones every time). It hears every click / key press /
 * touch (to unlock sound) and stops when the tab is hidden.
 */
export function songPreview(o: Omit<PreviewOptions, 'createAudio'>): SongPreview {
  if (!shared) {
    const p = new SongPreview({ ...o, createAudio: () => new Audio() });
    for (const type of ['click', 'keydown', 'touchend'] as const) window.addEventListener(type, () => p.gesture(), { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') p.stop();
    });
    window.addEventListener('pagehide', () => p.stop());
    shared = p;
  }
  return shared;
}
