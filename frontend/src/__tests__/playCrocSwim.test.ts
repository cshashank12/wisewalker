import { describe, expect, it } from "vitest";

import {
  CROC_INTRO_SEC,
  CROC_SHIELD_SEC,
  CROC_START_HEARTS,
  CROC_VISIBLE_GAP,
  HERO_Z,
  kidsCrocSwimEngine,
  type CrocSwimState,
} from "../play/engines/kidsCrocSwim";
import {
  SWIM_MIN_SPEED,
  SWIM_SAFE_SPEED,
  SWIM_TURBO_SPEED,
  createSwimTrackerState,
  stepSwimTracker,
  type SwimTrackerState,
} from "../play/engines/swimStroke";
import { KeyboardPoseController } from "../play/pose/keyboardPose";
import { drawCrocSwim, projectRiverPoint } from "../play/render/crocSwimLayer";
import type { Stage } from "../play/render/drawHelpers";
import { DEFAULT_CALIBRATION, type BodyPose, type GameSoundEvent, type Landmark2D, type PoseSource } from "../play/types";

function lm(x: number, y: number, visibility = 0.95): Landmark2D {
  return { x, y, visibility };
}

interface PoseSpec {
  source?: PoseSource;
  head?: Landmark2D | null;
  shoulderCenterX?: number;
  shoulderY?: number;
  shoulderWidth?: number;
  hipY?: number;
  leftWrist?: Landmark2D | null;
  rightWrist?: Landmark2D | null;
  noShoulders?: boolean;
  timestampMs?: number;
}

function makePose(spec: PoseSpec = {}): BodyPose {
  const cx = spec.shoulderCenterX ?? 0.5;
  const sw = spec.shoulderWidth ?? 0.2;
  const sy = spec.shoulderY ?? 0.3;
  const hy = spec.hipY ?? 0.56;
  const leftShoulder = spec.noShoulders ? null : lm(cx - sw / 2, sy);
  const rightShoulder = spec.noShoulders ? null : lm(cx + sw / 2, sy);
  const shoulderCenter = spec.noShoulders ? null : lm(cx, sy);
  const head = spec.head === undefined ? lm(cx, sy - 0.15) : spec.head;
  const leftWrist = spec.leftWrist === undefined ? lm(cx - sw * 0.8, hy - 0.02) : spec.leftWrist;
  const rightWrist = spec.rightWrist === undefined ? lm(cx + sw * 0.8, hy - 0.02) : spec.rightWrist;
  const leftElbow = leftShoulder && leftWrist ? lm((leftShoulder.x + leftWrist.x) / 2, (leftShoulder.y + leftWrist.y) / 2) : null;
  const rightElbow = rightShoulder && rightWrist ? lm((rightShoulder.x + rightWrist.x) / 2, (rightShoulder.y + rightWrist.y) / 2) : null;
  const leftHip = lm(cx - 0.06, hy);
  const rightHip = lm(cx + 0.06, hy);

  return {
    timestampMs: spec.timestampMs ?? 0,
    source: spec.source ?? "mediapipe",
    head,
    nose: head,
    leftShoulder,
    rightShoulder,
    shoulderCenter,
    leftElbow,
    rightElbow,
    leftWrist,
    rightWrist,
    leftHand: leftWrist,
    rightHand: rightWrist,
    leftHip,
    rightHip,
    hipCenter: lm(cx, hy),
    leftKnee: lm(cx - 0.07, 0.72),
    rightKnee: lm(cx + 0.07, 0.72),
    leftAnkle: lm(cx - 0.07, 0.88),
    rightAnkle: lm(cx + 0.07, 0.88),
    leftFoot: lm(cx - 0.07, 0.88),
    rightFoot: lm(cx + 0.07, 0.88),
  };
}

function advance(state: SwimTrackerState, pose: BodyPose | null, steps: number, dtSec = 0.05): SwimTrackerState {
  let current = state;
  for (let i = 0; i < steps; i += 1) {
    current = stepSwimTracker(current, pose, DEFAULT_CALIBRATION, dtSec).state;
  }
  return current;
}

