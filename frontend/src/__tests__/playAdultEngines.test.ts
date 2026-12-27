import { describe, expect, it } from "vitest";

import { adultHighKneesEngine, type HighKneesState } from "../play/engines/adultHighKnees";
import { adultOverheadTapEngine, type OverheadTapState } from "../play/engines/adultOverheadTap";
import { adultSideStepEngine, type SideStepState } from "../play/engines/adultSideStep";
import { adultSquatsEngine, type SquatsState } from "../play/engines/adultSquats";
import { createRng, roundDurationMin } from "../play/engines/engineUtils";
import {
  DEFAULT_CALIBRATION,
  type BodyPose,
  type GameEngine,
  type GameSoundEvent,
  type Landmark2D,
  type StandingCalibration,
} from "../play/types";

const FRAME = 1 / 30;
const JARGON = /MediaPipe|WASM|PITSS|FITT|\bMET\b/;

function lm(x: number, y: number, visibility = 0.9): Landmark2D {
  return { x, y, visibility };
}

/** A mirrored, front-facing standing pose in normalized space. `left*` sits on the left of the screen. */
function makePose(overrides: Partial<BodyPose> = {}): BodyPose {
  return {
    timestampMs: 0,
    source: "practice",
    nose: lm(0.5, 0.15),
    leftShoulder: lm(0.4, 0.3),
    rightShoulder: lm(0.6, 0.3),
    leftElbow: lm(0.35, 0.42),
    rightElbow: lm(0.65, 0.42),
    leftWrist: lm(0.32, 0.54),
    rightWrist: lm(0.68, 0.54),
    leftHip: lm(0.44, 0.56),
    rightHip: lm(0.56, 0.56),
    leftKnee: lm(0.43, 0.72),
    rightKnee: lm(0.57, 0.72),
    leftAnkle: lm(0.43, 0.88),
    rightAnkle: lm(0.57, 0.88),
    head: lm(0.5, 0.15),
    leftHand: lm(0.32, 0.54),
    rightHand: lm(0.68, 0.54),
    hipCenter: lm(0.5, 0.56),
    shoulderCenter: lm(0.5, 0.3),
    leftFoot: lm(0.43, 0.9),
    rightFoot: lm(0.57, 0.9),
    ...overrides,
  };
}

interface RunOptions {
  dtSec?: number;
  calibration?: StandingCalibration;
  reducedMotion?: boolean;
}

