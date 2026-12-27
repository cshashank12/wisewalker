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
import { evaluateGoddessPose, evaluateStarPose } from "./yogaPoses";

export interface YogaGoddessStarState extends BaseGameState<"adult_yoga_goddess_star">, PostureCoachFields {
  phase: "goddess" | "rise_star";
  holdSec: number;
  holdProgress: number;
  rngSeed: number;
}

const GODDESS_HOLD_SEC = 3.0;
const BURST_PALETTE = ["#9333EA", "#FBBF24", "#10B981", "#FFFFFF"] as const;

export const adultYogaGoddessStarEngine: GameEngine<YogaGoddessStarState> = {
  id: "adult_yoga_goddess_star",

  createInitialState(config: GameStartConfig): YogaGoddessStarState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_yoga_goddess_star",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Step wide into Goddess squat with 90° cactus arms and level hips.",
      phase: "goddess",
      holdSec: 0,
      holdProgress: 0,
      poseLabel: "Goddess Pose",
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

  step(state: YogaGoddessStarState, input: GameStepInput): { state: YogaGoddessStarState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let phase = state.phase;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const evalResult = phase === "goddess" ? evaluateGoddessPose(input.pose) : evaluateStarPose(input.pose);
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = evalResult.missingPrompt;
    if (evalResult.visible) {
      if (phase === "goddess") {
        if (evalResult.ok) {
          holdSec += dt;
          if (holdSec >= GODDESS_HOLD_SEC - 1e-6) {
            holdSec = 0;
            phase = "rise_star";
            prompt = "Strong Goddess hold! Now rise tall and reach wide into Five-Pointed Star.";
          } else {
            prompt = "Steady wide squat — hold Goddess Pose with crisp 90° arms.";
          }
        } else {
          prompt = firstCorrectionCue(evalResult.checks) ?? "Sink evenly into Goddess Pose with 90° cactus arms.";
        }
      } else if (evalResult.ok) {
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 25 * Math.min(4, combo);
        phase = "goddess";
        events.push("rep");
        if (combo % 3 === 0) events.push("combo");
        const sc = usablePoint(input.pose?.shoulderCenter);
        particles = appendParticles(
          particles,
          spawnBurst(rng, sc?.x ?? 0.5, (sc?.y ?? 0.34) - 0.1, BURST_PALETTE, input.reducedMotion),
        );
        prompt = `Radiant Star-to-Goddess #${reps}! Exhale and sink back into Goddess Pose.`;
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? "Rise tall with straight legs and wide diagonal Star arms.";
      }
    }

    return {
      state: {
        ...state,
        phase,
        holdSec,
        holdProgress: phase === "goddess" ? clamp(holdSec / GODDESS_HOLD_SEC, 0, 1) : 1,
        poseLabel: phase === "goddess" ? "Goddess Pose" : "Five-Pointed Star",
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

  summarize(state: YogaGoddessStarState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_goddess_star",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 10,
      unit: { singular: "Goddess flow", plural: "Goddess flows" },
      emptyDetail: "Hold a level wide Goddess squat with 90° cactus arms for 3 seconds, then rise into Five-Pointed Star.",
    });
  },
};