describe("swimStroke kinematics and head-lane tracker", () => {
  it("detects alternating Freestyle high-to-low strokes, builds turbo speed, and caps cleanly at 1.0", () => {
    let state = createSwimTrackerState();
    const highY = 0.22; // <= 0.30 + 0.12 * 0.26 (0.331)
    const lowY = 0.52; // >= 0.30 + 0.62 * 0.26 (0.461)

    // 6 alternating left/right full cycles (~12 pulls at realistic brisk 0.25s/pull cadence)
    for (let cycle = 0; cycle < 6; cycle += 1) {
      state = advance(state, makePose({ leftWrist: lm(0.36, highY), rightWrist: lm(0.64, lowY) }), 5, 0.05);
      state = advance(state, makePose({ leftWrist: lm(0.36, lowY), rightWrist: lm(0.64, highY) }), 5, 0.05);
    }

    expect(state.cleanStrokes).toBeGreaterThanOrEqual(8);
    expect(state.activeStyle).toBe("freestyle");
    expect(state.swimSpeed).toBeGreaterThanOrEqual(SWIM_TURBO_SPEED);
    expect(state.swimSpeed).toBeLessThanOrEqual(1.0);

    // Frantic synthetic bursts still cap cleanly at <= 1.0
    for (let burst = 0; burst < 12; burst += 1) {
      state = advance(state, makePose({ leftWrist: lm(0.36, highY), rightWrist: lm(0.64, lowY) }), 5, 0.05);
      state = advance(state, makePose({ leftWrist: lm(0.36, lowY), rightWrist: lm(0.64, highY) }), 5, 0.05);
    }
    expect(state.swimSpeed).toBeLessThanOrEqual(1.0);
  });

  it("rejects staggered synchronized two-arm bobbing (60-100ms inter-arm lag)", () => {
    for (const lagSec of [0.06, 0.1]) {
      let state = createSwimTrackerState();
      const dt = 0.02;
      // 4 seconds of sinusoidal synchronized two-arm bobbing with slight human inter-arm lag
      for (let step = 0; step < 200; step += 1) {
        const t = step * dt;
        const leftY = 0.37 - 0.17 * Math.sin(t * Math.PI * 2 * 1.4);
        const rightY = 0.37 - 0.17 * Math.sin((t - lagSec) * Math.PI * 2 * 1.4);
        state = stepSwimTracker(
          state,
          makePose({ leftWrist: lm(0.38, leftY), rightWrist: lm(0.62, rightY) }),
          DEFAULT_CALIBRATION,
          dt,
        ).state;
      }
      expect(state.cleanStrokes).toBe(0);
      expect(state.swimSpeed).toBeLessThanOrEqual(SWIM_MIN_SPEED + 0.05);
      expect(state.formCue).toMatch(/alternate/i);
    }
  });

  it("rejects single-arm repetition, synchronized in-place bobbing, and tiny chest wiggles with a form cue", () => {
    // 1. Single-arm repetition (left arm only, right arm resting low)
    let singleArm = createSwimTrackerState();
    for (let i = 0; i < 6; i += 1) {
      singleArm = advance(singleArm, makePose({ leftWrist: lm(0.36, 0.2), rightWrist: lm(0.66, 0.54) }), 3, 0.05);
      singleArm = advance(singleArm, makePose({ leftWrist: lm(0.36, 0.54), rightWrist: lm(0.66, 0.54) }), 3, 0.05);
    }
    expect(singleArm.cleanStrokes).toBe(0);
    expect(singleArm.swimSpeed).toBeLessThanOrEqual(SWIM_MIN_SPEED + 0.05);
    expect(singleArm.formCue).toMatch(/alternate/i);

    // 2. Synchronized in-place up-down bobbing (both arms high & low together, narrow span)
    let synced = createSwimTrackerState();
    for (let i = 0; i < 6; i += 1) {
      synced = advance(synced, makePose({ leftWrist: lm(0.38, 0.2), rightWrist: lm(0.62, 0.2) }), 3, 0.05);
      synced = advance(synced, makePose({ leftWrist: lm(0.38, 0.54), rightWrist: lm(0.62, 0.54) }), 3, 0.05);
    }
    expect(synced.cleanStrokes).toBe(0);
    expect(synced.swimSpeed).toBeLessThanOrEqual(SWIM_MIN_SPEED + 0.05);
    expect(synced.formCue).toMatch(/alternate/i);

    // 3. Rapid tiny chest-height wrist wiggles (y oscillating 0.40 <-> 0.46 over > 1.5s)
    let wiggled = createSwimTrackerState();
    for (let i = 0; i < 20; i += 1) {
      const y = i % 2 === 0 ? 0.4 : 0.46;
      wiggled = advance(wiggled, makePose({ leftWrist: lm(0.36, y), rightWrist: lm(0.64, y) }), 2, 0.05);
    }
    expect(wiggled.cleanStrokes).toBe(0);
    expect(wiggled.swimSpeed).toBeLessThanOrEqual(SWIM_MIN_SPEED + 0.05);
    expect(wiggled.formCue).toBeTruthy();
  });

  it("detects symmetrical Breaststroke wide sweeps and rejects static T-poses or narrow wiggles", () => {
    let state = createSwimTrackerState();
    const gathered = makePose({ leftWrist: lm(0.45, 0.4), rightWrist: lm(0.55, 0.4) }); // span 0.10 <= 0.25
    const wide = makePose({ leftWrist: lm(0.26, 0.42), rightWrist: lm(0.74, 0.42) }); // span 0.48 >= 0.38, past shoulders ±0.09

    for (let cycle = 0; cycle < 4; cycle += 1) {
      state = advance(state, gathered, 4, 0.05);
      state = advance(state, wide, 4, 0.05);
      state = advance(state, gathered, 4, 0.05);
    }
    expect(state.cleanStrokes).toBeGreaterThanOrEqual(4);
    expect(state.activeStyle).toBe("breaststroke");
    expect(state.swimSpeed).toBeGreaterThan(SWIM_SAFE_SPEED);

    // Static T-pose held continuously records 0 strokes and shows a friendly coaching cue
    let tPose = createSwimTrackerState();
    tPose = advance(tPose, wide, 40, 0.05);
    expect(tPose.cleanStrokes).toBe(0);
    expect(tPose.swimSpeed).toBeLessThanOrEqual(SWIM_MIN_SPEED + 0.05);
    expect(tPose.formCue).toBeTruthy();

    // Narrow chest sweeps (never reaching wide past shoulders) record 0 strokes
    let narrow = createSwimTrackerState();
    const halfWide = makePose({ leftWrist: lm(0.36, 0.42), rightWrist: lm(0.64, 0.42) }); // span 0.28 < 0.38
    for (let cycle = 0; cycle < 5; cycle += 1) {
      narrow = advance(narrow, gathered, 4, 0.05);
      narrow = advance(narrow, halfWide, 4, 0.05);
    }
    expect(narrow.cleanStrokes).toBe(0);
  });

  it("does not flash Alternate arms cue during valid Breaststroke with a vertical arc", () => {
    let arcBreast = createSwimTrackerState();
    const gatheredHigh = makePose({ leftWrist: lm(0.45, 0.3), rightWrist: lm(0.55, 0.3) });
    const wideLower = makePose({ leftWrist: lm(0.26, 0.48), rightWrist: lm(0.74, 0.48) });
    const sawAlternateCue: string[] = [];
    for (let cycle = 0; cycle < 4; cycle += 1) {
      for (const pose of [gatheredHigh, wideLower, gatheredHigh]) {
        for (let f = 0; f < 4; f += 1) {
          arcBreast = stepSwimTracker(arcBreast, pose, DEFAULT_CALIBRATION, 0.05).state;
          if (arcBreast.formCue && /alternate/i.test(arcBreast.formCue)) {
            sawAlternateCue.push(arcBreast.formCue);
          }
        }
      }
    }
    expect(arcBreast.cleanStrokes).toBeGreaterThanOrEqual(4);
    expect(arcBreast.activeStyle).toBe("breaststroke");
    expect(sawAlternateCue).toEqual([]);
  });

  it("decays swimSpeed smoothly back toward SWIM_MIN_SPEED when idle", () => {
    let state = createSwimTrackerState();
    for (let cycle = 0; cycle < 5; cycle += 1) {
      state = advance(state, makePose({ leftWrist: lm(0.36, 0.2), rightWrist: lm(0.64, 0.54) }), 5, 0.05);
      state = advance(state, makePose({ leftWrist: lm(0.36, 0.54), rightWrist: lm(0.64, 0.2) }), 5, 0.05);
    }
    const peak = state.swimSpeed;
    expect(peak).toBeGreaterThan(SWIM_SAFE_SPEED);

    const idlePose = makePose();
    state = advance(state, idlePose, 120, 0.05); // 6 seconds idle
    expect(state.swimSpeed).toBeLessThan(peak);
    expect(state.swimSpeed).toBeCloseTo(SWIM_MIN_SPEED, 1);
  });

  it("calibrates head center, applies lane hysteresis, falls back on head occlusion, and steers immediately in practice mode", () => {
    // Camera calibration over 0.4s around x = 0.54
    let state = createSwimTrackerState();
    state = advance(state, makePose({ shoulderCenterX: 0.54, head: lm(0.54, 0.15) }), 8, 0.05);
    expect(state.headCalibrated).toBe(true);
    expect(state.headCenterX).toBeCloseTo(0.54, 2);
    expect(state.lane).toBe(1);

    // laneStep = clamp(0.20 * 0.55, 0.085, 0.13) = 0.11
    // Shift left past -0.11 -> lane 0
    state = stepSwimTracker(state, makePose({ shoulderCenterX: 0.4, head: lm(0.42, 0.15) }), DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(0);

    // Move slightly back toward center (-0.088 = -0.80 * 0.11): hysteresis keeps lane 0
    state = stepSwimTracker(state, makePose({ shoulderCenterX: 0.45, head: lm(0.54 - 0.088, 0.15) }), DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(0);

    // Occluded head (null) while shoulders stay left -> falls back to shoulderCenter.x and holds lane 0
    state = stepSwimTracker(state, makePose({ shoulderCenterX: 0.4, head: null }), DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(0);

    // Full drop (null pose) -> holds lane 0 without NaN
    state = stepSwimTracker(state, null, DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(0);
    expect(Number.isFinite(state.headCenterX)).toBe(true);

    // Move inside |dx| <= 0.62 * 0.11 (0.068) -> returns to lane 1
    state = stepSwimTracker(state, makePose({ shoulderCenterX: 0.5, head: lm(0.54 - 0.05, 0.15) }), DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(1);

    // Shift right past +0.11 -> lane 2
    state = stepSwimTracker(state, makePose({ shoulderCenterX: 0.68, head: lm(0.67, 0.15) }), DEFAULT_CALIBRATION, 0.05).state;
    expect(state.lane).toBe(2);

    // Practice Mode: frame 1 with ArrowLeft (x = 0.24) steers to lane 0 immediately with fixed center 0.5
    const practiceLeft = stepSwimTracker(
      createSwimTrackerState(),
      makePose({ source: "practice", shoulderCenterX: 0.24, head: lm(0.24, 0.15) }),
      DEFAULT_CALIBRATION,
      0.05,
    ).state;
    expect(practiceLeft.headCenterX).toBe(0.5);
    expect(practiceLeft.lane).toBe(0);
  });
});

function stepGame(state: CrocSwimState, pose: BodyPose | null, dtSec = 0.05, reducedMotion = false) {
  return kidsCrocSwimEngine.step(state, { dtSec, pose, calibration: DEFAULT_CALIBRATION, reducedMotion });
}

function swimCycle(state: CrocSwimState, cycles: number, laneX = 0.5, dtSec = 0.05): { state: CrocSwimState; events: GameSoundEvent[] } {
  let current = state;
  const allEvents: GameSoundEvent[] = [];
  for (let i = 0; i < cycles; i += 1) {
    // Also keep swimCycle realistic brisk cadence (0.25s/pull)
    for (let f = 0; f < 5; f += 1) {
      const r = stepGame(current, makePose({ shoulderCenterX: laneX, head: lm(laneX, 0.15), leftWrist: lm(laneX - 0.14, 0.2), rightWrist: lm(laneX + 0.14, 0.54) }), dtSec);
      current = r.state;
      allEvents.push(...r.events);
    }
    for (let f = 0; f < 5; f += 1) {
      const r = stepGame(current, makePose({ shoulderCenterX: laneX, head: lm(laneX, 0.15), leftWrist: lm(laneX - 0.14, 0.54), rightWrist: lm(laneX + 0.14, 0.2) }), dtSec);
      current = r.state;
      allEvents.push(...r.events);
    }
  }
  return { state: current, events: allEvents };
}

describe("kidsCrocSwimEngine", () => {
  it("starts with 5 hearts, croc far behind (gap 1.0), 4.5s kid intro window, and center lane", () => {
    const state = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 42, buddy: "puddles" });
    expect(state.kind).toBe("kids_croc_swim");
    expect(HERO_Z).toBeCloseTo(0.68, 2);
    expect(state.hearts).toBe(CROC_START_HEARTS);
    expect(state.maxHearts).toBe(5);
    expect(state.crocGap).toBeCloseTo(1.0, 5);
    expect(state.introSec).toBeCloseTo(CROC_INTRO_SEC, 5);
    expect(state.targetLane).toBe(1);
    expect(state.lanePos).toBe(1);
    expect(state.buddy).toBe("puddles");
    expect(state.prompt).toMatch(/arms|swim/i);
    expect(state.ended).toBe(false);
  });

  it("holds crocodile back and pauses obstacle spawns during the opening intro, dismissing early on first swim stroke", () => {
    let state = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 19 });
    // 2 seconds of idle during intro: croc stays far behind at 1.0 and no obstacles spawn yet
    for (let i = 0; i < 40; i += 1) {
      state = stepGame(state, makePose(), 0.05).state;
    }
    expect(state.introSec).toBeGreaterThan(2);
    expect(state.crocGap).toBeCloseTo(1.0, 5);
    expect(state.obstacles).toHaveLength(0);
    expect(state.prompt).toMatch(/move your arms to swim/i);

    // Performing clean swim strokes immediately dismisses the intro
    const swum = swimCycle(state, 2);
    expect(swum.state.cleanStrokes).toBeGreaterThan(0);
    expect(swum.state.introSec).toBe(0);
  });

  it("guarantees at least one open lane on every spawned wave and places guiding gems in an open lane", () => {
    for (const seed of [11, 2026, 99991]) {
      let state = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed });
      let wavesObserved = 0;
      let prevObsCount = 0;

      for (let tick = 0; tick < 360; tick += 1) {
        const alt = tick % 10 < 5;
        const pose = makePose({
          leftWrist: lm(0.36, alt ? 0.2 : 0.54),
          rightWrist: lm(0.64, alt ? 0.54 : 0.2),
        });
        state = stepGame(state, pose, 0.05).state;

        // Check every obstacle depth band has at most 2 blocked lanes (at least 1 open)
        for (const obs of state.obstacles) {
          const sameBandLanes = new Set(
            state.obstacles.filter((other) => Math.abs(other.z - obs.z) < 0.14).map((other) => other.lane),
          );
          expect(sameBandLanes.size).toBeLessThanOrEqual(2);
        }

        if (state.obstacles.length > prevObsCount) {
          wavesObserved += 1;
          const newestObs = state.obstacles.filter((o) => o.z < 0.12);
          const blocked = new Set(newestObs.map((o) => o.lane));
          const newestGems = state.gems.filter((g) => g.z < 0.12);
          expect(newestGems.length).toBeGreaterThanOrEqual(2);
          for (const gem of newestGems) {
            expect(blocked.has(gem.lane)).toBe(false);
          }
        }
        prevObsCount = state.obstacles.length;
      }

      expect(wavesObserved).toBeGreaterThanOrEqual(10);
    }
  });

  it("collects gems with combo/turbo bonuses and awards +5 points per clean stroke", () => {
    // Baseline cruise pickup (sapphire = 10 base)
    const baseState = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 7 });
    const cruiseSetup: CrocSwimState = {
      ...baseState,
      swimSpeed: 0.5,
      tracker: { ...baseState.tracker, swimSpeed: 0.5, headCalibrated: true },
      gems: [{ id: "g-cruise", lane: 1, z: HERO_Z - 0.02, kind: "sapphire", collected: false }],
      obstacles: [],
      nextWaveIn: 5,
    };
    const cruiseRes = stepGame(cruiseSetup, makePose(), 0.05);
    expect(cruiseRes.state.reps).toBe(1);
    expect(cruiseRes.state.combo).toBe(1);
    expect(cruiseRes.events).toContain("star");
    const cruiseScore = cruiseRes.state.score;

    // Turbo pickup (swimSpeed >= 0.78 -> 1.5x gem bonus)
    const turboSetup: CrocSwimState = {
      ...cruiseSetup,
      swimSpeed: 0.88,
      tracker: { ...cruiseSetup.tracker, swimSpeed: 0.88, strokeHistory: [{ ageSec: 0, weight: 8, style: "freestyle" }] },
      gems: [{ id: "g-turbo", lane: 1, z: HERO_Z - 0.02, kind: "sapphire", collected: false }],
    };
    const turboRes = stepGame(turboSetup, makePose(), 0.05);
    expect(turboRes.state.reps).toBe(1);
    expect(turboRes.state.score).toBe(Math.round(cruiseScore * 1.5));

    // Clean strokes award +5 style points each
    const strokeState = swimCycle({ ...baseState, obstacles: [], gems: [], nextWaveIn: 99 }, 3);
    expect(strokeState.state.cleanStrokes).toBeGreaterThan(0);
    expect(strokeState.state.score).toBe(strokeState.state.cleanStrokes * 5);
  });

  it("stumbles on log/rock and baby_croc collisions, cutting speed, resetting combo, and pulling the chaser croc closer", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 10 });
    const withLog: CrocSwimState = {
      ...base,
      combo: 4,
      swimSpeed: 0.7,
      crocGap: 0.75,
      tracker: { ...base.tracker, swimSpeed: 0.7, headCalibrated: true },
      obstacles: [{ id: "o-log", lane: 1, z: HERO_Z - 0.01, kind: "log", hit: false }],
      gems: [],
      nextWaveIn: 99,
    };
    const afterLog = stepGame(withLog, makePose(), 0.05);
    expect(afterLog.state.stumbleSec).toBeGreaterThan(0);
    expect(afterLog.state.combo).toBe(0);
    expect(afterLog.state.swimSpeed).toBeLessThan(0.35);
    expect(afterLog.events).toContain("bonk");
    expect(afterLog.state.crocGap).toBeLessThanOrEqual(0.75 - 0.32);

    const withBabyCroc: CrocSwimState = {
      ...withLog,
      obstacles: [{ id: "o-croc", lane: 1, z: HERO_Z - 0.01, kind: "baby_croc", hit: false }],
    };
    const afterBaby = stepGame(withBabyCroc, makePose(), 0.05);
    expect(afterBaby.state.crocGap).toBeLessThan(afterLog.state.crocGap);
  });

  it("only lets the crocodile close in when really slowing down (< 0.30), warns below 0.35, deducts 1 heart with shield, and ends at 0 hearts", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 22 });
    // Gentle slow cruise (swimSpeed = 0.32) keeps crocodile back without draining crocGap
    const gentleState: CrocSwimState = {
      ...base,
      introSec: 0,
      crocGap: 0.9,
      swimSpeed: 0.32,
      tracker: { ...base.tracker, swimSpeed: 0.32, strokeHistory: [{ ageSec: 0, weight: 1, style: "freestyle" }] },
      obstacles: [],
      gems: [],
      nextWaveIn: 99,
    };
    const afterGentle = stepGame(gentleState, makePose(), 0.05).state;
    expect(afterGentle.crocGap).toBeGreaterThanOrEqual(0.899);

    let state: CrocSwimState = {
      ...base,
      introSec: 0,
      obstacles: [],
      gems: [],
      nextWaveIn: 99,
    };
    const idlePose = makePose();
    const seenEvents: GameSoundEvent[] = [];

    // Full idle drains from 1.0 to chomp (~7.3s)
    for (let i = 0; i < 200 && state.hearts === 5; i += 1) {
      const res = stepGame(state, idlePose, 0.05);
      state = res.state;
      seenEvents.push(...res.events);
    }

    expect(seenEvents).toContain("warning");
    expect(seenEvents).toContain("bonk");
    expect(state.hearts).toBe(4);
    expect(state.crocGap).toBeCloseTo(0.92, 2);
    expect(state.invulnerableSec).toBeCloseTo(CROC_SHIELD_SEC, 2);

    // While shielded, even an obstacle right on top of the hero cannot deduct a heart
    const shieldedRes = stepGame(
      {
        ...state,
        crocGap: 0,
        obstacles: [{ id: "o-shield", lane: 1, z: HERO_Z, kind: "baby_croc", hit: false }],
      },
      idlePose,
      0.05,
    );
    expect(shieldedRes.state.hearts).toBe(4);

    // Losing the final heart ends the round and emits complete
    const finalChomp = stepGame(
      {
        ...state,
        hearts: 1,
        invulnerableSec: 0,
        crocGap: 0.005,
        swimSpeed: SWIM_MIN_SPEED,
        tracker: { ...state.tracker, swimSpeed: SWIM_MIN_SPEED, strokeHistory: [] },
      },
      idlePose,
      0.08,
    );
    expect(finalChomp.state.hearts).toBe(0);
    expect(finalChomp.state.ended).toBe(true);
    expect(finalChomp.events).toContain("complete");
  });

  it("widens crocGap back toward 1.0 during clean swimming and pauses drain when out of frame", () => {
    const start: CrocSwimState = {
      ...kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 33 }),
      introSec: 0,
      crocGap: 0.35,
      obstacles: [],
      gems: [],
      nextWaveIn: 99,
    };
    const swum = swimCycle(start, 6);
    expect(swum.state.swimSpeed).toBeGreaterThanOrEqual(SWIM_SAFE_SPEED);
    expect(swum.state.crocGap).toBeGreaterThan(0.5);

    // Out of frame > 0.4s pauses croc drain and spawning
    let unseen: CrocSwimState = { ...start, crocGap: 0.5, nextWaveIn: 0.01 };
    for (let i = 0; i < 12; i += 1) {
      unseen = stepGame(unseen, null, 0.05).state; // 0.6s unseen
    }
    const gapAfterGrace = unseen.crocGap;
    const obsCountAfterGrace = unseen.obstacles.length;
    for (let i = 0; i < 40; i += 1) {
      unseen = stepGame(unseen, null, 0.05).state; // +2.0s unseen
    }
    expect(unseen.crocGap).toBeCloseTo(gapAfterGrace, 5);
    expect(unseen.obstacles.length).toBe(obsCountAfterGrace);
    expect(unseen.prompt).toMatch(/step back|see/i);
  });

  it("freezes shield timers and skips obstacle collisions while paused out of frame so drops cannot steal hearts", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 77 });
    let state: CrocSwimState = {
      ...base,
      introSec: 0,
      hearts: 5,
      invulnerableSec: 0.6,
      crocGap: 0.3,
      obstacles: [{ id: "o-frozen", lane: 1, z: HERO_Z, kind: "baby_croc", hit: false }],
      gems: [],
      nextWaveIn: 99,
    };

    const dropEvents: GameSoundEvent[] = [];
    for (let i = 0; i < 20; i += 1) {
      const r = stepGame(state, null, 0.05); // 1.0s unseen (> 0.4s grace)
      state = r.state;
      dropEvents.push(...r.events);
    }

    expect(state.invulnerableSec).toBeGreaterThan(0.1);
    expect(state.obstacles[0]?.hit).toBe(false);
    expect(dropEvents).not.toContain("bonk");

    // Returning to frame keeps all 5 hearts because shield did not expire while paused out of frame
    const back = stepGame(state, makePose(), 0.05);
    expect(back.state.hearts).toBe(5);
  });

  it("plays end-to-end in Practice Mode using KeyboardPoseController arrows and alternating Q/E", () => {
    const keyboard = new KeyboardPoseController();
    let state: CrocSwimState = {
      ...kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 55 }),
      obstacles: [],
      gems: [{ id: "g-left", lane: 0, z: HERO_Z - 0.15, kind: "emerald", collected: false }],
      nextWaveIn: 99,
    };

    let nowMs = 0;
    // Hold ArrowLeft and alternate Q / E taps
    keyboard.onKeyDown("ArrowLeft");
    for (let cycle = 0; cycle < 4; cycle += 1) {
      keyboard.onKeyDown("q");
      for (let i = 0; i < 5; i += 1) {
        nowMs += 50;
        state = stepGame(state, keyboard.detect(null, nowMs), 0.05).state;
      }
      keyboard.onKeyUp("q");
      for (let i = 0; i < 6; i += 1) {
        nowMs += 50;
        state = stepGame(state, keyboard.detect(null, nowMs), 0.05).state;
      }

      keyboard.onKeyDown("e");
      for (let i = 0; i < 5; i += 1) {
        nowMs += 50;
        state = stepGame(state, keyboard.detect(null, nowMs), 0.05).state;
      }
      keyboard.onKeyUp("e");
      for (let i = 0; i < 6; i += 1) {
        nowMs += 50;
        state = stepGame(state, keyboard.detect(null, nowMs), 0.05).state;
      }
    }
    keyboard.onKeyUp("ArrowLeft");

    expect(state.targetLane).toBe(0);
    expect(state.lanePos).toBeLessThan(0.2);
    expect(state.cleanStrokes).toBeGreaterThanOrEqual(4);
    expect(state.swimSpeed).toBeGreaterThan(SWIM_SAFE_SPEED);
    expect(state.reps).toBe(1);
    expect(state.score).toBeGreaterThan(20);
  });

  it("summarizes stars at 12 and 25 gems with gems, strokes, and meters swum", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 1 });
    const oneStar = kidsCrocSwimEngine.summarize({ ...base, reps: 5, cleanStrokes: 14, distanceMeters: 85.4, score: 120 }, 90);
    const twoStars = kidsCrocSwimEngine.summarize({ ...base, reps: 12, cleanStrokes: 30, distanceMeters: 162.2, score: 380 }, 90);
    const threeStars = kidsCrocSwimEngine.summarize({ ...base, reps: 25, cleanStrokes: 54, distanceMeters: 284.7, score: 940 }, 90);

    expect(oneStar.stars).toBe(1);
    expect(twoStars.stars).toBe(2);
    expect(threeStars.stars).toBe(3);
    expect(threeStars.detail).toMatch(/25 gems/i);
    expect(threeStars.detail).toMatch(/54/);
    expect(threeStars.detail).toMatch(/285\s*m/i);
  });
});

