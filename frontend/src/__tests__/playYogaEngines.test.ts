import { beforeEach, describe, expect, it } from "vitest";

import { PLAY_GAMES, getPlayGame } from "../play/catalog";
import { adultYogaBasicFlowEngine } from "../play/engines/adultYogaBasicFlow";
import { adultYogaChairFlowEngine } from "../play/engines/adultYogaChairFlow";
import { adultYogaGoddessStarEngine } from "../play/engines/adultYogaGoddessStar";
import { adultYogaSeatedCrescentEngine } from "../play/engines/adultYogaSeatedCrescent";
import { adultYogaSeatedSunEngine } from "../play/engines/adultYogaSeatedSun";
import { adultYogaWarriorTwoEngine } from "../play/engines/adultYogaWarriorTwo";
import { kidsYogaNaturePosesEngine } from "../play/engines/kidsYogaNaturePoses";
import { kidsYogaSeatedBuddiesEngine } from "../play/engines/kidsYogaSeatedBuddies";
import { getGameEngine, isPostureCoachState } from "../play/engines/registry";
import { readKidsScores, recordKidsGameResult } from "../play/storage/kidsScores";
import { DEFAULT_CALIBRATION, type BodyPose, type GameSoundEvent, type Landmark2D } from "../play/types";

const JARGON = /MediaPipe|WASM|WebGL|Canvas|PITSS|FITT|\bMETs?\b|pok[eé]mon|peppa/i;

function lm(x: number, y: number, visibility = 0.95): Landmark2D {
  return { x, y, visibility };
}

function makePose(overrides: Partial<BodyPose> = {}): BodyPose {
  const nose = "nose" in overrides ? (overrides.nose ?? null) : lm(0.5, 0.16);
  const leftShoulder = "leftShoulder" in overrides ? (overrides.leftShoulder ?? null) : lm(0.4, 0.3);
  const rightShoulder = "rightShoulder" in overrides ? (overrides.rightShoulder ?? null) : lm(0.6, 0.3);
  const leftElbow = "leftElbow" in overrides ? (overrides.leftElbow ?? null) : lm(0.34, 0.44);
  const rightElbow = "rightElbow" in overrides ? (overrides.rightElbow ?? null) : lm(0.66, 0.44);
  const leftWrist = "leftWrist" in overrides ? (overrides.leftWrist ?? null) : lm(0.34, 0.56);
  const rightWrist = "rightWrist" in overrides ? (overrides.rightWrist ?? null) : lm(0.66, 0.56);
  const leftHip = "leftHip" in overrides ? (overrides.leftHip ?? null) : lm(0.43, 0.56);
  const rightHip = "rightHip" in overrides ? (overrides.rightHip ?? null) : lm(0.57, 0.56);
  const leftKnee = "leftKnee" in overrides ? (overrides.leftKnee ?? null) : lm(0.43, 0.72);
  const rightKnee = "rightKnee" in overrides ? (overrides.rightKnee ?? null) : lm(0.57, 0.72);
  const leftAnkle = "leftAnkle" in overrides ? (overrides.leftAnkle ?? null) : lm(0.43, 0.88);
  const rightAnkle = "rightAnkle" in overrides ? (overrides.rightAnkle ?? null) : lm(0.57, 0.88);
  return {
    timestampMs: overrides.timestampMs ?? 1000,
    source: overrides.source ?? "mediapipe",
    nose,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    leftWrist,
    rightWrist,
    leftHip,
    rightHip,
    leftKnee,
    rightKnee,
    leftAnkle,
    rightAnkle,
    head: nose,
    leftHand: leftWrist,
    rightHand: rightWrist,
    shoulderCenter:
      leftShoulder && rightShoulder
        ? lm((leftShoulder.x + rightShoulder.x) / 2, (leftShoulder.y + rightShoulder.y) / 2)
        : null,
    hipCenter: leftHip && rightHip ? lm((leftHip.x + rightHip.x) / 2, (leftHip.y + rightHip.y) / 2) : null,
    leftFoot: leftAnkle,
    rightFoot: rightAnkle,
  };
}

