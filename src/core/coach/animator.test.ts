import { describe, expect, it } from 'vitest';
import { rootOffset } from '../choreo/cards';
import { generateRoutine, type Intensity } from '../choreo/generator';
import { MOVES, getMove, trackKeys, viewYaw } from '../choreo/moves';
import { loopPlan } from './loop';
import { songMap } from '../choreo/testutil';
import { PoseEvaluator, beatPosition, timeOfBeat, type PlanView } from './animator';
import { GROUP_CHANNELS, NUM_GROUPS, G_BODY, NEUTRAL, interpolateKeys, pose } from './poses';
import { CH, J, NUM_CHANNELS, createPose, createSkeleton, mirrorPose, solveSkeleton } from './skeleton';

function planFor(bpm: number, lv: Intensity, id = 'anim'): PlanView {
  const map = songMap(bpm, id);
  const r = generateRoutine(map, lv);
  return { grid: map.beats, instances: r.instances, period: 60 / bpm };
}

describe('poses', () => {
  it('mirroring twice is the identity', () => {
    const p = pose({ x: 0.1, lean: 7, twist: -12, hips: 0.03, r: [120, 20, 140, 30], l: [30, -10, 50, 40], rf: [0.2, 0.05, 0.1], lf: [-0.05, 0, -0.04], handR: 1 });
    const m = mirrorPose(mirrorPose(p, createPose()), createPose());
    for (let c = 0; c < NUM_CHANNELS; c++) expect(m[c]).toBeCloseTo(p[c], 12);
  });

  it('interpolation hits both keys exactly', () => {
    const a = pose({ r: [20, 0, 30, 10], rf: [0.2, 0, 0], y: -0.05 });
    const b = pose({ r: [170, 0, 175, 0], rf: [0.09, 0, 0], y: 0 });
    const out = createPose();
    interpolateKeys(NEUTRAL, a, b, 0, out);
    for (let c = 0; c < NUM_CHANNELS; c++) expect(out[c]).toBeCloseTo(a[c], 9);
    interpolateKeys(NEUTRAL, a, b, 1, out);
    for (let c = 0; c < NUM_CHANNELS; c++) expect(out[c]).toBeCloseTo(b[c], 9);
  });
});

describe('PoseEvaluator over a routine', () => {
  it('hits every keyframe exactly on its beat time', () => {
    for (const lv of ['chill', 'cardio', 'sweaty'] as const) {
      const plan = planFor(120, lv);
      const ev = new PoseEvaluator();
      const out = createPose();
      let checked = 0;
      for (const inst of plan.instances) {
        const mult = inst.half ? 2 : 1;
        for (let g = 0; g < NUM_GROUPS; g++) {
          const tk = trackKeys(inst.move, g, inst.mirror);
          const nextMove = plan.instances[plan.instances.indexOf(inst) + 1]?.move;
          for (const k of tk) {
            // A late last key before a different move is skipped on purpose (animator lateEnd).
            if (k === tk[tk.length - 1] && tk.length > 1 && k.at > inst.move.beats - 0.5 + 1e-9 && nextMove !== inst.move) continue;
            const b = inst.start + k.at * mult;
            if (b >= plan.grid.length - 1) continue;
            ev.evaluate(plan, timeOfBeat(plan, b), out, { layers: false });
            for (const c of GROUP_CHANNELS[g]) {
              let want = k.pose[c];
              // The root offset: the instance's origin, plus its drift so far (an unpaired travelling repeat).
              if (g === G_BODY && (c === CH.X || c === CH.RFT_X || c === CH.LFT_X)) want += rootOffset(inst, k.at);
              expect(out[c]).toBeCloseTo(want, 6);
            }
            checked++;
          }
        }
      }
      expect(checked).toBeGreaterThan(500);
    }
  });

  it('beat position and time agree', () => {
    const plan = planFor(126, 'cardio');
    for (const b of [-3.5, 0, 0.25, 10.5, 99.9, plan.grid.length + 4]) expect(beatPosition(plan, timeOfBeat(plan, b))).toBeCloseTo(b, 9);
  });

  it('stays continuous across a whole song at 60 fps (all levels, normal and half time)', () => {
    for (const [bpm, lv] of [[120, 'chill'], [120, 'cardio'], [120, 'sweaty'], [128, 'sweaty'], [170, 'sweaty']] as const) {
      const plan = planFor(bpm, lv, `cont-${bpm}-${lv}`);
      const ev = new PoseEvaluator();
      const p = createPose();
      const sk = createSkeleton();
      const prev = new Float64Array(sk.p.length);
      const prevPose = createPose();
      const end = plan.grid[plan.grid.length - 1] + 2;
      // Joint speed scales with the tempo a move is DANCED at: half the song's for a move at half time, the
      // song's own for one within its speed limit (speed.ts; at 170 BPM many moves still run at full time).
      // Per frame, the faster of the move playing and the one before it (the transition into it).
      const ins = [...plan.instances].sort((a, b) => a.start - b.start);
      const danced = (i: (typeof ins)[number] | undefined) => (i ? bpm / (i.half ? 2 : 1) : 0);
      let k = 0;
      let worst = 0; // max over frames of step / allowed step
      let maxChannel = 0;
      for (let f = 0; f < end * 60; f++) {
        ev.evaluate(plan, f / 60, p);
        solveSkeleton(p, sk);
        const beat = beatPosition(plan, f / 60);
        while (k + 1 < ins.length && ins[k + 1].start <= beat) k++;
        const effBpm = Math.max(danced(ins[k]), danced(ins[k - 1]));
        if (f > 0) {
          let step = 0;
          for (let j = 0; j < J.HEAD_UP * 3; j += 3) step = Math.max(step, Math.hypot(sk.p[j] - prev[j], sk.p[j + 1] - prev[j + 1], sk.p[j + 2] - prev[j + 2]));
          worst = Math.max(worst, step / (0.095 * Math.max(1, effBpm / 100)));
          for (const c of [CH.RA_E, CH.RF_E, CH.LA_E, CH.LF_E, CH.LEAN, CH.TWIST]) maxChannel = Math.max(maxChannel, Math.abs(p[c] - prevPose[c]) / Math.max(1, effBpm / 120));
        }
        prev.set(sk.p);
        prevPose.set(p);
      }
      // Transitions between moves can take only half a beat, so allow a bit
      // more than within a move (measured peak: 0.094 at 120 BPM); turns
      // rotate the whole body, so a little more headroom (peak 0.098 at 128).
      // With ~500 moves, a transition can swing an arm across in half a beat
      // (peak ~0.11 at 124 BPM); a real jump is several times larger.
      expect(worst, `${bpm} ${lv}`).toBeLessThan(1);
      // Degrees per frame at 120 BPM, scaled with the danced tempo like the joint step above (a move
      // within its speed limit at 170 BPM bends a knee at 26 degrees a frame: Booty Shake Knee Push).
      expect(maxChannel, `${bpm} ${lv}`).toBeLessThan(25);
    }
  });
});