interface CanvasCall {
  method: string;
  args: unknown[];
}

function createStrictCanvasRecorder() {
  const calls: CanvasCall[] = [];
  const problems: string[] = [];
  const colorPattern = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\([0-9.,%\s/-]+\)|hsla?\([0-9.,%\s/a-z-]+\)|transparent|[a-z]+)$/i;
  const badToken = /NaN|undefined|null|Infinity/;
  let depth = 0;

  const checkColor = (where: string, val: unknown) => {
    if (typeof val === "object" && val !== null) return; // gradient
    if (typeof val !== "string" || badToken.test(val) || !colorPattern.test(val.trim())) {
      problems.push(`${where} got invalid color ${String(val)}`);
    }
  };
  const record = (method: string, args: unknown[]) => {
    calls.push({ method, args });
    args.forEach((arg, index) => {
      if (typeof arg === "number" && !Number.isFinite(arg)) problems.push(`${method} arg ${index} is ${String(arg)}`);
    });
  };
  const makeGrad = (kind: string, args: unknown[]) => {
    record(`create${kind}Gradient`, args);
    return {
      addColorStop(offset: number, color: string) {
        if (!Number.isFinite(offset) || offset < 0 || offset > 1) problems.push(`gradient offset ${String(offset)}`);
        checkColor("addColorStop", color);
      },
    };
  };

  const raw: Record<string, unknown> = {
    fillStyle: "#000000",
    strokeStyle: "#000000",
    globalAlpha: 1,
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "10px sans-serif",
    textAlign: "start",
    textBaseline: "alphabetic",
    save: () => {
      record("save", []);
      depth += 1;
    },
    restore: () => {
      record("restore", []);
      depth -= 1;
      if (depth < 0) problems.push("restore without matching save");
    },
    arc: (...args: unknown[]) => {
      record("arc", args);
      if (typeof args[2] === "number" && args[2] < 0) problems.push(`arc negative radius ${args[2]}`);
    },
    arcTo: (...args: unknown[]) => {
      record("arcTo", args);
      if (typeof args[4] === "number" && args[4] < 0) problems.push(`arcTo negative radius ${args[4]}`);
    },
    ellipse: (...args: unknown[]) => {
      record("ellipse", args);
      if ((typeof args[2] === "number" && args[2] < 0) || (typeof args[3] === "number" && args[3] < 0)) {
        problems.push(`ellipse negative radius ${String(args[2])}, ${String(args[3])}`);
      }
    },
    scale: (...args: unknown[]) => {
      record("scale", args);
      if (args[0] === 0 || args[1] === 0) problems.push("scale zero axis");
    },
    fillText: (...args: unknown[]) => {
      record("fillText", args);
      if (typeof args[0] !== "string" || badToken.test(args[0])) problems.push(`fillText bad text ${String(args[0])}`);
      if (args.length > 3 && !(typeof args[3] === "number" && args[3] > 0)) problems.push("fillText invalid maxWidth");
    },
    strokeText: (...args: unknown[]) => {
      record("strokeText", args);
      if (typeof args[0] !== "string" || badToken.test(args[0])) problems.push(`strokeText bad text ${String(args[0])}`);
    },
    createLinearGradient: (...args: unknown[]) => makeGrad("Linear", args),
    createRadialGradient: (...args: unknown[]) => makeGrad("Radial", args),
    setLineDash: (...args: unknown[]) => record("setLineDash", args),
    beginPath: () => record("beginPath", []),
    closePath: () => record("closePath", []),
    moveTo: (...args: unknown[]) => record("moveTo", args),
    lineTo: (...args: unknown[]) => record("lineTo", args),
    quadraticCurveTo: (...args: unknown[]) => record("quadraticCurveTo", args),
    bezierCurveTo: (...args: unknown[]) => record("bezierCurveTo", args),
    rect: (...args: unknown[]) => record("rect", args),
    fillRect: (...args: unknown[]) => record("fillRect", args),
    strokeRect: (...args: unknown[]) => record("strokeRect", args),
    fill: () => record("fill", []),
    stroke: () => record("stroke", []),
    clip: () => record("clip", []),
    translate: (...args: unknown[]) => record("translate", args),
    rotate: (...args: unknown[]) => record("rotate", args),
  };

  const ctx = new Proxy(raw, {
    set(target, prop, value) {
      if (prop === "fillStyle" || prop === "strokeStyle") checkColor(String(prop), value);
      if (prop === "lineWidth" && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
        problems.push(`invalid lineWidth ${String(value)}`);
      }
      if (prop === "globalAlpha" && (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)) {
        problems.push(`invalid globalAlpha ${String(value)}`);
      }
      target[String(prop)] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  return { ctx, calls, problems, depth: () => depth };
}

function makeStage(ctx: CanvasRenderingContext2D, overrides: Partial<Stage> = {}): Stage {
  const w = overrides.w ?? 640;
  const h = overrides.h ?? 480;
  return {
    ctx,
    w,
    h,
    u: Math.sqrt(w * h),
    clock: 1.2,
    reduced: false,
    cameraShown: false,
    buddy: "sparky",
    pose: makePose(),
    ...overrides,
  };
}

describe("crocSwimLayer perspective river renderer", () => {
  it("projects river points monotonically from narrow horizon (z=0) to wide foreground (z=1)", () => {
    const rec = createStrictCanvasRecorder();
    const stage = makeStage(rec.ctx, { w: 800, h: 600 });

    const farLeft = projectRiverPoint(stage, 0, 0);
    const farCenter = projectRiverPoint(stage, 1, 0);
    const farRight = projectRiverPoint(stage, 2, 0);
    const nearLeft = projectRiverPoint(stage, 0, 1);
    const nearCenter = projectRiverPoint(stage, 1, 1);
    const nearRight = projectRiverPoint(stage, 2, 1);

    expect(farCenter.y).toBeCloseTo(600 * 0.24, 1);
    expect(nearCenter.y).toBeCloseTo(600 * 0.98, 1);
    expect(nearCenter.scale).toBeGreaterThan(farCenter.scale);
    expect(nearCenter.laneWidth).toBeGreaterThan(farCenter.laneWidth);
    expect(farLeft.x).toBeLessThan(farCenter.x);
    expect(farCenter.x).toBeLessThan(farRight.x);
    expect(nearLeft.x).toBeLessThan(farLeft.x);
    expect(nearRight.x).toBeGreaterThan(farRight.x);
  });

  it("renders cleanly with zero canvas problems across Avatar View, Camera View, all entities, states, reduced motion, and edge cases", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 42, buddy: "pip" });
    const richState: CrocSwimState = {
      ...base,
      activeStyle: "freestyle",
      swimSpeed: 0.9,
      crocGap: 0.2,
      invulnerableSec: 1.2,
      stumbleSec: 0.3,
      chompSec: 0.5,
      scrollOffset: 4.5,
      distanceMeters: 92,
      lanePos: 0.4,
      targetLane: 0,
      obstacles: [
        { id: "o1", lane: 0, z: 0.25, kind: "log", hit: false },
        { id: "o2", lane: 1, z: 0.45, kind: "rock", hit: false },
        { id: "o3", lane: 2, z: 0.65, kind: "baby_croc", hit: false },
      ],
      gems: [
        { id: "g1", lane: 1, z: 0.2, kind: "sapphire", collected: false },
        { id: "g2", lane: 1, z: 0.35, kind: "emerald", collected: false },
        { id: "g3", lane: 2, z: 0.52, kind: "ruby", collected: false },
        { id: "g-pre", lane: 0, z: -0.1, kind: "sapphire", collected: false },
      ],
    };

    // Avatar View (Freestyle + Turbo + Danger + Shield + Chomp)
    const avatarRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(avatarRec.ctx, { cameraShown: false }), richState);
    expect(avatarRec.problems).toEqual([]);
    expect(avatarRec.depth()).toBe(0);
    expect(avatarRec.calls.length).toBeGreaterThan(40);

    // Camera View (Breaststroke)
    const camRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(camRec.ctx, { cameraShown: true, buddy: "puddles" }), {
      ...richState,
      activeStyle: "breaststroke",
      swimSpeed: 0.62,
      invulnerableSec: 0,
      stumbleSec: 0,
      chompSec: 0,
      crocGap: 0.72,
    });
    expect(camRec.problems).toEqual([]);
    expect(camRec.depth()).toBe(0);

    // Reduced motion produces identical output regardless of clock or decorative scrollOffset
    const redBase: CrocSwimState = { ...richState, obstacles: [], gems: [] };
    const redA = createStrictCanvasRecorder();
    const redB = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(redA.ctx, { reduced: true, clock: 0 }), { ...redBase, scrollOffset: 0 });
    drawCrocSwim(makeStage(redB.ctx, { reduced: true, clock: 5 }), { ...redBase, scrollOffset: 0.5 });
    expect(redA.problems).toEqual([]);
    expect(redA.calls).toEqual(redB.calls);

    // Tiny viewport & NaN edge values never produce invalid canvas args
    const tinyRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(tinyRec.ctx, { w: 160, h: 120 }), {
      ...richState,
      lanePos: Number.NaN,
      crocGap: Number.NaN,
      swimSpeed: Number.NaN,
      scrollOffset: Number.NaN,
    });
    expect(tinyRec.problems).toEqual([]);
    expect(tinyRec.depth()).toBe(0);
  });

  it("hides the chaser crocodile while safely ahead (crocGap >= CROC_VISIBLE_GAP), draws the kid intro banner, and pulses a SWIM cue when idle", () => {
    const base = kidsCrocSwimEngine.createInitialState({ durationSec: 90, seed: 42, buddy: "sparky" });

    // Opening intro banner appears with clear kid-friendly swim text and no chaser crocodile yet
    const introRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(introRec.ctx, { pose: makePose({ source: "practice" }) }), {
      ...base,
      introSec: 3.5,
      crocGap: 1.0,
    });
    expect(introRec.problems).toEqual([]);
    const introTexts = introRec.calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0]));
    expect(introTexts.some((t) => /move your arms to swim/i.test(t))).toBe(true);
    expect(introTexts.some((t) => /Q & E/i.test(t))).toBe(true);

    // Safe swimming (crocGap >= CROC_VISIBLE_GAP, no intro) draws fewer shapes than danger (croc visible)
    const farRec = createStrictCanvasRecorder();
    const nearRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(farRec.ctx), {
      ...base,
      introSec: 0,
      swimSpeed: 0.6,
      crocGap: CROC_VISIBLE_GAP + 0.1,
      chompSec: 0,
    });
    drawCrocSwim(makeStage(nearRec.ctx), {
      ...base,
      introSec: 0,
      swimSpeed: 0.6,
      crocGap: 0.25,
      chompSec: 0,
    });
    expect(farRec.problems).toEqual([]);
    expect(nearRec.problems).toEqual([]);
    expect(nearRec.calls.length).toBeGreaterThan(farRec.calls.length + 15);

    // Slow/idle after intro draws pulsing SWIM cue on canvas
    const idleRec = createStrictCanvasRecorder();
    drawCrocSwim(makeStage(idleRec.ctx), {
      ...base,
      introSec: 0,
      swimSpeed: SWIM_MIN_SPEED,
      crocGap: 0.6,
    });
    expect(idleRec.problems).toEqual([]);
    const idleTexts = idleRec.calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0]));
    expect(idleTexts.some((t) => /move your arms/i.test(t))).toBe(true);
  });
});