function seatedPose(overrides: Partial<BodyPose> = {}): BodyPose {
  return makePose({
    leftHip: null,
    rightHip: null,
    hipCenter: null,
    leftKnee: null,
    rightKnee: null,
    leftAnkle: null,
    rightAnkle: null,
    leftFoot: null,
    rightFoot: null,
    ...overrides,
  });
}

function stepInput(pose: BodyPose | null, dtSec = 0.1, reducedMotion = false) {
  return { dtSec, pose, calibration: DEFAULT_CALIBRATION, reducedMotion };
}

// Reusable clean yoga postures
const PRAYER_SEATED = seatedPose({
  nose: lm(0.5, 0.16),
  leftShoulder: lm(0.4, 0.34),
  rightShoulder: lm(0.6, 0.34),
  leftElbow: lm(0.34, 0.48),
  rightElbow: lm(0.66, 0.48),
  leftWrist: lm(0.47, 0.42),
  rightWrist: lm(0.53, 0.42),
});

const CACTUS_SEATED = seatedPose({
  nose: lm(0.5, 0.16),
  leftShoulder: lm(0.4, 0.34),
  rightShoulder: lm(0.6, 0.34),
  leftElbow: lm(0.26, 0.36),
  rightElbow: lm(0.74, 0.36),
  leftWrist: lm(0.26, 0.22),
  rightWrist: lm(0.74, 0.22),
});

const OVERHEAD_SUN_SEATED = seatedPose({
  nose: lm(0.5, 0.2),
  leftShoulder: lm(0.4, 0.36),
  rightShoulder: lm(0.6, 0.36),
  leftElbow: lm(0.36, 0.2),
  rightElbow: lm(0.64, 0.2),
  leftWrist: lm(0.35, 0.06),
  rightWrist: lm(0.65, 0.06),
});

const OVERHEAD_SUN_STANDING = makePose({
  nose: lm(0.5, 0.18),
  leftShoulder: lm(0.4, 0.34),
  rightShoulder: lm(0.6, 0.34),
  leftElbow: lm(0.36, 0.19),
  rightElbow: lm(0.64, 0.19),
  leftWrist: lm(0.35, 0.06),
  rightWrist: lm(0.65, 0.06),
});

const CRESCENT_LEFT = seatedPose({
  nose: lm(0.45, 0.2),
  leftShoulder: lm(0.38, 0.38),
  rightShoulder: lm(0.58, 0.34),
  leftElbow: lm(0.34, 0.54),
  leftWrist: lm(0.32, 0.66),
  rightElbow: lm(0.52, 0.19),
  rightWrist: lm(0.43, 0.07),
});

const CRESCENT_RIGHT = seatedPose({
  nose: lm(0.55, 0.2),
  leftShoulder: lm(0.42, 0.34),
  rightShoulder: lm(0.62, 0.38),
  rightElbow: lm(0.66, 0.54),
  rightWrist: lm(0.68, 0.66),
  leftElbow: lm(0.48, 0.19),
  leftWrist: lm(0.57, 0.07),
});

const WARRIOR_LEFT = makePose({
  nose: lm(0.5, 0.18),
  leftShoulder: lm(0.41, 0.34),
  rightShoulder: lm(0.59, 0.34),
  leftElbow: lm(0.25, 0.34),
  rightElbow: lm(0.75, 0.34),
  leftWrist: lm(0.11, 0.34),
  rightWrist: lm(0.89, 0.34),
  leftHip: lm(0.44, 0.6),
  rightHip: lm(0.56, 0.6),
  leftKnee: lm(0.28, 0.72),
  rightKnee: lm(0.66, 0.74),
  leftAnkle: lm(0.26, 0.89),
  rightAnkle: lm(0.74, 0.89),
});

const STAR_STANDING = makePose({
  nose: lm(0.5, 0.18),
  leftShoulder: lm(0.41, 0.34),
  rightShoulder: lm(0.59, 0.34),
  leftElbow: lm(0.27, 0.25),
  rightElbow: lm(0.73, 0.25),
  leftWrist: lm(0.15, 0.16),
  rightWrist: lm(0.85, 0.16),
  leftHip: lm(0.44, 0.56),
  rightHip: lm(0.56, 0.56),
  leftKnee: lm(0.36, 0.72),
  rightKnee: lm(0.64, 0.72),
  leftAnkle: lm(0.28, 0.88),
  rightAnkle: lm(0.72, 0.88),
});

