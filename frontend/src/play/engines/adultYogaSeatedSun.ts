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
import { evaluateOverheadSunPose, evaluatePrayerPose } from "./yogaPoses";

export interface YogaSeatedSunState extends BaseGameState<"adult_yoga_seated_sun">, PostureCoachFields {
  phase: "prayer" | "sun_reach";
  holdSec: number;
  holdProgress: number;
  cooldownSec: number;
  rngSeed: number;
}

const SUN_HOLD_SEC = 3.0;
const COOLDOWN_SEC = 0.35;
const BURST_PALETTE = ["#8B5CF6", "#FBBF24", "#10B981", "#FFFFFF"] as const;

export const adultYogaSeatedSunEngine: GameEngine<YogaSeatedSunState> = {
  id: "adult_yoga_seated_sun",

  createInitialState(config: GameStartConfig): YogaSeatedSunState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_yoga_seated_sun",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Sit tall and bring both palms together at heart center.",
      phase: "prayer",
      holdSec: 0,
      holdProgress: 0,
      cooldownSec: 0,
      poseLabel: "Heart-Center Prayer",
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

  step(state: YogaSeatedSunState, input: GameStepInput): { state: YogaSeatedSunState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let cooldownSec = Math.max(0, state.cooldownSec - dt);
    let phase = state.phase;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const evalResult =
      phase === "prayer" ? evaluatePrayerPose(input.pose) : evaluateOverheadSunPose(input.pose);
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = evalResult.missingPrompt;
    let poseLabel = phase === "prayer" ? "Heart-Center Prayer" : "Overhead Sun Reach";

    if (evalResult.visible) {
      if (phase === "prayer") {
        if (evalResult.ok && cooldownSec <= 0) {
          phase = "sun_reach";
          holdSec = 0;
          poseLabel = "Overhead Sun Reach";
          prompt = "Centered prayer! Now inhale and reach both straight arms overhead.";
        } else {
          prompt = firstCorrectionCue(evalResult.checks) ?? "Bring palms together at heart center.";
        }
      } else if (evalResult.ok) {
        holdSec += dt;
        if (holdSec >= SUN_HOLD_SEC - 1e-6) {
          holdSec = 0;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 20 * Math.min(4, combo);
          phase = "prayer";
          cooldownSec = COOLDOWN_SEC;
          poseLabel = "Heart-Center Prayer";
          events.push("rep");
          if (combo % 3 === 0) events.push("combo");
          const lw = usablePoint(input.pose?.leftWrist ?? input.pose?.leftHand);
          const rw = usablePoint(input.pose?.rightWrist ?? input.pose?.rightHand);
          const bx = lw && rw ? (lw.x + rw.x) / 2 : 0.5;
          const by = lw && rw ? Math.min(lw.y, rw.y) : 0.14;
          particles = appendParticles(particles, spawnBurst(rng, bx, by, BURST_PALETTE, input.reducedMotion));
          prompt = `Sun Salutation #${reps} complete! Exhale and return palms to heart center.`;
        } else {
          prompt = "Breathe steadily — hold your overhead Sun Reach tall and straight.";
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? "Straighten both arms evenly overhead.";
      }
    }

    return {
      state: {
        ...state,
        phase,
        holdSec,
        holdProgress: phase === "sun_reach" ? clamp(holdSec / SUN_HOLD_SEC, 0, 1) : 0,
        cooldownSec,
        poseLabel,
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

  summarize(state: YogaSeatedSunState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_seated_sun",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 12,
      unit: { singular: "sun salute", plural: "sun salutes" },
      emptyDetail: "Flow smoothly from heart-center prayer into a straight 3-second overhead Sun Reach.",
    });
  },
};
