/**
 * Camera scoring on the play screen: runs the camera tracker, draws the You
 * tile (each player's tracked body shape), judges every beat against the
 * coach's pose and shows the score card and the Perfect / Good / OK / Miss
 * pops. When a beat is rated OK or Miss, the body parts that cost it its
 * points light up on the player's dancer and on their shape (between beats,
 * calmer, the live match), and the ring under the dancer takes the colour of
 * how close they are (core/camera/cue.ts). A Miss for not being in the
 * picture says so instead. How strict all of it is follows the song's level
 * (core/camera/strictness.ts).
 *
 * Gold sections and drops (core/camera/gold.ts, from the song's beat map):
 * a gold section is a climax of the song, opened by a drop and lasting as
 * long as the music stays up. Every beat judged in one is gold: hit Good or
 * better it scores double. The score card shows a section coming; in it the
 * screen is gold (the boxes' borders, a frame round the stage, the halo
 * round the ring under the dancer, the badge draining as it runs out), a
 * kick is laid under every beat (strong on a drop, settling) and the gold
 * borders, the halo and the score card throb with it. Every drop, the
 * section's first and any later one in it, gets the whoosh and boom, the
 * stage's glow, a short shake of the panels, sparks out of the score card
 * and a buzz on phones; a sweep of light crosses the stage as a section
 * opens. A section's first gold hit (and every GOLD_RUN-th in a row) rings
 * the gold shimmer; the multiplier stepping up and a combo lost have their
 * sounds too (sfx.ts). With reduced motion: the gold colours alone.
 *
 * The tile has the camera picture's shape while getting ready: large, and
 * exactly the camera's view (its edge is the picture's edge). Once the song
 * plays it moves beside the dancer (one player) or to its corner (two) and
 * follows the bodies.
 *
 * Loaded with import() by the play screen only when the Camera scoring
 * option is on, so nobody else downloads it (or the tracker and its model).
 *
 *   const cam = new CameraScoring(stage.camera, playScreenEl)
 *   await cam.start()          // camera on (permission asked), tracker loaded
 *   cam.frame(songTime, phase) // every animation frame
 *   cam.gate()                 // who is in the frame, for the "get ready" step
 *   cam.stop() / cam.dispose()
 *
 * The camera is released on stop() (song end), dispose() (leaving the
 * screen) and while the tab is hidden; it comes back by itself when the tab
 * is shown again during a song.
 *
 * The tracker can be a stand-in (ScoringOptions): the simulated player of
 * the ?sim=1 demo (simTracker.ts) feeds the same results, so everything here
 * runs as with a camera.
 */

import { NUM_PARTS, bodyFromSkeleton, createBody, type Body2D } from '../../core/camera/body';
import { MatchCue, RecentTargets } from '../../core/camera/cue';
import { adviceLines, checkFrame, frameAdvice, HeldAdvice } from '../../core/camera/framing';
import { PlayerTracker } from '../../core/camera/players';
import { ShapeSmoother } from '../../core/camera/smooth';
import { BeatJudge, MIN_BEAT_GAP, multiplier, streakFill, windowFor, type Judgement, type PlayerScore } from '../../core/camera/score';
import { GOLD_EARLY, goldPlan, goldSectionAt, kickLevel, nextGold, type GoldPlan, type GoldSection } from '../../core/camera/gold';
import type { StageGold } from '../../core/coach/cueDraw';
import type { GearGenre } from '../../core/coach/goldOutfit';
import type { BeatMap } from '../../core/analysis/beatmap';
import type { BeatSource } from '../../beat/beatSource';
import { CARDIO, strictnessFor, type Strictness } from '../../core/camera/strictness';
import { rulesFor, type ScoreRules } from '../../core/camera/rules';
import type { Intensity } from '../../core/choreo/generator';
import { PLAYER_COLORS } from '../../core/coach/duoRenderer';
import { createSkeleton } from '../../core/coach/skeleton';
import { h } from '../dom';
import type { CameraView, PlayPhase, StageCamera } from '../play';
import { bodiesBox, drawShape, drawSideEnds, drawWrongParts, easeBox, mapper, type ViewBox } from './draw';
import { sfx } from './sfx';
import { CameraError, PoseTracker, type TrackResult } from './tracker';

/** A camera frame shows the moment a little before it reaches the tracker (s). */
export const CAMERA_LAG = 0.06;
/** Beats are opened this far ahead of the song (s), so their window is ready. */
const LOOKAHEAD = 0.35;
/** Everyone in the frame this long (ms) before the count-in starts... */
const GATE_HOLD_MS = 600;
/** ...or this long when someone's feet are out (knees-up): a moment to read the hint and step back. */
const KNEES_HOLD_MS = 2500;
/** The gate still counts a player this long after the tracker last saw them (longer for a slow tracker): one missed result isn't stepping out. */
const GATE_SEEN_MS = 300;

const SOLO_COLOR = '#4be3c0';
const RATING_COLOR: Record<string, string> = { perfect: '#4be3c0', good: '#ffd84a', ok: '#ff9a6b', miss: '#ff5c8a' };
/** The player's shape takes the colour of each rating, fading back over this long (ms). */
const FLASH_MS = 650;
/** A note on the You tile ("can't see you") stays this long (ms) after the beat that called for it. */
const NOTE_MS = 1600;
/** A beat that lost more than this share of its points to parts out of the picture puts up "out of view". */
const UNSEEN_NOTE = 0.5;
const GOLD_COLOR = '#ffc93c';
/** The score card shows a gold beat coming this long (s) before it... */
const GOLD_CUE_AHEAD = 2.5;
/** ...until this long after its moment (its judgement lands a little after the beat). */
const GOLD_CUE_AFTER = 0.6;
/** A drop's boom is scheduled this far ahead (s; the whoosh rising into the hit starts before it)... */
const DROP_AHEAD = 2.0;
/** In a gold section each beat gets a kick laid under it, scheduled this far ahead (s). */
const KICK_AHEAD = 0.25;
/** A gold section's look comes in over about this long (s), and goes over this long. */
const GOLD_IN_S = 0.15;
const GOLD_OUT_S = 0.5;
/** The halo's throb on each beat in a section falls away over about this long (s). */
const GOLD_THROB_S = 0.15;
/** The gold shimmer rings on a section's first gold hit and on every this-many gold hits in a row after it. */
const GOLD_RUN = 16;
/** Sparks thrown out of the score card on a boom. */
const SPARKS = 12;
/**
 * The multiplier stepping up, by the step it reaches: how much its number
 * pops (scale), how brightly it glows in the player's colour (0..1), how far
 * the player's row of the score card shakes (px), and sparks out of the
 * card. Small at x2, growing to x5; the steps past it (Cardio's and Sweaty's
 * gold, rules.ts) keep growing a little each (stepFx). The level's top step
 * then stays "on fire" (bolder, gently glowing) until the combo is lost or
 * a gold section ends.
 */
