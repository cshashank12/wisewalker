import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  buildSummary,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";

export type StretchSide = "left" | "right";

export interface PostureStretchState extends BaseGameState<"adult_posture_stretch"> {
  activeSide: StretchSide;
  arcX: number;
  arcY: number;
  arcRadius: number;
  /** 0..1 smooth hold fill while reaching into the stretch arc. */
  holdProgress: number;
  holdSec: number;
  cooldownSec: number;
  rngSeed: number;
}

const HOLD_TARGET_SEC = 0.45;
const ARC_RADIUS = 0.125;
const STRETCH_COOLDOWN_SEC = 0.4;
const BURST_PALETTE = ["#F59E0B", "#34D399", "#38BDF8", "#FEF08A"] as const;

function arcPosition(side: StretchSide): { x: number; y: number } {
  return side === "left" ? { x: 0.22, y: 0.26 } : { x: 0.78, y: 0.26 };
}

function promptFor(side: StretchSide, holding: boolean): string {
  if (holding) return "Hold that stretch gently…";
  return side === "left" ? "Lean and reach up-left into the sunrise arc!" : "Now lean and reach up-right into the sunrise arc!";
}

export const adultPostureStretchEngine: GameEngine<PostureStretchState> = {
  id: "adult_posture_stretch",

  createInitialState(config: GameStartConfig): PostureStretchState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const pos = arcPosition("left");
    return {
      kind: "adult_posture_stretch",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: promptFor("left", false),
      activeSide: "left",
      arcX: pos.x,
      arcY: pos.y,
      arcRadius: ARC_RADIUS,
      holdProgress: 0,
      holdSec: 0,
      cooldownSec: 0,
      rngSeed: rng.seed,
    };
  },

  step(state: PostureStretchState, input: GameStepInput): { state: PostureStretchState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let cooldownSec = Math.max(0, state.cooldownSec - dt);
    let activeSide = state.activeSide;
    let arcX = state.arcX;
    let arcY = state.arcY;
    let holdSec = state.holdSec;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const leftHand = usablePoint(input.pose?.leftHand);
    const rightHand = usablePoint(input.pose?.rightHand);
    const hands = [leftHand, rightHand].filter((h): h is NonNullable<typeof h> => h !== null);
    const touching = cooldownSec <= 0 && hands.some((h) => Math.hypot(h.x - arcX, h.y - arcY) <= state.arcRadius);

    if (touching) {
      holdSec += dt;
      if (holdSec >= HOLD_TARGET_SEC) {
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 15 * Math.min(3, combo);
        events.push("rep");
        if (combo % 4 === 0) events.push("combo");
        particles = appendParticles(particles, spawnBurst(rng, arcX, arcY, BURST_PALETTE, input.reducedMotion));
        activeSide = activeSide === "left" ? "right" : "left";
        const nextPos = arcPosition(activeSide);
        arcX = nextPos.x;
        arcY = nextPos.y;
        holdSec = 0;
        cooldownSec = STRETCH_COOLDOWN_SEC;
      }
    } else {
      holdSec = Math.max(0, holdSec - dt * 1.4);
    }

    const holdProgress = clamp(holdSec / HOLD_TARGET_SEC, 0, 1);
    return {
      state: {
        ...state,
        activeSide,
        arcX,
        arcY,
        holdSec,
        holdProgress,
        cooldownSec,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        prompt: hands.length === 0 ? "Raise your hands into view to start stretching!" : promptFor(activeSide, touching),
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: PostureStretchState, elapsedSec: number) {
    return buildSummary({
      gameId: "adult_posture_stretch",
      state,
      elapsedSec,
      twoStarsAt: 8,
      threeStarsAt: 16,
      unit: { singular: "side stretch", plural: "side stretches" },
      emptyDetail: "Lean gently and reach into each sunrise arc to melt away desk stiffness.",
    });
  },
};
