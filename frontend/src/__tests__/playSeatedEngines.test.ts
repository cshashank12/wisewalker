import { describe, expect, it } from "vitest";

import { PLAY_GAMES, getPlayGame } from "../play/catalog";
import { adultBoxingJabsEngine, type BoxingJabsState } from "../play/engines/adultBoxingJabs";
import { adultButterflyPressEngine, type ButterflyPressState } from "../play/engines/adultButterflyPress";
import { adultPostureStretchEngine, type PostureStretchState } from "../play/engines/adultPostureStretch";
import { kidsBalloonBoopEngine, type BalloonBoopState } from "../play/engines/kidsBalloonBoop";
import { kidsStarCatcherEngine, type StarCatcherState } from "../play/engines/kidsStarCatcher";
import { getGameEngine } from "../play/engines/registry";
import { DEFAULT_CALIBRATION, type BodyPose, type GameSoundEvent, type Landmark2D } from "../play/types";

const JARGON = /MediaPipe|WASM|WebGL|Canvas|PITSS|FITT|\bMETs?\b|pok[eé]mon|peppa/i;

function lm(x: number, y: number, visibility = 0.95): Landmark2D {
  return { x, y, visibility };
}

function seatedPose(overrides: Partial<BodyPose> = {}): BodyPose {
  const nose = overrides.nose ?? lm(0.5, 0.24);
  const leftShoulder = overrides.leftShoulder ?? lm(0.39, 0.42);
  const rightShoulder = overrides.rightShoulder ?? lm(0.61, 0.42);
  const leftWrist = overrides.leftWrist ?? overrides.leftHand ?? lm(0.36, 0.62);
  const rightWrist = overrides.rightWrist ?? overrides.rightHand ?? lm(0.64, 0.62);
  return {
    timestampMs: 1000,
    source: "mediapipe",
    nose,
    leftShoulder,
    rightShoulder,
    leftElbow: lm(0.35, 0.54),
    rightElbow: lm(0.65, 0.54),
    leftWrist,
    rightWrist,
    leftHip: null,
    rightHip: null,
    leftKnee: null,
    rightKnee: null,
    leftAnkle: null,
    rightAnkle: null,
    head: nose,
    leftHand: leftWrist,
    rightHand: rightWrist,
    hipCenter: null,
    shoulderCenter: lm((leftShoulder.x + rightShoulder.x) / 2, (leftShoulder.y + rightShoulder.y) / 2),
    leftFoot: null,
    rightFoot: null,
    ...overrides,
  };
}

function stepInput(pose: BodyPose | null, dtSec = 0.05, reducedMotion = false) {
  return { dtSec, pose, calibration: DEFAULT_CALIBRATION, reducedMotion };
}

describe("seated catalog & registry", () => {
  it("registers all 5 seated games with upper-body-only requirements and seatedFriendly flags", () => {
    const ids = [
      "adult_boxing_jabs",
      "adult_butterfly_press",
      "adult_posture_stretch",
      "kids_star_catcher",
      "kids_balloon_boop",
    ] as const;

    for (const id of ids) {
      const game = getPlayGame(id);
      expect(game.seatedFriendly).toBe(true);
      expect(game.requiredZones).not.toContain("hips");
      expect(game.requiredZones).not.toContain("knees");
      expect(game.requiredZones).not.toContain("feet");
      expect(getGameEngine(id).id).toBe(id);
    }

    // Existing upper-body games are also marked seated-friendly while standing-leg games are not.
    expect(getPlayGame("adult_overhead_tap").seatedFriendly).toBe(true);
    expect(getPlayGame("kids_dodge_balls").seatedFriendly).toBe(true);
    expect(getPlayGame("adult_squats").seatedFriendly).toBe(false);
    expect(getPlayGame("kids_bubble_pop").seatedFriendly).toBe(false);
    expect(PLAY_GAMES.length).toBe(30);
  });
});

