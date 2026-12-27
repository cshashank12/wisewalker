import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";
import {
  buildPostureSummary,
  firstCorrectionCue,
  lineTiltDeg,
  spineAlignmentOffset,
  updateAccuracy,
  type FormCheck,
  type PostureCoachFields,
} from "./postureMath";

export interface PostureTreeBalanceState extends BaseGameState<"adult_posture_tree_balance">, PostureCoachFields {
  holdSec: number;
  holdProgress: number;
  liftedFoot: "left" | "right" | null;
  suggestedSide: "left" | "right";
  rngSeed: number;
}

const HOLD_STEP_SEC = 3.0;
const MIN_FOOT_LIFT = 0.07;
const MAX_HIP_TILT_DEG = 10;
const MAX_SHOULDER_TILT_DEG = 10;
const MAX_TORSO_SWAY = 0.08;
const BURST_PALETTE = ["#10B981", "#34D399", "#FBBF24", "#FFFFFF"] as const;

export const adultPostureTreeBalanceEngine: GameEngine<PostureTreeBalanceState> = {
  id: "adult_posture_tree_balance",

  createInitialState(config: GameStartConfig): PostureTreeBalanceState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_posture_tree_balance",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Lift one foot smoothly while keeping your hips and shoulders level.",
      holdSec: 0,
      holdProgress: 0,
      liftedFoot: null,
      suggestedSide: "left",
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: true,
      showPlumbLine: true,
      rngSeed: rng.seed,
    };
  },

  step(
    state: PostureTreeBalanceState,
    input: GameStepInput,
  ): { state: PostureTreeBalanceState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let holdSec = state.holdSec;
    let suggestedSide = state.suggestedSide;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const pose = input.pose;
    const la = usablePoint(pose?.leftAnkle ?? pose?.leftFoot);
    const ra = usablePoint(pose?.rightAnkle ?? pose?.rightFoot);
    const lh = usablePoint(pose?.leftHip);
    const rh = usablePoint(pose?.rightHip);
    const ls = usablePoint(pose?.leftShoulder);
    const rs = usablePoint(pose?.rightShoulder);
    const visible = la !== null && ra !== null && lh !== null && rh !== null && ls !== null && rs !== null;

    const footDiff = la && ra ? Math.abs(la.y - ra.y) : 0;
    const footLifted = visible && footDiff >= MIN_FOOT_LIFT;
    const liftedFoot: "left" | "right" | null = footLifted && la && ra ? (la.y < ra.y ? "left" : "right") : null;

    const hipTilt = lineTiltDeg(lh, rh);
    const shoulderTilt = lineTiltDeg(ls, rs);
    const torsoSway = spineAlignmentOffset(pose?.shoulderCenter, pose?.hipCenter);

    const hipsOk = hipTilt === null || hipTilt <= MAX_HIP_TILT_DEG;
    const shouldersOk = shoulderTilt === null || shoulderTilt <= MAX_SHOULDER_TILT_DEG;
    const torsoOk = torsoSway === null || torsoSway <= MAX_TORSO_SWAY;

    const checks: FormCheck[] = [
      {
        id: "foot_lift",
        label: "Foot lifted",
        ok: footLifted,
        measured: footLifted ? `${liftedFoot === "left" ? "Left" : "Right"} up` : "Both down",
        cue: `Lift your ${suggestedSide} foot off the floor to balance.`,
      },
      {
        id: "hips",
        label: "Level hips",
        ok: hipsOk,
        measured: hipTilt !== null ? `${Math.round(hipTilt)}° tilt` : "—",
        cue: "Level your hips — avoid dropping one hip down.",
      },
      {
        id: "shoulders",
        label: "Steady shoulders",
        ok: shouldersOk && torsoOk,
        measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
        cue: "Keep your shoulders level and torso upright.",
      },
    ];

    const allGreen = visible && footLifted && hipsOk && shouldersOk && torsoOk;
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, visible, allGreen);

    let prompt = "Step back so we can see your shoulders, hips, and feet.";
    if (visible) {
      if (allGreen) {
        holdSec += dt;
        if (holdSec >= HOLD_STEP_SEC - 1e-6) {
          holdSec = Math.max(0, holdSec - HOLD_STEP_SEC);
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 20 * Math.min(4, combo);
          if (reps % 2 === 0) suggestedSide = suggestedSide === "left" ? "right" : "left";
          events.push("rep");
          if (combo % 3 === 0) events.push("combo");
          const cx = (lh.x + rh.x) / 2;
          const cy = (lh.y + rh.y) / 2;
          particles = appendParticles(particles, spawnBurst(rng, cx, cy, BURST_PALETTE, input.reducedMotion));
          prompt =
            reps % 2 === 0
              ? `Balanced hold #${reps}! Try switching to your ${suggestedSide} foot.`
              : `Steady balance #${reps}! Keep your hips level.`;
        } else {
          prompt = "Steady and tall — hold your balance smoothly.";
        }
      } else {
        combo = 0;
        prompt = firstCorrectionCue(checks) ?? "Level your hips and lift one foot.";
      }
    }

    return {
      state: {
        ...state,
        holdSec,
        holdProgress: clamp(holdSec / HOLD_STEP_SEC, 0, 1),
        liftedFoot,
        suggestedSide,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        formValid: allGreen,
        ...accuracy,
        checks,
        angleVisuals: [],
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: PostureTreeBalanceState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_posture_tree_balance",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 12,
      unit: { singular: "balance hold", plural: "balance holds" },
      emptyDetail: "Lift one foot while keeping your hips and shoulders completely level for 3-second holds.",
    });
  },
};
