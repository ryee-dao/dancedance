/**
 * Camera scoring's pose tracker, off the main thread: MediaPipe's Pose
 * Landmarker (lite model) finds up to two people in camera frames.
 *
 * Everything it needs is served by this site (the wasm runtime from the npm
 * package, the model from src/assets): nothing is fetched from anywhere
 * else, and the frames never leave this worker (each is closed once read).
 *
 * Messages in:  { type: 'init', numPoses } | { type: 'frame', bitmap, ts } | { type: 'frame', frame, w, h, ts }
 *               (a VideoFrame, scaled here to w × h) | { type: 'poses', numPoses }
 * Messages out: { type: 'ready', delegate } | { type: 'error', message } |
 *               { type: 'result', ts, n, data, error?, errors?, rebuilds? } with data = n × 33 × (x, y, visibility)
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
import modelUrl from '../assets/pose_landmarker_lite.task?url';
import { ErrorStreak } from '../core/camera/health';

type In =
  | { type: 'init'; numPoses: number }
  | { type: 'frame'; bitmap: ImageBitmap; ts: number }
  | { type: 'frame'; frame: VideoFrame; w: number; h: number; ts: number }
  | { type: 'poses'; numPoses: number };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let landmarker: PoseLandmarker | null = null;
let lastTs = 0;
let numPoses = 1;
let delegate: 'GPU' | 'CPU' = 'GPU';
let rebuilding = false;
const errors = new ErrorStreak();

const abs = (u: string) => new URL(u, ctx.location.href).href;

async function create(numPoses: number, delegate: 'GPU' | 'CPU'): Promise<PoseLandmarker> {
  // (VIDEO mode keeps tracking state between frames; a rebuilt tracker starts afresh.)
  return PoseLandmarker.createFromOptions(
    { wasmLoaderPath: abs(wasmLoader), wasmBinaryPath: abs(wasmBinary) },
    {
      baseOptions: { modelAssetPath: abs(modelUrl), delegate },
      runningMode: 'VIDEO',
      numPoses,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    },
  );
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
    landmarker = await create(numPoses, delegate);
  } catch {
    try {
      delegate = 'CPU';
      landmarker = await create(numPoses, 'CPU');
    } catch (err) {
      console.warn('Pose tracker rebuild failed', err);
    }
  }
  lastTs = 0;
  rebuilding = false;
}

ctx.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  if (m.type === 'init') {
    try {
      numPoses = m.numPoses;
      delegate = 'GPU';
      try {
        landmarker = await create(m.numPoses, 'GPU');
      } catch {
        delegate = 'CPU';
        landmarker = await create(m.numPoses, 'CPU');
      }
      ctx.postMessage({ type: 'ready', delegate });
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
      const r = landmarker.detectForVideo(bm, ts);
      const people = r.landmarks;
      const data = new Float32Array(people.length * 33 * 3);
      people.forEach((lm, i) => {
        for (let k = 0; k < 33 && k < lm.length; k++) {
          const o = (i * 33 + k) * 3;
          data[o] = lm[k].x;
          data[o + 1] = lm[k].y;
          data[o + 2] = lm[k].visibility ?? 0;
        }
      });
      errors.ok();
      ctx.postMessage({ type: 'result', ts: m.ts, n: people.length, data }, [data.buffer]);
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