const STEP_FX: Readonly<Record<number, { pop: number; glow: number; shake: number; sparks: number }>> = {
  2: { pop: 1.15, glow: 0, shake: 0, sparks: 0 },
  3: { pop: 1.28, glow: 0.45, shake: 1.5, sparks: 0 },
  4: { pop: 1.4, glow: 0.75, shake: 2.5, sparks: 0 },
  5: { pop: 1.6, glow: 1, shake: 4, sparks: 6 },
};
/** A step's effect: STEP_FX up to x5, then each step past it a little more pop, shake and sparks (x10: pop 1.75, shake 5 px, 11 sparks). */
export function stepFx(m: number): { pop: number; glow: number; shake: number; sparks: number } | null {
  if (m <= 5) return STEP_FX[m] ?? null;
  const k = Math.min(5, m - 5);
  return { pop: 1.6 + 0.03 * k, glow: 1, shake: 4 + 0.2 * k, sparks: Math.min(SPARKS - 1, 6 + k) };
}
/** ...and still plays when the frame comes this late (s); later than that it is skipped. */
const DROP_LATE = 0.08;

/** What camera scoring uses of its tracker: the camera's (PoseTracker), or a stand-in with the same surface (simTracker.ts). */
export type Tracker = Pick<
  PoseTracker,
  'start' | 'stop' | 'dispose' | 'running' | 'pump' | 'onResult' | 'onLost' | 'upgradeOk' | 'fps' | 'delegate' | 'errors' | 'rebuilds' | 'timeouts' | 'lastError' | 'tier' | 'switching' | 'inferMs' | 'tierLog' | 'slow'
>;

export interface ScoringOptions {
  /** The tracker (default: the camera's). */
  tracker?: Tracker;
  /** The You tile's label (default YOU; while getting ready, CAMERA VIEW). */
  who?: string;
}

export interface GateState {
  /** Everyone has been in the frame (down to the knees at least) for a moment. */
  ready: boolean;
  /** Everyone is in the frame down to the knees at least right now. */
  inFrame: boolean;
  /** What to do (null when everyone is fully in; a hint when inFrame and only feet are out). */
  advice: string[] | null;
}

export class CameraScoring {
  readonly el: HTMLElement;
  private readonly tracker: Tracker;
  private readonly who: string | null;
  private readonly you: HTMLElement;
  private readonly youCanvas: HTMLCanvasElement;
  private readonly youLabel: HTMLElement;
  private readonly scoreCard: HTMLElement;
  private readonly rows: { el: HTMLElement; pts: HTMLElement; mult: HTMLElement; multText: HTMLElement; glow: HTMLElement; fill: HTMLElement }[] = [];
  private readonly pops: HTMLElement[] = [];
  private players: 1 | 2 = 1;
  private judge = new BeatJudge(1);
  /** Each player's body in the latest tracker result (what scoring samples), on steady slots. */
  private bodies: (Body2D | null)[] = [null];
  /** Tracked people -> steady player slots, with steadied joints for the gate. */
  private readonly people = new PlayerTracker(1);
  /** What the tile draws per player: eased, held and faded (display only). */
  private readonly shapes = [new ShapeSmoother(), new ShapeSmoother()];
  /** Each player's advice line, held steady on the get-ready card. */
  private readonly advice = [new HeldAdvice(), new HeldAdvice()];
  private drawnAt = 0;
  private aspect = 4 / 3;
  private inFrameSince = 0;
  private gateShownAt = 0;
  private lastBeat = -Infinity;
  private beatsTmp: number[] = [];
  private judged: Judgement[] = [];
  private readonly sk = createSkeleton();
  private targets: (Body2D | null)[] = [null, null];
  /** Per player: the last rating's colour and when it landed (performance.now). */
  private readonly flash: ({ color: string; at: number } | undefined)[] = [];
  private readonly partScores = [new Float64Array(NUM_PARTS), new Float64Array(NUM_PARTS)];
  /** How strict scoring is, and how a streak is rewarded (the song's level). */
  private strict: Strictness = CARDIO;
  private rules: ScoreRules = rulesFor(null);
  /** Per player: a note for the You tile and until when (performance.now). */
  private readonly notes: { text: string; until: number }[] = [
    { text: '', until: 0 },
    { text: '', until: 0 },
  ];
  private labelText = '';
  /** Per player: the dancer's recent shapes (the live cue allows for a late player) and the smoothed cue. */
  private readonly recent = [new RecentTargets(), new RecentTargets()];
  private readonly cues = [new MatchCue(), new MatchCue()];
  private readonly win = { early: 0, late: 0 };
  private view: ViewBox = { x0: 0, y0: 0, x1: 4 / 3, y1: 1 };
  private layoutView: CameraView | null = null;
  private layoutDancing = false;
  private want = false;
  private starting: Promise<void> | null = null;
  private phase: PlayPhase = 'loading';
  private onVis = () => this.visibility();
  /** The beat map the drops and gold beats were read from, and what they are. */
  private planFor: BeatMap | null = null;
  private plan: GoldPlan = { drops: [], gold: [], sections: [] };
  /** The last drop boomed (or passed), and the drop the stage pulses for once the song reaches it. */
  private dropDone = -Infinity;
  private pulseAt = Infinity;
  /** The last beat given its kick (song time). */
  private kickDone = -Infinity;
  private kickTmp: number[] = [];
  /** The gold section the screen is in (stage time), how far its look is in (0..1), and what the stage is told. */
  private section: GoldSection | null = null;
  private goldLevel = 0;
  private readonly stageGold: StageGold = { level: 0, pulse: 0 };
  /** The last beat of the section the screen throbbed on, and the beats looked through so far (stage time). */
  private goldBeatAt = -Infinity;
  private goldBeatScan = -Infinity;
  private goldLeft = '';
  /** When gold() last ran (performance.now), for its easing. */
  private goldAt = 0;
  /** Per player: the section their gold shimmer last rang for, gold hits in a row, and points scored on gold beats. */
  private readonly goldOpened: (GoldSection | null)[] = [null, null];
  private readonly goldRun = [0, 0];
  private readonly goldPts = [0, 0];
  /** A gold hit this frame rings the shimmer (see show()). */
  private shimmer = false;
  private readonly goldFrame: HTMLElement;
  private readonly goldSweep: HTMLElement;
  private readonly sparks: HTMLElement[] = [];
  private readonly goldCueText: HTMLElement;
  private readonly reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  /** Per player: the multiplier last shown (a step up or a lost combo makes a sound), and the cap it was shown under. */
  private readonly shownMult = [1, 1];
  private readonly shownTop = [5, 5];
  /** Per player: the cap their last judged beat scored under (a gold section's, or the normal one). */
  private readonly lastTop = [5, 5];
  private goldCue = false;
  private readonly goldCueEl: HTMLElement;
  /** Some beat of this song was judged (the end-of-song results are worth showing). */
  scored = false;
  /**
   * The song for the dancers' gold outfits (core/coach/goldGear.ts): its key and
   * genre, read as each gold section opens (set by the play screen; null: no outfits).
   */
  goldSong: (() => { key: string; genre: GearGenre }) | null = null;

