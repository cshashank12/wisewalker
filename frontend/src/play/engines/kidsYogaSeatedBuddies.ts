import type { BaseGameState, BuddyId, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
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
import { evaluateCactusPose, evaluateCrescentSideBend, evaluateOverheadSunPose } from "./yogaPoses";

type KidsSeatedPoseKey = "giraffe" | "owl" | "palm";

const KIDS_SEATED_POSES: readonly { key: KidsSeatedPoseKey; label: string; cue: string }[] = [
  { key: "giraffe", label: "Tall Giraffe", cue: "Reach both hands super high to nibble the treetops!" },
  { key: "owl", label: "Happy Owl", cue: "Open both wings into big 90° owl feathers!" },
  { key: "palm", label: "Swaying Palm Tree", cue: "Reach one arm tall and sway gently in the breeze!" },
];

export interface KidsYogaSeatedBuddiesState extends BaseGameState<"kids_yoga_seated_buddies">, PostureCoachFields {
  buddy: BuddyId;
  stepIndex: number;
  palmSide: "left" | "right";
  holdSec: number;
  holdProgress: number;
  celebrateSec: number;
  rngSeed: number;
}

const POSE_HOLD_SEC = 3.0;
const BURST_PALETTE = ["#FACC15", "#8B5CF6", "#38BDF8", "#34D399", "#FFFFFF"] as const;

export const kidsYogaSeatedBuddiesEngine: GameEngine<KidsYogaSeatedBuddiesState> = {
  id: "kids_yoga_seated_buddies",

  createInitialState(config: GameStartConfig): KidsYogaSeatedBuddiesState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = KIDS_SEATED_POSES[0]!;
    return {
      kind: "kids_yoga_seated_buddies",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: `${first.label}! ${first.cue}`,
      buddy: config.buddy ?? "sparky",
      stepIndex: 0,
      palmSide: "left",
      holdSec: 0,
      holdProgress: 0,
      celebrateSec: 0,
      poseLabel: first.label,
      poseStep: { current: 1, total: KIDS_SEATED_POSES.length },
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: false,
      showPlumbLine: false,
      rngSeed: rng.seed,
    };
  },

  step(
    state: KidsYogaSeatedBuddiesState,
    input: GameStepInput,
  ): { state: KidsYogaSeatedBuddiesState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let stepIndex = state.stepIndex;
    let palmSide = state.palmSide;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const active = KIDS_SEATED_POSES[stepIndex] ?? KIDS_SEATED_POSES[0]!;
    const evalResult =
      active.key === "giraffe"
        ? evaluateOverheadSunPose(input.pose, { gentle: true })
        : active.key === "owl"
          ? evaluateCactusPose(input.pose, { gentle: true })
          : evaluateCrescentSideBend(input.pose, palmSide, { gentle: true });
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = "Wave both hands so your buddy can see you!";
    if (evalResult.visible) {
      if (evalResult.ok) {
        holdSec += dt;
        if (holdSec >= POSE_HOLD_SEC - 1e-6) {
          holdSec = 0;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          const finishedSet = stepIndex === KIDS_SEATED_POSES.length - 1;
          score += finishedSet ? 35 : 20;
          celebrateSec = 1.2;
          events.push("star");
          if (finishedSet) {
            palmSide = palmSide === "left" ? "right" : "left";
            events.push("combo");
          }
          stepIndex = (stepIndex + 1) % KIDS_SEATED_POSES.length;
          const sc = usablePoint(input.pose?.shoulderCenter);
          particles = appendParticles(
            particles,
            spawnBurst(rng, sc?.x ?? 0.5, (sc?.y ?? 0.35) - 0.1, BURST_PALETTE, input.reducedMotion),
          );
          const next = KIDS_SEATED_POSES[stepIndex]!;
          prompt = `Awesome ${active.label}! Now try ${next.label} — ${next.cue}`;
        } else {
          prompt = `Great ${active.label}! Hold steady like a yoga star!`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? active.cue;
      }
    }

    const current = KIDS_SEATED_POSES[stepIndex] ?? KIDS_SEATED_POSES[0]!;
    return {
      state: {
        ...state,
        stepIndex,
        palmSide,
        holdSec,
        holdProgress: clamp(holdSec / POSE_HOLD_SEC, 0, 1),
        celebrateSec,
        poseLabel: current.label,
        poseStep: { current: stepIndex + 1, total: KIDS_SEATED_POSES.length },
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

  summarize(state: KidsYogaSeatedBuddiesState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "kids_yoga_seated_buddies",
      state,
      elapsedSec,
      twoStarsAt: 3,
      threeStarsAt: 6,
      unit: { singular: "animal pose", plural: "animal poses" },
      emptyDetail: "Hold Tall Giraffe, Happy Owl, and Swaying Palm Tree for 3 seconds each with your buddy!",
    });
  },
};