describe("adultBoxingJabsEngine", () => {
  it("scores a punch when the matching hand strikes the active pad and switches sides with cooldown", () => {
    let state: BoxingJabsState = adultBoxingJabsEngine.createInitialState({ durationSec: 120, seed: 42 });
    const firstPad = state.pad;
    expect(firstPad.side === "left" || firstPad.side === "right").toBe(true);

    // Wrong hand touching the pad does not score.
    const wrongHandPose =
      firstPad.side === "left"
        ? seatedPose({ rightHand: lm(firstPad.x, firstPad.y), rightWrist: lm(firstPad.x, firstPad.y) })
        : seatedPose({ leftHand: lm(firstPad.x, firstPad.y), leftWrist: lm(firstPad.x, firstPad.y) });
    let res = adultBoxingJabsEngine.step(state, stepInput(wrongHandPose));
    expect(res.state.reps).toBe(0);

    // Matching hand strikes the active pad -> rep + pop sound + flips side.
    const hitPose =
      firstPad.side === "left"
        ? seatedPose({ leftHand: lm(firstPad.x, firstPad.y), leftWrist: lm(firstPad.x, firstPad.y) })
        : seatedPose({ rightHand: lm(firstPad.x, firstPad.y), rightWrist: lm(firstPad.x, firstPad.y) });
    res = adultBoxingJabsEngine.step(res.state, stepInput(hitPose));
    expect(res.state.reps).toBe(1);
    expect(res.state.score).toBeGreaterThan(0);
    expect(res.events).toContain("pop");
    expect(res.state.pad.side).not.toBe(firstPad.side);

    // Immediate next frame inside cooldown cannot double-count.
    const nextPad = res.state.pad;
    const immediateHit =
      nextPad.side === "left"
        ? seatedPose({ leftHand: lm(nextPad.x, nextPad.y), leftWrist: lm(nextPad.x, nextPad.y) })
        : seatedPose({ rightHand: lm(nextPad.x, nextPad.y), rightWrist: lm(nextPad.x, nextPad.y) });
    const duringCooldown = adultBoxingJabsEngine.step(res.state, stepInput(immediateHit, 0.05));
    expect(duringCooldown.state.reps).toBe(1);

    const summary = adultBoxingJabsEngine.summarize(res.state, 30);
    expect(summary.durationMin).toBe(0.5);
    expect(summary.headline).not.toMatch(JARGON);
    expect(summary.detail).not.toMatch(JARGON);
  });

  it("clamps huge dtSec cleanly", () => {
    const initial = adultBoxingJabsEngine.createInitialState({ durationSec: 120, seed: 7 });
    const next = adultBoxingJabsEngine.step(initial, stepInput(seatedPose(), 5.0)).state;
    expect(next.pad.ageSec).toBeCloseTo(0.1, 5);
  });
});

describe("adultButterflyPressEngine", () => {
  it("counts 1 rep on an open-wide then press-together cycle and resists jitter during cooldown", () => {
    let state: ButterflyPressState = adultButterflyPressEngine.createInitialState({ durationSec: 120, seed: 11 });
    expect(state.phase).toBe("open");

    // Spread hands wide outside shoulders (width > 0.42).
    const wide = seatedPose({ leftHand: lm(0.18, 0.44), rightHand: lm(0.82, 0.44) });
    let res = adultButterflyPressEngine.step(state, stepInput(wide));
    expect(res.state.phase).toBe("close");
    expect(res.state.reps).toBe(0);

    // Press hands together in front (gap < 0.14) -> scores 1 rep.
    const together = seatedPose({ leftHand: lm(0.46, 0.44), rightHand: lm(0.54, 0.44) });
    res = adultButterflyPressEngine.step(res.state, stepInput(together));
    expect(res.state.reps).toBe(1);
    expect(res.state.phase).toBe("open");
    expect(res.events).toContain("rep");

    // Rapid wobble inside 450 ms cooldown does not double-count.
    res = adultButterflyPressEngine.step(res.state, stepInput(wide, 0.05));
    res = adultButterflyPressEngine.step(res.state, stepInput(together, 0.05));
    expect(res.state.reps).toBe(1);

    // After cooldown expires, a full open -> close counts rep 2.
    for (let i = 0; i < 6; i += 1) res = adultButterflyPressEngine.step(res.state, stepInput(together, 0.1));
    res = adultButterflyPressEngine.step(res.state, stepInput(wide, 0.05));
    res = adultButterflyPressEngine.step(res.state, stepInput(together, 0.05));
    expect(res.state.reps).toBe(2);
  });
});