const GODDESS_SQUAT = makePose({
  nose: lm(0.5, 0.28),
  leftShoulder: lm(0.41, 0.44),
  rightShoulder: lm(0.59, 0.44),
  leftElbow: lm(0.27, 0.45),
  rightElbow: lm(0.73, 0.45),
  leftWrist: lm(0.27, 0.31),
  rightWrist: lm(0.73, 0.31),
  leftHip: lm(0.43, 0.68),
  rightHip: lm(0.57, 0.68),
  leftKnee: lm(0.27, 0.73),
  rightKnee: lm(0.73, 0.73),
  leftAnkle: lm(0.29, 0.89),
  rightAnkle: lm(0.71, 0.89),
});

const TREE_LEFT = makePose({
  nose: lm(0.5, 0.16),
  leftShoulder: lm(0.4, 0.3),
  rightShoulder: lm(0.6, 0.3),
  leftElbow: lm(0.35, 0.45),
  rightElbow: lm(0.65, 0.45),
  leftWrist: lm(0.47, 0.4),
  rightWrist: lm(0.53, 0.4),
  leftHip: lm(0.43, 0.56),
  rightHip: lm(0.57, 0.56),
  leftKnee: lm(0.34, 0.68),
  rightKnee: lm(0.57, 0.72),
  leftAnkle: lm(0.44, 0.74),
  rightAnkle: lm(0.57, 0.88),
});

describe("yoga catalog & registry", () => {
  const adultYogaIds = [
    "adult_yoga_seated_sun",
    "adult_yoga_seated_crescent",
    "adult_yoga_chair_flow",
    "adult_yoga_warrior_two",
    "adult_yoga_goddess_star",
    "adult_yoga_basic_flow",
  ] as const;

  const kidsYogaIds = ["kids_yoga_seated_buddies", "kids_yoga_nature_poses"] as const;

  it("registers all 6 adult and 2 kids yoga games with yogaFocus, postureFocus, and proper seated flags", () => {
    for (const id of [...adultYogaIds, ...kidsYogaIds]) {
      const game = getPlayGame(id);
      expect(game.yogaFocus).toBe(true);
      expect(game.postureFocus).toBe(true);
      expect(game.category).toBe("mobility");
      expect(getGameEngine(id).id).toBe(id);
      const initial = getGameEngine(id).createInitialState({ durationSec: 120, seed: 1, buddy: "sparky" });
      expect(isPostureCoachState(initial)).toBe(true);
      expect(game.title).not.toMatch(JARGON);
      expect(game.tagline).not.toMatch(JARGON);
    }

    for (const seatedId of [
      "adult_yoga_seated_sun",
      "adult_yoga_seated_crescent",
      "adult_yoga_chair_flow",
      "kids_yoga_seated_buddies",
    ] as const) {
      const game = getPlayGame(seatedId);
      expect(game.seatedFriendly).toBe(true);
      expect(game.requiredZones).not.toContain("hips");
      expect(game.requiredZones).not.toContain("knees");
      expect(game.requiredZones).not.toContain("feet");
    }

    for (const standingId of [
      "adult_yoga_warrior_two",
      "adult_yoga_goddess_star",
      "adult_yoga_basic_flow",
      "kids_yoga_nature_poses",
    ] as const) {
      expect(getPlayGame(standingId).seatedFriendly).toBe(false);
    }

    expect(PLAY_GAMES).toHaveLength(30);
  });
});

