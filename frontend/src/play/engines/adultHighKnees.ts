import type { BaseGameState, GameEngine, GameSoundEvent, RenderableTarget } from "../types";
import { DEFAULT_CALIBRATION } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  approach,
  buildSummary,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";

export type KneeSide = "left" | "right";

export interface HighKneesState extends BaseGameState<"adult_high_knees"> {
  /** The knee that has to rise next. The two sides alternate on every beat. */
  expectedSide: KneeSide;
  /** Knees must rise to or above this height (normalized y, smaller is higher). */
  targetLineY: number;
  leftRingX: number;
  rightRingX: number;
  /** Beats in a row without a long pause. Mirrors `combo`. */
  streak: number;
  cooldownSec: number;
  cooldownRemainingSec: number;
  /** The expected knee has been low since the last beat, so rising counts as a fresh lift. */
  kneeDown: boolean;
  /** How high the expected knee is on its way to the ring, 0..1, smoothed for drawing. */
  liftProgress: number;
  /** 0..1 looping glow phase for the pulsing rings (stays 0 with reduced motion). */
  pulse: number;
  sinceBeatSec: number;
  rings: RenderableTarget[];
  rngSeed: number;
}

export const HIGH_KNEES_COOLDOWN_SEC = 0.25;
export const LEFT_RING_X = 0.38;
export const RIGHT_RING_X = 0.62;
const RING_RADIUS = 0.07;
/** A knee must drop this far below the ring before its next lift counts. */
const KNEE_RESET_MARGIN = 0.04;
/** Distance below the ring over which the lift progress fills from 0 to 1. */
const LIFT_RANGE = 0.14;
const STREAK_WINDOW_SEC = 3;
const PULSE_PERIOD_SEC = 0.8;
const LEFT_COLOR = "#0EA5E9";
const RIGHT_COLOR = "#F472B6";
const BURST_COLORS_LEFT = ["#0EA5E9", "#BAE6FD", "#FFFFFF"];
const BURST_COLORS_RIGHT = ["#F472B6", "#FBCFE8", "#FFFFFF"];

const PROMPT_LEFT = "Lift your left knee into the ring!";
const PROMPT_RIGHT = "Now your right knee!";
const PROMPT_FRAME = "Step back so we can see your knees!";

function promptFor(side: KneeSide): string {
  return side === "left" ? PROMPT_LEFT : PROMPT_RIGHT;
}

function buildRings(targetLineY: number, expectedSide: KneeSide, liftProgress: number): RenderableTarget[] {
  return [
    { id: "ring-left", kind: "beat-ring", x: LEFT_RING_X, y: targetLineY, radius: RING_RADIUS, color: LEFT_COLOR, active: expectedSide === "left", progress: expectedSide === "left" ? liftProgress : 0 },
    { id: "ring-right", kind: "beat-ring", x: RIGHT_RING_X, y: targetLineY, radius: RING_RADIUS, color: RIGHT_COLOR, active: expectedSide === "right", progress: expectedSide === "right" ? liftProgress : 0 },
  ];
}

export function highKneesTargetLineY(standingHipY: number): number {
  return clamp(standingHipY + 0.04, 0.42, 0.72);
}

export const adultHighKneesEngine: GameEngine<HighKneesState> = {
  id: "adult_high_knees",

  createInitialState(config) {
    const targetLineY = highKneesTargetLineY(DEFAULT_CALIBRATION.standingHipY);
    return {
      kind: "adult_high_knees",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_LEFT,
      expectedSide: "left",
      targetLineY,
      leftRingX: LEFT_RING_X,
      rightRingX: RIGHT_RING_X,
      streak: 0,
      cooldownSec: HIGH_KNEES_COOLDOWN_SEC,
      cooldownRemainingSec: 0,
      kneeDown: false,
      liftProgress: 0,
      pulse: 0,
      sinceBeatSec: 0,
      rings: buildRings(targetLineY, "left", 0),
      rngSeed: config.seed ?? DEFAULT_SEED,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const targetLineY = highKneesTargetLineY(input.calibration.standingHipY);
    const resetLineY = targetLineY + KNEE_RESET_MARGIN;
    const pose = input.pose;
    const leftKnee = usablePoint(pose?.leftKnee);
    const rightKnee = usablePoint(pose?.rightKnee);

    let { expectedSide, kneeDown, reps, combo, maxCombo, score } = state;
    let cooldownRemainingSec = Math.max(0, state.cooldownRemainingSec - dt);
    let sinceBeatSec = state.sinceBeatSec + dt;
    let rngSeed = state.rngSeed;
    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let prompt = promptFor(expectedSide);

    if (combo > 0 && sinceBeatSec > STREAK_WINDOW_SEC) combo = 0;

    const knee = expectedSide === "left" ? leftKnee : rightKnee;
    if (knee) {
      if (knee.y >= resetLineY) kneeDown = true;
      if (kneeDown && cooldownRemainingSec === 0 && knee.y <= targetLineY) {
        const ringX = expectedSide === "left" ? LEFT_RING_X : RIGHT_RING_X;
        const palette = expectedSide === "left" ? BURST_COLORS_LEFT : BURST_COLORS_RIGHT;
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 10 * Math.min(4, combo);
        events.push("rep");
        if (combo % 5 === 0) events.push("combo");

        const rng = createRng(rngSeed);
        particles = appendParticles(particles, spawnBurst(rng, ringX, targetLineY, palette, input.reducedMotion));
        rngSeed = rng.seed;

        expectedSide = expectedSide === "left" ? "right" : "left";
        kneeDown = false;
        cooldownRemainingSec = HIGH_KNEES_COOLDOWN_SEC;
        sinceBeatSec = 0;
        prompt = promptFor(expectedSide);
      }
    } else if (!leftKnee && !rightKnee) {
      prompt = PROMPT_FRAME;
    }

    const flipped = expectedSide !== state.expectedSide;
    const watched = expectedSide === "left" ? leftKnee : rightKnee;
    const rawLift = watched ? clamp((targetLineY + LIFT_RANGE - watched.y) / LIFT_RANGE, 0, 1) : 0;
    const liftProgress = flipped ? 0 : clamp(approach(state.liftProgress, rawLift, 16, dt), 0, 1);
    const pulse = input.reducedMotion ? 0 : (state.pulse + dt / PULSE_PERIOD_SEC) % 1;

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        streak: combo,
        particles,
        prompt,
        expectedSide,
        targetLineY,
        kneeDown,
        liftProgress,
        pulse,
        cooldownRemainingSec,
        sinceBeatSec,
        rings: buildRings(targetLineY, expectedSide, liftProgress),
        rngSeed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    return buildSummary({
      gameId: "adult_high_knees",
      state,
      elapsedSec,
      twoStarsAt: 24,
      threeStarsAt: 60,
      unit: { singular: "knee lift", plural: "knee lifts" },
      emptyDetail: "We did not catch any knee lifts this time. Step back so your knees are in view, then lift them into the glowing rings.",
    });
  },
};
