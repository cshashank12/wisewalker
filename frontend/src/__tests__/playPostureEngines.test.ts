import { describe, expect, it } from "vitest";

import { PLAY_GAMES, getPlayGame } from "../play/catalog";
import { adultPostureNeckAlignmentEngine } from "../play/engines/adultPostureNeckAlignment";
import { adultPostureShoulderPressEngine } from "../play/engines/adultPostureShoulderPress";
import { adultPostureSquatFormEngine } from "../play/engines/adultPostureSquatForm";
import { adultPostureTreeBalanceEngine } from "../play/engines/adultPostureTreeBalance";
import { adultPostureWallAngelEngine } from "../play/engines/adultPostureWallAngel";
import { jointAngleDeg, lineTiltDeg, spineAlignmentOffset } from "../play/engines/postureMath";
import { getGameEngine } from "../play/engines/registry";
import { DEFAULT_CALIBRATION, type BodyPose, type Landmark2D } from "../play/types";

const JARGON = /MediaPipe|WASM|WebGL|Canvas|PITSS|FITT|\bMETs?\b|pok[eé]mon|peppa/i;

function lm(x: number, y: number, visibility = 0.95): Landmark2D {
  return { x, y, visibility };
}

function makePose(overrides: Partial<BodyPose> = {}): BodyPose {
  const nose = overrides.nose ?? overrides.head ?? lm(0.5, 0.16);
  const leftShoulder = overrides.leftShoulder ?? lm(0.4, 0.3);
  const rightShoulder = overrides.rightShoulder ?? lm(0.6, 0.3);
  const leftElbow = overrides.leftElbow ?? lm(0.34, 0.44);
  const rightElbow = overrides.rightElbow ?? lm(0.66, 0.44);
  const leftWrist = overrides.leftWrist ?? overrides.leftHand ?? lm(0.34, 0.56);
  const rightWrist = overrides.rightWrist ?? overrides.rightHand ?? lm(0.66, 0.56);
  const leftHip = overrides.leftHip ?? lm(0.43, 0.56);
  const rightHip = overrides.rightHip ?? lm(0.57, 0.56);
  const leftKnee = overrides.leftKnee ?? lm(0.43, 0.72);
  const rightKnee = overrides.rightKnee ?? lm(0.57, 0.72);
  const leftAnkle = overrides.leftAnkle ?? overrides.leftFoot ?? lm(0.43, 0.88);
  const rightAnkle = overrides.rightAnkle ?? overrides.rightFoot ?? lm(0.57, 0.88);
  return {
    timestampMs: 1000,
    source: "mediapipe",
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
    shoulderCenter: lm((leftShoulder.x + rightShoulder.x) / 2, (leftShoulder.y + rightShoulder.y) / 2),
    hipCenter: lm((leftHip.x + rightHip.x) / 2, (leftHip.y + rightHip.y) / 2),
    leftFoot: leftAnkle,
    rightFoot: rightAnkle,
    ...overrides,
  };
}

function stepInput(pose: BodyPose | null, dtSec = 0.05, reducedMotion = false) {
  return { dtSec, pose, calibration: DEFAULT_CALIBRATION, reducedMotion };
}

describe("postureMath biomechanics helpers", () => {
  it("computes accurate interior joint angles in degrees", () => {
    // 90° right angle
    expect(jointAngleDeg(lm(0, 1), lm(0, 0), lm(1, 0))).toBeCloseTo(90, 1);
    // 180° straight limb
    expect(jointAngleDeg(lm(0, 0), lm(0, 0.5), lm(0, 1))).toBeCloseTo(180, 1);
    // Zero-length degenerate vector returns null cleanly
    expect(jointAngleDeg(lm(0.5, 0.5), lm(0.5, 0.5), lm(0.6, 0.5))).toBeNull();
  });

  it("computes horizontal tilt angle and spine centering offset", () => {
    expect(lineTiltDeg(lm(0.4, 0.3), lm(0.6, 0.3))).toBeCloseTo(0, 1);
    expect(lineTiltDeg(lm(0.4, 0.3), lm(0.6, 0.4))).toBeGreaterThan(25);
    expect(spineAlignmentOffset(lm(0.5, 0.16), lm(0.5, 0.3), lm(0.5, 0.56))).toBeCloseTo(0, 3);
    expect(spineAlignmentOffset(lm(0.6, 0.16), lm(0.5, 0.3), lm(0.5, 0.56))).toBeCloseTo(0.1, 3);
  });
});

