import { beforeEach, describe, expect, it } from "vitest";

import { PLAY_GAMES, getPlayGame } from "../play/catalog";
import { CalibrationSampler } from "../play/engines/calibration";
import {
  CASTLE_LEVELS,
  kidsCastleBuilderEngine,
  type CastleBuilderState,
  type CastleDropItem,
} from "../play/engines/kidsCastleBuilder";
import { getGameEngine } from "../play/engines/registry";
import { SafetyWatch, evaluatePlaySafety } from "../play/engines/safetyGuard";
import { readKidsScores, recordKidsGameResult } from "../play/storage/kidsScores";
import { DEFAULT_CALIBRATION, type BodyPose, type GameSoundEvent, type Landmark2D } from "../play/types";

const JARGON = /MediaPipe|WASM|WebGL|Canvas|PITSS|FITT|\bMETs?\b|pok[eé]mon|peppa/i;

function lm(x: number, y: number, visibility = 0.95): Landmark2D {
  return { x, y, visibility };
}

function makePose(overrides: Partial<BodyPose> = {}): BodyPose {
  const nose = "nose" in overrides ? (overrides.nose ?? null) : lm(0.5, 0.18);
  const leftShoulder = "leftShoulder" in overrides ? (overrides.leftShoulder ?? null) : lm(0.4, 0.34);
  const rightShoulder = "rightShoulder" in overrides ? (overrides.rightShoulder ?? null) : lm(0.6, 0.34);
  const leftElbow = "leftElbow" in overrides ? (overrides.leftElbow ?? null) : lm(0.34, 0.48);
  const rightElbow = "rightElbow" in overrides ? (overrides.rightElbow ?? null) : lm(0.66, 0.48);
  const leftWrist = "leftWrist" in overrides ? (overrides.leftWrist ?? null) : lm(0.32, 0.56);
  const rightWrist = "rightWrist" in overrides ? (overrides.rightWrist ?? null) : lm(0.68, 0.56);
  const leftHip = "leftHip" in overrides ? (overrides.leftHip ?? null) : lm(0.43, 0.58);
  const rightHip = "rightHip" in overrides ? (overrides.rightHip ?? null) : lm(0.57, 0.58);
  const leftKnee = "leftKnee" in overrides ? (overrides.leftKnee ?? null) : lm(0.43, 0.74);
  const rightKnee = "rightKnee" in overrides ? (overrides.rightKnee ?? null) : lm(0.57, 0.74);
  const leftAnkle = "leftAnkle" in overrides ? (overrides.leftAnkle ?? null) : lm(0.43, 0.9);
  const rightAnkle = "rightAnkle" in overrides ? (overrides.rightAnkle ?? null) : lm(0.57, 0.9);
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

function stepInput(pose: BodyPose | null, dtSec = 0.05) {
  return { dtSec, pose, calibration: DEFAULT_CALIBRATION, reducedMotion: false };
}

function makeDrop(overrides: Partial<CastleDropItem> = {}): CastleDropItem {
  return {
    id: "drop-1",
    kind: "block",
    x: 0.32,
    y: 0.54,
    vx: 0,
    vy: 0.2,
    radius: 0.065,
    color: "#F59E0B",
    swayAmp: 0,
    swayPhase: 0,
    ageSec: 0,
    ...overrides,
  };
}

describe("Sky Castle Builder catalog & multilevel progression", () => {
  beforeEach(() => localStorage.clear());

  it("registers kids_castle_builder as a seated-friendly Kids Play Arcade game with 5 levels", () => {
    const game = getPlayGame("kids_castle_builder");
    expect(game.mode).toBe("kids");
    expect(game.seatedFriendly).toBe(true);
    expect(game.requiredZones).toEqual(["hands"]);
    expect(getGameEngine("kids_castle_builder").id).toBe("kids_castle_builder");
    expect(CASTLE_LEVELS).toHaveLength(5);
    expect(CASTLE_LEVELS.map((l) => l.name)).toEqual([
      "Cottage Tower",
      "Garden Keep",
      "Windy Fortress",
      "Cloud Citadel",
      "Rainbow Royal Palace",
    ]);
    expect(PLAY_GAMES).toHaveLength(30);
  });

  it("catches blocks with hands, levels up across all 5 levels with celebrations and heart refill, and completes Royal Palace tiers", () => {
    let state: CastleBuilderState = kidsCastleBuilderEngine.createInitialState({ durationSec: 120, seed: 7, buddy: "sparky" });
    expect(state.level).toBe(1);
    expect(state.levelName).toBe("Cottage Tower");
    expect(state.hearts).toBe(5);

    // Damage 1 heart so we verify level-up restores +1 heart
    state = { ...state, hearts: 4 };

    const catchPose = makePose({ leftWrist: lm(0.32, 0.54) });

    // Catch exact goalBlocks for levels 1 -> 2 -> 3 -> 4 -> 5 -> Royal Palace #1
    for (let targetLevel = 1; targetLevel <= 5; targetLevel += 1) {
      const goal = CASTLE_LEVELS[targetLevel - 1]!.goalBlocks;
      let levelUpEvents: GameSoundEvent[] = [];
      for (let b = 0; b < goal; b += 1) {
        const kind = targetLevel >= 3 && b === 0 ? "crown" : "block";
        const seeded: CastleBuilderState = {
          ...state,
          items: [makeDrop({ id: `lvl${targetLevel}-${b}`, kind, x: 0.32, y: 0.54 })],
          spawnTimerSec: 5,
        };
        const res = kidsCastleBuilderEngine.step(seeded, stepInput(catchPose, 0.05));
        state = res.state;
        levelUpEvents.push(...res.events);
      }

      if (targetLevel < 5) {
        expect(state.level).toBe(targetLevel + 1);
        expect(state.maxLevelReached).toBe(targetLevel + 1);
        expect(state.levelUpBannerSec).toBeGreaterThan(0);
        expect(state.hearts).toBe(5);
        expect(levelUpEvents).toContain("combo");
      } else {
        expect(state.level).toBe(5);
        expect(state.palacesBuilt).toBe(1);
        expect(state.levelUpBannerSec).toBeGreaterThan(0);
        expect(levelUpEvents).toContain("combo");
      }
    }

    const summary = kidsCastleBuilderEngine.summarize(state, 90);
    expect(summary.stars).toBe(3);
    expect(summary.headline).toMatch(/Level 5/i);
    expect(summary.headline).not.toMatch(JARGON);
    expect(summary.detail).not.toMatch(JARGON);

    const board = recordKidsGameResult("kids_castle_builder", summary.score, summary.stars);
    expect(board.bestScores.kids_castle_builder).toBe(summary.score);
    expect(readKidsScores().bestStars.kids_castle_builder).toBe(3);
  });

  it("penalizes touching storm clouds or head-level rain squalls with shield protection and ends cleanly at 0 hearts", () => {
    let state = kidsCastleBuilderEngine.createInitialState({ durationSec: 120, seed: 3 });
    const pose = makePose({ leftWrist: lm(0.32, 0.54), nose: lm(0.5, 0.22) });

    // Cloud touches hand -> loses 1 heart, triggers shield
    let res = kidsCastleBuilderEngine.step(
      { ...state, items: [makeDrop({ id: "c1", kind: "cloud", x: 0.32, y: 0.54 })], spawnTimerSec: 5 },
      stepInput(pose, 0.05),
    );
    expect(res.state.hearts).toBe(4);
    expect(res.state.invulnerableSec).toBeGreaterThan(0);
    expect(res.events).toContain("bonk");

    // Second cloud immediately during invulnerability shield does NOT lose another heart
    res = kidsCastleBuilderEngine.step(
      { ...res.state, items: [makeDrop({ id: "c2", kind: "cloud", x: 0.32, y: 0.54 })], spawnTimerSec: 5 },
      stepInput(pose, 0.05),
    );
    expect(res.state.hearts).toBe(4);

    // Rain squall hits head when on last heart and shield is down -> ends round
    res = kidsCastleBuilderEngine.step(
      {
        ...res.state,
        hearts: 1,
        invulnerableSec: 0,
        items: [makeDrop({ id: "sq1", kind: "squall", x: 0.5, y: 0.22, vx: 0.2, vy: 0 })],
        spawnTimerSec: 5,
      },
      stepInput(pose, 0.05),
    );
    expect(res.state.hearts).toBe(0);
    expect(res.state.ended).toBe(true);
  });
});

describe("proximity & surroundings safetyGuard", () => {
  it("reports safe for normal standing and seated desk poses, and ignores Practice Mode / motion fallback", () => {
    const normalStanding = makePose();
    expect(evaluatePlaySafety(normalStanding, DEFAULT_CALIBRATION, { seatedFriendly: false }).status).toBe("safe");

    // Seated user slightly closer to webcam (shoulder width 0.34) stays safe
    const normalSeated = makePose({
      leftShoulder: lm(0.33, 0.42),
      rightShoulder: lm(0.67, 0.42),
      leftHip: null,
      rightHip: null,
    });
    expect(evaluatePlaySafety(normalSeated, DEFAULT_CALIBRATION, { seatedFriendly: true }).status).toBe("safe");

    // Practice Mode and motion fallback never fire safety warnings even if huge/at edge
    const practiceHuge = makePose({
      source: "practice",
      leftShoulder: lm(0.1, 0.3),
      rightShoulder: lm(0.9, 0.3),
    });
    expect(evaluatePlaySafety(practiceHuge, DEFAULT_CALIBRATION, { seatedFriendly: false }).status).toBe("safe");

    const fallbackHuge = makePose({
      source: "motion_fallback",
      leftShoulder: lm(0.1, 0.3),
      rightShoulder: lm(0.9, 0.3),
    });
    expect(evaluatePlaySafety(fallbackHuge, DEFAULT_CALIBRATION, { seatedFriendly: false }).status).toBe("safe");
  });

  it("detects when a player moves very close to the screen (absolute scale or surge vs calibrated width)", () => {
    // Absolute close: shoulders span 56% of camera width
    const closeAbsolute = makePose({ leftShoulder: lm(0.22, 0.35), rightShoulder: lm(0.78, 0.35) });
    const absRes = evaluatePlaySafety(closeAbsolute, DEFAULT_CALIBRATION, { seatedFriendly: false });
    expect(absRes.status).toBe("too_close");
    expect(absRes.message).toMatch(/step back/i);

    // Calibrated standing shoulder width 0.20 -> stepping up to 0.40 (2x surge) triggers too_close
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 10; i += 1) sampler.addSample(makePose({ leftShoulder: lm(0.4, 0.3), rightShoulder: lm(0.6, 0.3) }));
    const calibrated = sampler.buildCalibration();
    expect(calibrated.standingShoulderWidth).toBeCloseTo(0.2, 2);

    const surged = makePose({ leftShoulder: lm(0.3, 0.3), rightShoulder: lm(0.7, 0.3) });
    expect(evaluatePlaySafety(surged, calibrated, { seatedFriendly: false }).status).toBe("too_close");
  });

  it("detects drifting too close to left or right surroundings / frame edges", () => {
    const leftEdge = makePose({
      nose: lm(0.09, 0.2),
      leftShoulder: lm(0.03, 0.34),
      rightShoulder: lm(0.21, 0.34),
    });
    const leftRes = evaluatePlaySafety(leftEdge, DEFAULT_CALIBRATION, { seatedFriendly: false });
    expect(leftRes.status).toBe("near_left_edge");
    expect(leftRes.message).toMatch(/left|center/i);

    const rightEdge = makePose({
      nose: lm(0.91, 0.2),
      leftShoulder: lm(0.79, 0.34),
      rightShoulder: lm(0.97, 0.34),
    });
    const rightRes = evaluatePlaySafety(rightEdge, DEFAULT_CALIBRATION, { seatedFriendly: false });
    expect(rightRes.status).toBe("near_right_edge");
    expect(rightRes.message).toMatch(/right|center/i);
  });

  it("SafetyWatch debounces transient glitches, plays a throttled chime, auto-pauses after 1.2s too close, and auto-resumes when stepping back", () => {
    const watch = new SafetyWatch();
    const safePose = makePose();
    const tooClosePose = makePose({ leftShoulder: lm(0.2, 0.32), rightShoulder: lm(0.8, 0.32) });

    // Single brief 0.1s spike does NOT show warning
    let out = watch.step(0.1, tooClosePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    expect(out.warning).toBe("safe");
    expect(out.autoPaused).toBe(false);

    // Sustained 0.3s total across normal frames -> banner appears + gentle chime triggers once
    watch.step(0.1, tooClosePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    out = watch.step(0.1, tooClosePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    expect(out.warning).toBe("too_close");
    expect(out.playChime).toBe(true);
    expect(out.autoPaused).toBe(false);

    // Next frame right after -> chime is throttled (does not spam every frame)
    out = watch.step(0.1, tooClosePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    expect(out.playChime).toBe(false);

    // Staying too close past 1.2s -> auto-pauses the game
    for (let i = 0; i < 10; i += 1) {
      out = watch.step(0.1, tooClosePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    }
    expect(out.autoPaused).toBe(true);

    // Stepping back into safe space for 0.6s -> auto-resumes and clears warning!
    for (let i = 0; i < 6; i += 1) {
      out = watch.step(0.1, safePose, DEFAULT_CALIBRATION, { seatedFriendly: false, allowAutoPause: true });
    }
    expect(out.autoPaused).toBe(false);
    expect(out.warning).toBe("safe");
  });
});
