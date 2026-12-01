/**
 * Camera scoring's pose tracker, off the main thread: MediaPipe's Pose
 * Landmarker finds up to two people in camera frames, with the lite or the
 * full model (core/camera/tierPicker.ts chooses; a change of model is a new
 * worker, built while this one keeps tracking: ui/camera/tracker.ts).
 *
 * Everything it needs is served by this site (the wasm runtime from the npm
 * package, the models from src/assets, each fetched only when a worker uses
 * it): nothing is fetched from anywhere else, and the frames never leave
 * this worker (each is closed once read).
 *
 * Messages in:  { type: 'init', numPoses, tier?, strict? } | { type: 'frame', bitmap, ts } | { type: 'frame', frame, w, h, ts }
 *               (a VideoFrame, scaled here to w × h) | { type: 'poses', numPoses }
 * Messages out: { type: 'ready', delegate, tier } | { type: 'error', message } |
 *               { type: 'result', ts, n, data, world?, ms?, error?, errors?, rebuilds? } with data = n × 33 × (x, y, visibility)
 *               and world = n × 33 × (x, y, z): the tracker's 3D estimate (world landmarks, metres, hip-centred;
 *               NaN where it gave none; core/camera/poseFilter.ts uses it to catch left / right swaps); ms = the
 *               model's time for the frame (what tierPicker measures).
 * A tier that can't be loaded falls back to lite, unless `strict` (then 'error').
 *
 * Every frame gets a result (the page sends the next frame only then). A
 * frame the tracker fails on comes back empty with `error`; after a run of
 * failures (core/camera/health.ts) the tracker is rebuilt, so a tracker that
 * broke (its GPU context lost, say) doesn't leave the player's shape gone
 * for the rest of the song.
 */

/// <reference lib="webworker" />

import { PoseLandmarker } from '@mediapipe/tasks-vision';
import wasmLoader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmBinary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
// Both from Google's MediaPipe model store, float16 "latest" (the lite file is byte-identical to its download):
// https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task (5.8 MB)
// https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task (9.4 MB)
// (The heavy model, 30.7 MB, was measured and is no better than full for a player far from the camera: not shipped.)
import liteUrl from '../assets/pose_landmarker_lite.task?url';
import fullUrl from '../assets/pose_landmarker_full.task?url';
import { ErrorStreak } from '../core/camera/health';
import type { Tier } from '../core/camera/tierPicker';

type In =
  | { type: 'init'; numPoses: number; tier?: Tier; strict?: boolean }
  | { type: 'frame'; bitmap: ImageBitmap; ts: number }
  | { type: 'frame'; frame: VideoFrame; w: number; h: number; ts: number }
  | { type: 'poses'; numPoses: number };

const MODEL_URL: Record<Tier, string> = { lite: liteUrl, full: fullUrl };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let landmarker: PoseLandmarker | null = null;
let tier: Tier = 'lite';
let lastTs = 0;
let numPoses = 1;
let delegate: 'GPU' | 'CPU' = 'GPU';
let rebuilding = false;
const errors = new ErrorStreak();

const abs = (u: string) => new URL(u, ctx.location.href).href;

/**
 * The GPU is software-rendered (no usable graphics chip: SwiftShader, llvmpipe): then MediaPipe's CPU path is
 * the faster one (measured, lite model: 65-70 ms a frame on SwiftShader, 21 ms on the CPU).
 */