describe("posture catalog & registry", () => {
  it("registers all 5 posture-accuracy exercises with postureFocus=true", () => {
    const ids = [
      "adult_posture_squat_form",
      "adult_posture_wall_angel",
      "adult_posture_shoulder_press",
      "adult_posture_neck_alignment",
      "adult_posture_tree_balance",
    ] as const;
    for (const id of ids) {
      const game = getPlayGame(id);
      expect(game.postureFocus).toBe(true);
      expect(game.mode).toBe("adult");
      expect(getGameEngine(id).id).toBe(id);
    }
    expect(getPlayGame("adult_posture_wall_angel").seatedFriendly).toBe(true);
    expect(getPlayGame("adult_posture_shoulder_press").seatedFriendly).toBe(true);
    expect(getPlayGame("adult_posture_neck_alignment").seatedFriendly).toBe(true);
    expect(getPlayGame("adult_posture_squat_form").seatedFriendly).toBe(false);
    expect(getPlayGame("adult_posture_tree_balance").seatedFriendly).toBe(false);
    expect(PLAY_GAMES).toHaveLength(30);
  });
});

describe("adultPostureSquatFormEngine (strict form gate)", () => {
  // Deep bent knees (~95° hip-knee-ankle) with level shoulders & centered torso
  const cleanDeepSquat = makePose({
    leftHip: lm(0.43, 0.68),
    rightHip: lm(0.57, 0.68),
    leftKnee: lm(0.35, 0.72),
    rightKnee: lm(0.65, 0.72),
    leftAnkle: lm(0.43, 0.88),
    rightAnkle: lm(0.57, 0.88),
  });
  const standingPose = makePose();

  it("counts 1 clean squat when knee depth, level shoulders, and torso centering all pass", () => {
    let state = adultPostureSquatFormEngine.createInitialState({ durationSec: 120, seed: 5 });
    let res = adultPostureSquatFormEngine.step(state, stepInput(cleanDeepSquat, 0.05));
    expect(res.state.phase).toBe("down");
    expect(res.state.formValid).toBe(true);

    res = adultPostureSquatFormEngine.step(res.state, stepInput(standingPose, 0.05));
    expect(res.state.reps).toBe(1);
    expect(res.events).toContain("rep");
    expect(res.state.formAccuracyPct).toBeGreaterThanOrEqual(80);
  });

  it("rejects a sloppy squat with tilted shoulders and surfaces a live correction cue", () => {
    let state = adultPostureSquatFormEngine.createInitialState({ durationSec: 120, seed: 5 });
    const tiltedSquat = makePose({
      leftShoulder: lm(0.4, 0.24),
      rightShoulder: lm(0.6, 0.36),
      leftHip: lm(0.43, 0.68),
      rightHip: lm(0.57, 0.68),
      leftKnee: lm(0.35, 0.72),
      rightKnee: lm(0.65, 0.72),
    });

    let res = adultPostureSquatFormEngine.step(state, stepInput(tiltedSquat, 0.05));
    expect(res.state.formValid).toBe(false);
    expect(res.state.prompt).toMatch(/shoulder/i);
    res = adultPostureSquatFormEngine.step(res.state, stepInput(standingPose, 0.05));
    expect(res.state.reps).toBe(0);
  });
});

describe("adultPostureWallAngelEngine (W-to-Y strict gate)", () => {
  const cleanW = makePose({
    leftShoulder: lm(0.4, 0.36),
    rightShoulder: lm(0.6, 0.36),
    leftElbow: lm(0.28, 0.38),
    rightElbow: lm(0.72, 0.38),
    leftWrist: lm(0.28, 0.24),
    rightWrist: lm(0.72, 0.24),
  });
  const cleanY = makePose({
    leftShoulder: lm(0.4, 0.36),
    rightShoulder: lm(0.6, 0.36),
    leftElbow: lm(0.31, 0.22),
    rightElbow: lm(0.69, 0.22),
    leftWrist: lm(0.24, 0.1),
    rightWrist: lm(0.76, 0.1),
  });

  it("counts 1 clean wall angel on clean W -> symmetric overhead Y and rejects asymmetric arms", () => {
    let state = adultPostureWallAngelEngine.createInitialState({ durationSec: 120, seed: 8 });
    let res = adultPostureWallAngelEngine.step(state, stepInput(cleanW, 0.05));
    expect(res.state.phase).toBe("reach_y");

    // Asymmetric arms: left up, right low -> must NOT count and must give symmetry cue.
    const crookedY = makePose({
      leftShoulder: lm(0.4, 0.36),
      rightShoulder: lm(0.6, 0.36),
      leftElbow: lm(0.31, 0.22),
      rightElbow: lm(0.72, 0.44),
      leftWrist: lm(0.24, 0.1),
      rightWrist: lm(0.72, 0.36),
    });
    res = adultPostureWallAngelEngine.step(res.state, stepInput(crookedY, 0.05));
    expect(res.state.reps).toBe(0);
    expect(res.state.formValid).toBe(false);
    expect(res.state.prompt).toMatch(/even|both arms/i);

    // Clean symmetric Y completes the rep!
    res = adultPostureWallAngelEngine.step(res.state, stepInput(cleanY, 0.05));
    expect(res.state.reps).toBe(1);
    expect(res.events).toContain("rep");
  });
});

