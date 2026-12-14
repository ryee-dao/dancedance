/**
 * Camera scoring's eyes: the front camera and the pose tracker worker
 * (workers/pose.worker.ts).
 *
 * Privacy: the camera picture is never shown, recorded or sent anywhere.
 * Frames go from a video element that is never put on the page to the
 * worker on this device, which keeps only the joint positions it finds and
 * closes each frame. stop() releases the camera (the browser's camera light
 * goes off); the worker (with the model loaded) stays for the next song.
 */

import { bodyFromLandmarks, NUM_LANDMARKS, type Body2D, type Landmark } from '../../core/camera/body';
import { REPLY_TIMEOUT_MS } from '../../core/camera/health';
import type { TrackedBody } from '../../core/camera/poseFilter';
import { TierPicker, networkCap, parseTier, tierIndex, type Tier } from '../../core/camera/tierPicker';
import { store } from '../../store';
import { cameraSupported } from './support';

export type CameraFailure = 'unsupported' | 'denied' | 'no-camera' | 'busy' | 'model';

export class CameraError extends Error {
  constructor(readonly kind: CameraFailure, message?: string) {
    super(message ?? kind);
  }
}

/** The notice shown when camera scoring can't run for a song. */
export function failureText(kind: CameraFailure): string {
  switch (kind) {
    case 'denied':
      return 'Camera scoring is off for this song: the camera is not allowed. You can allow it in the browser’s site settings.';
    case 'no-camera':
      return 'Camera scoring is off for this song: no camera was found.';
    case 'busy':
      return 'Camera scoring is off for this song: another app is using the camera.';
    case 'model':
      return 'Camera scoring is off for this song: the body tracker could not start on this device.';
    default:
      return 'Camera scoring is off for this song: this browser has no camera access.';
  }
}

/** Frames per second sent to the tracker at most. */
const MAX_FPS = 30;
/**
 * While the page misses frames (its frame interval, averaged, over SLOW_FRAME_MS) the tracker gets at most
 * SLOW_FPS frames a second, back to MAX_FPS once frames are on time again (under FAST_FRAME_MS): the dancer
 * needs every frame, scoring far fewer (a beat's window holds several results even at SLOW_FPS).
 */
const SLOW_FPS = 12;
const SLOW_FRAME_MS = 22;
const FAST_FRAME_MS = 18;
/** Width frames are scaled to before tracking (the model looks at 256 px). */
const FRAME_W = 320;
/** The model loads within this, or the tracker counts as failed. */
const MODEL_TIMEOUT_MS = 60_000;

type WorkerMsg = { type: string; delegate?: string; message?: string; tier?: string; n?: number; data?: Float32Array; world?: Float32Array; ms?: number; error?: string; rebuilds?: number };

/** A worker with another model, being built while the current one tracks, then tried beside it. */
interface NextWorker {
  w: Worker;
  tier: Tier;
  ready: boolean;
  busy: boolean;
  sentAt: number;
  tries: number;
  timer: ReturnType<typeof setTimeout>;
}
/** A new model takes over once it finds the people the current one does, or after this many frames side by side. */
const SWAP_TRIES = 15;

export interface TrackResult {
  /** The tag given to pump() for the frame (the song time it was taken at). */
  tag: number;
  people: Body2D[];
  /** Frame width / height. */
  aspect: number;
}