/** Steps `engine` for `seconds` with a constant pose and gathers every sound event emitted along the way. */
function run<TState>(
  engine: GameEngine<TState>,
  initial: TState,
  pose: BodyPose | null,
  seconds: number,
  options: RunOptions = {},
): { state: TState; events: GameSoundEvent[] } {
  const dtSec = options.dtSec ?? FRAME;
  const frames = Math.max(1, Math.round(seconds / dtSec));
  let state = initial;
  const events: GameSoundEvent[] = [];
  for (let i = 0; i < frames; i += 1) {
    const result = engine.step(state, {
      dtSec,
      pose,
      calibration: options.calibration ?? DEFAULT_CALIBRATION,
      reducedMotion: options.reducedMotion ?? false,
    });
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

function expectFiniteNumbers(value: unknown, path = "state"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} should be finite`).toBe(true);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => expectFiniteNumbers(item, `${path}[${index}]`));
  } else if (value && typeof value === "object") {
    Object.entries(value).forEach(([key, item]) => expectFiniteNumbers(item, `${path}.${key}`));
  }
}

function squatPose(hipY: number): BodyPose {
  return makePose({ hipCenter: lm(0.5, hipY) });
}

describe("engineUtils", () => {
  it("makes the same random sequence from the same seed and a different one from another seed", () => {
    const a = createRng(1234);
    const b = createRng(1234);
    const c = createRng(99);
    const seqA = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(seqA);
    expect([c.next(), c.next(), c.next()]).not.toEqual(seqA);
    expect(seqA.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it("rounds played time to 0.1 min with a 0.1 min floor", () => {
    expect(roundDurationMin(42)).toBe(0.7);
    expect(roundDurationMin(3)).toBe(0.1);
    expect(roundDurationMin(0)).toBe(0.1);
    expect(roundDurationMin(120)).toBe(2);
    expect(roundDurationMin(Number.NaN)).toBe(0.1);
  });
});

describe("adultSquatsEngine", () => {
  it("calibrates the glow line and the standing return line from the player's own baseline", () => {
    const initial = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    expect(initial.kind).toBe("adult_squats");
    expect(initial.phase).toBe("standing");
    expect(initial.cooldownSec).toBe(0.45);
    expect(initial.prompt).toBe("Drop your hips below the glow line!");

    const tall: StandingCalibration = { standingHipY: 0.5, standingShoulderY: 0.24, standingAnkleY: 0.9, torsoHeight: 0.26, calibrated: true };
    const { state } = run(adultSquatsEngine, initial, squatPose(0.5), FRAME, { calibration: tall });
    expect(state.targetLineY).toBeCloseTo(0.5 + Math.max(0.08, 0.26 * 0.34), 6);
    expect(state.standingLineY).toBeCloseTo(0.5 + Math.max(0.03, 0.26 * 0.14), 6);

    const huge: StandingCalibration = { standingHipY: 0.8, standingShoulderY: 0.4, standingAnkleY: 0.95, torsoHeight: 0.4, calibrated: true };
    const clamped = run(adultSquatsEngine, initial, squatPose(0.8), FRAME, { calibration: huge }).state;
    expect(clamped.targetLineY).toBe(0.84);

    const low: StandingCalibration = { standingHipY: 0.3, standingShoulderY: 0.1, standingAnkleY: 0.8, torsoHeight: 0.2, calibrated: true };
    const floored = run(adultSquatsEngine, initial, squatPose(0.3), FRAME, { calibration: low }).state;
    expect(floored.targetLineY).toBe(0.48);
  });

  it("counts exactly one rep for a dip below the line and a return upright, and coaches along the way", () => {
    let { state } = run(adultSquatsEngine, adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 }), squatPose(0.56), 0.2);
    expect(state.reps).toBe(0);
    expect(state.phase).toBe("standing");
    expect(state.chargeProgress).toBe(0);

    const firstDownFrame = run(adultSquatsEngine, state, squatPose(0.7), FRAME);
    expect(firstDownFrame.state.chargeProgress).toBeGreaterThan(0);
    expect(firstDownFrame.state.chargeProgress).toBeLessThan(1);

    const down = run(adultSquatsEngine, state, squatPose(0.7), 0.4);
    state = down.state;
    expect(state.phase).toBe("down");
    expect(state.chargeProgress).toBeGreaterThan(0.95);
    expect(state.reps).toBe(0);
    expect(state.prompt).toBe("Nice depth — drive back up!");
    expect(down.events).toEqual([]);

    const up = adultSquatsEngine.step(state, { dtSec: FRAME, pose: squatPose(0.56), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    state = up.state;
    expect(state.reps).toBe(1);
    expect(state.combo).toBe(1);
    expect(state.maxCombo).toBe(1);
    expect(state.score).toBe(10);
    expect(state.phase).toBe("standing");
    expect(state.prompt).toBe("Great squat!");
    expect(state.cooldownRemainingSec).toBeGreaterThan(0.4);
    expect(up.events).toEqual(["rep"]);
    expect(state.particles).toHaveLength(12);

    const settled = run(adultSquatsEngine, state, squatPose(0.56), 1.2);
    expect(settled.state.reps).toBe(1);
    expect(settled.state.prompt).toBe("Drop your hips below the glow line!");
    expect(settled.state.cooldownRemainingSec).toBe(0);
  });

  it("does not double-count a noisy dip, and ignores jitter inside the 450 ms cooldown", () => {
    let state = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    state = run(adultSquatsEngine, state, squatPose(0.56), 0.2).state;

    // Wobbling between the glow line and the standing line while down never completes a rep.
    state = run(adultSquatsEngine, state, squatPose(0.7), 0.3).state;
    for (let i = 0; i < 12; i += 1) {
      state = run(adultSquatsEngine, state, squatPose(i % 2 === 0 ? 0.62 : 0.7), FRAME).state;
    }
    expect(state.phase).toBe("down");
    expect(state.reps).toBe(0);

    state = run(adultSquatsEngine, state, squatPose(0.56), FRAME).state;
    expect(state.reps).toBe(1);

    // About 330 ms of dipping and rising right after the rep: still one rep.
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      const result = run(adultSquatsEngine, state, squatPose(i % 2 === 0 ? 0.72 : 0.56), FRAME);
      state = result.state;
      events.push(...result.events);
    }
    expect(state.reps).toBe(1);
    expect(state.combo).toBe(1);
    expect(events).toEqual([]);

    // Once the cooldown is over, the next honest squat counts and builds the combo.
    state = run(adultSquatsEngine, state, squatPose(0.56), 0.5).state;
    state = run(adultSquatsEngine, state, squatPose(0.72), 0.3).state;
    const second = run(adultSquatsEngine, state, squatPose(0.56), 0.2);
    expect(second.state.reps).toBe(2);
    expect(second.state.combo).toBe(2);
    expect(second.state.score).toBe(10 + 20);
    expect(second.events).toEqual(["rep"]);
  });

  it("announces a combo on every 5th rep", () => {
    let state = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    const allEvents: GameSoundEvent[] = [];
    for (let rep = 0; rep < 5; rep += 1) {
      state = run(adultSquatsEngine, state, squatPose(0.56), 0.6).state;
      state = run(adultSquatsEngine, state, squatPose(0.72), 0.3).state;
      const up = run(adultSquatsEngine, state, squatPose(0.56), 0.2);
      state = up.state;
      allEvents.push(...up.events);
    }
    expect(state.reps).toBe(5);
    expect(allEvents.filter((event) => event === "rep")).toHaveLength(5);
    expect(allEvents.filter((event) => event === "combo")).toHaveLength(1);
    expect(state.score).toBe(10 + 20 + 30 + 40 + 40);
  });

  it("keeps the last state, and decays the charge, while nobody is in view", () => {
    let state = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    state = run(adultSquatsEngine, state, squatPose(0.56), 0.2).state;
    state = run(adultSquatsEngine, state, squatPose(0.7), 0.4).state;
    const hidden = run(adultSquatsEngine, state, null, 1);
    expect(hidden.state.reps).toBe(0);
    expect(hidden.state.chargeProgress).toBeLessThan(0.1);
    expect(hidden.events).toEqual([]);
    expect(hidden.state.prompt).toMatch(/hips/i);
  });

  it("emits fewer, shorter burst particles with reduced motion", () => {
    const rep = (reducedMotion: boolean) => {
      let state = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
      state = run(adultSquatsEngine, state, squatPose(0.56), 0.2, { reducedMotion }).state;
      state = run(adultSquatsEngine, state, squatPose(0.72), 0.3, { reducedMotion }).state;
      return run(adultSquatsEngine, state, squatPose(0.56), FRAME, { reducedMotion }).state;
    };
    const full = rep(false);
    const calm = rep(true);
    expect(full.particles).toHaveLength(12);
    expect(calm.particles.length).toBeLessThanOrEqual(4);
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(Math.max(...calm.particles.map((particle) => particle.maxLife))).toBeLessThan(Math.max(...full.particles.map((particle) => particle.maxLife)));
  });

  it("clamps a huge dtSec (tab resume) to 0.1 s and never produces NaN", () => {
    let state = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    state = run(adultSquatsEngine, state, squatPose(0.56), 0.2).state;
    state = run(adultSquatsEngine, state, squatPose(0.72), 0.3).state;
    state = run(adultSquatsEngine, state, squatPose(0.56), FRAME).state;
    const before = state.cooldownRemainingSec;

    const jump = adultSquatsEngine.step(state, { dtSec: 5, pose: squatPose(0.56), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(before - jump.state.cooldownRemainingSec).toBeCloseTo(0.1, 6);
    expect(jump.state.cooldownRemainingSec).toBeGreaterThan(0.3);
    expectFiniteNumbers(jump.state);

    for (const dtSec of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      const odd = adultSquatsEngine.step(state, { dtSec, pose: squatPose(0.56), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expectFiniteNumbers(odd.state);
    }
  });

  it("does not mutate the state it was given", () => {
    const state = run(adultSquatsEngine, adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 }), squatPose(0.72), 0.3).state;
    const snapshot = structuredClone(state);
    adultSquatsEngine.step(state, { dtSec: FRAME, pose: squatPose(0.56), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(state).toEqual(snapshot);
  });

  it("summarizes honestly in plain language", () => {
    const base: SquatsState = adultSquatsEngine.createInitialState({ durationSec: 120, seed: 5 });
    const none = adultSquatsEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "adult_squats", reps: 0, score: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });

    const some = adultSquatsEngine.summarize({ ...base, reps: 9, maxCombo: 5, score: 260 }, 42);
    expect(some).toMatchObject({ reps: 9, maxCombo: 5, score: 260, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(adultSquatsEngine.summarize({ ...base, reps: 20 }, 120).stars).toBe(3);
    expect(adultSquatsEngine.summarize({ ...base, reps: 1 }, 3).durationMin).toBe(0.1);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
    expect(some.headline).toMatch(/9/);
  });
});

describe("adultHighKneesEngine", () => {
  const neutral = makePose();
  const leftUp = makePose({ leftKnee: lm(0.43, 0.5) });
  const rightUp = makePose({ rightKnee: lm(0.57, 0.5) });
  const bothUp = makePose({ leftKnee: lm(0.43, 0.5), rightKnee: lm(0.57, 0.5) });

  it("starts on the left with rings pulsing at hip height and a clear prompt", () => {
    const initial = adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 });
    expect(initial.kind).toBe("adult_high_knees");
    expect(initial.expectedSide).toBe("left");
    expect(initial.leftRingX).toBe(0.38);
    expect(initial.rightRingX).toBe(0.62);
    expect(initial.cooldownSec).toBe(0.25);
    expect(initial.prompt).toBe("Lift your left knee into the ring!");
    expect(initial.rings.map((ring) => ring.id)).toEqual(["ring-left", "ring-right"]);
    expect(initial.rings.map((ring) => ring.active)).toEqual([true, false]);

    const tall: StandingCalibration = { standingHipY: 0.5, standingShoulderY: 0.24, standingAnkleY: 0.9, torsoHeight: 0.26, calibrated: true };
    const stepped = run(adultHighKneesEngine, initial, neutral, FRAME, { calibration: tall }).state;
    expect(stepped.targetLineY).toBeCloseTo(0.54, 6);
    expect(stepped.rings.every((ring) => ring.y === stepped.targetLineY)).toBe(true);

    const clampedHigh = run(adultHighKneesEngine, initial, neutral, FRAME, { calibration: { ...tall, standingHipY: 0.9 } }).state;
    expect(clampedHigh.targetLineY).toBe(0.72);
    const clampedLow = run(adultHighKneesEngine, initial, neutral, FRAME, { calibration: { ...tall, standingHipY: 0.2 } }).state;
    expect(clampedLow.targetLineY).toBe(0.42);
  });

  it("scores the left knee, flips to the right, and ignores a repeat on the same side", () => {
    let state = run(adultHighKneesEngine, adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 }), neutral, 0.2).state;
    expect(state.reps).toBe(0);

    const hit = adultHighKneesEngine.step(state, { dtSec: FRAME, pose: leftUp, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    state = hit.state;
    expect(hit.events).toEqual(["rep"]);
    expect(state.reps).toBe(1);
    expect(state.streak).toBe(1);
    expect(state.combo).toBe(1);
    expect(state.score).toBe(10);
    expect(state.expectedSide).toBe("right");
    expect(state.prompt).toBe("Now your right knee!");
    expect(state.rings.map((ring) => ring.active)).toEqual([false, true]);
    expect(state.particles).toHaveLength(12);
    expect(state.cooldownRemainingSec).toBeGreaterThan(0.2);

    // Lifting the left knee again while the right one is expected does not count, even after the cooldown.
    const repeat = run(adultHighKneesEngine, state, leftUp, 0.6);
    expect(repeat.state.reps).toBe(1);
    expect(repeat.events).toEqual([]);
    state = run(adultHighKneesEngine, repeat.state, neutral, 0.1).state;

    const right = run(adultHighKneesEngine, state, rightUp, 0.4);
    expect(right.state.reps).toBe(2);
    expect(right.state.streak).toBe(2);
    expect(right.state.score).toBe(10 + 20);
    expect(right.state.expectedSide).toBe("left");
    expect(right.state.prompt).toBe("Lift your left knee into the ring!");
    expect(right.events).toEqual(["rep"]);
  });

  it("waits 0.25 s after a beat before the next one can land", () => {
    let state = run(adultHighKneesEngine, adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 }), neutral, 0.2).state;
    state = run(adultHighKneesEngine, state, leftUp, FRAME).state;
    expect(state.reps).toBe(1);

    state = run(adultHighKneesEngine, state, neutral, 0.1).state;
    const early = run(adultHighKneesEngine, state, rightUp, 0.1);
    expect(early.state.reps).toBe(1);
    expect(early.events).toEqual([]);

    const later = run(adultHighKneesEngine, early.state, rightUp, 0.1);
    expect(later.state.reps).toBe(2);
    expect(later.events).toEqual(["rep"]);
    expect(later.state.expectedSide).toBe("left");
  });

  it("only counts a lift when that knee came back down first", () => {
    let state = run(adultHighKneesEngine, adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 }), neutral, 0.2).state;
    state = run(adultHighKneesEngine, state, bothUp, FRAME).state;
    expect(state.reps).toBe(1);
    expect(state.expectedSide).toBe("right");

    // The right knee was already up when its turn came, so holding it there is not a beat, however long.
    const held = run(adultHighKneesEngine, state, bothUp, 0.8);
    expect(held.state.reps).toBe(1);
    expect(held.events).toEqual([]);

    state = run(adultHighKneesEngine, held.state, neutral, 0.1).state;
    state = run(adultHighKneesEngine, state, rightUp, 0.1).state;
    expect(state.reps).toBe(2);
    expect(state.expectedSide).toBe("left");

    // The left knee was down, so lifting it counts once; holding both up afterwards adds nothing.
    const lifted = run(adultHighKneesEngine, state, bothUp, 1);
    expect(lifted.state.reps).toBe(3);
    expect(lifted.state.expectedSide).toBe("right");
    state = run(adultHighKneesEngine, lifted.state, neutral, 0.1).state;
    expect(run(adultHighKneesEngine, state, rightUp, 0.1).state.reps).toBe(4);
  });

  it("drops the streak after a long pause and ignores a hidden knee", () => {
    let state = run(adultHighKneesEngine, adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 }), neutral, 0.2).state;
    state = run(adultHighKneesEngine, state, leftUp, FRAME).state;
    expect(state.streak).toBe(1);

    const gone = run(adultHighKneesEngine, state, makePose({ leftKnee: null, rightKnee: null }), 0.5);
    expect(gone.state.reps).toBe(1);
    expect(gone.events).toEqual([]);

    const paused = run(adultHighKneesEngine, state, neutral, 5);
    expect(paused.state.streak).toBe(0);
    expect(paused.state.maxCombo).toBe(1);
    expect(paused.state.reps).toBe(1);
  });

  it("emits fewer burst particles with reduced motion, clamps dtSec and stays finite", () => {
    const base = run(adultHighKneesEngine, adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 }), neutral, 0.2, { reducedMotion: true }).state;
    const calm = run(adultHighKneesEngine, base, leftUp, FRAME, { reducedMotion: true }).state;
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThanOrEqual(4);

    const jump = adultHighKneesEngine.step(calm, { dtSec: 5, pose: neutral, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(calm.cooldownRemainingSec - jump.state.cooldownRemainingSec).toBeCloseTo(0.1, 6);
    expect(jump.state.streak).toBe(1);
    expectFiniteNumbers(jump.state);
  });

  it("summarizes honestly in plain language", () => {
    const base: HighKneesState = adultHighKneesEngine.createInitialState({ durationSec: 120, seed: 3 });
    const none = adultHighKneesEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "adult_high_knees", reps: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });
    const some = adultHighKneesEngine.summarize({ ...base, reps: 30, maxCombo: 14, score: 700 }, 42);
    expect(some).toMatchObject({ reps: 30, maxCombo: 14, score: 700, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(adultHighKneesEngine.summarize({ ...base, reps: 80 }, 120).stars).toBe(3);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});

describe("adultOverheadTapEngine", () => {
  const tallCalibration: StandingCalibration = { standingHipY: 0.62, standingShoulderY: 0.4, standingAnkleY: 0.92, torsoHeight: 0.22, calibrated: true };

  function handsAt(x: number, y: number, hand: "leftHand" | "rightHand" = "leftHand"): BodyPose {
    return makePose({ [hand]: lm(x, y) });
  }

  it("keeps two luminous orbs above the shoulder line, spread over different zones", () => {
    const initial = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    expect(initial.kind).toBe("adult_overhead_tap");
    expect(initial.orbs).toHaveLength(2);
    expect(initial.prompt).toBe("Reach up and pop the glowing orbs!");
    for (const orb of initial.orbs) {
      expect(orb).toMatchObject({ radius: 0.075, hitRadius: 0.11, ageSec: 0, maxAgeSec: 4.5 });
      expect(orb.y).toBeGreaterThanOrEqual(0.12);
      expect(orb.y).toBeLessThanOrEqual(0.28);
      expect(orb.x).toBeGreaterThan(0.05);
      expect(orb.x).toBeLessThan(0.95);
      expect(orb.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(new Set(initial.orbs.map((orb) => orb.id)).size).toBe(2);
    expect(new Set(initial.orbs.map((orb) => orb.zone)).size).toBe(2);

    const again = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    expect(again.orbs).toEqual(initial.orbs);

    const tallOrbs = run(adultOverheadTapEngine, initial, makePose(), FRAME, { calibration: tallCalibration }).state.orbs;
    expect(tallOrbs).toHaveLength(2);
    let state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 11 });
    for (let i = 0; i < 40; i += 1) {
      state = run(adultOverheadTapEngine, state, handsAt(state.orbs[0]?.x ?? 0.5, state.orbs[0]?.y ?? 0.2), FRAME, { calibration: tallCalibration }).state;
      for (const orb of state.orbs) {
        expect(orb.y).toBeGreaterThanOrEqual(0.12);
        expect(orb.y).toBeLessThanOrEqual(Math.max(0.24, tallCalibration.standingShoulderY - 0.02));
      }
    }
  });

  it("pops an orb touched by either hand, scores it, and replaces it", () => {
    let state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const [first, second] = state.orbs;
    if (!first || !second) throw new Error("expected two orbs");

    const miss = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(first.x + 0.12, first.y), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(miss.events).toEqual([]);
    expect(miss.state.reps).toBe(0);

    const pop = adultOverheadTapEngine.step(miss.state, { dtSec: FRAME, pose: handsAt(first.x + 0.1, first.y), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    state = pop.state;
    expect(pop.events).toEqual(["pop"]);
    expect(state.reps).toBe(1);
    expect(state.combo).toBe(1);
    expect(state.score).toBe(10);
    expect(state.orbs).toHaveLength(2);
    expect(state.orbs.some((orb) => orb.id === first.id)).toBe(false);
    expect(state.orbs.some((orb) => orb.id === second.id)).toBe(true);
    expect(new Set(state.orbs.map((orb) => orb.zone)).size).toBe(2);
    expect(state.particles).toHaveLength(12);

    const target = state.orbs.find((orb) => orb.id === second.id);
    if (!target) throw new Error("second orb should still be there");
    const right = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(target.x, target.y, "rightHand"), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(right.events).toEqual(["pop"]);
    expect(right.state.reps).toBe(2);
    expect(right.state.combo).toBe(2);
    expect(right.state.score).toBe(10 + 20);
    expect(right.state.orbs).toHaveLength(2);
  });

  it("pops both orbs when both hands touch them in the same frame, and ignores hidden hands", () => {
    const state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const [first, second] = state.orbs;
    if (!first || !second) throw new Error("expected two orbs");
    const both = adultOverheadTapEngine.step(state, {
      dtSec: FRAME,
      pose: makePose({ leftHand: lm(first.x, first.y), rightHand: lm(second.x, second.y) }),
      calibration: DEFAULT_CALIBRATION,
      reducedMotion: false,
    });
    expect(both.events).toEqual(["pop", "pop"]);
    expect(both.state.reps).toBe(2);
    expect(both.state.score).toBe(10 + 20);
    expect(both.state.orbs).toHaveLength(2);

    const hidden = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: makePose({ leftHand: null, rightHand: null }), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(hidden.events).toEqual([]);
    expect(hidden.state.reps).toBe(0);
    expect(adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: null, calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state.reps).toBe(0);
  });

  it("builds combo points and announces every 5th combo", () => {
    let state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 21 });
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 5; i += 1) {
      const orb = state.orbs[0];
      if (!orb) throw new Error("expected an orb");
      const result = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(orb.x, orb.y), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      state = result.state;
      events.push(...result.events);
    }
    expect(state.reps).toBe(5);
    expect(state.combo).toBe(5);
    expect(state.maxCombo).toBe(5);
    expect(state.score).toBe(10 + 20 + 30 + 40 + 40);
    expect(events.filter((event) => event === "pop")).toHaveLength(5);
    expect(events.filter((event) => event === "combo")).toHaveLength(1);
    expect(events[events.length - 1]).toBe("combo");
  });

  it("lets an orb fade after 4.5 s, gently resets the combo, and respawns it", () => {
    let state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const orb = state.orbs[0];
    if (!orb) throw new Error("expected an orb");
    state = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(orb.x, orb.y), calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    expect(state.combo).toBe(1);
    const idsBefore = state.orbs.map((entry) => entry.id);

    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 47; i += 1) {
      const result = adultOverheadTapEngine.step(state, { dtSec: 0.1, pose: makePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      state = result.state;
      events.push(...result.events);
      expect(state.orbs).toHaveLength(2);
    }
    expect(state.combo).toBe(0);
    expect(state.maxCombo).toBe(1);
    expect(state.reps).toBe(1);
    expect(state.score).toBe(10);
    expect(events).toEqual([]);
    expect(state.orbs.every((entry) => !idsBefore.includes(entry.id))).toBe(true);
    expect(state.orbs.every((entry) => entry.ageSec < entry.maxAgeSec)).toBe(true);
  });

  it("emits fewer burst particles with reduced motion", () => {
    const state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const orb = state.orbs[0];
    if (!orb) throw new Error("expected an orb");
    const calm = adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(orb.x, orb.y), calibration: DEFAULT_CALIBRATION, reducedMotion: true }).state;
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThanOrEqual(4);
  });

  it("clamps a huge dtSec to 0.1 s: no early expiry, no extra orbs, no NaN", () => {
    const state = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const jump = adultOverheadTapEngine.step(state, { dtSec: 5, pose: makePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(jump.state.orbs).toHaveLength(2);
    expect(jump.state.orbs.map((orb) => orb.id)).toEqual(state.orbs.map((orb) => orb.id));
    for (const orb of jump.state.orbs) expect(orb.ageSec).toBeCloseTo(0.1, 6);
    expect(jump.events).toEqual([]);
    expectFiniteNumbers(jump.state);

    for (const dtSec of [Number.NaN, -2, Number.POSITIVE_INFINITY]) {
      const odd = adultOverheadTapEngine.step(state, { dtSec, pose: makePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expect(odd.state.orbs).toHaveLength(2);
      expectFiniteNumbers(odd.state);
    }
  });

  it("does not mutate the state it was given", () => {
    const state: OverheadTapState = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const snapshot = structuredClone(state);
    const orb = state.orbs[0];
    if (!orb) throw new Error("expected an orb");
    adultOverheadTapEngine.step(state, { dtSec: FRAME, pose: handsAt(orb.x, orb.y), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(state).toEqual(snapshot);
  });

  it("summarizes honestly in plain language", () => {
    const base: OverheadTapState = adultOverheadTapEngine.createInitialState({ durationSec: 120, seed: 7 });
    const none = adultOverheadTapEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "adult_overhead_tap", reps: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });
    const some = adultOverheadTapEngine.summarize({ ...base, reps: 14, maxCombo: 6, score: 380 }, 42);
    expect(some).toMatchObject({ reps: 14, maxCombo: 6, score: 380, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(adultOverheadTapEngine.summarize({ ...base, reps: 40 }, 120).stars).toBe(3);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});

describe("adultSideStepEngine", () => {
  function hipAt(x: number): BodyPose {
    return makePose({ hipCenter: lm(x, 0.56) });
  }

  /** Starts a game with the player already standing in the center lane and `activeLane` forced to `lane`. */
  function startedWithActive(lane: 0 | 1 | 2, standAt = 0.5): SideStepState {
    const initial = adultSideStepEngine.createInitialState({ durationSec: 120, seed: 9 });
    const settled = run(adultSideStepEngine, initial, hipAt(standAt), 0.2).state;
    return { ...settled, activeLane: lane };
  }

  it("lays out three floor lanes and lights one of them", () => {
    const initial = adultSideStepEngine.createInitialState({ durationSec: 120, seed: 9 });
    expect(initial.kind).toBe("adult_side_step");
    expect(initial.cooldownSec).toBe(0.35);
    expect([0, 1, 2]).toContain(initial.activeLane);
    expect(initial.lanes).toHaveLength(3);
    expect(initial.lanes.map((lane) => lane.id)).toEqual(["lane-0", "lane-1", "lane-2"]);
    expect(initial.lanes.filter((lane) => lane.active)).toHaveLength(1);
    expect(initial.lanes[initial.activeLane]?.active).toBe(true);
    expect(initial.prompt).toMatch(/lane/i);
  });

  it("scores a rep when the torso steps into the active lane, then lights a different lane", () => {
    const state = startedWithActive(2);
    expect(state.currentLane).toBe(1);
    expect(state.reps).toBe(0);

    const step = adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(step.events).toEqual(["rep"]);
    expect(step.state.reps).toBe(1);
    expect(step.state.combo).toBe(1);
    expect(step.state.maxCombo).toBe(1);
    expect(step.state.score).toBe(10);
    expect(step.state.currentLane).toBe(2);
    expect(step.state.activeLane).not.toBe(2);
    expect(step.state.lanes.filter((lane) => lane.active)).toHaveLength(1);
    expect(step.state.lanes[step.state.activeLane]?.active).toBe(true);
    expect(step.state.cooldownRemainingSec).toBeGreaterThan(0.3);
    expect(step.state.particles).toHaveLength(12);
    expect(step.state.prompt).toMatch(/nice/i);
  });

  it("does not hand out a free rep if the player starts inside the lit lane", () => {
    const initial = adultSideStepEngine.createInitialState({ durationSec: 120, seed: 9 });
    const forced = { ...initial, activeLane: 1 as const };
    const first = adultSideStepEngine.step(forced, { dtSec: FRAME, pose: hipAt(0.5), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(first.events).toEqual([]);
    expect(first.state.reps).toBe(0);
    expect(first.state.currentLane).toBe(1);
    expect(first.state.activeLane).not.toBe(1);
  });

  it("uses lane edges at 0.36 and 0.64", () => {
    const into = (x: number, active: 0 | 1 | 2) => {
      const state = startedWithActive(active, active === 1 ? 0.2 : 0.5);
      return adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(x), calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state.reps;
    };
    expect(into(0.3, 0)).toBe(1);
    expect(into(0.7, 2)).toBe(1);
    expect(into(0.5, 1)).toBe(1);
    expect(into(0.4, 0)).toBe(0);
    expect(into(0.6, 2)).toBe(0);
  });

  it("flickering at a lane edge never double-counts", () => {
    // In the right lane (just scored), with the center lane lit: x wobbling around 0.64 stays inside the dead zone.
    let state = startedWithActive(2);
    state = adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    state = run(adultSideStepEngine, state, hipAt(0.8), 0.6).state;
    expect(state.reps).toBe(1);

    state = { ...state, activeLane: 1 };
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 30; i += 1) {
      const result = run(adultSideStepEngine, state, hipAt([0.62, 0.66, 0.63, 0.67, 0.64][i % 5] ?? 0.64), FRAME);
      state = result.state;
      events.push(...result.events);
    }
    expect(state.reps).toBe(1);
    expect(state.currentLane).toBe(2);
    expect(events).toEqual([]);

    // A clear step into the middle of the center lane counts once.
    const clear = run(adultSideStepEngine, state, hipAt(0.5), 0.2);
    expect(clear.state.reps).toBe(2);
    expect(clear.events).toEqual(["rep"]);
    expect(clear.state.combo).toBe(2);
    expect(clear.state.score).toBe(10 + 20);
  });

  it("waits out the 0.35 s cooldown before the next lane can score", () => {
    let state = startedWithActive(2);
    state = adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    state = { ...state, activeLane: 1 };

    const early = run(adultSideStepEngine, state, hipAt(0.5), 0.2);
    expect(early.state.reps).toBe(1);
    expect(early.events).toEqual([]);

    const later = run(adultSideStepEngine, early.state, hipAt(0.5), 0.3);
    expect(later.state.reps).toBe(2);
    expect(later.events).toEqual(["rep"]);
  });

  it("falls back to the shoulder center, and holds still when nothing is visible", () => {
    let state = startedWithActive(2);
    const shouldersOnly = makePose({ hipCenter: null, shoulderCenter: lm(0.8, 0.3) });
    const result = run(adultSideStepEngine, state, shouldersOnly, FRAME);
    expect(result.state.reps).toBe(1);
    expect(result.events).toEqual(["rep"]);

    state = startedWithActive(2);
    const nobody = run(adultSideStepEngine, state, makePose({ hipCenter: null, shoulderCenter: null }), 1);
    expect(nobody.state.reps).toBe(0);
    expect(nobody.state.currentLane).toBe(1);
    expect(nobody.events).toEqual([]);
    expect(run(adultSideStepEngine, state, null, 1).state.reps).toBe(0);
  });

  it("drops the combo after a long pause between steps", () => {
    let state = startedWithActive(2);
    state = adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    expect(state.combo).toBe(1);
    state = run(adultSideStepEngine, state, hipAt(0.8), 10).state;
    expect(state.combo).toBe(0);
    expect(state.maxCombo).toBe(1);
  });

  it("emits fewer burst particles with reduced motion, clamps dtSec and stays finite", () => {
    const state = startedWithActive(2);
    const calm = adultSideStepEngine.step(state, { dtSec: FRAME, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: true }).state;
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThanOrEqual(4);

    const jump = adultSideStepEngine.step(calm, { dtSec: 5, pose: hipAt(0.8), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(calm.cooldownRemainingSec - jump.state.cooldownRemainingSec).toBeCloseTo(0.1, 6);
    expect(jump.state.reps).toBe(1);
    expectFiniteNumbers(jump.state);
  });

  it("summarizes honestly in plain language", () => {
    const base: SideStepState = adultSideStepEngine.createInitialState({ durationSec: 120, seed: 9 });
    const none = adultSideStepEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "adult_side_step", reps: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });
    const some = adultSideStepEngine.summarize({ ...base, reps: 12, maxCombo: 7, score: 300 }, 42);
    expect(some).toMatchObject({ reps: 12, maxCombo: 7, score: 300, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(adultSideStepEngine.summarize({ ...base, reps: 30 }, 120).stars).toBe(3);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});
