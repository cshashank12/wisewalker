import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";
import {
  buildAngleVisual,
  buildPostureSummary,
  firstCorrectionCue,
  jointAngleDeg,
  lineTiltDeg,
  updateAccuracy,
  type FormCheck,
  type JointAngleVisual,
  type PostureCoachFields,
} from "./postureMath";

export interface PostureShoulderPressState extends BaseGameState<"adult_posture_shoulder_press">, PostureCoachFields {
  phase: "rack" | "press";
  cooldownSec: number;
  rngSeed: number;
}

const MAX_SHOULDER_TILT_DEG = 10;
const MAX_WRIST_LEVEL_DIFF = 0.07;
const MAX_WRIST_STACK_OFFSET = 0.085;
const RACK_MIN_ANGLE = 65;
const RACK_MAX_ANGLE = 115;
const PRESS_MIN_ANGLE = 145;
const REP_COOLDOWN_SEC = 0.45;
const BURST_PALETTE = ["#0284C7", "#10B981", "#F59E0B", "#FFFFFF"] as const;

export const adultPostureShoulderPressEngine: GameEngine<PostureShoulderPressState> = {
  id: "adult_posture_shoulder_press",

  createInitialState(config: GameStartConfig): PostureShoulderPressState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_posture_shoulder_press",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Stack your wrists directly over 90° elbows to start your press.",
      phase: "rack",
      cooldownSec: 0,
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: false,
      showPlumbLine: true,
      rngSeed: rng.seed,
    };
  },

  step(
    state: PostureShoulderPressState,
    input: GameStepInput,
  ): { state: PostureShoulderPressState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let cooldownSec = Math.max(0, state.cooldownSec - dt);
    let phase = state.phase;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const pose = input.pose;
    const ls = usablePoint(pose?.leftShoulder);
    const rs = usablePoint(pose?.rightShoulder);
    const le = usablePoint(pose?.leftElbow);
    const re = usablePoint(pose?.rightElbow);
    const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
    const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
    const head = usablePoint(pose?.head ?? pose?.nose);

    const leftAngle = jointAngleDeg(ls, le, lw);
    const rightAngle = jointAngleDeg(rs, re, rw);
    const shoulderTilt = lineTiltDeg(ls, rs);
    const upperVisible = ls !== null && rs !== null && le !== null && re !== null && lw !== null && rw !== null;

    const shouldersOk = shoulderTilt === null || shoulderTilt <= MAX_SHOULDER_TILT_DEG;
    const wristsLevelOk = !upperVisible || Math.abs(lw.y - rw.y) <= MAX_WRIST_LEVEL_DIFF;
    const wristsStackedOk =
      !upperVisible ||
      (Math.abs(lw.x - le.x) <= MAX_WRIST_STACK_OFFSET && Math.abs(rw.x - re.x) <= MAX_WRIST_STACK_OFFSET);

    const inRack =
      upperVisible &&
      leftAngle !== null &&
      rightAngle !== null &&
      leftAngle >= RACK_MIN_ANGLE &&
      leftAngle <= RACK_MAX_ANGLE &&
      rightAngle >= RACK_MIN_ANGLE &&
      rightAngle <= RACK_MAX_ANGLE &&
      lw.y < le.y &&
      rw.y < re.y &&
      wristsStackedOk;

    const headY = head?.y ?? Math.min(ls?.y ?? 0.35, rs?.y ?? 0.35) - 0.12;
    const inLockout =
      upperVisible &&
      leftAngle !== null &&
      rightAngle !== null &&
      leftAngle >= PRESS_MIN_ANGLE &&
      rightAngle >= PRESS_MIN_ANGLE &&
      lw.y < headY &&
      rw.y < headY;

    const checks: FormCheck[] = [
      {
        id: "shoulders",
        label: "Level shoulders",
        ok: shouldersOk,
        measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
        cue: "Keep your shoulders square and level.",
      },
      {
        id: "wrists",
        label: "Level wrists",
        ok: wristsLevelOk,
        measured: wristsLevelOk ? "Level" : "Crooked",
        cue: "Keep both wrists level at the same height as you press.",
      },
      {
        id: "stack",
        label: phase === "rack" ? "Stacked 90° rack" : "Straight lockout",
        ok: phase === "rack" ? inRack : inLockout,
        measured: leftAngle !== null && rightAngle !== null ? `${Math.round((leftAngle + rightAngle) / 2)}°` : "—",
        cue: phase === "rack" ? "Stack your wrists directly over 90° elbows." : "Press straight overhead until both arms extend cleanly.",
      },
    ];

    const alignmentOk = shouldersOk && wristsLevelOk;
    const formValid = upperVisible && alignmentOk;
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, upperVisible, alignmentOk);

    const angleVisuals: JointAngleVisual[] = [];
    const targetOk = phase === "rack" ? inRack : inLockout;
    const lv = buildAngleVisual(ls, le, lw, alignmentOk && targetOk);
    const rv = buildAngleVisual(rs, re, rw, alignmentOk && targetOk);
    if (lv) angleVisuals.push(lv);
    if (rv) angleVisuals.push(rv);

    let prompt = "Sit tall with both shoulders, elbows, and wrists in view.";
    if (upperVisible) {
      if (!alignmentOk) {
        prompt = firstCorrectionCue(checks) ?? "Keep both wrists level and shoulders square.";
      } else if (phase === "rack") {
        if (cooldownSec <= 0 && inRack) {
          phase = "press";
          prompt = "Locked rack! Press both hands straight overhead evenly.";
        } else {
          prompt = "Stack wrists vertically over 90° elbows to set your rack.";
        }
      } else if (inLockout) {
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 15 * Math.min(4, combo);
        phase = "rack";
        cooldownSec = REP_COOLDOWN_SEC;
        events.push("rep");
        if (combo % 5 === 0) events.push("combo");
        particles = appendParticles(
          particles,
          spawnBurst(rng, (lw.x + rw.x) / 2, Math.min(lw.y, rw.y), BURST_PALETTE, input.reducedMotion),
        );
        prompt = `Clean press #${reps}! Lower smoothly back to 90° rack.`;
      } else {
        prompt = "Press straight overhead with both wrists level.";
      }
    }

    return {
      state: {
        ...state,
        phase,
        cooldownSec,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        formValid,
        ...accuracy,
        checks,
        angleVisuals,
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: PostureShoulderPressState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_posture_shoulder_press",
      state,
      elapsedSec,
      twoStarsAt: 10,
      threeStarsAt: 18,
      unit: { singular: "clean press", plural: "clean presses" },
      emptyDetail: "Start with wrists stacked over 90° elbows and press straight overhead with level hands.",
    });
  },
};
