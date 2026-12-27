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
import { evaluateCactusPose, evaluateOverheadSunPose, evaluatePrayerPose } from "./yogaPoses";

type ChairFlowPoseKey = "prayer" | "cactus" | "sun_reach";

const CHAIR_FLOW_STEPS: readonly { key: ChairFlowPoseKey; label: string; cue: string }[] = [
  { key: "prayer", label: "Mountain Prayer", cue: "Sit tall with palms together at your heart." },
  { key: "cactus", label: "Cactus Heart Opener", cue: "Open both elbows wide to 90° to lift your chest." },
  { key: "sun_reach", label: "Overhead Sun Reach", cue: "Extend both straight arms tall overhead." },
];

export interface YogaChairFlowState extends BaseGameState<"adult_yoga_chair_flow">, PostureCoachFields {
  stepIndex: number;
  flowsCompleted: number;
  holdSec: number;
  holdProgress: number;
  rngSeed: number;
}

const POSE_HOLD_SEC = 4.0;
const BURST_PALETTE = ["#6366F1", "#10B981", "#FBBF24", "#FFFFFF"] as const;

export const adultYogaChairFlowEngine: GameEngine<YogaChairFlowState> = {
  id: "adult_yoga_chair_flow",

  createInitialState(config: GameStartConfig): YogaChairFlowState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = CHAIR_FLOW_STEPS[0]!;
    return {
      kind: "adult_yoga_chair_flow",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: `Pose 1 of 3 · ${first.label}: ${first.cue}`,
      stepIndex: 0,
      flowsCompleted: 0,
      holdSec: 0,
      holdProgress: 0,
      poseLabel: first.label,
      poseStep: { current: 1, total: CHAIR_FLOW_STEPS.length },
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

  step(state: YogaChairFlowState, input: GameStepInput): { state: YogaChairFlowState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let stepIndex = state.stepIndex;
    let flowsCompleted = state.flowsCompleted;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const active = CHAIR_FLOW_STEPS[stepIndex] ?? CHAIR_FLOW_STEPS[0]!;
    const evalResult =
      active.key === "prayer"
        ? evaluatePrayerPose(input.pose)
        : active.key === "cactus"
          ? evaluateCactusPose(input.pose)
          : evaluateOverheadSunPose(input.pose);
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = evalResult.missingPrompt;
    if (evalResult.visible) {
      if (evalResult.ok) {
        holdSec += dt;
        if (holdSec >= POSE_HOLD_SEC - 1e-6) {
          holdSec = 0;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          const finishedFlow = stepIndex === CHAIR_FLOW_STEPS.length - 1;
          score += finishedFlow ? 40 : 20;
          events.push("rep");
          if (finishedFlow) {
            flowsCompleted += 1;
            events.push("combo");
          }
          stepIndex = (stepIndex + 1) % CHAIR_FLOW_STEPS.length;
          const sc = usablePoint(input.pose?.shoulderCenter);
          particles = appendParticles(
            particles,
            spawnBurst(rng, sc?.x ?? 0.5, (sc?.y ?? 0.34) - 0.12, BURST_PALETTE, input.reducedMotion),
          );
          const next = CHAIR_FLOW_STEPS[stepIndex]!;
          prompt = finishedFlow
            ? `Chair Yoga Flow #${flowsCompleted} complete! Next cycle: ${next.label}.`
            : `Clean ${active.label}! Next: ${next.label} — ${next.cue}`;
        } else {
          prompt = `Steady breath — hold ${active.label} cleanly.`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? active.cue;
      }
    }

    const currentStep = CHAIR_FLOW_STEPS[stepIndex] ?? CHAIR_FLOW_STEPS[0]!;
    return {
      state: {
        ...state,
        stepIndex,
        flowsCompleted,
        holdSec,
        holdProgress: clamp(holdSec / POSE_HOLD_SEC, 0, 1),
        poseLabel: currentStep.label,
        poseStep: { current: stepIndex + 1, total: CHAIR_FLOW_STEPS.length },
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

  summarize(state: YogaChairFlowState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_chair_flow",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 9,
      unit: { singular: "yoga pose", plural: "yoga poses" },
      emptyDetail: "Hold Mountain Prayer, Cactus Heart Opener, and Overhead Sun Reach cleanly for 4 seconds each.",
    });
  },
};