export class PoseTracker {
  private worker: Worker | null = null;
  private ready: Promise<string> | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private busy = false;
  private sentAt = 0;
  private fresh = true;
  private pendingTag = 0;
  private numPoses = 1;
  private gen = 0;
  private playTriedAt = 0;
  /** Frames go to the worker as VideoFrames (scaled there); else as ImageBitmaps scaled here. */
  private videoFrames = typeof VideoFrame !== 'undefined';
  private pumpedAt = 0;
  private frameMs = 16.7;
  /** The page is missing frames: the tracker gets fewer (SLOW_FPS; diagnostics). */
  slow = false;
  /** Which way the tracker runs ('GPU' / 'CPU'), once loaded. */
  delegate = '';
  /** Tracked frames per second (diagnostics). */
  fps = 0;
  /** Frames the tracker failed on, tracker rebuilds, frames that got no reply, and the last error (diagnostics). */
  errors = 0;
  rebuilds = 0;
  timeouts = 0;
  lastError = '';
  /** The camera stopped by itself (unplugged, taken by another app, the system ended it): the owner may start it again. */
  onLost: (() => void) | null = null;
  private fpsN = 0;
  private fpsAt = 0;
  onResult: ((r: TrackResult) => void) | null = null;
  /**
   * Which pose model: a fixed tier, or 'auto' (core/camera/tierPicker.ts measures this device and picks; the
   * choice is remembered per device). Always the full model: lite shivers and swaps sides when the player
   * moves, and a slow device is helped by lighter graphics (core/coach/quality.ts), not a weaker tracker.
   * Set before start().
   */
  tierMode: 'auto' | Tier = 'full';
  /** The fixed tier couldn't be loaded (the worker fell back to lite): don't try again this session. */
  private fixedFailed = false;
  /** A step up to a better model may happen now (the owner says no while a song plays: a new model takes a moment to build). */
  upgradeOk = true;
  /** The model running now. */
  tier: Tier = 'lite';
  /** The model being switched to, if any. */
  switching: Tier | null = null;
  /** The model's time per frame, eased (ms; diagnostics). */
  inferMs = NaN;
  /** Model changes this session, latest last (diagnostics): 'up full 4.2s', 'down lite 31.0s', 'failed full ...'. */
  readonly tierLog: string[] = [];
  private picker: TierPicker | null = null;
  private next: NextWorker | null = null;
  /** People in the current model's latest result. */
  private lastN = 0;
  private bornAt = performance.now();

