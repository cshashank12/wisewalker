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
import { evaluateOverheadSunPose, evaluateTreePose, evaluateWarriorTwoPose } from "./yogaPoses";

type BasicFlowPoseKey = "mountain_sun" | "tree" | "warrior";

const BASIC_FLOW_STEPS: readonly { key: BasicFlowPoseKey; label: string; cue: string }[] = [
  { key: "mountain_sun", label: "Mountain Sun", cue: "Stand tall and extend both straight arms overhead." },
  { key: "tree", label: "Tree Pose", cue: "Lift one foot smoothly while keeping your hips level." },
  { key: "warrior", label: "Warrior T-Hold", cue: "Step wide, bend one front knee, and hold level T-arms." },
];

export interface YogaBasicFlowState extends BaseGameState<"adult_yoga_basic_flow">, PostureCoachFields {
  stepIndex: number;
  flowsCompleted: number;
  treeSide: "left" | "right";
  holdSec: number;
  holdProgress: number;
  rngSeed: number;
}

const POSE_HOLD_SEC = 4.0;
const BURST_PALETTE = ["#6366F1", "#10B981", "#FBBF24", "#FFFFFF"] as const;

export const adultYogaBasicFlowEngine: GameEngine<YogaBasicFlowState> = {
  id: "adult_yoga_basic_flow",

  createInitialState(config: GameStartConfig): YogaBasicFlowState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = BASIC_FLOW_STEPS[0]!;
    return {
      kind: "adult_yoga_basic_flow",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: `Pose 1 of 3 · ${first.label}: ${first.cue}`,
      stepIndex: 0,
      flowsCompleted: 0,
      treeSide: "left",
      holdSec: 0,
      holdProgress: 0,
      poseLabel: first.label,
      poseStep: { current: 1, total: BASIC_FLOW_STEPS.length },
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

  step(state: YogaBasicFlowState, input: GameStepInput): { state: YogaBasicFlowState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let stepIndex = state.stepIndex;
    let flowsCompleted = state.flowsCompleted;
    let treeSide = state.treeSide;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const active = BASIC_FLOW_STEPS[stepIndex] ?? BASIC_FLOW_STEPS[0]!;
    const evalResult =
      active.key === "mountain_sun"
        ? evaluateOverheadSunPose(input.pose)
        : active.key === "tree"
          ? evaluateTreePose(input.pose, treeSide)
          : evaluateWarriorTwoPose(input.pose, "either");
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
          const finishedFlow = stepIndex === BASIC_FLOW_STEPS.length - 1;
          score += finishedFlow ? 45 : 25;
          events.push("rep");
          if (finishedFlow) {
            flowsCompleted += 1;
            treeSide = treeSide === "left" ? "right" : "left";
            events.push("combo");
          }
          stepIndex = (stepIndex + 1) % BASIC_FLOW_STEPS.length;
          const sc = usablePoint(input.pose?.shoulderCenter);
          particles = appendParticles(
            particles,
            spawnBurst(rng, sc?.x ?? 0.5, sc?.y ?? 0.32, BURST_PALETTE, input.reducedMotion),
          );
          const next = BASIC_FLOW_STEPS[stepIndex]!;
          prompt = finishedFlow
            ? `Basic Yoga Flow #${flowsCompleted} complete! Next cycle starts with ${next.label}.`
            : `Clean ${active.label}! Next: ${next.label} — ${next.cue}`;
        } else {
          prompt = `Calm steady breath — hold ${active.label} cleanly.`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? active.cue;
      }
    }

    const currentStep = BASIC_FLOW_STEPS[stepIndex] ?? BASIC_FLOW_STEPS[0]!;
    const label = currentStep.key === "tree" ? `Tree Pose (${treeSide === "left" ? "Left" : "Right"})` : currentStep.label;
    return {
      state: {
        ...state,
        stepIndex,
        flowsCompleted,
        treeSide,
        holdSec,
        holdProgress: clamp(holdSec / POSE_HOLD_SEC, 0, 1),
        poseLabel: label,
        poseStep: { current: stepIndex + 1, total: BASIC_FLOW_STEPS.length },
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

  summarize(state: YogaBasicFlowState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_yoga_basic_flow",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 9,
      unit: { singular: "yoga pose", plural: "yoga poses" },
      emptyDetail: "Hold Mountain Sun, Tree Pose, and Warrior T-Hold cleanly for 4 seconds each.",
    });
  },
};