  constructor(
    private readonly stage: StageCamera,
    private readonly host: HTMLElement,
    opts: ScoringOptions = {},
  ) {
    this.tracker = opts.tracker ?? new PoseTracker();
    this.who = opts.who ?? null;
    this.youCanvas = h('canvas', { class: 'cam-you-canvas', 'aria-hidden': 'true' });
    this.youLabel = h('span', { class: 'cam-you-label' }, this.who ?? 'YOU');
    this.you = h('div', { class: 'cam-you', 'aria-label': this.who ? `${this.who}: a stand-in player's shape (no camera)` : 'Your shape as the camera sees it (no picture is shown or kept)' }, this.youCanvas, this.youLabel);
    this.goldCueText = h('span', {}, 'GOLD SOON');
    this.goldCueEl = h('span', { class: 'cam-gold-cue', 'aria-hidden': 'true' }, this.goldCueText, h('i'));
    const sparks = h('span', { class: 'cam-sparks', 'aria-hidden': 'true' });
    for (let i = 0; i < SPARKS; i++) {
      const sp = h('i');
      this.sparks.push(sp);
      sparks.append(sp);
    }
    this.scoreCard = h('div', { class: 'cam-score', role: 'status', 'aria-live': 'off' }, this.goldCueEl, sparks);
    this.goldFrame = h('div', { class: 'cam-gold-frame', 'aria-hidden': 'true' });
    this.goldSweep = h('div', { class: 'cam-gold-sweep', 'aria-hidden': 'true' });
    for (let p = 0; p < 2; p++) {
      const pts = h('span', { class: 'cam-pts' }, '0');
      const multText = h('span', {}, 'x1');
      const glow = h('b', { class: 'cam-mult-glow', 'aria-hidden': 'true' });
      const mult = h('span', { class: 'cam-mult' }, glow, multText);
      const fill = h('i');
      const row = h('div', { class: 'cam-prow' }, pts, mult, h('div', { class: 'cam-bar' }, fill));
      this.rows.push({ el: row, pts, mult, multText, glow, fill });
      this.scoreCard.append(row);
      const pop = h('p', { class: 'cam-pop', 'aria-hidden': 'true' });
      this.pops.push(pop);
    }
    this.el = h('div', { class: 'cam-layer', hidden: true }, this.goldFrame, this.goldSweep, this.you, this.scoreCard, ...this.pops);
    host.append(this.el);
    this.tracker.onResult = (r) => this.onTrack(r);
    // The camera stopped by itself during a song: start it again (as when the tab comes back).
    this.tracker.onLost = () => this.visibility();
    document.addEventListener('visibilitychange', this.onVis);
  }

  /** Turn the camera on for a song at its level (asks for permission the first time). Rejects with a CameraError. */
  start(level?: Intensity): Promise<void> {
    this.want = true;
    this.strict = strictnessFor(level);
    this.rules = rulesFor(level);
    this.tracker.stop(); // a camera still on from the last song is released first
    this.players = this.stage.players();
    this.stage.setCamera({ players: this.players, aspect: this.aspect });
    this.resetScores();
    // Sound effects (Options): the audio is woken now, with the song's loading (a click started it).
    sfx.wake();
    this.el.hidden = false;
    this.el.classList.toggle('two', this.players === 2);
    const p = this.tracker.start(this.players);
    this.starting = p;
    p.then(
      () => {
        if (this.starting === p) this.starting = null;
      },
      () => {
        if (this.starting === p) this.starting = null;
      },
    );
    return p;
  }

  /** The camera is on and tracking. */
  get running(): boolean {
    return this.tracker.running;
  }

  /** Release the camera and take the panels off the stage (until start()). */
  stop(): void {
    this.want = false;
    this.tracker.stop();
    this.starting = null;
    this.el.hidden = true;
    this.stage.setCamera(null);
    this.judge.drop();
    this.clearCues();
    sfx.cancel();
    this.setGoldCue(false);
    this.leaveGold();
    this.host.classList.remove('cam-drop');
  }