describe("adultPostureStretchEngine", () => {
  it("charges smoothly while reaching into the active side arc and scores once held", () => {
    let state: PostureStretchState = adultPostureStretchEngine.createInitialState({ durationSec: 120, seed: 19 });
    const startSide = state.activeSide;
    const reachX = state.arcX;
    const reachY = state.arcY;
    const reaching =
      startSide === "left"
        ? seatedPose({ leftHand: lm(reachX, reachY) })
        : seatedPose({ rightHand: lm(reachX, reachY) });

    // A quick 0.1 s tap charges partially without completing prematurely.
    let res = adultPostureStretchEngine.step(state, stepInput(reaching, 0.1));
    expect(res.state.reps).toBe(0);
    expect(res.state.holdProgress).toBeGreaterThan(0);

    // Holding for 0.45 s total completes the stretch and flips sides.
    let events: GameSoundEvent[] = [];
    for (let i = 0; i < 5; i += 1) {
      res = adultPostureStretchEngine.step(res.state, stepInput(reaching, 0.1));
      events = events.concat(res.events);
    }
    expect(res.state.reps).toBe(1);
    expect(events).toContain("rep");
    expect(res.state.activeSide).not.toBe(startSide);
  });
});

describe("kidsStarCatcherEngine", () => {
  it("catches falling gold stars with hands and bonks on silly rain clouds", () => {
    let state: StarCatcherState = kidsStarCatcherEngine.createInitialState({ durationSec: 90, seed: 3, buddy: "sparky" });
    state = {
      ...state,
      items: [
        { id: "star-1", kind: "star", x: 0.3, y: 0.35, vy: 0.15, radius: 0.06, wobble: 0 },
        { id: "cloud-1", kind: "cloud", x: 0.72, y: 0.4, vy: 0.15, radius: 0.065, wobble: 0 },
      ],
    };

    // Left hand catches the gold star -> +score, +reps, "star" event.
    let res = kidsStarCatcherEngine.step(state, stepInput(seatedPose({ leftHand: lm(0.3, 0.36) }), 0.05));
    expect(res.state.reps).toBe(1);
    expect(res.state.score).toBeGreaterThan(0);
    expect(res.events).toContain("star");
    expect(res.state.items.some((i) => i.id === "star-1")).toBe(false);

    // Right hand touches silly rain cloud -> "bonk" event, resets combo, removes cloud.
    res = kidsStarCatcherEngine.step(res.state, stepInput(seatedPose({ rightHand: lm(0.72, 0.41) }), 0.05));
    expect(res.events).toContain("bonk");
    expect(res.state.combo).toBe(0);
    expect(res.state.items.some((i) => i.id === "cloud-1")).toBe(false);
  });
});

describe("kidsBalloonBoopEngine", () => {
  it("boops falling balloons upward with the head and resets combo if a balloon hits the grass", () => {
    let state: BalloonBoopState = kidsBalloonBoopEngine.createInitialState({ durationSec: 90, seed: 9, buddy: "puddles" });
    state = {
      ...state,
      balloons: [{ id: "bal-1", x: 0.35, y: 0.34, vx: 0, vy: 0.14, radius: 0.075, color: "#FB7185", boopCooldownSec: 0 }],
    };

    // Tilt head under balloon -> boops upward (vy becomes negative), scores rep + "jump" / "pop" sound.
    let res = kidsBalloonBoopEngine.step(state, stepInput(seatedPose({ nose: lm(0.35, 0.37), head: lm(0.35, 0.37) }), 0.05));
    expect(res.state.reps).toBe(1);
    expect(res.state.combo).toBe(1);
    expect(res.events).toContain("pop");
    const booped = res.state.balloons.find((b) => b.id === "bal-1");
    expect(booped).toBeDefined();
    expect(booped!.vy).toBeLessThan(0);

    // Balloon hitting the bottom grass pops gently and resets combo.
    const lowState: BalloonBoopState = {
      ...res.state,
      balloons: [{ id: "bal-drop", x: 0.8, y: 0.9, vx: 0, vy: 0.3, radius: 0.075, color: "#38BDF8", boopCooldownSec: 0 }],
    };
    const dropped = kidsBalloonBoopEngine.step(lowState, stepInput(seatedPose({ nose: lm(0.2, 0.3), head: lm(0.2, 0.3) }), 0.1));
    expect(dropped.state.combo).toBe(0);
    expect(dropped.state.balloons.some((b) => b.id === "bal-drop")).toBe(false);
  });
});
