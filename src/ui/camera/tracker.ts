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
    const my = this.gen;
    const fw = Math.min(FRAME_W, v.videoWidth);
    const fh = Math.round((fw * v.videoHeight) / v.videoWidth);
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
        if (my !== this.gen || !this.worker) {
          bm.close();
          this.busy = false;
          return;
        }
        this.worker.postMessage({ type: 'frame', bitmap: bm, ts: now }, [bm]);
      },
      () => {
        this.busy = false;
      },
    );
  }

  private load(players: 1 | 2): Promise<string> {
    if (this.ready) {
      if (players !== this.numPoses) {
        this.numPoses = players;
        this.worker?.postMessage({ type: 'poses', numPoses: players });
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
        const m = e.data as { type: string; delegate?: string; message?: string; n?: number; data?: Float32Array; error?: string; rebuilds?: number };
        if (m.type === 'ready') {
          clearTimeout(timer);
          resolve(m.delegate ?? 'CPU');
        } else if (m.type === 'error') {
          clearTimeout(timer);
          reject(new CameraError('model', m.message));
        } else if (m.type === 'result') {
          this.busy = false;
          this.countFps();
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
          this.onResult({ tag: this.pendingTag, people: peopleOf(m.n ?? 0, m.data ?? new Float32Array(0), aspect), aspect });
        }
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
    w.postMessage({ type: 'init', numPoses: players });
    return this.ready;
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

/** The worker's flat result -> one Body2D per person. */
export function peopleOf(n: number, data: Float32Array, aspect: number): Body2D[] {
  const out: Body2D[] = [];
  const lm: Landmark[] = Array.from({ length: NUM_LANDMARKS }, () => ({ x: 0, y: 0, visibility: 0 }));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < NUM_LANDMARKS; k++) {
      const o = (i * NUM_LANDMARKS + k) * 3;
      lm[k].x = data[o];
      lm[k].y = data[o + 1];
      lm[k].visibility = data[o + 2];
    }
    out.push(bodyFromLandmarks(lm, aspect));
  }
  return out;
}