  /** Take the live cue off the dancers. */
  private clearCues(): void {
    for (let p = 0; p < 2; p++) {
      this.cues[p].reset();
      this.recent[p].clear();
      this.stage.setCue(p, null);
    }
  }

  dispose(): void {
    this.stop();
    this.tracker.dispose();
    document.removeEventListener('visibilitychange', this.onVis);
    this.el.remove();
    this.host.classList.remove('cam-drop');
    sfx.sleep();
  }

  /** Scores so far, one per player. */
  results(): PlayerScore[] {
    return this.judge.scores;
  }

  /** Points scored on gold beats so far, one per player (0 for a song with no gold section danced). */
  goldPoints(): number[] {
    return this.goldPts.slice(0, this.players);
  }

  /** Tracker diagnostics. */
  stats(): {
    fps: number;
    delegate: string;
    errors: number;
    rebuilds: number;
    timeouts: number;
    lastError: string;
    /** The pose model running ('lite' / 'full'), the one being switched to, and the model's time per frame (ms). */
    tier: string;
    switching: string | null;
    inferMs: number;
    /** Model changes this session ('up full 4.2s', 'down lite 31.0s', 'failed full 3.1s'). */
    tierLog: string[];
    /** The page is under frame pressure (the tracker gets fewer frames). */
    slow: boolean;
  } {
    const k = this.tracker;
    return {
      fps: k.fps,
      delegate: k.delegate,
      errors: k.errors,
      rebuilds: k.rebuilds,
      timeouts: k.timeouts,
      lastError: k.lastError,
      tier: k.tier,
      switching: k.switching,
      inferMs: Math.round(k.inferMs * 10) / 10,
      tierLog: [...k.tierLog],
      slow: k.slow,
    };
  }

  /** What the tile draws per player (diagnostics): the body's opacity and how many joints show. */
  displayDebug(): { a: number; n: number; id: number }[] {
    return this.shapes.slice(0, this.players).map((sh, p) => ({
      a: Math.round(sh.bodyAlpha * 100) / 100,
      n: sh.visible ? sh.alpha.reduce((k, v) => k + (v > 0.5 ? 1 : 0), 0) : 0,
      id: this.people.track(p)?.id ?? -1,
    }));
  }

  /** The "get ready" step: is everyone in the frame, and what to tell them. */
  gate(): GateState {
    const now = performance.now();
    // The steadied bodies: a joint on the frame's edge or a missed result doesn't flip anything.
    const checks = this.people.steady(now, GATE_SEEN_MS).map((b) => checkFrame(b));
    const inFrame = this.running && checks.every((c) => c.ok);
    if (!inFrame) this.inFrameSince = now;
    // Each line held long enough to read, changing once the new situation has lasted a moment.
    const advice = this.running ? adviceLines(checks.map((c, p) => this.advice[p].update(frameAdvice(c), now))) : null;
    // Knees-up: the hint to step back stays up a moment after the card shows, even for someone in the frame since the song loaded.
    const held = checks.every((c) => c.full) ? now - this.inFrameSince >= GATE_HOLD_MS : now - Math.max(this.inFrameSince, this.gateShownAt) >= KNEES_HOLD_MS;
    return { inFrame, ready: inFrame && held, advice };
  }

  /** The get-ready card has just been put up. */
  gateShown(): void {
    this.gateShownAt = performance.now();
  }

  private resetScores(): void {
    this.judge = new BeatJudge(this.players, this.strict, this.rules);
    for (const q of this.cues) q.strict = this.strict;
    for (const n of this.notes) n.until = 0;
    this.bodies = Array.from({ length: this.players }, () => null);
    this.people.reset(this.players);
    for (const s of this.shapes) s.reset();
    for (const a of this.advice) a.reset();
    this.clearCues();
    this.lastBeat = -Infinity;
    this.dropDone = -Infinity;
    this.pulseAt = Infinity;
    this.kickDone = -Infinity;
    this.goldBeatScan = -Infinity;
    this.goldBeatAt = -Infinity;
    this.goldOpened.fill(null);
    this.goldRun.fill(0);
    this.goldPts.fill(0);
    this.leaveGold();
    this.shownMult.fill(1);
    this.shownTop.fill(this.rules.top);
    this.lastTop.fill(this.rules.top);
    for (const r of this.rows) r.el.classList.remove('on-fire', 'mult-gold');
    this.planFor = null;
    this.plan = { drops: [], gold: [], sections: [] };
    this.setGoldCue(false);
    this.scored = false;
    this.inFrameSince = performance.now();
    for (const pop of this.pops) pop.className = 'cam-pop';
    this.updateCard();
  }

  private visibility(): void {
    if (document.visibilityState === 'hidden') {
      if (this.want) this.tracker.stop();
    } else if (this.want && !this.tracker.running && !this.starting) {
      // Back on the tab during a song: the camera comes back (permission is already given).
      this.starting = this.tracker.start(this.players).then(
        () => {
          this.starting = null;
        },
        (err: unknown) => {
          this.starting = null;
          if (!(err instanceof CameraError)) console.warn('Camera restart failed', err);
        },
      );
    }
  }

  private onTrack(r: TrackResult): void {
    if (Math.abs(r.aspect - this.aspect) > 1e-3) {
      // The camera's picture has another shape than assumed: the tile takes it.
      this.aspect = r.aspect;
      if (this.want) this.stage.setCamera({ players: this.players, aspect: r.aspect });
    }
    this.people.update(r.people, performance.now(), r.aspect);
    this.bodies = this.people.current();
    if (this.phase === 'playing') this.judge.sample(r.tag - CAMERA_LAG, this.bodies);
  }

