import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FADE_IN_MS, FADE_OUT_MS, PREVIEW_DELAY_MS, PREVIEW_VOLUME, SongPreview, type PreviewAudio } from './songPreview';

const URLS: Record<string, string> = {
  a: 'https://audio-ssl.itunes.apple.com/a.m4a',
  b: 'https://audio-ssl.itunes.apple.com/b.m4a',
  c: 'https://audio-ssl.itunes.apple.com/c.m4a',
};

/** An <audio> stand-in: play() resolves (or rejects) right away, like a cached clip. */
class FakeAudio implements PreviewAudio {
  src = '';
  volume = 1;
  preload = '';
  paused = true;
  plays: string[] = [];
  refuse = false;
  private listeners: Record<string, (() => void)[]> = {};
  play(): Promise<void> {
    this.plays.push(this.src);
    if (this.refuse && !this.src.startsWith('data:')) return Promise.reject(Object.assign(new Error('play() failed because the user didn’t interact with the document first.'), { name: 'NotAllowedError' }));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
  load(): void {}
  addEventListener(type: string, fn: () => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  emit(type: string): void {
    for (const fn of this.listeners[type] ?? []) fn();
  }
  /** Audible: playing a real clip at some volume. */
  get audible(): boolean {
    return !this.paused && this.volume > 0 && this.src.startsWith('https:');
  }
}

let audio: FakeAudio;
let created: number;
let p: SongPreview;

/** Let resolved play() promises run, then advance the clock. */
async function wait(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  audio = new FakeAudio();
  created = 0;
  p = new SongPreview({
    createAudio: () => {
      created++;
      return audio;
    },
    urlFor: (id) => URLS[id],
  });
});
afterEach(() => vi.useRealTimers());

describe('SongPreview', () => {
  it('starts after a short rest on a tile and fades in; nothing is created or fetched before', async () => {
    p.hover('a');
    await wait(PREVIEW_DELAY_MS - 10);
    expect(created).toBe(0);
    expect(audio.plays).toEqual([]);
    await wait(10);
    expect(audio.plays).toEqual([URLS.a]);
    expect(p.playing()).toBe('a');
    expect(audio.volume).toBeLessThan(PREVIEW_VOLUME);
    await wait(FADE_IN_MS);
    expect(audio.volume).toBeCloseTo(PREVIEW_VOLUME);
    expect(audio.audible).toBe(true);
  });

  it('sweeping across tiles faster than the delay plays nothing until the pointer rests', async () => {
    for (const id of ['a', 'b', 'c', 'a', 'b']) {
      p.hover(id);
      await wait(60);
    }
    expect(audio.plays).toEqual([]);
    p.hover('c');
    await wait(PREVIEW_DELAY_MS);
    expect(audio.plays).toEqual([URLS.c]);
  });

  it('leaving fades out quickly and unloads; moving to the next tile swaps clips on the one element', async () => {
    p.hover('a');
    await wait(PREVIEW_DELAY_MS + FADE_IN_MS);
    p.hover('b');
    await wait(FADE_OUT_MS);
    expect(audio.audible).toBe(false);
    expect(audio.src).toBe('');
    expect(p.playing()).toBeNull();
    await wait(PREVIEW_DELAY_MS);
    expect(audio.plays).toEqual([URLS.a, URLS.b]);
    expect(audio.audible).toBe(true);
    expect(created).toBe(1);
    p.hover(null);
    await wait(FADE_OUT_MS);
    expect(audio.audible).toBe(false);
  });

  it('stop() silences at once (song chosen, tab hidden, menu left) and cancels a clip about to start', async () => {
    p.hover('a');
    await wait(PREVIEW_DELAY_MS + FADE_IN_MS);
    p.stop();
    expect(audio.audible).toBe(false);
    expect(audio.paused).toBe(true);
    p.hover('b');
    await wait(PREVIEW_DELAY_MS - 50);
    p.stop();
    await wait(1000);
    expect(audio.plays).toEqual([URLS.a]);
  });

  it('a clip that starts after the user already moved on never becomes audible', async () => {
    let resolve!: () => void;
    audio.play = function (this: FakeAudio) {
      this.plays.push(this.src);
      this.paused = false;
      return new Promise<void>((r) => (resolve = r));
    };
    p.hover('a');
    await wait(PREVIEW_DELAY_MS);
    p.stop();
    resolve();
    await wait(FADE_IN_MS * 2);
    expect(audio.audible).toBe(false);
    expect(audio.volume).toBe(0);
  });

  it('songs without a link stay silent', async () => {
    p.hover('nolink');
    await wait(1000);
    expect(audio.plays).toEqual([]);
  });

  it('a refused play() is swallowed; the first click or key press starts the tile the pointer rests on, and later hovers just work', async () => {
    audio.refuse = true;
    p.hover('a');
    await wait(PREVIEW_DELAY_MS);
    expect(audio.plays).toEqual([URLS.a]);
    expect(p.playing()).toBeNull();
    // While refused, more hovers don't keep asking.
    p.hover('b');
    await wait(PREVIEW_DELAY_MS);
    expect(audio.plays).toEqual([URLS.a]);
    // The first gesture: the element is unlocked inside it (silent clip), then the rested-on tile starts.
    audio.refuse = false;
    p.gesture();
    expect(audio.plays[1]).toMatch(/^data:audio\/wav;base64,/);
    await wait(PREVIEW_DELAY_MS + FADE_IN_MS);
    expect(audio.plays.at(-1)).toBe(URLS.b);
    expect(audio.audible).toBe(true);
    p.hover('c');
    await wait(FADE_OUT_MS + PREVIEW_DELAY_MS);
    expect(audio.plays.at(-1)).toBe(URLS.c);
  });

  it('a gesture that chooses the song (click on the tile) cancels that start', async () => {
    audio.refuse = true;
    p.hover('a');
    await wait(PREVIEW_DELAY_MS);
    audio.refuse = false;
    p.gesture();
    p.stop(); // the tile's click handler
    await wait(1000);
    expect(audio.plays.filter((u) => u.startsWith('https:'))).toEqual([URLS.a]);
    expect(audio.audible).toBe(false);
  });

  it('a clip that ends or fails to load clears the state; hovering the same tile again replays it', async () => {
    p.hover('a');
    await wait(PREVIEW_DELAY_MS + FADE_IN_MS);
    audio.emit('ended');
    expect(p.playing()).toBeNull();
    p.hover(null);
    p.hover('a');
    await wait(PREVIEW_DELAY_MS);
    expect(audio.plays).toEqual([URLS.a, URLS.a]);
  });
});
