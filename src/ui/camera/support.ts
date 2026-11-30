/**
 * Whether camera scoring can be offered here at all: a camera API, workers
 * and frame capture, and not the TV build (no front camera there). Kept apart
 * from the tracker so Options and the play screen can ask without loading it.
 */

import { getPlatform } from '../../platform/platform';

export function cameraSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof Worker !== 'undefined' &&
    typeof createImageBitmap === 'function'
  );
}

/** The Options switch shows (and the setting applies) only where this is true. */
export function cameraScoringAvailable(): boolean {
  return !getPlatform().isTV && cameraSupported();
}
