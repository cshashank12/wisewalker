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
import { evaluateStarPose, evaluateTreePose, evaluateWarriorTwoPose } from "./yogaPoses";

type KidsNaturePoseKey = "star" | "flamingo" | "superhero";

const KIDS_NATURE_POSES: readonly { key: KidsNaturePoseKey; label: string; cue: string }[] = [
  { key: "star", label: "Shining Star", cue: "Step feet wide and reach both arms out high like a bright star!" },
  { key: "flamingo", label: "Flamingo Tree", cue: "Lift one foot up and balance steady like a flamingo!" },
  { key: "superhero", label: "Superhero Warrior", cue: "Step wide, bend one knee, and fly strong straight T-arms!" },
];

export interface KidsYogaNaturePosesState extends BaseGameState<"kids_yoga_nature_poses">, PostureCoachFields {
  buddy: BuddyId;
  stepIndex: number;
  treeSide: "left" | "right";
  holdSec: number;
  holdProgress: number;
  celebrateSec: number;
  rngSeed: number;
}

const POSE_HOLD_SEC = 3.0;
const BURST_PALETTE = ["#FACC15", "#7C3AED", "#34D399", "#FB7185", "#FFFFFF"] as const;

export const kidsYogaNaturePosesEngine: GameEngine<KidsYogaNaturePosesState> = {
  id: "kids_yoga_nature_poses",

  createInitialState(config: GameStartConfig): KidsYogaNaturePosesState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = KIDS_NATURE_POSES[0]!;
    return {
      kind: "kids_yoga_nature_poses",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: `${first.label}! ${first.cue}`,
      buddy: config.buddy ?? "sparky",
      stepIndex: 0,
      treeSide: "left",
      holdSec: 0,
      holdProgress: 0,
      celebrateSec: 0,
      poseLabel: first.label,
      poseStep: { current: 1, total: KIDS_NATURE_POSES.length },
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: true,
      showPlumbLine: false,
      rngSeed: rng.seed,
    };
  },

  step(
    state: KidsYogaNaturePosesState,
    input: GameStepInput,
  ): { state: KidsYogaNaturePosesState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let stepIndex = state.stepIndex;
    let treeSide = state.treeSide;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const active = KIDS_NATURE_POSES[stepIndex] ?? KIDS_NATURE_POSES[0]!;
    const evalResult =
      active.key === "star"
        ? evaluateStarPose(input.pose, { gentle: true })
        : active.key === "flamingo"
          ? evaluateTreePose(input.pose, treeSide, { gentle: true })
          : evaluateWarriorTwoPose(input.pose, "either", { gentle: true });
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, evalResult.visible, evalResult.ok);

    let prompt = "Step back a little so your buddy can see you from head to toe!";
    if (evalResult.visible) {
      if (evalResult.ok) {
        holdSec += dt;
        if (holdSec >= POSE_HOLD_SEC - 1e-6) {
          holdSec = 0;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          const finishedSet = stepIndex === KIDS_NATURE_POSES.length - 1;
          score += finishedSet ? 40 : 25;
          celebrateSec = 1.2;
          events.push("star");
          if (finishedSet) {
            treeSide = treeSide === "left" ? "right" : "left";
            events.push("combo");
          }
          stepIndex = (stepIndex + 1) % KIDS_NATURE_POSES.length;
          const sc = usablePoint(input.pose?.shoulderCenter);
          particles = appendParticles(
            particles,
            spawnBurst(rng, sc?.x ?? 0.5, sc?.y ?? 0.32, BURST_PALETTE, input.reducedMotion),
          );
          const next = KIDS_NATURE_POSES[stepIndex]!;
          prompt = `Super ${active.label}! Next up: ${next.label} — ${next.cue}`;
        } else {
          prompt = `Awesome ${active.label}! Hold super steady!`;
        }
      } else {
        prompt = firstCorrectionCue(evalResult.checks) ?? active.cue;
      }
    }

    const current = KIDS_NATURE_POSES[stepIndex] ?? KIDS_NATURE_POSES[0]!;
    return {
      state: {
        ...state,
        stepIndex,
        treeSide,
        holdSec,
        holdProgress: clamp(holdSec / POSE_HOLD_SEC, 0, 1),
        celebrateSec,
        poseLabel: current.label,
        poseStep: { current: stepIndex + 1, total: KIDS_NATURE_POSES.length },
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

  summarize(state: KidsYogaNaturePosesState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "kids_yoga_nature_poses",
      state,
      elapsedSec,
      twoStarsAt: 3,
      threeStarsAt: 6,
      unit: { singular: "nature pose", plural: "nature poses" },
      emptyDetail: "Hold Shining Star, Flamingo Tree, and Superhero Warrior for 3 seconds each to collect stars!",
    });
  },
};
