/**
 * The simulated player of the ?sim=1 demo (simFlag.ts): a stand-in for the
 * camera's PoseTracker with the same surface, whose "camera" sees a player
 * made from the coach's own shape (core/camera/simPlayer.ts: a little late,
 * a little sloppy, lost for a few seconds now and then, tidy around gold
 * beats). Its results go through camera scoring exactly as the camera's do:
 * the player tracker, the get-ready check, the judge, the sounds, the score
 * card and the results.
 *
 * No camera is asked for and no pose model is loaded. Loaded with import()
 * only in the demo, beside cameraScoring.ts.
 *
 *   const cam = new CameraScoring(stage, host, simulatedScoring(stage, () => ({ key, map })))
 */

import type { BeatMap } from '../../core/analysis/beatmap';
import { goldPlan } from '../../core/camera/gold';
import type { Intensity } from '../../core/choreo/generator';
import { SimDancers } from '../../core/camera/simPlayer';
import type { Tier } from '../../core/camera/tierPicker';
import type { StageCamera } from '../play';
import { CAMERA_LAG, type ScoringOptions, type Tracker } from './cameraScoring';
import type { TrackResult } from './tracker';

/** The simulated camera's picture shape and frame rate. */
const ASPECT = 4 / 3;
const FPS = 30;

/** The song being played: its key (seeds the simulation, so a replay is the same), its beat map (the gold sections) when known, and its level (gold sections' length, as camera scoring's). */
export type SimSong = () => { key: string; map: BeatMap | null; level?: Intensity | null };

export class SimTracker implements Tracker {
  onResult: ((r: TrackResult) => void) | null = null;
  onLost: (() => void) | null = null;
  upgradeOk = true;
  fps = 0;
  delegate = '';
  errors = 0;
  rebuilds = 0;
  timeouts = 0;
  lastError = '';
  tier: Tier = 'lite';
  switching: Tier | null = null;
  inferMs = 0;
  readonly tierLog: string[] = [];
  slow = false;
  private on = false;
  private sim: SimDancers | null = null;
  private mapFor: BeatMap | null | undefined = undefined;
  private sentAt = 0;

  constructor(
    private readonly stage: StageCamera,
    private readonly song: SimSong,
  ) {}

  /** "Turn the camera on": a new simulated player (or two) for the song now playing. */
  async start(players: 1 | 2): Promise<void> {
    this.sim = new SimDancers(this.song().key, players);
    this.mapFor = undefined;
    this.on = true;
    this.delegate = 'simulated';
  }

  get running(): boolean {
    return this.on;
  }

  stop(): void {
    this.on = false;
  }

  dispose(): void {
    this.stop();
    this.onResult = null;
  }

  /** Every animation frame: a "camera frame" of the simulated player(s) at song time `tag`, at most FPS a second. */
  pump(tag: number): void {
    const sim = this.sim;
    if (!this.on || !sim || !this.onResult) return;
    const now = performance.now();
    if (now - this.sentAt < 1000 / FPS - 1) return;
    this.fps = this.sentAt ? 1000 / (now - this.sentAt) : FPS;
    this.sentAt = now;
    // The song's gold sections, again when its map changes (a fuller analysis).
    const map = this.song().map;
    if (map !== this.mapFor) {
      this.mapFor = map;
      sim.setGold(goldPlan(map, this.song().level).sections);
    }
    const people = sim.people(tag, CAMERA_LAG, (t, p, out) => this.stage.target(t, p, out), ASPECT);
    this.onResult({ tag, people, aspect: ASPECT });
  }
}

/** Camera scoring's options for the demo: the simulated player, and the You tile saying so. */
export function simulatedScoring(stage: StageCamera, song: SimSong): ScoringOptions {
  return { tracker: new SimTracker(stage, song), who: 'SIMULATED' };
}
