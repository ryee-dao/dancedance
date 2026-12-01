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
 */

import { NUM_PARTS, bodyFromSkeleton, createBody, type Body2D } from '../../core/camera/body';
import { MatchCue, RecentTargets } from '../../core/camera/cue';
import { adviceLines, checkFrame, frameAdvice, HeldAdvice } from '../../core/camera/framing';
import { PlayerTracker } from '../../core/camera/players';
import { ShapeSmoother } from '../../core/camera/smooth';
import { BeatJudge, MIN_BEAT_GAP, multiplier, streakFill, windowFor, type Judgement, type PlayerScore } from '../../core/camera/score';
import { CARDIO, strictnessFor, type Strictness } from '../../core/camera/strictness';
import type { Intensity } from '../../core/choreo/generator';
import { PLAYER_COLORS } from '../../core/coach/duoRenderer';
import { createSkeleton } from '../../core/coach/skeleton';
import { h } from '../dom';
import type { CameraView, PlayPhase, StageCamera } from '../play';
import { bodiesBox, drawShape, drawSideEnds, drawWrongParts, easeBox, mapper, type ViewBox } from './draw';
import { CameraError, PoseTracker, type TrackResult } from './tracker';

/** A camera frame shows the moment a little before it reaches the tracker (s). */
const CAMERA_LAG = 0.06;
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
  private readonly tracker = new PoseTracker();
  private readonly you: HTMLElement;
  private readonly youCanvas: HTMLCanvasElement;
  private readonly youLabel: HTMLElement;
  private readonly scoreCard: HTMLElement;
  private readonly rows: { el: HTMLElement; pts: HTMLElement; mult: HTMLElement; fill: HTMLElement }[] = [];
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
  /** How strict scoring is (the song's level). */
  private strict: Strictness = CARDIO;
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
  /** Some beat of this song was judged (the end-of-song results are worth showing). */
  scored = false;

  constructor(private readonly stage: StageCamera, host: HTMLElement) {
    this.youCanvas = h('canvas', { class: 'cam-you-canvas', 'aria-hidden': 'true' });
    this.youLabel = h('span', { class: 'cam-you-label' }, 'YOU');
    this.you = h('div', { class: 'cam-you', 'aria-label': 'Your shape as the camera sees it (no picture is shown or kept)' }, this.youCanvas, this.youLabel);
    this.scoreCard = h('div', { class: 'cam-score', role: 'status', 'aria-live': 'off' });
    for (let p = 0; p < 2; p++) {
      const pts = h('span', { class: 'cam-pts' }, '0');
      const mult = h('span', { class: 'cam-mult' }, 'x1');
      const fill = h('i');
      const row = h('div', { class: 'cam-prow' }, pts, mult, h('div', { class: 'cam-bar' }, fill));
      this.rows.push({ el: row, pts, mult, fill });
      this.scoreCard.append(row);
      const pop = h('p', { class: 'cam-pop', 'aria-hidden': 'true' });
      this.pops.push(pop);
    }
    this.el = h('div', { class: 'cam-layer', hidden: true }, this.you, this.scoreCard, ...this.pops);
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
    this.tracker.stop(); // a camera still on from the last song is released first
    this.players = this.stage.players();
    this.stage.setCamera({ players: this.players, aspect: this.aspect });
    this.resetScores();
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
  }

  /** Scores so far, one per player. */
  results(): PlayerScore[] {
    return this.judge.scores;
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
    this.judge = new BeatJudge(this.players, this.strict);
    for (const q of this.cues) q.strict = this.strict;
    for (const n of this.notes) n.until = 0;
    this.bodies = Array.from({ length: this.players }, () => null);
    this.people.reset(this.players);
    for (const s of this.shapes) s.reset();
    for (const a of this.advice) a.reset();
    this.clearCues();
    this.lastBeat = -Infinity;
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

  /** Every animation frame. `t` = song time (audio offset applied), as the stage gets it. */
  frame(t: number, phase: PlayPhase): void {
    this.phase = phase;
    if (this.el.hidden) return;
    this.layout(phase === 'playing' || phase === 'paused');
    // A better pose model is switched to only while no beat is being judged (building it holds the tracker up a moment).
    this.tracker.upgradeOk = phase !== 'playing';
    if (this.running) this.tracker.pump(t);
    if (phase === 'playing') {
      this.openBeats(t);
      this.judged.length = 0;
      this.judge.close(t, this.judged);
      for (const j of this.judged) this.show(j);
      if (this.judged.length) this.updateCard();
    }
    this.draw(t, phase);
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
      this.judge.add(b, targets, windowFor(Number.isFinite(gap) ? gap : MIN_BEAT_GAP * 1.2, this.win, this.strict), grace);
      this.lastBeat = b;
    }
  }

  private show(j: Judgement): void {
    this.scored = true;
    const now = performance.now();
    this.flash[j.player] = { color: RATING_COLOR[j.info.rating], at: now };
    // The parts that cost this beat its points light up now, whatever the live cue was showing (none for Perfect / Good).
    this.cues[j.player]?.judge(j.seen ? j.lit : null, j.match, now);
    const note = this.notes[j.player];
    const lost = j.info.rating === 'ok' || j.info.rating === 'miss';
    if (note && (!j.seen || (lost && j.unseen > UNSEEN_NOTE))) {
      note.text = j.seen ? 'OUT OF VIEW' : "CAN'T SEE YOU";
      note.until = now + NOTE_MS;
    }
    const pop = this.pops[j.player];
    if (!pop) return;
    pop.dataset.seen = j.seen ? '' : 'no';
    pop.textContent = !j.seen ? "Can't see you" : j.points ? `${j.info.label} +${j.points}` : j.info.label;
    pop.style.color = RATING_COLOR[j.info.rating];
    pop.dataset.rating = j.info.rating;
    pop.classList.remove('go');
    void pop.offsetWidth; // restart the animation
    pop.classList.add('go');
  }

  private updateCard(): void {
    const two = this.players === 2;
    this.rows.forEach((r, p) => {
      r.el.hidden = p >= this.players;
      const s = this.judge.scores[p];
      if (!s) return;
      r.pts.textContent = `${two ? `P${p + 1}  ` : ''}${s.score.toLocaleString()}`;
      r.pts.style.color = two ? PLAYER_COLORS[(p + 1) as 1 | 2].main : '';
      r.mult.textContent = `x${multiplier(s.combo)}`;
      r.fill.style.width = `${Math.round(streakFill(s.combo) * 100)}%`;
    });
  }

  /** The You tile's label: YOU, or a note for a while ("can't see you"; with two players, whose). */
  private noteLabel(playing: boolean, now: number): void {
    let text = playing ? 'YOU' : 'CAMERA VIEW';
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