function softwareGpu(): boolean {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext | null;
    if (!gl) return false;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

async function create(t: Tier, numPoses: number, delegate: 'GPU' | 'CPU'): Promise<PoseLandmarker> {
  // (VIDEO mode keeps tracking state between frames; a rebuilt tracker starts afresh.)
  // The wasm loader is a module, imported once per worker, and MediaPipe clears the factory it sets after the
  // first tracker: without putting it back a second tracker (a rebuild) fails ("ModuleFactory not set").
  const loader = (await import(/* @vite-ignore */ abs(wasmLoader))) as { default?: unknown };
  if (loader.default) (self as unknown as { ModuleFactory?: unknown }).ModuleFactory = loader.default;
  return PoseLandmarker.createFromOptions(
    { wasmLoaderPath: abs(wasmLoader), wasmBinaryPath: abs(wasmBinary) },
    {
      baseOptions: { modelAssetPath: abs(MODEL_URL[t]), delegate },
      runningMode: 'VIDEO',
      numPoses,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    },
  );
}

/** Make a tracker of model `t` the way this worker runs (the CPU if the GPU won't). */
async function createAny(t: Tier): Promise<PoseLandmarker> {
  try {
    return await create(t, numPoses, delegate);
  } catch (err) {
    if (delegate === 'CPU') throw err;
    const lm = await create(t, numPoses, 'CPU');
    delegate = 'CPU';
    return lm;
  }
}

/** Throw the tracker away and make a new one (the same way it was made; the CPU if the GPU won't). */
async function rebuild(): Promise<void> {
  rebuilding = true;
  const old = landmarker;
  landmarker = null;
  try {
    old?.close();
  } catch {
    /* already broken */
  }
  try {
    landmarker = await createAny(tier);
  } catch (err) {
    console.warn('Pose tracker rebuild failed', err);
  }
  lastTs = 0;
  rebuilding = false;
}

ctx.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      numPoses = m.numPoses;
      delegate = softwareGpu() ? 'CPU' : 'GPU';
      tier = m.tier ?? 'lite';
      try {
        landmarker = await createAny(tier);
      } catch (err) {
        // (A remembered model that can't be had now: lite, which the app always has.)
        if (tier === 'lite' || m.strict) throw err;
        console.warn('Pose model failed; using lite', err);
        tier = 'lite';
        landmarker = await createAny(tier);
      }
      ctx.postMessage({ type: 'ready', delegate, tier });
    } catch (err) {
      ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (m.type === 'poses') {
    numPoses = m.numPoses;
    try {
      await landmarker?.setOptions({ numPoses: m.numPoses });
    } catch (err) {
      console.warn('Pose tracker options failed', err);
    }
    return;
  }
  if (m.type === 'frame') {
    let bm: ImageBitmap | null = null;
    try {
      if ('frame' in m) {
        // A camera frame as it came (the page doesn't copy it): scaled here, as the page would have.
        try {
          bm = await createImageBitmap(m.frame, { resizeWidth: m.w, resizeHeight: m.h, resizeQuality: 'low' });
        } finally {
          m.frame.close();
        }
      } else bm = m.bitmap;
      if (!landmarker) {
        // Being rebuilt: an empty result, so the page keeps sending frames.
        ctx.postMessage({ type: 'result', ts: m.ts, n: 0, data: new Float32Array(0), error: rebuilding ? 'rebuilding' : 'no tracker' });
        return;
      }
      // detectForVideo needs strictly increasing timestamps.
      const ts = Math.max(lastTs + 1, Math.round(m.ts));
      lastTs = ts;
      const t0 = performance.now();
      const r = landmarker.detectForVideo(bm, ts);
      const ms = performance.now() - t0;
      const people = r.landmarks;
      const data = new Float32Array(people.length * 33 * 3);
      const world = new Float32Array(people.length * 33 * 3).fill(NaN);
      people.forEach((lm, i) => {
        const wl = r.worldLandmarks?.[i];
        for (let k = 0; k < 33 && k < lm.length; k++) {
          const o = (i * 33 + k) * 3;
          data[o] = lm[k].x;
          data[o + 1] = lm[k].y;
          data[o + 2] = lm[k].visibility ?? 0;
          if (wl && wl[k]) {
            world[o] = wl[k].x;
            world[o + 1] = wl[k].y;
            world[o + 2] = wl[k].z;
          }
        }
      });
      errors.ok();
      ctx.postMessage({ type: 'result', ts: m.ts, n: people.length, data, world, ms }, [data.buffer, world.buffer]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const again = errors.fail(message, performance.now());
      ctx.postMessage({ type: 'result', ts: m.ts, n: 0, data: new Float32Array(0), error: message, errors: errors.total, rebuilds: errors.rebuilds });
      if (again) void rebuild();
    } finally {
      bm?.close();
    }
  }
};