describe("adultYogaSeatedSunEngine", () => {
  it("completes 1 Sun Salutation after clean Prayer -> 3s straight Overhead Sun Reach and pauses on bent elbows", () => {
    let state = adultYogaSeatedSunEngine.createInitialState({ durationSec: 120, seed: 11 });
    let res = adultYogaSeatedSunEngine.step(state, stepInput(PRAYER_SEATED, 0.1));
    expect(res.state.phase).toBe("sun_reach");

    // Bent elbows overhead must pause holdProgress and prompt to straighten elbows
    const bentReach = seatedPose({
      ...OVERHEAD_SUN_SEATED,
      leftElbow: lm(0.24, 0.24),
      rightElbow: lm(0.76, 0.24),
      leftWrist: lm(0.38, 0.14),
      rightWrist: lm(0.62, 0.14),
    });
    res = adultYogaSeatedSunEngine.step(res.state, stepInput(bentReach, 0.1));
    expect(res.state.formValid).toBe(false);
    expect(res.state.holdProgress).toBe(0);
    expect(res.state.prompt).toMatch(/straight|extend|elbow/i);

    // Clean overhead Sun Reach held for 3.0s completes 1 rep
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 30; i += 1) {
      res = adultYogaSeatedSunEngine.step(res.state, stepInput(OVERHEAD_SUN_SEATED, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(events).toContain("rep");
    expect(res.state.phase).toBe("prayer");
    expect(res.state.angleVisuals.length).toBe(2);

    const summary = adultYogaSeatedSunEngine.summarize(res.state, 42);
    expect(summary.durationMin).toBe(0.7);
    expect(summary.headline).not.toMatch(JARGON);
    expect(summary.detail).not.toMatch(JARGON);
  });
});

describe("adultYogaSeatedCrescentEngine", () => {
  it("counts a clean 3.5s side bend, alternates sides, and pauses if the opposite hand shrugs up", () => {
    let state = adultYogaSeatedCrescentEngine.createInitialState({ durationSec: 120, seed: 14 });
    expect(state.targetSide).toBe("left");

    // Both hands lifted high fails grounded-hand check
    const shrugged = seatedPose({
      ...CRESCENT_LEFT,
      leftWrist: lm(0.32, 0.12),
      leftElbow: lm(0.34, 0.24),
    });
    let res = adultYogaSeatedCrescentEngine.step(state, stepInput(shrugged, 0.1));
    expect(res.state.formValid).toBe(false);
    expect(res.state.holdProgress).toBe(0);
    expect(res.state.prompt).toMatch(/rest|relax|low/i);

    // Clean left arch for 3.5s -> 1 rep and switches to right
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 35; i += 1) {
      res = adultYogaSeatedCrescentEngine.step(res.state, stepInput(CRESCENT_LEFT, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(events).toContain("rep");
    expect(res.state.targetSide).toBe("right");

    // Clean right arch for 3.5s -> 2 reps and switches back to left
    for (let i = 0; i < 35; i += 1) {
      res = adultYogaSeatedCrescentEngine.step(res.state, stepInput(CRESCENT_RIGHT, 0.1));
    }
    expect(res.state.reps).toBe(2);
    expect(res.state.targetSide).toBe("left");
  });
});

describe("adultYogaChairFlowEngine", () => {
  it("steps through Mountain Prayer -> Cactus Heart Opener -> Overhead Sun Reach and awards a Flow combo", () => {
    let state = adultYogaChairFlowEngine.createInitialState({ durationSec: 120, seed: 21 });
    expect(state.poseStep).toEqual({ current: 1, total: 3 });

    const events: GameSoundEvent[] = [];
    let res = { state, events: [] as GameSoundEvent[] };

    // Pose 1: Mountain Prayer (4.0s)
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaChairFlowEngine.step(res.state, stepInput(PRAYER_SEATED, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.poseStep).toEqual({ current: 2, total: 3 });

    // Tilted shoulders during Cactus pauses hold
    const tiltedCactus = seatedPose({ ...CACTUS_SEATED, leftShoulder: lm(0.4, 0.27), rightShoulder: lm(0.6, 0.41) });
    const bad = adultYogaChairFlowEngine.step(res.state, stepInput(tiltedCactus, 0.1));
    expect(bad.state.formValid).toBe(false);
    expect(bad.state.holdProgress).toBe(0);

    // Pose 2: Cactus Heart Opener (4.0s)
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaChairFlowEngine.step(res.state, stepInput(CACTUS_SEATED, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(2);
    expect(res.state.poseStep).toEqual({ current: 3, total: 3 });

    // Pose 3: Overhead Sun Reach (4.0s) -> completes full cycle with combo and loops to Pose 1
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaChairFlowEngine.step(res.state, stepInput(OVERHEAD_SUN_SEATED, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(3);
    expect(res.state.flowsCompleted).toBe(1);
    expect(res.state.poseStep).toEqual({ current: 1, total: 3 });
    expect(events).toContain("combo");
  });
});

describe("adultYogaWarriorTwoEngine", () => {
  it("counts a clean 4s Warrior II hold, switches sides, and pauses when torso leans sideways", () => {
    let state = adultYogaWarriorTwoEngine.createInitialState({ durationSec: 120, seed: 31 });
    expect(state.targetSide).toBe("left");

    // Leaning torso way over the front knee (with straight horizontal T-arms) fails upright torso check
    const leaning = makePose({
      ...WARRIOR_LEFT,
      nose: lm(0.36, 0.18),
      leftShoulder: lm(0.28, 0.34),
      rightShoulder: lm(0.46, 0.34),
      leftElbow: lm(0.16, 0.34),
      rightElbow: lm(0.62, 0.34),
      leftWrist: lm(0.05, 0.34),
      rightWrist: lm(0.76, 0.34),
    });
    let res = adultYogaWarriorTwoEngine.step(state, stepInput(leaning, 0.1));
    expect(res.state.formValid).toBe(false);
    expect(res.state.holdProgress).toBe(0);
    expect(res.state.prompt).toMatch(/upright|center|torso/i);

    // Clean 4s Warrior II hold -> 1 rep and alternates to right
    const events: GameSoundEvent[] = [];
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaWarriorTwoEngine.step(res.state, stepInput(WARRIOR_LEFT, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(events).toContain("rep");
    expect(res.state.targetSide).toBe("right");
    expect(res.state.angleVisuals.length).toBeGreaterThanOrEqual(2);
  });
});

describe("adultYogaGoddessStarEngine", () => {
  it("counts 1 rep after a clean 3s Goddess squat hold followed by rising into Five-Pointed Star", () => {
    let state = adultYogaGoddessStarEngine.createInitialState({ durationSec: 120, seed: 41 });
    expect(state.phase).toBe("goddess");

    // Tilted hips during Goddess pauses hold
    const unevenGoddess = makePose({
      ...GODDESS_SQUAT,
      leftHip: lm(0.43, 0.62),
      rightHip: lm(0.57, 0.74),
    });
    let res = adultYogaGoddessStarEngine.step(state, stepInput(unevenGoddess, 0.1));
    expect(res.state.formValid).toBe(false);
    expect(res.state.holdProgress).toBe(0);
    expect(res.state.prompt).toMatch(/hip/i);

    // Hold clean Goddess for 3.0s -> enters rise_star phase
    for (let i = 0; i < 30; i += 1) {
      res = adultYogaGoddessStarEngine.step(res.state, stepInput(GODDESS_SQUAT, 0.1));
    }
    expect(res.state.phase).toBe("rise_star");

    // Rise cleanly into Five-Pointed Star -> completes rep!
    res = adultYogaGoddessStarEngine.step(res.state, stepInput(STAR_STANDING, 0.1));
    expect(res.state.reps).toBe(1);
    expect(res.events).toContain("rep");
    expect(res.state.phase).toBe("goddess");
  });
});

describe("adultYogaBasicFlowEngine", () => {
  it("steps through Mountain Sun -> Tree Pose -> Warrior T-Hold and switches Tree side on the next cycle", () => {
    let state = adultYogaBasicFlowEngine.createInitialState({ durationSec: 120, seed: 51 });
    expect(state.poseStep).toEqual({ current: 1, total: 3 });
    expect(state.treeSide).toBe("left");

    const events: GameSoundEvent[] = [];
    let res = { state, events: [] as GameSoundEvent[] };

    // Pose 1: Mountain Sun (4.0s)
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaBasicFlowEngine.step(res.state, stepInput(OVERHEAD_SUN_STANDING, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.poseStep).toEqual({ current: 2, total: 3 });

    // Dropping one hip during Tree Pose pauses hold
    const droppedHipTree = makePose({ ...TREE_LEFT, leftHip: lm(0.43, 0.5), rightHip: lm(0.57, 0.62) });
    const bad = adultYogaBasicFlowEngine.step(res.state, stepInput(droppedHipTree, 0.1));
    expect(bad.state.formValid).toBe(false);
    expect(bad.state.prompt).toMatch(/hip/i);

    // Pose 2: Tree Pose (4.0s)
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaBasicFlowEngine.step(res.state, stepInput(TREE_LEFT, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(2);
    expect(res.state.poseStep).toEqual({ current: 3, total: 3 });

    // Pose 3: Warrior T-Hold (4.0s)
    for (let i = 0; i < 40; i += 1) {
      res = adultYogaBasicFlowEngine.step(res.state, stepInput(WARRIOR_LEFT, 0.1));
      events.push(...res.events);
    }
    expect(res.state.reps).toBe(3);
    expect(res.state.flowsCompleted).toBe(1);
    expect(res.state.poseStep).toEqual({ current: 1, total: 3 });
    expect(res.state.treeSide).toBe("right");
    expect(events).toContain("combo");
  });
});

describe("kids yoga engines & Star Shelf persistence", () => {
  beforeEach(() => localStorage.clear());

  it("kidsYogaSeatedBuddiesEngine steps through Tall Giraffe -> Happy Owl -> Swaying Palm Tree with buddy celebrations", () => {
    let state = kidsYogaSeatedBuddiesEngine.createInitialState({ durationSec: 90, seed: 7, buddy: "sparky" });
    expect(state.poseLabel).toMatch(/Tall Giraffe/i);

    let res = { state, events: [] as GameSoundEvent[] };
    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaSeatedBuddiesEngine.step(res.state, stepInput(OVERHEAD_SUN_SEATED, 0.1));
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.celebrateSec).toBeGreaterThan(0);
    expect(res.state.poseLabel).toMatch(/Happy Owl/i);

    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaSeatedBuddiesEngine.step(res.state, stepInput(CACTUS_SEATED, 0.1));
    }
    expect(res.state.reps).toBe(2);
    expect(res.state.poseLabel).toMatch(/Swaying Palm/i);

    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaSeatedBuddiesEngine.step(res.state, stepInput(CRESCENT_LEFT, 0.1));
    }
    expect(res.state.reps).toBe(3);

    const summary = kidsYogaSeatedBuddiesEngine.summarize(res.state, 36);
    expect(summary.stars).toBeGreaterThanOrEqual(1);
    expect(summary.headline).not.toMatch(JARGON);

    const board = recordKidsGameResult("kids_yoga_seated_buddies", summary.score, summary.stars);
    expect(board.bestScores.kids_yoga_seated_buddies).toBe(summary.score);
    expect(readKidsScores().bestStars.kids_yoga_seated_buddies).toBe(summary.stars);
  });

  it("kidsYogaNaturePosesEngine steps through Shining Star -> Flamingo Tree -> Superhero Warrior and persists stars", () => {
    let state = kidsYogaNaturePosesEngine.createInitialState({ durationSec: 90, seed: 9, buddy: "pip" });
    expect(state.poseLabel).toMatch(/Shining Star/i);

    let res = { state, events: [] as GameSoundEvent[] };
    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaNaturePosesEngine.step(res.state, stepInput(STAR_STANDING, 0.1));
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.poseLabel).toMatch(/Flamingo Tree/i);

    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaNaturePosesEngine.step(res.state, stepInput(TREE_LEFT, 0.1));
    }
    expect(res.state.reps).toBe(2);
    expect(res.state.poseLabel).toMatch(/Superhero Warrior/i);

    for (let i = 0; i < 30; i += 1) {
      res = kidsYogaNaturePosesEngine.step(res.state, stepInput(WARRIOR_LEFT, 0.1));
    }
    expect(res.state.reps).toBe(3);

    const summary = kidsYogaNaturePosesEngine.summarize(res.state, 48);
    expect(summary.stars).toBeGreaterThanOrEqual(1);
    expect(summary.headline).not.toMatch(JARGON);

    const board = recordKidsGameResult("kids_yoga_nature_poses", summary.score, summary.stars);
    expect(board.bestScores.kids_yoga_nature_poses).toBe(summary.score);
    expect(readKidsScores().bestStars.kids_yoga_nature_poses).toBe(summary.stars);
  });
});