  /**
   * Every animation frame. `t` = song time (audio offset applied), as the
   * stage gets it; `beats`: the song's beats (its map gives the drops and
   * gold beats; none without one); `songT`: the song time without the
   * offset (the drop's boom is timed by it, see drops()).
   */
  frame(t: number, phase: PlayPhase, beats?: BeatSource | null, songT = t): void {
    const was = this.phase;
    this.phase = phase;
    if (this.el.hidden) return;
    if (phase === 'playing' && was !== 'playing') {
      sfx.wake();
    }
    else if (phase !== 'playing' && was === 'playing') sfx.cancel(); // a boom scheduled ahead doesn't sound into the pause
    this.updatePlan(beats);
    this.layout(phase === 'playing' || phase === 'paused');
    // A better pose model is switched to only while no beat is being judged (building it holds the tracker up a moment).
    this.tracker.upgradeOk = phase !== 'playing';
    if (this.running) this.tracker.pump(t);
    if (phase === 'playing') {
      this.openBeats(t);
      this.drops(t, songT);
      this.judged.length = 0;
      this.judge.close(t, this.judged);
      this.shimmer = false;
      for (const j of this.judged) this.show(j);
    }
    this.gold(t, phase);
    // The card after the gold section is known: a section ending settles the multiplier back with no judgement.
    if (phase === 'playing' && (this.judged.length || this.capChanged())) {
      this.updateCard();
      this.sounds();
    }
    const g = phase === 'playing' || phase === 'paused' ? nextGold(this.plan.gold, t, GOLD_CUE_AFTER) : null;
    this.setGoldCue(!this.section && g !== null && g - t <= GOLD_CUE_AHEAD);
    this.draw(t, phase);
  }

  /** The drops and gold beats of the song's map (read again when the map changes: a fuller analysis, a live recording finished). */
  private updatePlan(beats?: BeatSource | null): void {
    const map = beats?.current().map ?? null;
    if (map === this.planFor) return;
    this.planFor = map;
    this.plan = goldPlan(map, this.rules.level);
  }

  /**
   * A drop coming: its boom scheduled to land on it; the stage pulses (and
   * the panels shake) once the song gets there. The pulse goes by the
   * stage's time `t` (the audio offset makes up for speakers that lag behind
   * the picture); the boom and the kicks by the song's own time `songT`,
   * since they come out of those same speakers and lag with the song (by the
   * offset as well would put them late).
   */
  private drops(t: number, songT: number): void {
    for (const d of this.plan.drops) {
      if (d <= this.dropDone) continue;
      const ahead = d - songT;
      // (Ahead of whichever time is further on, so the pulse isn't late with a negative offset.)
      if (d - Math.max(t, songT) > DROP_AHEAD) break;
      this.dropDone = d;
      if (ahead < -DROP_LATE) continue; // passed while not looking (a hidden tab): no late boom
      sfx.drop(ahead);
      this.pulseAt = d;
    }
    this.kicks(songT);
    if (t >= this.pulseAt) {
      this.pulseAt = Infinity;
      this.host.classList.remove('cam-drop');
      void this.host.offsetWidth; // restart the animation
      this.host.classList.add('cam-drop');
      this.boom();
    }
  }

  /** In a gold section: a kick under each of the song's beats (not the drops': they have the boom), strong on a drop and settling, none past its end. */
  private kicks(songT: number): void {
    const sec = goldSectionAt(this.plan.sections, songT + KICK_AHEAD) ?? goldSectionAt(this.plan.sections, songT);
    if (!sec) return;
    const tmp = this.kickTmp;
    tmp.length = 0;
    this.stage.beats(Math.max(this.kickDone, songT - DROP_LATE), Math.min(songT + KICK_AHEAD, sec.end - 1e-3), tmp);
    for (const b of tmp) {
      if (b <= this.kickDone) continue;
      this.kickDone = b;
      if (b < sec.start - GOLD_EARLY || b >= sec.end) continue;
      if (sec.drops.some((d) => Math.abs(b - d) < 0.06)) continue;
      const level = kickLevel(sec, b);
      if (level >= 0.08) sfx.kick(b - songT, level); // faded out: the song carries the rest of the section
    }
  }

  /** Motion is welcome (not prefers-reduced-motion). */
  private moving(): boolean {
    return !this.reduced?.matches;
  }

  /** A drop lands on screen: a short shake of the panels, sparks out of the score card, a buzz on phones. */
  private boom(): void {
    if (!this.moving()) return;
    const shake: Keyframe[] = [
      { transform: 'translate(0, 0)' },
      { transform: 'translate(-5px, 3px)' },
      { transform: 'translate(4px, -3px)' },
      { transform: 'translate(-3px, 1px)' },
      { transform: 'translate(1px, -1px)' },
      { transform: 'translate(0, 0)' },
    ];
    for (const el of [this.you, this.scoreCard, this.goldFrame]) el.animate?.(shake, { duration: 380, easing: 'ease-out' });
    this.sparks.forEach((sp, i) => {
      const a = ((i + Math.random() * 0.6) / this.sparks.length) * Math.PI * 2;
      const r = 60 + Math.random() * 80;
      sp.animate?.(
        [
          { transform: 'translate(0, 0) scale(1)', opacity: 1 },
          { transform: `translate(${(Math.cos(a) * r).toFixed(1)}px, ${(Math.sin(a) * r * 0.7).toFixed(1)}px) scale(0.3)`, opacity: 0 },
        ],
        { duration: 550 + Math.random() * 250, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
      );
    });
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate([35, 30, 55]);
    } catch {
      /* no vibration here */
    }
  }

