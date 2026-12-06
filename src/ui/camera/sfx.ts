/**
 * Sound effects for camera scoring, all made on the spot with the Web Audio
 * API (no sound files): short and punchy, pitched and filtered to sit over
 * the music without stabbing at it.
 *
 *   drop(delay)  a long whoosh rising into a big deep boom in a wide room, then
 *                air rushing away, on a drop (scheduled ahead from song time,
 *                so the boom lands on it)
 *   kick(delay)  the song's beat made bigger, under every beat of a gold
 *                section (strong on its drops, settling)
 *   step(m)      a rising chime when the multiplier goes up to m (2..10): the
 *                higher the step the higher and fuller, from x5 the full
 *                arpeggio with its sparkle (x6..x10: Cardio's and Sweaty's
 *                gold, core/camera/rules.ts, a little louder each)
 *   lost()       a soft two-note fall when a combo above x1 is lost
 *   gold()       a bright bell with a shimmer of high notes: a gold section's
 *                first hit, and a long run of gold hits in it
 *   sample()     all of them in a row (Options, to hear them)
 *
 * An ordinary Perfect has no sound: one on every beat would soon wear thin
 * and blur the ones that mean something.
 *
 * Browsers only let a page make sound after a click or key press. wake()
 * creates or resumes the audio context (the play screen calls it when a song
 * loads and starts; it also wakes on the next click or key press by itself).
 * Nothing here ever throws: with no audio, there is simply no sound. A sound
 * asked for while the context is not running, or the tab is hidden, is
 * skipped (not saved up to play all at once later), and cancel() silences
 * the ones scheduled ahead that have not started (pause, song end).
 *
 * Loaded with camera scoring (ui/camera/), so players without it never
 * download it.
 */

type Ctx = AudioContext;

/** Overall level (before the limiter). */
const MASTER = 0.8;
/** At most this many sounds at once; more are skipped. */
const MAX_VOICES = 10;
/** The same sound again within this long (s) is skipped (two players stepping up together). */
const REPEAT_GAP = 0.06;
/** The drop's whoosh starts this long before its boom (s), when it is asked for that far ahead. */
export const DROP_RISE = 1.8;

interface Voice {
  /** Its own gain into the master: silenced by cancel(). */
  gain: GainNode;
  start: number;
  end: number;
}

class Sfx {
  private ctx: Ctx | null = null;
  private out: AudioNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private shaper: Float32Array<ArrayBuffer> | null = null;
  private roomBuf: AudioBuffer | null = null;
  private voices: Voice[] = [];
  private last = new Map<string, number>();
  private failed = false;
  private listening = false;
  private readonly onGesture = () => {
    this.resume();
    if (this.ctx?.state === 'running') this.unlisten();
  };

