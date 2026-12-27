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
import { evaluateCrescentSideBend } from "./yogaPoses";

export interface YogaSeatedCrescentState extends BaseGameState<"adult_yoga_seated_crescent">, PostureCoachFields {
  targetSide: "left" | "right";
  holdSec: number;
  holdProgress: number;
  rngSeed: number;
}

const HOLD_STEP_SEC = 3.5;
const BURST_PALETTE = ["#8B5CF6", "#38BDF8", "#FBBF24", "#FFFFFF"] as const;

export const adultYogaSeatedCrescentEngine: GameEngine<YogaSeatedCrescentState> = {
  id: "adult_yoga_seated_crescent",

  createInitialState(config: GameStartConfig): YogaSeatedCrescentState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_yoga_seated_crescent",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Lift your right arm tall and arch gently to the left while relaxing your left hand low.",
      targetSide: "left",
      holdSec: 0,
      holdProgress: 0,
      poseLabel: "Crescent Arch (Left)",
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: false,
      showHipLevel: false,
      showPlumbLine: true,
      rngSeed: rng.seed,
    };
  },

  step(
    state: YogaSeatedCrescentState,
    input: GameStepInput,
  ): { state: YogaSeatedCrescentState; events: GameSoundEvent[] } {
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

    const evalResult = evaluateCrescentSideBend(input.pose, targetSide);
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
          score += 20 * Math.min(4, combo);
          const finishedSide = targetSide;
          targetSide = targetSide === "left" ? "right" : "left";
          events.push("rep");
          if (combo % 4 === 0) events.push("combo");
          const reachPoint = usablePoint(
            finishedSide === "left"
              ? (input.pose?.rightWrist ?? input.pose?.rightHand)
              : (input.pose?.leftWrist ?? input.pose?.leftHand),
          );
          particles = appendParticles(
            particles,
            spawnBurst(rng, reachPoint?.x ?? 0.5, reachPoint?.y ?? 0.16, BURST_PALETTE, input.reducedMotion),
          );
          const nextArm = targetSide === "left" ? "right" : "left";
          prompt = `Lovely side stretch #${reps}! Switch sides — lift your ${nextArm} arm and arch ${targetSide}.`;
        } else {
          prompt = `Breathe into your ribs — hold your ${targetSide} crescent arch smoothly.`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? `Arch gently toward your ${targetSide} side.`;
      }
    }

    return {
      state: {
        ...state,
        targetSide,
        holdSec,
        holdProgress: clamp(holdSec / HOLD_STEP_SEC, 0, 1),
        poseLabel: targetSide === "left" ? "Crescent Arch (Left)" : "Crescent Arch (Right)",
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

  summarize(state: YogaSeatedCrescentState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_seated_crescent",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 10,
      unit: { singular: "side arch", plural: "side arches" },
      emptyDetail: "Lift one straight arm overhead and arch smoothly side-to-side for 3.5-second holds.",
    });
  },
};