describe("adultPostureShoulderPressEngine (strict stacked press)", () => {
  const cleanRack = makePose({
    leftShoulder: lm(0.4, 0.38),
    rightShoulder: lm(0.6, 0.38),
    leftElbow: lm(0.28, 0.38),
    rightElbow: lm(0.72, 0.38),
    leftWrist: lm(0.28, 0.25),
    rightWrist: lm(0.72, 0.25),
  });
  const cleanTop = makePose({
    leftShoulder: lm(0.4, 0.38),
    rightShoulder: lm(0.6, 0.38),
    leftElbow: lm(0.36, 0.22),
    rightElbow: lm(0.64, 0.22),
    leftWrist: lm(0.35, 0.08),
    rightWrist: lm(0.65, 0.08),
  });

  it("counts clean rack -> level overhead lockout and rejects crooked wrists", () => {
    let state = adultPostureShoulderPressEngine.createInitialState({ durationSec: 120, seed: 12 });
    let res = adultPostureShoulderPressEngine.step(state, stepInput(cleanRack, 0.05));
    expect(res.state.phase).toBe("press");

    const crookedTop = makePose({
      ...cleanTop,
      leftWrist: lm(0.35, 0.08),
      rightWrist: lm(0.65, 0.22),
    });
    res = adultPostureShoulderPressEngine.step(res.state, stepInput(crookedTop, 0.05));
    expect(res.state.reps).toBe(0);
    expect(res.state.formValid).toBe(false);
    expect(res.state.prompt).toMatch(/wrist|level|even/i);

    res = adultPostureShoulderPressEngine.step(res.state, stepInput(cleanTop, 0.05));
    expect(res.state.reps).toBe(1);
    expect(res.events).toContain("rep");
  });
});

describe("adultPostureNeckAlignmentEngine (upright desk hold)", () => {
  it("accumulates clean hold streaks only when head is centered, shoulders level, and upright", () => {
    let state = adultPostureNeckAlignmentEngine.createInitialState({ durationSec: 120, seed: 2 });
    const upright = makePose({ nose: lm(0.5, 0.16), leftShoulder: lm(0.4, 0.3), rightShoulder: lm(0.6, 0.3) });

    // Hold upright cleanly for 5.0 seconds -> 1 clean posture hold.
    let res = { state, events: [] as string[] };
    for (let i = 0; i < 50; i += 1) {
      res = adultPostureNeckAlignmentEngine.step(res.state, stepInput(upright, 0.1));
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.formAccuracyPct).toBe(100);

    // Lean head sideways off-center -> pauses hold progress & emits alignment cue.
    const leaned = makePose({ nose: lm(0.62, 0.16), leftShoulder: lm(0.4, 0.3), rightShoulder: lm(0.6, 0.3) });
    const beforeHold = res.state.holdSec;
    const bad = adultPostureNeckAlignmentEngine.step(res.state, stepInput(leaned, 0.1));
    expect(bad.state.formValid).toBe(false);
    expect(bad.state.holdSec).toBe(beforeHold);
    expect(bad.state.prompt).toMatch(/center your head/i);
  });
});

describe("adultPostureTreeBalanceEngine (single-leg balance hold)", () => {
  it("counts 3-second balance holds with lifted foot and level hips, and pauses when hips tilt", () => {
    let state = adultPostureTreeBalanceEngine.createInitialState({ durationSec: 120, seed: 3 });
    const balanced = makePose({
      leftAnkle: lm(0.43, 0.72), // lifted >= 0.07 above right ankle 0.88
      rightAnkle: lm(0.57, 0.88),
      leftHip: lm(0.43, 0.56),
      rightHip: lm(0.57, 0.56),
      leftShoulder: lm(0.4, 0.3),
      rightShoulder: lm(0.6, 0.3),
    });

    let res = { state, events: [] as string[] };
    for (let i = 0; i < 30; i += 1) {
      res = adultPostureTreeBalanceEngine.step(res.state, stepInput(balanced, 0.1));
    }
    expect(res.state.reps).toBe(1);
    expect(res.state.formValid).toBe(true);

    // Tilted hips -> pauses hold & cues "Level your hips".
    const tiltedHips = makePose({
      ...balanced,
      leftHip: lm(0.43, 0.5),
      rightHip: lm(0.57, 0.6),
    });
    const prevHold = res.state.holdSec;
    const bad = adultPostureTreeBalanceEngine.step(res.state, stepInput(tiltedHips, 0.1));
    expect(bad.state.formValid).toBe(false);
    expect(bad.state.holdSec).toBe(prevHold);
    expect(bad.state.prompt).toMatch(/hips/i);

    const summary = adultPostureTreeBalanceEngine.summarize(res.state, 36);
    expect(summary.durationMin).toBe(0.6);
    expect(summary.headline).not.toMatch(JARGON);
    expect(summary.detail).not.toMatch(JARGON);
  });
});
