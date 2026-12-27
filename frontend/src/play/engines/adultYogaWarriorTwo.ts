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
import { buildPostureSummary, firstCorrectionCue, updateAccuracy, type PostureCoachFields } from "./postureMath";
import { evaluateWarriorTwoPose } from "./yogaPoses";

export interface YogaWarriorTwoState extends BaseGameState<"adult_yoga_warrior_two">, PostureCoachFields {
  targetSide: "left" | "right";
  holdSec: number;
  holdProgress: number;
  rngSeed: number;
}

const HOLD_STEP_SEC = 4.0;
const BURST_PALETTE = ["#7C3AED", "#10B981", "#FBBF24", "#FFFFFF"] as const;

export const adultYogaWarriorTwoEngine: GameEngine<YogaWarriorTwoState> = {
  id: "adult_yoga_warrior_two",

  createInitialState(config: GameStartConfig): YogaWarriorTwoState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_yoga_warrior_two",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Step wide, bend your left knee, and hold level T-arms with an upright torso.",
      targetSide: "left",
      holdSec: 0,
      holdProgress: 0,
      poseLabel: "Warrior II (Left)",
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

  step(state: YogaWarriorTwoState, input: GameStepInput): { state: YogaWarriorTwoState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let targetSide = state.targetSide;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const evalResult = evaluateWarriorTwoPose(input.pose, targetSide);
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = evalResult.missingPrompt;
    if (evalResult.visible) {
      if (evalResult.ok) {
        holdSec += dt;
        if (holdSec >= HOLD_STEP_SEC - 1e-6) {
          holdSec = 0;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 25 * Math.min(4, combo);
          targetSide = targetSide === "left" ? "right" : "left";
          events.push("rep");
          if (combo % 3 === 0) events.push("combo");
          const sc = usablePoint(input.pose?.shoulderCenter);
          particles = appendParticles(
            particles,
            spawnBurst(rng, sc?.x ?? 0.5, sc?.y ?? 0.34, BURST_PALETTE, input.reducedMotion),
          );
          prompt = `Strong Warrior II #${reps}! Switch sides — bend your ${targetSide} knee and hold level T-arms.`;
        } else {
          prompt = `Steady strength — hold Warrior II (${targetSide}) tall and centered.`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? "Step wide, bend your front knee, and keep arms level.";
      }
    }

    return {
      state: {
        ...state,
        targetSide,
        holdSec,
        holdProgress: clamp(holdSec / HOLD_STEP_SEC, 0, 1),
        poseLabel: targetSide === "left" ? "Warrior II (Left)" : "Warrior II (Right)",
        reps,
        score,
        combo,
        maxCombo,
        particles,
        formValid: evalResult.ok,
        ...accuracy,
        checks: evalResult.checks,
        angleVisuals: evalResult.angleVisuals,
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: YogaWarriorTwoState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_warrior_two",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 10,
      unit: { singular: "Warrior II hold", plural: "Warrior II holds" },
      emptyDetail: "Hold a wide Warrior II stance with level straight T-arms and an upright torso for 4 seconds.",
    });
  },
};