  /** Load the tracker (once) and turn the camera on. Rejects with a CameraError. */
  async start(players: 1 | 2): Promise<void> {
    if (!cameraSupported()) throw new CameraError('unsupported');
    const my = ++this.gen;
    const model = this.load(players);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
        audio: false,
      });
    } catch (err) {
      const name = (err as { name?: string })?.name ?? '';
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new CameraError('denied');
      if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CameraError('no-camera');
      if (name === 'NotReadableError' || name === 'AbortError') throw new CameraError('busy');
      throw new CameraError('no-camera', String(err));
    }
    if (my !== this.gen) {
      // Stopped while the browser was asking.
      for (const t of stream.getTracks()) t.stop();
      throw new CameraError('busy', 'stopped');
    }
    this.stream = stream;
    for (const t of stream.getVideoTracks()) {
      t.addEventListener('ended', () => {
        if (my !== this.gen || this.stream !== stream) return;
        console.warn('Camera stopped by itself; restarting it');
        this.stop();
        this.onLost?.();
      });
    }
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.srcObject = stream;
    this.video = v;
    const rvfc = (v as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
    if (rvfc) {
      const onFrame = () => {
        this.fresh = true;
        if (this.video === v) rvfc.call(v, onFrame);
      };
      rvfc.call(v, onFrame);
    }
    try {
      await v.play();
    } catch {
      /* muted inline video plays without a gesture; if not, frames still arrive once it does */
    }
    try {
      this.delegate = await model;
    } catch (err) {
      this.stop();
      throw err instanceof CameraError ? err : new CameraError('model', String(err));
    }
    if (my !== this.gen) throw new CameraError('busy', 'stopped');
    // (A fresh camera: measure afresh.)
    this.picker?.restart(performance.now());
  }

  /** The camera is on and the tracker loaded. */
  get running(): boolean {
    return !!this.stream && !!this.delegate;
  }

  /** Release the camera (tracks stopped). The loaded tracker is kept. */
  stop(): void {
    this.gen++;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
    }
    this.video = null;
    this.busy = false;
  }

  /** Release everything. */
  dispose(): void {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.dropNext();
    this.onResult = null;
  }

  /** Called every animation frame: hands the next camera frame to the tracker when it is free. `tag` comes back with its result. */
  pump(tag: number): void {
    const v = this.video;
    const w = this.worker;
    const now = performance.now();
    const d = now - this.pumpedAt;
    this.pumpedAt = now;
    if (d > 0 && d < 250) this.frameMs += (d - this.frameMs) * 0.05;
    if (this.frameMs > SLOW_FRAME_MS) this.slow = true;
    else if (this.frameMs < FAST_FRAME_MS) this.slow = false;
    if (this.busy && now - this.sentAt > REPLY_TIMEOUT_MS) {
      // A frame that never came back (it was lost on the way): send the next one rather than wait for ever.
      this.busy = false;
      this.timeouts++;
    }
    // The browser may pause a video that is not on the page (power saving): play it again, or no new frames come.
    if (v && v.paused && this.stream && now - this.playTriedAt > 1000) {
      this.playTriedAt = now;
      v.play().catch(() => {});
    }
    if (!v || !w || !this.delegate || this.busy || v.readyState < 2 || !v.videoWidth) return;
    if (now - this.sentAt < 1000 / (this.slow ? SLOW_FPS : MAX_FPS) || !this.fresh) return;
    this.sentAt = now;
    this.fresh = !('requestVideoFrameCallback' in v);
    this.busy = true;
    this.pendingTag = tag;
    const fw = Math.min(FRAME_W, v.videoWidth);
    const fh = Math.round((fw * v.videoHeight) / v.videoWidth);
    this.send(w, v, fw, fh, now, () => {
      this.busy = false;
    });
    // A model being switched to sees the same frames, until it takes over.
    const nx = this.next;
    if (nx && nx.ready && !nx.busy) {
      nx.busy = true;
      nx.sentAt = now;
      this.send(nx.w, v, fw, fh, now, () => {
        nx.busy = false;
      });
    }
  }

  /** Hand the video's current frame to worker `w` (`failed` if it couldn't be). */
  private send(w: Worker, v: HTMLVideoElement, fw: number, fh: number, now: number, failed: () => void): void {
    const my = this.gen;
    // Where the browser has VideoFrame: hand the frame over as it is (no copy on this thread) and let the
    // worker scale it. Scaling here with createImageBitmap takes ~1 ms of the page's frame (3-4 ms on a slow CPU).
    if (this.videoFrames) {
      try {
        const frame = new VideoFrame(v);
        w.postMessage({ type: 'frame', frame, w: fw, h: fh, ts: now }, [frame]);
        return;
      } catch {
        this.videoFrames = false; // (e.g. no frame decoded yet) the bitmap way from now on
      }
    }
    createImageBitmap(v, { resizeWidth: fw, resizeHeight: fh, resizeQuality: 'low' }).then(
      (bm) => {
        if (my !== this.gen || (w !== this.worker && w !== this.next?.w)) {
          bm.close();
          failed();
          return;
        }
        w.postMessage({ type: 'frame', bitmap: bm, ts: now }, [bm]);
      },
      failed,
    );
  }

  private load(players: 1 | 2): Promise<string> {
    if (this.ready) {
      if (players !== this.numPoses) {
        this.numPoses = players;
        this.worker?.postMessage({ type: 'poses', numPoses: players });
        this.next?.w.postMessage({ type: 'poses', numPoses: players });
        // Two players cost more: measure the mode actually played.
        this.picker?.restart(performance.now());
      }
      return this.ready;
    }
    this.numPoses = players;
    const w = new Worker(new URL('../../workers/pose.worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    this.ready = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new CameraError('model', 'timeout')), MODEL_TIMEOUT_MS);
      w.onerror = (e) => {
        clearTimeout(timer);
        reject(new CameraError('model', e.message));
      };
      w.onmessage = (e: MessageEvent) => {
        const m = e.data as WorkerMsg;
        if (m.type === 'ready') {
          clearTimeout(timer);
          this.tier = parseTier(m.tier) ?? 'lite';
          this.picker = new TierPicker(this.tier, this.cap(), performance.now(), m.delegate === 'CPU' ? 'CPU' : 'GPU');
          resolve(m.delegate ?? 'CPU');
        } else if (m.type === 'error') {
          clearTimeout(timer);
          reject(new CameraError('model', m.message));
        } else this.onMain(m);
      };
    });
    // A failed load can be tried again next song.
    this.ready.catch(() => {
      if (this.worker === w) {
        w.terminate();
        this.worker = null;
        this.ready = null;
      }
    });
    w.postMessage({ type: 'init', numPoses: players, tier: this.startTier() });
    return this.ready;
  }

  /** A result from the current worker. */
  private onMain(m: WorkerMsg): void {
    if (m.type !== 'result') return;
    this.busy = false;
    this.countFps();
    this.lastN = m.n ?? 0;
    if (typeof m.ms === 'number' && Number.isFinite(m.ms)) this.measured(m.ms);
    if (m.error) {
      if (!this.errors) console.warn('Pose tracker error', m.error);
      this.errors++;
      this.lastError = m.error;
    }
    if (m.rebuilds !== undefined && m.rebuilds > this.rebuilds) {
      console.warn('Pose tracker rebuilt after repeated errors', m.error);
      this.rebuilds = m.rebuilds;
    }
    const v = this.video;
    if (!v || !this.onResult) return;
    const aspect = v.videoWidth / Math.max(1, v.videoHeight) || 4 / 3;
    this.onResult({ tag: this.pendingTag, people: peopleOf(m.n ?? 0, m.data ?? new Float32Array(0), aspect, m.world), aspect });
  }

  /** Start a worker with model `tier` beside the current one (it takes over once it tracks). */
  private startNext(tier: Tier): void {
    this.dropNext();
    this.switching = tier;
    const w = new Worker(new URL('../../workers/pose.worker.ts', import.meta.url), { type: 'module' });
    const nx: NextWorker = { w, tier, ready: false, busy: false, sentAt: 0, tries: 0, timer: setTimeout(() => fail('timeout'), MODEL_TIMEOUT_MS) };
    const fail = (why: string) => {
      if (this.next !== nx) return;
      this.dropNext();
      this.onTier(tier, false, why);
    };
    w.onerror = (e) => fail(e.message || 'worker error');
    w.onmessage = (e: MessageEvent) => {
      const m = e.data as WorkerMsg;
      if (this.next !== nx) return;
      if (m.type === 'ready') {
        clearTimeout(nx.timer);
        nx.ready = true;
      } else if (m.type === 'error') fail(m.message ?? 'error');
      else if (m.type === 'result') {
        nx.busy = false;
        if (m.error) return;
        nx.tries++;
        // It sees the people the current model does (or has had its chance): it takes over.
        if ((m.n ?? 0) >= this.lastN || nx.tries >= SWAP_TRIES) this.promote(nx);
      }
    };
    this.next = nx;
    // strict: a model that can't be had is a failure here, not a quiet lite.
    w.postMessage({ type: 'init', numPoses: this.numPoses, tier, strict: true });
  }

  private promote(nx: NextWorker): void {
    const old = this.worker;
    this.next = null;
    this.worker = nx.w;
    nx.w.onmessage = (e: MessageEvent) => {
      if (this.worker === nx.w) this.onMain(e.data as WorkerMsg);
    };
    nx.w.onerror = null;
    old?.terminate();
    // (The old worker's frame in flight is gone with it.)
    this.busy = false;
    this.onTier(nx.tier, true);
  }

  private dropNext(): void {
    const nx = this.next;
    if (!nx) return;
    this.next = null;
    clearTimeout(nx.timer);
    nx.w.terminate();
    this.switching = null;
  }

  /** The highest model allowed: a fixed choice, or what the network allows downloading. */
  private cap(): Tier {
    if (this.tierMode !== 'auto') return this.tierMode;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const remembered = parseTier(store.cameraTier());
    const net = networkCap(conn);
    // (A model this device already settled on was downloaded before.)
    return remembered && tierIndex(remembered) > tierIndex(net) ? remembered : net;
  }

  /** The model to start on: never one that delays the start beyond what this device has used before. */
  private startTier(): Tier {
    if (this.tierMode !== 'auto') return this.tierMode;
    const remembered = parseTier(store.cameraTier()) ?? 'lite';
    return tierIndex(remembered) <= tierIndex(this.cap()) ? remembered : 'lite';
  }

  /** The model's time for a frame came back: measure, and change model when the picker says so. */
  private measured(ms: number): void {
    const now = performance.now();
    this.inferMs = Number.isFinite(this.inferMs) ? this.inferMs + (ms - this.inferMs) * 0.1 : ms;
    const p = this.picker;
    if (!p || this.switching) return;
    p.sample(now, ms, this.frameMs, this.slow);
    const want = this.tierMode === 'auto' ? p.want(now) : this.tierMode;
    if (this.tierMode === 'auto' && p.settled && want === this.tier && store.cameraTier() !== this.tier) store.setCameraTier(this.tier);
    if (want === this.tier || (this.tierMode !== 'auto' && this.fixedFailed)) return;
    const up = tierIndex(want) > tierIndex(this.tier);
    if (up && !this.upgradeOk) return;
    this.startNext(want);
  }

  /** The model changed (ok: the new worker took over) or couldn't. */
  private onTier(tier: Tier, ok: boolean, message?: string): void {
    const now = performance.now();
    const at = ((now - this.bornAt) / 1000).toFixed(1) + 's';
    this.switching = null;
    if (ok) {
      const down = tierIndex(tier) < tierIndex(this.tier);
      this.tierLog.push(`${down ? 'down' : 'up'} ${tier} ${at}`);
      this.tier = tier;
      this.picker?.switched(tier, now);
      // A step down is remembered at once (a busy machine shouldn't start on the dearer model next time); a step up once it has held a window.
      if (down && this.tierMode === 'auto') store.setCameraTier(tier);
    } else {
      console.warn('Pose model change failed; staying on', this.tier, message);
      this.tierLog.push(`failed ${tier} ${at}`);
      this.picker?.failed(tier, now);
      this.fixedFailed = true;
    }
    if (this.tierLog.length > 8) this.tierLog.shift();
  }

  private countFps(): void {
    const now = performance.now();
    this.fpsN++;
    if (now - this.fpsAt >= 1000) {
      this.fps = (this.fpsN * 1000) / (now - this.fpsAt || 1);
      this.fpsN = 0;
      this.fpsAt = now;
    }
  }
}

/** The worker's flat result -> one Body2D per person (with the tracker's 3D estimate, `world`, when it sent one). */
export function peopleOf(n: number, data: Float32Array, aspect: number, world?: Float32Array): TrackedBody[] {
  const out: TrackedBody[] = [];
  const lm: Landmark[] = Array.from({ length: NUM_LANDMARKS }, () => ({ x: 0, y: 0, visibility: 0 }));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < NUM_LANDMARKS; k++) {
      const o = (i * NUM_LANDMARKS + k) * 3;
      lm[k].x = data[o];
      lm[k].y = data[o + 1];
      lm[k].visibility = data[o + 2];
    }
    const b: TrackedBody = bodyFromLandmarks(lm, aspect);
    const w = NUM_LANDMARKS * 3;
    if (world && world.length >= (i + 1) * w) b.world = world.slice(i * w, (i + 1) * w);
    out.push(b);
  }
  return out;
}