describe('side-on moves (Move.view)', () => {
  const rag = getMove('rag-doll');

  it('Rag Doll is shown from the side; every other catalogue move faces the front', () => {
    expect(rag.view).toBe(90);
    expect(MOVES.filter((m) => m.view).map((m) => m.id)).toEqual(['rag-doll']);
  });

  it('turns side-on for the middle of each instance and faces the front at both ends', () => {
    expect(viewYaw(rag, false, 0)).toBe(0);
    expect(viewYaw(rag, false, rag.beats)).toBe(0);
    for (const at of [1, 1.5, 2, 2.5, 3]) expect(viewYaw(rag, false, at)).toBe(90);
    expect(viewYaw(rag, false, 0.5)).toBeCloseTo(45, 9);
    // Eased (smoothstep over one beat): never faster than 1.5 x 90 deg per beat, well under a fast turn.
    for (let at = 0; at < rag.beats; at += 0.05) expect(Math.abs(viewYaw(rag, false, at + 0.05) - viewYaw(rag, false, at))).toBeLessThanOrEqual(1.5 * 90 * 0.05 + 1e-9);
    expect(viewYaw(getMove(MOVES.find((m) => !m.view)!.id), false, 2)).toBe(0);
  });

  it('adds the turn to the evaluated spin only (keys, and so turn logic, never see it)', () => {
    const plan = loopPlan(rag, 0.5);
    const ev = new PoseEvaluator();
    const out = createPose();
    const raw = createPose();
    for (let b = 0; b < plan.loopBeats; b += 0.25) {
      ev.evaluate(plan, b * plan.period, out);
      ev.evaluate(plan, b * plan.period, raw, { layers: false });
      expect(out[CH.SPIN] - raw[CH.SPIN]).toBeCloseTo(viewYaw(rag, false, b % rag.beats), 6);
    }
    for (const k of rag.keys) expect(k.pose[CH.SPIN]).toBe(0);
    // At the fold the body faces screen right: the head hangs toward +x, not toward the viewer.
    ev.evaluate(plan, 2 * plan.period, out);
    const sk = solveSkeleton(out, createSkeleton());
    expect(sk.p[J.HEAD * 3] - sk.p[J.PELVIS * 3]).toBeGreaterThan(0.15);
    expect(Math.abs(sk.p[J.HEAD * 3 + 2] - sk.p[J.PELVIS * 3 + 2])).toBeLessThan(0.05);
  });
});