  /** Create or resume the audio context. Best called from a click or key press; harmless anywhere. True when it can play now. */
  wake(): boolean {
    const ctx = this.context();
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      this.resume();
      // Not allowed yet (no click or key press so far): the next one wakes it.
      this.listen();
    }
    return ctx.state === 'running';
  }

  /** Let the audio device rest (leaving the play screen). wake() brings it back. */
  sleep(): void {
    this.cancel();
    this.unlisten();
    const ctx = this.ctx;
    if (ctx && ctx.state === 'running') ctx.suspend().catch(() => undefined);
  }

  /** Silence the sounds scheduled ahead that have not started yet (pause, song end, tab hidden). */
  cancel(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.voices = this.voices.filter((v) => {
      if (v.end <= now) return false;
      if (v.start > now + 0.005) {
        try {
          v.gain.gain.cancelScheduledValues(0);
          v.gain.gain.setValueAtTime(0, now);
          v.gain.disconnect();
        } catch {
          /* already gone */
        }
        return false;
      }
      return true;
    });
  }

  // --- the sounds ------------------------------------------------------------

  /**
   * The drop: a long whoosh rising for most of two seconds (air sweeping
   * upward across the speakers, a tone climbing under it) into a wide, deep
   * boom `delay` seconds from now that rings on in a big room, then the air
   * rushing away. With no time before the hit (delay near 0) it is the boom
   * and its tail alone.
   */
  drop(delay = 0): void {
    const v = this.voice('drop', delay, 3.6, DROP_RISE);
    if (!v) return;
    const { ctx, g, t } = v;
    const room = this.room(g);
    // The whoosh in: air swelling and sweeping upward, moving across the speakers, cut off by the hit.
    const rise = Math.min(DROP_RISE, Math.max(0, delay - 0.01));
    if (rise > 0.05) {
      const pan = this.panner(g, t - rise, rise, -0.7, 0.7);
      this.noise(pan, t - rise, 0.5, rise, 0.01, 'bandpass', 180, 6500, 0.8, true);
      this.noise(g, t - rise, 0.2, rise, 0.01, 'highpass', 1800, 10000, 0.7, true);
      this.noise(room, t - rise, 0.25, rise, 0.01, 'bandpass', 400, 4000, 0.6, true);
      // A tone climbing two octaves under the air: the pull toward the hit.
      this.riser(g, t - rise, rise, 110, 440, 0.07);
    }
    // The boom's body: a low sine sinking into the sub and ringing on, saturated so small speakers hear it too.
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92, t);
    sub.frequency.exponentialRampToValueAtTime(46, t + 0.25);
    sub.frequency.exponentialRampToValueAtTime(30, t + 2.2);
    const sat = ctx.createWaveShaper();
    sat.curve = this.softClip();
    const subGain = ctx.createGain();
    this.env(subGain.gain, t, 1, 0.012, 2.8);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    sub.connect(sat).connect(subGain).connect(lp).connect(g);
    sub.start(t);
    sub.stop(t + 3);
    // The hit: a wide burst of air (not a note), dry and into the room, with a low thud under it.
    this.noise(g, t, 0.6, 0.004, 0.5, 'lowpass', 2400, 140, 0.6);
    this.noise(room, t, 0.9, 0.004, 0.6, 'lowpass', 5000, 300, 0.6);
    this.noise(g, t, 0.2, 0.001, 0.09, 'highpass', 3500, 3500, 0.7);
    // The whoosh out: air rushing away across the speakers, falling and fading over two and a half seconds.
    const out = this.panner(g, t, 2.4, 0.6, -0.6);
    this.noise(out, t, 0.45, 0.03, 2.4, 'bandpass', 5200, 160, 0.8);
    this.noise(room, t + 0.05, 0.3, 0.05, 1.8, 'bandpass', 3000, 250, 0.7);
  }

  /**
   * The song's beat made bigger in a gold section: a soft low pulse
   * `delay` seconds from now, laid under the song's own. `level` 0..1 (full on
   * a drop, settling over the bars after it; gold.ts kickLevel).
   */
  kick(delay = 0, level = 1): void {
    const v = this.voice('kick', delay, 0.4);
    if (!v) return;
    const { ctx, g, t } = v;
    const k = Math.max(0, Math.min(1, level));
    // A soft low swell, no click and a slow start: it has no edge of its own
    // to land beside the song's drum, so being a few hundredths off is not heard.
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(78, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    const og = ctx.createGain();
    this.env(og.gain, t, 0.42 * k, 0.03, 0.24);
    o.connect(og).connect(g);
    o.start(t);
    o.stop(t + 0.35);
  }

  /** The multiplier went up to m (2..10): a quick rising chime, higher and fuller with each step. */
  step(m: number, delay = 0): void {
    const k = Math.max(2, Math.min(10, Math.round(m)));
    const v = this.voice('step', delay, 1.2);
    if (!v) return;
    const { g, t } = v;
    // E5 rising up the major pentatonic a step (a whole tone, then a fifth up for x5, ...); a major arpeggio, an octave on top from x5.
    const root = 659.25 * Math.pow(2, [0, 2, 4, 7, 9, 12, 14, 16, 19][k - 2] / 12);
    const notes = k >= 5 ? [0, 4, 7, 12] : k >= 3 ? [0, 4, 7] : [0, 7];
    // Louder a step up to x5, then only a little more (the high steps are higher, not much louder).
    const level = 0.16 + 0.025 * (Math.min(5, k) - 2) + 0.006 * Math.max(0, k - 5);
    notes.forEach((semi, i) => {
      const at = t + i * 0.055;
      const f = root * Math.pow(2, semi / 12);
      const lastNote = i === notes.length - 1;
      const decay = lastNote ? (k >= 5 ? 0.9 : 0.55) : 0.22;
      this.tone(g, 'sine', f, at, level, 0.004, decay);
      this.tone(g, 'sine', f * 2, at, level * 0.25, 0.004, decay * 0.5);
      this.tone(g, 'triangle', f * 3, at, level * 0.06, 0.003, decay * 0.3);
    });
    if (k >= 5) this.noise(g, t + notes.length * 0.055, 0.035, 0.005, 0.35, 'highpass', 7000, 7000, 0.7);
  }

  /** A combo above x1 was lost: two soft falling notes. */
  lost(delay = 0): void {
    const v = this.voice('lost', delay, 0.6);
    if (!v) return;
    const { ctx, g, t } = v;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1400;
    lp.connect(g);
    this.tone(lp, 'triangle', 370, t, 0.11, 0.008, 0.12);
    this.tone(lp, 'triangle', 294, t + 0.1, 0.11, 0.008, 0.32, 262);
  }

  /** A gold hit worth ringing (a section's first, a long run): a bright bell and a shimmer of high notes. */
  gold(delay = 0): void {
    const v = this.voice('gold', delay, 1.2);
    if (!v) return;
    const { ctx, g, t } = v;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000;
    lp.connect(g);
    // The bell (E6, with a bell's out-of-tune overtone).
    this.tone(lp, 'sine', 1318.5, t, 0.17, 0.003, 0.75);
    this.tone(lp, 'sine', 2637, t, 0.05, 0.003, 0.4);
    this.tone(lp, 'sine', 1318.5 * 2.76, t, 0.025, 0.002, 0.22);
    // The shimmer: high notes one after another, each a little out of tune.
    [2093, 2637, 3136, 3951, 4186].forEach((f, i) => {
      const cents = (Math.random() - 0.5) * 14;
      this.tone(lp, 'sine', f * Math.pow(2, cents / 1200), t + 0.03 + i * 0.03, 0.04, 0.004, 0.35);
    });
    // A little sparkle of air on the attack.
    this.noise(lp, t, 0.05, 0.002, 0.16, 'highpass', 6000, 6000, 0.7);
  }

  /** Every sound once, in a row (Options). */
  sample(): void {
    if (!this.wake()) {
      // Allowed only now (this click): give the context a moment to start.
      const ctx = this.ctx;
      if (!ctx) return;
      void ctx.resume().then(
        () => this.sampleNow(),
        () => undefined,
      );
      return;
    }
    this.sampleNow();
  }

  private sampleNow(): void {
    this.cancel();
    this.drop(DROP_RISE + 0.1);
    for (let i = 1; i <= 8; i++) this.kick(DROP_RISE + 0.1 + i * 0.47, 1 - i / 10);
    [2, 3, 4, 5].forEach((m, i) => this.step(m, 7 + i * 0.6));
    this.gold(10);
    this.lost(11.2);
  }

  // --- building blocks -------------------------------------------------------

  /** The audio context and its output chain (a gentle limiter), made on first use; null without Web Audio. */
  private context(): Ctx | null {
    if (this.ctx || this.failed) return this.ctx;
    try {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) throw new Error('no Web Audio');
      const ctx = new C({ latencyHint: 'interactive' });
      const master = ctx.createGain();
      master.gain.value = MASTER;
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -12;
      lim.knee.value = 6;
      lim.ratio.value = 6;
      lim.attack.value = 0.003;
      lim.release.value = 0.2;
      master.connect(lim).connect(ctx.destination);
      this.ctx = ctx;
      this.out = master;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.cancel();
      });
    } catch {
      this.failed = true;
    }
    return this.ctx;
  }

  private resume(): void {
    const ctx = this.ctx;
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => undefined);
  }

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, this.onGesture, { capture: true, passive: true });
  }

  private unlisten(): void {
    if (!this.listening) return;
    this.listening = false;
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.removeEventListener(ev, this.onGesture, { capture: true });
  }

  /**
   * A new sound `delay` s from now lasting `length` s, through its own gain,
   * or null when it shouldn't play: no running context, the tab
   * hidden, too many at once or the same one just played. `lead`: how long
   * before its moment it may start (the drop's rise).
   */
  private voice(name: string, delay: number, length: number, lead = 0): { ctx: Ctx; g: GainNode; t: number } | null {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return null;
    const ctx = this.ctx;
    const out = this.out;
    if (!ctx || !out || ctx.state !== 'running') return null;
    try {
      const now = ctx.currentTime;
      const t = now + Math.max(0, delay) + 0.005;
      this.voices = this.voices.filter((v) => v.end > now);
      if (this.voices.length >= MAX_VOICES) return null;
      const prev = this.last.get(name);
      if (prev !== undefined && Math.abs(t - prev) < REPEAT_GAP) return null;
      this.last.set(name, t);
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(out);
      this.voices.push({ gain: g, start: t - Math.min(lead, Math.max(0, delay)), end: t + length });
      // Let it go once done.
      const off = setTimeout(() => g.disconnect(), (t - now + length + 0.2) * 1000);
      (off as { unref?: () => void }).unref?.();
      return { ctx, g, t };
    } catch {
      return null;
    }
  }

  /** An attack-then-fall envelope on a gain (exponential, so it fades out smoothly). */
  private env(p: AudioParam, t: number, peak: number, attack: number, decay: number): void {
    p.setValueAtTime(0.0001, t);
    p.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  /** One note: an oscillator at `freq` (gliding to `to` over the note when given) with an envelope. */
  private tone(dest: AudioNode, type: OscillatorType, freq: number, t: number, peak: number, attack: number, decay: number, to?: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + attack + decay * 0.6);
    const g = ctx.createGain();
    this.env(g.gain, t, peak, attack, decay);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  /**
   * Filtered noise: a rush of air with its filter moving from f0 to f1.
   * `swell`: fading in over the whole length instead (a rise into a hit).
   */
  private noise(dest: AudioNode, t: number, peak: number, attack: number, decay: number, type: BiquadFilterType, f0: number, f1: number, q: number, swell = false): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true; // the buffer is a second long; some rushes of air are longer
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    const g = ctx.createGain();
    if (swell) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + decay);
      g.gain.linearRampToValueAtTime(0, t + decay + 0.02);
    } else this.env(g.gain, t, peak, attack, decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t);
    src.stop(t + attack + decay + 0.05);
  }

  /** A tone gliding from f0 to f1 over `length` s, swelling in and cut at the end (the pull into a hit). */
  private riser(dest: AudioNode, t: number, length: number, f0: number, f1: number, peak: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + length);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(300, t);
    lp.frequency.exponentialRampToValueAtTime(2400, t + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + length);
    g.gain.linearRampToValueAtTime(0, t + length + 0.02);
    o.connect(lp).connect(g).connect(dest);
    o.start(t);
    o.stop(t + length + 0.05);
  }

  /** A stage moving from one side to the other (-1 left .. 1 right) over `length` s, into `dest`; `dest` itself where panning isn't there. */
  private panner(dest: AudioNode, t: number, length: number, from: number, to: number): AudioNode {
    const ctx = this.ctx!;
    if (typeof ctx.createStereoPanner !== 'function') return dest;
    const p = ctx.createStereoPanner();
    p.pan.setValueAtTime(from, t);
    p.pan.linearRampToValueAtTime(to, t + length);
    p.connect(dest);
    return p;
  }

  /** A big room to send a sound into (its echo goes on to `dest`): what makes a hit a boom and not a bump. */
  private room(dest: AudioNode): AudioNode {
    const ctx = this.ctx!;
    const conv = ctx.createConvolver();
    if (!this.roomBuf || this.roomBuf.sampleRate !== ctx.sampleRate) {
      // The room's echo: 2.8 s of noise dying away, different in each ear (wide).
      const n = Math.floor(ctx.sampleRate * 2.8);
      const b = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = b.getChannelData(ch);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6);
      }
      this.roomBuf = b;
    }
    conv.buffer = this.roomBuf;
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    conv.connect(wet).connect(dest);
    return conv;
  }

  /** A second of white noise, made once. */
  private noiseBuffer(): AudioBuffer {
    const ctx = this.ctx!;
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = b;
    return b;
  }

  /** A gentle saturation curve (adds the overtones that let a sub-bass be heard on small speakers). */
  private softClip(): Float32Array<ArrayBuffer> {
    if (this.shaper) return this.shaper;
    const n = 1024, c = new Float32Array(n), drive = 2.2;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(x * drive) / Math.tanh(drive);
    }
    this.shaper = c;
    return c;
  }
}

/** The one sound-effects player (one audio context for the page). */
export const sfx = new Sfx();