  /**
   * The gold section the screen is in at stage time `t`: its look eased in
   * and out, the stage told (the halo, the move cards' borders), the badge
   * draining, and a throb on each of its beats.
   */
  private gold(t: number, phase: PlayPhase): void {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - (this.goldAt || now)) / 1000));
    this.goldAt = now;
    const shown = phase === 'playing' || phase === 'paused';
    const sec = shown ? goldSectionAt(this.plan.sections, t) : null;
    if (sec !== this.section) {
      if (sec) {
        this.enterGold();
        // The outfit for this section (kept while its look fades out).
        const song = this.goldSong?.();
        this.stageGold.dress = song ? { song: song.key, section: this.plan.sections.indexOf(sec), genre: song.genre, pop: !this.reduced?.matches } : null;
      }
      else this.el.classList.remove('gold');
      this.section = sec;
    }
    const want = sec ? 1 : 0;
    this.goldLevel += (want - this.goldLevel) * (1 - Math.exp(-dt / (want ? GOLD_IN_S : GOLD_OUT_S)));
    if (!sec && this.goldLevel < 0.005) {
      this.goldLevel = 0;
      this.stageGold.dress = null;
    }
    // The beats of the section as the picture gets to them (stage time, as the kicks are heard).
    if (sec && phase === 'playing') {
      const tmp = this.kickTmp;
      tmp.length = 0;
      this.stage.beats(Math.max(this.goldBeatScan, t - 0.1), t, tmp);
      for (const b of tmp) {
        if (b < sec.start - GOLD_EARLY || b >= sec.end) continue;
        this.goldBeatAt = b;
        this.throb();
      }
    }
    this.goldBeatScan = t;
    const g = this.stageGold;
    g.level = this.goldLevel;
    g.pulse = sec && this.moving() ? Math.exp(-Math.max(0, t - this.goldBeatAt) / GOLD_THROB_S) : 0;
    this.stage.setGold(this.goldLevel > 0 ? g : null);
    if (sec) {
      const left = Math.max(0, Math.min(1, (sec.end - t) / Math.max(1e-3, sec.end - sec.start))).toFixed(2);
      if (left !== this.goldLeft) {
        this.goldLeft = left;
        this.goldCueEl.style.setProperty('--gold-left', left);
      }
    }
  }
  /** A gold section opens: the gold look, the badge saying so, and a sweep of light across the stage. */
  private enterGold(): void {
    this.el.classList.add('gold');
    this.goldCueText.textContent = 'GOLD';
    this.goldLeft = '';
    if (this.section === null && this.moving()) {
      this.goldSweep.animate?.(
        [
          { transform: 'translateX(-110%)', opacity: 0 },
          { transform: 'translateX(40%)', opacity: 1, offset: 0.35 },
          { transform: 'translateX(320%)', opacity: 0 },
        ],
        { duration: 900, easing: 'ease-out' },
      );
    }
  }

  /** Out of the gold look (a section ended, the song stopped). */
  private leaveGold(): void {
    this.section = null;
    this.goldLevel = 0;
    this.stageGold.dress = null;
    this.el.classList.remove('gold');
    this.stage.setGold(null);
  }

  /**
   * Player p's highest multiplier now: the level's gold top while the screen
   * is in a gold section and their last judged beat scored in one (rules.ts),
   * else the normal top. So the number climbs past the normal top with the
   * section's first judged beat, and settles back as the section ends.
   */
  private cap(p: number): number {
    return this.section ? Math.max(this.rules.top, this.lastTop[p]) : this.rules.top;
  }

  /** Some player's cap is not the one their multiplier was last shown under. */
  private capChanged(): boolean {
    for (let p = 0; p < this.players; p++) if (this.cap(p) !== this.shownTop[p]) return true;
    return false;
  }

  /**
   * Player p's multiplier went from `was` to `m`: a step up pops its number
   * (stepFx: bigger, a glow, the row shaking, sparks the higher the step),
   * a lost combo deflates it, and a gold section ending (`settle`: the combo
   * kept, the cap back down) eases it back calmly; the level's top step
   * stays on fire while it lasts. With reduced motion only the on-fire state
   * (bolder text) shows. Each a Web Animation on that player's row
   * (transform / opacity), so two close together just restart, and the gold
   * section's throb (on the card) is not in the way.
   */
  private multFx(p: number, m: number, was: number, top: number, settle = false): void {
    const r = this.rows[p];
    if (!r) return;
    r.el.classList.toggle('on-fire', m >= top && m > 1);
    if (!this.moving() || m === was) return;
    if (settle) {
      r.mult.animate?.([{ transform: 'scale(1.1)', opacity: 0.7 }, { transform: 'scale(1)', opacity: 1 }], { duration: 700, easing: 'ease-in-out' });
      return;
    }
    if (m < was) {
      if (was > 1) r.mult.animate?.([{ transform: 'scale(0.8)', opacity: 0.45 }, { transform: 'scale(1)', opacity: 1 }], { duration: 380, easing: 'ease-out' });
      return;
    }
    const fx = stepFx(m);
    if (!fx) return;
    r.mult.animate?.([{ transform: `scale(${fx.pop})` }, { transform: 'scale(1)' }], { duration: Math.min(660, 260 + 100 * (m - 2)), easing: 'cubic-bezier(0.2, 0.8, 0.3, 1.25)' });
    if (fx.glow > 0) r.glow.animate?.([{ opacity: fx.glow, transform: 'scale(1.4)' }, { opacity: 0, transform: 'scale(1)' }], { duration: 500, easing: 'ease-out' });
    if (fx.shake > 0) {
      const a = fx.shake;
      r.el.animate?.(
        [{ transform: 'translate(0, 0)' }, { transform: `translate(${-a}px, 0)` }, { transform: `translate(${a}px, 0)` }, { transform: `translate(${-a / 2}px, 0)` }, { transform: 'translate(0, 0)' }],
        { duration: 300, easing: 'ease-out' },
      );
    }
    for (let i = 0; i < fx.sparks; i++) {
      const sp = this.sparks[(i * 2) % this.sparks.length];
      const ang = -Math.PI / 2 + ((i - (fx.sparks - 1) / 2) / fx.sparks) * Math.PI * 1.2;
      const d = 45 + Math.random() * 35;
      sp.animate?.(
        [
          { transform: 'translate(0, 0) scale(1)', opacity: 1 },
          { transform: `translate(${(Math.cos(ang) * d).toFixed(1)}px, ${(Math.sin(ang) * d).toFixed(1)}px) scale(0.3)`, opacity: 0 },
        ],
        { duration: 500, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
      );
    }
  }

  /** A beat in a gold section, on screen: the gold frame and the score card bump with the kick. */
  private throb(): void {
    if (!this.moving()) return;
    this.goldFrame.animate?.([{ opacity: 1 }, { opacity: 0.7 }], { duration: 220, easing: 'ease-out' });
    this.scoreCard.animate?.([{ transform: 'scale(1.035)' }, { transform: 'scale(1)' }], { duration: 200, easing: 'ease-out' });
  }

  private setGoldCue(on: boolean): void {
    if (on === this.goldCue) return;
    this.goldCue = on;
    if (on) this.goldCueText.textContent = 'GOLD SOON';
    this.el.classList.toggle('gold-soon', on);
  }

  /**
   * After a frame's judgements (or a gold section ending): the gold shimmer
   * (see show()), the multiplier stepping up (the highest step) or a combo
   * lost, one sound each at most. The multiplier coming down because the cap
   * did (a section over, the combo kept) is no lost combo: no sound, a calm
   * settle.
   */
  private sounds(): void {
    let step = 0, lost = false;
    const gold = this.shimmer;
    for (let p = 0; p < this.players; p++) {
      const s = this.judge.scores[p];
      if (!s) continue;
      const top = this.cap(p), was = this.shownMult[p];
      const m = multiplier(s.streak, top);
      // Under the cap it was shown with, would it still have come down? Then the combo was lost.
      const dropped = m < was && multiplier(s.streak, this.shownTop[p]) < was;
      const settle = m < was && !dropped;
      if (m > was) step = Math.max(step, m);
      else if (dropped && was > 1) lost = true;
      if (m !== was || top !== this.shownTop[p]) this.multFx(p, m, was, top, settle);
      this.shownMult[p] = m;
      this.shownTop[p] = top;
    }
    if (gold) sfx.gold();
    // With a gold hit the chime follows it a moment later, so the two don't blur.
    if (step) sfx.step(step, gold ? 0.12 : 0);
    if (lost && !step && !gold) sfx.lost();
  }

  private openBeats(t: number): void {
    const tmp = this.beatsTmp;
    tmp.length = 0;
    const from = Number.isFinite(this.lastBeat) ? this.lastBeat : t - 0.05;
    this.stage.beats(from, t + LOOKAHEAD, tmp);
    for (const b of tmp) {
      const gap = b - this.lastBeat;
      if (gap < MIN_BEAT_GAP - 1e-9) continue;
      const targets: (Body2D | null)[] = [];
      for (let p = 0; p < this.players; p++) targets.push(this.stage.target(b, p, this.sk) ? bodyFromSkeleton(this.sk) : null);
      // Grace: the first judged beat of a new move (for player 1's track; the duo's tracks change moves together).
      const grace = this.stage.moveStart(b, 0) > this.lastBeat + 1e-6;
      // Gold: every judged beat in a gold section.
      const gold = goldSectionAt(this.plan.sections, b) !== null;
      this.judge.add(b, targets, windowFor(Number.isFinite(gap) ? gap : MIN_BEAT_GAP * 1.2, this.win, this.strict), grace, gold);
      this.lastBeat = b;
    }
  }

  private show(j: Judgement): void {
    this.scored = true;
    this.lastTop[j.player] = j.top;
    const now = performance.now();
    this.flash[j.player] = { color: j.gold ? GOLD_COLOR : RATING_COLOR[j.info.rating], at: now };
    // The parts that cost this beat its points light up now, whatever the live cue was showing (none for Perfect / Good).
    this.cues[j.player]?.judge(j.seen ? j.lit : null, j.match, now);
    const note = this.notes[j.player];
    const lost = j.info.rating === 'ok' || j.info.rating === 'miss';
    if (note && (!j.seen || (lost && j.unseen > UNSEEN_NOTE))) {
      note.text = j.seen ? 'OUT OF VIEW' : "CAN'T SEE YOU";
      note.until = now + NOTE_MS;
    }
    // Gold hits: the section's first one is the big moment (GOLD on its pop, the gold flourish, the card flashing, the
    // shimmer); after it they are gold-coloured pops, the shimmer ringing again on every GOLD_RUN-th in a row.
    let first = false;
    if (j.gold) {
      const sec = goldSectionAt(this.plan.sections, j.t);
      first = sec !== null && this.goldOpened[j.player] !== sec;
      if (first) {
        this.goldOpened[j.player] = sec;
        this.goldRun[j.player] = 0;
      }
      this.goldRun[j.player]++;
      this.goldPts[j.player] += j.points;
      if (first || this.goldRun[j.player] % GOLD_RUN === 0) this.shimmer = true;
    } else this.goldRun[j.player] = 0;
    const pop = this.pops[j.player];
    if (!pop) return;
    pop.dataset.seen = j.seen ? '' : 'no';
    pop.textContent = !j.seen ? "Can't see you" : j.points ? `${first ? 'GOLD ' : ''}${j.info.label} +${j.points}` : j.info.label;
    pop.style.color = j.gold ? GOLD_COLOR : RATING_COLOR[j.info.rating];
    pop.dataset.rating = j.info.rating;
    pop.classList.remove('go', 'gold', 'in-gold');
    void pop.offsetWidth; // restart the animation
    pop.classList.add('go');
    if (j.gold && !first) pop.classList.add('in-gold');
    if (first) {
      pop.classList.add('gold');
      // The score card flashes gold with it.
      this.scoreCard.classList.remove('gold-hit');
      void this.scoreCard.offsetWidth;
      this.scoreCard.classList.add('gold-hit');
    }
  }

  private updateCard(): void {
    const two = this.players === 2;
    this.rows.forEach((r, p) => {
      r.el.hidden = p >= this.players;
      const s = this.judge.scores[p];
      if (!s) return;
      r.pts.textContent = `${two ? `P${p + 1}  ` : ''}${s.score.toLocaleString()}`;
      r.pts.style.color = two ? PLAYER_COLORS[(p + 1) as 1 | 2].main : '';
      const top = this.cap(p), m = multiplier(s.streak, top);
      r.multText.textContent = `x${m}`;
      // Past the level's normal top (only in gold): the number in gold.
      r.el.classList.toggle('mult-gold', m > this.rules.top);
      r.glow.style.background = two ? PLAYER_COLORS[(p + 1) as 1 | 2].main : '';
      r.fill.style.width = `${Math.round(streakFill(s.streak, top) * 100)}%`;
    });
  }

  /** The You tile's label: YOU, or a note for a while ("can't see you"; with two players, whose). */
  private noteLabel(playing: boolean, now: number): void {
    let text = this.who ?? (playing ? 'YOU' : 'CAMERA VIEW');
    let warn = false;
    if (playing) {
      for (let p = 0; p < this.players; p++) {
        const n = this.notes[p];
        if (now < n.until) {
          text = this.players === 2 ? `P${p + 1} ${n.text}` : n.text;
          warn = true;
          break;
        }
      }
    }
    if (text === this.labelText) return;
    this.labelText = text;
    this.youLabel.textContent = text;
    this.you.classList.toggle('note', warn);
  }

  /** Put the panels on the stage's boxes (only when they move): the tile large while getting ready, in its corner while dancing. */
  private layout(dancing: boolean): void {
    const v = this.stage.view();
    if (!v) return;
    // The stage hands back the same view object until it lays itself out again.
    if (v === this.layoutView && dancing === this.layoutDancing) return;
    this.layoutView = v;
    this.layoutDancing = dancing;
    const pct = (n: number) => `${(n * 100).toFixed(3)}%`;
    const place = (el: HTMLElement, b: { x: number; y: number; w: number; h: number }) => {
      el.style.left = pct(b.x);
      el.style.top = pct(b.y);
      el.style.width = pct(b.w);
      el.style.height = pct(b.h);
    };
    place(this.you, dancing ? v.you : v.ready);
    place(this.scoreCard, v.score);
    this.el.classList.toggle('ready', !dancing);
    v.pops.forEach((p, i) => {
      const pop = this.pops[i];
      if (!pop) return;
      pop.style.left = pct(p.x);
      pop.style.top = pct(p.y);
    });
  }

  private draw(t: number, phase: PlayPhase): void {
    const cv = this.youCanvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(cv.clientWidth * dpr)), hh = Math.max(1, Math.round(cv.clientHeight * dpr));
    if (cv.width !== w || cv.height !== hh) {
      cv.width = w;
      cv.height = hh;
    }
    const c = cv.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, w, hh);
    const playing = phase === 'playing' || phase === 'paused';
    const now = performance.now();
    const dt = this.drawnAt ? now - this.drawnAt : 0;
    this.drawnAt = now;
    // The drawn shapes: eased toward each result, held then faded when someone drops out for a moment.
    const bodies: (Body2D | null)[] = [];
    for (let p = 0; p < this.players; p++) {
      const tr = this.running ? this.people.track(p) : null;
      const sh = this.shapes[p];
      sh.step(tr?.steady ?? null, tr?.id ?? -1, tr?.seenAt ?? 0, now, dt, this.people.hold(300));
      bodies.push(sh.visible ? sh.body : null);
    }
    // While getting ready the tile is exactly the camera's picture (same shape), edge to edge; while dancing it follows the bodies.
    const frameBox: ViewBox = { x0: 0, y0: 0, x1: this.aspect, y1: 1 };
    if (playing) easeBox(this.view, bodiesBox(bodies) ?? frameBox, 0.3, 0.05);
    else Object.assign(this.view, frameBox);
    const m = mapper(this.view, w, hh);
    // (The "in the frame" check only matters on the get-ready step.)
    this.you.classList.toggle('ok', !playing && this.gate().inFrame);
    this.you.classList.toggle('playing', playing);
    this.noteLabel(playing, now);
    for (let p = 0; p < this.players; p++) {
      // The live cue: the player's latest tracked body against the dancer's last moments (the scoring's own rules), smoothed.
      const cue = this.cues[p];
      let off: Float64Array | null = null;
      if (phase === 'playing') {
        const tg = this.stage.target(t, p, this.sk) ? bodyFromSkeleton(this.sk, (this.targets[p] ??= createBody())) : null;
        this.recent[p].push(t, tg);
        const seen = this.running ? this.bodies[p] : null;
        const overall = seen && tg ? this.recent[p].best(seen, t, this.partScores[p], this.strict) : null;
        cue.update(overall === null ? null : this.partScores[p], overall, now, dt);
      } else if (phase !== 'paused') cue.update(null, null, now, dt);
      this.stage.setCue(p, cue.cue.alpha > 0 ? cue.cue : null);
      if (playing && cue.cue.alpha > 0) off = cue.cue.parts;
      const b = bodies[p];
      if (!b) continue;
      const alpha = this.shapes[p].alpha;
      const color = this.players === 2 ? PLAYER_COLORS[(p + 1) as 1 | 2].main : SOLO_COLOR;
      c.globalAlpha = 0.92;
      drawShape(c, m, b, color, alpha);
      const f = playing ? this.flash[p] : undefined;
      const glow = f ? 1 - (now - f.at) / FLASH_MS : 0;
      if (f && glow > 0) {
        c.globalAlpha = 0.92 * glow;
        drawShape(c, m, b, f.color, alpha);
      }
      // The wrong parts last, over the rating's flash, as on the dancer.
      if (off) {
        c.globalAlpha = 1;
        drawWrongParts(c, m, b, off, alpha, cue.cue.pulse);
      }
      // The hands and feet in the colours of the dancer's wrist / ankle bands (match the colours).
      c.globalAlpha = 1;
      drawSideEnds(c, m, b, alpha);
      c.globalAlpha = this.shapes[p].bodyAlpha;
      if (this.players === 2) {
        c.fillStyle = color;
        c.font = `800 ${Math.round(Math.max(12, m.k * 0.07))}px system-ui, sans-serif`;
        c.textAlign = 'center';
        const hx = m.ox + (b.x[0] - m.x0) * m.k, hy = m.h - m.oy - (b.y[0] - m.y0) * m.k - b.headR * m.k * 1.6;
        c.fillText(`P${p + 1}`, hx, Math.max(14, hy));
      }
      c.globalAlpha = 1;
    }
  }
}
